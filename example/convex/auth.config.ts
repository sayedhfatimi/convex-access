/**
 * Sign-in providers for a real deployment of the example app (the live tests,
 * `livetest.ts`). Each provider is listed only when its env var is set, so a
 * deployment without them accepts no tokens rather than a broken issuer.
 *
 * - `CLERK_JWT_ISSUER_DOMAIN`: the Clerk Frontend API URL; tokens come from
 *   the `convex` JWT template.
 * - `WORKOS_CLIENT_ID`: the WorkOS AuthKit client ID; the two issuers below
 *   are the ones Convex documents for WorkOS.
 */
import type { AuthConfig } from "convex/server";

const clerkDomain = process.env.CLERK_JWT_ISSUER_DOMAIN;
const workosClientId = process.env.WORKOS_CLIENT_ID;

const providers: AuthConfig["providers"] = [];

if (clerkDomain) {
  providers.push({ domain: clerkDomain, applicationID: "convex" });
}

if (workosClientId) {
  const jwks = `https://api.workos.com/sso/jwks/${workosClientId}`;
  providers.push(
    {
      type: "customJwt",
      issuer: "https://api.workos.com/",
      algorithm: "RS256",
      jwks,
      applicationID: workosClientId,
    },
    {
      type: "customJwt",
      issuer: `https://api.workos.com/user_management/${workosClientId}`,
      algorithm: "RS256",
      jwks,
    },
  );
}

export default { providers } satisfies AuthConfig;
