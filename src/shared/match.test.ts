import { describe, expect, it } from "vitest";
import { allows } from "./match.js";

describe("allows", () => {
  it("matches a wildcard suffix", () => {
    expect(allows(["tickets.*"], "tickets.reply")).toBe(true);
    expect(allows(["tickets.*"], "tickets.a.b")).toBe(true);
  });
  it("does not match the bare prefix", () => {
    expect(allows(["tickets.*"], "tickets")).toBe(false);
  });
  it("star matches everything", () => {
    expect(allows(["*"], "anything.at.all")).toBe(true);
  });
  it("matches exactly, never by prefix", () => {
    expect(allows(["bots.read"], "bots.read")).toBe(true);
    expect(allows(["bots.read"], "bots.readAll")).toBe(false);
  });
  it("denies on an empty list", () => {
    expect(allows([], "x")).toBe(false);
  });
  it("checks every pattern", () => {
    expect(allows(["a.b", "c.*"], "c.d")).toBe(true);
  });
});
