# Ownership

This page explains owned scopes: one owner per scope, transfers, and step-up for sensitive actions.

## One owner

A kind with `owner: { ownerCan: [...] }` is owned. Every scope of it has exactly one owner, from the moment it is created:

```ts
/**
 * Create an org; the caller becomes its owner, with the admin role. The
 * scope id is the new row's id, minted here: never let a client choose the
 * id of a scope it will own.
 */
export const createOrg = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const orgId = await ctx.db.insert("orgs", { name });
    await access.createScope(ctx, access.scope("org", orgId), {
      ownerRole: "admin",
    });
    return orgId;
  },
});
```

The org's id comes from your own `orgs` table, never from the client: whoever creates a scope owns it, so a client that picks the id could claim one meant for someone else. See [Security model](security.md#what-your-app-must-still-do).

Ownership is a flag on a membership, not a role. The owner keeps their role (`admin` here) and also holds the kind's `ownerCan` permissions, which no role can give. For the ceiling the owner counts as above every role, so nobody else can change, suspend or remove them.

## Transfers

The owner flag moves only by transfer, to someone who is already a member and not suspended. Both people keep their roles. Only the owner can transfer; staff reach never can.

```ts
/** Hand the org to another member: owner only, signed in in the last 10 minutes. */
export const transferOrg = mutation({
  args: { orgId: v.string(), to: v.string() },
  handler: async (ctx, { orgId, to }) =>
    await access.transferOwnership(ctx, access.scope("org", orgId), to, {
      freshWithin: 10 * 60 * 1000,
    }),
});
```

`freshWithin` makes the transfer refuse with `REVERIFY` unless the owner signed in or re-verified within the window. Whether your provider can supply that time is on its set-up page: [Clerk](get-started/clerk.md#step-up-unavailable-on-clerk) (unavailable today: always `REVERIFY`), [WorkOS](get-started/workos.md#verifiedat-is-the-sign-in-time), [Valeon Identity](get-started/valeon-identity.md#verifiedat-is-the-sign-in-time), [Convex Auth](get-started/convex-auth.md#what-it-cant-do).

When the owner is gone (left the company, lost their account), recover the scope with a transfer through [the system path](system-changes.md). Recovery is always a transfer, never a removal of the last owner.

## Leaving

Members leave with `leave`. The owner can't: transfer first.

```ts
/** The caller leaves the org. The owner can't: transfer first. */
export const leaveOrg = mutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.leave(ctx, access.scope("org", orgId)),
});
```

## Owner-only actions

Put the actions only the owner may take in `ownerCan`, and check them like any permission. Add `freshWithin` for the dangerous ones:

```ts
/**
 * The owner deletes the org. The app checks the owner first, then runs the
 * system path inside the signed-in call, opted in with `allowSignedIn`.
 */
export const deleteOrg = mutation({
  args: { orgId: v.id("orgs") },
  handler: async (ctx, { orgId }) => {
    const org = access.scope("org", orgId);
    await access.require(ctx, org, "org.delete", { freshWithin: 10 * 60_000 });
    // The org row goes first. Its id is never reused, so no new org can
    // take over what is left while the deletion runs.
    await ctx.db.delete(orgId);
    const more = await deleteOrgBatch(
      ctx,
      orgId,
      access.asSystem("org-delete", "the owner deleted the org", {
        allowSignedIn: true,
      }),
    );
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.finishDelete, {
        orgId,
      });
    }
    return null;
  },
});
```

`deleteScope` belongs to the system path, so this mutation checks the owner first and then opts in with `allowSignedIn`; see [The system path](system-changes.md#inside-a-signed-in-call), which also shows `deleteOrgBatch`. It deletes your own rows for the org before the scope, so nothing of the org outlives it.

## Next steps

- [Invitations](invitations.md): bringing members in.
- [Members reference](reference/members.md#transferownership).
