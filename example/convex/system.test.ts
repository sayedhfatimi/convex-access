/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { register } from "../../src/test.js";
import { api, internal } from "./_generated/api.js";
import { access } from "./access.js";
import schema from "./schema.js";

const STAFF = "https://staff";
const CUSTOMER = "https://customer";
const HOUR = 3_600_000;
const SECRET = "test-webhook-secret";
const page = { numItems: 100, cursor: null };

function setup() {
  const t = convexTest(schema, import.meta.glob("./**/*.*s"));
  const component = register(t);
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
    }[];
  return { t, component, member, audit };
}

async function codeOf(promise: Promise<unknown>) {
  return await promise.then(
    () => undefined,
    (e: { data?: { code?: string } }) => e.data?.code ?? String(e),
  );
}

beforeEach(() => {
  vi.stubEnv("WEBHOOK_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the system path", () => {
  test("asSystem refuses inside a signed-in call and works without an identity", async () => {
    const { t, member, audit } = setup();
    const signedIn = t.withIdentity({ issuer: STAFF, subject: "sam" });
    expect(
      await codeOf(
        signedIn.mutation(internal.staff.bootstrap, { subject: "root" }),
      ),
    ).toBe("FORBIDDEN");
    expect(await member("platform", "default", "root")).toBeNull();

    await t.mutation(internal.staff.bootstrap, { subject: "root" });
    expect(await member("platform", "default", "root")).toMatchObject({
      role: "super_admin",
      isOwner: false,
    });
    // One change, one entry: the first member rides on scope.created.
    const entries = await audit("platform", "default");
    expect(entries.map((e) => e.action)).toEqual(["scope.created"]);
    expect(entries[0].subject).toBe("root");
    for (const e of entries) {
      expect(e.actor).toEqual({ type: "system", name: "bootstrap" });
      expect(e.reason).toBe("first platform setup");
    }

    // allowSignedIn opts in explicitly.
    await signedIn.mutation(internal.staff.assignStaffSignedIn, {
      subject: "sam",
      role: "ops",
    });
    expect(await member("platform", "default", "sam")).toMatchObject({
      role: "ops",
    });
    expect(
      await codeOf(
        signedIn.mutation(internal.staff.assignStaff, {
          subject: "sue",
          role: "support",
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("asSystem works from an HTTP action without a token", async () => {
    const { t, member } = setup();
    await t.mutation(internal.staff.bootstrap, { subject: "root" });
    const { token } = await t.mutation(internal.staff.inviteStaff, {
      email: "sam@staff.example",
      role: "support",
    });
    const call = (secret: string) =>
      t.fetch("/webhooks/signup", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-secret": secret,
        },
        body: JSON.stringify({
          token,
          subject: "sam",
          email: "sam@staff.example",
        }),
      });
    expect((await call("wrong")).status).toBe(401);
    const res = await call(SECRET);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: "membership" });
    expect(await member("platform", "default", "sam")).toMatchObject({
      role: "support",
    });
  });

  test("acceptInvitationFor accepts for a webhook-verified subject", async () => {
    const { t, member, audit } = setup();
    await t.mutation(internal.staff.bootstrap, { subject: "root" });
    const invite = async () =>
      (
        await t.mutation(internal.staff.inviteStaff, {
          email: "Sam@Staff.Example",
          role: "support",
        })
      ).token;
    const token = await invite();
    // An email-bound invitation needs the app to vouch the email is verified.
    expect(
      await codeOf(
        t.mutation(internal.staff.acceptForWebhook, {
          token,
          subject: "sam",
          email: "sam@staff.example",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(
        t.mutation(internal.staff.acceptForWebhook, {
          token,
          subject: "sam",
          email: "eve@staff.example",
          emailVerified: true,
        }),
      ),
    ).toBe("FORBIDDEN");
    const res = await t.mutation(internal.staff.acceptForWebhook, {
      token,
      subject: "sam",
      email: "sam@staff.example",
      emailVerified: true,
    });
    expect(res).toMatchObject({ outcome: "membership", role: "support" });
    expect(await member("platform", "default", "sam")).toMatchObject({
      role: "support",
    });
    const accepted = (await audit("platform", "default")).find(
      (e) => e.action === "invitation.accepted",
    );
    expect(accepted).toMatchObject({
      actor: { type: "system", name: "signup-webhook" },
      subject: "sam",
      reason: "provider sign-up webhook",
    });
  });

  test("a grant accepted through the system keeps the inviter's reason on grant.opened", async () => {
    const { t, audit } = setup();
    await t.mutation(internal.staff.createOrg, {
      orgId: "acme",
      owner: { subject: "alice", role: "admin" },
    });
    const { token } = await t
      .withIdentity({ issuer: CUSTOMER, subject: "alice" })
      .mutation(api.orgs.invite, {
        orgId: "acme",
        target: "sam@staff.example",
        role: "viewer",
        grant: { kind: "support", reason: "ticket 42", durationMs: HOUR },
      });
    const res = await t.mutation(internal.staff.acceptForWebhook, {
      token,
      subject: "sam",
      email: "sam@staff.example",
      emailVerified: true,
    });
    expect(res).toMatchObject({ outcome: "grant" });
    const entries = await audit("org", "acme");
    expect(entries.find((e) => e.action === "grant.opened")?.reason).toBe(
      "ticket 42",
    );
    expect(
      entries.find((e) => e.action === "invitation.accepted")?.reason,
    ).toBe("provider sign-up webhook");
  });

  test("system recovery, scope deletion, erasure and retention", async () => {
    const { t, component, member, audit } = setup();
    await t.mutation(internal.staff.createOrg, {
      orgId: "acme",
      owner: { subject: "alice", role: "admin" },
    });
    await t.mutation(component.members.assign, {
      kind: "org",
      scopeId: "acme",
      subject: "bob",
      role: "viewer",
      actor: { type: "system", name: "seed" },
    });
    // Recovery: the system moves the owner flag.
    await t.mutation(internal.staff.transferOrg, { orgId: "acme", to: "bob" });
    expect(await member("org", "acme", "bob")).toMatchObject({
      isOwner: true,
    });
    const transferred = (await audit("org", "acme")).find(
      (e) => e.action === "owner.transferred",
    );
    expect(transferred).toMatchObject({
      actor: { type: "system", name: "support-console" },
      reason: "owner recovery",
    });

    // Erasure refuses an owner, then works once the scope is gone.
    expect(
      await codeOf(t.mutation(internal.staff.redact, { subject: "bob" })),
    ).toBe("CONFLICT");
    expect(
      await t.mutation(internal.staff.redact, { subject: "alice" }),
    ).toEqual({ more: false });
    expect(await member("org", "acme", "alice")).toBeNull();

    expect(
      await t.mutation(internal.staff.deleteOrg, { orgId: "acme" }),
    ).toEqual({ more: false });
    expect(await member("org", "acme", "bob")).toBeNull();
    const deleted = (await audit("org", "acme")).find(
      (e) => e.action === "scope.deleted",
    );
    expect(deleted).toMatchObject({
      actor: { type: "system", name: "support-console" },
      reason: "customer asked to close the account",
    });

    // Retention: nothing is an hour old yet; with 0 everything before now goes.
    expect(
      await t.mutation(internal.staff.purge, { olderThanMs: HOUR }),
    ).toEqual({ deleted: 0, more: false });
    const purged = await t.mutation(internal.staff.purge, { olderThanMs: 0 });
    expect(purged.more).toBe(false);
  });

  test("a system grant carries the system reason", async () => {
    const { t, component, audit } = setup();
    await t.mutation(internal.staff.createOrg, {
      orgId: "acme",
      owner: { subject: "alice", role: "admin" },
    });
    const grantId = await t.mutation(internal.staff.openBreakglass, {
      orgId: "acme",
      subject: "sam",
      role: "admin",
      durationMs: HOUR,
    });
    expect(await t.query(component.grants.get, { grantId })).toMatchObject({
      reason: "incident response",
      visibility: "afterClose",
      openedBy: { type: "system", name: "breakglass" },
    });
    expect(
      await codeOf(
        t.mutation(internal.staff.openBreakglass, {
          orgId: "acme",
          subject: "sam",
          role: "admin",
          durationMs: 2 * HOUR,
        }),
      ),
    ).toBe("INVALID");
    const opened = (await audit("org", "acme")).find(
      (e) => e.action === "grant.opened",
    );
    expect(opened?.reason).toBe("incident response");
    expect(
      await codeOf(
        t
          .withIdentity({ issuer: CUSTOMER, subject: "x" })
          .mutation(internal.staff.openBreakglass, {
            orgId: "acme",
            subject: "sam",
            role: "admin",
            durationMs: HOUR,
          }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("the system path lists grants and the audit trail in the admin view, and audit by subject", async () => {
    const { t } = setup();
    await t.mutation(internal.staff.createOrg, {
      orgId: "acme",
      owner: { subject: "alice", role: "admin" },
    });
    await t.mutation(internal.staff.openBreakglass, {
      orgId: "acme",
      subject: "sam",
      role: "admin",
      durationMs: HOUR,
    });
    const system = access.asSystem("support-console", "data subject request");
    const org = access.scope("org", "acme");
    const grants = await t.run((ctx) => system.listGrants(ctx, org));
    expect(grants.map((g) => g.grantKind)).toEqual(["breakglass"]);
    const entries = await t.run((ctx) => system.listAudit(ctx, org, page));
    expect(entries.page.map((e) => e.action)).toContain("grant.opened");
    const aboutSam = await t.run((ctx) =>
      system.listAuditForSubject(ctx, "sam", page),
    );
    expect(aboutSam.page.map((e) => e.action)).toEqual(["grant.opened"]);
    // Still the system path: refused inside a signed-in call.
    expect(
      await codeOf(
        t
          .withIdentity({ issuer: CUSTOMER, subject: "x" })
          .run((ctx) => system.listAuditForSubject(ctx, "sam", page)),
      ),
    ).toBe("FORBIDDEN");
  });

  test("the system path creates an owned scope only with its owner", async () => {
    const { t, member } = setup();
    const system = access.asSystem("support-console", "org for a customer");
    expect(
      await codeOf(
        t.run((ctx) => system.createScope(ctx, access.scope("org", "acme"))),
      ),
    ).toBe("INVALID");
    await t.run((ctx) =>
      system.createScope(ctx, access.scope("org", "acme"), {
        owner: { subject: "alice", role: "admin" },
      }),
    );
    expect(await member("org", "acme", "alice")).toMatchObject({
      isOwner: true,
    });
    // A kind with no owner may still start empty.
    await t.run((ctx) => system.createScope(ctx, access.scope("team", "t1")));
  });

  test("redactEmail erases an email from invitations and their audit entries", async () => {
    const { t, component } = setup();
    await t.mutation(internal.staff.createOrg, {
      orgId: "acme",
      owner: { subject: "alice", role: "admin" },
    });
    await t
      .withIdentity({ issuer: CUSTOMER, subject: "alice" })
      .mutation(api.orgs.invite, {
        orgId: "acme",
        target: "Pat@Example.com",
        role: "viewer",
      });
    const system = access.asSystem("privacy", "erasure request");
    expect(
      await t.run((ctx) => system.redactEmail(ctx, "pat@example.com")),
    ).toEqual({ more: false });
    const dump = JSON.stringify({
      i: await t.query(component.invitations.list, {
        kind: "org",
        scopeId: "acme",
        view: "admin",
      }),
      a: await t.query(component.audit.list, {
        kind: "org",
        scopeId: "acme",
        view: "admin",
        paginationOpts: page,
      }),
    });
    expect(dump.toLowerCase()).not.toContain("pat@example.com");
    expect(await codeOf(t.run((ctx) => system.redactEmail(ctx, " ")))).toBe(
      "INVALID",
    );
  });
});
