import { normalizeIssuer } from "../shared/issuer";
import type { Caller } from "../shared/types";
import { claim, isNumber, readEmailVerified, readIdentity } from "./identity";
import type { Adapter } from "./types";

export type { Adapter } from "./types";

const MINUTE_MS = 60_000;

/**
 * Adapter for Clerk. Add `fva` (and `sid`) to your Convex JWT template as
 * claims so step-up checks (`freshWithin`) have a verification time.
 * Email-bound invitations need `email_verified` in your JWT template.
 *
 * Convex's `getUserIdentity()` does not return `iat`, so the verification time
 * is `now - tokenLifetimeMs - m minutes`, where `m` is the smaller
 * non-negative entry of `fva`. Set `tokenLifetimeMs` to your JWT template's
 * lifetime or longer: a longer assumed lifetime makes verification look
 * older and fails closed, a shorter one fails open. Defaults to 60 seconds,
 * Clerk's default token lifetime.
 */
export function clerk(opts: { tokenLifetimeMs?: number } = {}): Adapter {
  const tokenLifetimeMs = opts.tokenLifetimeMs ?? 60_000;
  return async ({ auth }) => {
    const identity = await readIdentity(auth);
    if (!identity) return null;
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
