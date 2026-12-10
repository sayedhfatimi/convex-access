import { allows } from "../shared/match.js";
import type { Caller, Lookup } from "../shared/types.js";
import type { RoleDef, ScopeKindDef } from "./types.js";
import { normalizeIssuer } from "./validate.js";

/** The outcome of a check. A denial carries nothing else. */
export type Decision = {
  allowed: boolean;
  /**
   * The role of the source behind the access (from `evaluate`: the passing
   * source that sets `rank`); for reach, the caller's platform role.
   */
  role: string | null;
  isOwner: boolean;
  via: "membership" | "grant" | "baseline" | "reach" | null;
  /** Set when `via` is `"grant"`. */
  grantId?: string;
  /**
   * Every permission the caller holds in this scope, across all sources, as
   * concrete names from the kind's vocabulary (wildcards expanded, owner-only
   * names withheld from non-owners). Empty on a denial.
   */
  patterns: string[];
  /**
   * From `evaluate`: the best rank among the own sources that pass this
   * check, or reach's when only reach passes (the owner `Infinity` only when
   * the owner's source passes, reach just above the top role, otherwise the
   * role's rank); the assignment ceiling
   * for the checked admin permission. From `holdings`: the best rank held,
   * for display only. `-Infinity` on a denial.
   */
  rank: number;
};

export type EvaluateInput = {
  kind: ScopeKindDef;
  caller: Caller | null;
  lookup: Lookup | null;
  /** The caller's membership in the `reachFrom` kind, when reach applies. */
  platform?: {
    kindDef: ScopeKindDef;
    lookup: Lookup | null;
    /** The name of `kind`, the kind being checked. */
    targetKind: string;
  };
  now: number;
};

export type Check = { permission: string } | { atLeast: string };

export type EvaluateOptions = {
  /** Require `caller.verifiedAt` within this many ms of `now`. */
  freshWithin?: number;
  /** Per grant kind, the issuers a grant row accepts; default the kind's. */
  grantIssuers?: Record<string, readonly string[]>;
};

/**
 * How far above the kind's top role a reaching staff member ranks for the
 * assignment ceiling: above every role, below the owner's `Infinity`.
 */
const REACH_OFFSET = 0.5;

type Source = {
  via: NonNullable<Decision["via"]>;
  role: string;
  rank: number;
  isOwner: boolean;
  /** Concrete permission names this source grants. */
  permissions: readonly string[];
  grantId?: string;
  /** The grant's expiry, when `via` is `"grant"`. */
  expiresAt?: number;
};

/**
 * What `holdings` returns: a `Decision`, plus the expiry of the reported
 * grant when `via` is `"grant"`. `evaluate` never sets `expiresAt`.
 */
export type Holding = Decision & { expiresAt?: number };

const DENIED: Decision = {
  allowed: false,
  role: null,
  isOwner: false,
  via: null,
  patterns: [],
  rank: Number.NEGATIVE_INFINITY,
};
const denied = (): Decision => ({ ...DENIED, patterns: [] });

/**
 * The kind's permissions a source holds. Names in `ownerCan` are owner-only:
 * the owner flag grants them, and no pattern (not even `"*"`) of a
 * non-owner source does.
 */
function granted(
  kind: ScopeKindDef,
  patterns: readonly string[],
  isOwner: boolean,
): string[] {
  const ownerOnly = kind.owner?.ownerCan ?? [];
  return kind.permissions.filter((p) =>
    ownerOnly.includes(p) ? isOwner : allows(patterns, p),
  );
}

/** An own-property role lookup, so `"toString"` is never a role. */
function roleOf(kind: ScopeKindDef, name: string): RoleDef | undefined {
  return Object.hasOwn(kind.roles, name) ? kind.roles[name] : undefined;
}

function topRank(kind: ScopeKindDef): number {
  let top = Number.NEGATIVE_INFINITY;
  for (const role of Object.values(kind.roles)) {
    if (role.rank > top) top = role.rank;
  }
  return top;
}

/**
 * Every source of access the caller holds in the scope, in report order:
 * membership (with the owner flag), grants, baseline, reach. A source whose
 * issuer check fails, a grant at or past its expiry, and a row naming a role
 * the kind doesn't declare all contribute nothing. A suspended membership
 * empties the list: the member fails every check in the scope.
 */
