/** Strips trailing slashes, so `https://x/` and `https://x` compare equal. */
export function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

const UNSET = new Set(["undefined", "null"]);

/** `https://<host>/...`: the host, or `undefined` for an issuer with no scheme. */
const hostOf = (issuer: string): string | undefined =>
  /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(issuer)?.[1];

/**
 * Why a configured issuer is unusable, or `null` if it is fine. Catches the
 * shapes an unset or blank environment variable leaves behind, each of which
 * matches no token, so a policy built on it silently denies everyone:
 *
 * - not a string, or blank: `process.env.X!` or `""`;
 * - an `undefined` or `null` host label, path segment or port:
 *   `${process.env.X}/oauth` gives `"undefined/oauth"`;
 * - a blank variable inside the issuer: a leading `/` (`"/oauth"`), an empty
 *   host (`"https://"`) or an empty host label (`"https://.example.com"`).
 */
export function issuerProblem(issuer: unknown): string | null {
  if (typeof issuer !== "string" || normalizeIssuer(issuer.trim()) === "") {
    return "has an empty issuer; if it is built from an environment variable, that variable is probably unset";
  }
  const value = issuer.trim();
  const host = hostOf(value);
  const looksUnset =
    value.split(/[/.:]/).some((part) => UNSET.has(part)) ||
    value.startsWith("/") ||
    host?.split(".").some((label) => label === "") === true;
  if (looksUnset) {
    return `has issuer ${JSON.stringify(issuer)}, which looks built from an environment variable that is unset or blank; set it on this deployment`;
  }
  return null;
}
