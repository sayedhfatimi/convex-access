# Convex Auth set-up

This page connects Convex Auth 2.x (written against 2.1.0) and states what it can't do: step-up and email invitations.

## The adapter

Install and mount Convex Auth as its documentation describes, so it is `components.auth`. Then use `convexAuth()` from `@sayedhfatimi/convex-access/convex-auth`:

```ts
/** Convex Auth 2.x, mounted as `components.auth`. */
export const accessOnConvexAuth = defineAccess(components.access, {
  ...policy,
  adapter: convexAuth(),
});
```

If you mount Convex Auth under another name, pass it: `convexAuth({ component: components.myAuth })`.

## How it finds the user

A Convex Auth token's subject is a session id, not a user id. The adapter asks the Convex Auth component for the session (`components.auth.public.getSession`) and uses its `userId` as the caller's subject. A session that is gone (signed out, revoked) means no caller.

This needs `runQuery`, which every Convex context has. If the Convex Auth component itself fails, the error is thrown: a broken component is not "signed out".

## What it can't do

- **No step-up.** Convex Auth exposes no verification time, so the caller never has `verifiedAt`. Every `freshWithin` check fails with `REVERIFY`, and `transferOwnership` with `freshWithin` always refuses. Leave `freshWithin` out with Convex Auth.
- **No email invitations.** The token carries no verified email, so an email-bound invitation always refuses. Use `bind: "bearer"` (the token is the proof) or `bind: "hook"` with your own `acceptCheck`. See [Invitations](../invitations.md).

Everything else (roles, ownership, grants, the audit trail) works as with any other provider.
