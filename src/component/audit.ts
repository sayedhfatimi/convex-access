import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { accessError } from "../shared/errors.js";
import { newToken } from "../shared/token.js";
import type { Actor } from "../shared/types.js";
import { vActor } from "../shared/validators.js";
import { mutation, query } from "./_generated/server.js";
import { writeAudit } from "./lib/audit.js";
import { BATCH, phase, runPhases } from "./lib/batch.js";
import { closeGrant } from "./lib/grants.js";

/** Newest first, one scope's entries. */
export const list = query({
  args: {
    kind: v.string(),
    scopeId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { kind, scopeId, paginationOpts }) =>
    await ctx.db
      .query("audit")
      .withIndex("by_scope_at", (q) =>
        q.eq("kind", kind).eq("scopeId", scopeId),
      )
      .order("desc")
      .paginate(paginationOpts),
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
  args: { subject: v.string(), actor: vActor },
  returns: v.object({ more: v.boolean() }),
  handler: async (ctx, { subject, actor }) => {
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
      phase(
        (n) =>
          ctx.db
            .query("memberships")
            .withIndex("by_subject", (q) => q.eq("subject", subject))
            .take(n),
        (m) => ctx.db.delete(m._id),
      ),
      phase(
        (n) =>
          ctx.db
            .query("invitations")
            .withIndex("by_accepted_by", (q) => q.eq("acceptedBy", subject))
            .take(n),
        (i) => ctx.db.delete(i._id),
      ),
      // Close open grants, then keep the (closed) row under the pseudonym.
      phase(
        (n) =>
          ctx.db
            .query("grants")
            .withIndex("by_subject", (q) => q.eq("subject", subject))
            .take(n),
        async (grant) => {
          await closeGrant(ctx, grant, closer, "redacted");
          await ctx.db.patch(grant._id, { subject: pseudonym });
        },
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
        metadata: { more },
      });
    }
    return { more };
  },
});
