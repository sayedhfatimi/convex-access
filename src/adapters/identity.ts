import type { Auth, UserIdentity } from "convex/server";
import { issuerProblem, normalizeIssuer } from "../shared/issuer.js";

/** `getUserIdentity()`, with a throw (an HTTP action without a token) read as signed out. */
export async function readIdentity(auth: Auth): Promise<UserIdentity | null> {
  try {
    return await auth.getUserIdentity();
  } catch {
    return null;
  }
}

/** Reads a claim Convex passes through as a custom claim. */
export function claim(identity: UserIdentity, name: string): unknown {
  return (identity as Record<string, unknown>)[name];
}

export const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/**
 * `emailVerified` from the standard identity field when it is a boolean, else
 * from a raw `email_verified` claim (boolean, or the string "true"/"false",
 * because some JWT templates emit strings). `undefined` otherwise.
 */
export function readEmailVerified(identity: UserIdentity): boolean | undefined {
  if (typeof identity.emailVerified === "boolean")
    return identity.emailVerified;
  const raw = claim(identity, "email_verified");
  if (typeof raw === "boolean") return raw;
  if (raw === "true") return true;
  if (raw === "false") return false;
  return undefined;
}

/**
 * The adapter's `issuers` option as a test: `undefined` accepts every issuer;
 * a list accepts only the issuers on it, compared without trailing slashes.
 * Throws, naming the adapter, on an issuer an unset env var left behind.
 */
export function issuerFilter(
  adapter: string,
  issuers: readonly string[] | undefined,
): (issuer: string) => boolean {
  if (issuers === undefined) return () => true;
  for (const issuer of issuers) {
    const problem = issuerProblem(issuer);
    if (problem !== null) throw new Error(`${adapter}(): issuers ${problem}`);
  }
  const allowed = new Set(issuers.map(normalizeIssuer));
  return (issuer) => allowed.has(normalizeIssuer(issuer));
}
