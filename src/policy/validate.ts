import { issuerProblem, normalizeIssuer } from "../shared/issuer.js";
import { allows } from "../shared/match.js";
import type { GrantKindDef, Policy, ScopeKindDef } from "./types.js";

export { normalizeIssuer };

const has = (record: object | undefined, key: string): boolean =>
  record !== undefined && Object.hasOwn(record, key);

const isPattern = (name: string): boolean =>
  name === "*" || name.endsWith(".*");

function fail(message: string): never {
  throw new Error(`convex-access policy: ${message}`);
}

function normalizeIssuers(where: string, issuers: readonly string[]): string[] {
  for (const issuer of issuers) {
    const problem = issuerProblem(issuer);
    if (problem !== null) fail(`${where} ${problem}`);
  }
  return issuers.map(normalizeIssuer);
}

/**
 * Checks the rules the type system can't, and returns a copy of the policy
 * with every issuer normalised (trailing slashes stripped). Throws an `Error`
 * naming the first problem found.
 */
export function validatePolicy<P extends Policy>(policy: P): P {
  const kinds = Object.keys(policy.scopes);
  const reachFrom = policy.reachFrom ?? "platform";
  const scopes: Record<string, ScopeKindDef> = {};

  const usesReach = kinds.some((name) =>
    Object.values((policy.scopes[name] as ScopeKindDef).roles).some(
      (role) => role.reach !== undefined,
    ),
  );
  if (usesReach) {
    if (!has(policy.scopes, reachFrom)) {
      fail(
        `a role declares reach, but the reachFrom kind "${reachFrom}" is missing`,
      );
    }
    if ((policy.scopes[reachFrom] as ScopeKindDef).singleton !== true) {
      fail(
        `a role declares reach, but the reachFrom kind "${reachFrom}" is not singleton`,
      );
    }
  }

  for (const name of kinds) {
    const kind = policy.scopes[name] as ScopeKindDef;
    const where = `scope kind "${name}"`;

    if (kind.issuers.length === 0) fail(`${where} has no issuers`);
    const issuers = normalizeIssuers(where, kind.issuers);

    for (const permission of kind.permissions) {
      if (permission === "" || permission.includes("*")) {
        fail(`${where} declares the invalid permission "${permission}"`);
      }
    }
    const declared = (pattern: string) =>
      kind.permissions.some((permission) => allows([pattern], permission));

    for (const [roleName, role] of Object.entries(kind.roles)) {
      const at = `${where}, role "${roleName}"`;
      if (!Number.isInteger(role.rank) || role.rank <= 0) {
        fail(`${at}: rank must be a positive integer, got ${role.rank}`);
      }
      for (const pattern of role.can) {
        if (!declared(pattern)) {
          fail(
            `${at}: can names "${pattern}", which matches none of the kind's permissions`,
          );
        }
        if (kind.owner?.ownerCan.includes(pattern)) {
          fail(
            `${at}: can names "${pattern}", which is owner-only (in ownerCan); only the owner flag grants it`,
          );
        }
      }
      if (role.reach !== undefined) {
        if (name !== reachFrom) {
          fail(
            `${at} declares reach, but only roles of the reachFrom kind "${reachFrom}" may`,
          );
        }
        for (const [target, list] of Object.entries(role.reach)) {
          if (target === reachFrom) {
            fail(
              `${at}: reach cannot target the reachFrom kind "${target}" itself`,
            );
          }
          if (!has(policy.scopes, target)) {
            fail(`${at}: reach names the unknown kind "${target}"`);
          }
          const targetKind = policy.scopes[target] as ScopeKindDef;
          for (const permission of list ?? []) {
            if (isPattern(permission)) {
              fail(
                `${at}: reach into "${target}" lists "${permission}"; reach lists exact permissions only`,
              );
            }
            if (!targetKind.permissions.includes(permission)) {
              fail(
                `${at}: reach into "${target}" lists "${permission}", which "${target}" does not declare`,
              );
            }
            if (targetKind.owner?.ownerCan.includes(permission)) {
              fail(
                `${at}: reach into "${target}" lists "${permission}", which is owner-only (in "${target}" ownerCan)`,
              );
            }
          }
        }
      }
    }

    for (const permission of kind.owner?.ownerCan ?? []) {
      if (!kind.permissions.includes(permission)) {
        fail(
          `${where}: ownerCan names "${permission}", which the kind does not declare`,
        );
      }
    }
    for (const field of ["signedIn", "anonymous"] as const) {
      const role = kind[field];
      if (role !== undefined && !has(kind.roles, role)) {
        fail(`${where}: ${field} names the unknown role "${role}"`);
      }
    }

    scopes[name] = { ...kind, issuers };
  }

  let grants: Record<string, GrantKindDef> | undefined;
  if (policy.grants !== undefined) {
    grants = {};
    for (const [name, grant] of Object.entries(policy.grants)) {
      const where = `grant kind "${name}"`;
      if (!(grant.maxDurationMs > 0) || !Number.isFinite(grant.maxDurationMs)) {
        fail(
          `${where}: maxDurationMs must be a positive finite number, got ${grant.maxDurationMs}`,
        );
      }
      if (grant.issuers !== undefined && grant.issuers.length === 0) {
        fail(`${where} lists no issuers; omit issuers to use the scope kind's`);
      }
      if (grant.delegate !== undefined && typeof grant.delegate !== "boolean") {
        fail(
          `${where}: delegate must be true or false, got ${JSON.stringify(grant.delegate)}`,
        );
      }
      grants[name] =
        grant.issuers === undefined
          ? { ...grant }
          : { ...grant, issuers: normalizeIssuers(where, grant.issuers) };
    }
  }

  return {
    ...policy,
    scopes,
    ...(grants === undefined ? {} : { grants }),
  } as P;
}
