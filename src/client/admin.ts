import type {
  FunctionReturnType,
  GenericActionCtx,
  GenericDataModel,
  PaginationOptions,
  PaginationResult,
} from "convex/server";
import type { ComponentApi } from "../component/_generated/component.js";
import {
  type Check,
  canAssign,
  type Decision,
  type EvaluateInput,
  effectiveRank,
  evaluate,
  holdings,
  isFresh,
} from "../policy/evaluate.js";
import {
  type AdminPermissions,
  DEFAULT_ADMIN_PERMISSIONS,
  type GrantKindOf,
  type KindOf,
  type Policy,
  type RoleOf,
  type ScopeKindDef,
} from "../policy/types.js";
import { accessError } from "../shared/errors.js";
import { normalizeIssuer } from "../shared/issuer.js";
import { newToken, sha256Hex } from "../shared/token.js";
import type {
  Actor,
  AuditAction,
  Caller,
  GrantVisibility,
  ScopeRef,
} from "../shared/types.js";
import type { RunQueryCtx } from "./caller.js";
import {
  type CheckResult,
  type Compiled,
  gather,
  kindDefOf,
  scopeRef,
} from "./checks.js";

/** A context that can run mutations: mutation, action or HTTP action. */
export type RunMutationCtx = Pick<
  GenericActionCtx<GenericDataModel>,
  "runMutation"
>;

/** A context a change runs in: it reads and writes the component. */
export type ChangeCtx = RunQueryCtx & RunMutationCtx;

/** What every change accepts besides its own arguments. */
export type ChangeOptions = {
  /** Why; stored on the audit entry. */
  reason?: string;
  /** Any JSON; stored on the audit entry under `metadata.app`. */
  metadata?: unknown;
};

/** How an invitation is proven: the invitee's verified email, the token alone, or the app's hook. */
export type InvitationBind = "email" | "bearer" | "hook";

/** An invitation as `peekInvitation` shows it. Never holds the token or its hash. */
export type Invitation = NonNullable<
  FunctionReturnType<ComponentApi["invitations"]["peek"]>
>;

/** What accepting an invitation produced. */
export type AcceptResult = FunctionReturnType<
  ComponentApi["invitations"]["accept"]
>;

/** A member as the lists return them. */
export type Member = NonNullable<
  FunctionReturnType<ComponentApi["members"]["get"]>
>;

/** A grant as `listGrants` returns them. */
export type Grant = FunctionReturnType<ComponentApi["grants"]["list"]>[number];

/** A scope the caller belongs to, from `myScopes`. */
export type MyScope = FunctionReturnType<
  ComponentApi["members"]["ofSubject"]
>[number];

/** One of the caller's own open grants, from `myGrants`. */
export type MyGrant = FunctionReturnType<
  ComponentApi["grants"]["ofSubject"]
>[number];

/** One audit entry. */
export type AuditEntry = {
  _id: string;
  _creationTime: number;
  at: number;
  actor: Actor;
  actorSubject?: string;
  action: AuditAction;
  kind: string;
  scopeId: string;
  subject?: string;
  relatedSubject?: string;
  role?: string;
  grantId?: string;
  invitationId?: string;
  grantVisibility?: GrantVisibility;
  /** The grant the actor made the change through, when there was one. */
  actingGrantId?: string;
  actingGrantVisibility?: GrantVisibility;
  reason?: string;
  // biome-ignore lint/suspicious/noExplicitAny: app-supplied JSON
  metadata?: any;
};

/** Decides a hook-bound invitation: return true to let `caller` accept it. */
export type AcceptCheck = (
  caller: Caller,
  invitation: Invitation,
) => boolean | Promise<boolean>;

export type InviteOptions<Pol extends Policy, K extends KindOf<Pol>> = {
  /** An email for `bind: "email"`; anything that identifies the invitee otherwise. */
  target: string;
  role: RoleOf<Pol, K>;
  /** Default `"email"` when `target` contains `@`; otherwise required. */
  bind?: InvitationBind;
  /** Acceptance opens this grant instead of a membership. */
  grant?: { kind: GrantKindOf<Pol>; reason: string; durationMs: number };
  /** Default seven days. */
  expiresInMs?: number;
} & ChangeOptions;

export type GrantOptions<Pol extends Policy, K extends KindOf<Pol>> = {
  subject: string;
  role: RoleOf<Pol, K>;
  kind: GrantKindOf<Pol>;
  reason: string;
  /** At most the grant kind's `maxDurationMs`. */
  durationMs: number;
  metadata?: unknown;
};

export type AssignResult = "assigned" | "changed" | "unchanged";

