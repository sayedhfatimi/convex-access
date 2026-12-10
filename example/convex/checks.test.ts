/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { register } from "../../src/test.js";
import { api, internal } from "./_generated/api.js";
import {
  type ActionCtx,
  httpAction,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server.js";
import { access, accessByUser } from "./access.js";
import schema from "./schema.js";

const SYSTEM = { type: "system", name: "test" } as const;
const STAFF = "https://staff";
const CUSTOMER = "https://customer";

function setup() {
  const t = convexTest(schema, import.meta.glob("./**/*.*s"));
  const component = register(t);
  const seed = {
    scope: (
      kind: string,
      scopeId: string,
      owner?: { subject: string; role: string },
    ) =>
      t.mutation(component.scopes.create, {
        kind,
        scopeId,
        owner,
        actor: SYSTEM,
      }),
    member: (kind: string, scopeId: string, subject: string, role: string) =>
      t.mutation(component.members.assign, {
        kind,
        scopeId,
        subject,
        role,
        actor: SYSTEM,
      }),
  };
  return { t, component, seed };
}

type Check = { permission: string } | { atLeast: string };
const perm = (permission: string): Check => ({ permission });

/** The error code a rejected call carries, or undefined when it resolved. */
async function codeOf(promise: Promise<unknown>) {
  return await promise.then(
    () => undefined,
    (e: { data?: { code?: string } }) => e.data?.code ?? String(e),
  );
}

describe("access checks", () => {
  test("issuer lock denies a membership held under the other issuer", async () => {
    const { t, seed } = setup();
    await seed.scope("org", "acme");
    await seed.member("org", "acme", "bob", "admin");
    const args = { kind: "org", scopeId: "acme", check: perm("bots.read") };

    const asCustomer = t.withIdentity({ issuer: CUSTOMER, subject: "bob" });
    expect(await asCustomer.query(internal.checksProbe.canAny, args)).toBe(
      true,
    );

    // Same subject, staff issuer: the org kind accepts only the customer issuer.
    const asStaff = t.withIdentity({ issuer: STAFF, subject: "bob" });
    expect(await asStaff.query(internal.checksProbe.canAny, args)).toBe(false);
    expect(
      await codeOf(asStaff.query(internal.checksProbe.requireAny, args)),
    ).toBe("FORBIDDEN");
    expect(
      await asStaff.query(internal.checksProbe.permissionsAny, {
        kind: "org",
        scopeId: "acme",
      }),
    ).toBeNull();
  });

  test("require throws UNAUTHENTICATED with no identity and FORBIDDEN without a membership", async () => {
    const { t, seed } = setup();
    await seed.scope("org", "acme");
    const args = { kind: "org", scopeId: "acme", check: perm("bots.read") };

    expect(await codeOf(t.query(internal.checksProbe.requireAny, args))).toBe(
      "UNAUTHENTICATED",
    );
    expect(
      await codeOf(t.query(api.checksProbe.orgBots, { orgId: "acme" })),
    ).toBe("UNAUTHENTICATED");
    const signedIn = t.withIdentity({ issuer: CUSTOMER, subject: "carol" });
    expect(
      await codeOf(signedIn.query(internal.checksProbe.requireAny, args)),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(signedIn.query(api.checksProbe.orgBots, { orgId: "acme" })),
    ).toBe("FORBIDDEN");

    // An anonymous baseline grants only its own permissions; anything else is
    // still UNAUTHENTICATED for a request with no caller.
    const app = { kind: "app", scopeId: "main" };
    const browse = await t.query(internal.checksProbe.requireAny, {
      ...app,
      check: perm("app.browse"),
    });
    expect(browse).toMatchObject({
      caller: null,
      subject: null,
      via: "baseline",
      role: "guest",
    });
    expect(
      await codeOf(
        t.query(internal.checksProbe.requireAny, {
          ...app,
          check: perm("app.use"),
        }),
      ),
    ).toBe("UNAUTHENTICATED");
    expect(
      await signedIn.query(internal.checksProbe.requireAny, {
        ...app,
        check: perm("app.use"),
      }),
    ).toMatchObject({ via: "baseline", role: "user", subject: "carol" });
  });

  test("atLeast passes the ladder by rank", async () => {
    const { t, seed } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "viewer" });
    await seed.member("org", "acme", "quinn", "quant");
    const quinn = t.withIdentity({ issuer: CUSTOMER, subject: "quinn" });
    const alice = t.withIdentity({ issuer: CUSTOMER, subject: "alice" });
    const at = (atLeast: string) => ({
      kind: "org",
      scopeId: "acme",
      check: { atLeast },
    });

    expect(await quinn.query(internal.checksProbe.canAny, at("viewer"))).toBe(
      true,
    );
    expect(
      await quinn.query(internal.checksProbe.canAny, at("risk_manager")),
    ).toBe(true);
    expect(await quinn.query(internal.checksProbe.canAny, at("quant"))).toBe(
      true,
    );
    expect(await quinn.query(internal.checksProbe.canAny, at("admin"))).toBe(
      false,
    );
    expect(
      await quinn.query(internal.checksProbe.canAny, at("no_such_role")),
    ).toBe(false);
    expect(
      await quinn.query(internal.checksProbe.requireAny, at("viewer")),
    ).toMatchObject({ role: "quant", isOwner: false, via: "membership" });

    // The owner passes any rung, whatever its role.
    expect(await alice.query(internal.checksProbe.canAny, at("admin"))).toBe(
      true,
    );
    expect(
      await alice.query(internal.checksProbe.requireAny, at("admin")),
    ).toMatchObject({ role: "viewer", isOwner: true, via: "membership" });
  });

  test("freshWithin throws REVERIFY when fva is stale or missing", async () => {
    const { t, seed } = setup();
    await seed.scope("org", "acme");
    await seed.member("org", "acme", "bob", "admin");
    const args = {
      kind: "org",
      scopeId: "acme",
      check: perm("members.manage"),
      freshWithin: 5 * 60_000,
    };
    const as = (fva?: [number, number]) =>
      t.withIdentity({
        issuer: CUSTOMER,
        subject: "bob",
        ...(fva ? { fva } : {}),
      });

    expect(
      await as([0, -1]).query(internal.checksProbe.requireAny, args),
    ).toMatchObject({
      via: "membership",
    });
    expect(
      await codeOf(as([30, -1]).query(internal.checksProbe.requireAny, args)),
    ).toBe("REVERIFY");
    expect(
      await codeOf(as().query(internal.checksProbe.requireAny, args)),
    ).toBe("REVERIFY");
    expect(await as().query(internal.checksProbe.canAny, args)).toBe(false);
    // Without freshWithin the stale caller passes.
    const { freshWithin: _, ...plain } = args;
    expect(await as([30, -1]).query(internal.checksProbe.canAny, plain)).toBe(
      true,
    );
    // A stale caller without the permission is FORBIDDEN, not asked to reverify.
    await seed.member("org", "acme", "vic", "viewer");
    const vic = t.withIdentity({ issuer: CUSTOMER, subject: "vic" });
    expect(await codeOf(vic.query(internal.checksProbe.requireAny, args))).toBe(
      "FORBIDDEN",
    );
  });

  test("permissions reports a higher grant over a lower membership, with its expiry", async () => {
    const { t, component, seed } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.member("org", "acme", "vic", "viewer");
    const expiresAt = Date.now() + 3_600_000;
    const grantId = await t.mutation(component.grants.open, {
      kind: "org",
      scopeId: "acme",
      subject: "vic",
      role: "admin",
      grantKind: "breakglass",
      reason: "incident 7",
      visibility: "afterClose",
      expiresAt,
      actor: SYSTEM,
    });
    const vic = t.withIdentity({ issuer: CUSTOMER, subject: "vic" });
    const held = await vic.query(internal.checksProbe.permissionsAny, {
      kind: "org",
      scopeId: "acme",
    });
    expect(held).toMatchObject({
      role: "admin",
      isOwner: false,
      via: "grant",
      grantId,
      expiresAt,
    });
    expect(held?.patterns).toContain("members.manage");

    // The owner still reports the membership, with no expiry.
    const alice = t.withIdentity({ issuer: CUSTOMER, subject: "alice" });
    const owner = await alice.query(internal.checksProbe.permissionsAny, {
      kind: "org",
      scopeId: "acme",
    });
    expect(owner).toMatchObject({ via: "membership", isOwner: true });
    expect(owner).not.toHaveProperty("expiresAt");
  });

  test('grant access reports via "grant" and its grantId', async () => {
    const { t, component, seed } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const grantId = await t.mutation(component.grants.open, {
      kind: "org",
      scopeId: "acme",
      subject: "sam",
      role: "viewer",
      grantKind: "support",
      reason: "ticket 42",
      visibility: "visible",
      expiresAt: Date.now() + 3_600_000,
      actor: SYSTEM,
    });
    const sam = t.withIdentity({ issuer: STAFF, subject: "sam" });
    const result = await sam.query(internal.checksProbe.requireAny, {
      kind: "org",
      scopeId: "acme",
      check: perm("bots.read"),
    });
    expect(result).toEqual({
      caller: { subject: "sam", issuer: STAFF },
      subject: "sam",
      role: "viewer",
      isOwner: false,
      via: "grant",
      grantId,
    });
    expect(result).not.toHaveProperty("rank");
    expect(
      await sam.query(internal.checksProbe.canAny, {
        kind: "org",
        scopeId: "acme",
        check: perm("bots.write"),
      }),
    ).toBe(false);
    // The support grant kind accepts only staff: a customer token for the
    // same subject gets nothing.
    const samCustomer = t.withIdentity({ issuer: CUSTOMER, subject: "sam" });
    expect(
      await samCustomer.query(internal.checksProbe.canAny, {
        kind: "org",
        scopeId: "acme",
        check: perm("bots.read"),
      }),
    ).toBe(false);
  });

  test("reach allows a listed permission for an ops caller and nothing else", async () => {
    const { t, seed } = setup();
    await seed.scope("platform", "default");
    await seed.member("platform", "default", "olga", "ops");
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const olga = t.withIdentity({ issuer: STAFF, subject: "olga" });
    const inOrg = (check: Check) => ({ kind: "org", scopeId: "acme", check });

    expect(
      await olga.query(
        internal.checksProbe.requireAny,
        inOrg(perm("members.manage")),
      ),
    ).toMatchObject({
      role: "ops",
      via: "reach",
      isOwner: false,
      subject: "olga",
    });
    expect(
      await olga.query(
        internal.checksProbe.canAny,
        inOrg(perm("members.read")),
      ),
    ).toBe(true);
    for (const p of [
      "bots.read",
      "members.invite",
      "org.delete",
      "grants.open",
    ]) {
      expect(
        await olga.query(internal.checksProbe.canAny, inOrg(perm(p))),
      ).toBe(false);
    }
    expect(
      await olga.query(
        internal.checksProbe.canAny,
        inOrg({ atLeast: "viewer" }),
      ),
    ).toBe(false);
    const held = await olga.query(internal.checksProbe.permissionsAny, {
      kind: "org",
      scopeId: "acme",
    });
    expect(held).toMatchObject({ role: "ops", via: "reach", isOwner: false });
    expect(held?.patterns.sort()).toEqual(["members.manage", "members.read"]);
    expect(held).not.toHaveProperty("rank");

    // Issuer-locked: the same subject signed in as a customer reaches nothing.
    const olgaCustomer = t.withIdentity({ issuer: CUSTOMER, subject: "olga" });
    expect(
      await olgaCustomer.query(
        internal.checksProbe.canAny,
        inOrg(perm("members.manage")),
      ),
    ).toBe(false);
    // A platform role without reach gets nothing in the org.
    await seed.member("platform", "default", "sue", "support");
    const sue = t.withIdentity({ issuer: STAFF, subject: "sue" });
    expect(
      await sue.query(internal.checksProbe.canAny, inOrg(perm("members.read"))),
    ).toBe(false);
    // And reach doesn't apply inside the platform kind itself.
    expect(
      await olga.query(internal.checksProbe.canAny, {
        kind: "platform",
        scopeId: "default",
        check: perm("tickets.read"),
      }),
    ).toBe(true);
    expect(await olga.query(api.checksProbe.tickets, {})).toEqual([]);
  });

  test("resolveSubject maps the provider subject to the app user id", async () => {
    const { t, seed } = setup();
    const userId = await t.run(
      async (ctx) =>
        await ctx.db.insert("users", {
          issuer: CUSTOMER,
          providerSubject: "clerk_1",
          name: "Ann",
        }),
    );
    await seed.scope("org", "acme");
    await seed.member("org", "acme", userId, "viewer");
    const args = {
      kind: "org",
      scopeId: "acme",
      check: perm("bots.read"),
      byUser: true,
    };

    const ann = t.withIdentity({ issuer: CUSTOMER, subject: "clerk_1" });
    const result = await ann.query(internal.checksProbe.requireAny, args);
    const resolved = {
      subject: userId,
      providerSubject: "clerk_1",
      issuer: CUSTOMER,
    };
    expect(result).toMatchObject({
      subject: userId,
      caller: resolved,
      role: "viewer",
      via: "membership",
    });
    // Every caller the client hands out carries the resolved subject.
    expect(
      await ann.query(internal.checksProbe.callerOf, { byUser: true }),
    ).toEqual(resolved);
    expect(result.caller).toEqual(resolved);
    // With no resolveSubject there is no providerSubject.
    expect(await ann.query(internal.checksProbe.callerOf, {})).toEqual({
      subject: "clerk_1",
      issuer: CUSTOMER,
    });
    // Without resolveSubject the membership (keyed by user id) isn't found.
    const { byUser: _, ...plain } = args;
    expect(
      await codeOf(ann.query(internal.checksProbe.requireAny, plain)),
    ).toBe("FORBIDDEN");
    // No user row: resolveSubject returns null, so there is no caller.
    const stranger = t.withIdentity({ issuer: CUSTOMER, subject: "clerk_2" });
    expect(
      await codeOf(stranger.query(internal.checksProbe.requireAny, args)),
    ).toBe("UNAUTHENTICATED");
    expect(
      await stranger.query(internal.checksProbe.callerOf, { byUser: true }),
    ).toBeNull();
    // The lookup keys on issuer and subject: the same provider subject from
    // another issuer is not Ann.
    const impostor = t.withIdentity({ issuer: STAFF, subject: "clerk_1" });
    expect(
      await codeOf(impostor.query(internal.checksProbe.requireAny, args)),
    ).toBe("UNAUTHENTICATED");
  });

  test("reach applies to a resolved subject holding the platform membership", async () => {
    const { t, seed } = setup();
    const staffId = await t.run(
      async (ctx) =>
        await ctx.db.insert("users", {
          issuer: STAFF,
          providerSubject: "clerk_olga",
          name: "Olga",
        }),
    );
    await seed.scope("platform", "default");
    await seed.member("platform", "default", staffId, "ops");
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const olga = t.withIdentity({ issuer: STAFF, subject: "clerk_olga" });
    const inOrg = (permission: string) => ({
      kind: "org",
      scopeId: "acme",
      check: perm(permission),
      byUser: true,
    });

    expect(
      await olga.query(internal.checksProbe.requireAny, inOrg("members.read")),
    ).toMatchObject({
      via: "reach",
      role: "ops",
      subject: staffId,
      caller: { subject: staffId, providerSubject: "clerk_olga" },
    });
    expect(
      await codeOf(
        olga.query(internal.checksProbe.requireAny, inOrg("bots.read")),
      ),
    ).toBe("FORBIDDEN");
    // Without resolveSubject the platform membership (keyed by user id) is not found.
    const { byUser: _, ...plain } = inOrg("members.read");
    expect(
      await codeOf(olga.query(internal.checksProbe.requireAny, plain)),
    ).toBe("FORBIDDEN");
  });

  test("withCaller checks an app-verified machine caller under its own issuer", async () => {
    const { t, seed } = setup();
    await seed.scope("feed", "prices");
    await seed.member("feed", "prices", "key_1", "reader");
    await seed.scope("org", "acme");
    await seed.member("org", "acme", "key_1", "admin");
    const machine = (kind: string, scopeId: string, permission: string) => ({
      subject: "key_1",
      kind,
      scopeId,
      check: perm(permission),
    });

    expect(
      await t.query(
        internal.checksProbe.machineCan,
        machine("feed", "prices", "feed.read"),
      ),
    ).toBe(true);
    expect(
      await t.query(
        internal.checksProbe.machineCan,
        machine("feed", "prices", "feed.write"),
      ),
    ).toBe(false);
    // The org kind doesn't accept app:apikey, so the org membership is inert.
    expect(
      await t.query(
        internal.checksProbe.machineCan,
        machine("org", "acme", "bots.read"),
      ),
    ).toBe(false);
    // The machine caller ignores whoever is signed in.
    const bob = t.withIdentity({ issuer: CUSTOMER, subject: "key_1" });
    expect(
      await bob.query(
        internal.checksProbe.machineCan,
        machine("org", "acme", "bots.read"),
      ),
    ).toBe(false);
  });

  test("a revoked membership denies on the next evaluation of a query", async () => {
    const { t, component, seed } = setup();
    await seed.scope("org", "acme");
    await seed.member("org", "acme", "bob", "viewer");
    const bob = t.withIdentity({ issuer: CUSTOMER, subject: "bob" });

    expect(await bob.query(api.checksProbe.orgBots, { orgId: "acme" })).toEqual(
      {
        role: "viewer",
        via: "membership",
      },
    );
    await t.mutation(component.members.revoke, {
      kind: "org",
      scopeId: "acme",
      subject: "bob",
      actor: SYSTEM,
    });
    expect(
      await codeOf(bob.query(api.checksProbe.orgBots, { orgId: "acme" })),
    ).toBe("FORBIDDEN");
  });

  test("scope ids: singletons default, others require one", () => {
    expect(access.scope("platform")).toEqual({
      kind: "platform",
      id: "default",
    });
    expect(access.scope("org", "acme")).toEqual({ kind: "org", id: "acme" });
    expect(() => (access.scope as (k: string) => unknown)("org")).toThrow();
    expect(() =>
      (access.scope as (k: string, id: string) => unknown)("nope", "x"),
    ).toThrow();
  });

  test("verifiedCaller normalises the issuer", () => {
    expect(
      access.verifiedCaller({ issuer: "app:apikey/", subject: "key_1" }),
    ).toEqual({
      issuer: "app:apikey",
      subject: "key_1",
    });
  });

  test("type: misspelt permissions, unknown roles and missing ids are type errors", () => {
    const typeOnly = async (ctx: QueryCtx, id: string) => {
      // @ts-expect-error "bots.raed" is not an org permission
      await access.require(ctx, access.scope("org", id), "bots.raed");
      // @ts-expect-error "owner" is not an org role
      await access.can(ctx, access.scope("org", id), { atLeast: "owner" });
      // @ts-expect-error "tickets.read" is a platform permission, not an org one
      await access.can(ctx, access.scope("org", id), "tickets.read");
      // @ts-expect-error org is not a singleton kind, so it needs an id
      access.scope("org");
      // @ts-expect-error no such kind
      access.scope("nope", id);
      await access.require(ctx, access.scope("org", id), "bots.read");
      await access.require(ctx, access.scope("platform"), { atLeast: "ops" });
    };
    expect(typeof typeOnly).toBe("function");
  });

  test("type: accessByUser keeps typo checking despite an unannotated resolveSubject", () => {
    const a = accessByUser;
    const typeOnly = async (ctx: QueryCtx, id: string) => {
      // @ts-expect-error "bots.raed" is not an org permission
      await a.require(ctx, a.scope("org", id), "bots.raed");
      // @ts-expect-error "owner" is not an org role
      await a.can(ctx, a.scope("org", id), { atLeast: "owner" });
      await a.require(ctx, a.scope("org", id), "bots.read");
    };
    expect(typeof typeOnly).toBe("function");
  });

  test("type: query, mutation, action and HTTP action contexts are accepted", () => {
    const machine = access.verifiedCaller({
      issuer: "app:apikey",
      subject: "k",
    });
    const inQuery = async (ctx: QueryCtx) => {
      await access.require(ctx, access.scope("org", "a"), "bots.read");
      await access.caller(ctx);
      await access
        .withCaller(machine)
        .can(ctx, access.scope("feed", "f"), "feed.read");
    };
    const inMutation = async (ctx: MutationCtx) => {
      await access.require(ctx, access.scope("org", "a"), "bots.read");
      await access.caller(ctx);
      await access
        .withCaller(machine)
        .can(ctx, access.scope("feed", "f"), "feed.read");
    };
    const inAction = async (ctx: ActionCtx) => {
      await access.require(ctx, access.scope("org", "a"), "bots.read");
      await access.caller(ctx);
      await accessByUser.caller(ctx);
      await access
        .withCaller(machine)
        .can(ctx, access.scope("feed", "f"), "feed.read");
    };
    const inHttp = httpAction(async (ctx) => {
      await access.require(ctx, access.scope("org", "a"), "bots.read");
      await access.caller(ctx);
      await access
        .withCaller(machine)
        .can(ctx, access.scope("feed", "f"), "feed.read");
      return new Response(null);
    });
    expect([inQuery, inMutation, inAction, inHttp].length).toBe(4);
  });
});
