# Clerk set-up

This page connects Clerk: the adapter, the issuer URLs, the JWT template claims, and what step-up needs.

## Convex and Clerk

Set up Clerk with Convex first, as [Convex's Clerk guide](https://docs.convex.dev/auth/clerk) describes: a `convex` JWT template in Clerk and the Clerk domain in `convex/auth.config.ts`. convex-access reads the same `ctx.auth`; it verifies no token itself.

## The adapter

`clerk()` from `@sayedhfatimi/convex-access/clerk` is the adapter in [Your policy](policy.md). It reads:

- `subject` and `issuer` from the token. The issuer is your Clerk Frontend API URL, such as `https://clerk.example.com` or `https://your-app.clerk.accounts.dev`. List it in the `issuers` of every kind your users hold roles in. If staff and customers sign in through two Clerk applications, each has its own issuer: list the staff one on the staff kind and the customer one on the customer kinds.
- `sessionId` from the `sid` claim, when the token carries it. [`noteGrantSession`](../grants.md#tag-your-own-log) uses it to tell sessions apart.
- `email` and `emailVerified`, for [email invitations](../invitations.md).
- `verifiedAt` from the `fva` claim, for step-up. Only Clerk's session token carries `fva`; see [Step-up](#step-up-freshwithin-needs-fva).

## Email invitations need `email_verified`

An email invitation is accepted only by a caller whose verified email matches. A token without `email_verified` refuses every email invitation, even for a user whose email Clerk has verified.

Create the `convex` JWT template from Clerk's **Convex** preset (**JWT templates → New template → Convex**). The preset carries `email` and `email_verified`, which email invitations need, alongside the profile claims. If you write your own template, or edit the preset, keep at least these claims:

```json
{
  "aud": "convex",
  "email": "{{user.primary_email_address}}",
  "email_verified": "{{user.email_verified}}"
}
```

The adapter reads Convex's `emailVerified` field, and falls back to the raw `email_verified` claim as a boolean or as the string `"true"` or `"false"`. If you can't add the claim, use bearer or hook invitations instead (see [Invitations](../invitations.md)).

## Step-up: `freshWithin` needs `fva`

`freshWithin` asks for a recent sign-in, for example before an ownership transfer. Clerk records when each factor was last verified in the `fva` claim (minutes ago, for the first and second factor). The adapter turns it into `verifiedAt`.

**A JWT template can't carry `fva`.** Clerk has no shortcode for it: `{{session.fva}}` is not one, and Clerk emits it as the literal string. And `iat`, which a template token does carry, doesn't reach `ctx.auth.getUserIdentity()`. So a caller signed in through the `convex` template, preset or custom, has no `verifiedAt`, and every `freshWithin` check fails with `REVERIFY`. It fails closed, never open.

If you don't use `freshWithin`, keep the `convex` template and skip the rest of this section.

To use step-up, send Clerk's **session token** to Convex instead of a template token. The session token carries `fva` and `sid` by default:

1. **Convex:** in `convex/auth.config.ts`, accept the session token with a `customJwt` provider: `issuer` is your Clerk Frontend API URL, `jwks` is that URL followed by `/.well-known/jwks.json`, `algorithm` is `"RS256"`, and there is no `applicationID`, because the session token has no `aud` claim.
2. **Client:** give `ConvexProviderWithClerk` a `useAuth` that wraps Clerk's and whose `getToken` drops the `template` option it is called with, so Clerk returns the session token.
3. **Email invitations:** the session token carries no email by default. In the Clerk dashboard, under **Sessions → Customize session token**, add the same `email` and `email_verified` claims as above.

`fva` counts minutes back from when the token was issued, but `iat` does not reach `getUserIdentity()`. So the adapter dates `fva` from `now − tokenLifetimeMs`. The default, 60 seconds, is the lifetime of Clerk's session token, so leave it unless your tokens live longer. A longer value is always safe:

```ts
/** Clerk, dating `fva` as if tokens live up to 5 minutes. */
export const accessWithStepUp = defineAccess(components.access, {
  ...policy,
  adapter: clerk({ tokenLifetimeMs: 5 * 60 * 1000 }),
});
```

A longer value makes a sign-in look older, so step-up fails closed. A shorter one makes it look newer than it is, so step-up fails open. Because even a fresh sign-in looks `tokenLifetimeMs` old, a `freshWithin` window shorter than `tokenLifetimeMs` can never pass: keep windows of a few minutes or more.

## Next steps

- [Capabilities](../providers/README.md): what each adapter reads, side by side.
- [Your first check](first-check.md).
