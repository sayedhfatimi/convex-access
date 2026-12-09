/** Strips trailing slashes, so `https://x/` and `https://x` compare equal. */
export function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}
