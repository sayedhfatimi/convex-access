import { v } from "convex/values";

export const vCaller = v.object({
  subject: v.string(),
  providerSubject: v.optional(v.string()),
  issuer: v.string(),
  verifiedAt: v.optional(v.number()),
  sessionId: v.optional(v.string()),
  email: v.optional(v.string()),
  emailVerified: v.optional(v.boolean()),
});

export const vActor = v.union(
  v.object({
    type: v.literal("user"),
    subject: v.string(),
    issuer: v.string(),
    role: v.optional(v.string()),
  }),
  v.object({
    type: v.literal("reach"),
    subject: v.string(),
    issuer: v.string(),
    platformRole: v.string(),
  }),
  v.object({
    type: v.literal("system"),
    name: v.string(),
  }),
);

export const vGrantVisibility = v.union(
  v.literal("visible"),
  v.literal("afterClose"),
  v.literal("hidden"),
);

export const vAuditAction = v.union(
  v.literal("scope.created"),
  v.literal("scope.deleted"),
  v.literal("member.assigned"),
  v.literal("member.roleChanged"),
  v.literal("member.revoked"),
  v.literal("member.left"),
  v.literal("member.suspended"),
  v.literal("member.resumed"),
  v.literal("owner.transferred"),
  v.literal("invitation.created"),
  v.literal("invitation.revoked"),
  v.literal("invitation.accepted"),
  v.literal("grant.opened"),
  v.literal("grant.closed"),
  v.literal("grant.expired"),
  v.literal("grant.sessionOpened"),
  v.literal("subject.redacted"),
);
