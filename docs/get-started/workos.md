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
- `email` and `emailVerified`, when your token carries them. Email invitations need `email_verified` in the token; add it with a WorkOS JWT template, or use bearer or hook invitations.
- `verifiedAt` from `auth_time`, when the token carries it.

## `verifiedAt` is the sign-in time

`auth_time` is when the user signed in, not when they last re-verified. It only grows older until they sign in again. So with WorkOS, `freshWithin: 10 * 60 * 1000` means "signed in within the last ten minutes": to pass a step-up check, the user signs in again.

A token without `auth_time` gives no `verifiedAt`, and every `freshWithin` check fails with `REVERIFY`.

## Moving from Clerk

If your users move from Clerk to WorkOS, see [Moving between providers](../providers/moving-between-providers.md).