/**
 * The actor-checked changes and lists. Each resolves the caller, checks the
 * scope kind's admin permission (`adminPermissions`, or the defaults) and
 * the rank ceiling, and audits the change with the caller as actor (a
 * `"reach"` actor with the platform role when only reach allowed it).
 * Changing your own membership is refused (`FORBIDDEN`); `leave` is the way
 * out. `Q` is the context the lists take, `M` the one changes take.
 */
export type AdminMethods<Pol extends Policy, Q, M> = {
  /**
   * Create a scope with the caller in it: as owner (an owned kind) or as a
   * member with `ownerRole`, in one change with one `scope.created` entry.
   * The caller's issuer must be one the kind accepts. Singleton kinds are
   * created by the system path only.
   */
  createScope<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    opts: { ownerRole: NoInfer<RoleOf<Pol, K>> } & ChangeOptions,
  ): Promise<null>;
  /** Give `subject` `role` (manage permission; both the new and the current role within the ceiling). */
  assign<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    subject: string,
    role: NoInfer<RoleOf<Pol, K>>,
    opts?: ChangeOptions,
  ): Promise<AssignResult>;
  /** Remove a member (manage permission; their role within the ceiling; never the owner). */
  revoke<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    subject: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /** Suspend a member: they fail every check and keep the row. [D7] */
  suspend<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    subject: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /** Lift a suspension. [D7] */
  resume<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    subject: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /** The caller leaves the scope. The owner can't: transfer ownership first. */
  leave<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    opts?: ChangeOptions,
  ): Promise<null>;
  /**
   * Move the owner flag to member `to`. Owner only (reach never can); with
   * `freshWithin`, the owner's sign-in must be that recent (`REVERIFY`).
   */
  transferOwnership<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    to: string,
    opts?: { freshWithin?: number } & ChangeOptions,
  ): Promise<null>;
  /**
   * Invite someone (invite permission; the role within the ceiling; a
   * `grant` also needs the grants permission). Returns the raw token once:
   * only its SHA-256 hash is stored, so send it now. [D4]
   */
  invite<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    opts: InviteOptions<Pol, NoInfer<K>>,
  ): Promise<{ token: string; invitationId: string }>;
  /** What an invitation token is for; `null` when there is none. Needs no caller. */
  peekInvitation(ctx: Q, token: string): Promise<Invitation | null>;
  /**
   * Accept an invitation as the caller. The caller's issuer must be one the
   * scope kind accepts (a membership) or the grant kind accepts (a grant)
   * [D1]. `bind: "email"` needs the caller's verified email to match;
   * `bind: "hook"` needs `acceptCheck` to return true. Nobody accepts an
   * invitation they created (`FORBIDDEN`).
   */
  acceptInvitation(
    ctx: M,
    token: string,
    opts?: { acceptCheck?: AcceptCheck } & ChangeOptions,
  ): Promise<AcceptResult>;
  /**
   * Revoke an open invitation of this scope: the invite permission with the
   * invited role within the ceiling; a grant invitation also needs the
   * grants permission.
   */
  revokeInvitation<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    invitationId: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /** Open a time-limited grant (grants permission; the role within the ceiling). Returns its id. */
  openGrant<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    opts: GrantOptions<Pol, NoInfer<K>>,
  ): Promise<string>;
  /** Close a grant of this scope: its own subject may, or a holder of the grants permission. */
  closeGrant<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    grantId: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /**
   * Records a grant session: when `result.via === "grant"`, marks the
   * caller's session (`sessionId`, or `"no-session"`) on the grant, writing
   * one `grant.sessionOpened` entry the first time. Call it from a mutation
   * the client fires when a grant holder first acts. Returns whether a new
   * session was recorded.
   */
  noteGrantSession(ctx: RunMutationCtx, result: CheckResult): Promise<boolean>;
  /** Members of the scope (read permission). */
  listMembers<K extends KindOf<Pol>>(
    ctx: Q,
    scope: ScopeRef<K>,
    paginationOpts: PaginationOptions,
  ): Promise<PaginationResult<Member>>;
  /**
   * Invitations of the scope, newest first, at most 200 (invite permission).
   * The same sides as `listGrants`: the scope side doesn't see invitations
   * carrying a `hidden` grant, nor an `afterClose` one until its grant closes.
   */
  listInvitations<K extends KindOf<Pol>>(
    ctx: Q,
    scope: ScopeRef<K>,
    opts?: { state?: Invitation["state"] },
  ): Promise<Invitation[]>;
  /**
   * Grants of the scope, newest first, at most 200 (grants permission). The
   * view depends on the side the caller's access comes from: through staff
   * reach, or a grant whose kind declares `issuers` the scope kind doesn't
   * accept (the platform side), every grant; through anything else (the
   * scope side), the owner view, which hides `hidden` grants and
   * `afterClose` ones still open. The owner always gets the owner view, even
   * without the permission.
   */
  listGrants<K extends KindOf<Pol>>(
    ctx: Q,
    scope: ScopeRef<K>,
    opts?: { includeClosed?: boolean },
  ): Promise<Grant[]>;
  /** The scope's audit trail, newest first, with the same owner/admin views as `listGrants`. */
  listAudit<K extends KindOf<Pol>>(
    ctx: Q,
    scope: ScopeRef<K>,
    paginationOpts: PaginationOptions,
  ): Promise<PaginationResult<AuditEntry>>;
  /** The caller's memberships (at most 200), in kinds that accept the caller's issuer. */
  myScopes(ctx: Q, kind?: KindOf<Pol>): Promise<MyScope[]>;
  /**
   * The caller's own open, unexpired grants (at most 200), whatever their
   * visibility, in kinds the policy declares, whose grant kind accepts the
   * caller's issuer.
   */
  myGrants(ctx: Q, kind?: KindOf<Pol>): Promise<MyGrant[]>;
};

