import type { ComponentApi } from "../component/_generated/component.js";
import {
  type Check,
  type Decision,
  type EvaluateInput,
  evaluate,
  holdings,
} from "../policy/evaluate.js";
import type { Policy, ScopeKindDef } from "../policy/types.js";
import { accessError } from "../shared/errors.js";
import type { Caller, Lookup, ScopeRef } from "../shared/types.js";
import type { RunQueryCtx } from "./caller.js";

/** The scope id of a singleton kind, and of the `reachFrom` scope. */
export const SINGLETON_ID = "default";

/** How access was given. */
export type Via = NonNullable<Decision["via"]>;

/** What a passing check returns. Never carries a rank. */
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

/** The caller's standing in a scope, for UI gating. */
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

/** The policy with everything a check needs precomputed. */
export type Compiled = {
  policy: Policy;
  reachFrom: string;
  /** Per scope kind, per declared grant kind, the issuers a grant accepts. */
  grantIssuers: Map<string, Record<string, readonly string[]>>;
  /** Kinds some `reachFrom` role declares reach into. */
  reachTargets: Set<string>;
};

export function compile(policy: Policy): Compiled {
  const reachFrom = policy.reachFrom ?? "platform";
  const grants = policy.grants ?? {};
  const grantIssuers = new Map<string, Record<string, readonly string[]>>();
  for (const [name, kind] of Object.entries(policy.scopes)) {
    grantIssuers.set(
      name,
      Object.fromEntries(
        Object.entries(grants).map(([grantKind, def]) => [
          grantKind,
          def.issuers ?? kind.issuers,
        ]),
      ),
    );
  }
  const reachTargets = new Set<string>();
  if (Object.hasOwn(policy.scopes, reachFrom)) {
    for (const role of Object.values(policy.scopes[reachFrom].roles)) {
      for (const target of Object.keys(role.reach ?? {})) {
        if (target !== reachFrom) reachTargets.add(target);
      }
    }
  }
  return { policy, reachFrom, grantIssuers, reachTargets };
}

/** The kind's definition; an unknown kind is a programming error. */
export function kindDefOf(c: Compiled, kind: string): ScopeKindDef {
  if (typeof kind !== "string" || !Object.hasOwn(c.policy.scopes, kind)) {
    throw accessError("INVALID", `Unknown scope kind "${String(kind)}"`);
  }
  return c.policy.scopes[kind];
}

/** Builds a scope reference: a singleton kind's id defaults to `"default"`. */
export function scopeRef(c: Compiled, kind: string, id?: string): ScopeRef {
  const def = kindDefOf(c, kind);
  if (def.singleton) {
    if (id !== undefined && id !== SINGLETON_ID) {
      throw accessError(
        "INVALID",
        `Scope kind "${kind}" is a singleton; its id is "${SINGLETON_ID}"`,
      );
    }
    return { kind, id: SINGLETON_ID };
  }
  if (typeof id !== "string" || id === "") {
    throw accessError("INVALID", `Scope kind "${kind}" needs a scope id`);
  }
  return { kind, id };
}

/** A permission name, or `{ atLeast: role }`. */
export function toCheck(check: unknown): Check {
  if (typeof check === "string") return { permission: check };
  if (
    typeof check === "object" &&
    check !== null &&
    typeof (check as { atLeast?: unknown }).atLeast === "string"
  ) {
    return { atLeast: (check as { atLeast: string }).atLeast };
  }
  throw accessError("INVALID", "A check is a permission name or { atLeast }");
}

/** Keeps only grants of kinds the policy declares: an undeclared kind grants nothing. */
function declaredGrants(c: Compiled, lookup: Lookup): Lookup {
  const grants = c.policy.grants ?? {};
  return {
    membership: lookup.membership,
    grants: lookup.grants.filter((g) => Object.hasOwn(grants, g.grantKind)),
  };
}

/**
 * Everything `evaluate` needs: the caller's lookup in the scope, and their
 * membership in the `reachFrom` scope when some role reaches into this kind.
 */
export async function gather(
  ctx: RunQueryCtx,
  component: ComponentApi,
  c: Compiled,
  given: ScopeRef,
  who: Caller | null,
): Promise<EvaluateInput> {
  // A reference built by hand gets the same checks as `scope()`.
  const scope = scopeRef(c, given?.kind, given?.id);
  const kind = kindDefOf(c, scope.kind);
  const input: EvaluateInput = {
    kind,
    caller: who,
    lookup: null,
    now: Date.now(),
  };
  if (!who) return input;

  const reach = c.reachTargets.has(scope.kind);
  const [lookup, platform] = await Promise.all([
    ctx.runQuery(component.lookup.get, {
      kind: scope.kind,
      scopeId: scope.id,
      subject: who.subject,
    }),
    reach
      ? ctx.runQuery(component.lookup.get, {
          kind: c.reachFrom,
          scopeId: SINGLETON_ID,
          subject: who.subject,
        })
      : null,
  ]);
  input.lookup = declaredGrants(c, lookup);
  if (reach) {
    input.platform = {
      kindDef: c.policy.scopes[c.reachFrom],
      lookup: platform,
      targetKind: scope.kind,
    };
  }
  return input;
}

/** Evaluates one check for `who` (or no caller) in `scope`. */
export async function decide(
  ctx: RunQueryCtx,
  component: ComponentApi,
  c: Compiled,
  who: Caller | null,
  scope: ScopeRef,
  check: unknown,
  opts?: { freshWithin?: number },
): Promise<Decision | "reverify"> {
  const parsed = toCheck(check);
  const input = await gather(ctx, component, c, scope, who);
  return evaluate(input, parsed, {
    freshWithin: opts?.freshWithin,
    grantIssuers: c.grantIssuers.get(scope.kind),
  });
}

/** `decide`, throwing on a denial and returning a `CheckResult` on a pass. */
export async function requireCheck(
  ctx: RunQueryCtx,
  component: ComponentApi,
  c: Compiled,
  who: Caller | null,
  scope: ScopeRef,
  check: unknown,
  opts?: { freshWithin?: number },
): Promise<CheckResult> {
  const decision = await decide(ctx, component, c, who, scope, check, opts);
  // No caller: sign in first, whatever an anonymous baseline lacked.
  if (!who && (decision === "reverify" || !decision.allowed)) {
    throw accessError("UNAUTHENTICATED", "Sign in to continue");
  }
  if (decision === "reverify") {
    throw accessError("REVERIFY", "Verify your sign-in again to continue");
  }
  // Generic on purpose: never says whether the issuer, role or scope was wrong.
  if (!decision.allowed) throw accessError("FORBIDDEN", "Not allowed");
  return {
    caller: who,
    subject: who?.subject ?? null,
    role: decision.role,
    isOwner: decision.isOwner,
    via: decision.via,
    ...(decision.grantId === undefined ? {} : { grantId: decision.grantId }),
  };
}

/** The caller's standing in `scope`, or `null` when they hold nothing there. */
export async function standing(
  ctx: RunQueryCtx,
  component: ComponentApi,
  c: Compiled,
  who: Caller | null,
  scope: ScopeRef,
): Promise<Permissions | null> {
  const input = await gather(ctx, component, c, scope, who);
  const held = holdings(input, {
    grantIssuers: c.grantIssuers.get(scope.kind),
  });
  if (!held.allowed || held.via === null || held.role === null) return null;
  return {
    role: held.role,
    isOwner: held.isOwner,
    via: held.via,
    ...(held.grantId === undefined ? {} : { grantId: held.grantId }),
    ...(held.expiresAt === undefined ? {} : { expiresAt: held.expiresAt }),
    patterns: held.patterns,
  };
}
