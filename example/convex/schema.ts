import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  /**
   * App users, keyed by their sign-in provider's issuer and subject (see
   * `accessByUser`): a subject is unique only within its issuer.
   */
  users: defineTable({
    issuer: v.string(),
    providerSubject: v.string(),
    name: v.string(),
  }).index("by_issuer_provider_subject", ["issuer", "providerSubject"]),
  /** Blog posts, guarded record by record (see `posts.ts`). */
  posts: defineTable({
    blogId: v.string(),
    /** The author's subject, set server-side from the caller. */
    authorId: v.string(),
    status: v.union(v.literal("draft"), v.literal("published")),
    title: v.string(),
  }).index("by_blog", ["blogId"]),
  /**
   * The docs' sample app (`readmeExamples.ts`): orgs. A row's `_id` is the
   * org scope's id, minted by the server, never taken from a client.
   */
  orgs: defineTable({ name: v.string() }),
  /** The docs' sample app: an org's projects. */
  projects: defineTable({
    orgId: v.string(),
    name: v.string(),
    /** The creator's subject, set server-side from the caller. */
    ownerId: v.string(),
  }).index("by_org", ["orgId"]),
  /** The docs' sample app: the app's own log, joined to grants by `grantId`. */
  activity: defineTable({
    orgId: v.string(),
    subject: v.string(),
    action: v.string(),
    grantId: v.optional(v.string()),
  }).index("by_org", ["orgId"]),
  /** The docs' sample app: API keys, stored as SHA-256 hashes only. */
  apiKeys: defineTable({
    tokenHash: v.string(),
    /** The key's subject, the one its memberships are keyed by. */
    subject: v.string(),
  }).index("by_token_hash", ["tokenHash"]),
  /** A table with a read rule and no insert rule, to show the deny default. */
  tags: defineTable({ blogId: v.string(), name: v.string() }).index("by_blog", [
    "blogId",
  ]),
});
