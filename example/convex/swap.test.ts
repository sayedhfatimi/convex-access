/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { clerk } from "../../src/adapters/clerk.js";
import { workos } from "../../src/adapters/workos.js";
import {
  type Caller,
  defineAccess,
  definePolicy,
  type ResolveSubject,
} from "../../src/client/index.js";
import { register } from "../../src/test.js";
import { components } from "./_generated/api.js";
import schema from "./schema.js";

/**
 * The provider swap: memberships are keyed by the app's own user id, so the
 * same rows pass the same checks whichever adapter reads the sign-in, as long
 * as `resolveSubject` maps each provider's subject to that id.
 */
const CLERK = "https://clerk.example.com";
/** AuthKit's issuer form: `https://api.workos.com/user_management/<client id>`. */
const WORKOS = "https://api.workos.com/user_management/client_01EXAMPLE";

const policy = definePolicy({
  scopes: {
    org: {
      issuers: [CLERK, WORKOS],
      permissions: [
        "members.manage",
        "members.read",
        "bots.read",
        "bots.write",
      ],
      owner: { ownerCan: ["members.manage"] },
      roles: {
        admin: { rank: 3, can: ["members.*", "bots.*"] },
        quant: { rank: 2, can: ["bots.*"] },
        viewer: { rank: 1, can: ["bots.read"] },
      },
    },
  },
  grants: { support: { maxDurationMs: 3_600_000 } },
});

/** The app's users table, reduced to issuer + provider subject -> user id. */
const USERS = new Map<string, string>([
  [`${CLERK}|user_2clerkAda`, "u_ada"],
  [`${WORKOS}|user_01WorkosAda`, "u_ada"],
  [`${CLERK}|user_2clerkBen`, "u_ben"],
  [`${WORKOS}|user_01WorkosBen`, "u_ben"],
  [`${CLERK}|user_2clerkSam`, "u_sam"],
  [`${WORKOS}|user_01WorkosSam`, "u_sam"],
]);

const resolveSubject: ResolveSubject = async (_ctx, caller: Caller) =>
  USERS.get(`${caller.issuer}|${caller.subject}`) ?? null;

const viaClerk = defineAccess(components.access, {
  ...policy,
  adapter: clerk(),
  resolveSubject,
});
const viaWorkos = defineAccess(components.access, {
  ...policy,
  adapter: workos(),
  resolveSubject,
});

const SYSTEM = { type: "system", name: "test" } as const;

async function seeded() {
  const t = convexTest(schema, import.meta.glob("./**/*.*s"));
  const component = register(t);
  await t.mutation(component.scopes.create, {
    kind: "org",
    scopeId: "acme",
    owner: { subject: "u_ada", role: "admin" },
    actor: SYSTEM,
  });
  await t.mutation(component.members.assign, {
    kind: "org",
    scopeId: "acme",
    subject: "u_ben",
    role: "viewer",
    actor: SYSTEM,
  });
  await t.mutation(component.grants.open, {
    kind: "org",
    scopeId: "acme",
    subject: "u_sam",
    role: "quant",
    grantKind: "support",
    reason: "ticket 42",
    visibility: "visible",
    expiresAt: Date.now() + 3_600_000,
    actor: SYSTEM,
  });
  return t;
}

/** Each person's sign-in at each provider. WorkOS issuers carry a trailing slash. */
const SIGN_INS = [
  {
    user: "u_ada",
    clerk: { issuer: `${CLERK}/`, subject: "user_2clerkAda" },
    workos: { issuer: `${WORKOS}/`, subject: "user_01WorkosAda" },
  },
  {
    user: "u_ben",
    clerk: { issuer: CLERK, subject: "user_2clerkBen" },
    workos: { issuer: WORKOS, subject: "user_01WorkosBen" },
  },
  {
    user: "u_sam",
    clerk: { issuer: CLERK, subject: "user_2clerkSam" },
    workos: { issuer: WORKOS, subject: "user_01WorkosSam" },
  },
];

const CHECKS = [
  "bots.read",
  "bots.write",
  "members.manage",
  "members.read",
  { atLeast: "viewer" },
  { atLeast: "quant" },
  { atLeast: "admin" },
] as const;

describe("provider swap", () => {
  test("the same memberships pass through the Clerk and WorkOS adapters when subjects match", async () => {
    const t = await seeded();
    const acme = viaClerk.scope("org", "acme");

    for (const s of SIGN_INS) {
      const asClerk = t.withIdentity(s.clerk);
      const asWorkos = t.withIdentity(s.workos);

      const clerkPermissions = await asClerk.run((ctx) =>
        viaClerk.permissions(ctx, acme),
      );
      const workosPermissions = await asWorkos.run((ctx) =>
        viaWorkos.permissions(ctx, acme),
      );
      expect(clerkPermissions).not.toBeNull();
      expect(workosPermissions).toEqual(clerkPermissions);

      for (const check of CHECKS) {
        const clerkCan = await asClerk.run((ctx) =>
          viaClerk.can(ctx, acme, check),
        );
        const workosCan = await asWorkos.run((ctx) =>
          viaWorkos.can(ctx, acme, check),
        );
        expect([s.user, check, workosCan]).toEqual([s.user, check, clerkCan]);
      }

      const clerkResult = await asClerk.run((ctx) =>
        viaClerk.require(ctx, acme, "bots.read"),
      );
      const workosResult = await asWorkos.run((ctx) =>
        viaWorkos.require(ctx, acme, "bots.read"),
      );
      expect(clerkResult.subject).toBe(s.user);
      expect(workosResult.subject).toBe(s.user);
      const { caller: _c, ...clerkRest } = clerkResult;
      const { caller: _w, ...workosRest } = workosResult;
      expect(workosRest).toEqual(clerkRest);
    }
  });

  test("a provider subject the app does not know holds nothing", async () => {
    const t = await seeded();
    const acme = viaWorkos.scope("org", "acme");
    const stranger = t.withIdentity({ issuer: WORKOS, subject: "user_01New" });
    expect(
      await stranger.run((ctx) => viaWorkos.permissions(ctx, acme)),
    ).toBeNull();
    // The Clerk subject of a known user, presented under the WorkOS issuer, is someone else.
    const crossed = t.withIdentity({
      issuer: WORKOS,
      subject: "user_2clerkAda",
    });
    expect(
      await crossed.run((ctx) => viaWorkos.permissions(ctx, acme)),
    ).toBeNull();
  });
});
