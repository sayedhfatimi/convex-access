# Any OIDC provider set-up

This page connects any OpenID Connect provider whose ID tokens Convex can verify: the Convex provider, the adapter, and the standard claims it reads.

## Convex and your provider

Convex trusts your provider's ID tokens through a `customJwt` provider in `convex/auth.config.ts` (see [Convex's custom JWT guide](https://docs.convex.dev/auth/advanced/custom-jwt)). Use the `customJwt` form, not the OpenID Connect provider form (`domain` and `applicationID`): the OpenID Connect form drops `auth_time`, so the caller would have no `verifiedAt` and every `freshWithin` check would fail with `REVERIFY`. Set the `customJwt` provider's fields to:

- `issuer`: the `issuer` from your provider's OpenID discovery document (`/.well-known/openid-configuration` under the issuer), which is the ID token's `iss`. Copy it as written there.
- `jwks`: the `jwks_uri` from the same discovery document.
- `algorithm`: the algorithm your provider signs ID tokens with, `"RS256"` or `"ES256"` (the discovery document's `id_token_signing_alg_values_supported`).
- `applicationID`: the client ID your app was registered with, which is the ID token's `aud`. Always set it: without it Convex doesn't check `aud`, so a token the same issuer minted for another app could be replayed into yours (see [Convex's warning](https://docs.convex.dev/auth/advanced/custom-jwt#warning-omitting-applicationid-is-often-insecure)).

Your app sends Convex the ID token. convex-access reads the same `ctx.auth`; it verifies no token itself.

## The adapter

Only the adapter changes:

```ts
/** Any OIDC provider, trusted through a `customJwt` provider in auth.config.ts. */
export const accessOnOidc = defineAccess(components.access, {
  ...policy,
  adapter: oidc({ issuers: ["https://auth.example.com"] }),
});
```

`oidc()` from `@sayedhfatimi/convex-access/oidc` reads only standard OpenID Connect claims:

- `subject` from `sub`, and `issuer` from `iss`. List your issuer in the `issuers` of every kind your users hold roles in, and in the adapter's own `issuers`. A trailing slash is ignored.
- `email` and `emailVerified`, when the ID token carries them. [Email invitations](../invitations.md) need `email_verified` to be `true` (a boolean, or the string `"true"`). Request the `email` scope, and check that your provider puts `email` and `email_verified` in the ID token itself: OpenID Connect lets a provider return them only from its UserInfo endpoint, and some need a setting to add them to the ID token. Use email invitations only with a provider whose `email_verified` means the user proved they own the address; a provider that never sends it refuses every email invitation.
- `verifiedAt` from `auth_time` (the sign-in time), when it is a number.

It never sets `sessionId`, so [`noteGrantSession`](../grants.md#tag-your-own-log) has no session to tell apart.

Your provider's other claims are not part of the caller. A function that needs them reads them from `ctx.auth.getUserIdentity()`, where the `customJwt` provider passes them through. To make one part of the caller, wrap `oidc()` in an adapter of your own (see [Write your own adapter](write-your-own.md)).

## `verifiedAt` is the sign-in time

The adapter turns `auth_time` into `verifiedAt`. `auth_time` is when the user last signed in interactively; a token refreshed in the background keeps the `auth_time` of the sign-in it came from. So `freshWithin: 15 * 60 * 1000` means "signed in within the last fifteen minutes". To pass a step-up check, the user signs in again: an authorization request with `max_age=0` asks for that.

OpenID Connect makes `auth_time` optional unless the request carries `max_age` or the client is registered with `require_auth_time`. A token without a numeric `auth_time` gives no `verifiedAt`, and every `freshWithin` check fails with `REVERIFY`. Check that your provider's ID tokens carry it before you rely on `freshWithin`.

## Several providers

If your users sign in through more than one provider, or move from one to another, give each adapter its `issuers` and `combine` them while both kinds of token are in use; see [Moving between providers](../providers/moving-between-providers.md). Key memberships by your own user id, mapped from each provider's issuer and subject, so they survive the move.

## Next steps

- [Capabilities](../providers/README.md): what each adapter reads, side by side.
- [Your first check](first-check.md).
