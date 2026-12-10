import { v } from "convex/values";
import { normalizeEmail } from "../shared/email.js";
import { accessError } from "../shared/errors.js";
import { vActor, vGrantVisibility } from "../shared/validators.js";
import type { Doc } from "./_generated/dataModel.js";
import { mutation, query } from "./_generated/server.js";
import {
  actingGrant,
  actorSubjectOf,
  hiddenFromOwner,
  strictest,
  withAppMetadata,
  writeAudit,
} from "./lib/audit.js";
import { openGrant } from "./lib/grants.js";
import { changeMemberRole, findMember, insertMember } from "./lib/members.js";
import { requireScope } from "./lib/scope.js";

const vState = v.union(
  v.literal("pending"),
  v.literal("accepted"),
  v.literal("revoked"),
  v.literal("expired"),
);
type State = "pending" | "accepted" | "revoked" | "expired";

const vBind = v.union(
  v.literal("email"),
  v.literal("bearer"),
  v.literal("hook"),
);

const vGrantSpec = v.object({
  grantKind: v.string(),
  reason: v.string(),
  durationMs: v.number(),
  visibility: vGrantVisibility,
});

function stateOf(inv: Doc<"invitations">, now: number): State {
  if (inv.revokedAt !== undefined) return "revoked";
  if (inv.acceptedAt !== undefined) return "accepted";
  if (inv.expiresAt <= now) return "expired";
  return "pending";
}

const vInvitationView = v.object({
  invitationId: v.id("invitations"),
  kind: v.string(),
  scopeId: v.string(),
  role: v.string(),
  grantKind: v.optional(v.string()),
  target: v.string(),
  bind: vBind,
  expiresAt: v.number(),
  state: vState,
});

/** Never includes `tokenHash`. */
const toView = (inv: Doc<"invitations">, now: number) => ({
  invitationId: inv._id,
  kind: inv.kind,
  scopeId: inv.scopeId,
  role: inv.role,
  grantKind: inv.grant?.grantKind,
  target: inv.target,
  bind: inv.bind,
  expiresAt: inv.expiresAt,
  state: stateOf(inv, now),
});

