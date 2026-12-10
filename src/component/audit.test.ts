/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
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

const auditOf = (t: ReturnType<typeof make>, action?: string) =>
  t.run(async (ctx) =>
    (await ctx.db.query("audit").collect()).filter(
      (a) => action === undefined || a.action === action,
    ),
  );

const grant = (t: ReturnType<typeof make>, subject: string, over = {}) =>
  t.mutation(api.grants.open, {
    ...org,
    subject,
    role: "support",
    grantKind: "support",
    reason: "ticket 42",
    visibility: "visible" as const,
    expiresAt: Date.now() + 3_600_000,
    actor: user("alice"),
    ...over,
  });

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return (e as { data?: { code?: string } }).data?.code;
  }
  return undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("audit queries", () => {
  test("list is newest first and paginated; listForSubject filters", async () => {
    const t = await setup();
    for (const s of ["bob", "carol", "bob"]) {
      vi.advanceTimersByTime(10);
      await t.mutation(api.members.assign, {
        ...org,
        subject: s,
        role: "editor",
        actor: sys,
      });
    }
    const first = await t.query(api.audit.list, {
      ...org,
      view: "admin",
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page).toHaveLength(2);
    expect(first.page[0]?.at).toBeGreaterThanOrEqual(first.page[1]?.at ?? 0);
    expect(first.isDone).toBe(false);
    const bob = await t.query(api.audit.listForSubject, {
      subject: "bob",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(bob.page.length).toBeGreaterThan(0);
    expect(bob.page.every((a) => a.subject === "bob")).toBe(true);
  });
});

describe("audit.purge", () => {
  test("purge deletes only entries older than the cut-off and reports more", async () => {
    const t = await setup();
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(1000);
      await t.mutation(api.members.assign, {
        ...org,
        subject: `u${i}`,
        role: "editor",
        actor: sys,
      });
    }
    const all = (await auditOf(t)).length;
    vi.advanceTimersByTime(10_000);
    const res = await t.mutation(api.audit.purge, { olderThanMs: 11_500 });
    // Entries at +0, +1000, +2000, +3000: now is +13000, cut-off +1500.
    expect(res).toEqual({ deleted: 2, more: false });
    expect(await auditOf(t)).toHaveLength(all - 2);
    // Purge writes no audit entry of its own.
    expect(await auditOf(t, "subject.redacted")).toHaveLength(0);
  });

  test("purge works in batches of 500 and says more", async () => {
    const t = make();
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await ctx.db.insert("audit", {
          at: i,
          actor: sys,
          action: "scope.created",
          kind: "org",
          scopeId: `s${i}`,
        });
      }
    });
    expect(await t.mutation(api.audit.purge, { olderThanMs: 0 })).toEqual({
      deleted: 500,
      more: true,
    });
    expect(await t.mutation(api.audit.purge, { olderThanMs: 0 })).toEqual({
      deleted: 1,
      more: false,
    });
  });
});

