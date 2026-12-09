# Scopes and roles

This page explains scope kinds, roles and ranks, baseline roles and the assignment ceiling.

## Scopes

A scope is where a role is held: an org, a team, a project, or the whole app. Scopes are flat: a role in one scope says nothing about any other. Build a reference with `access.scope(kind, id)`. A singleton kind has one scope, `"default"`, so `access.scope("platform")` needs no id.

A scope exists explicitly. Create one with [`createScope`](reference/members.md#createscope) (the caller joins it) or, for a singleton or on a customer's behalf, through [the system path](system-changes.md). A scope that was never created has no members and no grants, so only a baseline role or [staff reach](staff-reach.md) can pass a check in it.

## Roles, ranks and permissions

Each role has a `rank` (a positive whole number) and the permissions it `can` use. Patterns are exact names, `"resource.*"` (any permission starting `resource.`) or `"*"` (every permission of the kind).

Ranks order roles for two things:

- `{ atLeast: role }` checks pass for that role or any role ranked at or above it. The owner passes any `atLeast`.
- The ceiling decides which roles a member may give (below).

Ranks may tie. Two roles of rank 2 are equal for both purposes.

A member holds one role per scope. A caller may also hold time-limited [grants](grants.md) in the same scope; a check passes if any of them gives the permission.

## Baseline roles

A kind may declare roles held with no membership row:

- `signedIn: "<role>"`: any caller whose issuer the kind accepts.
- `anonymous: "<role>"`: a request with no caller.

Neither exists unless you declare it, so deny by default still holds: the default is what you wrote down. Use them for readers of a public site, or for every user of a one-tenant app.

## The ceiling

When a member assigns, changes or removes a role, the rank of the role they act from caps what they may touch:

- `ceiling: "inclusive"` (the default): roles at or below their own rank.
- `ceiling: "strict"`: roles strictly below their own rank.

The cap applies to the new role and to the target's current role. Nobody changes their own membership (`leave` is the way out), and nobody but the owner path touches the owner. The owner counts as above every role.

## Which permission each change needs

The built-in changes check these permissions in the scope, unless the kind's `adminPermissions` names others:

| Change                                                         | Default permission |
| -------------------------------------------------------------- | ------------------ |
| `assign`, `revoke`, `suspend`, `resume`                        | `members.manage`   |
| `invite`, `revokeInvitation`, `listInvitations`                | `members.invite`   |
| `openGrant`, `closeGrant` (by someone else), grant invitations | `grants.open`      |
| `listMembers`                                                  | `members.read`     |
| `listAudit`                                                    | `audit.read`       |

A kind that never declares one of these permissions simply has nobody who can make that change, except through [the system path](system-changes.md).

## Suspension

`suspend` keeps a member's row and makes them fail every check in the scope; `resume` lifts it. Both are audited. The owner can't be suspended.

## A minimum role as a helper

```ts
type StaffRole = "super_admin" | "support" | "readonly";

/** Your old `requireAdminRole(ctx, minRole)`, as a thin wrapper. */
export async function requireStaff(
  ctx: QueryCtx | MutationCtx,
  minRole: StaffRole,
) {
  return await access.require(ctx, access.scope("platform"), {
    atLeast: minRole,
  });
}
```

## Next steps

- [Ownership](ownership.md).
- [Staff reach](staff-reach.md): staff roles that act in customer scopes.
- [Policy reference](reference/policy.md#scopekinddef): every field of a scope kind.
