import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { vActor, vAuditAction, vGrantVisibility } from "../shared/validators";

export default defineSchema({
  scopes: defineTable({
    kind: v.string(),
    scopeId: v.string(),
    createdAt: v.number(),
  }).index("by_kind_scope", ["kind", "scopeId"]),

  memberships: defineTable({
    kind: v.string(),
    scopeId: v.string(),
    subject: v.string(),
    role: v.string(),
    isOwner: v.boolean(),
    grantedBy: vActor,
    createdAt: v.number(),
    updatedAt: v.number(),
    suspendedAt: v.optional(v.number()),
  })
    .index("by_scope_subject", ["kind", "scopeId", "subject"])
    .index("by_scope", ["kind", "scopeId"])
    .index("by_scope_owner", ["kind", "scopeId", "isOwner"])
    .index("by_subject", ["subject"]),

  grants: defineTable({
    kind: v.string(),
    scopeId: v.string(),
    subject: v.string(),
    role: v.string(),
    grantKind: v.string(),
    reason: v.string(),
    visibility: vGrantVisibility,
    openedBy: vActor,
    openedAt: v.number(),
    expiresAt: v.number(),
    closedAt: v.optional(v.number()),
    closedBy: v.optional(vActor),
    closeReason: v.optional(
      v.union(
        v.literal("revoked"),
        v.literal("expired"),
        v.literal("scopeDeleted"),
        v.literal("redacted"),
      ),
    ),
    sessionKeys: v.array(v.string()),
    expiryJob: v.optional(v.id("_scheduled_functions")),
  })
    .index("by_scope_subject_open", ["kind", "scopeId", "subject", "closedAt"])
    .index("by_scope_open", ["kind", "scopeId", "closedAt"])
    .index("by_scope", ["kind", "scopeId"])
    .index("by_subject", ["subject"]),

  invitations: defineTable({
    kind: v.string(),
    scopeId: v.string(),
    role: v.string(),
    grant: v.optional(
      v.object({
        grantKind: v.string(),
        reason: v.string(),
        durationMs: v.number(),
        visibility: vGrantVisibility,
      }),
    ),
    target: v.string(),
    bind: v.union(v.literal("email"), v.literal("bearer"), v.literal("hook")),
    tokenHash: v.string(),
    createdBy: vActor,
    createdAt: v.number(),
    expiresAt: v.number(),
    acceptedBy: v.optional(v.string()),
    acceptedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_token", ["tokenHash"])
    .index("by_scope", ["kind", "scopeId"])
    .index("by_accepted_by", ["acceptedBy"]),

  audit: defineTable({
    at: v.number(),
    actor: vActor,
    actorSubject: v.optional(v.string()),
    action: vAuditAction,
    kind: v.string(),
    scopeId: v.string(),
    subject: v.optional(v.string()),
    /** A second subject the entry names (the previous owner on a transfer). */
    relatedSubject: v.optional(v.string()),
    role: v.optional(v.string()),
    grantId: v.optional(v.id("grants")),
    invitationId: v.optional(v.id("invitations")),
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
  })
    .index("by_scope_at", ["kind", "scopeId", "at"])
    .index("by_at", ["at"])
    .index("by_subject", ["subject"])
    .index("by_actor_subject", ["actorSubject"])
    .index("by_related_subject", ["relatedSubject"]),
});