describe("audit.redactSubject", () => {
  test("refuses an owner and names the scope", async () => {
    const t = await setup();
    const err = await t
      .mutation(api.audit.redactSubject, { subject: "alice", actor: sys })
      .catch((e) => e as { data?: { code?: string; message?: string } });
    expect((err as { data: { code: string } }).data.code).toBe("CONFLICT");
    expect(JSON.stringify((err as { data: unknown }).data)).toContain(
      "org/acme",
    );
    expect(await auditOf(t, "subject.redacted")).toHaveLength(0);
  });

  test("refuses a subject who owns one scope among several memberships, naming only that one", async () => {
    const t = await setup();
    for (const scopeId of ["beta", "gamma"]) {
      await t.mutation(api.scopes.create, {
        kind: "org",
        scopeId,
        owner: { subject: "zed", role: "admin" },
        actor: sys,
      });
      await t.mutation(api.members.assign, {
        kind: "org",
        scopeId,
        subject: "alice",
        role: "editor",
        actor: user("zed"),
      });
    }
    const err = await t
      .mutation(api.audit.redactSubject, { subject: "alice", actor: sys })
      .catch((e) => e as { data?: { code?: string; message?: string } });
    const data = (err as { data: { code: string; message: string } }).data;
    expect(data.code).toBe("CONFLICT");
    expect(data.message).toContain("org/acme");
    expect(data.message).not.toContain("org/beta");
    expect(data.message).not.toContain("org/gamma");
    expect(await auditOf(t, "subject.redacted")).toHaveLength(0);
  });

  test("pseudonymises entries as actor and subject, removes memberships and closes grants", async () => {
    const t = await setup();
    await t.mutation(api.scopes.create, {
      kind: "org",
      scopeId: "other",
      owner: { subject: "zed", role: "admin" },
      actor: sys,
    });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "editor",
      actor: user("alice"),
    });
    await t.mutation(api.members.assign, {
      kind: "org",
      scopeId: "other",
      subject: "bob",
      role: "editor",
      actor: user("bob"),
    });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "carol",
      role: "editor",
      actor: user("bob"),
    });
    // bob owned acme for a while: the "from" of a transfer names him.
    await t.mutation(api.members.transferOwnership, {
      ...org,
      to: "bob",
      actor: user("alice"),
    });
    await t.mutation(api.members.transferOwnership, {
      ...org,
      to: "carol",
      actor: user("bob"),
    });
    const g = await grant(t, "bob");
    const inv = await t.mutation(api.invitations.create, {
      ...org,
      role: "editor",
      target: "x@example.com",
      bind: "bearer",
      tokenHash: "hash-1",
      expiresAt: Date.now() + 60_000,
      actor: user("alice"),
    });
    expect(inv).toBeDefined();

    const res = await t.mutation(api.audit.redactSubject, {
      subject: "bob",
      actor: sys,
    });
    expect(res).toEqual({ more: false });

    const state = await t.run(async (ctx) => ({
      members: await ctx.db
        .query("memberships")
        .withIndex("by_subject", (q) => q.eq("subject", "bob"))
        .collect(),
      grant: await ctx.db.get(g),
      audit: await ctx.db.query("audit").collect(),
    }));
    expect(state.members).toEqual([]);
    expect(state.grant).toBeNull();
    const [closedEntry] = await auditOf(t, "grant.closed");
    expect(closedEntry?.metadata).toEqual({ closeReason: "redacted" });
    const [done] = await auditOf(t, "subject.redacted");
    expect(done?.subject).toMatch(/^redacted:/);
    // Nothing anywhere in the audit table carries the original subject.
    for (const row of state.audit) {
      expect(JSON.stringify(row)).not.toContain('"bob"');
    }
    expect(JSON.stringify(state.grant)).not.toContain('"bob"');
    // One pseudonym for this call, used consistently.
    const pseudonyms = new Set(
      state.audit.flatMap(
        (r) => JSON.stringify(r).match(/redacted:[\w-]+/g) ?? [],
      ),
    );
    expect(pseudonyms.size).toBe(1);
    // Others' entries stay.
    expect(state.audit.some((r) => r.subject === "carol")).toBe(true);
  });

  test("removes invitations the subject accepted", async () => {
    const t = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("invitations", {
        kind: "org",
        scopeId: "acme",
        role: "editor",
        target: "bob",
        bind: "bearer",
        tokenHash: "h",
        createdBy: sys,
        createdAt: 1,
        expiresAt: 2,
        acceptedBy: "bob",
        acceptedAt: 1,
      });
    });
    await t.mutation(api.audit.redactSubject, { subject: "bob", actor: sys });
    expect(await t.run((ctx) => ctx.db.query("invitations").collect())).toEqual(
      [],
    );
  });

  test("works in batches: more is true until finished, closing entry per call", async () => {
    const t = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 600; i++) {
        await ctx.db.insert("audit", {
          at: i,
          actor: sys,
          action: "member.assigned",
          kind: "org",
          scopeId: "acme",
          subject: "bob",
        });
      }
    });
    expect(
      await t.mutation(api.audit.redactSubject, { subject: "bob", actor: sys }),
    ).toEqual({ more: true });
    expect(
      await t.mutation(api.audit.redactSubject, { subject: "bob", actor: sys }),
    ).toEqual({ more: false });
    const rows = await auditOf(t);
    expect(rows.some((r) => JSON.stringify(r).includes('"bob"'))).toBe(false);
    expect(await auditOf(t, "subject.redacted")).toHaveLength(2);
    // Nothing left: a further call changes nothing and writes nothing.
    expect(
      await t.mutation(api.audit.redactSubject, { subject: "bob", actor: sys }),
    ).toEqual({ more: false });
    expect(await auditOf(t, "subject.redacted")).toHaveLength(2);
  });
});

