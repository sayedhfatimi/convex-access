# Access client

Build the client your functions check through, and the members every `Access` has besides its checks and changes. Import from `@sayedhfatimi/convex-access`. The checks are in [Checks](checks.md), the changes in [Members](members.md), [Invitations](invitations.md) and [Grants](grants.md).

## `defineAccess`

```ts
export function defineAccess<
  const S extends Record<string, ScopeKindDef>,
  const G extends Record<string, GrantKindDef> = Record<never, never>,
  const R extends string = never,
>(
  component: ComponentApi,
  config: { scopes: S; grants?: G; reachFrom?: R } & ValidatePolicy<
    AccessPolicy<S, G, R>
  > &
    AccessConfig,
): Access<AccessPolicy<S, G, R>> {
```

Build the app's `Access` client from its policy and an adapter. Call it once, at module level, in your `convex/access.ts`, and export the result. It needs no `ctx`.

**Parameters:**

- `component` ([`ComponentApi`](mounting.md#componentapi)), required. The mounted component, `components.access` from your generated `api` file.
- `config` (object), required. The policy's fields and the [`AccessConfig`](#accessconfig) fields together:
  - `scopes` (`Record<string, ScopeKindDef>`), required. The scope kinds; see [`ScopeKindDef`](policy.md#scopekinddef).
  - `grants` (`Record<string, GrantKindDef>`), optional. The grant kinds; see [`GrantKindDef`](policy.md#grantkinddef).
  - `reachFrom` (`string`), optional. The singleton kind whose roles may declare `reach`. Defaults to `"platform"`.
  - `adapter` ([`Adapter`](adapters.md#adapter)), required. See [`adapter`](#adapter).
  - `resolveSubject` ([`ResolveSubject`](adapters.md#resolvesubject)), optional. See [`resolveSubject`](#resolvesubject).

**Returns:** an [`Access`](#access) typed by the policy: role, permission and grant kind arguments are checked against it.

**Errors:** each is a plain `Error`, thrown when the module loads.

- `convex-access: defineAccess needs an adapter`: `adapter` is missing or not a function.
- `convex-access: resolveSubject must be a function`: `resolveSubject` is given and not a function.
- `convex-access policy:`: the policy breaks a rule the types can't express. The message names the kind, role or grant kind and the problem: no issuers or an empty one, a rank that is not a positive whole number, a `can` pattern that matches no declared permission or names an owner-only one, `reach` on a role outside the `reachFrom` kind (or a `reachFrom` kind that is missing or not a singleton), a reach entry that is a pattern, undeclared or owner-only, an `ownerCan`, `signedIn` or `anonymous` naming something undeclared, or a grant kind with a `maxDurationMs` that is not a positive finite number or an empty `issuers` list.

**Behaviour:**

- A misspelt permission, role or reach entry is a type error, as with [`definePolicy`](policy.md#definepolicy).
- Issuers are normalised: a trailing slash is stripped, so `https://clerk.example.com/` and `https://clerk.example.com` are the same.
- Spreading a policy from `definePolicy` (`{ ...policy, adapter }`) works the same as writing it inline.

**Example:**

```ts
export const access = defineAccess(components.access, {
  ...policy,
  adapter: clerk(),
});
```

**See also:** [Your policy](../get-started/policy.md), [`Access`](#access).

## `Access`

```ts
new (component: ComponentApi, config: Pol & AccessConfig): Access<Pol>;
```

The app-side client class. Build it with [`defineAccess`](#defineaccess), which infers `Pol` from your policy; `new Access(component, config)` does the same without the inference helpers. Every check and change derives the caller from `ctx` through the adapter; none takes a subject.

**Parameters:**

- `component` ([`ComponentApi`](mounting.md#componentapi)), required. `components.access`.
- `config` (`Pol & AccessConfig`), required. The policy with [`AccessConfig`](#accessconfig).

**Errors:** as [`defineAccess`](#defineaccess).

**Behaviour:**

- The change and list methods (`assign`, `invite`, `listAudit` and the rest) are own properties set by the constructor, not prototype methods. A subclass that overrides one is shadowed; wrap the instance instead of subclassing it.
- The type `Access<Pol>` also carries every method of [`AdminMethods`](members.md#adminmethods).

**See also:** [`defineAccess`](#defineaccess), [`require`](checks.md#require), [`asSystem`](system.md#assystem).

## `AccessConfig`

```ts
export type AccessConfig = {
  /** Derives the caller from `ctx.auth`: `clerk()`, `workos()`, `valeonIdentity()`, `convexAuth()` or your own. */
  adapter: Adapter;
  /**
   * Maps the provider subject to your own user id; `null` means no caller.
   * A trust boundary: the caller inherits the returned subject's access, so
   * key the lookup on `caller.issuer` and `caller.subject` together.
   */
  resolveSubject?: ResolveSubject;
};
```

What `defineAccess` takes besides the policy.

**See also:** [`adapter`](#adapter), [`resolveSubject`](#resolvesubject).

## `adapter`

The [`Adapter`](adapters.md#adapter) that turns `ctx.auth` into a [`Caller`](adapters.md#caller): [`clerk()`](adapters.md#clerk), [`workos()`](adapters.md#workos), [`valeonIdentity()`](adapters.md#valeonidentity), [`convexAuth()`](adapters.md#convexauth), several through [`combine`](adapters.md#combine), or your own. Required.

**See also:** [Capabilities](../providers/README.md), [Write your own adapter](../get-started/write-your-own.md).

## `resolveSubject`

A [`ResolveSubject`](adapters.md#resolvesubject) that maps the provider's subject to the subject memberships are keyed by, usually your own user id. Optional; without it the provider's subject is used.

**Behaviour:**

- It runs on every check and change, after the adapter, with the `ctx` the method was called with. Returning `null` means no caller.
- The resolved subject replaces `caller.subject`; the provider's subject moves to `caller.providerSubject`.
- It is a trust boundary: the caller acts as whatever subject it returns. Key the lookup on `caller.issuer` and `caller.subject` together.
- [`withCaller`](checks.md#withcaller) does not run it.

**See also:** [Moving between providers](../providers/moving-between-providers.md).

## `AccessPolicy`

```ts
export type AccessPolicy<
  S extends Record<string, ScopeKindDef>,
  G extends Record<string, GrantKindDef>,
  R extends string,
> = { scopes: S; grants: G; reachFrom: R };
```

The policy type `defineAccess` infers: each part is its own type parameter. `grants` is `Record<never, never>` and `reachFrom` is `never` when the policy leaves them out. Use `typeof access.policy` rather than writing it.

**See also:** [`Policy`](policy.md#policy-1).

## `component`

```ts
readonly component: ComponentApi;
```

The component api the client was built with, `components.access`.

**See also:** [`ComponentApi`](mounting.md#componentapi).

## `policy`

```ts
readonly policy: Pol;
```

The validated policy, with issuers normalised. `typeof access.policy` is the `Pol` type parameter, for typing helpers such as [`Who`](record-level.md#who).

**See also:** [`AccessPolicy`](#accesspolicy).

## `scope`

```ts
scope<K extends SingletonKindOf<Pol>>(kind: K, id?: string): ScopeRef<K>;
```

```ts
scope<K extends KindOf<Pol>>(kind: K, id: string): ScopeRef<K>;
```

A scope reference for checks and changes. It needs no `ctx`.

**Parameters:**

- `kind` (`K`), required. A scope kind of the policy.
- `id` (`string`), optional. Required for a kind that is not a singleton; for a singleton kind it must be `"default"` if given.

**Returns:** a [`ScopeRef`](#scoperef), `{ kind, id }`.

**Errors:**

- `Unknown scope kind`: `kind` is not in the policy. The code is `INVALID`.
- `needs a scope id`: `id` is missing or empty for a kind that is not a singleton. The code is `INVALID`.
- `is a singleton; its id is`: `id` is given for a singleton kind and is not `"default"`. The code is `INVALID`.

**Behaviour:**

- A missing id for a non-singleton kind is also a type error.
- A reference built by hand (`{ kind: "org", id }`) gets the same checks when a method uses it.

**See also:** [Scopes and roles](../scopes-and-roles.md).

## `caller`

```ts
caller(ctx: QueryCtx | MutationCtx | ActionCtx): Promise<Caller | null>;
```

The request's caller: the adapter's, with `subject` replaced by `resolveSubject`'s result when one is configured. It works from a query, mutation, action or HTTP action.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.

**Returns:** `Promise<Caller | null>`, the [`Caller`](adapters.md#caller), the same one a [`CheckResult`](checks.md#checkresult) carries. `null` when signed out (also in an HTTP action without a token), when the adapter finds no subject or issuer, or when `resolveSubject` returns `null`.

**See also:** [`require`](checks.md#require).

## `SingletonKindOf`

```ts
export type SingletonKindOf<Pol extends Policy> = {
  [K in KindOf<Pol>]: Pol["scopes"][K] extends { singleton: true } ? K : never;
}[KindOf<Pol>];
```

The kinds of a policy declared `singleton: true`. [`scope`](#scope) uses it so a singleton kind needs no id.

## `ScopeRef`

```ts
export type ScopeRef<K extends string = string> = { kind: K; id: string };
```

A reference to one scope. Build it with [`scope`](#scope).
