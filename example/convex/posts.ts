/**
 * Record-level rules: who sees and edits which post. Every function derives
 * its caller from `ctx.auth` through `access`; none takes an author or actor
 * in its args.
 */
import { v } from "convex/values";
import {
  type Rules,
  type Who as RulesWho,
  withAccessRules,
} from "../../src/rls/index.js";
import type { DataModel } from "./_generated/dataModel.js";
import {
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from "./_generated/server.js";
import { access } from "./access.js";

const blog = (blogId: string) => access.scope("blog", blogId);

type Who = RulesWho<typeof access.policy>;

/**
 * The blog rules. Only `posts` and `tags` have rules, so the default (deny)
 * applies to every other table, and `tags` has no `insert` rule: nobody adds
 * a tag through the guarded `db`.
 */
const blogRules = (who: Who): Rules<unknown, DataModel> => ({
  posts: {
    // Published posts are public; a draft is visible to its author and to
    // editors of the blog. The author branch also needs `posts.write`, which
    // enforces the blog kind's issuers: a subject alone is not an author.
    read: async (_ctx, post) =>
      post.status === "published" ||
      (who.subject !== null &&
        post.authorId === who.subject &&
        (await who.can(blog(post.blogId), "posts.write"))) ||
      (await who.can(blog(post.blogId), { atLeast: "editor" })),
    insert: async (_ctx, post) =>
      who.subject !== null &&
      post.authorId === who.subject &&
      (await who.can(blog(post.blogId), "posts.write")),
    // Authors change their own posts, editors any post of the blog.
    modify: async (_ctx, post) =>
      (who.subject !== null &&
        post.authorId === who.subject &&
        (await who.can(blog(post.blogId), "posts.write"))) ||
      (await who.can(blog(post.blogId), { atLeast: "editor" })),
  },
  tags: { read: async () => true },
});

const guardedQuery = (ctx: QueryCtx) => withAccessRules(ctx, access, blogRules);
const guardedMutation = (ctx: MutationCtx) =>
  withAccessRules(ctx, access, blogRules);

export const create = mutation({
  args: { blogId: v.string(), title: v.string() },
  handler: async (ctx, { blogId, title }) => {
    // `require` gives the caller's subject; the author never comes from args.
    const { subject } = await access.require(ctx, blog(blogId), "posts.write");
    const { db } = await guardedMutation(ctx);
    return await db.insert("posts", {
      blogId,
      authorId: subject ?? "",
      status: "draft",
      title,
    });
  },
});

export const rename = mutation({
  args: { postId: v.id("posts"), title: v.string() },
  handler: async (ctx, { postId, title }) => {
    const { db } = await guardedMutation(ctx);
    await db.patch(postId, { title });
    return null;
  },
});

export const publish = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }) => {
    const { db } = await guardedMutation(ctx);
    await db.patch(postId, { status: "published" });
    return null;
  },
});

/** The posts of a blog the caller may see; anonymous callers see the published ones. */
export const list = query({
  args: { blogId: v.string() },
  handler: async (ctx, { blogId }) => {
    const { db } = await guardedQuery(ctx);
    return await db
      .query("posts")
      .withIndex("by_blog", (q) => q.eq("blogId", blogId))
      .collect();
  },
});

export const tagNames = query({
  args: { blogId: v.string() },
  handler: async (ctx, { blogId }) => {
    const { db } = await guardedQuery(ctx);
    const tags = await db
      .query("tags")
      .withIndex("by_blog", (q) => q.eq("blogId", blogId))
      .collect();
    return tags.map((t) => t.name);
  },
});

/** Refused: `tags` has a read rule and no insert rule. */
export const addTag = mutation({
  args: { blogId: v.string(), name: v.string() },
  handler: async (ctx, { blogId, name }) => {
    const { db } = await guardedMutation(ctx);
    return await db.insert("tags", { blogId, name });
  },
});

/** How many users the guarded `db` shows: none, `users` has no rule. */
export const strayUsers = query({
  args: {},
  handler: async (ctx) => {
    const { db } = await guardedQuery(ctx);
    return (await db.query("users").collect()).length;
  },
});

/** Refused: `users` has no rule, so the default (deny) applies to inserts. */
export const strayInsert = mutation({
  args: {},
  handler: async (ctx) => {
    const { db } = await guardedMutation(ctx);
    return await db.insert("users", {
      issuer: "https://customer",
      providerSubject: "x",
      name: "x",
    });
  },
});

/** The same insert with `defaultPolicy: "allow"`: it goes through. */
export const strayInsertAllowed = mutation({
  args: {},
  handler: async (ctx) => {
    const { db } = await withAccessRules(ctx, access, blogRules, {
      defaultPolicy: "allow",
    });
    return await db.insert("users", {
      issuer: "https://customer",
      providerSubject: "x",
      name: "x",
    });
  },
});
