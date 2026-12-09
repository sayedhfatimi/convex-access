# Capabilities

This page compares what each adapter reads from the sign-in token.

|                   | Clerk (`clerk()`)                               | WorkOS (`workos()`)                        | Convex Auth (`convexAuth()`)              |
| ----------------- | ----------------------------------------------- | ------------------------------------------ | ----------------------------------------- |
| Subject           | the token's `sub` (Clerk user id)               | the token's `sub` (WorkOS user id)         | `userId` of the session, via `getSession` |
| Issuer            | your Clerk Frontend API URL                     | `https://api.workos.com/user_management/…` | your deployment's site URL                |
| `sessionId`       | `sid`, when the template carries it             | `sid`                                      | the token's subject (the session id)      |
| `verifiedAt`      | from `fva`; unverified on the `convex` template | `auth_time`: the sign-in time              | never                                     |
| `freshWithin`     | works once `fva` reaches the token              | means "signed in within"                   | always `REVERIFY`                         |
| Email invitations | need `email_verified` in the template           | need `email_verified` in the token         | no: use bearer or hook                    |
| Needs `runQuery`  | no                                              | no                                         | yes (every Convex context has it)         |

Every adapter returns `null` when nobody is signed in, including in an HTTP action without a token, and strips a trailing slash from the issuer. Each also takes an `issuers` option: with it, the adapter returns `null` for a token from any other issuer, so several can be combined with `combine`.

The details are on each set-up page: [Clerk](../get-started/clerk.md), [WorkOS](../get-started/workos.md), [Convex Auth](../get-started/convex-auth.md). For any other provider, [write your own adapter](../get-started/write-your-own.md).
