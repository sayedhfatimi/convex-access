/// <reference types="vite/client" />
/**
 * The live-test module run offline, with fake Clerk and WorkOS identities:
 * catches harness mistakes before a deployment. The real run uses real
 * tokens (see `livetest.ts`).
 */
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { register } from "../../src/test.js";
import { api, internal } from "./_generated/api.js";
import schema from "./schema.js";

const CLERK = "https://clerk.livetest.example";
const CLIENT = "client_livetest";
const WORKOS = `https://api.workos.com/user_management/${CLIENT}`;

// Read when convex-test first imports livetest.ts (lazily, per call).
process.env.CLERK_JWT_ISSUER_DOMAIN = CLERK;
process.env.WORKOS_CLIENT_ID = CLIENT;
delete process.env.LIVETEST_DELIBERATELY_UNSET;

function setup() {
  const t = convexTest(schema, import.meta.glob("./**/*.*s"));
  register(t);
  const person = (
    issuer: string,
    subject: string,
    extra: Record<string, unknown> = {},
  ) => t.withIdentity({ issuer, subject, ...extra });
  return { t, person };
}

async function codeOf(promise: Promise<unknown>) {
  return await promise.then(
    () => undefined,
    (e: { data?: { code?: string } }) => e.data?.code ?? String(e),
  );
}

const space = (scopeId: string) => ({ kind: "clerkSpace" as const, scopeId });

