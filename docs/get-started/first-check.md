# Your first check

This page guards a query and a mutation with `access.require`, and shows `can` and `permissions` for the UI.

## Require a permission

`access.require(ctx, scope, permission)` throws unless the caller holds the permission in the scope. The caller comes from `ctx.auth`, through your adapter: you never pass a user id.

```ts
/** The projects of an org, for anyone who may read them there. */
export const listProjects = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    await access.require(ctx, access.scope("org", orgId), "projects.read");
    return await ctx.db
      .query("projects")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .collect();
  },
});
```

`require` also returns who the caller is. Use its `subject` for anything you store about them, never an argument:

```ts
/** Create a project; the owner is the caller, never an argument. */
export const createProject = mutation({
  args: { orgId: v.string(), name: v.string() },
  handler: async (ctx, { orgId, name }) => {
    const { subject } = await access.require(
      ctx,
      access.scope("org", orgId),
      "projects.write",
    );
    return await ctx.db.insert("projects", {
      orgId,
      name,
      ownerId: subject ?? "",
    });
  },
});
```

`require` returns a `CheckResult`: `subject`, `role`, `isOwner`, `via` (how access was given: `"membership"`, `"grant"`, `"baseline"` or `"reach"`) and, for a grant, `grantId`.

## What a denial looks like

A denial is a `ConvexError` whose `data.code` says why, in broad terms:

- `UNAUTHENTICATED`: no caller. The user is signed out, or `resolveSubject` found no user.
- `REVERIFY`: the check asked for a recent sign-in (`freshWithin`) and the caller's is too old, or unknown.
- `FORBIDDEN`: anything else. The message is always `Not allowed`, so it never says whether the issuer, the role or the scope was wrong.

On the client, read `error.data.code` from the `ConvexError` to send the user to sign in, to re-verify, or to show "not allowed".

## Booleans and UI gating

`access.can` takes the same arguments and returns `true` or `false`. It never throws a denial:

```ts
/** A boolean check: `can` never throws a denial. */
export const canEditProjects = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.can(ctx, access.scope("org", orgId), "projects.write"),
});
```

`access.permissions` returns the caller's role, owner flag and every permission they hold in the scope, or `null`. Use it to show and hide buttons; check again on the server when the button is pressed.

```ts
/** What the caller may do in an org, for showing and hiding buttons. */
export const myOrgPermissions = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.permissions(ctx, access.scope("org", orgId)),
});
```

## A minimum role

A check can ask for a minimum role instead of a permission: `{ atLeast: "support" }`. The owner of an owned scope passes any `atLeast`. This turns an old `requireAdminRole(ctx, minRole)` into a thin wrapper:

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

/** Support tickets, for staff at `support` or above. */
export const tickets = query({
  args: {},
  handler: async (ctx) => {
    const { role } = await requireStaff(ctx, "support");
    return { role, tickets: [] };
  },
});
```

## Which contexts

Checks work in queries, mutations, actions and HTTP actions. A check in a query is reactive: when a role is revoked, every open query that checked it re-runs and denies.

Call changes (`assign`, `invite` and the rest) from mutations. They work from actions too, but there the check and the write run in separate transactions.

## Next steps

- Set up your provider: [Clerk](clerk.md), [WorkOS](workos.md), [Valeon Identity](valeon-identity.md), [Convex Auth](convex-auth.md) or [your own](write-your-own.md).
- [Scopes and roles](../scopes-and-roles.md): ranks, baselines and the ceiling.
- [Checks reference](../reference/checks.md#require): every option of `require`, `can` and `permissions`.
