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
 * Adapter for WorkOS AuthKit. `verifiedAt` is the sign-in time (`auth_time`),
 * so it only ever ages until the user signs in again.
 * Email-bound invitations need `email` and `email_verified`, which a default
 * AuthKit access token lacks: add both with a WorkOS JWT template.
 *
 * With `issuers`, the adapter answers only for tokens from those issuers and
 * returns `null` for any other, so `combine` can pick an adapter by issuer.
 */
export function workos(opts: { issuers?: readonly string[] } = {}): Adapter {
  const accepts = issuerFilter("workos", opts.issuers);
  return async ({ auth }) => {
    const identity = await readIdentity(auth);
    if (!identity || !accepts(identity.issuer)) return null;
    const caller: Caller = {
      subject: identity.subject,
      issuer: normalizeIssuer(identity.issuer),
    };
    const authTime = claim(identity, "auth_time");
    if (isNumber(authTime)) caller.verifiedAt = authTime * 1000;
    const sid = claim(identity, "sid");
    if (typeof sid === "string") caller.sessionId = sid;
    if (identity.email !== undefined) caller.email = identity.email;
    const emailVerified = readEmailVerified(identity);
    if (emailVerified !== undefined) caller.emailVerified = emailVerified;
    return caller;
  };
}