/** The component and compiled policy every change works with. */
export type Core = { component: ComponentApi; compiled: Compiled };

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const forbidden = (message = "Not allowed") =>
  accessError("FORBIDDEN", message);

/** Drops `undefined` fields, so optional arguments are left out, not sent. */
export function defined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as T;
}

export function requireCaller(who: Caller | null): Caller {
  if (!who) throw accessError("UNAUTHENTICATED", "Sign in to continue");
  return who;
}

export function acceptsIssuer(
  issuers: readonly string[] | undefined,
  issuer: string,
): boolean {
  const mine = normalizeIssuer(issuer);
  return (
    mine !== "" && (issuers ?? []).some((i) => normalizeIssuer(i) === mine)
  );
}

const roleOf = (def: ScopeKindDef, role: string) =>
  typeof role === "string" && Object.hasOwn(def.roles, role)
    ? def.roles[role]
    : undefined;

/** A role the kind declares; anything else is a programming error. */
export function assertRole(def: ScopeKindDef, role: string): void {
  if (!roleOf(def, role)) {
    throw accessError("INVALID", `Unknown role "${String(role)}"`);
  }
}

/** The roles strictly below `role`: an accepted invitation replaces these. */
export function rolesBelow(def: ScopeKindDef, role: string): string[] {
  const target = roleOf(def, role);
  if (!target) throw forbidden("This invitation's role no longer exists");
  return Object.entries(def.roles)
    .filter(([, r]) => r.rank < target.rank)
    .map(([name]) => name);
}

/** The scope reference (validated) and its kind. */
export function resolveScope(
  c: Compiled,
  given: ScopeRef,
): { scope: ScopeRef; kindDef: ScopeKindDef } {
  const scope = scopeRef(c, given?.kind, given?.id);
  return { scope, kindDef: kindDefOf(c, scope.kind) };
}

/**
 * The invitation's grant, checked against the policy: a declared grant kind,
 * a reason, and `0 < durationMs <= maxDurationMs`.
 */
export function grantSpec(
  c: Compiled,
  grant: { kind: string; reason: string; durationMs: number },
): {
  grantKind: string;
  reason: string;
  durationMs: number;
  visibility: GrantVisibility;
} {
  const kinds = c.policy.grants ?? {};
  if (typeof grant.kind !== "string" || !Object.hasOwn(kinds, grant.kind)) {
    throw accessError("INVALID", `Unknown grant kind "${String(grant.kind)}"`);
  }
  const def = kinds[grant.kind];
  if (typeof grant.reason !== "string" || grant.reason.trim() === "") {
    throw accessError("INVALID", "A grant needs a reason");
  }
  const { durationMs } = grant;
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw accessError("INVALID", "A grant needs a positive duration");
  }
  if (durationMs > def.maxDurationMs) {
    throw accessError(
      "INVALID",
      `A ${grant.kind} grant lasts at most ${def.maxDurationMs} ms`,
    );
  }
  return {
    grantKind: grant.kind,
    reason: grant.reason,
    durationMs,
    visibility: def.visibility ?? "visible",
  };
}

