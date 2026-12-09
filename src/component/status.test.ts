import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api.js";
import schema from "./schema.js";

test('ping returns "ok"', async () => {
  const t = convexTest(schema, import.meta.glob("./**/*.*s"));
  expect(await t.query(api.status.ping, {})).toBe("ok");
});
