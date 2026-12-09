import { v } from "convex/values";
import { accessError } from "../shared/errors.js";
import { vActor } from "../shared/validators.js";
import { mutation } from "./_generated/server.js";
import { writeAudit } from "./lib/audit.js";

/** Create a scope, and its owner in the same mutation when one is given. */
export const create = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    owner: v.optional(v.object({ subject: v.string(), role: v.string() })),
    actor: vActor,
  },
  returns: v.null(),
  handler: async (ctx, { kind, scopeId, owner, actor }) => {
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
    if (owner) {
      await ctx.db.insert("memberships", {
        kind,
        scopeId,
        subject: owner.subject,
        role: owner.role,
        isOwner: true,
        grantedBy: actor,
        createdAt: now,
        updatedAt: now,
      });
    }
    await writeAudit(ctx, {
      actor,
      action: "scope.created",
      kind,
      scopeId,
      subject: owner?.subject,
      role: owner?.role,
    });
    return null;
  },
});
