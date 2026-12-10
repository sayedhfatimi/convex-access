import { accessError } from "../../shared/errors.js";
import type { Actor } from "../../shared/types.js";
import { internal } from "../_generated/api.js";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx } from "../_generated/server.js";
import {
  type ActingGrant,
  actorSubjectOf,
  withAppMetadata,
  writeAudit,
} from "./audit.js";
import { requireScope } from "./scope.js";

export type GrantVisibility = Doc<"grants">["visibility"];

export type OpenGrantArgs = {
  kind: string;
  scopeId: string;
  subject: string;
  role: string;
  grantKind: string;
  reason: string;
  visibility: GrantVisibility;
  expiresAt: number;
  actor: Actor;
  /** Audit `invitationId` when the grant comes from an accepted invitation. */
  invitationId?: Id<"invitations">;
  /** The invitation to link on the grant row; left out when the owner may not learn of it. */
  link?: Id<"invitations">;
  /** App-supplied metadata for the audit entry. */
  metadata?: unknown;
  /** The grant the actor acted through, stamped on the entry. */
  acting?: ActingGrant;
};

/**
 * Open a time-limited grant: validates, inserts, schedules the exact expiry and
 * audits `grant.opened`. Shared by `grants.open` and invitation acceptance.
 */
export async function openGrant(
  ctx: MutationCtx,
  args: OpenGrantArgs,
): Promise<Id<"grants">> {
  if (args.reason.trim() === "") {
    throw accessError("INVALID", "A grant needs a reason");
  }
  const now = Date.now();
  if (!(args.expiresAt > now)) {
    throw accessError("INVALID", "A grant must expire in the future");
  }
  await requireScope(ctx, args.kind, args.scopeId);
  const grantId = await ctx.db.insert("grants", {
    kind: args.kind,
    scopeId: args.scopeId,
    subject: args.subject,
    role: args.role,
    grantKind: args.grantKind,
    reason: args.reason,
    visibility: args.visibility,
    openedBy: args.actor,
    openedBySubject: actorSubjectOf(args.actor),
    openedAt: now,
    expiresAt: args.expiresAt,
    sessionKeys: [],
    invitationId: args.link,
  });
  const expiryJob = await ctx.scheduler.runAt(
    args.expiresAt,
    internal.grants.expire,
    { grantId },
  );
  await ctx.db.patch(grantId, { expiryJob });
  await writeAudit(
    ctx,
    {
      actor: args.actor,
      action: "grant.opened",
      kind: args.kind,
      scopeId: args.scopeId,
      subject: args.subject,
      role: args.role,
      grantId,
      grantVisibility: args.visibility,
      invitationId: args.invitationId,
      reason: args.reason,
      metadata: withAppMetadata(
        {
          grantKind: args.grantKind,
          visibility: args.visibility,
          expiresAt: args.expiresAt,
        },
        args.metadata,
      ),
    },
    args.acting,
  );
  return grantId;
}

/**
 * Close an open grant, cancel its pending expiry job and audit it. A grant that
 * is already closed is left alone (no second entry). Returns whether this call
 * closed it. Used by `grants.close`, expiry and scope deletion.
 */
export async function closeGrant(
  ctx: MutationCtx,
  grant: Doc<"grants">,
  closedBy: Actor,
  closeReason: NonNullable<Doc<"grants">["closeReason"]>,
  reason?: string,
  metadata?: unknown,
  acting?: ActingGrant,
): Promise<boolean> {
  if (grant.closedAt !== undefined) return false;
  if (grant.expiryJob !== undefined && closeReason !== "expired") {
    const job = await ctx.db.system.get(grant.expiryJob);
    if (job && job.state.kind === "pending") {
      await ctx.scheduler.cancel(grant.expiryJob);
    }
  }
  await ctx.db.patch(grant._id, {
    closedAt: Date.now(),
    closedBy,
    closedBySubject: actorSubjectOf(closedBy),
    closeReason,
    expiryJob: undefined,
  });
  await writeAudit(
    ctx,
    {
      actor: closedBy,
      action: closeReason === "expired" ? "grant.expired" : "grant.closed",
      kind: grant.kind,
      scopeId: grant.scopeId,
      subject: grant.subject,
      role: grant.role,
      grantId: grant._id,
      grantVisibility: grant.visibility,
      reason,
      metadata: withAppMetadata({ closeReason }, metadata),
    },
    acting,
  );
  return true;
}
