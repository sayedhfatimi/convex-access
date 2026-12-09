# Clerk set-up

This page connects Clerk: the adapter, the issuer URLs, the JWT template claims, and what step-up needs.

## Convex and Clerk

Set up Clerk with Convex first, as [Convex's Clerk guide](https://docs.convex.dev/auth/clerk) describes: a `convex` JWT template in Clerk and the Clerk domain in `convex/auth.config.ts`. convex-access reads the same `ctx.auth`; it verifies no token itself.

## The adapter

`clerk()` from `@sayedhfatimi/convex-access/clerk` is the adapter in [Your policy](policy.md). It reads:

- `subject` and `issuer` from the token. The issuer is your Clerk Frontend API URL, such as `https://clerk.example.com` or `https://your-app.clerk.accounts.dev`. List it in the `issuers` of every kind your users hold roles in. If staff and customers sign in through two Clerk applications, each has its own issuer: list the staff one on the staff kind and the customer one on the customer kinds.
- `sessionId` from the `sid` claim, when the token carries it. [`noteGrantSession`](../grants.md#tag-your-own-log) uses it to tell sessions apart.
- `email` and `emailVerified`, for [email invitations](../invitations.md).
- `verifiedAt` from the `fva` claim, for step-up.

## Email invitations need `email_verified`

An email invitation is accepted only by a caller whose verified email matches. A token without `email_verified` refuses every email invitation.

Check that your `convex` JWT template carries the claim, and add it if not:

```json
{
  "email": "{{user.primary_email_address}}",
  "email_verified": "{{user.email_verified}}"
}
```

The adapter reads Convex's `emailVerified` field, and falls back to the raw `email_verified` claim as a boolean or as the string `"true"` or `"false"`. If you can't add the claim, use bearer or hook invitations instead (see [Invitations](../invitations.md)).

## Step-up: `freshWithin` needs `fva`

`freshWithin` asks for a recent sign-in, for example before an ownership transfer. Clerk records when each factor was last verified in the `fva` claim (minutes ago, for the first and second factor). The adapter turns it into `verifiedAt`.

Status: `fva` is a default claim of Clerk's session token, but whether the `convex` JWT template can carry it is **not yet verified**. Until you have checked that your tokens carry `fva`, assume they don't. Without it a caller has no `verifiedAt`, so every `freshWithin` check fails with `REVERIFY`. It fails closed, never open.

`fva` counts minutes back from when the token was issued, but `iat` does not reach `ctx.auth.getUserIdentity()`. So the adapter dates `fva` from `now − tokenLifetimeMs`, which defaults to 60 seconds, Clerk's default token lifetime. Set `tokenLifetimeMs` to your JWT template's lifetime or longer:

```ts
/** Clerk with a 5 minute JWT template lifetime. */
export const accessWithStepUp = defineAccess(components.access, {
  ...policy,
  adapter: clerk({ tokenLifetimeMs: 5 * 60 * 1000 }),
});
```

A longer value makes a sign-in look older, so step-up fails closed. A shorter one makes it look newer than it is, so step-up fails open.

## Next steps

- [Capabilities](../providers/README.md): what each adapter reads, side by side.
- [Your first check](first-check.md).
