import type { Adapter } from "./types.js";

/** Tries each adapter in order and returns the first caller found. */
export function combine(...adapters: Adapter[]): Adapter {
  return async (ctx) => {
    for (const adapter of adapters) {
      const caller = await adapter(ctx);
      if (caller) return caller;
    }
    return null;
  };
}
