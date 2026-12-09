import { normalizeIssuer } from "../shared/issuer";
import type { Caller } from "../shared/types";
import { claim, isNumber, readEmailVerified, readIdentity } from "./identity";
import type { Adapter } from "./types";

export type { Adapter } from "./types";

/**
 * Adapter for WorkOS AuthKit. `verifiedAt` is the sign-in time (`auth_time`),
 * so it only ever ages until the user signs in again.
 * Email-bound invitations need `email_verified` in your JWT template.
 */
export function workos(): Adapter {
  return async ({ auth }) => {
    const identity = await readIdentity(auth);
    if (!identity) return null;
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
