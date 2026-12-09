/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { register } from "../../src/test.js";
import { api } from "./_generated/api.js";
import schema from "./schema.js";

test("a component ConvexError reaches the app with its code", async () => {
  const t = convexTest(schema, import.meta.glob("./**/*.*s"));
  register(t);
  await t.mutation(api.errorProbe.seed, {});
  const error = await t.mutation(api.errorProbe.revokeOwner, {}).then(
    () => undefined,
    (e: { data?: { code?: string } }) => e,
  );
  expect(error?.data?.code).toBe("CONFLICT");
});
