/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api.js";
import schema from "./schema.js";

const modules = import.meta.glob("./**/*.*s");
const make = () => convexTest(schema, modules);
const sys = { type: "system", name: "test" } as const;
const user = (subject: string) =>
  ({ type: "user", subject, issuer: "https://idp" }) as const;
const org = { kind: "org", scopeId: "acme" };

async function setup() {
  const t = make();
  await t.mutation(api.scopes.create, {
    ...org,
    owner: { subject: "alice", role: "admin" },
    actor: sys,
  });
  return t;
}

const auditOf = (t: ReturnType<typeof make>) =>
  t.run((ctx) => ctx.db.query("audit").collect());

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return (e as { data?: { code?: string } }).data?.code;
  }
  return undefined;
}

describe("scopes.create", () => {
  test("create with owner makes exactly one owner", async () => {
    const t = await setup();
    const rows = await t.run((ctx) => ctx.db.query("memberships").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ subject: "alice", isOwner: true });
    const audit = await auditOf(t);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "scope.created",
      subject: "alice",
      role: "admin",
    });
  });

  test("create with a first member: one mutation, one scope.created entry", async () => {
    const t = make();
    await t.mutation(api.scopes.create, {
      kind: "team",
      scopeId: "t1",
      member: { subject: "tess", role: "lead" },
      actor: user("tess"),
      reason: "new team",
    });
    const rows = await t.run((ctx) => ctx.db.query("memberships").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subject: "tess",
      role: "lead",
      isOwner: false,
    });
    const audit = await auditOf(t);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "scope.created",
      subject: "tess",
      role: "lead",
      reason: "new team",
    });
    // An owner and a member together is a programming error.
    expect(
      await code(
        t.mutation(api.scopes.create, {
          kind: "team",
          scopeId: "t2",
          owner: { subject: "a", role: "lead" },
          member: { subject: "b", role: "lead" },
          actor: sys,
        }),
      ),
    ).toBe("INVALID");
  });

  test("create twice is CONFLICT", async () => {
    const t = await setup();
    expect(
      await code(t.mutation(api.scopes.create, { ...org, actor: sys })),
    ).toBe("CONFLICT");
  });

  test("create without owner makes a scope with no members", async () => {
    const t = make();
    await t.mutation(api.scopes.create, { ...org, actor: sys });
    expect(
      await t.query(api.members.list, {
        ...org,
        paginationOpts: { numItems: 10, cursor: null },
      }),
    ).toMatchObject({ page: [] });
  });
});

