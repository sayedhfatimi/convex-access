import type {
  GenericActionCtx,
  GenericDataModel,
  GenericMutationCtx,
  GenericQueryCtx,
} from "convex/server";
import type {
  Access,
  AccessConfig,
  Policy,
  SystemAccess,
} from "../../src/client/index.js";

/**
 * The public names the API reference must document. `reference.test.ts` checks
 * each has a heading in `docs/reference/`; the assertions at the bottom make
 * `tsc` fail when one of these lists drifts from the class or its types.
 * This file holds only constants and types, no Convex functions.
 */

/** Every key of `Access`, including the public `component` and `policy`. */
export const ACCESS_MEMBERS = [
  "component",
  "policy",
  "scope",
  "caller",
  "require",
  "can",
  "permissions",
  "verifiedCaller",
  "withCaller",
  "asSystem",
  "createScope",
  "assign",
  "revoke",
  "suspend",
  "resume",
  "leave",
  "transferOwnership",
  "invite",
  "peekInvitation",
  "acceptInvitation",
  "revokeInvitation",
  "openGrant",
  "closeGrant",
  "noteGrantSession",
  "listMembers",
  "listInvitations",
  "listGrants",
  "listAudit",
  "myScopes",
  "myGrants",
] as const;

/** Every key of `SystemAccess`, the object `asSystem` returns. */
export const SYSTEM_MEMBERS = [
  "createScope",
  "assign",
  "revoke",
  "suspend",
  "resume",
  "transferOwnership",
  "invite",
  "acceptInvitationFor",
  "openGrant",
  "closeGrant",
  "deleteScope",
  "redactSubject",
  "redactEmail",
  "purgeAudit",
  "listGrants",
  "listAudit",
  "listAuditForSubject",
] as const;

/** Every key of `AccessConfig`, what `defineAccess` takes besides the policy. */
export const CONFIG = ["adapter", "resolveSubject"] as const;

/**
 * Which `ctx` each method accepts, worded as the overview's table in
 * `docs/reference/README.md` words it. `reference.test.ts` checks the table
 * matches this; the assertions at the bottom make `tsc` fail when a label no
 * longer matches the method's real first parameter, or a method is missing.
 */
export const CONTEXTS = {
  scope: "none",
  caller: "query, mutation or action",
  require: "query, mutation or action",
  can: "query, mutation or action",
  permissions: "query, mutation or action",
  verifiedCaller: "none",
  withCaller: "none",
  asSystem: "none",
  createScope: "mutation or action",
  assign: "mutation or action",
  revoke: "mutation or action",
  suspend: "mutation or action",
  resume: "mutation or action",
  leave: "mutation or action",
  transferOwnership: "mutation or action",
  invite: "mutation or action",
  peekInvitation: "query, mutation or action",
  acceptInvitation: "mutation or action",
  revokeInvitation: "mutation or action",
  openGrant: "mutation or action",
  closeGrant: "mutation or action",
  noteGrantSession: "mutation or action",
  listMembers: "query, mutation or action",
  listInvitations: "query, mutation or action",
  listGrants: "query, mutation or action",
  listAudit: "query, mutation or action",
  myScopes: "query, mutation or action",
  myGrants: "query, mutation or action",
  "SystemAccess.createScope": "mutation or action",
  "SystemAccess.assign": "mutation or action",
  "SystemAccess.revoke": "mutation or action",
  "SystemAccess.suspend": "mutation or action",
  "SystemAccess.resume": "mutation or action",
  "SystemAccess.transferOwnership": "mutation or action",
  "SystemAccess.invite": "mutation or action",
  "SystemAccess.acceptInvitationFor": "mutation or action",
  "SystemAccess.openGrant": "mutation or action",
  "SystemAccess.closeGrant": "mutation or action",
  "SystemAccess.deleteScope": "mutation or action",
  "SystemAccess.redactSubject": "mutation or action",
  "SystemAccess.redactEmail": "mutation or action",
  "SystemAccess.purgeAudit": "mutation or action",
  "SystemAccess.listGrants": "query, mutation or action",
  "SystemAccess.listAudit": "query, mutation or action",
  "SystemAccess.listAuditForSubject": "query, mutation or action",
} as const;

export type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export type Expect<T extends true> = T;

type AnyAccess = Access<Policy>;
type AnySystem = SystemAccess<Policy>;

export type _members = Expect<
  Equals<keyof AnyAccess, (typeof ACCESS_MEMBERS)[number]>
>;
export type _system = Expect<
  Equals<keyof AnySystem, (typeof SYSTEM_MEMBERS)[number]>
>;
export type _config = Expect<
  Equals<keyof AccessConfig, (typeof CONFIG)[number]>
>;

/** Every callable member, with the system path's as `SystemAccess.member`. */
type CallableMember =
  | Exclude<keyof AnyAccess, "component" | "policy">
  | `SystemAccess.${keyof AnySystem}`;

/** The method a `CONTEXTS` key names. */
type MethodAt<K extends string> = K extends `SystemAccess.${infer M}`
  ? M extends keyof AnySystem
    ? AnySystem[M]
    : never
  : K extends keyof AnyAccess
    ? AnyAccess[K]
    : never;

/** Whether `F`'s first parameter accepts a real Convex context `C`. */
type Accepts<F, C> = F extends (ctx: infer P, ...rest: never[]) => unknown
  ? [C] extends [P]
    ? true
    : false
  : false;

type Q = GenericQueryCtx<GenericDataModel>;
type M = GenericMutationCtx<GenericDataModel>;
type A = GenericActionCtx<GenericDataModel>;

/** The table's wording for what `F` accepts; `never` for any other mix. */
type ContextLabel<F> = [Accepts<F, Q>, Accepts<F, M>, Accepts<F, A>] extends [
  true,
  true,
  true,
]
  ? "query, mutation or action"
  : [Accepts<F, Q>, Accepts<F, M>, Accepts<F, A>] extends [false, true, true]
    ? "mutation or action"
    : [Accepts<F, Q>, Accepts<F, M>, Accepts<F, A>] extends [
          false,
          false,
          false,
        ]
      ? "none"
      : never;

export type _contextKeys = Expect<
  Equals<keyof typeof CONTEXTS, CallableMember>
>;
export type _contexts = Expect<
  Equals<
    typeof CONTEXTS,
    { readonly [K in keyof typeof CONTEXTS]: ContextLabel<MethodAt<K>> }
  >
>;
