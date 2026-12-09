# Mounting

How the component is mounted in your Convex app, and the type that describes its API.

## `convex.config`

```ts
import { defineComponent } from "convex/server";

const component = defineComponent("access");

export default component;
```

The component definition, the default export of `@sayedhfatimi/convex-access/convex.config` (also importable as `@sayedhfatimi/convex-access/convex.config.js`). Mount it in your app's `convex/convex.config.ts` with `app.use(access)`, where `access` is the imported default export and `app` comes from `defineApp()`.

**Parameters:** the second argument of `app.use`.

- `name` (`string`), optional. The name the component is mounted under. It decides the key under `components` in your generated `api` file. Without it the component keeps its own name, `"access"`, so it is `components.access`.

**Behaviour:**

- `components.<name>` is the `component` you pass to [`defineAccess`](access-client.md#defineaccess), and `<name>` is the `name` you pass to [`register`](testing.md#register) in tests.
- The component has no child components and no HTTP routes. It schedules one job per grant, which closes it at its expiry.

**See also:** [Get started](../get-started/README.md), [`ComponentApi`](#componentapi).

## `ComponentApi`

The type of the mounted component's API, imported as `import type { ComponentApi } from "@sayedhfatimi/convex-access/_generated/component.js"`. It is the type of the first argument of [`defineAccess`](access-client.md#defineaccess). `components.<name>` from your generated `api` file has this shape.

- It takes an optional type parameter `Name extends string | undefined`, defaulting to `string | undefined`. Plain `ComponentApi` is what `defineAccess` expects.
- The component's functions are internal, trust whatever actor they are given, and can change in any release: go through the `Access` client, not `components.<name>`.

**See also:** [`component`](access-client.md#component).
