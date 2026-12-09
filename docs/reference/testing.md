# Testing

The test helper, imported from `@sayedhfatimi/convex-access/test`, for tests that use [`convex-test`](https://www.npmjs.com/package/convex-test). The export points at the package's TypeScript source, which uses `import.meta.glob`, so run it under Vitest or another bundler that supports that.

## `register`

```ts
export function register(
  t: TestConvex<SchemaDefinition<GenericSchema, boolean>>,
  name: string = "access",
) {
```

Register the component in a `convex-test` instance. It needs no Convex `ctx`; call it once per test instance.

**Parameters:**

- `t` (`TestConvex<SchemaDefinition<GenericSchema, boolean>>`), required. The test instance, from calling `convexTest`.
- `name` (`string`), default `"access"`. The name the component is mounted under. It must be the `name` used in `app.use`; leave it out when the app mounts the component without one.

**Returns:** a `ComponentApi`, the component api, as `components.access` is in your app.

**Behaviour:**

- Sign in as a test user with `t.withIdentity({ issuer, subject })`; the issuer must be one your policy accepts. Your adapter reads that identity as it would a real token.
- A grant's expiry is a scheduled job. Use Vitest's fake timers to move past it.

**Example:**

```ts
import { register } from "@sayedhfatimi/convex-access/test";
import { defineSchema } from "convex/server";
import { convexTest } from "convex-test";
import { expect, test } from "vitest";

const modules = import.meta.glob(["./**/*.*s", "!./**/*.test.ts"]);

test("register mounts the component in a convex-test instance", () => {
  const t = convexTest(defineSchema({}), modules);
  const component = register(t);
  expect(component).toBeDefined();
});
```

**See also:** [`convex.config`](mounting.md#convexconfig), [`ComponentApi`](mounting.md#componentapi).

## `default`

```ts
export default { register, schema, modules };
```

The default export of `@sayedhfatimi/convex-access/test`, an object with three members.

- `register`: the function described under [`register`](#register).
- `schema`: the component's schema definition.
- `modules`: the component's function modules, the result of `import.meta.glob("./component/**/*.ts")` in the package source.

`schema` and `modules` are what `register` passes to `registerComponent`. Use them when you register the component yourself.

**See also:** [`register`](#register).
