/**
 * Every code sample in the README and in `docs/` outside the API reference is
 * copied from this file, so the samples are type-checked against the real API
 * by `bun run check`. Nothing here is called by the example app itself.
 *
 * Every public function derives its caller from `ctx.auth` through `access`;
 * none takes the caller's subject, role or tenant from its arguments. Every
 * function that acts with no caller (`asSystem`) is internal.
 */
import {
  cronJobs,
  type GenericDatabaseReader,
  paginationOptsValidator,
} from "convex/server";
import { v } from "convex/values";
import { clerk } from "../../src/adapters/clerk.js";
import { convexAuth } from "../../src/adapters/convexAuth.js";
import { valeonIdentity } from "../../src/adapters/valeonIdentity.js";
import { workos } from "../../src/adapters/workos.js";
import {
  type Adapter,
  type Caller,
  combine,
  defineAccess,
  definePolicy,
  type ResolveSubject,
} from "../../src/client/index.js";
import { type Rules, type Who, withAccessRules } from "../../src/rls/index.js";
import { components, internal } from "./_generated/api.js";
import type { DataModel } from "./_generated/dataModel.js";
import {
  httpAction,
  internalAction,
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from "./_generated/server.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const policy = definePolicy({
  scopes: {
    // Your staff: one app-wide scope, signed in through the staff Clerk app.
    platform: {
      issuers: ["https://clerk.staff.example.com"],
      singleton: true,
      permissions: ["tickets.read", "tickets.reply", "users.read"],
      roles: {
        super_admin: { rank: 3, can: ["*"] },
        support: {
          rank: 2,
          can: ["tickets.*", "users.read"],
          // Staff reach: support may read every org's members and projects.
          reach: { org: ["members.read", "projects.read"] },
        },
        readonly: { rank: 1, can: ["users.read"] },
      },
    },
    // Your customers' organisations, each with one owner.
    org: {
      issuers: ["https://clerk.example.com"],
      permissions: [
        "members.manage",
        "members.read",
        "members.invite",
        "grants.open",
        "projects.read",
        "projects.write",
        "org.delete",
      ],
      owner: { ownerCan: ["org.delete"] },
      roles: {
        admin: { rank: 3, can: ["members.*", "grants.open", "projects.*"] },
        editor: { rank: 2, can: ["projects.*", "members.read"] },
        viewer: { rank: 1, can: ["projects.read"] },
      },
    },
    // Machine callers: API keys your app verifies itself.
    feed: {
      issuers: ["app:apikey"],
      permissions: ["events.read", "events.write"],
      roles: {
        writer: { rank: 2, can: ["events.*"] },
        reader: { rank: 1, can: ["events.read"] },
      },
    },
  },
  grants: {
    // Support access a customer gives your staff.
    support: {
      issuers: ["https://clerk.staff.example.com"],
      maxDurationMs: 7 * DAY,
    },
    // Break-glass: the owner is told once it closes.
    breakglass: {
      issuers: ["https://clerk.staff.example.com"],
      visibility: "afterClose",
      maxDurationMs: 4 * HOUR,
    },
  },
});

export const access = defineAccess(components.access, {
  ...policy,
  adapter: clerk(),
});

// ---------------------------------------------------------------------------
// Checks

/** The projects of an org, for anyone who may read them there. */
export const listProjects = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    await access.require(ctx, access.scope("org", orgId), "projects.read");
    return await ctx.db
      .query("projects")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .collect();
  },
});

/** Create a project; the owner is the caller, never an argument. */
export const createProject = mutation({
  args: { orgId: v.string(), name: v.string() },
  handler: async (ctx, { orgId, name }) => {
    const { subject } = await access.require(
      ctx,
      access.scope("org", orgId),
      "projects.write",
    );
    return await ctx.db.insert("projects", {
      orgId,
      name,
      ownerId: subject ?? "",
    });
  },
});

/** What the caller may do in an org, for showing and hiding buttons. */
export const myOrgPermissions = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.permissions(ctx, access.scope("org", orgId)),
});

/** A boolean check: `can` never throws a denial. */
export const canEditProjects = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.can(ctx, access.scope("org", orgId), "projects.write"),
});

type StaffRole = "super_admin" | "support" | "readonly";

/** Your old `requireAdminRole(ctx, minRole)`, as a thin wrapper. */
export async function requireStaff(
  ctx: QueryCtx | MutationCtx,
  minRole: StaffRole,
) {
  return await access.require(ctx, access.scope("platform"), {
    atLeast: minRole,
  });
}

