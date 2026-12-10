# Checks

Decide whether the caller may do something in a scope. Every method here is on `Access`; build it as described in [Access client](access-client.md#defineaccess). None takes a subject: the caller comes from `ctx` through the adapter, or, for machine callers, from [`withCaller`](#withcaller).

## `require`

```ts
require<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, check: NoInfer<CheckOf<Pol, K>>, opts?: CheckOptions): Promise<CheckResult>;
```

Throw unless the caller passes `check` in `scope`, and return how access was given. It works from a query, mutation, action or HTTP action.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required. From [`scope`](access-client.md#scope).
- `check` ([`CheckOf<Pol, K>`](#checkof)), required. A permission of the kind, or `{ atLeast: role }`.
- `opts` ([`CheckOptions`](#checkoptions)), optional.
  - `freshWithin` (`number`), optional. The caller's `verifiedAt` must be at most this many milliseconds old.

**Returns:** `Promise<CheckResult>`; see [`CheckResult`](#checkresult).

**Errors:** each is a `ConvexError` with `data.code` and `data.message`.

- `Sign in to continue`: there is no caller, and no `anonymous` baseline role passes the check. The code is `UNAUTHENTICATED`.
- `Verify your sign-in again to continue`: `freshWithin` is set and the caller's `verifiedAt` is missing, older, not a finite number, or more than a minute in the future. The code is `REVERIFY`.
- `Not allowed`: any other denial. The code is `FORBIDDEN`. The message never says whether the issuer, the role or the scope was wrong.
- `A check is a permission name or { atLeast }`: `check` is neither. The code is `INVALID`.
- `Unknown scope kind`: the scope's kind is not in the policy. The code is `INVALID`.

**Behaviour:**

- A check passes when the caller's issuer is accepted and one of their sources gives the permission (or ranks at or above the `atLeast` role): a membership that is not suspended, an open grant whose grant kind accepts the issuer, a baseline role, or staff reach. The owner passes any `atLeast`; reach never passes `atLeast`.
- Grants are checked against `expiresAt` at read time, so a grant never outlives its expiry.
- In a query the check is reactive: a revoked role re-runs the query and denies.

**Example:**

```ts
await access.require(ctx, access.scope("org", orgId), "projects.read");
```

**See also:** [Your first check](../get-started/first-check.md), [`can`](#can).

## `can`

```ts
can<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, check: NoInfer<CheckOf<Pol, K>>, opts?: CheckOptions): Promise<boolean>;
```

Whether the caller passes `check` in `scope`. The same rules as [`require`](#require), but it returns `false` instead of throwing a denial.

**Parameters:** as [`require`](#require).

**Returns:** `Promise<boolean>`. `false` also when `freshWithin` is not met.

**Errors:**

- `A check is a permission name or { atLeast }`: `check` is neither. The code is `INVALID`.
- `Unknown scope kind`: the scope's kind is not in the policy. The code is `INVALID`.

**See also:** [`require`](#require), [`Who`](record-level.md#who).

## `permissions`

```ts
permissions<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>): Promise<Permissions | null>;
```

The caller's standing in a scope, for showing and hiding parts of a UI.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.

**Returns:** `Promise<Permissions | null>`; see [`Permissions`](#permissions-1). `null` when the caller holds nothing in the scope (including no caller with no `anonymous` baseline).

**Errors:**

- `Unknown scope kind`: the scope's kind is not in the policy. The code is `INVALID`.

**Behaviour:**

- It ignores `freshWithin`: it reports what the caller holds, not whether a step-up check would pass. Check again on the server when the user acts.

**See also:** [Your first check](../get-started/first-check.md#booleans-and-ui-gating).

## `CheckOf`

```ts
export type CheckOf<Pol extends Policy, K extends KindOf<Pol>> =
  | PermissionOf<Pol, K>
  | { atLeast: RoleOf<Pol, K> };
```

What a check asks for: a permission of kind `K`, or a minimum role `{ atLeast }`.

## `CheckOptions`

```ts
export type CheckOptions = {
  /** Step-up: the caller must have verified their sign-in within this many ms. */
  freshWithin?: number;
};
```

Options of [`require`](#require) and [`can`](#can).

## `CheckResult`

```ts
export type CheckResult = {
  /**
   * The caller, or `null`. Its `subject` is the resolved one (as from
   * `access.caller(ctx)`); `providerSubject` is set when `resolveSubject`
   * replaced it.
   */
  caller: Caller | null;
  /** `caller.subject`: the subject access was checked for, or `null`. */
  subject: string | null;
  role: string | null;
  isOwner: boolean;
  via: Decision["via"];
  /** The grant behind the access when `via` is `"grant"`; tag your own log entries with it. */
  grantId?: string;
};
```

What a passing [`require`](#require) returns. It never carries a rank.

- `caller`: the [`Caller`](adapters.md#caller), with the resolved `subject`.
- `subject`: the subject access was checked for. Use it for anything you store about the caller.
- `role`: the role of the source that gave access; for reach, the caller's staff role.
- `isOwner`: whether the caller owns the scope.
- `via`: how access was given; see [`Via`](#via). When several sources pass, the caller's own (membership, grant, baseline) win over reach, and among them the highest rank, ties in that order. Reach is reported only when no own source passes.
- `grantId`: the grant behind the access, when `via` is `"grant"`. Pass the result to [`noteGrantSession`](grants.md#notegrantsession) and tag your own log entries with it.

## `Permissions`

```ts
export type Permissions = {
  role: string;
  isOwner: boolean;
  via: Via;
  grantId?: string;
  /** When `via` is `"grant"`, when that grant expires (ms since epoch). */
  expiresAt?: number;
  /** Every permission held, as concrete names from the kind's vocabulary. */
  patterns: string[];
};
```

The caller's standing in a scope, from [`permissions`](#permissions).

- `role`, `isOwner`, `via` and `grantId`: as in [`CheckResult`](#checkresult), for the caller's best source: the highest-ranked of their own sources (membership, grant, baseline), ties in that order, or reach when they hold no own source. A member who also holds a higher-ranked grant sees the grant.
- `expiresAt`: when `via` is `"grant"`, when that grant expires, in ms since the epoch. Use it to show a countdown.
- `patterns`: every permission held, across all sources, as concrete names from the kind's vocabulary (wildcards expanded, owner-only names only for the owner).

## `Via`

```ts
export type Via = NonNullable<Decision["via"]>;
```

How access was given: `"membership"`, `"grant"`, `"baseline"` (a `signedIn` or `anonymous` role) or `"reach"`.

## `Lookup`

```ts
export type Lookup = {
  membership: { role: string; isOwner: boolean; suspended: boolean } | null;
  grants: {
    grantId: string;
    role: string;
    grantKind: string;
    expiresAt: number;
  }[];
};
```

What a check reads for one subject in one scope: their membership and their open grants. Exported for app code that works with the component's lookup shape; checks build it for you.

## `verifiedCaller`

```ts
verifiedCaller(c: { issuer: string; subject: string }): Caller;
```

Build a caller for a credential your app verified itself: an API key, a hashed machine token, a worker secret. It needs no `ctx`. **It verifies nothing**: call it only after your own check (a hash lookup, a constant-time compare) passed.

**Parameters:**

- `c` (object), required:
  - `issuer` (`string`), required. Your own issuer string, such as `"app:apikey"`. List it in the `issuers` of the kinds machine callers may hold roles in. A trailing slash is stripped.
  - `subject` (`string`), required. The subject your check found, never one from request arguments.

**Returns:** a [`Caller`](adapters.md#caller) with only `subject` and `issuer`. It has no `verifiedAt`, so it never passes a `freshWithin` check.

**Errors:**

- `A verified caller needs a subject and issuer`: either is missing or blank. The code is `INVALID`.

**See also:** [Machine callers](../machine-callers.md), [`withCaller`](#withcaller).

## `withCaller`

```ts
withCaller(caller: Caller): CallerChecks<Pol>;
```

Checks and changes for one fixed caller, with no adapter call. It needs no `ctx`.

**Parameters:**

- `caller` ([`Caller`](adapters.md#caller)), required. From [`verifiedCaller`](#verifiedcaller), or from [`caller`](access-client.md#caller).

**Returns:** [`CallerChecks<Pol>`](#callerchecks): `require`, `can`, `permissions` and every change and list method, for this caller.

**Errors:**

- `withCaller needs a caller with a subject and issuer`: either is missing or blank. The code is `INVALID`.

**Behaviour:**

- **It trusts any caller it is given.** A hand-built caller with a provider's issuer acts as that provider's user, and a `verifiedAt` on it passes `freshWithin`. Never build one from request arguments.
- The caller is used as is: `resolveSubject` does not run.
- The returned methods take any context with `runQuery` (and `runMutation` for changes); `auth` is not needed.

**See also:** [Machine callers](../machine-callers.md).

## `CallerChecks`

```ts
export type CallerChecks<Pol extends Policy> = AdminMethods<
  Pol,
  RunQueryCtx,
  ChangeCtx
> & {
  require<K extends KindOf<Pol>>(
    ctx: RunQueryCtx,
    scope: ScopeRef<K>,
    check: NoInfer<CheckOf<Pol, K>>,
    opts?: CheckOptions,
  ): Promise<CheckResult>;
  can<K extends KindOf<Pol>>(
    ctx: RunQueryCtx,
    scope: ScopeRef<K>,
    check: NoInfer<CheckOf<Pol, K>>,
    opts?: CheckOptions,
  ): Promise<boolean>;
  permissions<K extends KindOf<Pol>>(
    ctx: RunQueryCtx,
    scope: ScopeRef<K>,
  ): Promise<Permissions | null>;
};
```

What [`withCaller`](#withcaller) returns: the checks and the [`AdminMethods`](members.md#adminmethods) for one fixed caller.
