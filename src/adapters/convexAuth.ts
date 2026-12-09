import { componentsGeneric, type FunctionReference } from "convex/server";
import { normalizeIssuer } from "../shared/issuer.js";
import type { Caller } from "../shared/types.js";
import { issuerFilter, readIdentity } from "./identity.js";
import type { Adapter } from "./types.js";

export type { Adapter } from "./types.js";

/** The slice of the `@convex-dev/auth` component this adapter calls. Pass `components.auth`. */
export type ConvexAuthComponent = {
  public: {
    getSession: FunctionReference<
      "query",
      "internal",
      { sessionId: string },
      { userId: string } | null
    >;
  };
};

/**
 * Adapter for Convex Auth 2.x. The identity's subject is the session id; the
 * user comes from the component's `getSession`. A missing session (signed
 * out, revoked) is `null`. Convex Auth exposes no verification time, so
 * `verifiedAt` is never set. Errors from the component query propagate: a
 * broken component is not "signed out".
 *
 * With `issuers`, the adapter answers only for tokens from those issuers and
 * returns `null` for any other (before calling the component), so `combine`
 * can pick an adapter by issuer.
 */
export function convexAuth(
  opts: { component?: ConvexAuthComponent; issuers?: readonly string[] } = {},
): Adapter {
  const accepts = issuerFilter("convexAuth", opts.issuers);
  return async ({ auth, runQuery }) => {
    const identity = await readIdentity(auth);
    if (!identity || !accepts(identity.issuer)) return null;
    if (!runQuery) {
      throw new Error(
        "convex-access: the convexAuth adapter needs a query, mutation or action context with runQuery",
      );
    }
    const component =
      opts.component ??
      (componentsGeneric() as unknown as { auth: ConvexAuthComponent }).auth;
    const sessionId = identity.subject;
    const session = await runQuery(component.public.getSession, { sessionId });
    if (!session) return null;
    const caller: Caller = {
      subject: session.userId,
      issuer: normalizeIssuer(identity.issuer),
      sessionId,
    };
    if (identity.email !== undefined) caller.email = identity.email;
    if (identity.emailVerified !== undefined)
      caller.emailVerified = identity.emailVerified;
    return caller;
  };
}
