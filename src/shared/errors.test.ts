import { ConvexError } from "convex/values";
import { expect, it } from "vitest";
import { accessError } from "./errors.js";

it("builds a ConvexError with code and message", () => {
  const e = accessError("FORBIDDEN", "x");
  expect(e).toBeInstanceOf(ConvexError);
  expect(e.data.code).toBe("FORBIDDEN");
  expect(e.data.message).toBe("x");
});
