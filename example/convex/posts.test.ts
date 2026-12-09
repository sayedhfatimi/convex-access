/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { withAccessRules } from "../../src/rls/index.js";
import { register } from "../../src/test.js";
import { api } from "./_generated/api.js";
import { access } from "./access.js";
import schema from "./schema.js";

const SYSTEM = { type: "system", name: "test" } as const;
const CUSTOMER = "https://customer";

function setup() {
  const t = convexTest(schema, import.meta.glob("./**/*.*s"));
  const component = register(t);
  const member = async (subject: string, role: string) => {
    await t.mutation(component.members.assign, {
      kind: "blog",
      scopeId: "b1",
      subject,
      role,
      actor: SYSTEM,
    });
  };
  const as = (subject: string) => t.withIdentity({ issuer: CUSTOMER, subject });
  return { t, component, member, as };
}

/** Seeds the blog scope and returns a helper that seeds one post row. */
async function seeded() {
  const s = setup();
  await s.t.mutation(s.component.scopes.create, {
    kind: "blog",
    scopeId: "b1",
    actor: SYSTEM,
  });
  await s.member("alice", "author");
  await s.member("bob", "author");
  await s.member("eve", "editor");
  const post = (authorId: string, status: "draft" | "published") =>
    s.t.run(
      async (ctx) =>
        await ctx.db.insert("posts", {
          blogId: "b1",
          authorId,
          status,
          title: "t",
        }),
    );
  return { ...s, post };
}

const rejects = async (p: Promise<unknown>) =>
  await p.then(
    () => undefined,
    (e: Error) => e.message,
  );

describe("record-level rules", () => {
  test("an author edits their own draft", async () => {
    const { as, post, t } = await seeded();
    const id = await post("alice", "draft");
    await as("alice").mutation(api.posts.rename, { postId: id, title: "new" });
    expect((await t.run(async (ctx) => await ctx.db.get(id)))?.title).toBe(
      "new",
    );
    // Create goes through the insert rule, with the author from the caller.
    const created = await as("alice").mutation(api.posts.create, {
      blogId: "b1",
      title: "mine",
    });
    expect(
      (await t.run(async (ctx) => await ctx.db.get(created)))?.authorId,
    ).toBe("alice");
  });

  test("another author cannot", async () => {
    const { as, post, t } = await seeded();
    const id = await post("alice", "draft");
    // Bob cannot even see Alice's draft, so the write fails at the read gate.
    expect(
      await rejects(
        as("bob").mutation(api.posts.rename, { postId: id, title: "x" }),
      ),
    ).toContain("no read access or doc does not exist");
    // Someone signed out cannot write at all.
    expect(
      await rejects(t.mutation(api.posts.rename, { postId: id, title: "x" })),
    ).toContain("no read access or doc does not exist");
  });

  test("an editor (atLeast) edits any", async () => {
    const { as, post, t } = await seeded();
    const id = await post("alice", "draft");
    await as("eve").mutation(api.posts.rename, { postId: id, title: "edited" });
    expect((await t.run(async (ctx) => await ctx.db.get(id)))?.title).toBe(
      "edited",
    );
  });

  test("a table without a rule is denied", async () => {
    const { as, t } = await seeded();
    await t.run(
      async (ctx) =>
        await ctx.db.insert("users", {
          issuer: CUSTOMER,
          providerSubject: "alice",
          name: "Alice",
        }),
    );
    // Reads see nothing; writes throw.
    expect(await as("alice").query(api.posts.strayUsers, {})).toBe(0);
    expect(
      await rejects(as("alice").mutation(api.posts.strayInsert, {})),
    ).toContain("insert access not allowed");
  });

  test("a table with only a read rule denies inserts", async () => {
    const { as, t } = await seeded();
    await t.run(
      async (ctx) => await ctx.db.insert("tags", { blogId: "b1", name: "a" }),
    );
    expect(
      await as("alice").query(api.posts.tagNames, { blogId: "b1" }),
    ).toEqual(["a"]);
    expect(
      await rejects(
        as("alice").mutation(api.posts.addTag, { blogId: "b1", name: "b" }),
      ),
    ).toContain("insert access not allowed");
  });

  test("defaultPolicy allow opts a table without a rule back in", async () => {
    const { as } = await seeded();
    await as("alice").mutation(api.posts.strayInsertAllowed, {});
    expect(await as("alice").query(api.posts.strayUsers, {})).toBe(0);
  });

  test("a published post is readable anonymously when the rule says so", async () => {
    const { t, post } = await seeded();
    const pub = await post("alice", "published");
    await post("alice", "draft");
    const seen = await t.query(api.posts.list, { blogId: "b1" });
    expect(seen.map((p) => p._id)).toEqual([pub]);
  });

  test("who.can memoises per scope and permission", async () => {
    const { t } = await seeded();
    let calls = 0;
    const stub = {
      caller: async () => ({ issuer: CUSTOMER, subject: "alice" }),
      can: async () => {
        calls += 1;
        return true;
      },
    } as unknown as typeof access;
    await t.run(async (ctx) => {
      const wrapped = await withAccessRules(ctx, stub, (who) => ({
        tags: {
          read: async () => {
            const scope = access.scope("blog", "b1");
            await who.can(scope, "posts.write");
            await who.can(scope, "posts.write");
            await who.can(scope, { atLeast: "editor" });
            return who.subject === "alice";
          },
        },
      }));
      await ctx.db.insert("tags", { blogId: "b1", name: "a" });
      await ctx.db.insert("tags", { blogId: "b1", name: "b" });
      expect(await wrapped.db.query("tags").collect()).toHaveLength(2);
    });
    // Two distinct keys, however many rows and calls.
    expect(calls).toBe(2);
  });
});
