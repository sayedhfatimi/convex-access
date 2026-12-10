# Grants

This page explains time-limited grants: support access, break-glass, and what the scope's owner sees.

## What a grant is

A grant gives a subject a role in a scope for a while. It has a grant kind, a reason and an expiry, and opening, closing, expiring and first use are all audited. Grant kinds are declared in the policy's `grants`:

- `maxDurationMs`: the longest a grant of this kind may last.
- `issuers`: who may hold one. The default is the scope kind's issuers; list your staff issuer to let staff hold grants in customer scopes.
- `visibility`: what the scope's owner sees (below).

A grant expires on its own: a check denies it from `expiresAt` onwards, and a scheduled job closes it with a `grant.expired` entry. No grant expires without an entry; invitation expiry is derivable from `invitation.created`'s `expiresAt`.

## Opening and closing

A customer usually opens support access by [invitation](invitations.md#invitations-that-open-a-grant), so the grant reaches a named person. A holder of the grants permission can also open one directly:

```ts
/** An org admin opens a grant for someone directly. */
export const openGrant = mutation({
  args: { orgId: v.string(), subject: v.string(), reason: v.string() },
  handler: async (ctx, { orgId, subject, reason }) =>
    await access.openGrant(ctx, access.scope("org", orgId), {
      subject,
      role: "viewer",
      kind: "support",
      reason,
      durationMs: DAY,
    }),
});
```

The grant's holder can close it early, as can anyone holding the grants permission with the grant's role within their ceiling:

```ts
/** End a grant early: its holder, or anyone holding the grants permission. */
export const closeGrant = mutation({
  args: { orgId: v.string(), grantId: v.string() },
  handler: async (ctx, { orgId, grantId }) =>
    await access.closeGrant(ctx, access.scope("org", orgId), grantId),
});
```

A grant ends, but what its holder did with it may not. A grant whose role holds `members.manage` or `members.invite` lets its holder create memberships, and those outlive the grant: a support engineer could invite a colleague, or themselves under another sign-in, and keep access after the grant closes. Give grant kinds roles without the member permissions unless you mean that, or declare the grant kind `delegate: false` (below).

Break-glass is usually opened by your own staff tooling, through the system path, with the incident as the reason:

```ts
/** Break-glass, opened from your staff tooling's internal function. */
export const openBreakglass = internalMutation({
  args: { orgId: v.string(), staffSubject: v.string(), incident: v.string() },
  handler: async (ctx, { orgId, staffSubject, incident }) =>
    await access
      .asSystem("breakglass", `Incident ${incident}`)
      .openGrant(ctx, access.scope("org", orgId), {
        subject: staffSubject,
        role: "admin",
        kind: "breakglass",
        durationMs: HOUR,
      }),
});
```

## Grants that can't hand out access

A temporary admin can still hand out lasting access. Acting under the grant alone, they invite or assign a second account of their own as a lasting admin, and that account assigns them back once the grant closes. The component can't tell a second account from a colleague, so refusing self-assignment doesn't stop it.

Declare the grant kind `delegate: false` to close that. A grant of such a kind gives no authority to hand out access: `assign` (demotion included), `resume`, `invite` (and the grants check an invitation carrying a grant makes) and `openGrant` are decided as if the caller didn't hold it. A caller whose only passing source is that grant gets `FORBIDDEN`. A caller who also passes through a membership, the owner flag, a baseline or another grant goes ahead, acting as that source: the ceiling and the audit entry come from it, so the grant can't raise what they may give either. Staff reach still applies, and the change is made as a reach actor.

Everything else is unchanged. The grant still gives its role's permissions to `require`, `can` and `permissions`, and its holder may still remove access: `revoke`, `suspend`, `revokeInvitation` and `closeGrant` work through it, as do the lists. The system path is unaffected, and `transferOwnership` needs the owner flag, which no grant gives. The flag is opt-in: a grant kind without it delegates as before.

## Visibility

Each grant kind sets what the scope's owner sees, in `listGrants` and `listAudit`:

- `"visible"` (the default): the owner sees the grant at once. Support access.
- `"afterClose"`: the owner sees it once it is closed or expired. Break-glass, told afterwards.
- `"hidden"`: the owner never sees it. For a grant the law forbids disclosing.

This is the owner's view, and it is the view of everyone on the scope's side: a caller whose access to the list comes from a membership role, the owner flag or a baseline of the scope gets it too, so the owner can't see a hidden grant by giving someone a role that lists grants. Only your platform's side sees everything: staff reach, and a grant whose grant kind declares `issuers` the scope kind accepts none of (such as a `support` kind for your staff issuer). A grant of a kind with no `issuers`, which defaults to the scope kind's, or with an issuer the scope kind accepts, can be held by a customer account, so it is the scope side and gets the owner view: otherwise a scope admin could open one for a second account of their own and read hidden grants through it. The grants (or audit) permission decides whether a caller may list at all; the owner gets the owner view even without it. Invitations that carry a grant follow the same rule in `listInvitations`. Changes made by someone acting through a grant are stamped with it, so a break-glass holder's changes stay out of the owner's view of the audit trail until the grant closes. An invitation keeps the grant its creator acted through, so it stays out of the owner's `listInvitations`, and its acceptance out of the audit trail, for as long as that grant would.

Visibility never hides a grant from the person holding it. [`myGrants`](reference/members.md#mygrants) lists the caller's own open grants across every scope, hidden ones included, with each one's `expiresAt`. [`permissions`](reference/checks.md#permissions) reports a grant that outranks the caller's membership as `via: "grant"`, with its `expiresAt`, so the UI can show a countdown.

```ts
/** The org's grants; the owner sees the owner view. */
export const orgGrants = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.listGrants(ctx, access.scope("org", orgId)),
});
```

## Tag your own log

The audit trail records access changes, not what someone did with their access. Your app keeps its own log of actions; tag each entry with the grant behind it, so the two join:

```ts
/** Rename a project, tagging your own log with the grant behind the access. */
export const renameProject = mutation({
  args: { projectId: v.id("projects"), name: v.string() },
  handler: async (ctx, { projectId, name }) => {
    const project = await ctx.db.get(projectId);
    if (!project) throw new Error("No such project");
    const result = await access.require(
      ctx,
      access.scope("org", project.orgId),
      "projects.write",
    );
    // The first time a grant holder acts in a session, this writes one
    // `grant.sessionOpened` audit entry.
    await access.noteGrantSession(ctx, result);
    await ctx.db.patch(projectId, { name });
    await ctx.db.insert("activity", {
      orgId: project.orgId,
      subject: result.subject ?? "",
      action: "project.renamed",
      grantId: result.grantId,
    });
    return null;
  },
});
```

`noteGrantSession` writes one `grant.sessionOpened` entry the first time a grant holder acts in a session (by the token's session id). Queries can't write, so call it from a mutation the client fires when the holder first acts. It returns `false` and writes nothing when access did not come from a grant.

## Next steps

- [Staff reach](staff-reach.md): standing staff access, if you want it instead.
- [Grants reference](reference/grants.md#opengrant).