function sources(input: EvaluateInput, opts?: EvaluateOptions): Source[] {
  const { kind, caller, lookup, now, platform } = input;
  if (lookup?.membership?.suspended) return [];

  // An empty issuer never matches, even against an unvalidated policy.
  const issuer = caller ? normalizeIssuer(caller.issuer) : "";
  const accepts = (issuers: readonly string[]) =>
    issuer !== "" && issuers.some((i) => normalizeIssuer(i) === issuer);
  const out: Source[] = [];

  const membership = lookup?.membership;
  if (caller && membership && accepts(kind.issuers)) {
    const role = roleOf(kind, membership.role);
    const isOwner = membership.isOwner && kind.owner !== undefined;
    if (role || isOwner) {
      out.push({
        via: "membership",
        role: membership.role,
        rank: isOwner
          ? Number.POSITIVE_INFINITY
          : (role?.rank ?? Number.NEGATIVE_INFINITY),
        isOwner,
        permissions: granted(kind, role?.can ?? [], isOwner),
      });
    }
  }

  if (caller && lookup) {
    for (const grant of lookup.grants) {
      if (!(grant.expiresAt > now)) continue;
      const issuers =
        opts?.grantIssuers && Object.hasOwn(opts.grantIssuers, grant.grantKind)
          ? (opts.grantIssuers[grant.grantKind] ?? [])
          : kind.issuers;
      if (!accepts(issuers)) continue;
      const role = roleOf(kind, grant.role);
      if (!role) continue;
      out.push({
        via: "grant",
        role: grant.role,
        rank: role.rank,
        isOwner: false,
        permissions: granted(kind, role.can, false),
        grantId: grant.grantId,
        expiresAt: grant.expiresAt,
      });
    }
  }

  const baseline = caller
    ? accepts(kind.issuers)
      ? kind.signedIn
      : undefined
    : kind.anonymous;
  const baselineRole =
    baseline === undefined ? undefined : roleOf(kind, baseline);
  if (baseline !== undefined && baselineRole) {
    out.push({
      via: "baseline",
      role: baseline,
      rank: baselineRole.rank,
      isOwner: false,
      permissions: granted(kind, baselineRole.can, false),
    });
  }

  const staff = platform?.lookup?.membership;
  if (caller && platform && staff && !staff.suspended) {
    const role = roleOf(platform.kindDef, staff.role);
    const reach = role?.reach;
    const list =
      reach && Object.hasOwn(reach, platform.targetKind)
        ? reach[platform.targetKind]
        : undefined;
    // Exact names only, never owner-only, and only names the kind declares.
    const exact = (list ?? []).filter((p) => p !== "*" && !p.endsWith(".*"));
    const permissions = granted(kind, exact, false).filter((p) =>
      exact.includes(p),
    );
    if (permissions.length > 0 && accepts(platform.kindDef.issuers)) {
      out.push({
        via: "reach",
        role: staff.role,
        rank: topRank(kind) + REACH_OFFSET,
        isOwner: false,
        permissions,
      });
    }
  }

  return out;
}

/** How far ahead of `now` a `verifiedAt` may be (clock skew) and still count. */
export const MAX_CLOCK_SKEW_MS = 60_000;

/**
 * The one freshness rule, for `evaluate` and `transferOwnership`: a
 * `verifiedAt` that is missing, not finite, or more than a minute ahead of
 * `now` is stale; otherwise it is fresh when `now - verifiedAt <= freshWithin`.
 */
export function isFresh(
  verifiedAt: number | undefined,
  now: number,
  freshWithin: number,
): boolean {
  if (verifiedAt === undefined || !Number.isFinite(verifiedAt)) return false;
  if (verifiedAt > now + MAX_CLOCK_SKEW_MS) return false;
  return now - verifiedAt <= freshWithin;
}

/**
 * Among the caller's own sources (membership, grant, baseline) the highest
 * rank, ties broken in report order (then lookup order among grants); reach
 * only when there is no own source.
 */
function best(candidates: Source[]): Source | undefined {
  const own = candidates.filter((s) => s.via !== "reach");
  let winner: Source | undefined;
  for (const s of own.length > 0 ? own : candidates) {
    if (!winner || s.rank > winner.rank) winner = s;
  }
  return winner;
}

function decide(winner: Source, held: Source[], rank: number): Decision {
  const patterns = [...new Set(held.flatMap((s) => s.permissions))];
  return {
    allowed: true,
    role: winner.role,
    isOwner: held.some((s) => s.isOwner),
    via: winner.via,
    ...(winner.via === "grant" ? { grantId: winner.grantId } : {}),
    patterns,
    rank,
  };
}

