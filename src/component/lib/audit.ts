import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx } from "../_generated/server.js";

export type AuditEntry = Omit<Doc<"audit">, "_id" | "_creationTime" | "at">;

/**
 * Append one audit entry. Sets `at` to now and copies `actor.subject` into
 * `actorSubject` for user and reach actors (system actors have none).
 */
export async function writeAudit(
  ctx: MutationCtx,
  entry: AuditEntry,
): Promise<Id<"audit">> {
  const actorSubject =
    entry.actorSubject ??
    (entry.actor.type === "system" ? undefined : entry.actor.subject);
  return await ctx.db.insert("audit", {
    ...entry,
    actorSubject,
    at: Date.now(),
  });
}
