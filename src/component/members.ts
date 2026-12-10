import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import { accessError } from "../shared/errors.js";
import { vActor } from "../shared/validators.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "./_generated/server.js";
import { mutation, query } from "./_generated/server.js";
import { actingGrant, withAppMetadata, writeAudit } from "./lib/audit.js";
import { changeMemberRole, findMember, insertMember } from "./lib/members.js";
import { requireScope } from "./lib/scope.js";

const vMember = v.object({
  subject: v.string(),
  role: v.string(),
  isOwner: v.boolean(),
  suspended: v.boolean(),
  grantedBy: vActor,
  createdAt: v.number(),
  updatedAt: v.number(),
  invitationId: v.optional(v.id("invitations")),
});

const toMember = (m: Doc<"memberships">) => ({
  subject: m.subject,
  role: m.role,
  isOwner: m.isOwner,
  suspended: m.suspendedAt !== undefined,
  grantedBy: m.grantedBy,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt,
  invitationId: m.invitationId,
});

async function requireMember(
  ctx: QueryCtx,
  kind: string,
  scopeId: string,
  subject: string,
): Promise<Doc<"memberships">> {
  await requireScope(ctx, kind, scopeId);
  const member = await findMember(ctx, kind, scopeId, subject);
  if (!member) {
    throw accessError(
      "NOT_FOUND",
      `${subject} is not a member of ${kind}:${scopeId}`,
    );
  }
  return member;
}

function refuseOwner(member: Doc<"memberships">, what: string) {
  if (member.isOwner) {
    throw accessError(
      "CONFLICT",
      `The owner cannot be ${what}; transfer ownership first`,
    );
  }
}

/** Remove a member; the shared body of `revoke` and `leave`. */
async function removeMember(
  ctx: MutationCtx,
  args: {
    kind: string;
    scopeId: string;
    subject: string;
    actor: Doc<"audit">["actor"];
    reason?: string;
    metadata?: unknown;
    actingGrantIds?: Id<"grants">[];
  },
  action: "member.revoked" | "member.left",
  what: string,
) {
  const { kind, scopeId, subject, actor, reason, metadata } = args;
  const member = await requireMember(ctx, kind, scopeId, subject);
  refuseOwner(member, what);
  await ctx.db.delete(member._id);
  await writeAudit(
    ctx,
    {
      actor,
      action,
      kind,
      scopeId,
      subject,
      role: member.role,
      reason,
      metadata: withAppMetadata(undefined, metadata),
    },
    await actingGrant(ctx, args.actingGrantIds),
  );
  return null;
}

export const get = query({
  args: { kind: v.string(), scopeId: v.string(), subject: v.string() },
  returns: v.union(v.null(), vMember),
  handler: async (ctx, { kind, scopeId, subject }) => {
    const member = await findMember(ctx, kind, scopeId, subject);
    return member ? toMember(member) : null;
  },
});

export const list = query({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(vMember),
  handler: async (ctx, { kind, scopeId, paginationOpts }) => {
    const page = await ctx.db
      .query("memberships")
      .withIndex("by_scope", (q) => q.eq("kind", kind).eq("scopeId", scopeId))
      .paginate(paginationOpts);
    return { ...page, page: page.page.map(toMember) };
  },
});

export const ofSubject = query({
  args: { subject: v.string(), kind: v.optional(v.string()) },
  returns: v.array(
    v.object({
      kind: v.string(),
      scopeId: v.string(),
      role: v.string(),
      isOwner: v.boolean(),
      suspended: v.boolean(),
    }),
  ),
  handler: async (ctx, { subject, kind }) => {
    // At most 200; with a kind, the bound applies within that kind.
    const rows = await ctx.db
      .query("memberships")
      .withIndex("by_subject_kind", (q) =>
        kind === undefined
          ? q.eq("subject", subject)
          : q.eq("subject", subject).eq("kind", kind),
      )
      .take(200);
    return rows.map((m) => ({
      kind: m.kind,
      scopeId: m.scopeId,
      role: m.role,
      isOwner: m.isOwner,
      suspended: m.suspendedAt !== undefined,
    }));
  },
});