describe("members.assign", () => {
  test("assign then lookup returns the role", async () => {
    const t = await setup();
    const res = await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "editor",
      actor: user("alice"),
    });
    expect(res).toBe("assigned");
    expect(await t.query(api.lookup.get, { ...org, subject: "bob" })).toEqual({
      membership: { role: "editor", isOwner: false, suspended: false },
      grants: [],
    });
  });

  test("assign same role is unchanged and writes no audit entry", async () => {
    const t = await setup();
    const args = { ...org, subject: "bob", role: "editor", actor: sys };
    await t.mutation(api.members.assign, args);
    const before = (await auditOf(t)).length;
    expect(await t.mutation(api.members.assign, args)).toBe("unchanged");
    expect(await auditOf(t)).toHaveLength(before);
  });

  test("assign to a missing scope is NOT_FOUND", async () => {
    const t = make();
    expect(
      await code(
        t.mutation(api.members.assign, {
          ...org,
          subject: "bob",
          role: "editor",
          actor: sys,
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  test("a role change audits member.roleChanged and keeps suspension", async () => {
    const t = await setup();
    const a = { ...org, subject: "bob", actor: sys };
    await t.mutation(api.members.assign, { ...a, role: "editor" });
    await t.mutation(api.members.suspend, a);
    expect(await t.mutation(api.members.assign, { ...a, role: "viewer" })).toBe(
      "changed",
    );
    expect((await auditOf(t)).at(-1)).toMatchObject({
      action: "member.roleChanged",
      role: "viewer",
    });
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toMatchObject({
      role: "viewer",
      suspended: true,
    });
  });
});

describe("owner invariants", () => {
  test("the owner cannot be revoked, leave or be suspended", async () => {
    const t = await setup();
    const a = { ...org, subject: "alice", actor: user("alice") };
    expect(await code(t.mutation(api.members.revoke, a))).toBe("CONFLICT");
    expect(
      await code(
        t.mutation(api.members.leave, { ...org, actor: user("alice") }),
      ),
    ).toBe("CONFLICT");
    expect(await code(t.mutation(api.members.suspend, a))).toBe("CONFLICT");
    expect(await auditOf(t)).toHaveLength(1);
  });

  test("a lower role for the owner keeps isOwner", async () => {
    const t = await setup();
    await t.mutation(api.members.assign, {
      ...org,
      subject: "alice",
      role: "viewer",
      actor: sys,
    });
    expect(
      await t.query(api.lookup.get, { ...org, subject: "alice" }),
    ).toMatchObject({ membership: { role: "viewer", isOwner: true } });
  });

  test("transfer to a non-member or a suspended member is CONFLICT", async () => {
    const t = await setup();
    const bob = { ...org, subject: "bob", actor: sys };
    expect(
      await code(
        t.mutation(api.members.transferOwnership, {
          ...org,
          to: "bob",
          actor: sys,
        }),
      ),
    ).toBe("CONFLICT");
    await t.mutation(api.members.assign, { ...bob, role: "editor" });
    await t.mutation(api.members.suspend, bob);
    expect(
      await code(
        t.mutation(api.members.transferOwnership, {
          ...org,
          to: "bob",
          actor: sys,
        }),
      ),
    ).toBe("CONFLICT");
  });

  test("transfer on a missing scope is NOT_FOUND", async () => {
    const t = make();
    expect(
      await code(
        t.mutation(api.members.transferOwnership, {
          ...org,
          to: "bob",
          actor: sys,
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  test("transfer on an ownerless scope sets the flag with from null", async () => {
    const t = make();
    await t.mutation(api.scopes.create, { ...org, actor: sys });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "editor",
      actor: sys,
    });
    await t.mutation(api.members.transferOwnership, {
      ...org,
      to: "bob",
      actor: sys,
    });
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toMatchObject({ role: "editor", isOwner: true });
    expect((await auditOf(t)).at(-1)).toMatchObject({
      action: "owner.transferred",
      subject: "bob",
      metadata: { from: null },
    });
  });

  test("transfer to the current owner is CONFLICT", async () => {
    const t = await setup();
    expect(
      await code(
        t.mutation(api.members.transferOwnership, {
          ...org,
          to: "alice",
          actor: sys,
        }),
      ),
    ).toBe("CONFLICT");
  });

  test("transfer moves the flag; both keep their roles; audit has from", async () => {
    const t = await setup();
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "editor",
      actor: sys,
    });
    await t.mutation(api.members.transferOwnership, {
      ...org,
      to: "bob",
      actor: user("alice"),
    });
    expect(
      await t.query(api.members.get, { ...org, subject: "alice" }),
    ).toMatchObject({ role: "admin", isOwner: false });
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toMatchObject({ role: "editor", isOwner: true });
    const owners = await t.run((ctx) =>
      ctx.db
        .query("memberships")
        .withIndex("by_scope_owner", (q) =>
          q.eq("kind", "org").eq("scopeId", "acme").eq("isOwner", true),
        )
        .collect(),
    );
    expect(owners).toHaveLength(1);
    expect((await auditOf(t)).at(-1)).toMatchObject({
      action: "owner.transferred",
      subject: "bob",
      metadata: { from: "alice" },
    });
  });

  test("a former owner can then leave or be revoked", async () => {
    const t = await setup();
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "editor",
      actor: sys,
    });
    await t.mutation(api.members.transferOwnership, {
      ...org,
      to: "bob",
      actor: sys,
    });
    await t.mutation(api.members.leave, { ...org, actor: user("alice") });
    expect(await t.query(api.members.get, { ...org, subject: "alice" })).toBe(
      null,
    );
  });
});

describe("suspend and resume", () => {
  test("suspend then lookup reports suspended; resume clears it", async () => {
    const t = await setup();
    const a = { ...org, subject: "bob", actor: sys };
    await t.mutation(api.members.assign, { ...a, role: "editor" });
    await t.mutation(api.members.suspend, a);
    expect(
      (await t.query(api.lookup.get, { ...org, subject: "bob" })).membership,
    ).toMatchObject({ suspended: true });
    await t.mutation(api.members.resume, a);
    expect(
      (await t.query(api.lookup.get, { ...org, subject: "bob" })).membership,
    ).toMatchObject({ suspended: false });
  });

  test("non-members are NOT_FOUND", async () => {
    const t = await setup();
    const a = { ...org, subject: "ghost", actor: sys };
    expect(await code(t.mutation(api.members.suspend, a))).toBe("NOT_FOUND");
    expect(await code(t.mutation(api.members.resume, a))).toBe("NOT_FOUND");
    expect(await code(t.mutation(api.members.revoke, a))).toBe("NOT_FOUND");
    expect(
      await code(
        t.mutation(api.members.leave, { ...org, actor: user("ghost") }),
      ),
    ).toBe("NOT_FOUND");
  });

  test("repeating suspend or resume is a no-op with no audit entry", async () => {
    const t = await setup();
    const a = { ...org, subject: "bob", actor: sys };
    await t.mutation(api.members.assign, { ...a, role: "editor" });
    await t.mutation(api.members.resume, a);
    await t.mutation(api.members.suspend, a);
    await t.mutation(api.members.suspend, a);
    expect(await auditOf(t)).toHaveLength(3);
  });
});

describe("audit", () => {
  test("every change writes one audit entry with actor, action, scope, subject and role", async () => {
    const t = await setup();
    const alice = user("alice");
    const reach = {
      type: "reach",
      subject: "sam",
      issuer: "https://staff",
      platformRole: "ops",
    } as const;
    const steps: [string, () => Promise<unknown>, Record<string, unknown>][] = [
      [
        "assign",
        () =>
          t.mutation(api.members.assign, {
            ...org,
            subject: "bob",
            role: "editor",
            actor: alice,
            reason: "hire",
          }),
        {
          action: "member.assigned",
          actor: alice,
          actorSubject: "alice",
          subject: "bob",
          role: "editor",
          reason: "hire",
        },
      ],
      [
        "change",
        () =>
          t.mutation(api.members.assign, {
            ...org,
            subject: "bob",
            role: "viewer",
            actor: reach,
          }),
        {
          action: "member.roleChanged",
          actorSubject: "sam",
          subject: "bob",
          role: "viewer",
        },
      ],
      [
        "suspend",
        () =>
          t.mutation(api.members.suspend, {
            ...org,
            subject: "bob",
            actor: alice,
          }),
        { action: "member.suspended", subject: "bob", role: "viewer" },
      ],
      [
        "resume",
        () =>
          t.mutation(api.members.resume, {
            ...org,
            subject: "bob",
            actor: alice,
          }),
        { action: "member.resumed", subject: "bob", role: "viewer" },
      ],
      [
        "transfer",
        () =>
          t.mutation(api.members.transferOwnership, {
            ...org,
            to: "bob",
            actor: alice,
          }),
        { action: "owner.transferred", subject: "bob" },
      ],
      [
        "revoke",
        () =>
          t.mutation(api.members.revoke, {
            ...org,
            subject: "alice",
            actor: sys,
          }),
        {
          action: "member.revoked",
          actor: sys,
          subject: "alice",
          role: "admin",
        },
      ],
      [
        "leave",
        () => t.mutation(api.members.leave, { ...org, actor: user("bob") }),
        { action: "member.left", actorSubject: "bob", subject: "bob" },
      ],
    ];
    // bob cannot leave while owner; hand it back through a second member first
    steps.splice(
      6,
      0,
      [
        "assign carol",
        () =>
          t.mutation(api.members.assign, {
            ...org,
            subject: "carol",
            role: "viewer",
            actor: sys,
          }),
        { action: "member.assigned", subject: "carol" },
      ],
      [
        "transfer back",
        () =>
          t.mutation(api.members.transferOwnership, {
            ...org,
            to: "carol",
            actor: sys,
          }),
        { action: "owner.transferred", subject: "carol" },
      ],
    );
    for (const [name, run, expected] of steps) {
      const before = (await auditOf(t)).length;
      await run();
      const after = await auditOf(t);
      expect(after.length, name).toBe(before + 1);
      expect(after.at(-1), name).toMatchObject({ ...org, ...expected });
    }
  });
});

describe("queries", () => {
  test("ofSubject lists every scope of a subject", async () => {
    const t = await setup();
    await t.mutation(api.scopes.create, {
      kind: "project",
      scopeId: "p1",
      owner: { subject: "alice", role: "lead" },
      actor: sys,
    });
    await t.mutation(api.scopes.create, {
      kind: "org",
      scopeId: "other",
      actor: sys,
    });
    await t.mutation(api.members.assign, {
      kind: "org",
      scopeId: "other",
      subject: "alice",
      role: "viewer",
      actor: sys,
    });
    const all = await t.query(api.members.ofSubject, { subject: "alice" });
    expect(all).toHaveLength(3);
    expect(all).toContainEqual({
      kind: "project",
      scopeId: "p1",
      role: "lead",
      isOwner: true,
      suspended: false,
    });
    const orgs = await t.query(api.members.ofSubject, {
      subject: "alice",
      kind: "org",
    });
    expect(orgs.map((m) => m.scopeId).sort()).toEqual(["acme", "other"]);
  });

  test("ofSubject with a kind finds that kind past 200 memberships of others", async () => {
    const t = make();
    await t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert("memberships", {
          kind: "app",
          scopeId: `a${i}`,
          subject: "zoe",
          role: "member",
          isOwner: false,
          grantedBy: sys,
          createdAt: now,
          updatedAt: now,
        });
      }
      await ctx.db.insert("memberships", {
        kind: "team",
        scopeId: "t1",
        subject: "zoe",
        role: "lead",
        isOwner: false,
        grantedBy: sys,
        createdAt: now,
        updatedAt: now,
      });
    });
    const teams = await t.query(api.members.ofSubject, {
      subject: "zoe",
      kind: "team",
    });
    expect(teams).toEqual([
      {
        kind: "team",
        scopeId: "t1",
        role: "lead",
        isOwner: false,
        suspended: false,
      },
    ]);
  });

  test("app metadata is stored under metadata.app beside the component's own", async () => {
    const t = await setup();
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "viewer",
      actor: sys,
      metadata: { ticket: 1 },
    });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "admin",
      actor: sys,
      reason: "promotion",
      metadata: { from: "spoofed" },
    });
    const audit = await auditOf(t);
    expect(audit.find((e) => e.action === "member.assigned")).toMatchObject({
      metadata: { app: { ticket: 1 } },
    });
    expect(audit.find((e) => e.action === "member.roleChanged")).toMatchObject({
      reason: "promotion",
      metadata: { from: "viewer", app: { from: "spoofed" } },
    });
  });

  test("list paginates members of one scope", async () => {
    const t = await setup();
    for (const s of ["b", "c"]) {
      await t.mutation(api.members.assign, {
        ...org,
        subject: s,
        role: "viewer",
        actor: sys,
      });
    }
    const first = await t.query(api.members.list, {
      ...org,
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page).toHaveLength(2);
    expect(first.isDone).toBe(false);
  });

  test("lookup.get returns open grants only", async () => {
    const t = await setup();
    const base = {
      ...org,
      subject: "bob",
      role: "support",
      grantKind: "support",
      reason: "ticket 1",
      visibility: "visible" as const,
      openedBy: sys,
      openedAt: 1,
      expiresAt: 9_999_999_999_999,
      sessionKeys: [],
    };
    const { open } = await t.run(async (ctx) => {
      const open = await ctx.db.insert("grants", base);
      await ctx.db.insert("grants", {
        ...base,
        closedAt: 2,
        closedBy: sys,
        closeReason: "revoked",
      });
      return { open };
    });
    const res = await t.query(api.lookup.get, { ...org, subject: "bob" });
    expect(res.membership).toBeNull();
    expect(res.grants).toEqual([
      {
        grantId: open,
        role: "support",
        grantKind: "support",
        expiresAt: 9_999_999_999_999,
      },
    ]);
  });
});
