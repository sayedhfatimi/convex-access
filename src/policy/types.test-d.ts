import { expectTypeOf, it } from "vitest";
import {
  definePolicy,
  type GrantKindOf,
  type KindOf,
  type PermissionOf,
  type Policy,
  type RoleOf,
} from "./types.js";

const policy = definePolicy({
  scopes: {
    platform: {
      issuers: ["https://staff"],
      singleton: true,
      permissions: ["tickets.read", "users.read"],
      roles: {
        ops: {
          rank: 1,
          can: ["tickets.*"],
          reach: { org: ["members.read"] },
        },
      },
    },
    org: {
      issuers: ["https://customer"],
      permissions: ["members.read", "bots.read", "bots.write", "org.delete"],
      owner: { ownerCan: ["org.delete"] },
      signedIn: "viewer",
      adminPermissions: { read: "members.read" },
      roles: {
        admin: { rank: 2, can: ["*"] },
        viewer: { rank: 1, can: ["bots.read"] },
      },
    },
  },
  grants: { support: { maxDurationMs: 60_000 } },
});

it("helpers infer the declared literal unions", () => {
  expectTypeOf<PermissionOf<typeof policy, "org">>().toEqualTypeOf<
    "members.read" | "bots.read" | "bots.write" | "org.delete"
  >();
  expectTypeOf<RoleOf<typeof policy, "org">>().toEqualTypeOf<
    "admin" | "viewer"
  >();
  expectTypeOf<KindOf<typeof policy>>().toEqualTypeOf<"platform" | "org">();
  expectTypeOf<GrantKindOf<typeof policy>>().toEqualTypeOf<"support">();
  expectTypeOf(policy).toExtend<Policy>();
});

it("a policy without grants has no grant kinds", () => {
  const p = definePolicy({
    scopes: {
      app: {
        issuers: ["https://x"],
        permissions: ["a.b"],
        roles: { user: { rank: 1, can: ["a.b"] } },
      },
    },
  });
  expectTypeOf<GrantKindOf<typeof p>>().toEqualTypeOf<never>();
});

it("names outside the kind's vocabulary are type errors", () => {
  definePolicy({
    scopes: {
      org: {
        issuers: ["https://customer"],
        permissions: ["bots.read"],
        roles: {
          viewer: {
            rank: 1,
            // @ts-expect-error "bots.raed" is not one of org's permissions
            can: ["bots.raed"],
          },
        },
      },
    },
  });

  definePolicy({
    scopes: {
      org: {
        issuers: ["https://customer"],
        permissions: ["bots.read", "org.delete"],
        // @ts-expect-error ownerCan must name org's permissions
        owner: { ownerCan: ["org.destroy"] },
        roles: { viewer: { rank: 1, can: ["bots.read"] } },
      },
    },
  });

  definePolicy({
    scopes: {
      org: {
        issuers: ["https://customer"],
        permissions: ["bots.read"],
        // @ts-expect-error signedIn must name one of org's roles
        signedIn: "member",
        roles: { viewer: { rank: 1, can: ["bots.read"] } },
      },
    },
  });

  definePolicy({
    scopes: {
      platform: {
        issuers: ["https://staff"],
        singleton: true,
        permissions: ["users.read"],
        roles: {
          ops: {
            rank: 1,
            can: ["users.read"],
            // @ts-expect-error reach lists the target kind's permissions
            reach: { org: ["users.read"] },
          },
        },
      },
      org: {
        issuers: ["https://customer"],
        permissions: ["members.read"],
        roles: { viewer: { rank: 1, can: ["members.read"] } },
      },
    },
  });

  definePolicy({
    scopes: {
      org: {
        issuers: ["https://customer"],
        permissions: ["members.read"],
        // @ts-expect-error adminPermissions must name org's permissions
        adminPermissions: { read: "members.raed" },
        roles: { viewer: { rank: 1, can: ["members.read"] } },
      },
    },
  });

  definePolicy({
    // @ts-expect-error reachFrom must name a declared kind
    reachFrom: "staf",
    scopes: {
      staff: {
        issuers: ["https://staff"],
        permissions: ["users.read"],
        roles: { ops: { rank: 1, can: ["users.read"] } },
      },
    },
  });

  // Wildcards and "*" stay allowed in can.
  definePolicy({
    scopes: {
      org: {
        issuers: ["https://customer"],
        permissions: ["bots.read"],
        roles: { admin: { rank: 1, can: ["*", "bots.*"] } },
      },
    },
  });
});
