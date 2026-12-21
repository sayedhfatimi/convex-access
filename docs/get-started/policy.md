# Your policy

This page writes `convex/access.ts`: your scope kinds, roles and permissions, and the `access` client every function checks through.

## The file

The imports, with the package's own paths:

<!-- sample: condensed -->
```ts
import { defineAccess, definePolicy } from "@sayedhfatimi/convex-access";
import { clerk } from "@sayedhfatimi/convex-access/clerk";
import { components } from "./_generated/api";
```

The policy and the client. This example has staff, customer organisations and API keys:

```ts
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const policy = definePolicy({
  scopes: {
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
    // Your customers' organisations, each with one owner.
    org: {
      issuers: ["https://clerk.example.com"],
      permissions: [
        "members.manage",
        "members.read",
        "members.invite",
        "grants.open",
        "projects.read",
        "projects.write",
        "org.delete",
      ],
      owner: { ownerCan: ["org.delete"] },
      roles: {
        admin: { rank: 3, can: ["members.*", "grants.open", "projects.*"] },
        editor: { rank: 2, can: ["projects.*", "members.read"] },
        viewer: { rank: 1, can: ["projects.read"] },
      },
    },
    // Machine callers: API keys your app verifies itself.
    feed: {
      issuers: ["app:apikey"],
      permissions: ["events.read", "events.write"],
      roles: {
        writer: { rank: 2, can: ["events.*"] },
        reader: { rank: 1, can: ["events.read"] },
      },
    },
  },
  grants: {
    // Support access a customer gives your staff.
    support: {
      issuers: ["https://clerk.staff.example.com"],
      maxDurationMs: 7 * DAY,
    },
    // Break-glass: the owner is told once it closes.
    breakglass: {
      issuers: ["https://clerk.staff.example.com"],
      visibility: "afterClose",
      maxDurationMs: 4 * HOUR,
    },
  },
});

export const access = defineAccess(components.access, {
  ...policy,
  adapter: clerk(),
});
```

The policy is plain data, checked twice. TypeScript rejects a permission, role or reach entry the policy does not declare. `defineAccess` checks the rest when the module loads (ranks, issuers, grant durations) and throws `convex-access policy: ...` naming the problem.

## Scope kinds

A scope is where a role is held: one org, one team, or the whole app. A scope kind is the template for those scopes. Each kind has:

- `issuers`: the token issuers it accepts. A caller whose issuer is not listed holds nothing in the kind, whatever rows exist. Use your provider's issuer URL; a trailing slash is ignored. If you build it from an environment variable, `defineAccess` throws when the variable is unset on the deployment, rather than letting an issuer like `undefined/oauth` deny everyone.
- `permissions`: the kind's vocabulary. Every other name in the kind must be one of these.
- `roles`: each with a `rank` and the permissions it `can` use. A pattern is an exact name, `"projects.*"` or `"*"`.
- `owner` (optional): makes the kind owned. Each scope then has exactly one owner, who also holds `ownerCan`. See [Ownership](../ownership.md).
- `singleton` (optional): the kind has one scope, with the id `"default"`. Use it for your staff scope or for a one-tenant app.

More fields (`signedIn`, `anonymous`, `ceiling`, `adminPermissions`) are on [Scopes and roles](../scopes-and-roles.md).

## Grant kinds

`grants` declares the kinds of time-limited access you use: support access, break-glass, or your own. Each sets the longest a grant may last, who sees it, and which issuers may hold it. Here both grant kinds accept the staff issuer, so a staff sign-in can hold a grant in a customer's org without a customer account. See [Grants](../grants.md).

## The client

`defineAccess(components.access, { ...policy, adapter })` builds the client. The adapter reads the caller from `ctx.auth`: `clerk()`, `workos()`, `valeonIdentity()`, `convexAuth()` or your own. Export `access` and import it wherever you check.

If your memberships should be keyed by your own user ids rather than the provider's, add `resolveSubject`; see [Moving between providers](../providers/moving-between-providers.md).

## Next steps

- [Your first check](first-check.md).
- [Clerk set-up](clerk.md) for the issuer URLs and the JWT template.
