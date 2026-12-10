# Clerk set-up

This page connects Clerk: the adapter, the issuer URLs, the JWT template claims, and why step-up is unavailable.

## Convex and Clerk

Set up Clerk with Convex first, as [Convex's Clerk guide](https://docs.convex.dev/auth/clerk) describes: a `convex` JWT template in Clerk and the Clerk domain in `convex/auth.config.ts`. convex-access reads the same `ctx.auth`; it verifies no token itself.

## The adapter

`clerk()` from `@sayedhfatimi/convex-access/clerk` is the adapter in [Your policy](policy.md). It reads:

- `subject` and `issuer` from the token. The issuer is your Clerk Frontend API URL, such as `https://clerk.example.com` or `https://your-app.clerk.accounts.dev`. List it in the `issuers` of every kind your users hold roles in. If staff and customers sign in through two Clerk applications, each has its own issuer: list the staff one on the staff kind and the customer one on the customer kinds.
- `sessionId` from the `sid` claim, when the token carries it. [`noteGrantSession`](../grants.md#tag-your-own-log) uses it to tell sessions apart.
- `email` and `emailVerified`, for [email invitations](../invitations.md).
- `verifiedAt` from the `fva` claim, for step-up, when it is present. Today it never is: [step-up is unavailable on Clerk](#step-up-unavailable-on-clerk).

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

## Step-up: unavailable on Clerk

`freshWithin` asks for a recent sign-in, for example before an ownership transfer. With Clerk it can't pass today: every `freshWithin` check on a Clerk caller fails with `REVERIFY`, however long the window. It fails closed, never open. Leave `freshWithin` out with Clerk, or do step-up outside convex-access (below).

Clerk records when each factor was last verified in the `fva` claim (minutes ago, for the first and second factor), and the adapter turns `fva` into `verifiedAt`. But `fva` never reaches the adapter:

- **A JWT template can't carry `fva`.** Clerk has no shortcode for it: `{{session.fva}}` is not one, and Clerk emits it as the literal string.
- **Convex drops it from the session token.** Clerk's session token does carry `fva`, and Convex accepts that token through a `customJwt` provider. But `ctx.auth.getUserIdentity()` leaves array claims out, so `fva` is missing from the identity (checked with Convex 1.51.1 on 2026-12-10). `iat` doesn't arrive either.

So a Clerk caller never has `verifiedAt`, whichever token it signs in with. Keep the `convex` template: the session token gains nothing.

`clerk()` still reads `fva` whenever it is present, so step-up starts working if Convex passes array claims through. It then dates `fva` from `now − tokenLifetimeMs`, because `iat` is missing too; see [`clerk`](../reference/adapters.md#clerk) for how to set `tokenLifetimeMs`.

### Step-up outside convex-access

If you need step-up with Clerk today, do it around convex-access rather than through `freshWithin`. For example, Clerk's own [reverification](https://clerk.com/docs/guides/secure/reverification): Clerk's client components ask the user to verify again, and Clerk's server-side helpers check how recently they did. Those helpers read `fva` from Clerk's session token, so that check has to run where your own code verifies the raw token, such as an action or HTTP action you send it to, not in a query or mutation that sees only `getUserIdentity()`. Check Clerk's documentation for what its backend SDK offers there; convex-access takes no part in it.

## Next steps

- [Capabilities](../providers/README.md): what each adapter reads, side by side.
- [Your first check](first-check.md).
