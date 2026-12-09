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
  /** A table with a read rule and no insert rule, to show the deny default. */
  tags: defineTable({ blogId: v.string(), name: v.string() }).index("by_blog", [
    "blogId",
  ]),
});
