/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { clerk } from "../../src/adapters/clerk.js";
import { defineAccess } from "../../src/client/index.js";
import { sha256Hex } from "../../src/shared/token.js";
import { register } from "../../src/test.js";
import { api, components, internal } from "./_generated/api.js";
import schema from "./schema.js";

const SYSTEM = { type: "system", name: "test" } as const;
const STAFF = "https://staff";
const CUSTOMER = "https://customer";
const HOUR = 3_600_000;
const page = { numItems: 100, cursor: null };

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
  const member = (kind: string, scopeId: string, subject: string) =>
    t.query(component.members.get, { kind, scopeId, subject });
  const audit = async (kind: string, scopeId: string) =>
    (
      await t.query(component.audit.list, {
        kind,
        scopeId,
        view: "admin",
        paginationOpts: page,
      })
    ).page as {
      action: string;
      actor: Record<string, unknown>;
      subject?: string;
      reason?: string;
      metadata?: Record<string, unknown>;
    }[];
  const customer = (subject: string, extra: Record<string, unknown> = {}) =>
    t.withIdentity({ issuer: CUSTOMER, subject, ...extra });
  const staff = (subject: string, extra: Record<string, unknown> = {}) =>
    t.withIdentity({ issuer: STAFF, subject, ...extra });
  return { t, component, seed, member, audit, customer, staff };
}

/** The error code a rejected call carries, or undefined when it resolved. */
async function codeOf(promise: Promise<unknown>) {
  return await promise.then(
    () => undefined,
    (e: { data?: { code?: string } }) => e.data?.code ?? String(e),
  );
}

