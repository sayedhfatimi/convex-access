import { describe, expect, it } from "vitest";
import { newToken, sha256Hex } from "./token.js";

describe("newToken", () => {
  it("is 43 base64url characters", () => {
    expect(newToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
  it("differs between calls", () => {
    expect(newToken()).not.toBe(newToken());
  });
});

describe("sha256Hex", () => {
  it("hashes abc", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
  it("hashes the empty string as 64 lowercase hex", async () => {
    expect(await sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });
});
