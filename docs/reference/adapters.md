# Adapters

Turn the request's sign-in into a caller. Each adapter has its own entry point: `@sayedhfatimi/convex-access/clerk`, `/workos`, `/valeon-identity` and `/convex-auth`. `combine` and the types are exported from `@sayedhfatimi/convex-access`. The set-up pages are [Clerk](../get-started/clerk.md), [WorkOS](../get-started/workos.md), [Valeon Identity](../get-started/valeon-identity.md), [Convex Auth](../get-started/convex-auth.md) and [Write your own adapter](../get-started/write-your-own.md).

## `clerk`

```ts
export function clerk(
  opts: { tokenLifetimeMs?: number; issuers?: readonly string[] } = {},
): Adapter {
```

The adapter for Clerk, from `@sayedhfatimi/convex-access/clerk`. It needs no `ctx` to build; the adapter it returns reads `ctx.auth`.

**Parameters:**

- `opts` (object), default `{}`:
  - `tokenLifetimeMs` (`number`), default `60_000`. The assumed age of the token that carries `fva`, used only when `fva` reaches the adapter, which it doesn't today. The default is the lifetime of Clerk's session token. Set it to the token's lifetime or longer: a longer value makes verification look older (fails closed), a shorter one newer (fails open). `clerk()` throws unless it is a finite number, zero or more.
  - `issuers` (`readonly string[]`), optional. When set, the adapter returns `null` for a token whose issuer (trailing slash ignored) is not listed. An empty list accepts none. Use it to [`combine`](#combine) adapters. Throws `clerk(): issuers ...` when an issuer is empty or looks built from an unset environment variable, by the same rule as a policy's [`issuers`](policy.md#scopekinddef).

**Returns:** an [`Adapter`](#adapter). Its caller has:

- `subject`, and `issuer` with any trailing slash stripped.
- `sessionId` from the `sid` claim, when present.
- `email`, and `emailVerified` from Convex's `emailVerified` field or the raw `email_verified` claim (a boolean, or the string `"true"` or `"false"`).
- `verifiedAt` from `fva` (minutes since each factor was verified): `now − tokenLifetimeMs − m` minutes, where `m` is the smaller non-negative entry. With no `fva`, both entries `-1`, or a malformed claim, there is no `verifiedAt`. An `iat` claim, if Convex ever passes one through, is used in place of `now − tokenLifetimeMs`.

**Behaviour:**

- `fva` never reaches the adapter today: a JWT template can't carry it (Clerk has no shortcode for it), and `getUserIdentity()` drops it from Clerk's session token, which has it, because Convex leaves array claims out. `iat` doesn't arrive either. So a Clerk caller has no `verifiedAt`, and every `freshWithin` check fails with `REVERIFY`. See [Clerk set-up](../get-started/clerk.md#step-up-unavailable-on-clerk).
- `null` when signed out, and in an HTTP action without a token.

**See also:** [Clerk set-up](../get-started/clerk.md).

## `workos`

```ts
export function workos(opts: { issuers?: readonly string[] } = {}): Adapter {
```

The adapter for WorkOS AuthKit, from `@sayedhfatimi/convex-access/workos`.

**Parameters:**

- `opts` (object), default `{}`:
  - `issuers` (`readonly string[]`), optional. As for [`clerk`](#clerk).

**Returns:** an [`Adapter`](#adapter). Its caller has `subject`, `issuer` (trailing slash stripped), `sessionId` from `sid`, `email` and `emailVerified` as for [`clerk`](#clerk), and `verifiedAt` from `auth_time` (seconds, turned into milliseconds) when it is a number.

**Behaviour:**

- `auth_time` is the sign-in time, not a re-verification, so `freshWithin` means "signed in within".
- `null` when signed out, and in an HTTP action without a token.

**See also:** [WorkOS set-up](../get-started/workos.md).

## `valeonIdentity`

```ts
export function valeonIdentity(
  opts: { issuers?: readonly string[] } = {},
): Adapter {
```

The adapter for Valeon Identity ID tokens, trusted through a `customJwt` provider, from `@sayedhfatimi/convex-access/valeon-identity`.

**Parameters:**

- `opts` (object), default `{}`:
  - `issuers` (`readonly string[]`), optional. As for [`clerk`](#clerk).

**Returns:** an [`Adapter`](#adapter). Its caller has `subject` (the token's `sub`), `issuer` (trailing slash stripped), `email` and `emailVerified` as for [`clerk`](#clerk), and `verifiedAt` from `auth_time` (seconds, turned into milliseconds) when it is a number. It never has `sessionId`: Valeon ID tokens carry no `sid`.

**Behaviour:**

- `auth_time` is the sign-in time, not a re-verification, so `freshWithin` means "signed in within". A refreshed token keeps the `auth_time` of the sign-in it came from.
- Valeon's other claims, such as `mfa_enrolled` and `enrollment_status`, are not part of the caller. Read them from `ctx.auth.getUserIdentity()` where a function needs them.
- `null` when signed out, and in an HTTP action without a token.

**See also:** [Valeon Identity set-up](../get-started/valeon-identity.md).

## `convexAuth`

```ts
export function convexAuth(
  opts: { component?: ConvexAuthComponent; issuers?: readonly string[] } = {},
): Adapter {
```

The adapter for Convex Auth 2.x, from `@sayedhfatimi/convex-access/convex-auth`.

**Parameters:**

- `opts` (object), default `{}`:
  - `component` ([`ConvexAuthComponent`](#convexauthcomponent)), optional. The Convex Auth component. Defaults to `components.auth`.
  - `issuers` (`readonly string[]`), optional. As for [`clerk`](#clerk). An unlisted issuer returns `null` before the component is called.

**Returns:** an [`Adapter`](#adapter). The token's subject is a session id; the adapter calls the component's `getSession` and uses its `userId` as the caller's subject. The caller has `issuer`, `sessionId` (the session id), and `email` and `emailVerified` when the token carries them. It never has `verifiedAt`.

**Errors:**

- `the convexAuth adapter needs a query, mutation or action context with runQuery`: the context has no `runQuery`. A plain `Error`.

**Behaviour:**

- A session that is gone (signed out, revoked) gives `null`.
- Errors from the component's query are thrown: a broken component is not "signed out".
- Every `freshWithin` check fails with `REVERIFY`, and email invitations refuse; use bearer or hook invitations.

**See also:** [Convex Auth set-up](../get-started/convex-auth.md).

## `ConvexAuthComponent`

```ts
export type ConvexAuthComponent = {
  public: {
    getSession: FunctionReference<
      "query",
      "internal",
      { sessionId: string },
      { userId: string } | null
    >;
  };
};
```

The slice of the Convex Auth component the adapter calls. Pass `components.auth`.

## `combine`

```ts
export function combine(...adapters: Adapter[]): Adapter {
```

Try adapters in order and return the first caller found, or `null`. It needs no `ctx` to build.

**Parameters:**

- `adapters` ([`Adapter[]`](#adapter)), required. The adapters, in order.

**Returns:** an [`Adapter`](#adapter).

**Behaviour:**

- Without the `issuers` option, a built-in adapter returns a caller for any signed-in token, so it would always win. Give each combined adapter its `issuers`; see [Moving between providers](../providers/moving-between-providers.md#during-the-move).

## `Adapter`

```ts
export type Adapter = (ctx: AdapterCtx) => Promise<Caller | null>;
```

Turns the request's sign-in state into a [`Caller`](#caller), or `null` when signed out. Exported from `@sayedhfatimi/convex-access` and from each adapter's entry point.

**See also:** [Write your own adapter](../get-started/write-your-own.md).

## `AdapterCtx`

```ts
export type AdapterCtx = {
  auth: Auth;
  /** Query, mutation and action contexts' `runQuery` (the action's is the narrowest). */
  runQuery?: GenericActionCtx<GenericDataModel>["runQuery"];
};
```

What an adapter receives: `auth`, and `runQuery` when the context has one.

## `Caller`

```ts
export type Caller = {
  /**
   * The subject access is checked for. From the client this is always the
   * resolved subject: `resolveSubject`'s result when one is configured.
   */
  subject: string;
  /** The sign-in provider's own subject, when `resolveSubject` replaced it. */
  providerSubject?: string;
  issuer: string;
  verifiedAt?: number;
  sessionId?: string;
  email?: string;
  emailVerified?: boolean;
};
```

The signed-in identity behind a request, as the adapter extracted it.

- `subject`: the subject access is checked for. From the client this is always the resolved one: `resolveSubject`'s result when one is configured.
- `providerSubject`: the provider's own subject, when `resolveSubject` replaced it.
- `issuer`: the token's issuer, without a trailing slash.
- `verifiedAt`: when the caller last verified their sign-in, in epoch milliseconds, if the provider says.
- `sessionId`: the provider's session id, if any.
- `email`, `emailVerified`: from the token, if present.

## `CallerCtx`

```ts
export type CallerCtx = RunQueryCtx & { auth: Auth };
```

A context the caller can be derived from: query, mutation, action or HTTP action. The checks and lists take it.

## `RunQueryCtx`

```ts
export type RunQueryCtx = Pick<GenericActionCtx<GenericDataModel>, "runQuery">;
```

Any Convex context that can run a query. [`withCaller`](checks.md#withcaller)'s checks and lists take it.

## `ResolveCtx`

```ts
export type ResolveCtx = CallerCtx & { db?: unknown };
```

The context `resolveSubject` receives: the one the method was called with. `db` is there in queries and mutations (cast it to your own `DatabaseReader`); actions have none, so use `runQuery` there.

## `ResolveSubject`

```ts
export type ResolveSubject = (
  ctx: ResolveCtx,
  caller: Caller,
) => Promise<string | null>;
```

Maps the provider's subject to the subject memberships are keyed by. Return `null` for "no such user": the request then has no caller.

**Behaviour:**

- **A trust boundary.** The caller acts as whatever subject this returns and inherits every membership, grant and reach that subject holds. Key the lookup on `caller.issuer` and `caller.subject` together: a subject is unique only within its issuer.

**See also:** [`resolveSubject`](access-client.md#resolvesubject), [Moving between providers](../providers/moving-between-providers.md).
