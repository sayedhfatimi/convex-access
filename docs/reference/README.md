# API reference

The exact contract of `@sayedhfatimi/convex-access`: the `Access` client you build with `defineAccess` in your Convex app, the adapters, the record-level helper, the component definition you mount in `convex.config.ts`, and the test helper. Every public method, type and constant has one entry with its signature, the `ctx` it needs, its arguments, return value and errors.

## What is public

The public API is whatever the `exports` map in `package.json` exposes:

- `@sayedhfatimi/convex-access`: `defineAccess`, the `Access` class, `definePolicy`, `combine`, `accessError`, `allows`, the constants `ACCESS_ERROR_CODES` and `DEFAULT_ADMIN_PERMISSIONS`, and the exported types.
- `@sayedhfatimi/convex-access/clerk`, `@sayedhfatimi/convex-access/workos`, `@sayedhfatimi/convex-access/valeon-identity` and `@sayedhfatimi/convex-access/convex-auth`: the adapters `clerk`, `workos`, `valeonIdentity` and `convexAuth` (each also re-exports the `Adapter` type, and `/convex-auth` exports `ConvexAuthComponent`).
- `@sayedhfatimi/convex-access/rls`: `withAccessRules` and its types.
- `@sayedhfatimi/convex-access/convex.config` (also importable as `@sayedhfatimi/convex-access/convex.config.js`): the default export you pass to `app.use`.
- `@sayedhfatimi/convex-access/_generated/component.js`: the `ComponentApi` type, which is what `defineAccess` takes as its first argument.
- `@sayedhfatimi/convex-access/test`: `register`, and a default export that carries `register`, `schema` and `modules`, for tests that use `convex-test`.

Calling `components.access.*` directly is not a supported API. The component's own functions are internal, trust whatever actor they are given, and can change in any release; go through the `Access` client.

## Which context each method takes

Each method of `Access` takes a Convex `ctx` as its first argument, except `scope`, `verifiedCaller`, `withCaller` and `asSystem`. A method that reads accepts a query, mutation or action `ctx`; a method that changes something accepts a mutation or action `ctx`. The methods of `SystemAccess`, the object `asSystem` returns, change something, except its three lists. An HTTP action's `ctx` counts as an action `ctx`.

| Method                             | Context it accepts        |
| ---------------------------------- | ------------------------- |
| `scope`                            | none                      |
| `caller`                           | query, mutation or action |
| `require`                          | query, mutation or action |
| `can`                              | query, mutation or action |
| `permissions`                      | query, mutation or action |
| `verifiedCaller`                   | none                      |
| `withCaller`                       | none                      |
| `asSystem`                         | none                      |
| `createScope`                      | mutation or action        |
| `assign`                           | mutation or action        |
| `revoke`                           | mutation or action        |
| `suspend`                          | mutation or action        |
| `resume`                           | mutation or action        |
| `leave`                            | mutation or action        |
| `transferOwnership`                | mutation or action        |
| `invite`                           | mutation or action        |
| `peekInvitation`                   | query, mutation or action |
| `acceptInvitation`                 | mutation or action        |
| `revokeInvitation`                 | mutation or action        |
| `openGrant`                        | mutation or action        |
| `closeGrant`                       | mutation or action        |
| `noteGrantSession`                 | mutation or action        |
| `listMembers`                      | query, mutation or action |
| `listInvitations`                  | query, mutation or action |
| `listGrants`                       | query, mutation or action |
| `listAudit`                        | query, mutation or action |
| `myScopes`                         | query, mutation or action |
| `myGrants`                         | query, mutation or action |
| `SystemAccess.createScope`         | mutation or action        |
| `SystemAccess.assign`              | mutation or action        |
| `SystemAccess.revoke`              | mutation or action        |
| `SystemAccess.suspend`             | mutation or action        |
| `SystemAccess.resume`              | mutation or action        |
| `SystemAccess.transferOwnership`   | mutation or action        |
| `SystemAccess.invite`              | mutation or action        |
| `SystemAccess.acceptInvitationFor` | mutation or action        |
| `SystemAccess.openGrant`           | mutation or action        |
| `SystemAccess.closeGrant`          | mutation or action        |
| `SystemAccess.deleteScope`         | mutation or action        |
| `SystemAccess.redactSubject`       | mutation or action        |
| `SystemAccess.redactEmail`         | mutation or action        |
| `SystemAccess.purgeAudit`          | mutation or action        |
| `SystemAccess.listGrants`          | query, mutation or action |
| `SystemAccess.listAudit`           | query, mutation or action |
| `SystemAccess.listAuditForSubject` | query, mutation or action |

