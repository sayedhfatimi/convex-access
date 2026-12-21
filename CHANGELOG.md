# Changelog

## Unreleased

### Added

- `valeonIdentity()`, an adapter for Valeon Identity ("Sign in with Valeon") ID tokens trusted through a `customJwt` provider, from `@sayedhfatimi/convex-access/valeon-identity`. The caller has `subject` from `sub`, `issuer`, `email` and `emailVerified`, and `verifiedAt` from `auth_time` (the sign-in time); no `sessionId`, since Valeon ID tokens carry no `sid`. It takes the same `issuers` option as the other adapters.

## 0.1.4 — 2026-12-10

### Added

- Access created by accepting an invitation links it: the grant row and `Grant` (from `listGrants`) and the membership row and `Member` (from `listMembers`) carry an optional `invitationId`, so an app can show "via invitation" and look up who sent it with `listInvitations`. `grantedBy` and `openedBy` still name the accepter, who performed the acceptance. A later `assign` removes a membership's link with `grantedBy`. The link is left out when the invitation's creator acted through a grant the owner can't see. Rows created before this version carry no link, and after `redactEmail` a link can point at an erased invitation.

## 0.1.3 — 2026-12-10

### Added

- `access.myGrants(ctx, kind?)` lists the caller's own open, unexpired grants across scopes (at most 200), whatever their visibility, so a holder can see a `hidden` grant. Each entry carries `suspended` when the caller's membership in that scope is suspended. It filters like `myScopes`: declared kinds, grant kinds that accept the caller's issuer, roles the scope kind declares. Backed by a new component query, `grants.ofSubject`, on a new `grants` index, `by_subject_open`. New exported type: `MyGrant`.
- Grant kinds take `delegate: false`, opt-in. A grant of such a kind gives no authority to hand out access: `assign` (demotion included), `resume`, `invite` and `openGrant` are decided as if the caller didn't hold it. Removing access, lists and ordinary checks are unchanged, and staff reach still applies. `definePolicy` rejects a `delegate` that isn't a boolean.

### Changed

- The component's `members.list` query declares its return type (`paginationResultValidator`), so the generated `ComponentApi` types its result instead of `any`. `listMembers` returns the same `PaginationResult<Member>` as before.
- The component's `memberships` table gains an index, `by_subject_owner`. `SystemAccess.redactSubject` uses it to find the scopes the subject owns. Convex builds the index when the new version deploys.

### Fixed

- Clerk docs: step-up (`freshWithin`) is unavailable on Clerk, and every check on a Clerk caller fails closed with `REVERIFY`. The docs said Clerk's session token made it work; a live check found that Convex's `getUserIdentity()` drops the token's `fva` array claim, and a JWT template can't carry `fva` at all. The Clerk page, the capabilities table, the security and ownership pages, the `clerk()` reference and its JSDoc now say so, and the Clerk page points to doing step-up outside convex-access, such as with Clerk's own reverification. `clerk()` is unchanged: it still reads `fva` when present, so step-up starts working if Convex passes array claims through.
- `permissions()` reported the first source held, so a member who also held a higher-ranked grant saw `via: "membership"` and their own role. It now reports the source `require` would: the highest-ranked of the caller's own sources (membership, grant, baseline), ties in that order, and reach only when there is no own source. `Permissions` gains `expiresAt` when `via` is `"grant"`. Who passes a check doesn't change.

## 0.1.2 — 2026-12-09

Documentation only; no change to the component's API or behaviour.

### Fixed

- The `clerk()` reference's `tokenLifetimeMs` row ends its default with a full stop, so the docs site renders it as a parameter row.

## 0.1.1 — 2026-12-09

Documentation only; no change to the component's API or behaviour.

### Changed

- The README links the live demo at [demo.convex-access.dev](https://demo.convex-access.dev), in the links row and in a short paragraph.

## 0.1.0 — 2026-12-09

The first release.

### Added

- A Convex component, `access`, that keeps scopes, memberships, time-limited grants, single-use invitations and an audit trail, and enforces the rules that need no policy: one owner per owned scope, nothing that removes the last owner, one audit entry per change, exact grant expiry.
- A typed policy declared in code (`definePolicy`, `defineAccess`): scope kinds, roles with ranks, permissions and wildcards, owner-only permissions, signed-in and anonymous baselines, grant kinds with their own issuers and maximum durations, and staff reach into customer scopes. Permission typos are type errors; a bad policy throws at load.
- Checks that derive the caller from `ctx`: `require`, `can`, `permissions`, `caller`, with issuer locking per scope kind, `atLeast` rank checks and `freshWithin` step-up.
- Actor-checked changes with rank ceilings (inclusive or strict): create a scope, assign, revoke, suspend, resume, leave, transfer ownership, invite, accept, revoke invitations, open and close grants, and lists with owner and admin views.
- `asSystem(name, reason)` for internal functions, crons and webhooks, including accepting an invitation for a webhook-verified subject, deleting a scope, erasing a subject or an email address, and purging old audit entries.
- `verifiedCaller` and `withCaller` for machine credentials your server verified.
- Adapters for Clerk (`fva` step-up, `tokenLifetimeMs`), WorkOS and Convex Auth 2.x, each with an optional `issuers` filter, and `combine`.
- `withAccessRules` for record-level rules over convex-helpers' row-level security, deny by default per operation.
- `register` for apps' convex-test suites.
- Docs with type-checked samples and an API reference.

### Fixed before release (live tests)

- `defineAccess` and the adapters' `issuers` option reject an issuer that an unset or blank environment variable left behind (`undefined/oauth`, `https://`, `/oauth`, an `undefined` entry), naming the scope kind, grant kind or adapter. Such an issuer used to pass validation and then silently deny everyone.
- Clerk docs: the `convex` JWT template must carry `email_verified`, and step-up (`freshWithin`) needs Clerk's session token, because a JWT template can't carry `fva`. WorkOS docs: a default AuthKit access token has no email claims, so email invitations need the environment's JWT template.
