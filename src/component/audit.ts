import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { normalizeEmail } from "../shared/email.js";
import { accessError } from "../shared/errors.js";
import { newToken } from "../shared/token.js";
import type { Actor } from "../shared/types.js";
import { vActor } from "../shared/validators.js";
import { mutation, query } from "./_generated/server.js";
import { hiddenFromOwner, withAppMetadata, writeAudit } from "./lib/audit.js";
import { BATCH, phase, runPhases } from "./lib/batch.js";
import { closeGrant } from "./lib/grants.js";

/**
 * Newest first, one scope's entries.
 *
 * - When the scope exists, only entries from its creation on are returned, so
 *   a reused scope ID never shows the previous scope's history. Without a
 *   scope row (removed scope, system path, the "*" erasure log) everything is
 *   returned as it is.
 * - `view: "owner"` drops entries about `hidden` grants and about `afterClose`
 *   grants that are still open (a deleted grant counts as closed). `"admin"`
 *   returns everything. The filter runs after pagination, so owner pages can
 *   hold fewer than `numItems` entries (or none) while `isDone` is false.
 */
export const list = query({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    view: v.union(v.literal("owner"), v.literal("admin")),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { kind, scopeId, view, paginationOpts }) => {
    const scope = await ctx.db
      .query("scopes")
      .withIndex("by_kind_scope", (q) =>
        q.eq("kind", kind).eq("scopeId", scopeId),
      )
      .first();
    const result = await ctx.db
      .query("audit")
      .withIndex("by_scope_at", (q) => {
        const base = q.eq("kind", kind).eq("scopeId", scopeId);
        return scope ? base.gte("at", scope.createdAt) : base;
      })
      .order("desc")
      .paginate(paginationOpts);
    if (view === "admin") return result;
    const page = [];
    for (const entry of result.page) {
      if (await hiddenFromOwner(ctx, entry)) continue;
      page.push(entry);
    }
    return { ...result, page };
  },
});

/** Newest first, entries about one subject across scopes. */
export const listForSubject = query({
  args: { subject: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { subject, paginationOpts }) =>
    await ctx.db
      .query("audit")
      .withIndex("by_subject", (q) => q.eq("subject", subject))
      .order("desc")
      .paginate(paginationOpts),
});

/**
 * Retention: delete up to 500 entries older than `olderThanMs`, oldest first.
 * Housekeeping, not an access change, so it writes no audit entry of its own.
 */
