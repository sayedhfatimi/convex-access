import type { Adapter } from "../adapters/types.js";
import type { ComponentApi } from "../component/_generated/component.js";
import type {
  GrantKindDef,
  KindOf,
  PermissionOf,
  Policy,
  RoleOf,
  ScopeKindDef,
  ValidatePolicy,
} from "../policy/types.js";
import { validatePolicy } from "../policy/validate.js";
import type { AccessErrorCode, Caller, ScopeRef } from "../shared/types.js";
import {
  type AdminMethods,
  adminMethods,
  type ChangeCtx,
  type RunMutationCtx,
} from "./admin.js";
import {
  type CallerCtx,
  checkedCaller,
  makeVerifiedCaller,
  type ResolveSubject,
  type RunQueryCtx,
  resolveCaller,
} from "./caller.js";
import {
  type CheckResult,
  type Compiled,
  compile,
  decide,
  type Permissions,
  requireCheck,
  scopeRef,
  standing,
} from "./checks.js";
import { type SystemAccess, systemMethods } from "./system.js";

export { combine } from "../adapters/combine.js";
export type { Adapter, AdapterCtx } from "../adapters/types.js";
export {
  type AdminPermissions,
  DEFAULT_ADMIN_PERMISSIONS,
  definePolicy,
  type GrantKindDef,
  type GrantKindOf,
  type KindOf,
  type Pattern,
  type PermissionOf,
  type Policy,
  type RoleDef,
  type RoleOf,
  type ScopeKindDef,
  type ValidatePolicy,
} from "../policy/types.js";
export { accessError } from "../shared/errors.js";
export { allows } from "../shared/match.js";
export type {
  AccessErrorCode,
  Actor,
  AuditAction,
  Caller,
  GrantVisibility,
  Lookup,
  ScopeRef,
} from "../shared/types.js";
export type {
  AcceptCheck,
  AcceptResult,
  AdminMethods,
  AssignResult,
  AuditEntry,
  ChangeCtx,
  ChangeOptions,
  Grant,
  GrantOptions,
  Invitation,
  InvitationBind,
  InviteOptions,
  Member,
  MyGrant,
  MyScope,
  RunMutationCtx,
} from "./admin.js";
export type {
  CallerCtx,
  ResolveCtx,
  ResolveSubject,
  RunQueryCtx,
} from "./caller.js";
export type { CheckResult, Permissions, Via } from "./checks.js";
export type {
  SystemAcceptCheck,
  SystemAccess,
  SystemCtx,
  SystemInvitee,
  SystemOptions,
} from "./system.js";

/** Every code an access error carries in `error.data.code`. */
export const ACCESS_ERROR_CODES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "REVERIFY",
  "NOT_FOUND",
  "CONFLICT",
  "INVALID",
] as const satisfies readonly AccessErrorCode[];

/** What `defineAccess` takes besides the policy. */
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

export type CheckOptions = {
  /** Step-up: the caller must have verified their sign-in within this many ms. */
  freshWithin?: number;
};

/** A permission of kind `K`, or the minimum role `{ atLeast }`. */
export type CheckOf<Pol extends Policy, K extends KindOf<Pol>> =
  | PermissionOf<Pol, K>
  | { atLeast: RoleOf<Pol, K> };

/** The kinds of a policy declared `singleton: true`. */
export type SingletonKindOf<Pol extends Policy> = {
  [K in KindOf<Pol>]: Pol["scopes"][K] extends { singleton: true } ? K : never;
}[KindOf<Pol>];

/** Checks and changes for one fixed caller; see `Access.withCaller`. */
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

/** The change and list methods every `Access` carries (from `./admin`). */
export interface Access<Pol extends Policy>
  extends AdminMethods<Pol, CallerCtx, CallerCtx & RunMutationCtx> {}

/**
 * The app-side client. Build one with `defineAccess`. Every check and
 * change derives the caller from `ctx` through the adapter; none takes a
 * subject. The only path with no caller is `asSystem`.
 *
 * The change and list methods (`assign`, `invite`, `listAudit`, ...) are own
 * properties the constructor assigns, not prototype methods: a subclass that
 * overrides one is shadowed by the constructor's assignment. Wrap the
 * instance instead of subclassing it to change them.
 */
// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: the constructor assigns every member of the merged AdminMethods interface (Object.assign).
export class Access<Pol extends Policy> {
  /** The validated policy (issuers normalised). */
  readonly policy: Pol;
  protected readonly compiled: Compiled;
  protected readonly adapter: Adapter;
  protected readonly resolveSubject: ResolveSubject | undefined;

  constructor(
    public readonly component: ComponentApi,
    config: Pol & AccessConfig,
  ) {
    const { adapter, resolveSubject, ...policy } = config;
    if (typeof adapter !== "function") {
      throw new Error("convex-access: defineAccess needs an adapter");
    }
    if (resolveSubject !== undefined && typeof resolveSubject !== "function") {
      throw new Error("convex-access: resolveSubject must be a function");
    }
    this.policy = validatePolicy(policy as unknown as Pol);
    this.compiled = compile(this.policy);
    this.adapter = adapter;
    this.resolveSubject = resolveSubject;
    Object.assign(
      this,
      adminMethods<Pol, CallerCtx>(
        { component, compiled: this.compiled },
        (ctx) => this.resolve(ctx),
      ),
    );
  }

  /**
   * A scope reference. `id` defaults to `"default"` for a singleton kind and
   * is required otherwise (a missing one throws `INVALID`).
   */
  scope<K extends SingletonKindOf<Pol>>(kind: K, id?: string): ScopeRef<K>;
  scope<K extends KindOf<Pol>>(kind: K, id: string): ScopeRef<K>;
  scope(kind: string, id?: string): ScopeRef {
    return scopeRef(this.compiled, kind, id);
  }

