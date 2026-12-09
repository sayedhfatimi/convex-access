import { expect, it } from "vitest";
import { normalizeEmail } from "./email.js";

it("trims and lowercases", () => {
  expect(normalizeEmail(" Ana@Example.COM ")).toBe("ana@example.com");
});
