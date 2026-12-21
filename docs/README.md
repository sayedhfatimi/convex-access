# Documentation

These are the pages of the convex-access documentation. They are plain markdown, so they read the same here as on [convex-access.dev](https://convex-access.dev/). convex-access is a Valeon project.

## Get started

- [Get started](get-started/README.md): install the component and mount it.
- [Your policy](get-started/policy.md): scope kinds, roles and permissions, and the `access` client.
- [Your first check](get-started/first-check.md): `require`, `can` and `permissions` in your functions.
- [Clerk set-up](get-started/clerk.md): the adapter, the JWT template, email claims, and why step-up is unavailable.
- [WorkOS set-up](get-started/workos.md): the adapter and what AuthKit's token carries.
- [Convex Auth set-up](get-started/convex-auth.md): the adapter and its limits.
- [Valeon Identity set-up](get-started/valeon-identity.md): the Convex provider, the adapter and what Valeon's ID token carries.
- [Write your own adapter](get-started/write-your-own.md): any other provider.

## Use the component

- [Scopes and roles](scopes-and-roles.md): kinds, ranks, baseline roles and the ceiling.
- [Ownership](ownership.md): one owner, transfers and step-up.
- [Invitations](invitations.md): email, bearer and hook invitations.
- [Grants](grants.md): support access and break-glass.
- [Staff reach](staff-reach.md): staff acting in customer scopes, if you want it.
- [The system path](system-changes.md): changes with no signed-in caller.
- [Machine callers](machine-callers.md): API keys and workers.
- [Audit and erasure](audit-and-erasure.md): the audit trail, retention and erasure.
- [Record-level rules](record-level.md): who sees and edits which row.

## API reference

- [API reference](reference/README.md): what is public, which `ctx` each method takes, and the entry format.
- [Access client](reference/access-client.md): `defineAccess`, the `Access` class, `scope` and `caller`.
- [Policy](reference/policy.md): `definePolicy` and the policy types.
- [Checks](reference/checks.md): `require`, `can`, `permissions`, `verifiedCaller` and `withCaller`.
- [Members](reference/members.md): `createScope`, `assign`, `revoke`, `suspend`, `resume`, `leave`, `transferOwnership` and the member lists.
- [Invitations](reference/invitations.md): `invite`, `peekInvitation`, `acceptInvitation`, `revokeInvitation` and `listInvitations`.
- [Grants](reference/grants.md): `openGrant`, `closeGrant`, `noteGrantSession` and `listGrants`.
- [Audit](reference/audit.md): `listAudit` and the audit types.
- [System path](reference/system.md): `asSystem` and every `SystemAccess` method.
- [Adapters](reference/adapters.md): `clerk`, `workos`, `valeonIdentity`, `convexAuth`, `combine` and the caller types.
- [Record-level rules](reference/record-level.md): `withAccessRules` and its types.
- [Errors](reference/errors.md): `accessError` and the error codes.
- [Mounting](reference/mounting.md): `convex.config` and `ComponentApi`.
- [Testing](reference/testing.md): the `@sayedhfatimi/convex-access/test` helper.

## Providers and trust

- [Capabilities](providers/README.md): what each adapter reads from the token.
- [Moving between providers](providers/moving-between-providers.md): from Clerk to WorkOS, keeping every role.
- [Security model](security.md): what the component guarantees and what your app still does.
