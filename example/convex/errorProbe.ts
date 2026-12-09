import { components } from "./_generated/api";
import { mutation } from "./_generated/server";

/** Tries to revoke the owner, so the component's CONFLICT reaches the app. */
export const revokeOwner = mutation({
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
export const seed = mutation({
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