/** Support tickets, for staff at `support` or above. */
export const tickets = query({
  args: {},
  handler: async (ctx) => {
    const { role } = await requireStaff(ctx, "support");
    return { role, tickets: [] };
  },
});

// ---------------------------------------------------------------------------
// Scopes and ownership

/**
 * Create an org; the caller becomes its owner, with the admin role. The
 * scope id is the new row's id, minted here: never let a client choose the
 * id of a scope it will own.
 */
export const createOrg = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const orgId = await ctx.db.insert("orgs", { name });
    await access.createScope(ctx, access.scope("org", orgId), {
      ownerRole: "admin",
    });
    return orgId;
  },
});

/** Change a member's role; `role` is the new role, not the caller's. */
export const setMemberRole = mutation({
  args: {
    orgId: v.string(),
    subject: v.string(),
    role: v.union(v.literal("admin"), v.literal("editor"), v.literal("viewer")),
  },
  handler: async (ctx, { orgId, subject, role }) =>
    await access.assign(ctx, access.scope("org", orgId), subject, role),
});

/** Remove a member, with a reason for the audit trail. */
export const removeMember = mutation({
  args: { orgId: v.string(), subject: v.string(), reason: v.string() },
  handler: async (ctx, { orgId, subject, reason }) =>
    await access.revoke(ctx, access.scope("org", orgId), subject, { reason }),
});

/** Hand the org to another member: owner only, signed in in the last 10 minutes. */
export const transferOrg = mutation({
  args: { orgId: v.string(), to: v.string() },
  handler: async (ctx, { orgId, to }) =>
    await access.transferOwnership(ctx, access.scope("org", orgId), to, {
      freshWithin: 10 * 60 * 1000,
    }),
});

/** The caller leaves the org. The owner can't: transfer first. */
export const leaveOrg = mutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.leave(ctx, access.scope("org", orgId)),
});

/** The orgs the caller belongs to. */
export const myOrgs = query({
  args: {},
  handler: async (ctx) => await access.myScopes(ctx, "org"),
});

/** The members of an org, a page at a time. */
export const orgMembers = query({
  args: { orgId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { orgId, paginationOpts }) =>
    await access.listMembers(ctx, access.scope("org", orgId), paginationOpts),
});

// ---------------------------------------------------------------------------
// Invitations

/** Invite someone by email. The token goes to them, never back to the client. */
export const inviteMember = mutation({
  args: {
    orgId: v.string(),
    email: v.string(),
    role: v.union(v.literal("admin"), v.literal("editor"), v.literal("viewer")),
  },
  handler: async (ctx, { orgId, email, role }) => {
    const { token, invitationId } = await access.invite(
      ctx,
      access.scope("org", orgId),
      { target: email, role },
    );
    await ctx.scheduler.runAfter(0, internal.readmeExamples.sendInvitation, {
      email,
      token,
    });
    return { invitationId };
  },
});

/** Mail the invitation link with your mailer (convex-email, Resend, ...). */
export const sendInvitation = internalAction({
  args: { email: v.string(), token: v.string() },
  handler: async (_ctx, { email, token }) => {
    const link = `https://app.example.com/invite?token=${token}`;
    // Send `link` to `email` here. Never log the token.
    void [email, link];
  },
});

/** What an invitation is for, to show on the accept page. */
export const invitation = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await access.peekInvitation(ctx, token),
});

/** Accept as the signed-in caller; an email invitation needs their verified email. */
export const acceptInvitation = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await access.acceptInvitation(ctx, token),
});

/** A link anyone signed in may use once: the token is the proof. */
export const inviteByLink = mutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    const { token } = await access.invite(ctx, access.scope("org", orgId), {
      target: "invite link",
      role: "viewer",
      bind: "bearer",
      expiresInMs: DAY,
    });
    return { link: `https://app.example.com/invite?token=${token}` };
  },
});

/** A hook invitation for a whole email domain, stored as `domain:<domain>`. */
export const acceptByDomain = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) =>
    await access.acceptInvitation(ctx, token, {
      acceptCheck: (caller, invitation) => {
        const domain = invitation.target.replace(/^domain:/, "").toLowerCase();
        return (
          invitation.target.startsWith("domain:") &&
          caller.emailVerified === true &&
          (caller.email ?? "").toLowerCase().endsWith(`@${domain}`)
        );
      },
    }),
});

