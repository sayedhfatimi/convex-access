# Capabilities

This page compares what each adapter reads from the sign-in token.

|                   | Clerk (`clerk()`)                      | WorkOS (`workos()`)                        | Convex Auth (`convexAuth()`)              | Any OIDC provider (`oidc()`)             |
| ----------------- | -------------------------------------- | ------------------------------------------ | ----------------------------------------- | ---------------------------------------- |
| Subject           | the token's `sub` (Clerk user id)      | the token's `sub` (WorkOS user id)         | `userId` of the session, via `getSession` | the token's `sub`                        |
| Issuer            | your Clerk Frontend API URL            | `https://api.workos.com/user_management/…` | your deployment's site URL                | the token's `iss`                        |
| `sessionId`       | `sid`, when the template carries it    | `sid`                                      | the token's subject (the session id)      | never                                    |
| `verifiedAt`      | never today: Convex doesn't pass `fva` | `auth_time`: the sign-in time              | never                                     | `auth_time`: the sign-in time, when sent |
| `freshWithin`     | always `REVERIFY`                      | means "signed in within"                   | always `REVERIFY`                         | means "signed in within"                 |
| Email invitations | need `email_verified` in the template  | need a JWT template with `email_verified`  | no: use bearer or hook                    | work when the token has `email_verified` |
| Needs `runQuery`  | no                                     | no                                         | yes (every Convex context has it)         | no                                       |

Every adapter returns `null` when nobody is signed in, including in an HTTP action without a token, and strips a trailing slash from the issuer. Each also takes an `issuers` option: with it, the adapter returns `null` for a token from any other issuer, so several can be combined with `combine`.

The details are on each set-up page: [Clerk](../get-started/clerk.md), [WorkOS](../get-started/workos.md), [Convex Auth](../get-started/convex-auth.md), [any OIDC provider](../get-started/oidc.md). For a provider none of these fit, [write your own adapter](../get-started/write-your-own.md).
