import { v } from "convex/values";
import { accessError } from "../shared/errors.js";
import { vActor } from "../shared/validators.js";
import { mutation } from "./_generated/server.js";
import { actorSubjectOf, withAppMetadata, writeAudit } from "./lib/audit.js";
import { phase, runPhases } from "./lib/batch.js";
import { closeGrant } from "./lib/grants.js";
import { requireScope } from "./lib/scope.js";

/**
 * Create a scope, with its first member in the same mutation and the same
 * `scope.created` entry: `owner` (owned kinds, `isOwner: true`) or `member`
 * (other kinds). At most one of the two.
 */
export const create = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    owner: v.optional(v.object({ subject: v.string(), role: v.string() })),
    member: v.optional(v.object({ subject: v.string(), role: v.string() })),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { kind, scopeId, owner, member, actor, reason, metadata },
  ) => {
    if (owner && member) {
      throw accessError("INVALID", "Give an owner or a first member, not both");
    }
    const first = owner ?? member;
    const existing = await ctx.db
      .query("scopes")
      .withIndex("by_kind_scope", (q) =>
        q.eq("kind", kind).eq("scopeId", scopeId),
      )
      .first();
    if (existing) {
      throw accessError("CONFLICT", `Scope ${kind}:${scopeId} already exists`);
    }
    const now = Date.now();
    await ctx.db.insert("scopes", { kind, scopeId, createdAt: now });
    if (first) {
      await ctx.db.insert("memberships", {
        kind,
        scopeId,
        subject: first.subject,
        role: first.role,
        isOwner: owner !== undefined,
        grantedBy: actor,
        grantedBySubject: actorSubjectOf(actor),
        createdAt: now,
        updatedAt: now,
      });
    }
    await writeAudit(ctx, {
      actor,
      action: "scope.created",
      kind,
      scopeId,
      subject: first?.subject,
      role: first?.role,
      reason,
      metadata: withAppMetadata(undefined, metadata),
    });
    return null;
  },
});

/**
 * Delete a scope [D8]: its memberships and invitations, its grants (open ones
 * are closed first with `scopeDeleted`, cancelling expiry jobs), then the scope
 * row once nothing remains. Audit entries stay. At most 500 rows per call:
 * call again while `more` is true. Every call that changed something writes
 * one `scope.deleted` entry with `{ more }` in its metadata.
 */
export const remove = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
  },
  returns: v.object({ more: v.boolean() }),
  handler: async (ctx, { kind, scopeId, actor, reason, metadata }) => {
    const scope = await requireScope(ctx, kind, scopeId);
    const { changed: done, more } = await runPhases([
      phase(
        (n) =>
          ctx.db
            .query("grants")
            .withIndex("by_scope", (q) =>
              q.eq("kind", kind).eq("scopeId", scopeId),
            )
            .take(n),
        async (grant) => {
          await closeGrant(ctx, grant, actor, "scopeDeleted", reason);
          await ctx.db.delete(grant._id);
        },
      ),
      phase(
        (n) =>
          ctx.db
            .query("memberships")
            .withIndex("by_scope", (q) =>
              q.eq("kind", kind).eq("scopeId", scopeId),
            )
            .take(n),
        (m) => ctx.db.delete(m._id),
      ),
      phase(
        (n) =>
          ctx.db
            .query("invitations")
            .withIndex("by_scope", (q) =>
              q.eq("kind", kind).eq("scopeId", scopeId),
            )
            .take(n),
        (i) => ctx.db.delete(i._id),
      ),
    ]);
    let changed = done;
    if (!more) {
      await ctx.db.delete(scope._id);
      changed++;
    }
    if (changed > 0) {
      await writeAudit(ctx, {
        actor,
        action: "scope.deleted",
        kind,
        scopeId,
        reason,
        metadata: withAppMetadata({ more }, metadata),
      });
    }
    return { more };
  },
});
