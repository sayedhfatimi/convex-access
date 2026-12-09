import { components } from "./_generated/api.js";
import { internalMutation } from "./_generated/server.js";

/**
 * Tries to revoke the owner, so the component's CONFLICT reaches the app.
 * Internal: it acts as the system, with no caller.
 */
export const revokeOwner = internalMutation({
  args: {},
  handler: async (ctx) => {
    await ctx.runMutation(components.access.members.revoke, {
      kind: "org",
      scopeId: "acme",
      subject: "alice",
      actor: { type: "system", name: "probe" },
    });
  },
});

/** Creates the probe scope with its owner. */
export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    await ctx.runMutation(components.access.scopes.create, {
      kind: "org",
      scopeId: "acme",
      owner: { subject: "alice", role: "admin" },
      actor: { type: "system", name: "probe" },
    });
  },
});