describe("scopes.remove", () => {
  test("keeps its audit entries, removes rows, closes grants", async () => {
    const t = await setup();
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "editor",
      actor: sys,
    });
    const g = await grant(t, "carol");
    const before = (await auditOf(t)).length;
    expect(
      await t.mutation(api.scopes.remove, {
        ...org,
        actor: sys,
        reason: "gone",
      }),
    ).toEqual({ more: false });
    const state = await t.run(async (ctx) => ({
      scopes: await ctx.db.query("scopes").collect(),
      members: await ctx.db.query("memberships").collect(),
      grants: await ctx.db.query("grants").collect(),
      job: await ctx.db.system.query("_scheduled_functions").collect(),
    }));
    expect(state.scopes).toEqual([]);
    expect(state.members).toEqual([]);
    expect(state.grants).toEqual([]);
    expect(state.job.every((j) => j.state.kind !== "pending")).toBe(true);
    const rows = await auditOf(t);
    expect(rows.length).toBe(before + 2); // grant.closed + scope.deleted
    expect(await auditOf(t, "scope.created")).toHaveLength(1);
    const closed = await auditOf(t, "grant.closed");
    expect(closed[0]?.metadata).toEqual({ closeReason: "scopeDeleted" });
    expect(closed[0]?.grantId).toBe(g);
    expect(await auditOf(t, "scope.deleted")).toHaveLength(1);
    expect(
      await code(t.mutation(api.scopes.remove, { ...org, actor: sys })),
    ).toBe("NOT_FOUND");
  });

  test("batches and keeps the scope until nothing remains", async () => {
    const t = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 600; i++) {
        await ctx.db.insert("memberships", {
          kind: "org",
          scopeId: "acme",
          subject: `u${i}`,
          role: "viewer",
          isOwner: false,
          grantedBy: sys,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });
    expect(await t.mutation(api.scopes.remove, { ...org, actor: sys })).toEqual(
      { more: true },
    );
    expect(await t.run((ctx) => ctx.db.query("scopes").collect())).toHaveLength(
      1,
    );
    expect(await t.mutation(api.scopes.remove, { ...org, actor: sys })).toEqual(
      { more: false },
    );
    expect(await t.run((ctx) => ctx.db.query("scopes").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("memberships").collect())).toEqual(
      [],
    );
  });
});

const tokenHashOf = async (raw: string) =>
  (await import("../shared/token.js")).sha256Hex(raw);