/** Withdraw an invitation that is still open. */
export const revokeInvitation = mutation({
  args: { orgId: v.string(), invitationId: v.string() },
  handler: async (ctx, { orgId, invitationId }) =>
    await access.revokeInvitation(
      ctx,
      access.scope("org", orgId),
      invitationId,
    ),
});

// ---------------------------------------------------------------------------
// Grants

/** The owner gives a named staff member support access for two days. */
export const inviteSupport = mutation({
  args: { orgId: v.string(), staffEmail: v.string(), ticket: v.string() },
  handler: async (ctx, { orgId, staffEmail, ticket }) => {
    const { token, invitationId } = await access.invite(
      ctx,
      access.scope("org", orgId),
      {
        target: staffEmail,
        role: "editor",
        grant: {
          kind: "support",
          reason: `Support ticket ${ticket}`,
          durationMs: 2 * DAY,
        },
      },
    );
    await ctx.scheduler.runAfter(0, internal.readmeExamples.sendInvitation, {
      email: staffEmail,
      token,
    });
    return { invitationId };
  },
});

/** An org admin opens a grant for someone directly. */
export const openGrant = mutation({
  args: { orgId: v.string(), subject: v.string(), reason: v.string() },
  handler: async (ctx, { orgId, subject, reason }) =>
    await access.openGrant(ctx, access.scope("org", orgId), {
      subject,
      role: "viewer",
      kind: "support",
      reason,
      durationMs: DAY,
    }),
});

/** End a grant early: its holder, or anyone holding the grants permission. */
export const closeGrant = mutation({
  args: { orgId: v.string(), grantId: v.string() },
  handler: async (ctx, { orgId, grantId }) =>
    await access.closeGrant(ctx, access.scope("org", orgId), grantId),
});

/** The org's grants; the owner sees the owner view. */
export const orgGrants = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.listGrants(ctx, access.scope("org", orgId)),
});

