/**
 * Live tests: the component against real Clerk and WorkOS sign-ins on a
 * cloud deployment. A scratch runner calls these functions over Convex's
 * HTTP API with each person's bearer token.
 *
 * Every public function derives its caller from `ctx.auth` through
 * `livetest`, the access instance below; none takes the caller's subject or
 * role in its args. A target person is named by an id the caller got from a
 * list: `userId` from `people` (the app's users table) or `member` (a
 * subject) from `members`.
 *
 * Deployment env vars: `CLERK_JWT_ISSUER_DOMAIN`, `WORKOS_CLIENT_ID`
 * (also read by `auth.config.ts`), and optionally
 * `LIVETEST_CLERK_TOKEN_LIFETIME_MS` (the Clerk template's token lifetime,
 * default 60 s). `LIVETEST_DELIBERATELY_UNSET` must stay unset: the
 * `unsetIssuerRepro` query builds an issuer from it.
 */
import { v } from "convex/values";
import { clerk } from "../../src/adapters/clerk.js";
import { combine } from "../../src/adapters/combine.js";
import { workos } from "../../src/adapters/workos.js";
import { defineAccess, definePolicy } from "../../src/client/index.js";
import { normalizeIssuer } from "../../src/shared/issuer.js";
import { components } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import {
  internalMutation,
  mutation,
  type QueryCtx,
  query,
} from "./_generated/server.js";

/**
 * An issuer that matches no token, used when an env var is missing, so a
 * deployment missing one provider's env var still loads, and denies that
 * provider's callers with a readable issuer. (`defineAccess` rejects an
 * `undefined/...` issuer outright; see `unsetIssuerRepro`.)
 */
const unset = (name: string) =>
  `https://${name.toLowerCase()}-is-unset.invalid`;

const clerkIssuer = process.env.CLERK_JWT_ISSUER_DOMAIN
  ? normalizeIssuer(process.env.CLERK_JWT_ISSUER_DOMAIN)
  : unset("CLERK_JWT_ISSUER_DOMAIN");

const workosClientId = process.env.WORKOS_CLIENT_ID;
const workosIssuers = workosClientId
  ? [
      "https://api.workos.com",
      `https://api.workos.com/user_management/${workosClientId}`,
    ]
  : [unset("WORKOS_CLIENT_ID")];

const clerkTokenLifetimeMs = Number(
  process.env.LIVETEST_CLERK_TOKEN_LIFETIME_MS ?? 60_000,
);

/** One workspace shape, locked to the given issuers. */
const space = (issuers: readonly string[]) =>
  ({
    issuers,
    permissions: [
      "members.manage",
      "members.read",
      "members.invite",
      "grants.open",
      "audit.read",
      "docs.read",
      "docs.write",
      "space.delete",
    ],
    owner: { ownerCan: ["space.delete"] },
    roles: {
      owner: {
        rank: 4,
        can: ["members.*", "grants.open", "audit.read", "docs.*"],
      },
      admin: {
        rank: 3,
        can: ["members.*", "grants.open", "audit.read", "docs.*"],
      },
      editor: { rank: 2, can: ["docs.*"] },
      viewer: { rank: 1, can: ["docs.read"] },
    },
  }) as const;

/**
 * `clerkSpace` accepts only Clerk tokens, `workosSpace` only WorkOS tokens
 * (issuer locking). Grant kinds: `temp` takes the scope kind's issuers;
 * `staff` names the WorkOS issuers, so a WorkOS caller can hold a staff
 * grant in a Clerk-only space [D1].
 */
export const livetestPolicy = definePolicy({
  scopes: {
    clerkSpace: space([clerkIssuer]),
    workosSpace: space(workosIssuers),
  },
  grants: {
    temp: { visibility: "visible", maxDurationMs: 10 * 60_000 },
    staff: {
      issuers: workosIssuers,
      visibility: "visible",
      maxDurationMs: 10 * 60_000,
    },
  },
});

/** Clerk tokens through `clerk()`, WorkOS tokens through `workos()`. */
export const livetest = defineAccess(components.access, {
  ...livetestPolicy,
  adapter: combine(
    clerk({ issuers: [clerkIssuer], tokenLifetimeMs: clerkTokenLifetimeMs }),
    workos({ issuers: workosIssuers }),
  ),
});

const vKind = v.union(v.literal("clerkSpace"), v.literal("workosSpace"));
const vRole = v.union(
  v.literal("owner"),
  v.literal("admin"),
  v.literal("editor"),
  v.literal("viewer"),
);
const vPermission = v.union(
  v.literal("members.manage"),
  v.literal("members.read"),
  v.literal("members.invite"),
  v.literal("grants.open"),
  v.literal("audit.read"),
  v.literal("docs.read"),
  v.literal("docs.write"),
);
const space$ = { kind: vKind, scopeId: v.string() };
type Kind = "clerkSpace" | "workosSpace";
const scope = (kind: Kind, scopeId: string) => livetest.scope(kind, scopeId);