describe("review fixes", () => {
  test("erasure leaves neither the subject nor their email in any table", async () => {
    const t = await setup();
    await t.mutation(api.scopes.create, {
      kind: "org",
      scopeId: "other",
      owner: { subject: "zed", role: "admin" },
      actor: sys,
    });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "admin",
      actor: sys,
    });
    // bob grants carol a membership and opens a grant for dave.
    await t.mutation(api.members.assign, {
      ...org,
      subject: "carol",
      role: "editor",
      actor: user("bob"),
    });
    const dave = await grant(t, "dave", { actor: user("bob") });
    // bob revokes a grant carol holds (closedBy = bob), and creates an invitation.
    const carolGrant = await grant(t, "carol");
    await t.mutation(api.grants.close, {
      grantId: carolGrant,
      actor: user("bob"),
    });
    await t.mutation(api.invitations.create, {
      ...org,
      role: "editor",
      target: "erin@example.com",
      bind: "bearer",
      tokenHash: "h-erin",
      expiresAt: Date.now() + 60_000,
      actor: user("bob"),
    });
    // bob accepts an invitation addressed to his email, in another scope.
    await t.mutation(api.invitations.create, {
      kind: "org",
      scopeId: "other",
      role: "editor",
      target: "Bob@Example.com",
      bind: "email",
      tokenHash: await tokenHashOf("raw-bob"),
      expiresAt: Date.now() + 60_000,
      actor: user("zed"),
    });
    await t.mutation(api.invitations.accept, {
      tokenHash: await tokenHashOf("raw-bob"),
      subject: "bob",
      email: "bob@example.com",
      emailVerified: true,
      replaceIfBelow: [],
      actor: user("bob"),
    });
    expect(dave).toBeDefined();

    await t.mutation(api.audit.redactSubject, { subject: "bob", actor: sys });

    const dump = await t.run(async (ctx) =>
      JSON.stringify({
        m: await ctx.db.query("memberships").collect(),
        g: await ctx.db.query("grants").collect(),
        i: await ctx.db.query("invitations").collect(),
        a: await ctx.db.query("audit").collect(),
      }),
    );
    expect(dump).not.toContain("bob");
    expect(dump).not.toContain("Bob@");
    // Grants held by the subject are deleted; carol's and dave's remain.
    expect(await t.run((ctx) => ctx.db.query("grants").collect())).toHaveLength(
      2,
    );
    expect(await auditOf(t, "grant.closed")).not.toHaveLength(0);
  });

  test("purge refuses a negative or non-finite age", async () => {
    const t = await setup();
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        await code(t.mutation(api.audit.purge, { olderThanMs: bad })),
      ).toBe("INVALID");
    }
  });

  test("owner view hides hidden grants and open afterClose grants", async () => {
    const t = await setup();
    const hidden = await grant(t, "h", { visibility: "hidden" });
    const after = await grant(t, "a", { visibility: "afterClose" });
    await grant(t, "v", { visibility: "visible" });
    await t.mutation(api.grants.markSession, {
      grantId: hidden,
      sessionKey: "s",
    });
    const page = (view: "owner" | "admin") =>
      t
        .query(api.audit.list, {
          ...org,
          view,
          paginationOpts: { numItems: 100, cursor: null },
        })
        .then((r) => r.page.filter((e) => e.action.startsWith("grant.")));
    const ownerOpen = await page("owner");
    expect(ownerOpen.map((e) => e.subject)).toEqual(["v"]);
    expect(await page("admin")).toHaveLength(4);
    await t.mutation(api.grants.close, {
      grantId: after,
      actor: user("alice"),
    });
    await t.mutation(api.grants.close, {
      grantId: hidden,
      actor: user("alice"),
    });
    const ownerClosed = (await page("owner")).map((e) => e.subject).sort();
    // afterClose shows once closed; hidden never does.
    expect(ownerClosed).toEqual(["a", "a", "v"]);
  });

  test("a reused scope id does not expose the previous scope's entries", async () => {
    const t = await setup();
    await t.mutation(api.members.assign, {
      ...org,
      subject: "old",
      role: "editor",
      actor: sys,
    });
    await t.mutation(api.scopes.remove, { ...org, actor: sys });
    vi.advanceTimersByTime(1000);
    await t.mutation(api.scopes.create, {
      ...org,
      owner: { subject: "newbie", role: "admin" },
      actor: sys,
    });
    const rows = await t.query(api.audit.list, {
      ...org,
      view: "owner",
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(rows.page.map((r) => r.subject)).toEqual(["newbie"]);
    // Without a scope row, everything is returned as-is.
    await t.mutation(api.scopes.remove, { ...org, actor: sys });
    const all = await t.query(api.audit.list, {
      ...org,
      view: "admin",
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(all.page.length).toBeGreaterThan(3);
  });
});

describe("owner view of invitation entries", () => {
  const invite = (
    t: ReturnType<typeof make>,
    visibility: "hidden" | "afterClose" | "visible",
    hash: string,
  ) =>
    t.mutation(api.invitations.create, {
      ...org,
      role: "support",
      grant: {
        grantKind: "support",
        reason: "r",
        durationMs: 60_000,
        visibility,
      },
      target: "x@example.com",
      bind: "bearer",
      tokenHash: hash,
      expiresAt: Date.now() + 60_000,
      actor: user("alice"),
    });
  const ownerEntries = async (t: ReturnType<typeof make>) =>
    (
      await t.query(api.audit.list, {
        ...org,
        view: "owner",
        paginationOpts: { numItems: 100, cursor: null },
      })
    ).page.map((e) => e.action);
  const accept = (t: ReturnType<typeof make>, hash: string) =>
    t.mutation(api.invitations.accept, {
      tokenHash: hash,
      subject: "staff",
      replaceIfBelow: [],
      actor: user("staff"),
    });

  test("hidden-grant invitation: owner sees none of its entries", async () => {
    const t = await setup();
    const id = await invite(t, "hidden", "h1");
    await t.mutation(api.invitations.revoke, { invitationId: id, actor: sys });
    await invite(t, "hidden", "h2");
    await accept(t, "h2");
    const actions = await ownerEntries(t);
    expect(actions.some((a) => a.startsWith("invitation."))).toBe(false);
    expect(actions.some((a) => a.startsWith("grant."))).toBe(false);
  });

  test("afterClose invitation: entries appear only after its grant closes", async () => {
    const t = await setup();
    await invite(t, "afterClose", "a1");
    expect(
      (await ownerEntries(t)).some((a) => a.startsWith("invitation.")),
    ).toBe(false); // never accepted
    await accept(t, "a1");
    expect(
      (await ownerEntries(t)).some((a) => a.startsWith("invitation.")),
    ).toBe(false);
    const g = (await t.run((ctx) => ctx.db.query("grants").collect()))[0];
    await t.mutation(api.grants.close, {
      grantId: g?._id as never,
      actor: sys,
    });
    const after = await ownerEntries(t);
    expect(after).toContain("invitation.created");
    expect(after).toContain("invitation.accepted");
  });

  test("visible-grant and plain invitations stay visible", async () => {
    const t = await setup();
    await invite(t, "visible", "v1");
    expect(await ownerEntries(t)).toContain("invitation.created");
  });

  test("an unstamped legacy entry is decided by lookup", async () => {
    const t = await setup();
    const hiddenInv = await invite(t, "hidden", "l1");
    const visibleInv = await invite(t, "visible", "l2");
    await t.run(async (ctx) => {
      for (const id of [hiddenInv, visibleInv]) {
        await ctx.db.insert("audit", {
          at: Date.now() + 1,
          actor: sys,
          action: "invitation.revoked",
          kind: "org",
          scopeId: "acme",
          invitationId: id,
          reason: id === hiddenInv ? "legacy-hidden" : "legacy-visible",
        });
      }
    });
    const reasons = (
      await t.query(api.audit.list, {
        ...org,
        view: "owner",
        paginationOpts: { numItems: 100, cursor: null },
      })
    ).page.map((e) => e.reason);
    expect(reasons).toContain("legacy-visible");
    expect(reasons).not.toContain("legacy-hidden");
  });
});

describe("changes made through a grant", () => {
  const ownerActions = async (t: ReturnType<typeof make>) =>
    (
      await t.query(api.audit.list, {
        ...org,
        view: "owner",
        paginationOpts: { numItems: 100, cursor: null },
      })
    ).page.map((e) => `${e.action}:${e.subject ?? ""}`);

  test("entries carry the acting grant, so the owner view follows its visibility", async () => {
    const t = await setup();
    const hidden = await grant(t, "hal", {
      role: "admin",
      visibility: "hidden",
      actor: sys,
    });
    const late = await grant(t, "lea", {
      role: "admin",
      visibility: "afterClose",
      actor: sys,
    });
    const shown = await grant(t, "vic", { role: "admin", actor: sys });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "h1",
      role: "viewer",
      actor: user("hal"),
      actingGrantIds: [hidden],
    });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "l1",
      role: "viewer",
      actor: user("lea"),
      actingGrantIds: [late],
    });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "v1",
      role: "viewer",
      actor: user("vic"),
      actingGrantIds: [shown],
    });
    const [h1] = await auditOf(t, "member.assigned").then((rows) =>
      rows.filter((r) => r.subject === "h1"),
    );
    expect(h1).toMatchObject({ grantId: hidden, grantVisibility: "hidden" });
    let seen = await ownerActions(t);
    expect(seen).toContain("member.assigned:v1");
    expect(seen).not.toContain("member.assigned:h1");
    expect(seen).not.toContain("member.assigned:l1");

    // Every change the grant holder makes is stamped.
    await t.mutation(api.members.suspend, {
      ...org,
      subject: "l1",
      actor: user("lea"),
      actingGrantIds: [late],
    });
    await t.mutation(api.members.resume, {
      ...org,
      subject: "l1",
      actor: user("lea"),
      actingGrantIds: [late],
    });
    const inv = await t.mutation(api.invitations.create, {
      ...org,
      role: "viewer",
      target: "x",
      bind: "bearer",
      tokenHash: "hash-acting-1",
      expiresAt: Date.now() + 3_600_000,
      actor: user("lea"),
      actingGrantIds: [late],
    });
    await t.mutation(api.invitations.revoke, {
      invitationId: inv,
      actor: user("lea"),
      actingGrantIds: [late],
    });
    const opened = await t.mutation(api.grants.open, {
      ...org,
      subject: "sue",
      role: "viewer",
      grantKind: "support",
      reason: "ticket",
      visibility: "visible",
      expiresAt: Date.now() + 3_600_000,
      actor: user("lea"),
      actingGrantIds: [late],
    });
    await t.mutation(api.grants.close, {
      grantId: opened,
      actor: user("lea"),
      actingGrantIds: [late],
    });
    await t.mutation(api.members.revoke, {
      ...org,
      subject: "l1",
      actor: user("lea"),
      actingGrantIds: [late],
    });
    seen = await ownerActions(t);
    for (const hiddenWhileOpen of [
      "member.suspended:l1",
      "member.resumed:l1",
      "member.revoked:l1",
      "invitation.created:",
      "invitation.revoked:",
      "grant.opened:sue",
      "grant.closed:sue",
    ]) {
      expect(seen).not.toContain(hiddenWhileOpen);
    }
    // Once Lea's grant closes, what she did is shown, the entries about
    // Sue's visible grant included.
    await t.mutation(api.grants.close, { grantId: late, actor: sys });
    seen = await ownerActions(t);
    expect(seen).toContain("member.assigned:l1");
    expect(seen).toContain("member.revoked:l1");
    expect(seen).toContain("invitation.created:");
    expect(seen).toContain("grant.opened:sue");
    expect(seen).not.toContain("member.assigned:h1");
  });

  test("an entry about one afterClose grant made through another stays hidden until both close", async () => {
    const t = await setup();
    const late = await grant(t, "lea", {
      role: "admin",
      visibility: "afterClose",
      actor: sys,
    });
    const other = await t.mutation(api.grants.open, {
      ...org,
      subject: "oz",
      role: "viewer",
      grantKind: "breakglass",
      reason: "incident",
      visibility: "afterClose",
      expiresAt: Date.now() + 3_600_000,
      actor: user("lea"),
      actingGrantIds: [late],
    });
    const [entry] = (await auditOf(t, "grant.opened")).filter(
      (e) => e.subject === "oz",
    );
    expect(entry).toMatchObject({
      grantId: other,
      actingGrantId: late,
      actingGrantVisibility: "afterClose",
    });
    expect(await ownerActions(t)).not.toContain("grant.opened:oz");
    // Closing the entry's own grant is not enough while Lea's is open.
    await t.mutation(api.grants.close, { grantId: other, actor: sys });
    expect(await ownerActions(t)).not.toContain("grant.opened:oz");
    await t.mutation(api.grants.close, { grantId: late, actor: sys });
    expect(await ownerActions(t)).toContain("grant.opened:oz");
  });

  test("with several acting grants, the strictest decides", async () => {
    const t = await setup();
    const shown = await grant(t, "vic", { role: "admin", actor: sys });
    const hidden = await grant(t, "vic", {
      role: "viewer",
      visibility: "hidden",
      actor: sys,
    });
    await t.mutation(api.invitations.create, {
      ...org,
      role: "viewer",
      target: "x",
      bind: "bearer",
      tokenHash: "hash-acting-2",
      expiresAt: Date.now() + 3_600_000,
      actor: user("vic"),
      actingGrantIds: [shown, hidden],
    });
    const [entry] = await auditOf(t, "invitation.created");
    expect(entry).toMatchObject({ actingGrantVisibility: "hidden" });
    expect(await ownerActions(t)).not.toContain("invitation.created:");
  });
});

