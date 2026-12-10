import { v } from "convex/values";
import { accessError } from "../shared/errors.js";
import { vActor, vGrantVisibility } from "../shared/validators.js";
import type { Doc } from "./_generated/dataModel.js";
import { internalMutation, mutation, query } from "./_generated/server.js";
import { actingGrant, writeAudit } from "./lib/audit.js";
import { closeGrant, openGrant } from "./lib/grants.js";
import { requireScope } from "./lib/scope.js";

const SESSION_KEY_CAP = 100;
const LIST_LIMIT = 200;

const vGrant = v.object({
  grantId: v.id("grants"),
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
  invitationId: v.optional(v.id("invitations")),
});

const toGrant = (g: Doc<"grants">) => ({
  grantId: g._id,
  kind: g.kind,
  scopeId: g.scopeId,
  subject: g.subject,
  role: g.role,
  grantKind: g.grantKind,
  reason: g.reason,
  visibility: g.visibility,
  openedBy: g.openedBy,
  openedAt: g.openedAt,
  expiresAt: g.expiresAt,
  closedAt: g.closedAt,
  closedBy: g.closedBy,
  closeReason: g.closeReason,
  sessionKeys: g.sessionKeys,
  invitationId: g.invitationId,
});

export const open = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    subject: v.string(),
    role: v.string(),
    grantKind: v.string(),
    reason: v.string(),
    visibility: vGrantVisibility,
    expiresAt: v.number(),
    actor: vActor,
    metadata: v.optional(v.any()),
    /** The grants the actor acted through (one per decision); stamped on the entry. */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.id("grants"),
  handler: async (ctx, { actingGrantIds, ...args }) =>
    await openGrant(ctx, {
      ...args,
      acting: await actingGrant(ctx, actingGrantIds),
    }),
});

export const close = mutation({
  args: {
    grantId: v.id("grants"),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
    /** The grants the actor acted through (one per decision); stamped on the entry. */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { grantId, actor, reason, metadata, actingGrantIds },
  ) => {
    const grant = await ctx.db.get(grantId);
    if (!grant) throw accessError("NOT_FOUND", "Grant does not exist");
    await closeGrant(
      ctx,
      grant,
      actor,
      "revoked",
      reason,
      metadata,
      await actingGrant(ctx, actingGrantIds),
    );
    return null;
  },
});

/** Scheduled at `expiresAt`; closes the grant if it is still open. */
export const expire = internalMutation({
  args: { grantId: v.id("grants") },
  returns: v.null(),
  handler: async (ctx, { grantId }) => {
    const grant = await ctx.db.get(grantId);
    if (!grant) return null;
    await closeGrant(ctx, grant, { type: "system", name: "expiry" }, "expired");
    return null;
  },
});

/**
 * Record that a session used this grant. Returns true only when this call
 * recorded a new key; a closed grant records nothing and returns false.
 */
export const markSession = mutation({
  args: { grantId: v.id("grants"), sessionKey: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { grantId, sessionKey }) => {
    const grant = await ctx.db.get(grantId);
    if (!grant) throw accessError("NOT_FOUND", "Grant does not exist");
    if (grant.closedAt !== undefined || grant.expiresAt <= Date.now()) {
      return false;
    }
    if (grant.sessionKeys.includes(sessionKey)) return false;
    await ctx.db.patch(grantId, {
      sessionKeys: [...grant.sessionKeys, sessionKey].slice(-SESSION_KEY_CAP),
    });
    await writeAudit(ctx, {
      actor: { type: "system", name: "session" },
      action: "grant.sessionOpened",
      kind: grant.kind,
      scopeId: grant.scopeId,
      subject: grant.subject,
      role: grant.role,
      grantId,
      grantVisibility: grant.visibility,
      metadata: { sessionKey },
    });
    return true;
  },
});

export const get = query({
  args: { grantId: v.id("grants") },
  returns: v.union(v.null(), vGrant),
  handler: async (ctx, { grantId }) => {
    const grant = await ctx.db.get(grantId);
    return grant ? toGrant(grant) : null;
  },
});

export const list = query({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    view: v.union(v.literal("owner"), v.literal("admin")),
    includeClosed: v.boolean(),
  },
  returns: v.array(vGrant),
  handler: async (ctx, { kind, scopeId, view, includeClosed }) => {
    await requireScope(ctx, kind, scopeId);
    // Bounded at LIST_LIMIT rows from the index. The owner view's visibility
    // filter runs after that bound, so an owner view of a scope with more than
    // LIST_LIMIT newer hidden grants can return fewer rows; admin is exact.
    const rows = includeClosed
      ? await ctx.db
          .query("grants")
          .withIndex("by_scope", (q) =>
            q.eq("kind", kind).eq("scopeId", scopeId),
          )
          .order("desc")
          .take(LIST_LIMIT)
      : await ctx.db
          .query("grants")
          .withIndex("by_scope_open", (q) =>
            q.eq("kind", kind).eq("scopeId", scopeId).eq("closedAt", undefined),
          )
          .order("desc")
          .take(LIST_LIMIT);
    return rows
      .filter((g) => {
        if (view === "admin") return true;
        if (g.visibility === "hidden") return false;
        return g.visibility === "visible" || g.closedAt !== undefined;
      })
      .map(toGrant);
  },
});

/**
 * The subject's open grants (closed ones never appear), across every scope or
 * in one kind, at most 200, each with whether the subject's membership in
 * that scope is suspended. Expiry is left to the caller: a grant past its
 * `expiresAt` stays open until its expiry job runs.
 */
export const ofSubject = query({
  args: { subject: v.string(), kind: v.optional(v.string()) },
  returns: v.array(
    v.object({
      grantId: v.id("grants"),
      kind: v.string(),
      scopeId: v.string(),
      role: v.string(),
      grantKind: v.string(),
      reason: v.string(),
      expiresAt: v.number(),
      suspended: v.boolean(),
    }),
  ),
  handler: async (ctx, { subject, kind }) => {
    // The index puts open rows first, so closed grants never crowd them out.
    const rows = await ctx.db
      .query("grants")
      .withIndex("by_subject_open", (q) =>
        kind === undefined
          ? q.eq("subject", subject).eq("closedAt", undefined)
          : q.eq("subject", subject).eq("closedAt", undefined).eq("kind", kind),
      )
      .take(LIST_LIMIT);
    return await Promise.all(
      rows.map(async (g) => {
        const membership = await ctx.db
          .query("memberships")
          .withIndex("by_scope_subject", (q) =>
            q
              .eq("kind", g.kind)
              .eq("scopeId", g.scopeId)
              .eq("subject", subject),
          )
          .unique();
        return {
          grantId: g._id,
          kind: g.kind,
          scopeId: g.scopeId,
          role: g.role,
          grantKind: g.grantKind,
          reason: g.reason,
          expiresAt: g.expiresAt,
          suspended: membership?.suspendedAt !== undefined,
        };
      }),
    );
  },
});
