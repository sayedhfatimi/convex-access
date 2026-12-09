import type { Actor } from "../../shared/types.js";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx } from "../_generated/server.js";

export type AuditEntry = Omit<Doc<"audit">, "_id" | "_creationTime" | "at">;

/** The subject of a user or reach actor; system actors have none. */
export function actorSubjectOf(actor: Actor): string | undefined {
  return actor.type === "system" ? undefined : actor.subject;
}

/**
 * The entry's `metadata`: the component's own fields, plus the app's metadata
 * under `app` when the caller passed some (so app keys never collide with
 * the component's).
 */
export function withAppMetadata(
  own: Record<string, unknown> | undefined,
  app: unknown,
): Record<string, unknown> | undefined {
  if (app === undefined) return own;
  return { ...own, app };
}

/**
 * Append one audit entry. Sets `at` to now and copies `actor.subject` into
 * `actorSubject` for user and reach actors (system actors have none).
 */
export async function writeAudit(
  ctx: MutationCtx,
  entry: AuditEntry,
): Promise<Id<"audit">> {
  const actorSubject = entry.actorSubject ?? actorSubjectOf(entry.actor);
  return await ctx.db.insert("audit", {
    ...entry,
    actorSubject,
    at: Date.now(),
  });
}