/** The invitation's bind and expiry, with the defaults applied. */
export function invitationTerms(opts: {
  target: string;
  bind?: InvitationBind;
  expiresInMs?: number;
}): { bind: InvitationBind; expiresAt: number } {
  if (typeof opts.target !== "string" || opts.target.trim() === "") {
    throw accessError("INVALID", "An invitation needs a target");
  }
  const bind = opts.bind ?? (opts.target.includes("@") ? "email" : undefined);
  if (bind === undefined) {
    throw accessError(
      "INVALID",
      'A target that is not an email needs an explicit bind ("bearer" or "hook")',
    );
  }
  const expiresInMs = opts.expiresInMs ?? SEVEN_DAYS_MS;
  if (!Number.isFinite(expiresInMs) || expiresInMs <= 0) {
    throw accessError("INVALID", "expiresInMs must be a positive number");
  }
  return { bind, expiresAt: Date.now() + expiresInMs };
}

/** A fresh token and its hash: only the hash is stored. */
export async function mintToken(): Promise<{
  token: string;
  tokenHash: string;
}> {
  const token = newToken();
  return { token, tokenHash: await sha256Hex(token) };
}

export async function peek(
  ctx: RunQueryCtx,
  core: Core,
  token: string,
): Promise<Invitation | null> {
  if (typeof token !== "string" || token === "") {
    throw accessError("INVALID", "An invitation token is required");
  }
  return await ctx.runQuery(core.component.invitations.peek, {
    tokenHash: await sha256Hex(token),
  });
}

/** Who is acting, as which actor, with which ceiling. */
type Acting = {
  who: Caller;
  scope: ScopeRef;
  kindDef: ScopeKindDef;
  actor: Actor;
  /** Server-side only: never returned. */
  rank: number;
  /**
   * The grant the caller acts through (`via: "grant"`), sent to the component
   * so the change's entries are stamped with it and the owner view hides
   * them as it hides the grant.
   */
  acting: { actingGrantIds?: string[] };
};

function adminPermission(
  def: ScopeKindDef,
  key: keyof AdminPermissions,
): string {
  return def.adminPermissions?.[key] ?? DEFAULT_ADMIN_PERMISSIONS[key];
}

function actorFor(who: Caller, decision: Decision): Actor {
  if (decision.via === "reach") {
    return {
      type: "reach",
      subject: who.subject,
      issuer: who.issuer,
      platformRole: decision.role ?? "",
    };
  }
  return {
    type: "user",
    subject: who.subject,
    issuer: who.issuer,
    ...(decision.role === null ? {} : { role: decision.role }),
  };
}

const passes = (d: Decision | "reverify"): d is Decision =>
  d !== "reverify" && d.allowed;

/**
 * Checks the caller holds the kind's admin permission `key` in the scope and
 * returns the actor and the ceiling, both from that decision. Reach counts
 * only when no membership, grant or baseline passes, so the actor and the
 * rank always describe the same source.
 *
 * `handOut`: the change hands out access (assign, resume, invite,
 * openGrant), so the caller's grants of `delegate: false` kinds are left out
 * of the decision: they can't pass it, set the ceiling or be stamped.
 */
async function acting(
  ctx: RunQueryCtx,
  core: Core,
  whoOrNull: Caller | null,
  given: ScopeRef,
  key: keyof AdminPermissions,
  { handOut = false }: { handOut?: boolean } = {},
): Promise<Acting> {
  const who = requireCaller(whoOrNull);
  const { scope, kindDef } = resolveScope(core.compiled, given);
  const gathered = await gather(ctx, core.component, core.compiled, scope, who);
  const input = handOut ? delegating(core.compiled, gathered) : gathered;
  const check: Check = { permission: adminPermission(kindDef, key) };
  const opts = { grantIssuers: core.compiled.grantIssuers.get(scope.kind) };
  // `evaluate` reports reach only when no own source passes.
  const decision = evaluate(input, check, opts);
  if (!passes(decision)) throw forbidden();
  return {
    who,
    scope,
    kindDef,
    actor: actorFor(who, decision),
    rank: effectiveRank(decision),
    acting:
      decision.via === "grant" && decision.grantId !== undefined
        ? { actingGrantIds: [decision.grantId] }
        : {},
  };
}

/** The input without the caller's grants of kinds declared `delegate: false`. */
function delegating(compiled: Compiled, input: EvaluateInput): EvaluateInput {
  const kinds = compiled.policy.grants ?? {};
  const lookup = input.lookup;
  if (!lookup) return input;
  const grants = lookup.grants.filter(
    (g) =>
      !(
        Object.hasOwn(kinds, g.grantKind) &&
        kinds[g.grantKind]?.delegate === false
      ),
  );
  return { ...input, lookup: { ...lookup, grants } };
}

function refuseSelf(a: Acting, subject: string) {
  if (subject === a.who.subject) {
    throw forbidden("You can't change your own membership; use leave");
  }
}

/**
 * The acting grants of every decision a change needed (invite and grants):
 * the component stamps the strictest, so a hidden grant behind either one
 * hides the entry.
 */
