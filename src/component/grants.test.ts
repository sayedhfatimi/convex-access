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

const grantArgs = (over: Record<string, unknown> = {}) => ({
  ...org,
  subject: "bob",
  role: "support",
  grantKind: "support",
  reason: "ticket 42",
  visibility: "visible" as const,
  expiresAt: Date.now() + 60_000,
  actor: user("alice"),
  ...over,
});

const auditOf = (t: ReturnType<typeof make>, action?: string) =>
  t.run(async (ctx) =>
    (await ctx.db.query("audit").collect()).filter(
      (a) => action === undefined || a.action === action,
    ),
  );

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

describe("grants", () => {
  test("open requires a reason and a future expiry", async () => {
    const t = await setup();
    expect(
      await code(t.mutation(api.grants.open, grantArgs({ reason: "  " }))),
    ).toBe("INVALID");
    expect(
      await code(
        t.mutation(api.grants.open, grantArgs({ expiresAt: Date.now() })),
      ),
    ).toBe("INVALID");
    expect(
      await code(
        t.mutation(api.grants.open, grantArgs({ scopeId: "missing" })),
      ),
    ).toBe("NOT_FOUND");
    expect(await auditOf(t, "grant.opened")).toHaveLength(0);
    const id = await t.mutation(api.grants.open, grantArgs());
    expect(typeof id).toBe("string");
    const opened = await auditOf(t, "grant.opened");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ subject: "bob", reason: "ticket 42" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  test("expiry closes the grant at expiresAt", async () => {
    const t = await setup();
    const expiresAt = Date.now() + 60_000;
    const id = await t.mutation(api.grants.open, grantArgs({ expiresAt }));
    vi.advanceTimersByTime(59_999);
    await t.finishInProgressScheduledFunctions();
    expect(Date.now()).toBe(expiresAt - 1);
    expect((await t.query(api.grants.get, { grantId: id }))?.closedAt).toBe(
      undefined,
    );
    expect(
      (await t.query(api.lookup.get, { ...org, subject: "bob" })).grants,
    ).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect(Date.now()).toBe(expiresAt);
    const g = await t.query(api.grants.get, { grantId: id });
    expect(g).toMatchObject({
      closeReason: "expired",
      closedBy: { type: "system", name: "expiry" },
    });
    expect(await auditOf(t, "grant.expired")).toHaveLength(1);
    expect(
      (await t.query(api.lookup.get, { ...org, subject: "bob" })).grants,
    ).toHaveLength(0);
  });

  test("close cancels the scheduled expiry and is idempotent", async () => {
    const t = await setup();
    const id = await t.mutation(api.grants.open, grantArgs());
    await t.mutation(api.grants.close, {
      grantId: id,
      actor: user("alice"),
      reason: "done",
    });
    await t.mutation(api.grants.close, { grantId: id, actor: user("alice") });
    expect(await auditOf(t, "grant.closed")).toHaveLength(1);
    const g = await t.query(api.grants.get, { grantId: id });
    expect(g).toMatchObject({ closeReason: "revoked" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await auditOf(t, "grant.expired")).toHaveLength(0);
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.every((j) => j.state.kind === "canceled")).toBe(true);
  });

  test("markSession records each session once", async () => {
    const t = await setup();
    const id = await t.mutation(api.grants.open, grantArgs());
    expect(
      await t.mutation(api.grants.markSession, {
        grantId: id,
        sessionKey: "s1",
      }),
    ).toBe(true);
    expect(
      await t.mutation(api.grants.markSession, {
        grantId: id,
        sessionKey: "s1",
      }),
    ).toBe(false);
    expect(
      await t.mutation(api.grants.markSession, {
        grantId: id,
        sessionKey: "s2",
      }),
    ).toBe(true);
    expect(await auditOf(t, "grant.sessionOpened")).toHaveLength(2);
    for (let i = 0; i < 105; i++) {
      await t.mutation(api.grants.markSession, {
        grantId: id,
        sessionKey: `k${i}`,
      });
    }
    const g = await t.run((ctx) => ctx.db.get(id as never));
    expect((g as { sessionKeys: string[] }).sessionKeys).toHaveLength(100);
    await t.mutation(api.grants.close, { grantId: id, actor: sys });
    expect(
      await t.mutation(api.grants.markSession, {
        grantId: id,
        sessionKey: "late",
      }),
    ).toBe(false);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  test("owner view hides hidden grants and shows afterClose grants only once closed", async () => {
    const t = await setup();
    const vis = await t.mutation(api.grants.open, grantArgs({ subject: "v1" }));
    const after = await t.mutation(
      api.grants.open,
      grantArgs({ subject: "v2", visibility: "afterClose" }),
    );
    const hidden = await t.mutation(
      api.grants.open,
      grantArgs({ subject: "v3", visibility: "hidden" }),
    );
    const ids = async (view: "owner" | "admin", includeClosed: boolean) =>
      (await t.query(api.grants.list, { ...org, view, includeClosed })).map(
        (g) => g.grantId,
      );
    expect(new Set(await ids("owner", false))).toEqual(new Set([vis]));
    expect(new Set(await ids("admin", false))).toEqual(
      new Set([vis, after, hidden]),
    );
    await t.mutation(api.grants.close, { grantId: after, actor: sys });
    await t.mutation(api.grants.close, { grantId: hidden, actor: sys });
    expect(new Set(await ids("owner", false))).toEqual(new Set([vis]));
    expect(new Set(await ids("owner", true))).toEqual(new Set([vis, after]));
    expect(new Set(await ids("admin", true))).toEqual(
      new Set([vis, after, hidden]),
    );
    const list = await t.query(api.grants.list, {
      ...org,
      view: "admin",
      includeClosed: true,
    });
    expect(list.map((g) => g.grantId)[0]).toBe(hidden);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  test("list with includeClosed false finds an open grant older than 200 closed ones", async () => {
    const t = await setup();
    const openId = await t.mutation(api.grants.open, grantArgs());
    await t.run(async (ctx) => {
      for (let i = 0; i < 205; i++) {
        await ctx.db.insert("grants", {
          ...org,
          subject: `c${i}`,
          role: "support",
          grantKind: "support",
          reason: "old",
          visibility: "visible",
          openedBy: sys,
          openedAt: 1,
          expiresAt: 2,
          closedAt: 3,
          closedBy: sys,
          closeReason: "expired",
          sessionKeys: [],
        });
      }
    });
    const open = await t.query(api.grants.list, {
      ...org,
      view: "admin",
      includeClosed: false,
    });
    expect(open.map((g) => g.grantId)).toEqual([openId]);
    const all = await t.query(api.grants.list, {
      ...org,
      view: "admin",
      includeClosed: true,
    });
    expect(all).toHaveLength(200);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  test("ofSubject returns the subject's open grants, with suspended from their membership", async () => {
    const t = await setup();
    await t.mutation(api.scopes.create, {
      kind: "team",
      scopeId: "red",
      actor: sys,
    });
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "viewer",
      actor: sys,
    });
    await t.mutation(api.members.suspend, {
      ...org,
      subject: "bob",
      actor: sys,
    });
    const expiresAt = Date.now() + 60_000;
    const inOrg = await t.mutation(
      api.grants.open,
      grantArgs({ visibility: "hidden", expiresAt }),
    );
    const inTeam = await t.mutation(
      api.grants.open,
      grantArgs({ kind: "team", scopeId: "red", expiresAt }),
    );
    const closed = await t.mutation(api.grants.open, grantArgs());
    await t.mutation(api.grants.close, { grantId: closed, actor: sys });
    await t.mutation(api.grants.open, grantArgs({ subject: "carol" }));

    const mine = await t.query(api.grants.ofSubject, { subject: "bob" });
    expect(mine).toEqual([
      {
        grantId: inOrg,
        kind: "org",
        scopeId: "acme",
        role: "support",
        grantKind: "support",
        reason: "ticket 42",
        expiresAt,
        suspended: true,
      },
      {
        grantId: inTeam,
        kind: "team",
        scopeId: "red",
        role: "support",
        grantKind: "support",
        reason: "ticket 42",
        expiresAt,
        suspended: false,
      },
    ]);
    const teams = await t.query(api.grants.ofSubject, {
      subject: "bob",
      kind: "team",
    });
    expect(teams.map((g) => g.grantId)).toEqual([inTeam]);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  test("ofSubject finds an open grant behind more than 200 closed ones", async () => {
    const t = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 205; i++) {
        await ctx.db.insert("grants", {
          ...org,
          subject: "bob",
          role: "support",
          grantKind: "support",
          reason: "old",
          visibility: "visible",
          openedBy: sys,
          openedAt: 1,
          expiresAt: 2,
          closedAt: 3,
          closedBy: sys,
          closeReason: "expired",
          sessionKeys: [],
        });
      }
    });
    const openId = await t.mutation(api.grants.open, grantArgs());
    const mine = await t.query(api.grants.ofSubject, { subject: "bob" });
    expect(mine.map((g) => g.grantId)).toEqual([openId]);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  test("markSession refuses an expired grant whose expiry job has not run", async () => {
    const t = await setup();
    const expiresAt = Date.now() + 60_000;
    const id = await t.mutation(api.grants.open, grantArgs({ expiresAt }));
    vi.setSystemTime(expiresAt);
    expect(
      await t.mutation(api.grants.markSession, {
        grantId: id,
        sessionKey: "s",
      }),
    ).toBe(false);
    expect(await auditOf(t, "grant.sessionOpened")).toHaveLength(0);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});
