import { accessError } from "../../shared/errors.js";
import type { Doc } from "../_generated/dataModel.js";
import type { QueryCtx } from "../_generated/server.js";

/** The scope row, or a `NOT_FOUND` error. */
export async function requireScope(
  ctx: QueryCtx,
  kind: string,
  scopeId: string,
): Promise<Doc<"scopes">> {
  const scope = await ctx.db
    .query("scopes")
    .withIndex("by_kind_scope", (q) =>
      q.eq("kind", kind).eq("scopeId", scopeId),
    )
    .first();
  if (!scope) {
    throw accessError("NOT_FOUND", `Scope ${kind}:${scopeId} does not exist`);
  }
  return scope;
}
