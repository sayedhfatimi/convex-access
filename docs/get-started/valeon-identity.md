# Valeon Identity set-up

This page connects Valeon Identity ("Sign in with Valeon"): the Convex provider, the adapter, and what its ID token carries.

## Convex and Valeon Identity

Convex trusts Valeon ID tokens through a `customJwt` provider in `convex/auth.config.ts` (see [Convex's custom JWT guide](https://docs.convex.dev/auth/advanced/custom-jwt)). Use the `customJwt` form, not the OpenID Connect provider form (`domain` and `applicationID`): the OpenID Connect form drops `auth_time`, so the caller would have no `verifiedAt` and every `freshWithin` check would fail with `REVERIFY`. Set the `customJwt` provider's fields to:

- `issuer`: `https://id.valeon.cc`, exactly. Convex compares the issuer as written, so leave off any trailing slash.
- `jwks`: the `jwks_uri` from the issuer's OpenID discovery document, at `/.well-known/openid-configuration` under the issuer.
- `algorithm`: `"RS256"`.
- `applicationID`: the client ID your app was registered with, which is the ID token's `aud`.

Your app sends Convex the Valeon ID token. convex-access reads the same `ctx.auth`; it verifies no token itself.

## The adapter

Only the adapter changes:

```ts
/** Valeon Identity, trusted through a `customJwt` provider in auth.config.ts. */
export const accessOnValeonIdentity = defineAccess(components.access, {
  ...policy,
  adapter: valeonIdentity({ issuers: ["https://id.valeon.cc"] }),
});
```

`valeonIdentity()` from `@sayedhfatimi/convex-access/valeon-identity` reads:

- `subject` from `sub`, and `issuer`. For a standard client, `sub` is the user's Valeon user ID. List `https://id.valeon.cc` in the `issuers` of every kind your users hold roles in. A trailing slash is ignored.
- `email` and `emailVerified`, when the token carries them. A standard client's ID token carries `email` and `email_verified` (a boolean), so [email invitations](../invitations.md) work without extra set-up.
- `verifiedAt` from `auth_time` (the sign-in time).

It never sets `sessionId`: Valeon ID tokens carry no `sid`. So [`noteGrantSession`](../grants.md#tag-your-own-log) has no session to tell apart.

Valeon's other claims, such as `mfa_enrolled` and `enrollment_status`, are not part of the caller. A function that needs them reads them from `ctx.auth.getUserIdentity()`, where the `customJwt` provider passes them through under their claim names.

## `verifiedAt` is the sign-in time

The adapter turns `auth_time` into `verifiedAt`. `auth_time` is when the user last signed in interactively; a token refreshed in the background keeps the `auth_time` of the sign-in it came from. So `freshWithin: 15 * 60 * 1000` means "signed in within the last fifteen minutes". To pass a step-up check, the user signs in again: an OpenID Connect authorization request with `max_age=0` asks for that.

A token without a numeric `auth_time` gives no `verifiedAt`, and every `freshWithin` check fails with `REVERIFY`.

## Moving from another provider

If your users move from Clerk or WorkOS to Valeon Identity, list both issuers and `combine` both adapters while the two kinds of token are in use; see [Moving between providers](../providers/moving-between-providers.md). Key memberships by your own user id, mapped from each provider's issuer and subject, so they survive the move.

## Next steps

- [Capabilities](../providers/README.md): what each adapter reads, side by side.
- [Your first check](first-check.md).