function actingOf(...decisions: Acting[]): { actingGrantIds?: string[] } {
  const ids = decisions.flatMap((d) => d.acting.actingGrantIds ?? []);
  return ids.length > 0 ? { actingGrantIds: ids } : {};
}

/** The ceiling: `role` for a member currently holding `current` (if any). */
function withinCeiling(
  a: Acting,
  role: string,
  current?: { role: string; isOwner: boolean } | null,
) {
  // Nobody but the owner path touches an owner.
  if (current?.isOwner && a.rank !== Number.POSITIVE_INFINITY) {
    throw forbidden();
  }
  if (!canAssign(a.kindDef, a.rank, role, current?.role)) throw forbidden();
}

async function memberOf(
  ctx: RunQueryCtx,
  core: Core,
  scope: ScopeRef,
  subject: string,
): Promise<Member | null> {
  return await ctx.runQuery(core.component.members.get, {
    kind: scope.kind,
    scopeId: scope.id,
    subject,
  });
}

/** The target member for revoke, suspend and resume, within the ceiling. */
async function existingTarget(
  ctx: RunQueryCtx,
  core: Core,
  a: Acting,
  subject: string,
): Promise<Member> {
  refuseSelf(a, subject);
  const member = await memberOf(ctx, core, a.scope, subject);
  if (!member) {
    throw accessError("NOT_FOUND", `${subject} is not a member of this scope`);
  }
  withinCeiling(a, member.role, member.isOwner ? member : null);
  return member;
}

/**
 * Which side of a scope a passing decision puts the caller on. Staff reach
 * is the platform side (the admin view, everything). A grant is the platform
 * side only when its grant kind declares `issuers` and the scope kind
 * accepts none of them, so no account of the scope's own sign-in can hold
 * it. Every other source (a membership, its owner flag, a baseline, or a
 * grant a scope-side account could hold) is the scope side: the owner view,
 * which hides `hidden` grants and `afterClose` ones still open. The view
 * depends on the side, never on which permission was checked.
 */
function sideOf(
  c: Compiled,
  input: EvaluateInput,
  kindDef: ScopeKindDef,
  d: Decision,
): "owner" | "admin" {
  if (d.via === "reach") return "admin";
  if (d.via !== "grant") return "owner";
  const grantKind = input.lookup?.grants.find(
    (g) => g.grantId === d.grantId,
  )?.grantKind;
  const grants = c.policy.grants ?? {};
  const declared =
    grantKind !== undefined && Object.hasOwn(grants, grantKind)
      ? grants[grantKind]?.issuers
      : undefined;
  if (declared === undefined || declared.length === 0) return "owner";
  const staffOnly = declared.every(
    (issuer) => !acceptsIssuer(kindDef.issuers, issuer),
  );
  return staffOnly ? "admin" : "owner";
}

/**
 * The list view for an admin permission. The permission gates the list; the
 * deciding source (`evaluate`'s reported source: own sources first, reach
 * only when none passes) picks the view by `sideOf`. With `ownerAlways`, the
 * scope's owner gets the owner view even without the permission.
 */
async function viewOf(
  ctx: RunQueryCtx,
  core: Core,
  whoOrNull: Caller | null,
  given: ScopeRef,
  key: keyof AdminPermissions,
  ownerAlways: boolean,
): Promise<{ scope: ScopeRef; view: "owner" | "admin" }> {
  const who = requireCaller(whoOrNull);
  const { scope, kindDef } = resolveScope(core.compiled, given);
  const input = await gather(ctx, core.component, core.compiled, scope, who);
  const opts = { grantIssuers: core.compiled.grantIssuers.get(scope.kind) };
  const check: Check = { permission: adminPermission(kindDef, key) };
  const decision = evaluate(input, check, opts);
  if (passes(decision)) {
    return { scope, view: sideOf(core.compiled, input, kindDef, decision) };
  }
  if (ownerAlways && holdings(input, opts).isOwner) {
    return { scope, view: "owner" };
  }
  throw forbidden();
}

