import type { GrantVisibility } from "../shared/types.js";

/** A permission name, a `"resource.*"` wildcard, or `"*"` (everything in the kind). */
export type Pattern<P extends string = string> = P | `${string}.*` | "*";

/**
 * A role in a scope kind. `rank` orders roles for `atLeast` and the
 * assignment ceiling. `reach` (only on roles of the `reachFrom` kind) lists,
 * per target kind, the exact target-kind permissions the role holds in every
 * scope of that kind; no wildcards.
 */
export type RoleDef<P extends string = string, KS extends string = string> = {
  rank: number;
  can: readonly Pattern<P>[];
  reach?: Partial<Record<KS, readonly string[]>>;
};

/** Which permission each built-in admin change requires. */
export type AdminPermissions<P extends string = string> = {
  manage?: P;
  invite?: P;
  grants?: P;
  read?: P;
  audit?: P;
};

/** The defaults for `adminPermissions`. */
export const DEFAULT_ADMIN_PERMISSIONS = {
  manage: "members.manage",
  invite: "members.invite",
  grants: "grants.open",
  read: "members.read",
  audit: "audit.read",
} as const;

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

export type Policy = {
  scopes: Record<string, ScopeKindDef>;
  grants?: Record<string, GrantKindDef>;
  /** The singleton kind whose roles may declare `reach`; default `"platform"`. */
  reachFrom?: string;
};

/** The scope kind names of a policy. */
export type KindOf<Pol extends Policy> = keyof Pol["scopes"] & string;

/** The permission names a scope kind declares. */
export type PermissionOf<
  Pol extends Policy,
  K extends KindOf<Pol>,
> = Pol["scopes"][K]["permissions"][number];

/** The role names a scope kind declares. */
export type RoleOf<
  Pol extends Policy,
  K extends KindOf<Pol>,
> = keyof Pol["scopes"][K]["roles"] & string;

/** The grant kind names of a policy (`never` when it declares none). */
export type GrantKindOf<Pol extends Policy> = Pol extends { grants: infer G }
  ? keyof NonNullable<G> & string
  : never;

type ValidRole<Pol extends Policy, K extends KindOf<Pol>> = {
  rank: number;
  can: readonly Pattern<PermissionOf<Pol, K>>[];
  reach?: { [T in KindOf<Pol>]?: readonly PermissionOf<Pol, T>[] };
};

/**
 * `U` when the declared value `S` is one of `U`, otherwise an object type
 * naming the expected names. (A plain `U` would intersect a wrong literal to
 * `never` and collapse the whole policy object, moving the error elsewhere.)
 */
type OneOf<S, U extends string> = [S] extends [U]
  ? U
  : { readonly "expected one of": U };

type Declared<T, F extends PropertyKey> = T extends {
  readonly [k in F]: infer S;
}
  ? S
  : undefined;

type ValidKind<Pol extends Policy, K extends KindOf<Pol>> = {
  issuers: readonly string[];
  permissions: readonly string[];
  roles: { [R in RoleOf<Pol, K>]: ValidRole<Pol, K> };
  owner?: { ownerCan: readonly PermissionOf<Pol, K>[] };
  signedIn?: OneOf<Declared<Pol["scopes"][K], "signedIn">, RoleOf<Pol, K>>;
  anonymous?: OneOf<Declared<Pol["scopes"][K], "anonymous">, RoleOf<Pol, K>>;
  ceiling?: "inclusive" | "strict";
  adminPermissions?: {
    [A in keyof AdminPermissions]?: OneOf<
      Declared<Declared<Pol["scopes"][K], "adminPermissions">, A>,
      PermissionOf<Pol, K>
    >;
  };
  singleton?: boolean;
};

/**
 * The shape a policy must have given its own declarations: every permission,
 * role and reach list names something the policy declares. Intersect with the
 * inferred policy (`p: P & ValidatePolicy<P>`) to turn typos into type errors.
 */
export type ValidatePolicy<Pol extends Policy> = {
  scopes: { [K in KindOf<Pol>]: ValidKind<Pol, K> };
  grants?: Record<string, GrantKindDef>;
  reachFrom?: OneOf<Declared<Pol, "reachFrom">, KindOf<Pol>>;
};

/**
 * Identity at runtime; at the type level it infers the policy's literal
 * names and rejects a permission, role or reach entry the policy doesn't
 * declare. Runtime rules (ranks, issuers, reachFrom) are `validatePolicy`'s.
 */
export function definePolicy<const P extends Policy>(
  policy: P & ValidatePolicy<P>,
): P {
  return policy;
}