  /**
   * The request's caller: the adapter's, with `subject` replaced by
   * `resolveSubject`'s result when one is configured (the provider's subject
   * then moves to `providerSubject`). The same caller a `CheckResult` carries.
   * `null` when signed out (also in an HTTP action without a token) or when
   * `resolveSubject` returns `null`.
   */
  async caller(ctx: CallerCtx): Promise<Caller | null> {
    return await this.resolve(ctx);
  }

  /**
   * Throws unless the caller passes `check` in `scope`: `UNAUTHENTICATED`
   * with no caller, `REVERIFY` when `freshWithin` isn't met, otherwise
   * `FORBIDDEN` (never saying why). Returns how access was given.
   */
  async require<K extends KindOf<Pol>>(
    ctx: CallerCtx,
    scope: ScopeRef<K>,
    check: NoInfer<CheckOf<Pol, K>>,
    opts?: CheckOptions,
  ): Promise<CheckResult> {
    const who = await this.resolve(ctx);
    return await requireCheck(
      ctx,
      this.component,
      this.compiled,
      who,
      scope,
      check,
      opts,
    );
  }

  /** Whether the caller passes `check` in `scope`. Never throws a denial. */
  async can<K extends KindOf<Pol>>(
    ctx: CallerCtx,
    scope: ScopeRef<K>,
    check: NoInfer<CheckOf<Pol, K>>,
    opts?: CheckOptions,
  ): Promise<boolean> {
    const who = await this.resolve(ctx);
    return passed(
      await decide(ctx, this.component, this.compiled, who, scope, check, opts),
    );
  }

  /** The caller's role and permissions in `scope`, for UI gating; `null` when none. */
  async permissions<K extends KindOf<Pol>>(
    ctx: CallerCtx,
    scope: ScopeRef<K>,
  ): Promise<Permissions | null> {
    const who = await this.resolve(ctx);
    return await standing(ctx, this.component, this.compiled, who, scope);
  }

  /**
   * A caller for a credential the app verified itself: an API key, a hashed
   * machine token, a worker secret. **This verifies nothing**: call it only
   * after your own check (a hash lookup, a constant-time compare) passed.
   * Use your own issuer string (e.g. `"app:apikey"`) and list it in the
   * `issuers` of the kinds machine callers may hold roles in. The caller has
   * no `verifiedAt`, so it never passes a `freshWithin` check. [D3]
   */
  verifiedCaller(c: { issuer: string; subject: string }): Caller {
    return makeVerifiedCaller(c);
  }

  /**
   * Checks for a fixed caller, with no adapter call. Same rules as
   * `require`, `can` and `permissions`; the caller is used as is (no
   * `resolveSubject`). [D3]
   *
   * **It trusts any `Caller` it is given.** A hand-built caller with a
   * provider's issuer acts as that provider's user, and a `verifiedAt` on it
   * passes `freshWithin`. Pass only callers from `verifiedCaller`, built for
   * a credential your server verified (or one from `caller(ctx)`); never
   * build one from request arguments.
   */
  withCaller(caller: Caller): CallerChecks<Pol> {
    const who = checkedCaller(caller);
    const { component, compiled } = this;
    return {
      ...adminMethods<Pol, RunQueryCtx>(
        { component, compiled },
        async () => who,
      ),
      require: async (ctx, scope, check, opts) =>
        await requireCheck(ctx, component, compiled, who, scope, check, opts),
      can: async (ctx, scope, check, opts) =>
        passed(await decide(ctx, component, compiled, who, scope, check, opts)),
      permissions: async (ctx, scope) =>
        await standing(ctx, component, compiled, who, scope),
    };
  }

  /**
   * Changes with no caller, for internal functions, webhooks and HTTP
   * actions [D10]. Each is audited with actor `{ type: "system", name }`
   * and `reason`.
   *
   * **Server code only.** Nothing stops a public function from calling it,
   * so every method first refuses (`FORBIDDEN`) when `ctx.auth` holds an
   * identity (a public function called by a signed-in user), unless
   * `{ allowSignedIn: true }` is given. An HTTP action without a token
   * counts as no identity.
   */
  asSystem(
    name: string,
    reason: string,
    opts?: { allowSignedIn?: boolean },
  ): SystemAccess<Pol> {
    return systemMethods<Pol>(
      { component: this.component, compiled: this.compiled },
      name,
      reason,
      opts,
    );
  }

  protected async resolve(ctx: CallerCtx): Promise<Caller | null> {
    return await resolveCaller(ctx, this.adapter, this.resolveSubject);
  }
}

const passed = (d: Awaited<ReturnType<typeof decide>>): boolean =>
  d !== "reverify" && d.allowed;

/**
 * The policy type `defineAccess` infers: each part is its own type parameter,
 * so a context-sensitive `resolveSubject` can't defeat inference. `grants` is
 * `Record<never, never>` and `reachFrom` `never` when the policy leaves them out.
 */
export type AccessPolicy<
  S extends Record<string, ScopeKindDef>,
  G extends Record<string, GrantKindDef>,
  R extends string,
> = { scopes: S; grants: G; reachFrom: R };

/**
 * Builds the app's access client from its policy. Throws at module load on a
 * policy `validatePolicy` rejects; a permission, role or reach entry the
 * policy doesn't declare is a type error, as with `definePolicy`.
 */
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
  return new Access(component, config as AccessPolicy<S, G, R> & AccessConfig);
}
