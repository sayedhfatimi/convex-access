# Policy

The policy types and helpers, from `@sayedhfatimi/convex-access`. You pass a policy to [`defineAccess`](access-client.md#defineaccess); the topic pages are [Your policy](../get-started/policy.md) and [Scopes and roles](../scopes-and-roles.md).

## `definePolicy`

```ts
export function definePolicy<const P extends Policy>(
  policy: P & ValidatePolicy<P>,
): P {
```

Declare a policy apart from `defineAccess`, keeping its literal names. It returns its argument unchanged and needs no `ctx`. At the type level it rejects a permission, role or reach entry the policy does not declare.

**Parameters:**

- `policy` ([`Policy`](#policy-1)), required.

**Returns:** the same policy, typed with its literal names.

**Behaviour:**

- The runtime rules (ranks, issuers, `reachFrom`, grant durations) are checked by `defineAccess` when the module loads, not here.

**See also:** [`defineAccess`](access-client.md#defineaccess), [`ValidatePolicy`](#validatepolicy).

## `Policy`

```ts
export type Policy = {
  scopes: Record<string, ScopeKindDef>;
  grants?: Record<string, GrantKindDef>;
  /** The singleton kind whose roles may declare `reach`; default `"platform"`. */
  reachFrom?: string;
};
```

The shape of every policy.

- `scopes`: the scope kinds, by name; see [`ScopeKindDef`](#scopekinddef).
- `grants`: the grant kinds, by name; see [`GrantKindDef`](#grantkinddef).
- `reachFrom`: the singleton kind whose roles may declare `reach`. Defaults to `"platform"`. See [Staff reach](../staff-reach.md).

## `ScopeKindDef`

```ts
export type ScopeKindDef<
  P extends string = string,
  R extends string = string,
  KS extends string = string,
> = {
  /** Token issuers this kind accepts for membership, owner and baseline access. */
  issuers: readonly string[];
  /** The kind's vocabulary; every name elsewhere in the kind must be one of these. */
  permissions: readonly P[];
  roles: Record<R, RoleDef<P, KS>>;
  /** Present = an owned scope kind. The owner also holds `ownerCan`. */
  owner?: { ownerCan: readonly P[] };
  /** Role any caller from an accepted issuer holds, with no membership row. */
  signedIn?: R;
  /** Role a request with no caller holds. */
  anonymous?: R;
  /** `"inclusive"` (default): assign up to your own rank; `"strict"`: below it. */
  ceiling?: "inclusive" | "strict";
  adminPermissions?: AdminPermissions<P>;
  /** One fixed scope id, `"default"`. */
  singleton?: boolean;
};
```

One scope kind.

**Parameters:**

- `issuers` (`readonly string[]`), required. Token issuers the kind accepts, for memberships, ownership and baseline roles. At least one; a trailing slash is ignored. An issuer that is empty, has an `undefined` or `null` segment (such as `undefined/oauth`), or has a blank part (a leading `/`, an empty host or host label) is rejected: it is what an unset or blank environment variable leaves behind, such as `${process.env.CLERK_JWT_ISSUER_DOMAIN}` with the variable unset.
- `permissions` (`readonly P[]`), required. The kind's vocabulary. No `*` in a name.
- `roles` (`Record<R, RoleDef>`), required. See [`RoleDef`](#roledef).
- `owner` (`{ ownerCan: readonly P[] }`), optional. Makes the kind owned: one owner per scope, who also holds `ownerCan`. No role may name an `ownerCan` permission.
- `signedIn` (`R`), optional. A role every caller from an accepted issuer holds, with no membership.
- `anonymous` (`R`), optional. A role a request with no caller holds.
- `ceiling` (`"inclusive" | "strict"`), default `"inclusive"`. Whether a member may assign roles up to their own rank, or only below it.
- `adminPermissions` ([`AdminPermissions`](#adminpermissions)), optional. Which permission each built-in change needs; defaults to [`DEFAULT_ADMIN_PERMISSIONS`](#default_admin_permissions).
- `singleton` (`boolean`), optional. The kind has one scope, with the id `"default"`.

**See also:** [Scopes and roles](../scopes-and-roles.md).

## `RoleDef`

```ts
export type RoleDef<P extends string = string, KS extends string = string> = {
  rank: number;
  can: readonly Pattern<P>[];
  reach?: Partial<Record<KS, readonly string[]>>;
};
```

One role of a scope kind.

**Parameters:**

- `rank` (`number`), required. A positive whole number. Orders roles for `{ atLeast }` and the ceiling. Ranks may tie.
- `can` (`readonly Pattern[]`), required. What the role may do: exact names, `"resource.*"` or `"*"`. Each pattern must match a declared permission.
- `reach` (`Partial<Record<kind, readonly string[]>>`), optional. Only on roles of the `reachFrom` kind: per target kind, the exact permissions the role holds in every scope of that kind. No patterns, no owner-only permissions.

**See also:** [Staff reach](../staff-reach.md).

## `GrantKindDef`

```ts
export type GrantKindDef = {
  /** Default `"visible"`. */
  visibility?: GrantVisibility;
  /** Issuers a grant of this kind accepts; default the scope kind's. */
  issuers?: readonly string[];
  maxDurationMs: number;
  /**
   * Default `true`. `false`: a grant of this kind gives no authority to hand
   * out access (assign, resume, invite, openGrant); removing access and
   * ordinary checks are unaffected.
   */
  delegate?: boolean;
};
```

One kind of time-limited grant.

**Parameters:**

- `maxDurationMs` (`number`), required. The longest a grant of this kind may last. A positive finite number.
- `visibility` ([`GrantVisibility`](grants.md#grantvisibility)), default `"visible"`. What the scope's owner sees.
- `issuers` (`readonly string[]`), optional. Issuers a grant of this kind accepts. Defaults to the scope kind's. List your staff issuer to let staff hold grants in customer scopes. Checked like the scope kind's `issuers`.
- `delegate` (`boolean`), default `true`. `false` makes a grant of this kind unable to hand out access: `assign` (demotion included), `resume`, `invite` and `openGrant` are decided as if the caller didn't hold it, so it neither passes them nor raises the ceiling. Removing access, lists and ordinary checks are unchanged. See [Grants that can't hand out access](../grants.md#grants-that-cant-hand-out-access).

**See also:** [Grants](../grants.md).

## `Pattern`

```ts
export type Pattern<P extends string = string> = P | `${string}.*` | "*";
```

A permission pattern in a role's `can`: an exact name, a `"resource.*"` wildcard (any permission starting `resource.`), or `"*"` (every permission of the kind).

## `AdminPermissions`

```ts
export type AdminPermissions<P extends string = string> = {
  manage?: P;
  invite?: P;
  grants?: P;
  read?: P;
  audit?: P;
};
```

Which permission each built-in change requires, set per kind in `adminPermissions`. A field left out uses its default.

- `manage`: `assign`, `revoke`, `suspend`, `resume`.
- `invite`: `invite`, `revokeInvitation`, `listInvitations`.
- `grants`: `openGrant`, `closeGrant` by someone other than the holder, and invitations that open a grant.
- `read`: `listMembers`.
- `audit`: `listAudit`.

**See also:** [`DEFAULT_ADMIN_PERMISSIONS`](#default_admin_permissions).

## `DEFAULT_ADMIN_PERMISSIONS`

```ts
export const DEFAULT_ADMIN_PERMISSIONS = {
  manage: "members.manage",
  invite: "members.invite",
  grants: "grants.open",
  read: "members.read",
  audit: "audit.read",
} as const;
```

The defaults for [`AdminPermissions`](#adminpermissions). A kind that declares none of these permissions has nobody who can make those changes, except through [the system path](../system-changes.md).

## `ValidatePolicy`

```ts
export type ValidatePolicy<Pol extends Policy> = {
  scopes: { [K in KindOf<Pol>]: ValidKind<Pol, K> };
  grants?: Record<string, GrantKindDef>;
  reachFrom?: OneOf<Declared<Pol, "reachFrom">, KindOf<Pol>>;
};
```

The shape a policy must have given its own declarations. `definePolicy` and `defineAccess` intersect it with the inferred policy, so a name the policy does not declare is a type error at that name.

## `KindOf`

```ts
export type KindOf<Pol extends Policy> = keyof Pol["scopes"] & string;
```

The scope kind names of a policy.

## `PermissionOf`

```ts
export type PermissionOf<
  Pol extends Policy,
  K extends KindOf<Pol>,
> = Pol["scopes"][K]["permissions"][number];
```

The permission names a scope kind declares.

## `RoleOf`

```ts
export type RoleOf<
  Pol extends Policy,
  K extends KindOf<Pol>,
> = keyof Pol["scopes"][K]["roles"] & string;
```

The role names a scope kind declares.

## `GrantKindOf`

```ts
export type GrantKindOf<Pol extends Policy> = Pol extends { grants: infer G }
  ? keyof NonNullable<G> & string
  : never;
```

The grant kind names of a policy, or `never` when it declares none.

## `allows`

```ts
export function allows(
  patterns: readonly string[],
  permission: string,
): boolean {
```

Whether any of `patterns` grants `permission`, by the rules of [`Pattern`](#pattern). It needs no `ctx`. Use it to test your own pattern lists, for example in a UI.

**Parameters:**

- `patterns` (`readonly string[]`), required.
- `permission` (`string`), required.

**Returns:** `boolean`.