export const create = mutation({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    role: v.string(),
    grant: v.optional(vGrantSpec),
    target: v.string(),
    bind: vBind,
    tokenHash: v.string(),
    expiresAt: v.number(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
    /**
     * The grants the actor acted through (one per decision); stamped on the
     * entry and kept on the invitation, so its acceptance is stamped too.
     */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.id("invitations"),
  handler: async (ctx, args) => {
    const now = Date.now();
    if (!(args.expiresAt > now)) {
      throw accessError("INVALID", "An invitation must expire in the future");
    }
    if (args.grant) {
      if (args.grant.reason.trim() === "") {
        throw accessError("INVALID", "A grant needs a reason");
      }
      if (!(args.grant.durationMs > 0)) {
        throw accessError("INVALID", "A grant needs a positive duration");
      }
    }
    await requireScope(ctx, args.kind, args.scopeId);
    const target =
      args.bind === "email" ? normalizeEmail(args.target) : args.target;
    if (args.bind === "email" && (target === "" || !target.includes("@"))) {
      throw accessError("INVALID", "An email invitation needs an email target");
    }
    const duplicate = await ctx.db
      .query("invitations")
      .withIndex("by_token", (q) => q.eq("tokenHash", args.tokenHash))
      .first();
    if (duplicate) {
      throw accessError("CONFLICT", "An invitation with this token exists");
    }
    const acting = await actingGrant(ctx, args.actingGrantIds);
    const id = await ctx.db.insert("invitations", {
      kind: args.kind,
      scopeId: args.scopeId,
      role: args.role,
      grant: args.grant,
      target,
      bind: args.bind,
      tokenHash: args.tokenHash,
      createdBy: args.actor,
      createdBySubject: actorSubjectOf(args.actor),
      createdAt: now,
      expiresAt: args.expiresAt,
      actingGrantId: acting?.grantId,
      actingGrantVisibility: acting?.visibility,
    });
    // The token hash is never audited.
    await writeAudit(
      ctx,
      {
        actor: args.actor,
        action: "invitation.created",
        kind: args.kind,
        scopeId: args.scopeId,
        role: args.role,
        invitationId: id,
        grantVisibility: args.grant?.visibility,
        reason: args.reason,
        metadata: withAppMetadata(
          {
            target,
            bind: args.bind,
            expiresAt: args.expiresAt,
            grantKind: args.grant?.grantKind,
          },
          args.metadata,
        ),
      },
      acting,
    );
    return id;
  },
});

/** One invitation's view by id (never its hash); `null` when there is none. */
export const get = query({
  args: { invitationId: v.id("invitations") },
  returns: v.union(v.null(), vInvitationView),
  handler: async (ctx, { invitationId }) => {
    const inv = await ctx.db.get(invitationId);
    return inv ? toView(inv, Date.now()) : null;
  },
});

export const peek = query({
  args: { tokenHash: v.string() },
  returns: v.union(v.null(), vInvitationView),
  handler: async (ctx, { tokenHash }) => {
    const inv = await ctx.db
      .query("invitations")
      .withIndex("by_token", (q) => q.eq("tokenHash", tokenHash))
      .first();
    return inv ? toView(inv, Date.now()) : null;
  },
});

export const accept = mutation({
  args: {
    tokenHash: v.string(),
    subject: v.string(),
    email: v.optional(v.string()),
    emailVerified: v.optional(v.boolean()),
    replaceIfBelow: v.array(v.string()),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
    /**
     * The grants the accepting actor acted through, if any. Combined with the
     * grant the invitation's creator acted through; the strictest is stamped
     * on every entry acceptance writes.
     */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.union(
    v.object({
      kind: v.string(),
      scopeId: v.string(),
      outcome: v.literal("membership"),
      role: v.string(),
    }),
    v.object({
      kind: v.string(),
      scopeId: v.string(),
      outcome: v.literal("grant"),
      grantId: v.id("grants"),
    }),
  ),
  handler: async (ctx, args) => {
    const inv = await ctx.db
      .query("invitations")
      .withIndex("by_token", (q) => q.eq("tokenHash", args.tokenHash))
      .first();
    if (!inv) throw accessError("NOT_FOUND", "Invitation not found");
    const now = Date.now();
    if (inv.revokedAt !== undefined || inv.acceptedAt !== undefined) {
      throw accessError("CONFLICT", "Invitation is no longer open");
    }
    if (inv.expiresAt <= now) {
      throw accessError("INVALID", "Invitation has expired");
    }
    // Nobody accepts their own invitation: it would renew a grant past its
    // limit, or turn a grant into a membership, with no one else involved.
    if (
      inv.createdBySubject !== undefined &&
      inv.createdBySubject === args.subject
    ) {
      throw accessError("FORBIDDEN", "You can't accept your own invitation");
    }
    // [D4] Email binding, deny by default: needs a non-blank email equal to the
    // target AND `emailVerified === true` (a missing claim is refused). "bearer"
    // and "hook" ignore the email; for "hook" the client enforces acceptCheck.
    const email = normalizeEmail(args.email ?? "");
    if (
      inv.bind === "email" &&
      !(email !== "" && email === inv.target && args.emailVerified === true)
    ) {
      throw accessError(
        "FORBIDDEN",
        "This invitation is bound to another verified email",
      );
    }
    const { kind, scopeId } = inv;
    // What follows from the invitation stays hidden from the owner as long as
    // the grant its creator acted through would be.
    const acting = strictest([
      inv.actingGrantVisibility === undefined
        ? undefined
        : { grantId: inv.actingGrantId, visibility: inv.actingGrantVisibility },
      await actingGrant(ctx, args.actingGrantIds),
    ]);
    // Link the invitation on the access it creates, unless its creator acted
    // through a grant the owner can't see: an id their `list` never returns
    // would tell them that hidden activity happened.
    const link =
      inv.actingGrantVisibility === undefined ||
      inv.actingGrantVisibility === "visible"
        ? inv._id
        : undefined;
    const base = {
      kind,
      scopeId,
      subject: args.subject,
      role: inv.role,
      actor: args.actor,
      invitationId: inv._id,
      link,
      reason: args.reason,
      metadata: args.metadata,
      acting,
    };
    // Resolve the outcome first so a refusal leaves nothing behind (the
    // mutation rolls back anyway, but this keeps the order of checks clear).
    const existing = inv.grant
      ? null
      : await findMember(ctx, kind, scopeId, args.subject);
    if (existing?.suspendedAt !== undefined) {
      throw accessError(
        "CONFLICT",
        `${args.subject} is suspended; resume them before inviting`,
      );
    }
    await requireScope(ctx, kind, scopeId);
    await ctx.db.patch(inv._id, { acceptedBy: args.subject, acceptedAt: now });
    await writeAudit(
      ctx,
      {
        actor: args.actor,
        action: "invitation.accepted",
        kind,
        scopeId,
        subject: args.subject,
        role: inv.role,
        invitationId: inv._id,
        grantVisibility: inv.grant?.visibility,
        reason: args.reason,
        metadata: withAppMetadata(undefined, args.metadata),
      },
      acting,
    );
    if (inv.grant) {
      const grantId = await openGrant(ctx, {
        kind,
        scopeId,
        subject: args.subject,
        role: inv.role,
        grantKind: inv.grant.grantKind,
        reason: inv.grant.reason,
        visibility: inv.grant.visibility,
        expiresAt: now + inv.grant.durationMs,
        actor: args.actor,
        invitationId: inv._id,
        link,
        metadata: args.metadata,
        acting,
      });
      return { kind, scopeId, outcome: "grant" as const, grantId };
    }
    if (!existing) {
      await insertMember(ctx, base);
      return { kind, scopeId, outcome: "membership" as const, role: inv.role };
    }
    if (args.replaceIfBelow.includes(existing.role)) {
      await changeMemberRole(ctx, existing, base);
      return { kind, scopeId, outcome: "membership" as const, role: inv.role };
    }
    // Equal or higher role: unchanged, only invitation.accepted is written.
    return {
      kind,
      scopeId,
      outcome: "membership" as const,
      role: existing.role,
    };
  },
});

/**
 * Revoke an open invitation. With `scope`, an invitation of another scope is
 * `NOT_FOUND`, as if it didn't exist.
 */
export const revoke = mutation({
  args: {
    invitationId: v.id("invitations"),
    actor: vActor,
    scope: v.optional(v.object({ kind: v.string(), scopeId: v.string() })),
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
    /** The grants the actor acted through (one per decision); stamped on the entry. */
    actingGrantIds: v.optional(v.array(v.id("grants"))),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { invitationId, actor, scope, reason, metadata, actingGrantIds },
  ) => {
    const inv = await ctx.db.get(invitationId);
    if (
      !inv ||
      (scope && (inv.kind !== scope.kind || inv.scopeId !== scope.scopeId))
    ) {
      throw accessError("NOT_FOUND", "Invitation not found");
    }
    if (inv.revokedAt !== undefined || inv.acceptedAt !== undefined) {
      throw accessError("CONFLICT", "Invitation is no longer open");
    }
    await ctx.db.patch(invitationId, { revokedAt: Date.now() });
    await writeAudit(
      ctx,
      {
        actor,
        action: "invitation.revoked",
        kind: inv.kind,
        scopeId: inv.scopeId,
        role: inv.role,
        invitationId,
        grantVisibility: inv.grant?.visibility,
        reason,
        metadata: withAppMetadata(undefined, metadata),
      },
      // As with acceptance: hidden as long as the creator's acting grant is.
      strictest([
        inv.actingGrantVisibility === undefined
          ? undefined
          : {
              grantId: inv.actingGrantId,
              visibility: inv.actingGrantVisibility,
            },
        await actingGrant(ctx, actingGrantIds),
      ]),
    );
    return null;
  },
});

/**
 * Newest first, at most 200 read via `by_scope`. The state filter applies after
 * the read: invitations are not on the hot path. `view: "owner"` drops
 * invitations carrying a `hidden` grant, and an `afterClose` one until the
 * grant it opened is closed (never accepted: hidden), by the audit owner-view
 * rule. It also drops one created through a grant while that grant would be
 * hidden (`hidden` always, `afterClose` until it closes). `"admin"` lists
 * everything.
 */
export const list = query({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    view: v.union(v.literal("owner"), v.literal("admin")),
    state: v.optional(vState),
  },
  returns: v.array(vInvitationView),
  handler: async (ctx, { kind, scopeId, view, state }) => {
    const rows = await ctx.db
      .query("invitations")
      .withIndex("by_scope", (q) => q.eq("kind", kind).eq("scopeId", scopeId))
      .order("desc")
      .take(200);
    const now = Date.now();
    const out = [];
    for (const r of rows) {
      if (
        view === "owner" &&
        (await hiddenFromOwner(ctx, {
          invitationId: r._id,
          grantVisibility: r.grant?.visibility ?? "visible",
          actingGrantId: r.actingGrantId,
          actingGrantVisibility: r.actingGrantVisibility,
        }))
      ) {
        continue;
      }
      const shown = toView(r, now);
      if (state === undefined || shown.state === state) out.push(shown);
    }
    return out;
  },
});