export const purge = mutation({
  args: { olderThanMs: v.number() },
  returns: v.object({ deleted: v.number(), more: v.boolean() }),
  handler: async (ctx, { olderThanMs }) => {
    if (!Number.isFinite(olderThanMs) || olderThanMs < 0) {
      throw accessError("INVALID", "olderThanMs must be a finite number >= 0");
    }
    const cutoff = Date.now() - olderThanMs;
    const rows = await ctx.db
      .query("audit")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .take(BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    return { deleted: rows.length, more: rows.length === BATCH };
  },
});

const swapActor = (actor: Actor, from: string, to: string): Actor =>
  actor.type !== "system" && actor.subject === from
    ? { ...actor, subject: to }
    : actor;

/**
 * Erasure [D8]. Refuses while the subject owns a scope. Works in batches of
 * `BATCH` rows across all tables; call again while `more` is true. Each call
 * uses one fresh pseudonym, so entries rewritten by an earlier call keep that
 * call's pseudonym. Every call that changed something writes one
 * `subject.redacted` entry (pseudonym as subject, `{ more }` in metadata).
 */
export const redactSubject = mutation({
  args: {
    subject: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
  },
  returns: v.object({ more: v.boolean() }),
  handler: async (ctx, { subject, actor, reason, metadata }) => {
    const owned = await ctx.db
      .query("memberships")
      .withIndex("by_subject", (q) => q.eq("subject", subject))
      .filter((q) => q.eq(q.field("isOwner"), true))
      .collect();
    if (owned.length > 0) {
      const scopes = owned.map((m) => `${m.kind}/${m.scopeId}`).join(", ");
      throw accessError(
        "CONFLICT",
        `Subject owns ${scopes}; transfer ownership or delete the scope first`,
      );
    }

    const pseudonym = `redacted:${newToken()}`;
    const closer = swapActor(actor, subject, pseudonym);
    // Phases run in order; each row leaves its index once deleted or rewritten,
    // so a repeated call resumes where this one stopped.
    const { changed, more } = await runPhases([
      // Cut access first: close and delete the subject's grants (the
      // `grant.closed` entries stay, pseudonymised below).
      phase(
        (n) =>
          ctx.db
            .query("grants")
            .withIndex("by_subject", (q) => q.eq("subject", subject))
            .take(n),
        async (grant) => {
          await closeGrant(ctx, grant, closer, "redacted", reason);
          await ctx.db.delete(grant._id);
        },
      ),
      phase(
        (n) =>
          ctx.db
            .query("memberships")
            .withIndex("by_subject", (q) => q.eq("subject", subject))
            .take(n),
        (m) => ctx.db.delete(m._id),
      ),
      // Accepted invitations: the invitee email lives in the audit entries of
      // the invitation, so scrub those before the row goes.
      phase(
        (n) =>
          ctx.db
            .query("invitations")
            .withIndex("by_accepted_by", (q) => q.eq("acceptedBy", subject))
            .take(n),
        async (inv) => {
          const entries = await ctx.db
            .query("audit")
            .withIndex("by_invitation", (q) => q.eq("invitationId", inv._id))
            .collect();
          for (const e of entries) {
            if (e.metadata && "target" in e.metadata) {
              await ctx.db.patch(e._id, {
                metadata: { ...e.metadata, target: pseudonym },
              });
            }
          }
          await ctx.db.delete(inv._id);
        },
      ),
      // The subject as actor on other rows.
      phase(
        (n) =>
          ctx.db
            .query("memberships")
            .withIndex("by_granted_by", (q) =>
              q.eq("grantedBySubject", subject),
            )
            .take(n),
        (m) =>
          ctx.db.patch(m._id, {
            grantedBy: swapActor(m.grantedBy, subject, pseudonym),
            grantedBySubject: pseudonym,
          }),
      ),
      phase(
        (n) =>
          ctx.db
            .query("grants")
            .withIndex("by_opened_by", (q) => q.eq("openedBySubject", subject))
            .take(n),
        (g) =>
          ctx.db.patch(g._id, {
            openedBy: swapActor(g.openedBy, subject, pseudonym),
            openedBySubject: pseudonym,
          }),
      ),
      phase(
        (n) =>
          ctx.db
            .query("grants")
            .withIndex("by_closed_by", (q) => q.eq("closedBySubject", subject))
            .take(n),
        (g) =>
          ctx.db.patch(g._id, {
            closedBy: g.closedBy && swapActor(g.closedBy, subject, pseudonym),
            closedBySubject: pseudonym,
          }),
      ),
      phase(
        (n) =>
          ctx.db
            .query("invitations")
            .withIndex("by_created_by", (q) =>
              q.eq("createdBySubject", subject),
            )
            .take(n),
        (i) =>
          ctx.db.patch(i._id, {
            createdBy: swapActor(i.createdBy, subject, pseudonym),
            createdBySubject: pseudonym,
          }),
      ),
      phase(
        (n) =>
          ctx.db
            .query("audit")
            .withIndex("by_subject", (q) => q.eq("subject", subject))
            .take(n),
        (a) =>
          ctx.db.patch(a._id, {
            subject: pseudonym,
            actor: swapActor(a.actor, subject, pseudonym),
            ...(a.actorSubject === subject ? { actorSubject: pseudonym } : {}),
          }),
      ),
      phase(
        (n) =>
          ctx.db
            .query("audit")
            .withIndex("by_actor_subject", (q) => q.eq("actorSubject", subject))
            .take(n),
        (a) =>
          ctx.db.patch(a._id, {
            actor: swapActor(a.actor, subject, pseudonym),
            actorSubject: pseudonym,
          }),
      ),
      // Entries that name the subject as the other party (previous owner).
      phase(
        (n) =>
          ctx.db
            .query("audit")
            .withIndex("by_related_subject", (q) =>
              q.eq("relatedSubject", subject),
            )
            .take(n),
        (a) =>
          ctx.db.patch(a._id, {
            relatedSubject: pseudonym,
            metadata:
              a.metadata?.from === subject
                ? { ...a.metadata, from: pseudonym }
                : a.metadata,
          }),
      ),
    ]);
    if (changed > 0) {
      await writeAudit(ctx, {
        actor: closer,
        action: "subject.redacted",
        kind: "*",
        scopeId: "*",
        subject: pseudonym,
        reason,
        metadata: withAppMetadata({ more }, metadata),
      });
    }
    return { more };
  },
});

/**
 * Erase an email address [D8]: deletes the invitations addressed to it
 * (normalised, as email invitations store it) and replaces `metadata.target`
 * on their audit entries with a pseudonym. Memberships and grants the
 * invitations produced stay: erasing a person is `redactSubject`. Batched
 * like `redactSubject` (500 invitations per call; call again while `more`
 * is true). Every call that changed something writes one `subject.redacted`
 * entry (pseudonym as subject, `{ email: true, more }` in metadata); the
 * email itself is never written.
 */
export const redactEmail = mutation({
  args: {
    email: v.string(),
    actor: vActor,
    reason: v.optional(v.string()),
    metadata: v.optional(v.any()),
  },
  returns: v.object({ more: v.boolean() }),
  handler: async (ctx, { email, actor, reason, metadata }) => {
    const target = normalizeEmail(email);
    if (target === "")
      throw accessError("INVALID", "redactEmail needs an email");
    const pseudonym = `redacted:${newToken()}`;
    const { changed, more } = await runPhases([
      phase(
        (n) =>
          ctx.db
            .query("invitations")
            .withIndex("by_target", (q) => q.eq("target", target))
            .take(n),
        async (inv) => {
          const entries = await ctx.db
            .query("audit")
            .withIndex("by_invitation", (q) => q.eq("invitationId", inv._id))
            .collect();
          for (const e of entries) {
            if (e.metadata && "target" in e.metadata) {
              await ctx.db.patch(e._id, {
                metadata: { ...e.metadata, target: pseudonym },
              });
            }
          }
          await ctx.db.delete(inv._id);
        },
      ),
    ]);
    if (changed > 0) {
      await writeAudit(ctx, {
        actor,
        action: "subject.redacted",
        kind: "*",
        scopeId: "*",
        subject: pseudonym,
        reason,
        metadata: withAppMetadata({ email: true, more }, metadata),
      });
    }
    return { more };
  },
});
