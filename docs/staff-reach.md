# Staff reach

This page explains staff reach: letting your staff act inside customer scopes without a membership there. It is off unless you declare it.

## Off unless declared

Without reach, staff enter a customer's scope only by a [grant](grants.md) (support access, break-glass) or through [the system path](system-changes.md). That is the right default for an app whose rule is "no standing staff access".

To turn it on, a role of your staff kind lists, per customer kind, the exact permissions it reaches with. In the example policy from [Your policy](get-started/policy.md), `support` may read every org's members and projects:

```ts
    // Your staff: one app-wide scope, signed in through the staff Clerk app.
    platform: {
      issuers: ["https://clerk.staff.example.com"],
      singleton: true,
      permissions: ["tickets.read", "tickets.reply", "users.read"],
      roles: {
        super_admin: { rank: 3, can: ["*"] },
        support: {
          rank: 2,
          can: ["tickets.*", "users.read"],
          // Staff reach: support may read every org's members and projects.
          reach: { org: ["members.read", "projects.read"] },
        },
        readonly: { rank: 1, can: ["users.read"] },
      },
    },
```

The staff kind is the singleton kind named by the policy's `reachFrom`, `"platform"` by default. Reach lists exact permission names of the target kind: no wildcards.

## How it behaves

- **Only staff sign-ins.** Reach is checked against the staff kind's issuers, so a customer account with the same subject gets nothing from it.
- **Any scope of the kind.** Reach applies to every scope of the target kind, including ones the staff member has never joined.
- **Never `atLeast`.** A reaching staff member passes permission checks only. `{ atLeast: role }` never passes through reach.
- **Last in line.** When a staff member also holds a membership or grant in the scope that passes, that is used, and reach is not.
- **Audited distinctly.** A change made through reach records the actor as `{ type: "reach", subject, issuer, platformRole }`, so the scope's owner sees that staff acted, and who.

```ts
/** Support staff read any org's members through reach; no membership needed. */
export const supportOrgMembers = query({
  args: { orgId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { orgId, paginationOpts }) => {
    const org = access.scope("org", orgId);
    const { via } = await access.require(ctx, org, "members.read");
    const members = await access.listMembers(ctx, org, paginationOpts);
    return { via, members };
  },
});
```

## Reach and the ceiling

For the ceiling, a reaching staff member counts as just above the kind's top role and below the owner. So a reach role that lists `members.manage` can assign and revoke every role, the top role included, but never touch the owner flag.

If staff should not be able to make someone an admin, leave `members.manage` out of reach. Give read permissions, and use a grant or the system path for changes.

## Next steps

- [Grants](grants.md): access for a while, with a reason.
- [Policy reference](reference/policy.md#roledef): the `reach` field.
