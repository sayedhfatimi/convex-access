import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  vActor,
  vAuditAction,
  vGrantVisibility,
} from "../shared/validators.js";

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
    grantedBySubject: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    suspendedAt: v.optional(v.number()),
    /** The invitation that gave this membership its current role, when one did. */
    invitationId: v.optional(v.id("invitations")),
  })
    .index("by_granted_by", ["grantedBySubject"])
    .index("by_scope_subject", ["kind", "scopeId", "subject"])
    .index("by_scope", ["kind", "scopeId"])
    .index("by_scope_owner", ["kind", "scopeId", "isOwner"])
    .index("by_subject", ["subject"])
    .index("by_subject_kind", ["subject", "kind"])
    .index("by_subject_owner", ["subject", "isOwner"]),

  grants: defineTable({
    kind: v.string(),
    scopeId: v.string(),
    subject: v.string(),
    role: v.string(),
    grantKind: v.string(),
    reason: v.string(),
    visibility: vGrantVisibility,
    openedBy: vActor,
    openedBySubject: v.optional(v.string()),
    openedAt: v.number(),
    expiresAt: v.number(),
    closedAt: v.optional(v.number()),
    closedBy: v.optional(vActor),
    closedBySubject: v.optional(v.string()),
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
    /** The invitation whose acceptance opened this grant, when one did. */
    invitationId: v.optional(v.id("invitations")),
  })
    .index("by_scope_subject_open", ["kind", "scopeId", "subject", "closedAt"])
    .index("by_scope_open", ["kind", "scopeId", "closedAt"])
    .index("by_scope", ["kind", "scopeId"])
    .index("by_subject", ["subject"])
    .index("by_subject_open", ["subject", "closedAt", "kind"])
    .index("by_opened_by", ["openedBySubject"])
    .index("by_closed_by", ["closedBySubject"]),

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
    createdBySubject: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    acceptedBy: v.optional(v.string()),
    acceptedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    /** The grant the creator acted through, when there was one. */
    actingGrantId: v.optional(v.id("grants")),
    /** That grant's visibility (the strictest, when several were involved). */
    actingGrantVisibility: v.optional(vGrantVisibility),
  })
    .index("by_token", ["tokenHash"])
    .index("by_target", ["target"])
    .index("by_scope", ["kind", "scopeId"])
    .index("by_accepted_by", ["acceptedBy"])
    .index("by_created_by", ["createdBySubject"]),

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
    /** Visibility of the grant a grant-related entry is about. */
    grantVisibility: v.optional(vGrantVisibility),
    /** The grant the actor made the change through, when there was one. */
    actingGrantId: v.optional(v.id("grants")),
    /** That grant's visibility (the strictest, when several were involved). */
    actingGrantVisibility: v.optional(vGrantVisibility),
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
  })
    .index("by_scope_at", ["kind", "scopeId", "at"])
    .index("by_at", ["at"])
    .index("by_subject", ["subject"])
    .index("by_actor_subject", ["actorSubject"])
    .index("by_related_subject", ["relatedSubject"])
    .index("by_invitation", ["invitationId"]),
});
