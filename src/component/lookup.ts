import { v } from "convex/values";
import { query } from "./_generated/server.js";

/**
 * Everything the client needs to evaluate one check: the subject's membership
 * and their open grants. Closed grants are excluded here; expiry is applied by
 * `evaluate`, which knows the clock.
 */
export const get = query({
  args: { kind: v.string(), scopeId: v.string(), subject: v.string() },
  returns: v.object({
    membership: v.union(
      v.null(),
      v.object({
        role: v.string(),
        isOwner: v.boolean(),
        suspended: v.boolean(),
      }),
    ),
    grants: v.array(
      v.object({
        grantId: v.string(),
        role: v.string(),
        grantKind: v.string(),
        expiresAt: v.number(),
      }),
    ),
  }),
  handler: async (ctx, { kind, scopeId, subject }) => {
    const member = await ctx.db
      .query("memberships")
      .withIndex("by_scope_subject", (q) =>
        q.eq("kind", kind).eq("scopeId", scopeId).eq("subject", subject),
      )
      .first();
    const rows = await ctx.db
      .query("grants")
      .withIndex("by_scope_subject_open", (q) =>
        q
          .eq("kind", kind)
          .eq("scopeId", scopeId)
          .eq("subject", subject)
          .eq("closedAt", undefined),
      )
      .collect();
    return {
      membership: member
        ? {
            role: member.role,
            isOwner: member.isOwner,
            suspended: member.suspendedAt !== undefined,
          }
        : null,
      grants: rows.map((g) => ({
        grantId: g._id,
        role: g.role,
        grantKind: g.grantKind,
        expiresAt: g.expiresAt,
      })),
    };
  },
});