/**
 * Decides one check in memory. Pure: everything it needs is passed in.
 *
 * A permission check passes if the permission is in the kind's vocabulary and
 * some source grants it (reach: exact names only; `ownerCan` names only
 * through the owner flag). An `atLeast`
 * check passes if the role exists and some membership, grant or baseline
 * source ranks at or above it; the owner passes every one, reach never does.
 * The reported role, `via`, `grantId` and `rank` come from the passing own
 * source (membership, grant, baseline) with the highest rank, ties broken in
 * that order; reach is reported only when no own source passes. So the
 * ceiling is never lent by reach to a caller who passes on their own.
 *
 * `"reverify"` is returned only for a check that would otherwise pass, when
 * `freshWithin` is set and `caller.verifiedAt` is not fresh (`isFresh`).
 */
export function evaluate(
  input: EvaluateInput,
  check: Check,
  opts?: EvaluateOptions,
): Decision | "reverify" {
  const { kind } = input;
  let passes: (s: Source) => boolean;
  if ("permission" in check) {
    const { permission } = check;
    if (!kind.permissions.includes(permission)) return denied();
    passes = (s) => s.permissions.includes(permission);
  } else {
    const target = roleOf(kind, check.atLeast);
    if (!target) return denied();
    // Reach holds only its listed permissions; a rank check would be implicit access.
    passes = (s) => s.via !== "reach" && (s.isOwner || s.rank >= target.rank);
  }

  const held = sources(input, opts);
  // The reported source is the one that sets the ceiling.
  const winner = best(held.filter(passes));
  if (!winner) return denied();

  if (
    opts?.freshWithin !== undefined &&
    !isFresh(input.caller?.verifiedAt, input.now, opts.freshWithin)
  ) {
    return "reverify";
  }
  // Only sources that pass this check lend their rank: a source that doesn't
  // hold the permission (reach included) must not raise the ceiling.
  return decide(winner, held, winner.rank);
}

/**
 * The caller's standing in the scope with no particular check, for
 * `permissions()`: every permission held, and the source `evaluate` would
 * report if every source passed (the highest-ranked own source, ties broken
 * in report order; reach only when there is no own source), with the grant's
 * `expiresAt` when that source is a grant.
 *
 * Its `rank` is the best rank over every held source and is informational,
 * for display only: never use it for the assignment ceiling. Ceilings use the
 * `rank` of the `evaluate` decision for the specific admin permission.
 */
export function holdings(
  input: EvaluateInput,
  opts?: Pick<EvaluateOptions, "grantIssuers">,
): Holding {
  const held = sources(input, opts);
  const winner = best(held);
  if (!winner) return denied();
  const decision = decide(winner, held, Math.max(...held.map((s) => s.rank)));
  return winner.expiresAt === undefined
    ? decision
    : { ...decision, expiresAt: winner.expiresAt };
}

/**
 * The actor's rank for the assignment ceiling: `decision.rank` of the
 * `evaluate` decision for the admin permission, the best rank among the own
 * sources that pass it, or reach's when only reach does (the owner
 * `Infinity`; reach half a rank above the
 * kind's top role, so it can assign any role but never touch an owner;
 * otherwise the role's rank). A denial ranks `-Infinity`. Never pass a
 * `holdings()` result: its rank is for display.
 */
export function effectiveRank(decision: Decision): number {
  return decision.allowed ? decision.rank : Number.NEGATIVE_INFINITY;
}

/**
 * Whether an actor of `actorRank` may give `targetRole` to a member whose
 * current role is `currentRole` (omit for a new member). `"inclusive"`
 * (default) allows ranks up to the actor's own, `"strict"` only below it; both
 * bounds apply to the target and the current role. The owner (`Infinity`) may
 * assign any declared role. Unknown roles are refused.
 */
export function canAssign(
  kindDef: ScopeKindDef,
  actorRank: number,
  targetRole: string,
  currentRole?: string,
): boolean {
  const target = roleOf(kindDef, targetRole);
  if (!target) return false;
  if (actorRank === Number.POSITIVE_INFINITY) return true;
  const within = (rank: number) =>
    kindDef.ceiling === "strict" ? rank < actorRank : rank <= actorRank;
  if (!within(target.rank)) return false;
  if (currentRole !== undefined) {
    const current = roleOf(kindDef, currentRole);
    if (!current || !within(current.rank)) return false;
  }
  return true;
}
