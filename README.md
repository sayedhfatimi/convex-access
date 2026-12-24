<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/sayedhfatimi/convex-access/main/docs/brand/convex-access.on-dark.svg">
    <img alt="convex-access, a Valeon project" src="https://raw.githubusercontent.com/sayedhfatimi/convex-access/main/docs/brand/convex-access.svg" width="440">
  </picture>
</p>

<p align="center"><strong>Access for Convex, any sign-in.</strong></p>

<p align="center"><a href="https://www.convex.dev/components/sayedhfatimi/convex-access"><img alt="Convex Component" src="https://www.convex.dev/components/badge/sayedhfatimi/convex-access"></a> <a href="https://www.npmjs.com/package/@sayedhfatimi/convex-access"><img alt="npm" src="https://img.shields.io/npm/v/@sayedhfatimi/convex-access?logo=npm&label=npm&color=cb3837"></a></p>

# @sayedhfatimi/convex-access

<!-- START: Include on https://convex.dev/components -->

**[Docs](https://convex-access.dev)** · **[API reference](https://convex-access.dev/reference/)** · **[Live demo](https://demo.convex-access.dev)** · **[npm](https://www.npmjs.com/package/@sayedhfatimi/convex-access)** · **[Changelog](https://github.com/sayedhfatimi/convex-access/blob/main/CHANGELOG.md)**

Authorisation for [Convex](https://convex.dev): roles, memberships, invitations, time-limited grants and an audit trail, with any sign-in provider. You declare your roles and permissions in code, and every check reads the caller from `ctx.auth`, so a check can never be handed someone else's identity. Adapters for Clerk, WorkOS, Convex Auth and any OpenID Connect provider are included; another provider takes a few lines.

Authentication stays with your sign-in provider. This component decides what a signed-in person may do, and where. Swap the provider, keep the user ids, and every role, membership and grant keeps working.

Live demo: [demo.convex-access.dev](https://demo.convex-access.dev) puts two real signed-in people side by side in one workspace: invite, change roles, suspend, open a one-minute admin grant and watch it expire, with every refusal coming from the server and every change in the audit trail. Its source is [convex-access-demo](https://github.com/sayedhfatimi/convex-access-demo).

## Why convex-access

Checks:

- **The caller comes from `ctx.auth`, never from arguments.** `require`, `can` and `permissions` take no user id. Machine callers (API keys) go through one documented door, `verifiedCaller`.
- **Deny by default.** No caller, the wrong issuer, no membership, a suspended membership, an expired grant or an unknown permission all deny. The only access without a row is a baseline role you declare.
- **Typed.** Permission and role names are checked by TypeScript against your policy.
- **Reactive.** Checks run in queries, so a revoked role takes effect at once in every open client.
- **Issuer locking.** Each kind of scope lists the token issuers it accepts, so a customer account can never hold a staff role.
- **Step-up.** A check can require a recent sign-in (`freshWithin`), where the provider's token says when the user signed in: WorkOS and OpenID Connect providers that send `auth_time` do; Clerk and Convex Auth don't through Convex today.

Changes:

- **Scopes and roles.** Orgs, teams, an app-wide staff scope: as many kinds as you need, each with ranked roles and a ceiling, so nobody gives a role above their own.
- **Ownership.** One owner per scope, never removed by accident: ownership moves only by transfer.
- **Invitations.** Hashed, single-use tokens, bound to the invitee's verified email by default. The raw token is returned once; you send it.
- **Time-limited grants.** Support access and break-glass, with a reason, an expiry and a visibility to the owner.
- **Staff reach.** Optional, declared per role and per permission.
- **An audit trail.** One entry for every change, in the same mutation, with retention and erasure.
- **Record-level rules.** "Only the author edits this post", over convex-helpers' row-level security, deny by default.

## Install

```sh
bun add @sayedhfatimi/convex-access
# or: npm install @sayedhfatimi/convex-access
```

Requires `convex` `^1.51.1`. Mount the component in `convex/convex.config.ts`:

<!-- sample: condensed -->
```ts
import { defineApp } from "convex/server";
import access from "@sayedhfatimi/convex-access/convex.config.js";

const app = defineApp();
app.use(access);

export default app;
```

## Quickstart

1. Install and mount the component, as above.
2. Write `convex/access.ts`: your policy and the `access` client, with the adapter for your sign-in provider ([Your policy](https://convex-access.dev/get-started/policy/)).
3. Set up your provider: [Clerk](https://convex-access.dev/get-started/clerk/), [WorkOS](https://convex-access.dev/get-started/workos/), [Convex Auth](https://convex-access.dev/get-started/convex-auth/), [any OIDC provider](https://convex-access.dev/get-started/oidc/) or [your own](https://convex-access.dev/get-started/write-your-own/).
4. Check in your functions ([Your first check](https://convex-access.dev/get-started/first-check/)):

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

## Documentation

Everything is at [convex-access.dev](https://convex-access.dev/), and the same pages are in [`docs/`](https://github.com/sayedhfatimi/convex-access/tree/main/docs).

- [Get started](https://convex-access.dev/get-started/): install, your policy, your first check, your provider.
- [Scopes and roles](https://convex-access.dev/scopes-and-roles/): kinds, ranks, baselines and the ceiling.
- [Invitations](https://convex-access.dev/invitations/) and [grants](https://convex-access.dev/grants/): bringing people in, for good or for a while.
- [The system path](https://convex-access.dev/system-changes/): changes with no signed-in caller.
- [Security model](https://convex-access.dev/security/): what the component guarantees, what your app still does, and why not convex-authz.
- [Reference](https://convex-access.dev/reference/): every public method and type, with its signature, arguments, return value and errors.

<!-- END: Include on https://convex.dev/components -->

## Development

- `bun install`
- `bun run check` runs Biome, `tsc --noEmit` for `src` and `example/convex`, the vitest suite (`vitest run --typecheck`) and `bun run smoke:esm`.
- `bun run build` emits `dist`. `bun run smoke:esm` builds and then loads every runtime entry of `dist` with Node's own ESM loader, which needs the `.js` on every relative import.
- `bun run build:codegen` regenerates `src/component/_generated` and `example/convex/_generated`, then builds. It needs a Convex deployment, so run it against a local deployment after you change a component function. The generated files are committed, and CI relies on them instead of running codegen.
- Tests register the component with `register(t)` from `@sayedhfatimi/convex-access/test` and sign in with `t.withIdentity({ issuer, subject })`.
- Every code sample in the README and `docs/` is copied from a type-checked file in `example/convex`, and a test fails when one drifts.
- TypeScript 7.0.2, Biome for lint and format, bun for everything.

## License

Apache-2.0
