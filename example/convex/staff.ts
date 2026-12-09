/**
 * System-path samples. Every function here is INTERNAL: `asSystem` runs
 * with no caller, so it belongs in internal functions, webhooks and HTTP
 * actions, never in a public function a user can call.
 */
import { v } from "convex/values";
import { internalMutation } from "./_generated/server.js";
import { access } from "./access.js";

const vPlatformRole = v.union(
  v.literal("super_admin"),
  v.literal("ops"),
  v.literal("support"),
  v.literal("readonly"),
);
const vOrgRole = v.union(
  v.literal("admin"),
  v.literal("manager"),
  v.literal("quant"),
  v.literal("risk_manager"),
  v.literal("viewer"),
);

const platform = access.scope("platform");
const org = (orgId: string) => access.scope("org", orgId);

/** The first super admin: creates the platform scope with them in it. */
export const bootstrap = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) =>
    await access
      .asSystem("bootstrap", "first platform setup")
      .createScope(ctx, platform, { owner: { subject, role: "super_admin" } }),
});

export const assignStaff = internalMutation({
  args: { subject: v.string(), role: vPlatformRole },
  handler: async (ctx, { subject, role }) =>
    await access
      .asSystem("staff-admin", "staff role change")
      .assign(ctx, platform, subject, role),
});

/**
 * The same change, opted in to run inside a signed-in call. `allowSignedIn`
 * is hard-coded per function, never taken from args.
 */
export const assignStaffSignedIn = internalMutation({
  args: { subject: v.string(), role: vPlatformRole },
  handler: async (ctx, { subject, role }) =>
    await access
      .asSystem("staff-admin", "staff role change", { allowSignedIn: true })
      .assign(ctx, platform, subject, role),
});

/** A staff invitation, bound to the email; returns the token once. */
export const inviteStaff = internalMutation({
  args: { email: v.string(), role: vPlatformRole },
  handler: async (ctx, { email, role }) =>
    await access
      .asSystem("staff-admin", "staff invitation")
      .invite(ctx, platform, { target: email, role }),
});

/**
 * Accept for a subject the provider's sign-up webhook named. Pass
 * `emailVerified: true` only for an email the webhook verified.
 */
export const acceptForWebhook = internalMutation({
  args: {
    token: v.string(),
    subject: v.string(),
    email: v.optional(v.string()),
    emailVerified: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, ...invitee }) =>
    await access
      .asSystem("signup-webhook", "provider sign-up webhook")
      .acceptInvitationFor(ctx, token, invitee),
});

export const createOrg = internalMutation({
  args: {
    orgId: v.string(),
    owner: v.object({ subject: v.string(), role: vOrgRole }),
  },
  handler: async (ctx, { orgId, owner }) =>
    await access
      .asSystem("support-console", "org created for a customer")
      .createScope(ctx, org(orgId), { owner }),
});

/** Recovery: move the owner flag when the owner is gone. */
export const transferOrg = internalMutation({
  args: { orgId: v.string(), to: v.string() },
  handler: async (ctx, { orgId, to }) =>
    await access
      .asSystem("support-console", "owner recovery")
      .transferOwnership(ctx, org(orgId), to),
});

/** Break-glass: a grant the owner sees only once it closes. */
export const openBreakglass = internalMutation({
  args: {
    orgId: v.string(),
    subject: v.string(),
    role: vOrgRole,
    durationMs: v.number(),
  },
  handler: async (ctx, { orgId, subject, role, durationMs }) =>
    await access
      .asSystem("breakglass", "incident response")
      .openGrant(ctx, org(orgId), {
        subject,
        role,
        kind: "breakglass",
        durationMs,
      }),
});

/** One batch; schedule another call while `more` is true. */
export const deleteOrg = internalMutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access
      .asSystem("support-console", "customer asked to close the account")
      .deleteScope(ctx, org(orgId)),
});

export const redact = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) =>
    await access
      .asSystem("privacy", "erasure request")
      .redactSubject(ctx, subject),
});

export const purge = internalMutation({
  args: { olderThanMs: v.number() },
  handler: async (ctx, { olderThanMs }) =>
    await access
      .asSystem("retention", "audit retention")
      .purgeAudit(ctx, { olderThanMs }),
});

/** Shows the user path refusing a singleton: only the system path creates one. */
export const createPlatformAsUser = internalMutation({
  args: {},
  handler: async (ctx) =>
    await access.createScope(ctx, platform, { ownerRole: "super_admin" }),
});