describe("livetest harness", () => {
  test("whoami resolves each provider through combine", async () => {
    const { person } = setup();
    const a = person(CLERK, "user_a", {
      email: "a@example.com",
      emailVerified: true,
      fva: [2, -1],
    });
    const w = person(WORKOS, "user_w", { auth_time: 1_700_000_000 });
    const me = await a.query(api.livetest.whoami, {});
    expect(me.adapter).toBe("clerk");
    expect(me.caller).toMatchObject({
      subject: "user_a",
      issuer: CLERK,
      emailVerified: true,
    });
    expect(me.caller?.verifiedAt).toBeTypeOf("number");
    const them = await w.query(api.livetest.whoami, {});
    expect(them.adapter).toBe("workos");
    expect(them.caller?.verifiedAt).toBe(1_700_000_000_000);
  });

  test("memberships, ceiling, invitations, issuer locking and erasure", async () => {
    const { t, person } = setup();
    const a = person(CLERK, "user_a", { email: "a@example.com" });
    const b = person(CLERK, "user_b", {
      email: "b@example.com",
      emailVerified: true,
    });
    const c = person(CLERK, "user_c", { email: "c@example.com" });
    const w = person(WORKOS, "user_w");
    for (const p of [a, b, c, w]) await p.mutation(api.livetest.register, {});
    const people = await a.query(api.livetest.people, {});
    const id = (name: string) =>
      people.find((p) => p.name === name || p.name === `user_${name}`)
        ?.userId as (typeof people)[number]["userId"];

    const { scopeId } = await a.mutation(api.livetest.createSpace, {
      kind: "clerkSpace",
    });
    const s = space(scopeId);
    expect(
      await b.query(api.livetest.check, { ...s, permission: "docs.read" }),
    ).toMatchObject({ can: false });
    expect(
      await a.mutation(api.livetest.assign, {
        ...s,
        userId: id("b@example.com"),
        role: "admin",
      }),
    ).toBe("assigned");
    // Ties allowed, owner refused.
    expect(
      await b.mutation(api.livetest.assign, {
        ...s,
        userId: id("c@example.com"),
        role: "admin",
      }),
    ).toBe("assigned");
    expect(
      await codeOf(
        b.mutation(api.livetest.changeRole, {
          ...s,
          member: "user_c",
          role: "owner",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(
        b.mutation(api.livetest.transfer, { ...s, member: "user_c" }),
      ),
    ).toBe("FORBIDDEN");

    // Email binding: verified match passes, others fail, inviter can't.
    const { token } = await a.mutation(api.livetest.invite, {
      ...s,
      role: "editor",
      bind: "email",
      email: "b@example.com",
    });
    expect(await codeOf(a.mutation(api.livetest.accept, { token }))).toBe(
      "FORBIDDEN",
    );
    expect(await codeOf(c.mutation(api.livetest.accept, { token }))).toBe(
      "FORBIDDEN",
    );
    const unverified = person(CLERK, "user_u", { email: "u@example.com" });
    const bound = await a.mutation(api.livetest.invite, {
      ...s,
      role: "viewer",
      bind: "email",
      email: "u@example.com",
    });
    expect(
      await codeOf(
        unverified.mutation(api.livetest.accept, { token: bound.token }),
      ),
    ).toBe("FORBIDDEN");

    // Issuer locking: no WorkOS member in a Clerk space; the staff grant works.
    expect(
      await codeOf(
        w.mutation(api.livetest.createSpace, { kind: "clerkSpace" }),
      ),
    ).toBe("FORBIDDEN");
    const bearer = await a.mutation(api.livetest.invite, {
      ...s,
      role: "viewer",
      bind: "bearer",
    });
    expect(
      await codeOf(w.mutation(api.livetest.accept, { token: bearer.token })),
    ).toBe("FORBIDDEN");
    await a.mutation(api.livetest.openGrant, {
      ...s,
      userId: id("user_w"),
      role: "editor",
      grantKind: "temp",
    });
    expect(
      (await w.query(api.livetest.check, { ...s, permission: "docs.read" }))
        .can,
    ).toBe(false);
    await a.mutation(api.livetest.openGrant, {
      ...s,
      userId: id("user_w"),
      role: "viewer",
      grantKind: "staff",
    });
    expect(
      await w.query(api.livetest.check, { ...s, permission: "docs.read" }),
    ).toMatchObject({ can: true, require: { ok: true, via: "grant" } });

    // Suspend and resume.
    await a.mutation(api.livetest.suspend, { ...s, member: "user_c" });
    expect(
      (await c.query(api.livetest.check, { ...s, permission: "docs.read" }))
        .can,
    ).toBe(false);
    await a.mutation(api.livetest.resume, { ...s, member: "user_c" });
    expect(
      (await c.query(api.livetest.check, { ...s, permission: "docs.read" }))
        .can,
    ).toBe(true);

    const actions = (await a.query(api.livetest.audit, s)).map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "scope.created",
        "member.assigned",
        "invitation.created",
        "grant.opened",
        "member.suspended",
        "member.resumed",
      ]),
    );

    // Erasure refuses an owner, then succeeds after a transfer.
    expect(
      await codeOf(t.mutation(internal.livetest.redact, { subject: "user_a" })),
    ).toBe("CONFLICT");
    await a.mutation(api.livetest.transfer, { ...s, member: "user_b" });
    expect(
      await t.mutation(internal.livetest.redact, { subject: "user_a" }),
    ).toEqual({ more: false });
  });

  test("a 60-second grant ends at expiresAt", async () => {
    vi.useFakeTimers();
    try {
      const { person } = setup();
      const a = person(CLERK, "user_a");
      const b = person(CLERK, "user_b");
      await b.mutation(api.livetest.register, {});
      const [bee] = await a.query(api.livetest.people, {});
      const { scopeId } = await a.mutation(api.livetest.createSpace, {
        kind: "clerkSpace",
      });
      const s = space(scopeId);
      const { expiresAt } = await a.mutation(api.livetest.openGrant, {
        ...s,
        userId: bee?.userId as NonNullable<typeof bee>["userId"],
        role: "editor",
        grantKind: "temp",
      });
      expect(expiresAt).toBeTypeOf("number");
      expect(
        (await b.query(api.livetest.check, { ...s, permission: "docs.write" }))
          .can,
      ).toBe(true);
      vi.advanceTimersByTime(61_000);
      expect(
        await b.query(api.livetest.check, { ...s, permission: "docs.write" }),
      ).toMatchObject({ can: false, require: { ok: false } });
    } finally {
      vi.useRealTimers();
    }
  });

  test("step-up: freshWithin passes a recent sign-in, REVERIFY otherwise", async () => {
    const { person } = setup();
    const w = person(WORKOS, "user_w", {
      auth_time: Math.floor(Date.now() / 1000) - 60,
    });
    const { scopeId } = await w.mutation(api.livetest.createSpace, {
      kind: "workosSpace",
    });
    const s = { kind: "workosSpace" as const, scopeId };
    expect(
      (
        await w.query(api.livetest.check, {
          ...s,
          atLeast: "viewer",
          freshWithinMs: 10 * 60_000,
        })
      ).can,
    ).toBe(true);
    expect(
      await w.query(api.livetest.check, {
        ...s,
        atLeast: "viewer",
        freshWithinMs: 1_000,
      }),
    ).toMatchObject({
      can: false,
      require: { ok: false, error: { code: "REVERIFY" } },
    });
  });

  test("an issuer from an unset env var fails validation", async () => {
    const { person } = setup();
    const result = await person(CLERK, "user_a").query(
      api.livetest.unsetIssuerRepro,
      {},
    );
    expect(result.bogus).toMatchObject({
      issuer: "undefined/oauth",
      validated: false,
    });
    expect(result.bogus.error).toMatch(
      /scope kind "probe".*environment variable.*unset/,
    );
    expect(result.control).toMatchObject({ validated: true, allowed: true });
  });
});