/** The app's user row for a `userId` from `people`; its provider subject. */
async function subjectOf(ctx: QueryCtx, userId: Id<"users">): Promise<string> {
  const user = await ctx.db.get(userId);
  if (!user) throw new Error(`No user ${userId}`);
  return user.providerSubject;
}

const issuerName = (issuer: string | undefined) =>
  issuer === undefined
    ? null
    : normalizeIssuer(issuer) === clerkIssuer
      ? "clerk"
      : workosIssuers.includes(normalizeIssuer(issuer))
        ? "workos"
        : "other";

/**
 * The raw identity, the caller the access instance resolves from it, which
 * adapter matched, the server's clock and the deployment's issuer config.
 */
export const whoami = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    const caller = await livetest.caller(ctx);
    return {
      identity,
      caller,
      adapter: issuerName(caller?.issuer ?? identity?.issuer),
      now: Date.now(),
      config: { clerkIssuer, workosIssuers, clerkTokenLifetimeMs },
    };
  },
});

/** Records the caller in the app's users table (a sign-up); returns their `userId`. */
export const register = mutation({
  args: {},
  handler: async (ctx): Promise<Id<"users">> => {
    const caller = await livetest.caller(ctx);
    if (!caller) throw new Error("Sign in to register");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_issuer_provider_subject", (q) =>
        q.eq("issuer", caller.issuer).eq("providerSubject", caller.subject),
      )
      .unique();
    if (existing) return existing._id;
    return await ctx.db.insert("users", {
      issuer: caller.issuer,
      providerSubject: caller.subject,
      name: caller.email ?? caller.subject,
    });
  },
});

/** The app's user directory, for picking someone to add (signed-in callers only). */
export const people = query({
  args: {},
  handler: async (ctx) => {
    if (!(await livetest.caller(ctx))) throw new Error("Sign in first");
    const users = await ctx.db.query("users").take(200);
    return users.map((u) => ({
      userId: u._id,
      name: u.name,
      adapter: issuerName(u.issuer),
    }));
  },
});

/** Creates a space with a server-minted id; the caller is its owner (role `owner`). */
export const createSpace = mutation({
  args: { kind: vKind },
  handler: async (ctx, { kind }) => {
    const scopeId = await ctx.db.insert("orgs", { name: `livetest ${kind}` });
    await livetest.createScope(ctx, scope(kind, scopeId), {
      ownerRole: "owner",
    });
    return { scopeId: scopeId as string };
  },
});

/** Gives a person from `people` a role. */
export const assign = mutation({
  args: { ...space$, userId: v.id("users"), role: vRole },
  handler: async (ctx, { kind, scopeId, userId, role }) =>
    await livetest.assign(
      ctx,
      scope(kind, scopeId),
      await subjectOf(ctx, userId),
      role,
      { metadata: { via: "livetest.assign" } },
    ),
});

/** Changes a member's role; `member` is a subject from `members`. */
export const changeRole = mutation({
  args: { ...space$, member: v.string(), role: vRole },
  handler: async (ctx, { kind, scopeId, member, role }) =>
    await livetest.assign(ctx, scope(kind, scopeId), member, role, {
      metadata: { via: "livetest.changeRole" },
    }),
});

export const revoke = mutation({
  args: { ...space$, member: v.string() },
  handler: async (ctx, { kind, scopeId, member }) =>
    await livetest.revoke(ctx, scope(kind, scopeId), member, {
      reason: "live test",
    }),
});

export const suspend = mutation({
  args: { ...space$, member: v.string() },
  handler: async (ctx, { kind, scopeId, member }) =>
    await livetest.suspend(ctx, scope(kind, scopeId), member),
});

export const resume = mutation({
  args: { ...space$, member: v.string() },
  handler: async (ctx, { kind, scopeId, member }) =>
    await livetest.resume(ctx, scope(kind, scopeId), member),
});

/** Moves ownership to a member, optionally with a step-up window. */
export const transfer = mutation({
  args: {
    ...space$,
    member: v.string(),
    freshWithinMs: v.optional(v.number()),
  },
  handler: async (ctx, { kind, scopeId, member, freshWithinMs }) =>
    await livetest.transferOwnership(ctx, scope(kind, scopeId), member, {
      ...(freshWithinMs === undefined ? {} : { freshWithin: freshWithinMs }),
    }),
});

/** The first 100 members. */
export const members = query({
  args: space$,
  handler: async (ctx, { kind, scopeId }) =>
    (
      await livetest.listMembers(ctx, scope(kind, scopeId), {
        numItems: 100,
        cursor: null,
      })
    ).page,
});

/** An email-bound (`email` is the target) or bearer invitation; returns the raw token once. */
export const invite = mutation({
  args: {
    ...space$,
    role: vRole,
    bind: v.union(v.literal("email"), v.literal("bearer")),
    email: v.optional(v.string()),
  },
  handler: async (ctx, { kind, scopeId, role, bind, email }) => {
    if (bind === "email" && !email) throw new Error("An email is required");
    return await livetest.invite(ctx, scope(kind, scopeId), {
      target: bind === "email" ? (email as string) : "bearer link",
      bind,
      role,
    });
  },
});

