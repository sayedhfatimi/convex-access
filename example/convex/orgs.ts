/**
 * Customer-side samples. Every public function derives its caller from
 * `ctx.auth` through `access`; none takes a caller or actor in its args.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server.js";
import { access } from "./access.js";

const vOrgRole = v.union(
  v.literal("admin"),
  v.literal("manager"),
  v.literal("quant"),
  v.literal("risk_manager"),
  v.literal("viewer"),
);
const vTeamRole = v.union(
  v.literal("lead"),
  v.literal("editor"),
  v.literal("member"),
);
const vGrantKind = v.union(v.literal("support"), v.literal("breakglass"));
const vBind = v.union(
  v.literal("email"),
  v.literal("bearer"),
  v.literal("hook"),
);

const org = (orgId: string) => access.scope("org", orgId);
const TEN_MINUTES = 10 * 60_000;

/**
 * Create an org; the caller becomes its owner, as admin. Internal: a test
 * fixture that takes the scope id from args, which a public function must
 * never do (see `readmeExamples.createOrg`, which mints it).
 */
export const create = internalMutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.createScope(ctx, org(orgId), { ownerRole: "admin" }),
});

export const assign = mutation({
  args: {
    orgId: v.string(),
    subject: v.string(),
    role: vOrgRole,
  },
  // Metadata is built server-side, never taken from the end user's args.
  handler: async (ctx, { orgId, subject, role }) =>
    await access.assign(ctx, org(orgId), subject, role, {
      metadata: { via: "orgs.assign" },
    }),
});

export const revoke = mutation({
  args: {
    orgId: v.string(),
    subject: v.string(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { orgId, subject, reason }) =>
    await access.revoke(ctx, org(orgId), subject, { reason }),
});

export const suspend = mutation({
  args: { orgId: v.string(), subject: v.string() },
  handler: async (ctx, { orgId, subject }) =>
    await access.suspend(ctx, org(orgId), subject),
});

export const resume = mutation({
  args: { orgId: v.string(), subject: v.string() },
  handler: async (ctx, { orgId, subject }) =>
    await access.resume(ctx, org(orgId), subject),
});

export const leave = mutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => await access.leave(ctx, org(orgId)),
});

/** Owner only, with a sign-in verified in the last ten minutes. */
export const transfer = mutation({
  args: { orgId: v.string(), to: v.string() },
  handler: async (ctx, { orgId, to }) =>
    await access.transferOwnership(ctx, org(orgId), to, {
      freshWithin: TEN_MINUTES,
    }),
});

/** Returns the raw token once: mail it now, it is never stored. */
export const invite = mutation({
  args: {
    orgId: v.string(),
    target: v.string(),
    role: vOrgRole,
    bind: v.optional(vBind),
    grant: v.optional(
      v.object({
        kind: vGrantKind,
        reason: v.string(),
        durationMs: v.number(),
      }),
    ),
  },
  handler: async (ctx, { orgId, ...opts }) =>
    await access.invite(ctx, org(orgId), opts),
});

export const peekInvitation = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await access.peekInvitation(ctx, token),
});

export const acceptInvitation = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await access.acceptInvitation(ctx, token),
});

/**
 * A hook-bound invitation whose target is `domain:<domain>`: anyone with a
 * verified email at that domain may accept.
 */
export const acceptByDomain = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) =>
    await access.acceptInvitation(ctx, token, {
      acceptCheck: (caller, invitation) => {
        const domain = invitation.target.startsWith("domain:")
          ? invitation.target.slice("domain:".length).toLowerCase()
          : null;
        return (
          domain !== null &&
          caller.emailVerified === true &&
          (caller.email ?? "").toLowerCase().endsWith(`@${domain}`)
        );
      },
    }),
});

export const revokeInvitation = mutation({
  args: { orgId: v.string(), invitationId: v.string() },
  handler: async (ctx, { orgId, invitationId }) =>
    await access.revokeInvitation(ctx, org(orgId), invitationId),
});

export const openGrant = mutation({
  args: {
    orgId: v.string(),
    subject: v.string(),
    role: vOrgRole,
    kind: vGrantKind,
    reason: v.string(),
    durationMs: v.number(),
  },
  handler: async (ctx, { orgId, ...opts }) =>
    await access.openGrant(ctx, org(orgId), opts),
});

export const closeGrant = mutation({
  args: { orgId: v.string(), grantId: v.string() },
  handler: async (ctx, { orgId, grantId }) =>
    await access.closeGrant(ctx, org(orgId), grantId),
});

/**
 * Reading bots, as a mutation the client fires on first action: a grant
 * holder's session is recorded once (`grant.sessionOpened`).
 */
export const bots = mutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    const result = await access.require(ctx, org(orgId), "bots.read");
    await access.noteGrantSession(ctx, result);
    return {
      role: result.role,
      via: result.via,
      grantId: result.grantId ?? null,
    };
  },
});

export const members = query({
  args: { orgId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { orgId, paginationOpts }) =>
    await access.listMembers(ctx, org(orgId), paginationOpts),
});

export const invitations = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.listInvitations(ctx, org(orgId)),
});

export const grants = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => await access.listGrants(ctx, org(orgId)),
});

export const audit = query({
  args: { orgId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { orgId, paginationOpts }) =>
    await access.listAudit(ctx, org(orgId), paginationOpts),
});

/** The caller's orgs. */
export const mine = query({
  args: {},
  handler: async (ctx) => await access.myScopes(ctx, "org"),
});

/** Create a team (no owner): the caller joins as its lead. Internal, like `create`. */
export const createTeam = internalMutation({
  args: { teamId: v.string() },
  handler: async (ctx, { teamId }) =>
    await access.createScope(ctx, access.scope("team", teamId), {
      ownerRole: "lead",
    }),
});

export const assignInTeam = mutation({
  args: { teamId: v.string(), subject: v.string(), role: vTeamRole },
  handler: async (ctx, { teamId, subject, role }) =>
    await access.assign(ctx, access.scope("team", teamId), subject, role),
});

/**
 * A machine caller changing feed members. Stands in for an app function
 * that has already verified an API key (a hash lookup) for `keySubject`.
 */
export const feedAssignByKey = internalMutation({
  args: {
    keySubject: v.string(),
    feedId: v.string(),
    subject: v.string(),
    role: v.union(v.literal("writer"), v.literal("reader")),
  },
  handler: async (ctx, { keySubject, feedId, subject, role }) => {
    const key = access.verifiedCaller({
      issuer: "app:apikey",
      subject: keySubject,
    });
    return await access
      .withCaller(key)
      .assign(ctx, access.scope("feed", feedId), subject, role);
  },
});
