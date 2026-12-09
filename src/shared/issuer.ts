/** Strips trailing slashes, so `https://x/` and `https://x` compare equal. */
export function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

const UNSET = new Set(["undefined", "null"]);

/**
 * Why a configured issuer is unusable, or `null` if it is fine. Catches the
 * shapes an unset environment variable leaves behind: `${process.env.X}/oauth`
 * gives `"undefined/oauth"`, a blank variable gives `""`, and a variable in the
 * middle gives an `undefined` or `null` host label or path segment. Such an
 * issuer matches no token, so a policy built on it silently denies everyone.
 */
export function issuerProblem(issuer: string): string | null {
  if (normalizeIssuer(issuer).trim() === "") {
    return "has an empty issuer; if it is built from an environment variable, that variable is probably unset";
  }
  const looksUnset =
    issuer.startsWith("undefined") ||
    issuer.startsWith("null") ||
    issuer.split(/[/.:]/).some((part) => UNSET.has(part));
  if (looksUnset) {
    return `has issuer ${JSON.stringify(issuer)}, which looks built from an environment variable that is unset; set it on this deployment`;
  }
  return null;
}
