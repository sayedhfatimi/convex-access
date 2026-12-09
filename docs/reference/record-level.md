# Record-level rules

Guard `ctx.db` with rules about rows, over convex-helpers' row-level security. Import from `@sayedhfatimi/convex-access/rls`. The topic page is [Record-level rules](../record-level.md).

## `withAccessRules`

```ts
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
```

Return `ctx` with `db` replaced by a guarded writer (when `ctx.db` has `insert`, in a mutation) or a guarded reader (in a query). It works from a query or a mutation; actions have no `db`.

**Parameters:**

- `ctx` (a query or mutation `ctx`), required.
- `access` ([`Access<Pol>`](access-client.md#access)), required. Your client.
- `rules` (`(who: Who<Pol>) => Rules<...>`), required. Builds the rules from [`who`](#who), the caller resolved once for this call. Per table, `read`, `insert` and `modify` take `(ctx, doc)` and return a boolean or a promise of one.
- `config` ([`RLSConfig`](#rlsconfig)), optional. Only `defaultPolicy: "allow"` opts out of deny; a missing or any other value is deny.

**Returns:** a promise of `ctx` with the guarded `db` ([`WithRules`](#withrules)).

**Behaviour:**

- **Deny by default, per operation.** A table with no rule reads as empty and refuses every write. A table with a `read` rule but no `insert` rule refuses inserts. Pass `{ defaultPolicy: "allow" }` to let tables without a rule through.
- `read` decides what `get` and `query` return; a hidden row looks missing. `modify` decides `patch`, `replace` and `delete`, which also need `read`. `insert` decides inserts.
- Rules get the unguarded `ctx`, so their own reads are not filtered.
- `modify` sees the stored document, not the patch. Never let request arguments choose ownership or tenant fields.
- A refused write throws convex-helpers' error (for a row the caller can't read, `no read access or doc does not exist`).
- It takes no subject: the caller comes from `ctx` through `access`.

**See also:** [Record-level rules](../record-level.md).

## `Who`

```ts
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
```

What a rule knows about the request, resolved once per `withAccessRules` call.

- `caller`: the request's [`Caller`](adapters.md#caller), or `null`.
- `subject`: the caller's subject, or `null`.
- `can(scope, check)`: as [`can`](checks.md#can), with no `ctx`, memoised per scope and check for the call.

## `WithRules`

```ts
export type WithRules<C, Db> = Omit<C, "db"> & { db: Db };
```

`ctx` with `db` replaced: what `withAccessRules` returns.

## `Rules`

Re-exported from `convex-helpers/server/rowLevelSecurity`: per table, optional `read`, `modify` and `insert` functions of `(ctx, doc)`. Type it as `Rules<unknown, DataModel>` to use one rule set from both queries and mutations.

## `RLSConfig`

Re-exported from `convex-helpers/server/rowLevelSecurity`: `{ defaultPolicy?: "allow" | "deny" }`. In `withAccessRules`, only an exact `"allow"` opts out; anything else is deny.