/** The admin methods for callers produced by `whoOf`. */
export function adminMethods<Pol extends Policy, Q extends RunQueryCtx>(
  core: Core,
  whoOf: (ctx: Q) => Promise<Caller | null>,
): AdminMethods<Pol, Q, Q & RunMutationCtx> {
  const { component, compiled } = core;
  type M = Q & RunMutationCtx;
  const ref = (scope: ScopeRef) => ({ kind: scope.kind, scopeId: scope.id });

  const methods: AdminMethods<Pol, Q, M> = {
    async createScope(ctx: M, given: ScopeRef, opts) {
      const who = requireCaller(await whoOf(ctx));
      const { scope, kindDef } = resolveScope(compiled, given);
      if (kindDef.singleton) {
        throw forbidden("A singleton scope is created by the system path");
      }
      if (!acceptsIssuer(kindDef.issuers, who.issuer)) throw forbidden();
      const role: string = opts?.ownerRole;
      assertRole(kindDef, role);
      const actor: Actor = {
        type: "user",
        subject: who.subject,
        issuer: who.issuer,
        role,
      };
      // One mutation, one scope.created entry, the caller as first member.
      const first = { subject: who.subject, role };
      return await ctx.runMutation(component.scopes.create, {
        ...ref(scope),
        ...(kindDef.owner ? { owner: first } : { member: first }),
        actor,
        ...defined({ reason: opts.reason, metadata: opts.metadata }),
      });
    },

    async assign(ctx: M, scope: ScopeRef, subject: string, role: string, opts) {
      const a = await acting(ctx, core, await whoOf(ctx), scope, "manage", {
        handOut: true,
      });
      refuseSelf(a, subject);
      assertRole(a.kindDef, role);
      withinCeiling(a, role, await memberOf(ctx, core, a.scope, subject));
      return await ctx.runMutation(component.members.assign, {
        ...ref(a.scope),
        subject,
        role,
        actor: a.actor,
        ...a.acting,
        ...defined({ reason: opts?.reason, metadata: opts?.metadata }),
      });
    },

    async revoke(ctx: M, scope: ScopeRef, subject: string, opts) {
      const a = await acting(ctx, core, await whoOf(ctx), scope, "manage");
      await existingTarget(ctx, core, a, subject);
      return await ctx.runMutation(component.members.revoke, {
        ...ref(a.scope),
        subject,
        actor: a.actor,
        ...a.acting,
        ...defined({ reason: opts?.reason, metadata: opts?.metadata }),
      });
    },

    async suspend(ctx: M, scope: ScopeRef, subject: string, opts) {
      const a = await acting(ctx, core, await whoOf(ctx), scope, "manage");
      await existingTarget(ctx, core, a, subject);
      return await ctx.runMutation(component.members.suspend, {
        ...ref(a.scope),
        subject,
        actor: a.actor,
        ...a.acting,
        ...defined({ reason: opts?.reason, metadata: opts?.metadata }),
      });
    },

    async resume(ctx: M, scope: ScopeRef, subject: string, opts) {
      const a = await acting(ctx, core, await whoOf(ctx), scope, "manage", {
        handOut: true,
      });
      await existingTarget(ctx, core, a, subject);
      return await ctx.runMutation(component.members.resume, {
        ...ref(a.scope),
        subject,
        actor: a.actor,
        ...a.acting,
        ...defined({ reason: opts?.reason, metadata: opts?.metadata }),
      });
    },

    async leave(ctx: M, given: ScopeRef, opts) {
      const who = requireCaller(await whoOf(ctx));
      const { scope, kindDef } = resolveScope(compiled, given);
      // A sign-in from another issuer that reuses the subject is someone else.
      if (!acceptsIssuer(kindDef.issuers, who.issuer)) throw forbidden();
      const member = await memberOf(ctx, core, scope, who.subject);
      if (!member) {
        throw accessError("NOT_FOUND", "You are not a member of this scope");
      }
      return await ctx.runMutation(component.members.leave, {
        ...ref(scope),
        actor: {
          type: "user",
          subject: who.subject,
          issuer: who.issuer,
          role: member.role,
        },
        ...defined({ reason: opts?.reason, metadata: opts?.metadata }),
      });
    },

    async transferOwnership(ctx: M, given: ScopeRef, to: string, opts) {
      const who = requireCaller(await whoOf(ctx));
      const { scope, kindDef } = resolveScope(compiled, given);
      if (!kindDef.owner) {
        throw accessError("INVALID", `Scope kind "${scope.kind}" has no owner`);
      }
      const input = await gather(ctx, component, compiled, scope, who);
      const held = holdings(input, {
        grantIssuers: compiled.grantIssuers.get(scope.kind),
      });
      const membership = input.lookup?.membership;
      if (!held.isOwner || !membership) throw forbidden();
      const freshWithin = opts?.freshWithin;
      if (
        freshWithin !== undefined &&
        !isFresh(who.verifiedAt, Date.now(), freshWithin)
      ) {
        throw accessError("REVERIFY", "Verify your sign-in again to continue");
      }
      return await ctx.runMutation(component.members.transferOwnership, {
        ...ref(scope),
        to,
        actor: {
          type: "user",
          subject: who.subject,
          issuer: who.issuer,
          role: membership.role,
        },
        ...defined({ reason: opts?.reason, metadata: opts?.metadata }),
      });
    },

    async invite(ctx: M, scope: ScopeRef, opts) {
      const who = await whoOf(ctx);
      const a = await acting(ctx, core, who, scope, "invite", {
        handOut: true,
      });
      const role: string = opts?.role;
      assertRole(a.kindDef, role);
      withinCeiling(a, role);
      const { bind, expiresAt } = invitationTerms(opts);
      let grant: ReturnType<typeof grantSpec> | undefined;
      let g: Acting | undefined;
      if (opts.grant) {
        g = await acting(ctx, core, who, a.scope, "grants", { handOut: true });
        withinCeiling(g, role);
        grant = grantSpec(compiled, opts.grant);
      }
      const { token, tokenHash } = await mintToken();
      const invitationId = await ctx.runMutation(component.invitations.create, {
        ...ref(a.scope),
        role,
        target: opts.target,
        bind,
        tokenHash,
        expiresAt,
        actor: a.actor,
        ...actingOf(a, ...(g ? [g] : [])),
        ...defined({
          grant,
          reason: opts.reason,
          metadata: opts.metadata,
        }),
      });
      return { token, invitationId };
    },

    async peekInvitation(ctx: Q, token: string) {
      return await peek(ctx, core, token);
    },

    async acceptInvitation(ctx: M, token: string, opts) {
      const who = requireCaller(await whoOf(ctx));
      const inv = await peek(ctx, core, token);
      if (!inv) throw accessError("NOT_FOUND", "Invitation not found");
      if (!Object.hasOwn(compiled.policy.scopes, inv.kind)) throw forbidden();
      const kindDef = compiled.policy.scopes[inv.kind];
      // [D1] A grant is issuer-locked by its grant kind, a membership by the scope kind.
      let issuers: readonly string[] | undefined = kindDef.issuers;
      if (inv.grantKind !== undefined) {
        const byGrant = compiled.grantIssuers.get(inv.kind) ?? {};
        issuers = Object.hasOwn(byGrant, inv.grantKind)
          ? byGrant[inv.grantKind]
          : undefined;
      }
      if (!acceptsIssuer(issuers, who.issuer)) throw forbidden();
      if (inv.bind === "hook") {
        const check = opts?.acceptCheck;
        if (!check || (await check({ ...who }, inv)) !== true) {
          throw forbidden();
        }
      }
      return await ctx.runMutation(component.invitations.accept, {
        tokenHash: await sha256Hex(token),
        subject: who.subject,
        replaceIfBelow: rolesBelow(kindDef, inv.role),
        actor: {
          type: "user",
          subject: who.subject,
          issuer: who.issuer,
          role: inv.role,
        },
        ...defined({
          email: who.email,
          emailVerified: who.emailVerified,
          reason: opts?.reason,
          metadata: opts?.metadata,
        }),
      });
    },

    async revokeInvitation(
      ctx: M,
      scope: ScopeRef,
      invitationId: string,
      opts,
    ) {
      const who = await whoOf(ctx);
      const a = await acting(ctx, core, who, scope, "invite");
      const inv = await ctx.runQuery(component.invitations.get, {
        invitationId,
      });
      if (!inv || inv.kind !== a.scope.kind || inv.scopeId !== a.scope.id) {
        throw accessError("NOT_FOUND", "Invitation not found");
      }
      // The same bar as creating it: the role within the ceiling, and a grant
      // invitation also needs the grants permission and its ceiling.
      withinCeiling(a, inv.role);
      let g: Acting | undefined;
      if (inv.grantKind !== undefined) {
        g = await acting(ctx, core, who, a.scope, "grants");
        withinCeiling(g, inv.role);
      }
      return await ctx.runMutation(component.invitations.revoke, {
        invitationId,
        scope: ref(a.scope),
        actor: a.actor,
        ...actingOf(a, ...(g ? [g] : [])),
        ...defined({ reason: opts?.reason, metadata: opts?.metadata }),
      });
    },

    async openGrant(ctx: M, scope: ScopeRef, opts) {
      const a = await acting(ctx, core, await whoOf(ctx), scope, "grants", {
        handOut: true,
      });
      refuseSelf(a, opts?.subject);
      const role: string = opts.role;
      assertRole(a.kindDef, role);
      withinCeiling(a, role);
      const spec = grantSpec(compiled, opts);
      return await ctx.runMutation(component.grants.open, {
        ...ref(a.scope),
        subject: opts.subject,
        role,
        grantKind: spec.grantKind,
        reason: spec.reason,
        visibility: spec.visibility,
        expiresAt: Date.now() + spec.durationMs,
        actor: a.actor,
        ...a.acting,
        ...defined({ metadata: opts.metadata }),
      });
    },

    async closeGrant(ctx: M, given: ScopeRef, grantId: string, opts) {
      const who = requireCaller(await whoOf(ctx));
      const { scope } = resolveScope(compiled, given);
      const grant = await ctx.runQuery(component.grants.get, { grantId });
      if (!grant || grant.kind !== scope.kind || grant.scopeId !== scope.id) {
        throw accessError("NOT_FOUND", "Grant not found");
      }
      const extra = defined({ reason: opts?.reason, metadata: opts?.metadata });
      const byGrant = compiled.grantIssuers.get(scope.kind) ?? {};
      const own =
        grant.subject === who.subject &&
        Object.hasOwn(byGrant, grant.grantKind) &&
        acceptsIssuer(byGrant[grant.grantKind], who.issuer);
      if (own) {
        return await ctx.runMutation(component.grants.close, {
          grantId,
          actor: {
            type: "user",
            subject: who.subject,
            issuer: who.issuer,
            role: grant.role,
          },
          ...extra,
        });
      }
      const a = await acting(ctx, core, who, scope, "grants");
      if (!canAssign(a.kindDef, a.rank, grant.role)) throw forbidden();
      return await ctx.runMutation(component.grants.close, {
        grantId,
        actor: a.actor,
        ...a.acting,
        ...extra,
      });
    },

    async noteGrantSession(ctx: RunMutationCtx, result: CheckResult) {
      if (result?.via !== "grant" || !result.grantId) return false;
      return await ctx.runMutation(component.grants.markSession, {
        grantId: result.grantId,
        sessionKey: result.caller?.sessionId ?? "no-session",
      });
    },

    async listMembers(
      ctx: Q,
      scope: ScopeRef,
      paginationOpts: PaginationOptions,
    ) {
      const a = await acting(ctx, core, await whoOf(ctx), scope, "read");
      return await ctx.runQuery(component.members.list, {
        ...ref(a.scope),
        paginationOpts,
      });
    },

    async listInvitations(ctx: Q, given: ScopeRef, opts) {
      const { scope, view } = await viewOf(
        ctx,
        core,
        await whoOf(ctx),
        given,
        "invite",
        false,
      );
      return await ctx.runQuery(component.invitations.list, {
        ...ref(scope),
        view,
        ...defined({ state: opts?.state }),
      });
    },

    async listGrants(ctx: Q, given: ScopeRef, opts) {
      const { scope, view } = await viewOf(
        ctx,
        core,
        await whoOf(ctx),
        given,
        "grants",
        true,
      );
      return await ctx.runQuery(component.grants.list, {
        ...ref(scope),
        view,
        includeClosed: opts?.includeClosed ?? false,
      });
    },

    async listAudit(
      ctx: Q,
      given: ScopeRef,
      paginationOpts: PaginationOptions,
    ) {
      const { scope, view } = await viewOf(
        ctx,
        core,
        await whoOf(ctx),
        given,
        "audit",
        true,
      );
      return (await ctx.runQuery(component.audit.list, {
        ...ref(scope),
        view,
        paginationOpts,
      })) as PaginationResult<AuditEntry>;
    },

    async myScopes(ctx: Q, kind?: string) {
      const who = requireCaller(await whoOf(ctx));
      if (kind !== undefined) kindDefOf(compiled, kind);
      const rows = await ctx.runQuery(
        component.members.ofSubject,
        defined({ subject: who.subject, kind }),
      );
      const scopes = compiled.policy.scopes;
      return rows.filter(
        (r) =>
          Object.hasOwn(scopes, r.kind) &&
          acceptsIssuer(scopes[r.kind].issuers, who.issuer),
      );
    },

    async myGrants(ctx: Q, kind?: string) {
      const who = requireCaller(await whoOf(ctx));
      if (kind !== undefined) kindDefOf(compiled, kind);
      const rows = await ctx.runQuery(
        component.grants.ofSubject,
        defined({ subject: who.subject, kind }),
      );
      const scopes = compiled.policy.scopes;
      const now = Date.now();
      return rows.filter((r) => {
        if (!Object.hasOwn(scopes, r.kind)) return false;
        // The issuers each declared grant kind accepts, as `evaluate` uses them.
        const byGrant = compiled.grantIssuers.get(r.kind) ?? {};
        return (
          Object.hasOwn(byGrant, r.grantKind) &&
          acceptsIssuer(byGrant[r.grantKind], who.issuer) &&
          roleOf(scopes[r.kind], r.role) !== undefined &&
          r.expiresAt > now
        );
      });
    },
  };
  return methods;
}
