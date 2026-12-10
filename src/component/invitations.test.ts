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
const HOUR = 3_600_000;

async function setup() {
  const t = make();
  await t.mutation(api.scopes.create, {
    ...org,
    owner: { subject: "alice", role: "admin" },
    actor: sys,
  });
  return t;
}

let n = 0;
const createArgs = (over: Record<string, unknown> = {}) => ({
  ...org,
  role: "member",
  target: "someone",
  bind: "bearer" as const,
  tokenHash: `hash-${++n}-deadbeef`,
  expiresAt: Date.now() + HOUR,
  actor: user("alice"),
  ...over,
});

const acceptArgs = (tokenHash: string, over: Record<string, unknown> = {}) => ({
  tokenHash,
  subject: "bob",
  replaceIfBelow: [] as string[],
  actor: user("bob"),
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

describe("invitations", () => {
  test("an invitation is accepted once", async () => {
    const t = await setup();
    const args = createArgs();
    await t.mutation(api.invitations.create, args);
    const res = await t.mutation(
      api.invitations.accept,
      acceptArgs(args.tokenHash),
    );
    expect(res).toEqual({ ...org, outcome: "membership", role: "member" });
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toMatchObject({ role: "member", isOwner: false });
    expect(
      await code(
        t.mutation(api.invitations.accept, acceptArgs(args.tokenHash)),
      ),
    ).toBe("CONFLICT");
    expect(
      await code(
        t.mutation(
          api.invitations.accept,
          acceptArgs(args.tokenHash, { subject: "carol" }),
        ),
      ),
    ).toBe("CONFLICT");
    expect(await auditOf(t, "invitation.accepted")).toHaveLength(1);
    expect(await auditOf(t, "member.assigned")).toHaveLength(1); // bob (the owner is created by scopes.create)
  });

  test("unknown hash is NOT_FOUND", async () => {
    const t = await setup();
    expect(
      await code(t.mutation(api.invitations.accept, acceptArgs("nope"))),
    ).toBe("NOT_FOUND");
  });

  test("expired and revoked invitations are refused", async () => {
    const t = await setup();
    const a = createArgs();
    await t.mutation(api.invitations.create, a);
    vi.advanceTimersByTime(HOUR);
    expect(
      await code(t.mutation(api.invitations.accept, acceptArgs(a.tokenHash))),
    ).toBe("INVALID");
    expect(await auditOf(t, "invitation.accepted")).toHaveLength(0);

    const b = createArgs();
    const id = await t.mutation(api.invitations.create, b);
    await t.mutation(api.invitations.revoke, {
      invitationId: id,
      actor: user("alice"),
    });
    expect(await auditOf(t, "invitation.revoked")).toHaveLength(1);
    expect(
      await code(t.mutation(api.invitations.accept, acceptArgs(b.tokenHash))),
    ).toBe("CONFLICT");
    expect(
      await code(
        t.mutation(api.invitations.revoke, {
          invitationId: id,
          actor: user("alice"),
        }),
      ),
    ).toBe("CONFLICT");
  });

  test("email binding normalises and requires verification", async () => {
    const t = await setup();
    const a = createArgs({ bind: "email", target: " Ana@Example.COM " });
    await t.mutation(api.invitations.create, a);
    const peeked = await t.query(api.invitations.peek, {
      tokenHash: a.tokenHash,
    });
    expect(peeked?.target).toBe("ana@example.com");
    for (const bad of [
      { email: "ana@example.com", emailVerified: false },
      { email: "ana@example.com" },
      { email: "other@example.com", emailVerified: true },
      {},
    ]) {
      expect(
        await code(
          t.mutation(
            api.invitations.accept,
            acceptArgs(a.tokenHash, { subject: "ana", ...bad }),
          ),
        ),
      ).toBe("FORBIDDEN");
    }
    // failed attempts do not consume the invitation or audit anything
    expect(await auditOf(t, "invitation.accepted")).toHaveLength(0);
    const ok = await t.mutation(
      api.invitations.accept,
      acceptArgs(a.tokenHash, {
        subject: "ana",
        email: "ana@example.com",
        emailVerified: true,
      }),
    );
    expect(ok.outcome).toBe("membership");

    const b = createArgs({ bind: "bearer", target: "ana@example.com" });
    await t.mutation(api.invitations.create, b);
    const r = await t.mutation(
      api.invitations.accept,
      acceptArgs(b.tokenHash, { email: "x@y.z", emailVerified: false }),
    );
    expect(r.outcome).toBe("membership");
  });

  test("an invitation carrying a grant opens an expiring grant on acceptance", async () => {
    const t = await setup();
    const a = createArgs({
      role: "support",
      grant: {
        grantKind: "support",
        reason: "ticket 7",
        durationMs: 60_000,
        visibility: "visible",
      },
    });
    await t.mutation(api.invitations.create, a);
    const t0 = Date.now();
    const res = await t.mutation(
      api.invitations.accept,
      acceptArgs(a.tokenHash),
    );
    expect(res.outcome).toBe("grant");
    if (res.outcome !== "grant") throw new Error("expected grant");
    const grant = await t.run(async (ctx) => await ctx.db.get(res.grantId));
    expect(grant).toMatchObject({
      subject: "bob",
      role: "support",
      grantKind: "support",
      reason: "ticket 7",
      visibility: "visible",
    });
    expect(grant?.expiresAt).toBeGreaterThanOrEqual(t0 + 60_000);
    expect(grant?.expiresAt).toBeLessThan(t0 + 61_000);
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toBeNull();
    const opened = await auditOf(t, "grant.opened");
    expect(opened).toHaveLength(1);
    expect(opened[0]?.invitationId).toBeDefined();
    expect(await auditOf(t, "invitation.accepted")).toHaveLength(1);
    expect(await auditOf(t, "member.assigned")).toHaveLength(0);
  });

  test("an existing member is raised only below the invited role", async () => {
    const t = await setup();
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "viewer",
      actor: sys,
    });
    const a = createArgs({ role: "member" });
    await t.mutation(api.invitations.create, a);
    const res = await t.mutation(
      api.invitations.accept,
      acceptArgs(a.tokenHash, { replaceIfBelow: ["viewer"] }),
    );
    expect(res).toMatchObject({ outcome: "membership", role: "member" });
    expect(await auditOf(t, "member.roleChanged")).toHaveLength(1);

    // an equal or higher role stays; only invitation.accepted is written
    const b = createArgs({ role: "viewer" });
    await t.mutation(api.invitations.create, b);
    const kept = await t.mutation(
      api.invitations.accept,
      acceptArgs(b.tokenHash, { replaceIfBelow: [] }),
    );
    expect(kept).toMatchObject({ outcome: "membership", role: "member" });
    expect(await auditOf(t, "member.roleChanged")).toHaveLength(1);
    expect(await auditOf(t, "invitation.accepted")).toHaveLength(2);
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toMatchObject({ role: "member" });
  });

  test("acceptance never touches the owner flag and refuses a suspended member", async () => {
    const t = await setup();
    // Created by the system: nobody accepts their own invitation.
    const a = createArgs({ role: "admin", actor: sys });
    await t.mutation(api.invitations.create, a);
    await t.mutation(
      api.invitations.accept,
      acceptArgs(a.tokenHash, { subject: "alice", replaceIfBelow: ["admin"] }),
    );
    expect(
      await t.query(api.members.get, { ...org, subject: "alice" }),
    ).toMatchObject({ isOwner: true });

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
    const b = createArgs();
    await t.mutation(api.invitations.create, b);
    expect(
      await code(
        t.mutation(
          api.invitations.accept,
          acceptArgs(b.tokenHash, { replaceIfBelow: ["viewer"] }),
        ),
      ),
    ).toBe("CONFLICT");
    expect(
      (await t.query(api.invitations.peek, { tokenHash: b.tokenHash }))?.state,
    ).toBe("pending");
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toMatchObject({ role: "viewer", suspended: true });
  });

  test("peek reports state without accepting; list filters and hides the hash", async () => {
    const t = await setup();
    expect(
      await t.query(api.invitations.peek, { tokenHash: "nope" }),
    ).toBeNull();
    const a = createArgs({ role: "support" });
    const id = await t.mutation(api.invitations.create, a);
    const peek = await t.query(api.invitations.peek, {
      tokenHash: a.tokenHash,
    });
    expect(peek).toMatchObject({
      invitationId: id,
      ...org,
      role: "support",
      bind: "bearer",
      state: "pending",
    });
    expect(JSON.stringify(peek)).not.toContain(a.tokenHash);
    expect(
      (await t.query(api.invitations.peek, { tokenHash: a.tokenHash }))?.state,
    ).toBe("pending");

    const b = createArgs();
    await t.mutation(api.invitations.create, b);
    await t.mutation(api.invitations.accept, acceptArgs(b.tokenHash));
    const c = createArgs();
    const cid = await t.mutation(api.invitations.create, c);
    await t.mutation(api.invitations.revoke, {
      invitationId: cid,
      actor: user("alice"),
    });
    const d = createArgs({ expiresAt: Date.now() + 10 });
    await t.mutation(api.invitations.create, d);
    vi.advanceTimersByTime(20);

    const states = async (
      state?: "pending" | "accepted" | "revoked" | "expired",
    ) =>
      (
        await t.query(api.invitations.list, { ...org, state, view: "admin" })
      ).map((i) => i.state);
    expect(await states()).toEqual([
      "expired",
      "revoked",
      "accepted",
      "pending",
    ]);
    expect(await states("accepted")).toEqual(["accepted"]);
    expect(await states("expired")).toEqual(["expired"]);
    expect(await states("pending")).toEqual(["pending"]);
    const all = await t.query(api.invitations.list, { ...org, view: "admin" });
    expect(JSON.stringify(all)).not.toContain("hash-");
  });

  test("the owner view hides invitations carrying a hidden grant, and afterClose ones until their grant closes", async () => {
    const t = await setup();
    const grant = (visibility: "visible" | "afterClose" | "hidden") => ({
      grantKind: "support",
      reason: "r",
      durationMs: HOUR,
      visibility,
    });
    await t.mutation(api.invitations.create, createArgs({ role: "plain" }));
    await t.mutation(
      api.invitations.create,
      createArgs({ role: "visible", grant: grant("visible") }),
    );
    await t.mutation(
      api.invitations.create,
      createArgs({ role: "hidden", grant: grant("hidden") }),
    );
    const late = createArgs({ role: "late", grant: grant("afterClose") });
    await t.mutation(api.invitations.create, late);
    const roles = async (view: "owner" | "admin") =>
      (await t.query(api.invitations.list, { ...org, view }))
        .map((i) => i.role)
        .sort();
    expect(await roles("admin")).toEqual([
      "hidden",
      "late",
      "plain",
      "visible",
    ]);
    expect(await roles("owner")).toEqual(["plain", "visible"]);
    const opened = await t.mutation(
      api.invitations.accept,
      acceptArgs(late.tokenHash),
    );
    expect(await roles("owner")).toEqual(["plain", "visible"]);
    if (opened.outcome !== "grant") throw new Error("expected a grant");
    await t.mutation(api.grants.close, {
      grantId: opened.grantId,
      actor: sys,
    });
    expect(await roles("owner")).toEqual(["late", "plain", "visible"]);
  });

  test("the audit trail never contains the token hash", async () => {
    const t = await setup();
    const a = createArgs({ bind: "email", target: "ana@example.com" });
    const id = await t.mutation(api.invitations.create, a);
    await t.mutation(
      api.invitations.accept,
      acceptArgs(a.tokenHash, {
        subject: "ana",
        email: "ana@example.com",
        emailVerified: true,
      }),
    );
    const b = createArgs();
    const bid = await t.mutation(api.invitations.create, b);
    await t.mutation(api.invitations.revoke, {
      invitationId: bid,
      actor: user("alice"),
    });
    expect(id).toBeDefined();
    const rows = await auditOf(t);
    expect(rows.some((r) => r.action === "invitation.created")).toBe(true);
    for (const row of rows) {
      expect(JSON.stringify(row)).not.toContain(a.tokenHash);
      expect(JSON.stringify(row)).not.toContain(b.tokenHash);
    }
  });

  test("create validates scope and expiry", async () => {
    const t = await setup();
    expect(
      await code(
        t.mutation(api.invitations.create, createArgs({ scopeId: "missing" })),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        t.mutation(
          api.invitations.create,
          createArgs({ expiresAt: Date.now() }),
        ),
      ),
    ).toBe("INVALID");
  });

  test("a blank or malformed email target is refused, and a blank email never binds", async () => {
    const t = await setup();
    for (const target of ["", "  ", "no-at-sign"]) {
      expect(
        await code(
          t.mutation(
            api.invitations.create,
            createArgs({ bind: "email", target }),
          ),
        ),
      ).toBe("INVALID");
    }
    // a legacy row with a blank target still cannot be accepted with a blank email
    const a = createArgs({ bind: "email", target: "ana@example.com" });
    await t.mutation(api.invitations.create, a);
    expect(
      await code(
        t.mutation(
          api.invitations.accept,
          acceptArgs(a.tokenHash, { email: "", emailVerified: true }),
        ),
      ),
    ).toBe("FORBIDDEN");
    const blank = createArgs({ bind: "email", target: "" });
    await t.run(async (ctx) => {
      await ctx.db.insert("invitations", {
        kind: "org",
        scopeId: "acme",
        role: "member",
        target: "",
        bind: "email",
        tokenHash: blank.tokenHash,
        createdBy: sys,
        createdAt: Date.now(),
        expiresAt: Date.now() + HOUR,
      });
    });
    expect(
      await code(
        t.mutation(
          api.invitations.accept,
          acceptArgs(blank.tokenHash, { email: "", emailVerified: true }),
        ),
      ),
    ).toBe("FORBIDDEN");
  });

  test("a duplicate token hash is a CONFLICT", async () => {
    const t = await setup();
    const a = createArgs();
    await t.mutation(api.invitations.create, a);
    expect(
      await code(
        t.mutation(
          api.invitations.create,
          createArgs({ tokenHash: a.tokenHash }),
        ),
      ),
    ).toBe("CONFLICT");
    expect(await auditOf(t, "invitation.created")).toHaveLength(1);
  });

  test("revoke with a scope refuses another scope's invitation as NOT_FOUND", async () => {
    const t = await setup();
    const id = await t.mutation(api.invitations.create, createArgs());
    expect(
      await code(
        t.mutation(api.invitations.revoke, {
          invitationId: id,
          actor: user("alice"),
          scope: { kind: "org", scopeId: "other" },
        }),
      ),
    ).toBe("NOT_FOUND");
    await t.mutation(api.invitations.revoke, {
      invitationId: id,
      actor: user("alice"),
      scope: org,
      reason: "sent to the wrong person",
    });
    const [entry] = await auditOf(t, "invitation.revoked");
    expect(entry).toMatchObject({ reason: "sent to the wrong person" });
  });

  test("the invitation's creator can't accept it: not as a membership, not as a grant", async () => {
    const t = await setup();
    const membership = createArgs({ actor: user("sam") });
    await t.mutation(api.invitations.create, membership);
    expect(
      await code(
        t.mutation(
          api.invitations.accept,
          acceptArgs(membership.tokenHash, {
            subject: "sam",
            actor: user("sam"),
          }),
        ),
      ),
    ).toBe("FORBIDDEN");
    const renewal = createArgs({
      actor: user("sam"),
      grant: {
        grantKind: "support",
        reason: "renew",
        durationMs: HOUR,
        visibility: "visible",
      },
    });
    await t.mutation(api.invitations.create, renewal);
    expect(
      await code(
        t.mutation(
          api.invitations.accept,
          acceptArgs(renewal.tokenHash, { subject: "sam", actor: sys }),
        ),
      ),
    ).toBe("FORBIDDEN");
    expect(await auditOf(t, "invitation.accepted")).toHaveLength(0);
    // Someone else accepts it fine.
    await t.mutation(api.invitations.accept, acceptArgs(renewal.tokenHash));
  });

  test("access an invitation creates links the invitation; a later assign drops the link", async () => {
    const t = await setup();
    // a grant
    const g = createArgs({
      role: "support",
      grant: {
        grantKind: "support",
        reason: "r",
        durationMs: HOUR,
        visibility: "visible",
      },
    });
    const gId = await t.mutation(api.invitations.create, g);
    const opened = await t.mutation(
      api.invitations.accept,
      acceptArgs(g.tokenHash),
    );
    if (opened.outcome !== "grant") throw new Error("expected a grant");
    expect(
      await t.query(api.grants.get, { grantId: opened.grantId }),
    ).toMatchObject({
      invitationId: gId,
      openedBy: user("bob"),
    });
    // a membership
    const m = createArgs({ role: "viewer" });
    const mId = await t.mutation(api.invitations.create, m);
    await t.mutation(api.invitations.accept, acceptArgs(m.tokenHash));
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toMatchObject({
      role: "viewer",
      invitationId: mId,
      grantedBy: user("bob"),
    });
    // a raise through a second invitation links the newer one
    const r = createArgs({ role: "member" });
    const rId = await t.mutation(api.invitations.create, r);
    await t.mutation(
      api.invitations.accept,
      acceptArgs(r.tokenHash, { replaceIfBelow: ["viewer"] }),
    );
    expect(
      await t.query(api.members.get, { ...org, subject: "bob" }),
    ).toMatchObject({
      role: "member",
      invitationId: rId,
    });
    // an admin's assign replaces grantedBy and drops the link
    await t.mutation(api.members.assign, {
      ...org,
      subject: "bob",
      role: "viewer",
      actor: user("alice"),
    });
    const after = await t.query(api.members.get, { ...org, subject: "bob" });
    expect(after).toMatchObject({ role: "viewer", grantedBy: user("alice") });
    expect(after?.invitationId).toBeUndefined();
    // a direct grant and a direct membership carry no link
    const direct = await t.mutation(api.grants.open, {
      ...org,
      subject: "cy",
      role: "support",
      grantKind: "support",
      reason: "r",
      visibility: "visible",
      expiresAt: Date.now() + HOUR,
      actor: user("alice"),
    });
    expect(
      (await t.query(api.grants.get, { grantId: direct }))?.invitationId,
    ).toBeUndefined();
    expect(
      (await t.query(api.members.get, { ...org, subject: "alice" }))
        ?.invitationId,
    ).toBeUndefined();
  });

  test("the link is left out when the invitation's creator acted through a grant the owner can't see", async () => {
    const t = await setup();
    const acting = async (
      subject: string,
      visibility: "visible" | "afterClose" | "hidden",
    ) =>
      await t.mutation(api.grants.open, {
        ...org,
        subject,
        role: "admin",
        grantKind: "support",
        reason: "r",
        visibility,
        expiresAt: Date.now() + HOUR,
        actor: sys,
      });
    const linkOf = async (
      creator: string,
      visibility: "visible" | "afterClose" | "hidden",
      invitee: string,
    ) => {
      const via = await acting(creator, visibility);
      const a = createArgs({
        role: "viewer",
        actor: user(creator),
        actingGrantIds: [via],
      });
      const id = await t.mutation(api.invitations.create, a);
      await t.mutation(
        api.invitations.accept,
        acceptArgs(a.tokenHash, { subject: invitee, actor: user(invitee) }),
      );
      const member = await t.query(api.members.get, {
        ...org,
        subject: invitee,
      });
      return { id, link: member?.invitationId };
    };
    const shown = await linkOf("vic", "visible", "v1");
    expect(shown.link).toBe(shown.id);
    expect((await linkOf("lea", "afterClose", "l1")).link).toBeUndefined();
    expect((await linkOf("hal", "hidden", "h1")).link).toBeUndefined();
  });

  test("a hidden creator's invitation links nothing on a grant, and its raise drops an older link", async () => {
    const t = await setup();
    const via = await t.mutation(api.grants.open, {
      ...org,
      subject: "hal",
      role: "admin",
      grantKind: "support",
      reason: "r",
      visibility: "hidden",
      expiresAt: Date.now() + HOUR,
      actor: sys,
    });
    // a grant invitation from a hidden creator: no link on the grant
    const g = createArgs({
      role: "support",
      actor: user("hal"),
      actingGrantIds: [via],
      grant: {
        grantKind: "support",
        reason: "r",
        durationMs: HOUR,
        visibility: "visible",
      },
    });
    await t.mutation(api.invitations.create, g);
    const opened = await t.mutation(
      api.invitations.accept,
      acceptArgs(g.tokenHash),
    );
    if (opened.outcome !== "grant") throw new Error("expected a grant");
    expect(
      (await t.query(api.grants.get, { grantId: opened.grantId }))
        ?.invitationId,
    ).toBeUndefined();
    // bob joins through a visible invitation, then a hidden creator raises him
    const m = createArgs({ role: "viewer" });
    await t.mutation(api.invitations.create, m);
    await t.mutation(api.invitations.accept, acceptArgs(m.tokenHash));
    const r = createArgs({
      role: "member",
      actor: user("hal"),
      actingGrantIds: [via],
    });
    await t.mutation(api.invitations.create, r);
    await t.mutation(
      api.invitations.accept,
      acceptArgs(r.tokenHash, { replaceIfBelow: ["viewer"] }),
    );
    const raised = await t.query(api.members.get, { ...org, subject: "bob" });
    expect(raised?.role).toBe("member");
    expect(raised?.invitationId).toBeUndefined();
  });

  test("an email erasure deletes the invitation but leaves the link, which then resolves to nothing", async () => {
    const t = await setup();
    const a = createArgs({ bind: "email", target: "ana@example.com" });
    const id = await t.mutation(api.invitations.create, a);
    await t.mutation(
      api.invitations.accept,
      acceptArgs(a.tokenHash, {
        subject: "ana",
        email: "ana@example.com",
        emailVerified: true,
      }),
    );
    await t.mutation(api.audit.redactEmail, {
      email: "ana@example.com",
      actor: sys,
    });
    const member = await t.query(api.members.get, { ...org, subject: "ana" });
    expect(member?.invitationId).toBe(id);
    expect(await t.query(api.invitations.get, { invitationId: id })).toBeNull();
  });

  test("get returns an invitation's view by id, never its hash", async () => {
    const t = await setup();
    const args = createArgs({ role: "viewer" });
    const id = await t.mutation(api.invitations.create, args);
    const view = await t.query(api.invitations.get, { invitationId: id });
    expect(view).toMatchObject({
      invitationId: id,
      ...org,
      role: "viewer",
      state: "pending",
    });
    expect(JSON.stringify(view)).not.toContain(args.tokenHash);
  });
});
