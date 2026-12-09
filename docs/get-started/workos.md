# WorkOS set-up

This page connects WorkOS AuthKit: the adapter, the issuer, and what its access token carries.

## Convex and WorkOS

Set up AuthKit with Convex first, as [Convex's WorkOS guide](https://docs.convex.dev/auth/authkit/) describes. convex-access reads the same `ctx.auth`; it verifies no token itself.

## The adapter

Only the adapter changes:

```ts
/** WorkOS AuthKit instead of Clerk: only the adapter changes. */
export const accessOnWorkos = defineAccess(components.access, {
  ...policy,
  adapter: workos(),
});
```

`workos()` from `@sayedhfatimi/convex-access/workos` reads:

- `subject` and `issuer`. AuthKit's issuer has the form `https://api.workos.com/user_management/<client id>`. Read yours once from `ctx.auth.getUserIdentity()` in a development deployment, and list it in your kinds' `issuers`. A trailing slash is ignored. WorkOS SSO tokens use the root issuer, `https://api.workos.com/`; list it too if your users sign in that way.
- `sessionId` from the `sid` claim.
- `email` and `emailVerified`, when your token carries them. A default AuthKit access token carries neither; see [Email invitations need a JWT template](#email-invitations-need-a-jwt-template).
- `verifiedAt` from `auth_time` (the sign-in time), which AuthKit access tokens carry.

## Email invitations need a JWT template

A default AuthKit access token carries no `email` and no `email_verified`, only `iss`, `sub`, `sid`, `auth_time`, `client_id`, `iat` and `exp`. An email invitation is accepted only by a caller whose verified email matches, so without those claims every email invitation is refused.

Add them with a JWT template for your environment. In the WorkOS dashboard, open **Authentication → Sessions → JWT Template** for each environment (staging and production each have their own), and set:

```json
{
  "email": {{user.email}},
  "email_verified": {{user.email_verified}}
}
```

The shortcodes go without quotes, so `email_verified` arrives as a boolean. Access tokens issued after the change carry both claims; a user already signed in gets them at the next token refresh. If you can't add a template, use bearer or hook invitations instead (see [Invitations](../invitations.md)).

## `verifiedAt` is the sign-in time

The adapter turns `auth_time` into `verifiedAt`. `auth_time` is when the user signed in, not when they last re-verified. It only grows older until they sign in again. So with WorkOS, `freshWithin: 10 * 60 * 1000` means "signed in within the last ten minutes": to pass a step-up check, the user signs in again.

A token without `auth_time` gives no `verifiedAt`, and every `freshWithin` check fails with `REVERIFY`.

## Moving from Clerk

If your users move from Clerk to WorkOS, see [Moving between providers](../providers/moving-between-providers.md).
