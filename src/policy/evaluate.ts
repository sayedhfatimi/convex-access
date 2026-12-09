import { allows } from "../shared/match";
import type { Caller, Lookup } from "../shared/types";
import type { RoleDef, ScopeKindDef } from "./types";
import { normalizeIssuer } from "./validate";

/** The outcome of a check. A denial carries nothing else. */
export type Decision = {
  allowed: boolean;
  /** The role behind the access; for reach, the caller's platform role. */
  role: string | null;
  isOwner: boolean;
  via: "membership" | "grant" | "baseline" | "reach" | null;
  /** Set when `via` is `"grant"`. */
  grantId?: string;
  /** Every pattern the caller holds in this scope, across all sources. */
  patterns: string[];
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
  patterns: readonly string[];
  grantId?: string;
};

const DENIED: Decision = {
  allowed: false,
  role: null,
  isOwner: false,
  via: null,
  patterns: [],
};
const denied = (): Decision => ({ ...DENIED, patterns: [] });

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
        patterns: [
          ...(role?.can ?? []),
          ...(isOwner ? (kind.owner?.ownerCan ?? []) : []),
        ],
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
        patterns: role.can,
        grantId: grant.grantId,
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
      patterns: baselineRole.can,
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
    // Exact names only, and only names the target kind declares.
    const patterns = (list ?? []).filter(
      (p) => p !== "*" && !p.endsWith(".*") && kind.permissions.includes(p),
    );
    if (patterns.length > 0 && accepts(platform.kindDef.issuers)) {
      out.push({
        via: "reach",
        role: staff.role,
        rank: topRank(kind) + REACH_OFFSET,
        isOwner: false,
        patterns,
      });
    }
  }

  return out;
}

function decide(winner: Source, held: Source[]): Decision {
  const patterns = [...new Set(held.flatMap((s) => s.patterns))];
  return {
    allowed: true,
    role: winner.role,
    isOwner: held.some((s) => s.isOwner),
    via: winner.via,
    ...(winner.via === "grant" ? { grantId: winner.grantId } : {}),
    patterns,
  };
}

/**
 * Decides one check in memory. Pure: everything it needs is passed in.
 *
 * A permission check passes if the permission is in the kind's vocabulary and
 * some source's patterns grant it (reach: exact names only). An `atLeast`
 * check passes if the role exists and some membership, grant or baseline
 * source ranks at or above it; the owner passes every one, reach never does.
 * The reported role and `via` come from the first
 * passing source in the order membership, grant, baseline, reach.
 *
 * `"reverify"` is returned only for a check that would otherwise pass, when
 * `freshWithin` is set and `caller.verifiedAt` is missing or too old.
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
    passes = (s) =>
      s.via === "reach"
        ? s.patterns.includes(permission)
        : allows(s.patterns, permission);
  } else {
    const target = roleOf(kind, check.atLeast);
    if (!target) return denied();
    // Reach holds only its listed permissions; a rank check would be implicit access.
    passes = (s) => s.via !== "reach" && (s.isOwner || s.rank >= target.rank);
  }

  const held = sources(input, opts);
  const winner = held.find(passes);
  if (!winner) return denied();

  if (opts?.freshWithin !== undefined) {
    const verifiedAt = input.caller?.verifiedAt;
    if (
      verifiedAt === undefined ||
      !(input.now - verifiedAt <= opts.freshWithin)
    ) {
      return "reverify";
    }
  }
  return decide(winner, held);
}

/**
 * The caller's standing in the scope with no particular check: the first
 * source in report order and every pattern held. For `permissions()`.
 */
export function holdings(
  input: EvaluateInput,
  opts?: Pick<EvaluateOptions, "grantIssuers">,
): Decision {
  const held = sources(input, opts);
  const first = held[0];
  return first ? decide(first, held) : denied();
}

/**
 * The actor's rank for the assignment ceiling: the owner outranks every role
 * (`Infinity`); reach ranks just below the owner, half a rank above the
 * kind's top role, so it can assign any role but never touch an owner;
 * otherwise the rank of the decision's role. A denial ranks `-Infinity`.
 */
export function effectiveRank(
  kindDef: ScopeKindDef,
  decision: Decision,
): number {
  if (!decision.allowed) return Number.NEGATIVE_INFINITY;
  if (decision.isOwner) return Number.POSITIVE_INFINITY;
  if (decision.via === "reach") return topRank(kindDef) + REACH_OFFSET;
  const role =
    decision.role === null ? undefined : roleOf(kindDef, decision.role);
  return role ? role.rank : Number.NEGATIVE_INFINITY;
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
