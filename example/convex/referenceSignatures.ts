import type { PaginationOptions, PaginationResult } from "convex/server";
import type {
  AcceptCheck,
  AcceptResult,
  Access,
  AccessConfig,
  AssignResult,
  AuditEntry,
  Caller,
  CallerChecks,
  ChangeOptions,
  CheckOf,
  CheckOptions,
  CheckResult,
  Grant,
  GrantKindOf,
  GrantOptions,
  Invitation,
  InviteOptions,
  KindOf,
  Member,
  MyGrant,
  MyScope,
  Permissions,
  Policy,
  RoleOf,
  ScopeRef,
  SingletonKindOf,
  SystemAcceptCheck,
  SystemAccess,
  SystemInvitee,
  SystemOptions,
} from "../../src/client/index.js";
import type { ComponentApi } from "../../src/component/_generated/component.js";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server.js";
import type { ACCESS_MEMBERS, Equals, Expect } from "./referenceNames.js";

/**
 * The documented signatures. Each member is copied verbatim into
 * `docs/reference/`, and the assertions at the bottom make `tsc` fail when a
 * member drifts from the real `Access` class or `SystemAccess` type. This
 * file holds only types, no Convex functions.
 */

// biome-ignore format: documented signatures are copied verbatim into docs/reference
interface AccessMembers<Pol extends Policy> {
  readonly component: ComponentApi;
  readonly policy: Pol;
}

// biome-ignore format: documented signatures are copied verbatim into docs/reference
interface AccessMethods<Pol extends Policy> {
  scope<K extends SingletonKindOf<Pol>>(kind: K, id?: string): ScopeRef<K>;
  scope<K extends KindOf<Pol>>(kind: K, id: string): ScopeRef<K>;
  caller(ctx: QueryCtx | MutationCtx | ActionCtx): Promise<Caller | null>;
  require<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, check: NoInfer<CheckOf<Pol, K>>, opts?: CheckOptions): Promise<CheckResult>;
  can<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, check: NoInfer<CheckOf<Pol, K>>, opts?: CheckOptions): Promise<boolean>;
  permissions<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>): Promise<Permissions | null>;
  verifiedCaller(c: { issuer: string; subject: string }): Caller;
  withCaller(caller: Caller): CallerChecks<Pol>;
  asSystem(name: string, reason: string, opts?: { allowSignedIn?: boolean }): SystemAccess<Pol>;
  createScope<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: { ownerRole: NoInfer<RoleOf<Pol, K>> } & ChangeOptions): Promise<null>;
  assign<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, role: NoInfer<RoleOf<Pol, K>>, opts?: ChangeOptions): Promise<AssignResult>;
  revoke<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: ChangeOptions): Promise<null>;
  suspend<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: ChangeOptions): Promise<null>;
  resume<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: ChangeOptions): Promise<null>;
  leave<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: ChangeOptions): Promise<null>;
  transferOwnership<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, to: string, opts?: { freshWithin?: number } & ChangeOptions): Promise<null>;
  invite<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: InviteOptions<Pol, NoInfer<K>>): Promise<{ token: string; invitationId: string }>;
  peekInvitation(ctx: QueryCtx | MutationCtx | ActionCtx, token: string): Promise<Invitation | null>;
  acceptInvitation(ctx: MutationCtx | ActionCtx, token: string, opts?: { acceptCheck?: AcceptCheck } & ChangeOptions): Promise<AcceptResult>;
  revokeInvitation<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, invitationId: string, opts?: ChangeOptions): Promise<null>;
  openGrant<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: GrantOptions<Pol, NoInfer<K>>): Promise<string>;
  closeGrant<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, grantId: string, opts?: ChangeOptions): Promise<null>;
  noteGrantSession(ctx: MutationCtx | ActionCtx, result: CheckResult): Promise<boolean>;
  listMembers<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, paginationOpts: PaginationOptions): Promise<PaginationResult<Member>>;
  listInvitations<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: { state?: Invitation["state"] }): Promise<Invitation[]>;
  listGrants<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: { includeClosed?: boolean }): Promise<Grant[]>;
  listAudit<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, paginationOpts: PaginationOptions): Promise<PaginationResult<AuditEntry>>;
  myScopes(ctx: QueryCtx | MutationCtx | ActionCtx, kind?: KindOf<Pol>): Promise<MyScope[]>;
  myGrants(ctx: QueryCtx | MutationCtx | ActionCtx, kind?: KindOf<Pol>): Promise<MyGrant[]>;
}

