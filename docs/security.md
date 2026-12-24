# Security model

This page sets out what convex-access guarantees, what your app must still do, and how it compares with convex-authz.

## What the component guarantees

- **Deny by default.** No caller, a caller from an issuer the kind does not accept, no membership, a suspended membership, an expired or closed grant, an unknown permission, and a missing `verifiedAt` under `freshWithin` all deny. The only access without a row is a baseline role (`signedIn`, `anonymous`) your policy declares.
- **No check takes a subject.** `require`, `can`, `permissions` and every change derive the caller from `ctx` through your adapter. The one door for a caller that did not come from `ctx.auth` is `verifiedCaller`, and the one path with no caller is `asSystem`.
- **One audit entry per change**, written in the same mutation as the change. No grant expires without an entry; invitation expiry is derivable from `invitation.created`'s `expiresAt`.
- **Tokens are hashed.** An invitation's raw token is returned once, by `invite`, and never stored; only its SHA-256 hash is. Nothing returns the token or its hash later.
- **The component never reads `process.env`, `ctx.auth` or your tables**, and defines no HTTP routes. Everything it knows, your app passed it.
- **Denials say little.** A `FORBIDDEN` is always `Not allowed`: it never says whether the issuer, the role or the scope was wrong.
- **Rank ceilings and owner invariants.** Nobody gives a role above their ceiling, changes their own membership, or removes the owner. Ownership moves only by transfer.
- **Grant visibility holds for the whole scope side.** `listGrants`, `listAudit` and `listInvitations` give the owner view to everyone on the scope's side, not just the owner. Only the platform side sees `hidden` grants and open `afterClose` ones: staff reach, and a grant whose grant kind declares `issuers` the scope kind accepts none of. A grant of a kind with no `issuers` (it defaults to the scope kind's) or with an issuer the scope kind accepts can be held by a customer account, so it is the scope side. See [Grants](grants.md#visibility).

## What your app must still do

- **Authenticate with your provider.** The component trusts `ctx.auth`; Convex verifies the token against your `auth.config.ts`.
- **Call `asSystem` only from server code.** It refuses a signed-in identity unless you pass `allowSignedIn`, but it can't tell an internal function from a public one that forgot to authenticate: a public function called with no sign-in has no identity either. Call it only from internal functions, crons, and webhooks or HTTP actions you authenticate yourself. See [The system path](system-changes.md#the-limit-call-it-from-server-code-only).
- **Use `verifiedCaller` and `withCaller` only for credentials your server verified.** `verifiedCaller` verifies nothing. `withCaller` trusts any caller it is given: a hand-built caller with a provider's issuer acts as that provider's user. See [Machine callers](machine-callers.md).
- **Treat `resolveSubject` as a trust boundary.** The caller becomes whatever subject it returns, with every membership and grant that subject holds. Key the lookup on the issuer and the subject together: a subject is unique only within its issuer.
- **Take the caller from `access`, never from arguments.** Any id you store about the caller (an author, an owner) comes from `require`'s `subject` or `access.caller(ctx)`.
- **Scope ids are minted by your server and never reused.** Never let a client choose the id of a scope it will own: whoever creates a scope first owns it, so a client-chosen id lets one customer claim another's id, or a deleted org's id, before its rightful owner does. Insert your own row and use its `_id`, as [`createOrg`](ownership.md#one-owner) does, and delete your own rows for a scope when you delete the scope.
- **Check rows yourself.** A role says what someone may do in a scope, not which rows they may touch. Check that a row belongs to the scope you checked, or use [record-level rules](record-level.md).
- **Call changes from mutations.** In an action, the check and the write run in separate transactions.
- **Send invitation tokens to the invitee only**, and keep bearer links short-lived. Revoke pending invitations when an inviter leaves, if that matters to you.
- **Keep personal data out of `reason` and `metadata`.** Erasure does not scrub them.
- **Purge the audit trail** on a schedule you choose. Nothing is purged unless you call `purgeAudit`.

## Provider limits

- **Clerk:** no step-up today. Convex doesn't pass Clerk's `fva` claim to `getUserIdentity()`, so every `freshWithin` check fails with `REVERIFY`. Email invitations need `email_verified` in the token. See [Clerk set-up](get-started/clerk.md).
- **WorkOS:** `verifiedAt` is the sign-in time, not a re-verification. The default access token carries no email, so email invitations need a WorkOS JWT template. See [WorkOS set-up](get-started/workos.md).
- **Convex Auth:** no step-up and no email invitations. See [Convex Auth set-up](get-started/convex-auth.md).
- **Any OIDC provider:** `verifiedAt` is the sign-in time, not a re-verification; a refreshed token keeps it. A token without `auth_time` fails every `freshWithin` check. See [Any OIDC provider set-up](get-started/oidc.md).

## Why not convex-authz?

[convex-authz](https://github.com/dbjpanda/convex-authz) is the most developed authorisation component for Convex, and convex-access borrows from it openly: expiring role assignments, which became time-limited grants, and the shape of its audit log.

convex-access exists because some needs did not fit:

- **The caller comes from `ctx.auth`.** No public check takes a user id, so a check can't be handed someone else's identity.
- **Issuer locking**, so one deployment can serve staff and customers from different sign-in applications.
- **Ownership** with a single owner, transfers and step-up.
- **Invitations**, bound to a verified email by default.
- **No required tenant** on every check, so a deployment per customer works as well as many customers per deployment.

If your app needs its deny rules or precomputed permission tables, convex-authz may suit you better.