/** Rename a project, tagging your own log with the grant behind the access. */
export const renameProject = mutation({
  args: { projectId: v.id("projects"), name: v.string() },
  handler: async (ctx, { projectId, name }) => {
    const project = await ctx.db.get(projectId);
    if (!project) throw new Error("No such project");
    const result = await access.require(
      ctx,
      access.scope("org", project.orgId),
      "projects.write",
    );
    // The first time a grant holder acts in a session, this writes one
    // `grant.sessionOpened` audit entry.
    await access.noteGrantSession(ctx, result);
    await ctx.db.patch(projectId, { name });
    await ctx.db.insert("activity", {
      orgId: project.orgId,
      subject: result.subject ?? "",
      action: "project.renamed",
      grantId: result.grantId,
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Staff reach

/** Support staff read any org's members through reach; no membership needed. */
export const supportOrgMembers = query({
  args: { orgId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { orgId, paginationOpts }) => {
    const org = access.scope("org", orgId);
    const { via } = await access.require(ctx, org, "members.read");
    const members = await access.listMembers(ctx, org, paginationOpts);
    return { via, members };
  },
});

// ---------------------------------------------------------------------------
// The system path

/** The first super admin. Run it once, from the dashboard or `npx convex run`. */
export const bootstrap = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) =>
    await access
      .asSystem("bootstrap", "first platform setup")
      .createScope(ctx, access.scope("platform"), {
        owner: { subject, role: "super_admin" },
      }),
});

/** Break-glass, opened from your staff tooling's internal function. */
export const openBreakglass = internalMutation({
  args: { orgId: v.string(), staffSubject: v.string(), incident: v.string() },
  handler: async (ctx, { orgId, staffSubject, incident }) =>
    await access
      .asSystem("breakglass", `Incident ${incident}`)
      .openGrant(ctx, access.scope("org", orgId), {
        subject: staffSubject,
        role: "admin",
        kind: "breakglass",
        durationMs: HOUR,
      }),
});

/** Constant-time comparison, so response times don't leak the secret. */
function sameSecret(given: string | null, expected: string): boolean {
  if (given === null || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Your sign-in provider's "user created" webhook accepts a pending staff
 * invitation for the new user. Route it in `convex/http.ts`. Verify the
 * provider's real signature (for example Svix) in production; only a
 * verified payload may claim `emailVerified: true`.
 */
export const signupWebhook = httpAction(async (ctx, request) => {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret || !sameSecret(request.headers.get("x-webhook-secret"), secret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { token, subject, email } = (await request.json()) as {
    token: string;
    subject: string;
    email: string;
  };
  const result = await access
    .asSystem("signup-webhook", "provider sign-up webhook")
    .acceptInvitationFor(ctx, token, { subject, email, emailVerified: true });
  return Response.json(result);
});

/**
 * The owner deletes the org. The app checks the owner first, then runs the
 * system path inside the signed-in call, opted in with `allowSignedIn`.
 */
export const deleteOrg = mutation({
  args: { orgId: v.id("orgs") },
  handler: async (ctx, { orgId }) => {
    const org = access.scope("org", orgId);
    await access.require(ctx, org, "org.delete", { freshWithin: 10 * 60_000 });
    // The org row goes first. Its id is never reused, so no new org can
    // take over what is left while the deletion runs.
    await ctx.db.delete(orgId);
    const more = await deleteOrgBatch(
      ctx,
      orgId,
      access.asSystem("org-delete", "the owner deleted the org", {
        allowSignedIn: true,
      }),
    );
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.finishDelete, {
        orgId,
      });
    }
    return null;
  },
});

/** Deletes the rest of an org, one batch per run. */
export const finishDelete = internalMutation({
  args: { orgId: v.id("orgs") },
  handler: async (ctx, { orgId }): Promise<null> => {
    const more = await deleteOrgBatch(
      ctx,
      orgId,
      access.asSystem("org-delete", "the owner deleted the org"),
    );
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.finishDelete, {
        orgId,
      });
    }
    return null;
  },
});

/** One batch: your own rows for the org first, then the scope's. */
async function deleteOrgBatch(
  ctx: MutationCtx,
  orgId: string,
  system: ReturnType<typeof access.asSystem>,
): Promise<boolean> {
  const rows = [
    ...(await ctx.db
      .query("projects")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .take(100)),
    ...(await ctx.db
      .query("activity")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .take(100)),
  ];
  for (const row of rows) await ctx.db.delete(row._id);
  if (rows.length > 0) return true;
  const { more } = await system.deleteScope(ctx, access.scope("org", orgId));
  return more;
}

// ---------------------------------------------------------------------------
// Machine callers

/** SHA-256 hex of an API key: only the hash is stored. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** An API key posts an event to a feed. The key is the credential. */
export const postEvent = mutation({
  args: { apiKey: v.string(), feedId: v.string(), body: v.string() },
  handler: async (ctx, { apiKey, feedId, body }) => {
    const tokenHash = await sha256Hex(apiKey);
    const key = await ctx.db
      .query("apiKeys")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (!key) throw new Error("Unknown API key");
    // Verified: the hash matched a key your app issued.
    const caller = access.verifiedCaller({
      issuer: "app:apikey",
      subject: key.subject,
    });
    await access
      .withCaller(caller)
      .require(ctx, access.scope("feed", feedId), "events.write");
    void body;
    return null;
  },
});

/** Give a key a role in a feed. Keys are created by your own staff tools. */
export const grantKey = internalMutation({
  args: { feedId: v.string(), keySubject: v.string() },
  handler: async (ctx, { feedId, keySubject }) =>
    await access
      .asSystem("key-admin", "API key issued")
      .assign(ctx, access.scope("feed", feedId), keySubject, "writer"),
});

// ---------------------------------------------------------------------------
// Audit and erasure

/** The org's audit trail, newest first, a page at a time. */
export const orgAudit = query({
  args: { orgId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { orgId, paginationOpts }) =>
    await access.listAudit(ctx, access.scope("org", orgId), paginationOpts),
});

/** Retention: delete audit entries older than 90 days, one batch per run. */
export const purge = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const { more } = await access
      .asSystem("retention", "audit retention")
      .purgeAudit(ctx, { olderThanMs: 90 * DAY });
    if (more) await ctx.scheduler.runAfter(0, internal.access.purge, {});
    return null;
  },
});

/** Export this as the default from `convex/crons.ts`. */
export const exampleCrons = () => {
  const crons = cronJobs();
  crons.interval("purge access audit", { hours: 24 }, internal.access.purge);
  return crons;
};

/** Erase a person, one batch per run, after your own erasure checks. */
export const eraseSubject = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }): Promise<null> => {
    const { more } = await access
      .asSystem("privacy", "erasure request")
      .redactSubject(ctx, subject);
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.eraseSubject, {
        subject,
      });
    }
    return null;
  },
});