// biome-ignore format: documented signatures are copied verbatim into docs/reference
interface SystemMethods<Pol extends Policy> {
  createScope<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: { owner?: { subject: string; role: NoInfer<RoleOf<Pol, K>> } } & SystemOptions): Promise<null>;
  assign<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, role: NoInfer<RoleOf<Pol, K>>, opts?: SystemOptions): Promise<AssignResult>;
  revoke<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: SystemOptions): Promise<null>;
  suspend<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: SystemOptions): Promise<null>;
  resume<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: SystemOptions): Promise<null>;
  transferOwnership<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, to: string, opts?: SystemOptions): Promise<null>;
  invite<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: Omit<InviteOptions<Pol, NoInfer<K>>, "reason">): Promise<{ token: string; invitationId: string }>;
  acceptInvitationFor(ctx: MutationCtx | ActionCtx, token: string, invitee: SystemInvitee, opts?: { acceptCheck?: SystemAcceptCheck } & SystemOptions): Promise<AcceptResult>;
  openGrant<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: { subject: string; role: NoInfer<RoleOf<Pol, K>>; kind: GrantKindOf<Pol>; durationMs: number } & SystemOptions): Promise<string>;
  closeGrant<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, grantId: string, opts?: SystemOptions): Promise<null>;
  deleteScope<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: SystemOptions): Promise<{ more: boolean }>;
  redactSubject(ctx: MutationCtx | ActionCtx, subject: string, opts?: SystemOptions): Promise<{ more: boolean }>;
  redactEmail(ctx: MutationCtx | ActionCtx, email: string, opts?: SystemOptions): Promise<{ more: boolean }>;
  purgeAudit(ctx: MutationCtx | ActionCtx, opts: { olderThanMs: number }): Promise<{ deleted: number; more: boolean }>;
  listGrants<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: { includeClosed?: boolean }): Promise<Grant[]>;
  listAudit<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, paginationOpts: PaginationOptions): Promise<PaginationResult<AuditEntry>>;
  listAuditForSubject(ctx: QueryCtx | MutationCtx | ActionCtx, subject: string, paginationOpts: PaginationOptions): Promise<PaginationResult<AuditEntry>>;
}

// biome-ignore format: documented signatures are copied verbatim into docs/reference
interface AccessConstructor<Pol extends Policy> {
  new (component: ComponentApi, config: Pol & AccessConfig): Access<Pol>;
}

type Rest<F> = F extends (ctx: never, ...rest: infer R) => unknown ? R : never;
type Ret<F> = F extends (...args: never[]) => infer R ? R : never;
type HasCtx<F> = Parameters<
  F extends (...a: never[]) => unknown ? F : never
>[0];

/** Members whose first parameter is not a ctx. */
type CtxFree = "scope" | "verifiedCaller" | "withCaller" | "asSystem";

/** Parameters after `ctx` and the return type match `Actual[K]`; each documented ctx kind is accepted. */
type Matches<Doc, Actual> = {
  [K in keyof Doc & keyof Actual]: K extends CtxFree
    ? Equals<
        Parameters<Doc[K] & ((...a: never[]) => unknown)>,
        Parameters<Actual[K] & ((...a: never[]) => unknown)>
      > extends true
      ? Equals<Ret<Doc[K]>, Ret<Actual[K]>>
      : false
    : Equals<Rest<Doc[K]>, Rest<Actual[K]>> extends true
      ? Equals<Ret<Doc[K]>, Ret<Actual[K]>> extends true
        ? HasCtx<Doc[K]> extends HasCtx<Actual[K]>
          ? true
          : false
        : false
      : false;
};
type AllTrue<T> = T[keyof T] extends true ? true : false;

type AnyAccess = Access<Policy>;

export type _accessKeys = Expect<
  Equals<
    keyof AccessMethods<Policy>,
    Exclude<(typeof ACCESS_MEMBERS)[number], "component" | "policy">
  >
>;
export type _systemKeys = Expect<
  Equals<keyof SystemMethods<Policy>, keyof SystemAccess<Policy>>
>;
export type _access = Expect<
  AllTrue<Matches<AccessMethods<Policy>, AnyAccess>>
>;
export type _system = Expect<
  AllTrue<Matches<SystemMethods<Policy>, SystemAccess<Policy>>>
>;
export type _members = Expect<
  Equals<AccessMembers<Policy>, Pick<AnyAccess, "component" | "policy">>
>;
export type _constructor = Expect<
  Equals<
    ConstructorParameters<AccessConstructor<Policy>>,
    ConstructorParameters<typeof Access<Policy>>
  >
>;