export const peek = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await livetest.peekInvitation(ctx, token),
});

export const accept = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) =>
    await livetest.acceptInvitation(ctx, token),
});

export const invitations = query({
  args: space$,
  handler: async (ctx, { kind, scopeId }) =>
    await livetest.listInvitations(ctx, scope(kind, scopeId)),
});

/** Opens a grant for a person from `people`; default 60 s. Returns its id and expiry. */
export const openGrant = mutation({
  args: {
    ...space$,
    userId: v.id("users"),
    role: vRole,
    grantKind: v.union(v.literal("temp"), v.literal("staff")),
    durationMs: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { kind, scopeId, userId, role, grantKind, durationMs },
  ) => {
    const ref = scope(kind, scopeId);
    const grantId = await livetest.openGrant(ctx, ref, {
      subject: await subjectOf(ctx, userId),
      role,
      kind: grantKind,
      reason: "live test",
      durationMs: durationMs ?? 60_000,
    });
    const grant = (await livetest.listGrants(ctx, ref)).find(
      (g) => g.grantId === grantId,
    );
    return { grantId, expiresAt: grant?.expiresAt ?? null };
  },
});

export const closeGrant = mutation({
  args: { ...space$, grantId: v.string() },
  handler: async (ctx, { kind, scopeId, grantId }) =>
    await livetest.closeGrant(ctx, scope(kind, scopeId), grantId),
});

export const grants = query({
  args: space$,
  handler: async (ctx, { kind, scopeId }) =>
    await livetest.listGrants(ctx, scope(kind, scopeId), {
      includeClosed: true,
    }),
});

/**
 * `can` and `require` for one check (a permission, or `atLeast` a role),
 * with an optional step-up window. `require`'s denial comes back as data
 * (`{ code, message }`) so one call shows both.
 */
export const check = query({
  args: {
    ...space$,
    permission: v.optional(vPermission),
    atLeast: v.optional(vRole),
    freshWithinMs: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { kind, scopeId, permission, atLeast, freshWithinMs },
  ) => {
    const ref = scope(kind, scopeId);
    const what = atLeast !== undefined ? { atLeast } : permission;
    if (what === undefined) throw new Error("Give a permission or atLeast");
    const opts =
      freshWithinMs === undefined ? undefined : { freshWithin: freshWithinMs };
    const can = await livetest.can(ctx, ref, what, opts);
    let require: unknown;
    try {
      const r = await livetest.require(ctx, ref, what, opts);
      require = { ok: true, role: r.role, via: r.via, isOwner: r.isOwner };
    } catch (e) {
      const data = (e as { data?: unknown }).data;
      require = { ok: false, error: data ?? String(e) };
    }
    return {
      can,
      require,
      permissions: await livetest.permissions(ctx, ref),
      now: Date.now(),
    };
  },
});

/** The first 100 audit entries, newest first, in the caller's view. */
export const audit = query({
  args: space$,
  handler: async (ctx, { kind, scopeId }) =>
    (
      await livetest.listAudit(ctx, scope(kind, scopeId), {
        numItems: 100,
        cursor: null,
      })
    ).page,
});

/** The caller's spaces. */
export const mine = query({
  args: {},
  handler: async (ctx) => await livetest.myScopes(ctx),
});

/** Erasure through the system path [D8]. Internal: run with an admin key. */
export const redact = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) =>
    await livetest
      .asSystem("livetest", "live test erasure")
      .redactSubject(ctx, subject),
});

/**
 * The unset-issuer check: an issuer built from an unset env var
 * (`${undefined}/...`) once passed policy validation, and the kind then
 * denied everyone. Builds one policy with that issuer and a control with the
 * caller's own issuer, both giving any signed-in caller `viewer`
 * (`signedIn`), and reports whether each validated and lets the caller read.
 *
 * Expected: `bogus.validated` false, with an error saying the environment
 * variable is probably unset; `control.allowed` true. Before the fix,
 * `bogus.validated` was true and `bogus.allowed` false.
 */
export const unsetIssuerRepro = query({
  args: {},
  handler: async (ctx) => {
    const caller = await livetest.caller(ctx);
    const bogusIssuer = `${process.env.LIVETEST_DELIBERATELY_UNSET}/oauth`;
    const attempt = async (issuer: string) => {
      try {
        const a = defineAccess(components.access, {
          scopes: {
            probe: {
              issuers: [issuer],
              permissions: ["docs.read"],
              signedIn: "viewer",
              roles: { viewer: { rank: 1, can: ["docs.read"] } },
            },
          },
          adapter: async () => caller,
        });
        const allowed = await a.can(ctx, a.scope("probe", "x"), "docs.read");
        return { issuer, validated: true, allowed };
      } catch (e) {
        return {
          issuer,
          validated: false,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    };
    return {
      caller: caller ? { issuer: caller.issuer } : null,
      bogus: await attempt(bogusIssuer),
      control: await attempt(caller?.issuer ?? clerkIssuer),
    };
  },
});