The `ctx` types in the signatures (`QueryCtx`, `MutationCtx` and `ActionCtx`) are not exported by the package. Import them from your app's own `./_generated/server`. The real parameter types are structural ([`CallerCtx`](adapters.md#callerctx), [`ChangeCtx`](members.md#changectx), [`SystemCtx`](system.md#systemctx)), so a `ctx` you narrowed yourself works as long as it has `auth`, `runQuery` and, for changes, `runMutation`.

Call changes from mutations. They accept an action `ctx`, but in an action the check and the write run in separate transactions.

## Conventions

- Subjects, scope ids, invitation ids and grant ids are strings.
- Times (`at`, `expiresAt`, `createdAt`, `verifiedAt`) are numbers of epoch milliseconds. Durations (`durationMs`, `expiresInMs`, `freshWithin`, `olderThanMs`, `tokenLifetimeMs`) are milliseconds too.
- `Pol` is your policy's type, as `defineAccess` infers it. `K` is a scope kind of it. Role, permission and grant kind arguments are typed from the policy, so a misspelt name is a type error.
- Every error an app might act on is a `ConvexError` whose `data` is `{ code, message }`; see [Errors](errors.md). A policy or configuration mistake throws a plain `Error` when the module loads.
- Every change writes exactly one audit entry in the same mutation. A change that changes nothing (assigning a role someone already holds) writes none.

## Entry format

Each entry is a heading with the bare public name, such as `require`, `SystemAccess.assign` or `CheckResult`, followed by these parts, in this order, leaving out the ones that do not apply:

1. The signature, as you would call it.
2. The context it needs.
3. Parameters: one bullet per parameter with its type, whether it is required or what it defaults to, and what it does. Nested fields are indented bullets.
4. What it returns.
5. Errors: what it throws and when, with the message where an app might match on it.
6. Behaviour notes: audit entries, issuer locking and batching, only where the code shows it.
7. Since: the version that added it, for anything after 0.1.0.
8. An example, where one helps.
9. See also: the topic page that explains when to use it.

## Index

- [Access client](access-client.md): `defineAccess`, `Access`, `AccessConfig`, `component`, `policy`, `scope` and `caller`.
- [Policy](policy.md): `definePolicy`, `Policy`, `ScopeKindDef`, `RoleDef`, `GrantKindDef` and the type helpers.
- [Checks](checks.md): `require`, `can`, `permissions`, `verifiedCaller`, `withCaller` and their types.
- [Members](members.md): `createScope`, `assign`, `revoke`, `suspend`, `resume`, `leave`, `transferOwnership`, `listMembers`, `myScopes` and `myGrants`.
- [Invitations](invitations.md): `invite`, `peekInvitation`, `acceptInvitation`, `revokeInvitation` and `listInvitations`.
- [Grants](grants.md): `openGrant`, `closeGrant`, `noteGrantSession` and `listGrants`.
- [Audit](audit.md): `listAudit`, `AuditEntry`, `AuditAction` and `Actor`.
- [System path](system.md): `asSystem` and every `SystemAccess` method.
- [Adapters](adapters.md): `clerk`, `workos`, `valeonIdentity`, `convexAuth`, `combine` and the caller types.
- [Record-level rules](record-level.md): `withAccessRules`, `Who`, `WithRules`, `Rules` and `RLSConfig`.
- [Errors](errors.md): `accessError`, `ACCESS_ERROR_CODES` and `AccessErrorCode`.
- [Mounting](mounting.md): `convex.config` and `ComponentApi`.
- [Testing](testing.md): `register` and the default export of `@sayedhfatimi/convex-access/test`.
