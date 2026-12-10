import type { Actor } from "../../shared/types.js";
import type { Doc } from "../_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "../_generated/server.js";
import {
  type ActingGrant,
  actorSubjectOf,
  withAppMetadata,
  writeAudit,
} from "./audit.js";

export async function findMember(
  ctx: QueryCtx,
  kind: string,
  scopeId: string,
  subject: string,
) {
  return await ctx.db
    .query("memberships")
    .withIndex("by_scope_subject", (q) =>
      q.eq("kind", kind).eq("scopeId", scopeId).eq("subject", subject),
    )
    .first();
}

type Target = {
  kind: string;
  scopeId: string;
  subject: string;
  role: string;
  actor: Actor;
  reason?: string;
  invitationId?: Doc<"audit">["invitationId"];
  /**
   * The invitation to link on the row (follows `grantedBy`: an `assign` without
   * one clears it). Left out when the owner may not learn of the invitation.
   */
  link?: Doc<"memberships">["invitationId"];
  /** App-supplied metadata for the audit entry. */
  metadata?: unknown;
  /** The grant the actor acted through, stamped on the entry. */
  acting?: ActingGrant;
};

/** Insert a non-owner membership and audit `member.assigned`. */
export async function insertMember(ctx: MutationCtx, a: Target) {
  const now = Date.now();
  await ctx.db.insert("memberships", {
    kind: a.kind,
    scopeId: a.scopeId,
    subject: a.subject,
    role: a.role,
    isOwner: false,
    grantedBy: a.actor,
    grantedBySubject: actorSubjectOf(a.actor),
    createdAt: now,
    updatedAt: now,
    invitationId: a.link,
  });
  await writeAudit(
    ctx,
    {
      actor: a.actor,
      action: "member.assigned",
      kind: a.kind,
      scopeId: a.scopeId,
      subject: a.subject,
      role: a.role,
      invitationId: a.invitationId,
      reason: a.reason,
      metadata: withAppMetadata(undefined, a.metadata),
    },
    a.acting,
  );
}

/**
 * Change an existing member's role and audit `member.roleChanged`. `isOwner`
 * and `suspendedAt` are left as they are: a role change moves neither.
 */
export async function changeMemberRole(
  ctx: MutationCtx,
  existing: Doc<"memberships">,
  a: Target,
) {
  await ctx.db.patch(existing._id, {
    role: a.role,
    grantedBy: a.actor,
    grantedBySubject: actorSubjectOf(a.actor),
    // undefined removes a link left by an earlier invitation
    invitationId: a.link,
    updatedAt: Date.now(),
  });
  await writeAudit(
    ctx,
    {
      actor: a.actor,
      action: "member.roleChanged",
      kind: a.kind,
      scopeId: a.scopeId,
      subject: a.subject,
      role: a.role,
      invitationId: a.invitationId,
      reason: a.reason,
      metadata: withAppMetadata({ from: existing.role }, a.metadata),
    },
    a.acting,
  );
}
