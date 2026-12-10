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

const MINUTE_MS = 60_000;

/**
 * Adapter for Clerk. Email-bound invitations need `email_verified` in the
 * token (add it to your `convex` JWT template).
 *
 * Step-up (`freshWithin`) is unavailable on Clerk today: every check fails
 * closed with `REVERIFY`. `verifiedAt` comes from the `fva` claim, which never
 * reaches the adapter: a JWT template can't carry it (Clerk has no shortcode
 * for it), and Convex's `getUserIdentity()` drops it from Clerk's session
 * token because it leaves array claims out. This code still reads `fva` when
 * present, so step-up works if Convex starts passing array claims through.
 *
 * `getUserIdentity()` does not return `iat` either, so the verification time
 * is `now - tokenLifetimeMs - m minutes`, where `m` is the smaller
 * non-negative entry of `fva`. Set `tokenLifetimeMs` to the lifetime of the
 * token that carries `fva`, or longer: a longer assumed lifetime makes
 * verification look older and fails closed, a shorter one fails open.
 * Defaults to 60 seconds, the lifetime of Clerk's session token. A negative
 * or non-finite value throws.
 *
 * With `issuers`, the adapter answers only for tokens from those issuers and
 * returns `null` for any other, so `combine` can pick an adapter by issuer.
 */
export function clerk(
  opts: { tokenLifetimeMs?: number; issuers?: readonly string[] } = {},
): Adapter {
  const tokenLifetimeMs = opts.tokenLifetimeMs ?? 60_000;
  if (!Number.isFinite(tokenLifetimeMs) || tokenLifetimeMs < 0) {
    throw new Error("clerk(): tokenLifetimeMs must be a finite number >= 0");
  }
  const accepts = issuerFilter("clerk", opts.issuers);
  return async ({ auth }) => {
    const identity = await readIdentity(auth);
    if (!identity || !accepts(identity.issuer)) return null;
    const caller: Caller = {
      subject: identity.subject,
      issuer: normalizeIssuer(identity.issuer),
    };
    const sid = claim(identity, "sid");
    if (typeof sid === "string") caller.sessionId = sid;
    if (identity.email !== undefined) caller.email = identity.email;
    const emailVerified = readEmailVerified(identity);
    if (emailVerified !== undefined) caller.emailVerified = emailVerified;

    const fva = claim(identity, "fva");
    if (Array.isArray(fva) && fva.length === 2 && fva.every(isNumber)) {
      const live = fva.filter((m) => m >= 0);
      if (live.length > 0) {
        const iat = claim(identity, "iat");
        const base = isNumber(iat) ? iat * 1000 : Date.now() - tokenLifetimeMs;
        caller.verifiedAt = base - Math.min(...live) * MINUTE_MS;
      }
    }
    return caller;
  };
}
