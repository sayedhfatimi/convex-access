import type {
  GenericDatabaseReader,
  GenericDatabaseWriter,
  GenericDataModel,
} from "convex/server";
import {
  type RLSConfig,
  type Rules,
  wrapDatabaseReader,
  wrapDatabaseWriter,
} from "convex-helpers/server/rowLevelSecurity";
import type { CallerCtx } from "../client/caller.js";
import type { Access, CheckOf } from "../client/index.js";
import type { KindOf, Policy } from "../policy/types.js";
import type { Caller, ScopeRef } from "../shared/types.js";

export type { RLSConfig, Rules };

/**
 * What a rule knows about the request, resolved once per `withAccessRules`
 * call. Build rules from it; never from request arguments.
 */
export type Who<Pol extends Policy> = {
  /** The request's caller (as `access.caller(ctx)`), or `null` when signed out. */
  caller: Caller | null;
  /** The caller's subject (the one memberships are keyed by), or `null`. */
  subject: string | null;
  /**
   * Whether the caller passes `check` in `scope`: a permission, or
   * `{ atLeast: role }` for the role ladder. Memoised per scope and check
   * for the life of this `withAccessRules` call, so a rule run for every row
   * costs one lookup per distinct scope.
   */
  can<K extends KindOf<Pol>>(
    scope: ScopeRef<K>,
    check: NoInfer<CheckOf<Pol, K>>,
  ): Promise<boolean>;
};

/** `ctx` with `db` replaced by the guarded reader or writer. */
export type WithRules<C, Db> = Omit<C, "db"> & { db: Db };

/**
 * Returns `ctx` with `db` guarded by record-level rules, built on
 * convex-helpers' row-level security. Rules take the document and decide per
 * operation: `read` (what `get` and `query` return; a hidden row looks
 * missing), `modify` (`patch`, `replace`, `delete`, which also need `read`),
 * and `insert`. They receive the unguarded `ctx` (rules do not recurse) and
 * come from a function of `who`, the caller resolved once for this call.
 *
 * **The default is deny**, unlike convex-helpers (allow). It applies per
 * operation: a table with no rule reads as empty and refuses every write, and
 * a table with only a `read` rule refuses inserts and modifies. Pass
 * `{ defaultPolicy: "allow" }` to opt tables without a rule back in; any
 * other value, including a missing or misspelt one, is deny.
 *
 * `modify` sees the stored document, not the patch: it can't tell what a
 * `patch` or `replace` will write. Never let request arguments choose
 * ownership or tenant fields (an author, an owner, an org id).
 *
 * The writer is used when `ctx.db` has `insert` (a mutation), the reader
 * otherwise. Derive the caller from `ctx` only: this takes no subject.
 */
export async function withAccessRules<
  Pol extends Policy,
  DM extends GenericDataModel,
  C extends CallerCtx,
>(
  ctx: C & { db: GenericDatabaseWriter<DM> },
  access: Access<Pol>,
  rules: (who: Who<Pol>) => Rules<C & { db: GenericDatabaseWriter<DM> }, DM>,
  config?: RLSConfig,
): Promise<WithRules<C, GenericDatabaseWriter<DM>>>;
export async function withAccessRules<
  Pol extends Policy,
  DM extends GenericDataModel,
  C extends CallerCtx,
>(
  ctx: C & { db: GenericDatabaseReader<DM> },
  access: Access<Pol>,
  rules: (who: Who<Pol>) => Rules<C & { db: GenericDatabaseReader<DM> }, DM>,
  config?: RLSConfig,
): Promise<WithRules<C, GenericDatabaseReader<DM>>>;
export async function withAccessRules(
  ctx: CallerCtx & { db: GenericDatabaseReader<GenericDataModel> },
  access: Access<Policy>,
  rules: (who: Who<Policy>) => Rules<unknown, GenericDataModel>,
  config?: RLSConfig,
): Promise<unknown> {
  const caller = await access.caller(ctx);
  const memo = new Map<string, Promise<boolean>>();
  const who: Who<Policy> = {
    caller,
    subject: caller?.subject ?? null,
    can: (scope, check) => {
      const key = JSON.stringify([scope.kind, scope.id, check]);
      let hit = memo.get(key);
      if (hit === undefined) {
        hit = access.can(ctx, scope, check);
        memo.set(key, hit);
      }
      return hit;
    },
  };
  // Only an exact "allow" opts out. convex-helpers' id-only `get` tests
  // `=== "deny"`, so anything else passed through (a typo, "ALLOW") would
  // fail open there.
  const effective: RLSConfig = {
    ...config,
    defaultPolicy: config?.defaultPolicy === "allow" ? "allow" : "deny",
  };
  const built = rules(who);
  const db = ctx.db;
  const wrapped =
    "insert" in db
      ? wrapDatabaseWriter(
          ctx,
          db as GenericDatabaseWriter<GenericDataModel>,
          built,
          effective,
        )
      : wrapDatabaseReader(ctx, db, built, effective);
  return { ...ctx, db: wrapped };
}