describe("actor-checked changes", () => {
  test("admin assigns at or below own rank, not above", async () => {
    const { seed, member, customer, audit } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.member("org", "acme", "mia", "manager");
    await seed.member("org", "acme", "adam", "admin");
    const mia = customer("mia");
    const orgId = "acme";

    // manager is rank 3: quant (2) and manager (3) are within the inclusive ceiling.
    expect(
      await mia.mutation(api.orgs.assign, {
        orgId,
        subject: "quinn",
        role: "quant",
      }),
    ).toBe("assigned");
    expect(
      await mia.mutation(api.orgs.assign, {
        orgId,
        subject: "max",
        role: "manager",
      }),
    ).toBe("assigned");
    // admin (4) is above.
    expect(
      await codeOf(
        mia.mutation(api.orgs.assign, {
          orgId,
          subject: "zed",
          role: "admin",
        }),
      ),
    ).toBe("FORBIDDEN");
    // Nor may she lower someone who ranks above her.
    expect(
      await codeOf(
        mia.mutation(api.orgs.assign, {
          orgId,
          subject: "adam",
          role: "viewer",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(await member("org", "acme", "adam")).toMatchObject({
      role: "admin",
    });
    // Nor touch the owner, whatever the owner's role.
    expect(
      await codeOf(
        customer("adam").mutation(api.orgs.assign, {
          orgId,
          subject: "alice",
          role: "viewer",
        }),
      ),
    ).toBe("FORBIDDEN");
    // A viewer holds no members.manage at all.
    expect(
      await codeOf(
        customer("quinn").mutation(api.orgs.assign, {
          orgId,
          subject: "vic",
          role: "viewer",
        }),
      ),
    ).toBe("FORBIDDEN");

    const assigned = (await audit("org", "acme")).find(
      (e) => e.action === "member.assigned" && e.subject === "max",
    );
    expect(assigned?.actor).toEqual({
      type: "user",
      subject: "mia",
      issuer: CUSTOMER,
      role: "manager",
    });
    // The sample builds its metadata server-side; end users never supply it.
    expect(assigned?.metadata).toEqual({ app: { via: "orgs.assign" } });
  });

  test("strict ceiling refuses an equal rank", async () => {
    const { customer, member, audit } = setup();
    const tess = customer("tess");
    // A non-owned kind: the creator becomes a member with the given role,
    // in one change with one audit entry.
    await tess.mutation(internal.orgs.createTeam, { teamId: "t1" });
    expect(await member("team", "t1", "tess")).toMatchObject({
      role: "lead",
      isOwner: false,
    });
    const created = await audit("team", "t1");
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      action: "scope.created",
      subject: "tess",
      role: "lead",
    });
    expect(
      await tess.mutation(api.orgs.assignInTeam, {
        teamId: "t1",
        subject: "ed",
        role: "editor",
      }),
    ).toBe("assigned");
    expect(
      await codeOf(
        tess.mutation(api.orgs.assignInTeam, {
          teamId: "t1",
          subject: "lee",
          role: "lead",
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("nobody changes their own role or revokes themselves; leave works", async () => {
    const { seed, member, customer, audit } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.member("org", "acme", "adam", "admin");
    const adam = customer("adam");
    const orgId = "acme";

    for (const call of [
      adam.mutation(api.orgs.assign, {
        orgId,
        subject: "adam",
        role: "viewer",
      }),
      adam.mutation(api.orgs.revoke, { orgId, subject: "adam" }),
      adam.mutation(api.orgs.suspend, { orgId, subject: "adam" }),
      adam.mutation(api.orgs.resume, { orgId, subject: "adam" }),
      adam.mutation(api.orgs.openGrant, {
        orgId,
        subject: "adam",
        role: "admin",
        kind: "breakglass",
        reason: "self",
        durationMs: HOUR,
      }),
    ]) {
      expect(await codeOf(call)).toBe("FORBIDDEN");
    }
    // The owner can't change her own role either.
    expect(
      await codeOf(
        customer("alice").mutation(api.orgs.assign, {
          orgId,
          subject: "alice",
          role: "viewer",
        }),
      ),
    ).toBe("FORBIDDEN");

    await adam.mutation(api.orgs.leave, { orgId });
    expect(await member("org", "acme", "adam")).toBeNull();
    const left = (await audit("org", "acme")).find(
      (e) => e.action === "member.left",
    );
    expect(left?.actor).toEqual({
      type: "user",
      subject: "adam",
      issuer: CUSTOMER,
      role: "admin",
    });
    // The owner can't leave.
    expect(
      await codeOf(customer("alice").mutation(api.orgs.leave, { orgId })),
    ).toBe("CONFLICT");
  });

  test("a staff sign-in can't leave a customer membership of the same subject", async () => {
    const { seed, member, staff } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.member("org", "acme", "bob", "viewer");
    expect(
      await codeOf(staff("bob").mutation(api.orgs.leave, { orgId: "acme" })),
    ).toBe("FORBIDDEN");
    expect(await member("org", "acme", "bob")).not.toBeNull();
  });

  test("revoke, suspend and resume follow the ceiling", async () => {
    const { seed, member, customer } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.member("org", "acme", "mia", "manager");
    await seed.member("org", "acme", "adam", "admin");
    await seed.member("org", "acme", "vic", "viewer");
    const mia = customer("mia");
    const orgId = "acme";

    await mia.mutation(api.orgs.suspend, { orgId, subject: "vic" });
    expect(await member("org", "acme", "vic")).toMatchObject({
      suspended: true,
    });
    await mia.mutation(api.orgs.resume, { orgId, subject: "vic" });
    expect(await member("org", "acme", "vic")).toMatchObject({
      suspended: false,
    });
    for (const fn of [api.orgs.revoke, api.orgs.suspend]) {
      expect(await codeOf(mia.mutation(fn, { orgId, subject: "adam" }))).toBe(
        "FORBIDDEN",
      );
      expect(
        await codeOf(
          customer("adam").mutation(fn, { orgId, subject: "alice" }),
        ),
      ).toBe("FORBIDDEN");
    }
    expect(
      await codeOf(mia.mutation(api.orgs.revoke, { orgId, subject: "nobody" })),
    ).toBe("NOT_FOUND");
    await mia.mutation(api.orgs.revoke, {
      orgId,
      subject: "vic",
      reason: "left the company",
    });
    expect(await member("org", "acme", "vic")).toBeNull();
  });

  test("reach can manage members but cannot transfer ownership", async () => {
    const { seed, member, staff, audit } = setup();
    await seed.scope("platform", "default");
    await seed.member("platform", "default", "sam", "ops");
    await seed.scope("org", "acme", { subject: "alice", role: "viewer" });
    await seed.member("org", "acme", "bob", "viewer");
    const sam = staff("sam");
    const orgId = "acme";

    await sam.mutation(api.orgs.assign, {
      orgId,
      subject: "carol",
      role: "viewer",
    });
    // Reach ranks above every role, so it can give admin...
    await sam.mutation(api.orgs.assign, {
      orgId,
      subject: "bob",
      role: "admin",
    });
    expect(await member("org", "acme", "bob")).toMatchObject({
      role: "admin",
    });
    // ...but never touch the owner or move the owner flag.
    expect(
      await codeOf(
        sam.mutation(api.orgs.assign, {
          orgId,
          subject: "alice",
          role: "admin",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(sam.mutation(api.orgs.transfer, { orgId, to: "bob" })),
    ).toBe("FORBIDDEN");
    expect(await member("org", "acme", "alice")).toMatchObject({
      isOwner: true,
    });

    const entry = (await audit("org", "acme")).find(
      (e) => e.action === "member.assigned" && e.subject === "carol",
    );
    expect(entry?.actor).toEqual({
      type: "reach",
      subject: "sam",
      issuer: STAFF,
      platformRole: "ops",
    });
    // A staff role without reach gets nothing.
    await seed.member("platform", "default", "sue", "support");
    expect(
      await codeOf(
        staff("sue").mutation(api.orgs.assign, {
          orgId,
          subject: "dan",
          role: "viewer",
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("the owner transfers ownership; nobody else can", async () => {
    const { seed, member, customer } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.member("org", "acme", "adam", "admin");
    expect(
      await codeOf(
        customer("adam").mutation(api.orgs.transfer, {
          orgId: "acme",
          to: "adam",
        }),
      ),
    ).toBe("FORBIDDEN");
    // freshWithin: the sample asks for a sign-in verified in the last 10 minutes.
    expect(
      await codeOf(
        customer("alice").mutation(api.orgs.transfer, {
          orgId: "acme",
          to: "adam",
        }),
      ),
    ).toBe("REVERIFY");
    // A verification time in the future (beyond a minute of skew) is stale too.
    const future = Math.floor(Date.now() / 1000) + 3600;
    expect(
      await codeOf(
        customer("alice", { fva: [0, -1], iat: future }).mutation(
          api.orgs.transfer,
          { orgId: "acme", to: "adam" },
        ),
      ),
    ).toBe("REVERIFY");
    const fresh = customer("alice", { fva: [0, -1] });
    await fresh.mutation(api.orgs.transfer, { orgId: "acme", to: "adam" });
    expect(await member("org", "acme", "adam")).toMatchObject({
      isOwner: true,
    });
    expect(await member("org", "acme", "alice")).toMatchObject({
      isOwner: false,
      role: "admin",
    });
  });

  test("createScope makes the caller the owner, issuer-locked; singletons are system-only", async () => {
    const { member, customer, staff } = setup();
    await customer("alice").mutation(internal.orgs.create, { orgId: "acme" });
    expect(await member("org", "acme", "alice")).toMatchObject({
      role: "admin",
      isOwner: true,
    });
    expect(
      await codeOf(
        customer("bob").mutation(internal.orgs.create, { orgId: "acme" }),
      ),
    ).toBe("CONFLICT");
    expect(
      await codeOf(
        staff("sam").mutation(internal.orgs.create, { orgId: "beta" }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(
        setup().t.mutation(internal.orgs.create, { orgId: "gamma" }),
      ),
    ).toBe("UNAUTHENTICATED");
    expect(
      await codeOf(
        staff("sam").mutation(internal.staff.createPlatformAsUser, {}),
      ),
    ).toBe("FORBIDDEN");
  });

  test("a machine caller changes members through withCaller", async () => {
    const { seed, member, t, audit } = setup();
    await seed.scope("feed", "f1");
    await seed.member("feed", "f1", "key-1", "writer");
    await t.mutation(internal.orgs.feedAssignByKey, {
      keySubject: "key-1",
      feedId: "f1",
      subject: "key-2",
      role: "reader",
    });
    expect(await member("feed", "f1", "key-2")).toMatchObject({
      role: "reader",
    });
    const entry = (await audit("feed", "f1")).find(
      (e) => e.subject === "key-2",
    );
    expect(entry?.actor).toEqual({
      type: "user",
      subject: "key-1",
      issuer: "app:apikey",
      role: "writer",
    });
    expect(
      await codeOf(
        t.mutation(internal.orgs.feedAssignByKey, {
          keySubject: "key-2",
          feedId: "f1",
          subject: "key-3",
          role: "reader",
        }),
      ),
    ).toBe("FORBIDDEN");
  });
});

describe("invitations through the client", () => {
  test("invite returns the token once and stores only its hash", async () => {
    const { t, component, seed, customer, audit } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const alice = customer("alice");
    const { token, invitationId } = await alice.mutation(api.orgs.invite, {
      orgId: "acme",
      target: "Bob@Example.com",
      role: "viewer",
    });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(typeof invitationId).toBe("string");

    // Stored by hash: the raw token finds nothing, its SHA-256 hex does.
    expect(
      await t.query(component.invitations.peek, { tokenHash: token }),
    ).toBeNull();
    const view = await t.query(component.invitations.peek, {
      tokenHash: await sha256Hex(token),
    });
    expect(view).toMatchObject({
      invitationId,
      bind: "email",
      target: "bob@example.com",
      role: "viewer",
      state: "pending",
    });
    // The default expiry is seven days.
    expect(view?.expiresAt).toBeGreaterThan(
      Date.now() + 7 * 24 * HOUR - 60_000,
    );
    expect(view?.expiresAt).toBeLessThanOrEqual(Date.now() + 7 * 24 * HOUR);

    const listed = await alice.query(api.orgs.invitations, { orgId: "acme" });
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(token);
    expect(JSON.stringify(await audit("org", "acme"))).not.toContain(token);
    expect(
      await customer("bob").query(api.orgs.peekInvitation, { token }),
    ).toMatchObject({ kind: "org", scopeId: "acme", role: "viewer" });

    // A target without "@" needs an explicit bind.
    expect(
      await codeOf(
        alice.mutation(api.orgs.invite, {
          orgId: "acme",
          target: "bob",
          role: "viewer",
        }),
      ),
    ).toBe("INVALID");
    // The inviter's ceiling applies to the invited role.
    await seed.member("org", "acme", "mia", "manager");
    expect(
      await codeOf(
        customer("mia").mutation(api.orgs.invite, {
          orgId: "acme",
          target: "x@example.com",
          role: "admin",
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("accept through the client binds to the caller's verified email", async () => {
    const { seed, member, customer } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const alice = customer("alice");
    const invite = async () =>
      (
        await alice.mutation(api.orgs.invite, {
          orgId: "acme",
          target: "bob@example.com",
          role: "viewer",
        })
      ).token;

    const token = await invite();
    // Wrong email, unverified email, no email: all refused.
    expect(
      await codeOf(
        customer("eve", {
          email: "eve@example.com",
          emailVerified: true,
        }).mutation(api.orgs.acceptInvitation, { token }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(
        customer("bob", { email: "bob@example.com" }).mutation(
          api.orgs.acceptInvitation,
          { token },
        ),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(
        customer("bob", {
          email: "bob@example.com",
          emailVerified: false,
        }).mutation(api.orgs.acceptInvitation, { token }),
      ),
    ).toBe("FORBIDDEN");

    const bob = customer("bob", {
      email: "Bob@Example.com",
      emailVerified: true,
    });
    expect(await bob.mutation(api.orgs.acceptInvitation, { token })).toEqual({
      kind: "org",
      scopeId: "acme",
      outcome: "membership",
      role: "viewer",
    });
    expect(await member("org", "acme", "bob")).toMatchObject({
      role: "viewer",
    });
    expect(
      await codeOf(bob.mutation(api.orgs.acceptInvitation, { token })),
    ).toBe("CONFLICT");
  });

  test("an invitation for a staff sign-in is refused to a membership outcome", async () => {
    const { seed, member, customer, staff } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const { token } = await customer("alice").mutation(api.orgs.invite, {
      orgId: "acme",
      target: "bob@example.com",
      role: "viewer",
    });
    expect(
      await codeOf(
        staff("bob", {
          email: "bob@example.com",
          emailVerified: true,
        }).mutation(api.orgs.acceptInvitation, { token }),
      ),
    ).toBe("FORBIDDEN");
    expect(await member("org", "acme", "bob")).toBeNull();
  });

  test("a hook-bound invitation needs the app's acceptCheck", async () => {
    const { seed, member, customer } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const alice = customer("alice");
    const make = async (target: string) =>
      (
        await alice.mutation(api.orgs.invite, {
          orgId: "acme",
          target,
          role: "viewer",
          bind: "hook",
        })
      ).token;
    const token = await make("domain:example.com");
    // The sample's acceptCheck admits callers whose email ends in the target domain.
    expect(
      await codeOf(
        customer("eve", {
          email: "eve@other.org",
          emailVerified: true,
        }).mutation(api.orgs.acceptByDomain, { token }),
      ),
    ).toBe("FORBIDDEN");
    await customer("bob", {
      email: "bob@example.com",
      emailVerified: true,
    }).mutation(api.orgs.acceptByDomain, { token });
    expect(await member("org", "acme", "bob")).not.toBeNull();
    // Without a hook, a hook-bound invitation is refused.
    const other = await make("domain:example.com");
    expect(
      await codeOf(
        customer("carl").mutation(api.orgs.acceptInvitation, { token: other }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("a bearer invitation upgrades a lower role and keeps a higher one", async () => {
    const { seed, member, customer } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.member("org", "acme", "vic", "viewer");
    await seed.member("org", "acme", "adam", "admin");
    const alice = customer("alice");
    const bearer = async () =>
      (
        await alice.mutation(api.orgs.invite, {
          orgId: "acme",
          target: "link",
          role: "manager",
          bind: "bearer",
        })
      ).token;
    await customer("vic").mutation(api.orgs.acceptInvitation, {
      token: await bearer(),
    });
    expect(await member("org", "acme", "vic")).toMatchObject({
      role: "manager",
    });
    await customer("adam").mutation(api.orgs.acceptInvitation, {
      token: await bearer(),
    });
    expect(await member("org", "acme", "adam")).toMatchObject({
      role: "admin",
    });
  });

  test("nobody accepts their own invitation: no grant renewal, no grant turned membership", async () => {
    const { t, seed, member, customer, staff } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    // Sam holds a support grant as admin: he may invite and open grants.
    await customer("alice").mutation(api.orgs.openGrant, {
      orgId: "acme",
      subject: "sam",
      role: "admin",
      kind: "support",
      reason: "ticket 9",
      durationMs: HOUR,
    });
    const sam = staff("sam", {
      email: "sam@staff.example",
      emailVerified: true,
    });
    const { token } = await sam.mutation(api.orgs.invite, {
      orgId: "acme",
      target: "sam@staff.example",
      role: "admin",
      grant: { kind: "support", reason: "renew myself", durationMs: HOUR },
    });
    expect(
      await codeOf(sam.mutation(api.orgs.acceptInvitation, { token })),
    ).toBe("FORBIDDEN");

    // A customer break-glass holder can't turn the grant into a membership.
    await t.mutation(internal.staff.openBreakglass, {
      orgId: "acme",
      subject: "gus",
      role: "admin",
      durationMs: HOUR,
    });
    const gus = customer("gus");
    const bearer = await gus.mutation(api.orgs.invite, {
      orgId: "acme",
      target: "link",
      role: "admin",
      bind: "bearer",
    });
    expect(
      await codeOf(
        gus.mutation(api.orgs.acceptInvitation, { token: bearer.token }),
      ),
    ).toBe("FORBIDDEN");
    expect(await member("org", "acme", "gus")).toBeNull();
  });

  test("revokeInvitation applies the ceiling, and a grant invitation needs the grants permission", async () => {
    const { seed, customer } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.member("org", "acme", "mia", "manager");
    const alice = customer("alice");
    const mia = customer("mia");
    const admin = await alice.mutation(api.orgs.invite, {
      orgId: "acme",
      target: "a@example.com",
      role: "admin",
    });
    expect(
      await codeOf(
        mia.mutation(api.orgs.revokeInvitation, {
          orgId: "acme",
          invitationId: admin.invitationId,
        }),
      ),
    ).toBe("FORBIDDEN");
    const support = await alice.mutation(api.orgs.invite, {
      orgId: "acme",
      target: "sam@staff.example",
      role: "viewer",
      grant: { kind: "support", reason: "ticket", durationMs: HOUR },
    });
    expect(
      await codeOf(
        mia.mutation(api.orgs.revokeInvitation, {
          orgId: "acme",
          invitationId: support.invitationId,
        }),
      ),
    ).toBe("FORBIDDEN");
    // Within her ceiling and without a grant, she can.
    const viewer = await alice.mutation(api.orgs.invite, {
      orgId: "acme",
      target: "v@example.com",
      role: "viewer",
    });
    await mia.mutation(api.orgs.revokeInvitation, {
      orgId: "acme",
      invitationId: viewer.invitationId,
    });
    // The owner revokes any of them.
    await alice.mutation(api.orgs.revokeInvitation, {
      orgId: "acme",
      invitationId: support.invitationId,
    });
  });

  test("revokeInvitation is limited to the scope's own invitations", async () => {
    const { seed, customer } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.scope("org", "beta", { subject: "bea", role: "admin" });
    const { invitationId } = await customer("bea").mutation(api.orgs.invite, {
      orgId: "beta",
      target: "x@example.com",
      role: "viewer",
    });
    expect(
      await codeOf(
        customer("alice").mutation(api.orgs.revokeInvitation, {
          orgId: "acme",
          invitationId,
        }),
      ),
    ).toBe("NOT_FOUND");
    await customer("bea").mutation(api.orgs.revokeInvitation, {
      orgId: "beta",
      invitationId,
    });
    const [view] = await customer("bea").query(api.orgs.invitations, {
      orgId: "beta",
    });
    expect(view.state).toBe("revoked");
  });

  test("invitation carrying a support grant: a staff-issuer caller accepts and gains a grant in the org", async () => {
    const { seed, customer, staff, audit } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const alice = customer("alice");
    const invite = async () =>
      (
        await alice.mutation(api.orgs.invite, {
          orgId: "acme",
          target: "sam@staff.example",
          role: "viewer",
          grant: { kind: "support", reason: "ticket 42", durationMs: HOUR },
        })
      ).token;

    // A customer sign-in with the same email is refused: support grants accept staff only.
    const token = await invite();
    expect(
      await codeOf(
        customer("sam", {
          email: "sam@staff.example",
          emailVerified: true,
        }).mutation(api.orgs.acceptInvitation, { token }),
      ),
    ).toBe("FORBIDDEN");

    const sam = staff("sam", {
      email: "sam@staff.example",
      emailVerified: true,
    });
    const accepted = await sam.mutation(api.orgs.acceptInvitation, { token });
    expect(accepted).toMatchObject({
      kind: "org",
      scopeId: "acme",
      outcome: "grant",
    });
    const read = await sam.mutation(api.orgs.bots, { orgId: "acme" });
    expect(read).toMatchObject({ via: "grant", role: "viewer" });
    expect(accepted.outcome === "grant" ? accepted.grantId : undefined).toBe(
      read.grantId,
    );
    // noteGrantSession recorded the session once.
    await sam.mutation(api.orgs.bots, { orgId: "acme" });
    const entries = (await audit("org", "acme")).filter(
      (e) => e.action === "grant.sessionOpened",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].metadata).toEqual({ sessionKey: "no-session" });

    // Inviting with a grant needs the grants permission.
    await seed.member("org", "acme", "mia", "manager");
    expect(
      await codeOf(
        customer("mia").mutation(api.orgs.invite, {
          orgId: "acme",
          target: "sam@staff.example",
          role: "viewer",
          grant: { kind: "support", reason: "r", durationMs: HOUR },
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("grant duration above maxDurationMs is INVALID", async () => {
    const { seed, customer } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const alice = customer("alice");
    expect(
      await codeOf(
        alice.mutation(api.orgs.openGrant, {
          orgId: "acme",
          subject: "sam",
          role: "viewer",
          kind: "support",
          reason: "ticket",
          durationMs: 2 * 24 * HOUR,
        }),
      ),
    ).toBe("INVALID");
    expect(
      await codeOf(
        alice.mutation(api.orgs.invite, {
          orgId: "acme",
          target: "sam@staff.example",
          role: "viewer",
          grant: { kind: "breakglass", reason: "r", durationMs: 2 * HOUR },
        }),
      ),
    ).toBe("INVALID");
    // Within the limit it opens.
    const grantId = await alice.mutation(api.orgs.openGrant, {
      orgId: "acme",
      subject: "sam",
      role: "viewer",
      kind: "support",
      reason: "ticket",
      durationMs: HOUR,
    });
    expect(typeof grantId).toBe("string");
  });
});

describe("grants and lists", () => {
  test("listGrants: the scope side gets the owner view, grants and reach the admin view", async () => {
    const { seed, customer, staff, t } = setup();
    // Olga owns the org but her role holds no grants permission.
    await seed.scope("org", "acme", { subject: "olga", role: "viewer" });
    await seed.member("org", "acme", "adam", "admin");
    await t.mutation(internal.staff.openBreakglass, {
      orgId: "acme",
      subject: "sam",
      role: "admin",
      durationMs: HOUR,
    });
    await customer("adam").mutation(api.orgs.openGrant, {
      orgId: "acme",
      subject: "sue",
      role: "viewer",
      kind: "support",
      reason: "ticket 7",
      durationMs: HOUR,
    });

    const owner = await customer("olga").query(api.orgs.grants, {
      orgId: "acme",
    });
    expect(owner.map((g) => g.grantKind)).toEqual(["support"]);
    // Adam holds the grants permission through his membership: scope side,
    // so the owner view too. A customer admin never sees a hidden grant.
    const scopeAdmin = await customer("adam").query(api.orgs.grants, {
      orgId: "acme",
    });
    expect(scopeAdmin.map((g) => g.grantKind)).toEqual(["support"]);
    // Staff Sid holds it through a support grant: platform side, admin view.
    await customer("adam").mutation(api.orgs.openGrant, {
      orgId: "acme",
      subject: "sid",
      role: "admin",
      kind: "support",
      reason: "ticket 8",
      durationMs: HOUR,
    });
    // A staff-issuer support grant: the platform side, the admin view.
    const platformSide = await staff("sid").query(api.orgs.grants, {
      orgId: "acme",
    });
    expect(platformSide.map((g) => g.grantKind).sort()).toEqual([
      "breakglass",
      "support",
      "support",
    ]);
    // Breakglass declares no issuers, so a customer account can hold it: that
    // grant is scope side, and its holder gets the owner view.
    await t.mutation(internal.staff.openBreakglass, {
      orgId: "acme",
      subject: "gil",
      role: "admin",
      durationMs: HOUR,
    });
    const customerGrant = await customer("gil").query(api.orgs.grants, {
      orgId: "acme",
    });
    expect(customerGrant.map((g) => g.grantKind)).toEqual([
      "support",
      "support",
    ]);
    expect(
      await codeOf(customer("vic").query(api.orgs.grants, { orgId: "acme" })),
    ).toBe("FORBIDDEN");

    // The audit trail follows the same rule: the owner doesn't see the open breakglass.
    const ownerAudit = await customer("olga").query(api.orgs.audit, {
      orgId: "acme",
      paginationOpts: page,
    });
    const actions = ownerAudit.page.map(
      (e: { action: string; metadata?: { grantKind?: string } }) =>
        `${e.action}:${e.metadata?.grantKind ?? ""}`,
    );
    expect(actions).toContain("grant.opened:support");
    expect(actions).not.toContain("grant.opened:breakglass");
    expect(
      await codeOf(
        customer("adam").query(api.orgs.audit, {
          orgId: "acme",
          paginationOpts: page,
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("a change made through an afterClose grant stays out of the owner view until the grant closes", async () => {
    const { seed, customer, t, audit } = setup();
    await seed.scope("org", "acme", { subject: "olga", role: "viewer" });
    // Gil, a customer sign-in, holds a break-glass admin grant.
    const grantId = await t.mutation(internal.staff.openBreakglass, {
      orgId: "acme",
      subject: "gil",
      role: "admin",
      durationMs: HOUR,
    });
    await customer("gil").mutation(api.orgs.assign, {
      orgId: "acme",
      subject: "dan",
      role: "viewer",
    });
    const entry = (await audit("org", "acme")).find(
      (e) => e.action === "member.assigned" && e.subject === "dan",
    );
    expect(entry).toMatchObject({ grantId, grantVisibility: "afterClose" });
    const ownerSees = async () =>
      (
        await customer("olga").query(api.orgs.audit, {
          orgId: "acme",
          paginationOpts: page,
        })
      ).page.map(
        (e: { action: string; subject?: string }) =>
          `${e.action}:${e.subject ?? ""}`,
      );
    expect(await ownerSees()).not.toContain("member.assigned:dan");
    await customer("gil").mutation(api.orgs.closeGrant, {
      orgId: "acme",
      grantId,
    });
    expect(await ownerSees()).toContain("member.assigned:dan");
  });

  /** Olga owns acme; staff Sam holds a hidden support grant as admin there. */
  async function hiddenSupportInvite() {
    const env = setup();
    const { t, component, seed, staff } = env;
    await seed.scope("org", "acme", { subject: "olga", role: "admin" });
    await t.mutation(component.grants.open, {
      kind: "org",
      scopeId: "acme",
      subject: "sam",
      role: "admin",
      grantKind: "support",
      reason: "court order",
      visibility: "hidden",
      expiresAt: Date.now() + HOUR,
      actor: SYSTEM,
    });
    const { token, invitationId } = await staff("sam").mutation(
      api.orgs.invite,
      { orgId: "acme", target: "vic@example.com", role: "viewer" },
    );
    return { ...env, token, invitationId };
  }

  test("an invitation made through a hidden grant is not in the owner's listInvitations", async () => {
    const { customer, staff, invitationId } = await hiddenSupportInvite();
    const ids = (list: { invitationId: string }[]) =>
      list.map((i) => i.invitationId);
    const owner = await customer("olga").query(api.orgs.invitations, {
      orgId: "acme",
    });
    expect(ids(owner)).not.toContain(invitationId);
    // Sam lists through his staff-issuer support grant: the admin view.
    const admin = await staff("sam").query(api.orgs.invitations, {
      orgId: "acme",
    });
    expect(ids(admin)).toContain(invitationId);
  });

  test("accepting an invitation made through a hidden grant writes nothing the owner sees", async () => {
    const { customer, audit, token, invitationId } =
      await hiddenSupportInvite();
    await customer("vic", {
      email: "vic@example.com",
      emailVerified: true,
    }).mutation(api.orgs.acceptInvitation, { token });
    const written = (await audit("org", "acme")).filter(
      (e) =>
        (e as { invitationId?: string }).invitationId === invitationId ||
        e.subject === "vic",
    );
    expect(written.map((e) => e.action).sort()).toEqual([
      "invitation.accepted",
      "invitation.created",
      "member.assigned",
    ]);
    for (const e of written) {
      expect(e).toMatchObject({ actingGrantVisibility: "hidden" });
    }
    const ownerSees = (
      await customer("olga").query(api.orgs.audit, {
        orgId: "acme",
        paginationOpts: page,
      })
    ).page.filter(
      (e: { invitationId?: string; subject?: string }) =>
        e.invitationId === invitationId || e.subject === "vic",
    );
    expect(ownerSees).toEqual([]);
  });

  test("revoking an invitation made through a hidden grant writes nothing the owner sees", async () => {
    const { seed, customer, invitationId } = await hiddenSupportInvite();
    // Adam, a customer admin acting through his membership, revokes it.
    await seed.member("org", "acme", "adam", "admin");
    await customer("adam").mutation(api.orgs.revokeInvitation, {
      orgId: "acme",
      invitationId,
    });
    const ownerSees = (
      await customer("olga").query(api.orgs.audit, {
        orgId: "acme",
        paginationOpts: page,
      })
    ).page.filter(
      (e: { invitationId?: string }) => e.invitationId === invitationId,
    );
    expect(ownerSees).toEqual([]);
  });

  test("an invitation made through an afterClose grant shows to the owner once the grant closes", async () => {
    const { seed, customer, t } = setup();
    await seed.scope("org", "acme", { subject: "olga", role: "admin" });
    // Gil, a customer sign-in, holds a break-glass admin grant.
    const grantId = await t.mutation(internal.staff.openBreakglass, {
      orgId: "acme",
      subject: "gil",
      role: "admin",
      durationMs: HOUR,
    });
    const { invitationId } = await customer("gil").mutation(api.orgs.invite, {
      orgId: "acme",
      target: "vic@example.com",
      role: "viewer",
    });
    const ownerSees = async () =>
      (
        await customer("olga").query(api.orgs.invitations, { orgId: "acme" })
      ).map((i: { invitationId: string }) => i.invitationId);
    expect(await ownerSees()).not.toContain(invitationId);
    await customer("gil").mutation(api.orgs.closeGrant, {
      orgId: "acme",
      grantId,
    });
    expect(await ownerSees()).toContain(invitationId);
  });

  test("closeGrant: the grants permission or the grant's own subject", async () => {
    const { seed, customer, staff, t, component } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    const open = (subject: string) =>
      customer("alice").mutation(api.orgs.openGrant, {
        orgId: "acme",
        subject,
        role: "viewer",
        kind: "support",
        reason: "ticket",
        durationMs: HOUR,
      });
    const first = await open("sam");
    const second = await open("sue");
    // Sam closes his own grant (staff issuer, which the support kind accepts).
    await staff("sam").mutation(api.orgs.closeGrant, {
      orgId: "acme",
      grantId: first,
    });
    expect(
      await t.query(component.grants.get, { grantId: first }),
    ).toMatchObject({ closeReason: "revoked" });
    // A customer sign-in named "sue" is not the staff member the grant is for.
    expect(
      await codeOf(
        customer("sue").mutation(api.orgs.closeGrant, {
          orgId: "acme",
          grantId: second,
        }),
      ),
    ).toBe("FORBIDDEN");
    // Closing through another scope is NOT_FOUND.
    await seed.scope("org", "beta", { subject: "bea", role: "admin" });
    expect(
      await codeOf(
        customer("bea").mutation(api.orgs.closeGrant, {
          orgId: "beta",
          grantId: second,
        }),
      ),
    ).toBe("NOT_FOUND");
    await customer("alice").mutation(api.orgs.closeGrant, {
      orgId: "acme",
      grantId: second,
    });
  });

  test("listMembers needs the read permission; myScopes lists the caller's own", async () => {
    const { seed, customer, staff } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.scope("org", "beta", { subject: "bea", role: "admin" });
    await seed.member("org", "beta", "alice", "viewer");
    await seed.scope("team", "t1");
    await seed.member("team", "t1", "alice", "lead");
    await seed.member("org", "acme", "quinn", "quant");

    const members = await customer("alice").query(api.orgs.members, {
      orgId: "acme",
      paginationOpts: page,
    });
    expect(
      members.page.map((m: { subject: string }) => m.subject).sort(),
    ).toEqual(["alice", "quinn"]);
    expect(
      await codeOf(
        customer("quinn").query(api.orgs.members, {
          orgId: "acme",
          paginationOpts: page,
        }),
      ),
    ).toBe("FORBIDDEN");

    const mine = await customer("alice").query(api.orgs.mine, {});
    expect(mine.map((s) => s.scopeId).sort()).toEqual(["acme", "beta"]);
    // A staff sign-in with the same subject holds none of them.
    expect(await staff("alice").query(api.orgs.mine, {})).toEqual([]);
  });

  test("myGrants lists the caller's own open grants, hidden ones included", async () => {
    const { t, component, seed, customer, staff } = setup();
    await seed.scope("org", "acme", { subject: "alice", role: "admin" });
    await seed.scope("team", "t1");
    await seed.member("org", "acme", "vic", "viewer");
    const open = (over: Record<string, unknown>) =>
      t.mutation(component.grants.open, {
        kind: "org",
        scopeId: "acme",
        subject: "vic",
        role: "admin",
        grantKind: "breakglass",
        reason: "incident 7",
        visibility: "hidden",
        expiresAt: Date.now() + HOUR,
        actor: SYSTEM,
        ...over,
      });
    const expiresAt = Date.now() + HOUR;
    const hidden = await open({ expiresAt });
    const inTeam = await open({
      kind: "team",
      scopeId: "t1",
      role: "editor",
      visibility: "visible",
      expiresAt,
    });
    // Closed: left out.
    const closed = await open({});
    await t.mutation(component.grants.close, {
      grantId: closed,
      actor: SYSTEM,
    });
    // Its kind accepts only staff sign-ins: left out for a customer caller.
    const support = await open({ grantKind: "support", visibility: "visible" });
    // A grant kind, a role and a scope kind the policy doesn't declare.
    await open({ grantKind: "ghost" });
    await open({ role: "ghost" });
    await seed.scope("zzz", "z1");
    await open({ kind: "zzz", scopeId: "z1" });
    // Someone else's.
    await open({ subject: "carol" });

    const vic = customer("vic");
    const mine = await vic.query(internal.checksProbe.myGrantsAny, {});
    expect(mine).toEqual([
      {
        grantId: hidden,
        kind: "org",
        scopeId: "acme",
        role: "admin",
        grantKind: "breakglass",
        reason: "incident 7",
        expiresAt,
        suspended: false,
      },
      {
        grantId: inTeam,
        kind: "team",
        scopeId: "t1",
        role: "editor",
        grantKind: "breakglass",
        reason: "incident 7",
        expiresAt,
        suspended: false,
      },
    ]);
    // `kind` filters the scope kind, and must be declared.
    const teams = await vic.query(internal.checksProbe.myGrantsAny, {
      kind: "team",
    });
    expect(teams.map((g) => g.grantId)).toEqual([inTeam]);
    expect(
      await codeOf(
        vic.query(internal.checksProbe.myGrantsAny, { kind: "zzz" }),
      ),
    ).toBe("INVALID");
    // The support grant shows to the same subject signed in as staff.
    const asStaff = await staff("vic").query(
      internal.checksProbe.myGrantsAny,
      {},
    );
    expect(asStaff.map((g) => g.grantId)).toEqual([support]);
    // No caller: UNAUTHENTICATED.
    expect(await codeOf(t.query(internal.checksProbe.myGrantsAny, {}))).toBe(
      "UNAUTHENTICATED",
    );
  });

  test("myGrants marks a suspended membership and leaves out expired grants", async () => {
    vi.useFakeTimers();
    try {
      const { t, component, seed, customer } = setup();
      await seed.scope("org", "acme", { subject: "alice", role: "admin" });
      await seed.member("org", "acme", "vic", "viewer");
      await t.mutation(component.members.suspend, {
        kind: "org",
        scopeId: "acme",
        subject: "vic",
        actor: SYSTEM,
      });
      const grant = (expiresAt: number) =>
        t.mutation(component.grants.open, {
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
      const now = Date.now();
      await grant(now + 1_000);
      const lasting = await grant(now + HOUR);
      // Past the first expiry, before its expiry job runs: still an open row.
      vi.setSystemTime(now + 2_000);
      const mine = await customer("vic").query(
        internal.checksProbe.myGrantsAny,
        {},
      );
      expect(mine).toMatchObject([{ grantId: lasting, suspended: true }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * A policy where one sign-in can hold both a membership and reach (one
 * issuer for both kinds), and the audit permission is owner-only.
 */
const ONE = "https://one";
const shared = defineAccess(components.access, {
  adapter: clerk(),
  scopes: {
    platform: {
      issuers: [ONE],
      singleton: true,
      permissions: ["tickets.read"],
      roles: {
        ops: {
          rank: 1,
          can: ["tickets.read"],
          reach: { shop: ["members.manage", "members.invite", "grants.open"] },
        },
      },
    },
    shop: {
      issuers: [ONE],
      permissions: [
        "members.manage",
        "members.invite",
        "audit.read",
        "grants.open",
      ],
      owner: { ownerCan: ["audit.read"] },
      roles: {
        admin: {
          rank: 4,
          can: ["members.manage", "members.invite", "grants.open"],
        },
        manager: { rank: 3, can: ["members.manage", "members.invite"] },
        viewer: { rank: 1, can: ["grants.open"] },
      },
    },
  },
  grants: {
    breakglass: { visibility: "afterClose", maxDurationMs: HOUR },
    quiet: { visibility: "hidden", maxDurationMs: HOUR },
    help: { maxDurationMs: HOUR },
  },
});

describe("actor and view rules beyond the example policy", () => {
  test("a member who also has reach acts as the member, with the member's ceiling", async () => {
    const { t, seed, member, audit } = setup();
    await seed.scope("platform", "default");
    await seed.member("platform", "default", "uma", "ops");
    await seed.scope("shop", "s1", { subject: "owen", role: "admin" });
    await seed.member("shop", "s1", "uma", "manager");
    const uma = t.withIdentity({ issuer: ONE, subject: "uma" });
    const shop = shared.scope("shop", "s1");

    // Reach alone would rank above admin; her own membership (manager, 3) decides.
    expect(
      await codeOf(uma.run((ctx) => shared.assign(ctx, shop, "x", "admin"))),
    ).toBe("FORBIDDEN");
    await uma.run((ctx) => shared.assign(ctx, shop, "y", "manager"));
    const entry = (await audit("shop", "s1")).find((e) => e.subject === "y");
    expect(entry?.actor).toEqual({
      type: "user",
      subject: "uma",
      issuer: ONE,
      role: "manager",
    });

    // Without the membership, reach acts, as a reach actor.
    await seed.member("platform", "default", "pat", "ops");
    const pat = t.withIdentity({ issuer: ONE, subject: "pat" });
    await pat.run((ctx) => shared.assign(ctx, shop, "z", "admin"));
    expect(await member("shop", "s1", "z")).toMatchObject({ role: "admin" });
    const reached = (await audit("shop", "s1")).find((e) => e.subject === "z");
    expect(reached?.actor).toEqual({
      type: "reach",
      subject: "pat",
      issuer: ONE,
      platformRole: "ops",
    });
  });

  test("an owner holding the audit permission only through ownerCan gets the owner view", async () => {
    const { t, component, seed } = setup();
    await seed.scope("shop", "s1", { subject: "owen", role: "viewer" });
    await seed.member("shop", "s1", "vi", "viewer");
    await t.mutation(component.grants.open, {
      kind: "shop",
      scopeId: "s1",
      subject: "sam",
      role: "admin",
      grantKind: "breakglass",
      reason: "incident",
      visibility: "afterClose",
      expiresAt: Date.now() + HOUR,
      actor: { type: "system", name: "test" },
    });
    const shop = shared.scope("shop", "s1");
    const owen = t.withIdentity({ issuer: ONE, subject: "owen" });
    const entries = await owen.run((ctx) => shared.listAudit(ctx, shop, page));
    expect(entries.page.map((e) => e.action)).not.toContain("grant.opened");
    // A member without the owner flag holds no audit.read at all.
    expect(
      await codeOf(
        t
          .withIdentity({ issuer: ONE, subject: "vi" })
          .run((ctx) => shared.listAudit(ctx, shop, page)),
      ),
    ).toBe("FORBIDDEN");
    // His viewer role holds grants.open, but through his own membership: the
    // scope side, so the owner view still hides the open breakglass.
    const grants = await owen.run((ctx) => shared.listGrants(ctx, shop));
    expect(grants.map((g) => g.grantKind)).toEqual([]);
    // Staff reach holding grants.open is the platform side: the admin view.
    await seed.scope("platform", "default");
    await seed.member("platform", "default", "pat", "ops");
    const pat = t.withIdentity({ issuer: ONE, subject: "pat" });
    const reached = await pat.run((ctx) => shared.listGrants(ctx, shop));
    expect(reached.map((g) => g.grantKind)).toEqual(["breakglass"]);
  });

  test("listInvitations hides invitations carrying a hidden or still-open afterClose grant from the scope side", async () => {
    const { t, seed } = setup();
    await seed.scope("shop", "s1", { subject: "owen", role: "admin" });
    const shop = shared.scope("shop", "s1");
    const owen = t.withIdentity({ issuer: ONE, subject: "owen" });
    await owen.run((ctx) =>
      shared.invite(ctx, shop, { target: "vi@example.com", role: "viewer" }),
    );
    const { token } = await owen.run((ctx) =>
      shared.invite(ctx, shop, {
        target: "gus@example.com",
        role: "manager",
        grant: { kind: "breakglass", reason: "incident", durationMs: HOUR },
      }),
    );
    const roles = async () =>
      (await owen.run((ctx) => shared.listInvitations(ctx, shop))).map(
        (i) => i.role,
      );
    // Pending: it has opened no grant yet, so it stays hidden.
    expect(await roles()).toEqual(["viewer"]);
    // Accepted: the grant is open, still hidden.
    const gus = t.withIdentity({
      issuer: ONE,
      subject: "gus",
      email: "gus@example.com",
      emailVerified: true,
    });
    const accepted = await gus.run((ctx) =>
      shared.acceptInvitation(ctx, token),
    );
    expect(await roles()).toEqual(["viewer"]);
    // Closed: the owner is told afterwards.
    if (accepted.outcome !== "grant") throw new Error("expected a grant");
    await gus.run((ctx) => shared.closeGrant(ctx, shop, accepted.grantId));
    expect((await roles()).sort()).toEqual(["manager", "viewer"]);
    // Staff reach with the invite permission is the platform side and sees all.
    await seed.scope("platform", "default");
    await seed.member("platform", "default", "pat", "ops");
    const pat = t.withIdentity({ issuer: ONE, subject: "pat" });
    expect(
      (await pat.run((ctx) => shared.listInvitations(ctx, shop)))
        .map((i) => i.role)
        .sort(),
    ).toEqual(["manager", "viewer"]);
  });

  test("an invitation needing the grants permission from a hidden grant is hidden from the owner", async () => {
    const { t, component, seed } = setup();
    await seed.scope("shop", "s1", { subject: "owen", role: "admin" });
    // Mo invites through his membership (manager) and holds the grants
    // permission only through a hidden grant (viewer).
    await seed.member("shop", "s1", "mo", "manager");
    await t.mutation(component.grants.open, {
      kind: "shop",
      scopeId: "s1",
      subject: "mo",
      role: "viewer",
      grantKind: "quiet",
      reason: "court order",
      visibility: "hidden",
      expiresAt: Date.now() + HOUR,
      actor: { type: "system", name: "test" },
    });
    const shop = shared.scope("shop", "s1");
    const mo = t.withIdentity({ issuer: ONE, subject: "mo" });
    const { invitationId } = await mo.run((ctx) =>
      shared.invite(ctx, shop, {
        target: "x@example.com",
        role: "viewer",
        grant: { kind: "help", reason: "onboarding", durationMs: HOUR },
      }),
    );
    await mo.run((ctx) => shared.revokeInvitation(ctx, shop, invitationId));
    const owen = t.withIdentity({ issuer: ONE, subject: "owen" });
    const actions = (
      await owen.run((ctx) => shared.listAudit(ctx, shop, page))
    ).page.map((e) => e.action);
    expect(actions).not.toContain("invitation.created");
    expect(actions).not.toContain("invitation.revoked");
  });

  test("a grant of a kind with no issuers of its own is scope side and can't see hidden grants", async () => {
    const { t, component, seed } = setup();
    await seed.scope("shop", "s1", { subject: "owen", role: "admin" });
    const open = (subject: string, grantKind: string, visibility: string) =>
      t.mutation(component.grants.open, {
        kind: "shop",
        scopeId: "s1",
        subject,
        role: "admin",
        grantKind,
        reason: "r",
        visibility: visibility as "hidden" | "afterClose" | "visible",
        expiresAt: Date.now() + HOUR,
        actor: { type: "system", name: "test" },
      });
    await open("quinn", "quiet", "hidden");
    // Gia, a second account on the shop's own issuer, holds a breakglass grant.
    await open("gia", "breakglass", "afterClose");
    const gia = t.withIdentity({ issuer: ONE, subject: "gia" });
    const shop = shared.scope("shop", "s1");
    const seen = await gia.run((ctx) => shared.listGrants(ctx, shop));
    expect(seen.map((g) => g.grantKind)).toEqual([]);
  });
});

/**
 * A policy with a grant kind that can't hand out access (`delegate: false`)
 * beside one that can, and staff reach into the same kind.
 */
const deleg = defineAccess(components.access, {
  adapter: clerk(),
  scopes: {
    platform: {
      issuers: [ONE],
      singleton: true,
      permissions: ["tickets.read"],
      roles: {
        ops: {
          rank: 1,
          can: ["tickets.read"],
          reach: { desk: ["members.manage", "members.invite", "grants.open"] },
        },
      },
    },
    desk: {
      issuers: [ONE],
      permissions: [
        "members.manage",
        "members.invite",
        "grants.open",
        "docs.read",
      ],
      roles: {
        admin: {
          rank: 4,
          can: ["members.manage", "members.invite", "grants.open", "docs.read"],
        },
        // Mid-rank, and itself holds every admin permission.
        lead: {
          rank: 2,
          can: ["members.manage", "members.invite", "grants.open", "docs.read"],
        },
        // Invites, but holds no grants permission of its own.
        host: { rank: 2, can: ["members.invite", "docs.read"] },
        viewer: { rank: 1, can: ["docs.read"] },
      },
    },
  },
  grants: {
    temp: { maxDurationMs: HOUR, delegate: false },
    help: { maxDurationMs: HOUR },
  },
});

describe("grant kinds with delegate: false", () => {
  async function world() {
    const w = setup();
    const { t, component, seed } = w;
    await seed.scope("desk", "d1");
    await seed.member("desk", "d1", "mem", "lead");
    await seed.member("desk", "d1", "sus", "viewer");
    await t.mutation(component.members.suspend, {
      kind: "desk",
      scopeId: "d1",
      subject: "sus",
      actor: SYSTEM,
    });
    const grant = (subject: string, grantKind: string, role = "admin") =>
      t.mutation(component.grants.open, {
        kind: "desk",
        scopeId: "d1",
        subject,
        role,
        grantKind,
        reason: "cover",
        visibility: "visible",
        expiresAt: Date.now() + HOUR,
        actor: SYSTEM,
      });
    const as = (subject: string) => t.withIdentity({ issuer: ONE, subject });
    return { ...w, grant, as, desk: deleg.scope("desk", "d1") };
  }
  const grantOpts = (subject: string) => ({
    subject,
    role: "viewer" as const,
    kind: "help" as const,
    reason: "cover",
    durationMs: HOUR,
  });

  test("a non-delegating grant alone hands out nothing", async () => {
    const { grant, as, desk } = await world();
    await grant("tia", "temp");
    const tia = as("tia");
    for (const call of [
      tia.run((ctx) => deleg.assign(ctx, desk, "new", "viewer")),
      // Demotion is handing out a role too.
      tia.run((ctx) => deleg.assign(ctx, desk, "mem", "viewer")),
      tia.run((ctx) => deleg.resume(ctx, desk, "sus")),
      tia.run((ctx) =>
        deleg.invite(ctx, desk, { target: "x@example.com", role: "viewer" }),
      ),
      tia.run((ctx) => deleg.openGrant(ctx, desk, grantOpts("gil"))),
    ]) {
      expect(await codeOf(call)).toBe("FORBIDDEN");
    }
    // It still gives its role's permissions to ordinary checks.
    expect(await tia.run((ctx) => deleg.can(ctx, desk, "members.manage"))).toBe(
      true,
    );
  });

  test("a non-delegating grant still removes access", async () => {
    const { t, member, grant, as, desk } = await world();
    await grant("tia", "temp");
    const other = await grant("gil", "help", "viewer");
    const { invitationId } = await t.run((ctx) =>
      deleg
        .asSystem("seed", "test fixture")
        .invite(ctx, desk, { target: "x@example.com", role: "viewer" }),
    );
    const tia = as("tia");
    await tia.run((ctx) => deleg.suspend(ctx, desk, "mem"));
    expect(await member("desk", "d1", "mem")).toMatchObject({
      suspended: true,
    });
    await tia.run((ctx) => deleg.revoke(ctx, desk, "sus"));
    expect(await member("desk", "d1", "sus")).toBeNull();
    await tia.run((ctx) => deleg.revokeInvitation(ctx, desk, invitationId));
    await tia.run((ctx) => deleg.closeGrant(ctx, desk, other));
  });

  test("with a membership too, the membership acts and sets the ceiling", async () => {
    const { seed, grant, as, desk, member, audit } = await world();
    await grant("mem", "temp");
    const mem = as("mem");
    // The lead membership (rank 2) passes; the admin grant (4) doesn't lend its rank.
    await mem.run((ctx) => deleg.assign(ctx, desk, "new", "viewer"));
    const entry = (await audit("desk", "d1")).find((e) => e.subject === "new");
    expect(entry?.actor).toMatchObject({ subject: "mem", role: "lead" });
    expect(entry).not.toHaveProperty("actingGrantId");
    expect(
      await codeOf(mem.run((ctx) => deleg.assign(ctx, desk, "x", "admin"))),
    ).toBe("FORBIDDEN");
    await mem.run((ctx) => deleg.resume(ctx, desk, "sus"));
    expect(await member("desk", "d1", "sus")).toMatchObject({
      suspended: false,
    });
    await mem.run((ctx) =>
      deleg.invite(ctx, desk, { target: "x@example.com", role: "lead" }),
    );
    expect(
      await codeOf(
        mem.run((ctx) =>
          deleg.invite(ctx, desk, { target: "y@example.com", role: "admin" }),
        ),
      ),
    ).toBe("FORBIDDEN");
    // The grant decision of an invitation carrying a grant is filtered too.
    expect(
      await codeOf(
        mem.run((ctx) =>
          deleg.invite(ctx, desk, {
            target: "z@example.com",
            role: "admin",
            grant: { kind: "help", reason: "cover", durationMs: HOUR },
          }),
        ),
      ),
    ).toBe("FORBIDDEN");
    await mem.run((ctx) =>
      deleg.invite(ctx, desk, {
        target: "z@example.com",
        role: "lead",
        grant: { kind: "help", reason: "cover", durationMs: HOUR },
      }),
    );
    await mem.run((ctx) => deleg.openGrant(ctx, desk, grantOpts("gil")));
    // An invitation carrying a grant also needs the grants decision, which a
    // host passes only through the non-delegating grant.
    await seed.member("desk", "d1", "hos", "host");
    await grant("hos", "temp");
    const hos = as("hos");
    await hos.run((ctx) =>
      deleg.invite(ctx, desk, { target: "h@example.com", role: "viewer" }),
    );
    expect(
      await codeOf(
        hos.run((ctx) =>
          deleg.invite(ctx, desk, {
            target: "h2@example.com",
            role: "viewer",
            grant: { kind: "help", reason: "cover", durationMs: HOUR },
          }),
        ),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(
        mem.run((ctx) =>
          deleg.openGrant(ctx, desk, { ...grantOpts("hal"), role: "admin" }),
        ),
      ),
    ).toBe("FORBIDDEN");
  });

  test("a grant kind without the flag still hands out access", async () => {
    const { grant, as, desk, member } = await world();
    await grant("hal", "help");
    const hal = as("hal");
    await hal.run((ctx) => deleg.assign(ctx, desk, "new", "admin"));
    expect(await member("desk", "d1", "new")).toMatchObject({ role: "admin" });
    await hal.run((ctx) => deleg.openGrant(ctx, desk, grantOpts("gil")));
  });

  test("staff with reach still pass as reach when their grant is filtered out", async () => {
    const { seed, grant, as, desk, audit } = await world();
    await seed.scope("platform", "default");
    await seed.member("platform", "default", "pat", "ops");
    await grant("pat", "temp");
    await as("pat").run((ctx) => deleg.assign(ctx, desk, "new", "admin"));
    const entry = (await audit("desk", "d1")).find((e) => e.subject === "new");
    expect(entry?.actor).toEqual({
      type: "reach",
      subject: "pat",
      issuer: ONE,
      platformRole: "ops",
    });
  });
});