describe("audit.redactEmail", () => {
  const invite = (
    t: ReturnType<typeof make>,
    target: string,
    tokenHash: string,
    over: Record<string, unknown> = {},
  ) =>
    t.mutation(api.invitations.create, {
      ...org,
      role: "editor",
      target,
      bind: "email",
      tokenHash,
      expiresAt: Date.now() + 60_000,
      actor: user("alice"),
      ...over,
    });

  test("deletes invitations to the email and scrubs it from their entries", async () => {
    const t = await setup();
    await invite(t, "Ana@Example.com", "h-ana-1");
    const revoked = await invite(t, "ana@example.com", "h-ana-2");
    await t.mutation(api.invitations.revoke, {
      invitationId: revoked,
      actor: user("alice"),
    });
    await invite(t, "ana@example.com", "h-ana-3");
    await t.mutation(api.invitations.accept, {
      tokenHash: "h-ana-3",
      subject: "ana",
      email: "ana@example.com",
      emailVerified: true,
      replaceIfBelow: [],
      actor: user("ana"),
    });
    await invite(t, "ben@example.com", "h-ben");

    expect(
      await t.mutation(api.audit.redactEmail, {
        email: " ANA@example.com ",
        actor: sys,
        reason: "erasure request",
      }),
    ).toEqual({ more: false });

    const dump = await t.run(async (ctx) =>
      JSON.stringify({
        i: await ctx.db.query("invitations").collect(),
        a: await ctx.db.query("audit").collect(),
      }),
    );
    expect(dump.toLowerCase()).not.toContain("ana@example.com");
    expect(dump).toContain("ben@example.com");
    const [entry] = await auditOf(t, "subject.redacted");
    expect(entry).toMatchObject({
      actor: sys,
      kind: "*",
      scopeId: "*",
      reason: "erasure request",
      metadata: { email: true, more: false },
    });
    expect(entry?.subject?.startsWith("redacted:")).toBe(true);
    // The membership Ana gained stays: erasing the email is not erasing her.
    expect(
      await t.query(api.members.get, { ...org, subject: "ana" }),
    ).not.toBeNull();
    // Nothing left: a further call changes nothing and writes nothing.
    expect(
      await t.mutation(api.audit.redactEmail, {
        email: "ana@example.com",
        actor: sys,
      }),
    ).toEqual({ more: false });
    expect(await auditOf(t, "subject.redacted")).toHaveLength(1);
    expect(
      await code(
        t.mutation(api.audit.redactEmail, { email: "  ", actor: sys }),
      ),
    ).toBe("INVALID");
  });

  test("works in batches of 500 invitations", async () => {
    const t = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await ctx.db.insert("invitations", {
          ...org,
          role: "editor",
          target: "ana@example.com",
          bind: "email",
          tokenHash: `h-bulk-${i}`,
          createdBy: sys,
          createdAt: 0,
          expiresAt: 1,
        });
      }
    });
    const call = () =>
      t.mutation(api.audit.redactEmail, {
        email: "ana@example.com",
        actor: sys,
      });
    expect(await call()).toEqual({ more: true });
    expect(await call()).toEqual({ more: false });
    expect(
      await t.run((ctx) => ctx.db.query("invitations").collect()),
    ).toHaveLength(0);
    const entries = await auditOf(t, "subject.redacted");
    expect(entries.map((e) => e.metadata)).toEqual([
      { email: true, more: true },
      { email: true, more: false },
    ]);
  });
});
