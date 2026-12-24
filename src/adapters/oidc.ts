import { normalizeIssuer } from "../shared/issuer.js";
import type { Caller } from "../shared/types.js";
import {
  claim,
  isNumber,
  issuerFilter,
  readEmailVerified,
  readIdentity,
} from "./identity.js";
import type { Adapter } from "./types.js";

export type { Adapter } from "./types.js";

/**
 * Adapter for any OpenID Connect provider whose ID tokens Convex trusts
 * through a `customJwt` provider in `auth.config.ts`. It reads only standard
 * claims: `sub`, `iss` (trailing slash stripped), `auth_time` as `verifiedAt`
 * (the sign-in time, so it only ever ages until the user signs in again), and
 * `email` and `email_verified` when the token carries them. It never sets
 * `sessionId`. Any other claim is left to `ctx.auth.getUserIdentity()`.
 *
 * With `issuers`, the adapter answers only for tokens from those issuers and
 * returns `null` for any other, so `combine` can pick an adapter by issuer.
 */
export function oidc(opts: { issuers?: readonly string[] } = {}): Adapter {
  const accepts = issuerFilter("oidc", opts.issuers);
  return async ({ auth }) => {
    const identity = await readIdentity(auth);
    if (!identity || !accepts(identity.issuer)) return null;
    const caller: Caller = {
      subject: identity.subject,
      issuer: normalizeIssuer(identity.issuer),
    };
    const authTime = claim(identity, "auth_time");
    if (isNumber(authTime)) caller.verifiedAt = authTime * 1000;
    if (identity.email !== undefined) caller.email = identity.email;
    const emailVerified = readEmailVerified(identity);
    if (emailVerified !== undefined) caller.emailVerified = emailVerified;
    return caller;
  };
}
