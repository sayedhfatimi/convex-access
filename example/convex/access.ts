import { clerk } from "../../src/adapters/clerk.js";
import { defineAccess, definePolicy } from "../../src/client/index.js";
import { components, internal } from "./_generated/api.js";
import { type DatabaseReader, internalMutation } from "./_generated/server.js";

const DAY = 24 * 60 * 60 * 1000;

/** The example app's policy: staff, customer organisations and an app-wide kind. */
export const policy = definePolicy({
  scopes: {
    platform: {
      issuers: ["https://staff"],
      singleton: true,
      permissions: [
        "workers.manage",
        "members.invite",
        "tickets.read",
        "tickets.reply",
        "users.read",
      ],
      roles: {
        super_admin: { rank: 4, can: ["*"] },
        ops: {
          rank: 3,
          can: ["workers.manage", "members.invite", "tickets.*"],
          reach: { org: ["members.manage", "members.read"] },
        },
        support: { rank: 2, can: ["tickets.*", "users.read"] },
        readonly: { rank: 1, can: ["users.read"] },
      },
    },
    org: {
      issuers: ["https://customer"],
      permissions: [
        "members.manage",
        "members.read",
        "members.invite",
        "grants.open",
        "bots.read",
        "bots.write",
        "risk.read",
        "org.delete",
      ],
      owner: { ownerCan: ["org.delete"] },
      roles: {
        admin: {
          rank: 4,
          can: ["members.*", "grants.open", "bots.*", "risk.read"],
        },
        manager: {
          rank: 3,
          can: ["members.*", "bots.read"],
        },
        quant: { rank: 2, can: ["bots.*"] },
        risk_manager: { rank: 2, can: ["risk.read", "bots.read"] },
        viewer: { rank: 1, can: ["bots.read"] },
      },
    },
    app: {
      issuers: ["https://customer"],
      permissions: ["app.use", "app.browse", "app.admin"],
      signedIn: "user",
      anonymous: "guest",
      roles: {
        admin: { rank: 3, can: ["app.*"] },
        user: { rank: 2, can: ["app.use", "app.browse"] },
        guest: { rank: 1, can: ["app.browse"] },
      },
    },
    /** Teams: no owner, and a strict ceiling (assign only below your rank). */
    team: {
      issuers: ["https://customer"],
      ceiling: "strict",
      permissions: ["members.manage", "members.read", "docs.read"],
      roles: {
        lead: { rank: 3, can: ["members.*", "docs.read"] },
        editor: { rank: 2, can: ["docs.read"] },
        member: { rank: 1, can: ["docs.read"] },
      },
    },
    /** Blogs: authors write their own posts, editors (rank 2 and up) any. */
    blog: {
      issuers: ["https://customer"],
      permissions: ["posts.write"],
      roles: {
        editor: { rank: 2, can: ["posts.write"] },
        author: { rank: 1, can: ["posts.write"] },
      },
    },
    /** Machine callers: API keys the app verifies itself (`verifiedCaller`). */
    feed: {
      issuers: ["app:apikey"],
      permissions: ["feed.read", "feed.write"],
      adminPermissions: { manage: "feed.write", read: "feed.read" },
      roles: {
        writer: { rank: 2, can: ["feed.*"] },
        reader: { rank: 1, can: ["feed.read"] },
      },
    },
  },
  grants: {
    support: {
      issuers: ["https://staff"],
      visibility: "visible",
      maxDurationMs: 86_400_000,
    },
    breakglass: { visibility: "afterClose", maxDurationMs: 3_600_000 },
  },
});

/** Checks for the example app, with callers from Clerk. */
export const access = defineAccess(components.access, {
  ...policy,
  adapter: clerk(),
});

/**
 * The same policy, but memberships are keyed by the app's own user id: the
 * Clerk identity is mapped through the `users` table, keyed on issuer and
 * subject together (a subject is unique only within its issuer). No user
 * row, no caller.
 */
export const accessByUser = defineAccess(components.access, {
  ...policy,
  adapter: clerk(),
  resolveSubject: async (ctx, caller) => {
    if (!ctx.db) return null;
    const db = ctx.db as DatabaseReader;
    const user = await db
      .query("users")
      .withIndex("by_issuer_provider_subject", (q) =>
        q.eq("issuer", caller.issuer).eq("providerSubject", caller.subject),
      )
      .unique();
    return user?._id ?? null;
  },
});

/**
 * Retention: delete audit entries older than 90 days, one batch per run. The
 * docs' cron (`readmeExamples.ts`) runs it daily.
 */
export const purge = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const { more } = await access
      .asSystem("retention", "audit retention")
      .purgeAudit(ctx, { olderThanMs: 90 * DAY });
    if (more) await ctx.scheduler.runAfter(0, internal.access.purge, {});
    return null;
  },
});