/** Erase an email address: invitations to it, and the address in their entries. */
export const eraseEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }): Promise<null> => {
    const { more } = await access
      .asSystem("privacy", "erasure request")
      .redactEmail(ctx, email);
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.eraseEmail, {
        email,
      });
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// Record-level rules

/** Who sees and edits which project. Tables without a rule are denied. */
const projectRules = (
  who: Who<typeof access.policy>,
): Rules<unknown, DataModel> => {
  const org = (orgId: string) => access.scope("org", orgId);
  return {
    projects: {
      read: async (_ctx, project) =>
        await who.can(org(project.orgId), "projects.read"),
      insert: async (_ctx, project) =>
        project.ownerId === who.subject &&
        (await who.can(org(project.orgId), "projects.write")),
      // Editors change their own projects; admins change any.
      modify: async (_ctx, project) =>
        (project.ownerId === who.subject &&
          (await who.can(org(project.orgId), "projects.write"))) ||
        (await who.can(org(project.orgId), { atLeast: "admin" })),
    },
  };
};

/** Every project the caller may read, across orgs. */
export const visibleProjects = query({
  args: {},
  handler: async (ctx) => {
    const { db } = await withAccessRules(ctx, access, projectRules);
    return await db.query("projects").collect();
  },
});

/**
 * Rename through the guarded `db`: the `modify` rule decides, on the stored
 * row. Only the name comes from args, never `orgId` or `ownerId`.
 */
export const renameWithRules = mutation({
  args: { projectId: v.id("projects"), name: v.string() },
  handler: async (ctx, { projectId, name }) => {
    const { db } = await withAccessRules(ctx, access, projectRules);
    await db.patch(projectId, { name });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Providers

/** WorkOS AuthKit instead of Clerk: only the adapter changes. */
export const accessOnWorkos = defineAccess(components.access, {
  ...policy,
  adapter: workos(),
});

/** Valeon Identity, trusted through a `customJwt` provider in auth.config.ts. */
export const accessOnValeonIdentity = defineAccess(components.access, {
  ...policy,
  adapter: valeonIdentity({ issuers: ["https://id.valeon.cc"] }),
});

/** Convex Auth 2.x, mounted as `components.auth`. */
export const accessOnConvexAuth = defineAccess(components.access, {
  ...policy,
  adapter: convexAuth(),
});

/** An adapter for any OpenID Connect provider Convex accepts, such as Auth0. */
export const oidc: Adapter = async ({ auth }) => {
  // An HTTP action without a token throws here: that is "signed out".
  const identity = await auth.getUserIdentity().catch(() => null);
  if (!identity) return null;
  const caller: Caller = {
    subject: identity.subject,
    issuer: identity.issuer.replace(/\/+$/, ""),
  };
  if (identity.email !== undefined) caller.email = identity.email;
  if (identity.emailVerified !== undefined) {
    caller.emailVerified = identity.emailVerified;
  }
  // `auth_time` is when the user last signed in, in seconds.
  if (typeof identity.auth_time === "number") {
    caller.verifiedAt = identity.auth_time * 1000;
  }
  return caller;
};

export const accessOnOidc = defineAccess(components.access, {
  ...policy,
  adapter: oidc,
});

/** Your users table, keyed by the provider's issuer and subject together. */
const resolveSubject: ResolveSubject = async (ctx, caller) => {
  if (!ctx.db) return null; // actions: look the user up with ctx.runQuery
  const db = ctx.db as GenericDatabaseReader<DataModel>;
  const user = await db
    .query("users")
    .withIndex("by_issuer_provider_subject", (q) =>
      q.eq("issuer", caller.issuer).eq("providerSubject", caller.subject),
    )
    .unique();
  return user?._id ?? null;
};

/** Memberships keyed by your own user id, not the provider's subject. */
export const accessByUser = defineAccess(components.access, {
  ...policy,
  adapter: clerk(),
  resolveSubject,
});

/** During a move from Clerk to WorkOS, each token is read by its own adapter. */
export const accessDuringMove = defineAccess(components.access, {
  ...policy,
  adapter: combine(
    clerk({ issuers: ["https://clerk.example.com"] }),
    workos({
      issuers: ["https://api.workos.com/user_management/client_123"],
    }),
  ),
  resolveSubject,
});
