/**
 * Runtime probes. Every function here is INTERNAL; run them with
 * `bunx convex run probes:<name>` against a local backend.
 */

import { newToken } from "../../src/shared/token.js";
import { internalMutation, internalQuery } from "./_generated/server.js";

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

const sha256Hex = async (text: string) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/** (a) Tokens differ across invocations. */
export const tokenProbe = internalMutation({
  args: {},
  handler: async () => {
    const [a, b] = [newToken(), newToken()];
    return { token: a, second: b, length: a.length };
  },
});

/** (b) SHA-256 in a query. */
export const hashQuery = internalQuery({
  args: {},
  handler: async () => await sha256Hex("abc"),
});

/** (b) SHA-256 in a mutation. */
export const hashMutation = internalMutation({
  args: {},
  handler: async () => await sha256Hex("abc"),
});

/** (c) Claims the identity carries, as seen by a query. */
export const identityProbe = internalQuery({
  args: {},
  handler: async (ctx) => await ctx.auth.getUserIdentity(),
});
