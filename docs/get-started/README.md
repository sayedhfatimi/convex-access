# Get started

This page installs the component and mounts it in your Convex app.

## Install

```sh
bun add @sayedhfatimi/convex-access
# or: npm install @sayedhfatimi/convex-access
```

Requires `convex` `^1.51.1`. The package also brings `convex-helpers`, which the record-level rules build on. Mount the component in `convex/convex.config.ts`:

<!-- sample: condensed -->
```ts
import { defineApp } from "convex/server";
import access from "@sayedhfatimi/convex-access/convex.config.js";

const app = defineApp();
app.use(access);

export default app;
```

The component is mounted as `components.access`. Run `npx convex dev` once so `components.access` appears in your generated `api` file.

The package has these entry points:

- `@sayedhfatimi/convex-access`: `defineAccess`, `definePolicy` and the types.
- `@sayedhfatimi/convex-access/clerk`, `/workos`, `/valeon-identity` and `/convex-auth`: the adapters.
- `@sayedhfatimi/convex-access/rls`: record-level rules.
- `@sayedhfatimi/convex-access/test`: `register`, for tests with `convex-test`.

## Next steps

- [Your policy](policy.md): write `convex/access.ts`.
- [Your first check](first-check.md): guard a query and a mutation.
- Set up your sign-in provider: [Clerk](clerk.md), [WorkOS](workos.md), [Valeon Identity](valeon-identity.md), [Convex Auth](convex-auth.md) or [your own](write-your-own.md).
- [Security model](../security.md): what the component guarantees, and what your app still does.