export const assign = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    subject: v.string(),
    role: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
    /** The grants the actor acted through (one per decision); stamped on the entry. */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.union(
    v.literal("assigned"),
    v.literal("changed"),
    v.literal("unchanged"),
  ),
  handler: async (ctx, args) => {
    const { kind, scopeId, subject, role } = args;
    await requireScope(ctx, kind, scopeId);
    const existing = await findMember(ctx, kind, scopeId, subject);
    const target = {
      ...args,
      acting: await actingGrant(ctx, args.actingGrantIds),
    };
    if (!existing) {
      await insertMember(ctx, target);
      return "assigned" as const;
    }
    if (existing.role === role) return "unchanged" as const;
    await changeMemberRole(ctx, existing, target);
    return "changed" as const;
  },
});

export const revoke = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    subject: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
    /** The grants the actor acted through (one per decision); stamped on the entry. */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.null(),
  handler: async (ctx, args) =>
    await removeMember(ctx, args, "member.revoked", "revoked"),
});

/** A member leaves; `actor` is a user actor and `actor.subject` is who leaves. */
export const leave = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
  },
  returns: v.null(),
  handler: async (ctx, { kind, scopeId, actor, reason, metadata }) => {
    if (actor.type !== "user") {
      throw accessError("INVALID", "Only a user can leave a scope");
    }
    return await removeMember(
      ctx,
      { kind, scopeId, subject: actor.subject, actor, reason, metadata },
      "member.left",
      "removed by leaving",
    );
  },
});

export const suspend = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    subject: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
    /** The grants the actor acted through (one per decision); stamped on the entry. */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { kind, scopeId, subject, actor, reason, metadata, actingGrantIds },
  ) => {
    const member = await requireMember(ctx, kind, scopeId, subject);
    refuseOwner(member, "suspended");
    if (member.suspendedAt !== undefined) return null;
    const now = Date.now();
    await ctx.db.patch(member._id, { suspendedAt: now, updatedAt: now });
    await writeAudit(
      ctx,
      {
        actor,
        action: "member.suspended",
        kind,
        scopeId,
        subject,
        role: member.role,
        reason,
        metadata: withAppMetadata(undefined, metadata),
      },
      await actingGrant(ctx, actingGrantIds),
    );
    return null;
  },
});

export const resume = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    subject: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
    /** The grants the actor acted through (one per decision); stamped on the entry. */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { kind, scopeId, subject, actor, reason, metadata, actingGrantIds },
  ) => {
    const member = await requireMember(ctx, kind, scopeId, subject);
    if (member.suspendedAt === undefined) return null;
    await ctx.db.patch(member._id, {
      suspendedAt: undefined,
      updatedAt: Date.now(),
    });
    await writeAudit(
      ctx,
      {
        actor,
        action: "member.resumed",
        kind,
        scopeId,
        subject,
        role: member.role,
        reason,
        metadata: withAppMetadata(undefined, metadata),
      },
      await actingGrant(ctx, actingGrantIds),
    );
    return null;
  },
});

/**
 * Move the owner flag to an unsuspended member. Both keep their roles. A scope
 * with no owner (a legacy scope created without one) takes the flag, and the
 * entry records `from: null`.
 */
export const transferOwnership = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    to: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
  },
  returns: v.null(),
  handler: async (ctx, { kind, scopeId, to, actor, reason, metadata }) => {
    await requireScope(ctx, kind, scopeId);
    const target = await findMember(ctx, kind, scopeId, to);
    if (!target) {
      throw accessError(
        "CONFLICT",
        `${to} is not a member of ${kind}:${scopeId} and cannot own`,
      );
    }
    if (target.isOwner) {
      throw accessError("CONFLICT", `${to} already owns ${kind}:${scopeId}`);
    }
    if (target.suspendedAt !== undefined) {
      throw accessError("CONFLICT", `${to} is suspended and cannot own`);
    }
    const current = await ctx.db
      .query("memberships")
      .withIndex("by_scope_owner", (q) =>
        q.eq("kind", kind).eq("scopeId", scopeId).eq("isOwner", true),
      )
      .first();
    const now = Date.now();
    if (current) {
      await ctx.db.patch(current._id, { isOwner: false, updatedAt: now });
    }
    await ctx.db.patch(target._id, { isOwner: true, updatedAt: now });
    await writeAudit(ctx, {
      actor,
      action: "owner.transferred",
      kind,
      scopeId,
      subject: to,
      role: target.role,
      reason,
      relatedSubject: current?.subject,
      metadata: withAppMetadata({ from: current?.subject ?? null }, metadata),
    });
    return null;
  },
});
