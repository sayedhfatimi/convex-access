import { describe, expect, it } from "vitest";
import type { Caller, Lookup } from "../shared/types";
import {
  canAssign,
  type Decision,
  effectiveRank,
  evaluate,
  holdings,
} from "./evaluate";
import { definePolicy, type ScopeKindDef } from "./types";

const policy = definePolicy({
  scopes: {
    platform: {
      issuers: ["https://staff"],
      singleton: true,
      permissions: [
        "workers.manage",
        "members.invite",
        "tickets.read",
        "tickets.reply",
        "users.read",
      ],
      roles: {
        super_admin: { rank: 4, can: ["*"] },
        ops: {
          rank: 3,
          can: ["workers.manage", "members.invite", "tickets.*"],
          reach: { org: ["members.manage", "members.read"] },
        },
        support: { rank: 2, can: ["tickets.*", "users.read"] },
        readonly: { rank: 1, can: ["users.read"] },
      },
    },
    org: {
      issuers: ["https://customer"],
      permissions: [
        "members.manage",
        "members.read",
        "members.invite",
        "grants.open",
        "bots.read",
        "bots.write",
        "risk.read",
        "org.delete",
      ],
      owner: { ownerCan: ["org.delete"] },
      roles: {
        admin: {
          rank: 4,
          can: ["members.*", "grants.open", "bots.*", "risk.read"],
        },
        quant: { rank: 2, can: ["bots.*"] },
        risk_manager: { rank: 2, can: ["risk.read", "bots.read"] },
        viewer: { rank: 1, can: ["bots.read"] },
      },
    },
    app: {
      issuers: ["https://customer"],
      permissions: ["app.use", "app.browse", "app.admin"],
      signedIn: "user",
      anonymous: "guest",
      roles: {
        admin: { rank: 3, can: ["app.*"] },
        user: { rank: 2, can: ["app.use", "app.browse"] },
        guest: { rank: 1, can: ["app.browse"] },
      },
    },
  },
  grants: {
    support: {
      issuers: ["https://staff"],
      visibility: "visible",
      maxDurationMs: 86_400_000,
    },
    breakglass: { visibility: "afterClose", maxDurationMs: 3_600_000 },
  },
});

const { platform, org, app } = policy.scopes;
const NOW = 1_000_000;

const customer = (over: Partial<Caller> = {}): Caller => ({
  subject: "user_1",
  issuer: "https://customer",
  verifiedAt: NOW - 1_000,
  ...over,
});
const staff = (over: Partial<Caller> = {}): Caller => ({
  subject: "staff_1",
  issuer: "https://staff",
  verifiedAt: NOW - 1_000,
  ...over,
});

const member = (
  role: string,
  over: { isOwner?: boolean; suspended?: boolean } = {},
): Lookup => ({
  membership: { role, isOwner: false, suspended: false, ...over },
  grants: [],
});
const grant = (
  role: string,
  grantKind: string,
  expiresAt: number,
  grantId = "grant_1",
): Lookup => ({
  membership: null,
  grants: [{ grantId, role, grantKind, expiresAt }],
});

type Check = { permission: string } | { atLeast: string };
type Opts = Parameters<typeof evaluate>[2];

function inOrg(
  caller: Caller | null,
  lookup: Lookup | null,
  check: Check,
  opts?: Opts,
) {
  return evaluate({ kind: org, caller, lookup, now: NOW }, check, opts);
}

function viaReach(caller: Caller, platformRole: string, check: Check) {
  return evaluate(
    {
      kind: org,
      caller,
      lookup: null,
      now: NOW,
      platform: {
        kindDef: platform,
        lookup: member(platformRole),
        targetKind: "org",
      },
    },
    check,
  );
}

function allowed(result: Decision | "reverify"): boolean {
  if (result === "reverify") throw new Error("unexpected reverify");
  return result.allowed;
}

const DENIED: Decision = {
  allowed: false,
  role: null,
  isOwner: false,
  via: null,
  patterns: [],
};

describe("evaluate", () => {
  it("denies with no caller", () => {
    expect(inOrg(null, null, { permission: "bots.read" })).toEqual(DENIED);
    // A lookup row never counts without a caller.
    expect(inOrg(null, member("admin"), { permission: "bots.read" })).toEqual(
      DENIED,
    );
    expect(inOrg(null, member("admin"), { atLeast: "viewer" })).toEqual(DENIED);
  });

  it("denies an unknown permission", () => {
    expect(
      allowed(inOrg(customer(), member("admin"), { permission: "nope.nope" })),
    ).toBe(false);
    // Not even "*" grants a permission outside the kind's vocabulary.
    expect(
      allowed(
        evaluate(
          {
            kind: platform,
            caller: staff(),
            lookup: member("super_admin"),
            now: NOW,
          },
          { permission: "bots.read" },
        ),
      ),
    ).toBe(false);
    // An unknown role name in atLeast denies too, even for the owner.
    expect(
      allowed(
        inOrg(customer(), member("admin", { isOwner: true }), {
          atLeast: "nope",
        }),
      ),
    ).toBe(false);
    // Prototype keys are not roles.
    expect(
      allowed(
        inOrg(customer(), member("toString"), { permission: "bots.read" }),
      ),
    ).toBe(false);
    expect(
      allowed(inOrg(customer(), member("admin"), { atLeast: "constructor" })),
    ).toBe(false);
  });

  it("denies a caller from an issuer the kind does not accept", () => {
    expect(
      inOrg(staff(), member("admin"), { permission: "bots.read" }),
    ).toEqual(DENIED);
    expect(
      inOrg(customer({ issuer: "https://customer.evil" }), member("admin"), {
        permission: "bots.read",
      }),
    ).toEqual(DENIED);
    // An empty issuer matches nothing, even an unvalidated "/" entry.
    expect(
      evaluate(
        {
          kind: { ...org, issuers: ["/"] },
          caller: customer({ issuer: "" }),
          lookup: member("admin"),
          now: NOW,
        },
        { permission: "bots.read" },
      ),
    ).toEqual(DENIED);
    // Trailing slashes are normalised on both sides.
    expect(
      allowed(
        inOrg(customer({ issuer: "https://customer/" }), member("viewer"), {
          permission: "bots.read",
        }),
      ),
    ).toBe(true);
  });

  it("membership grants its role's permissions, exact and wildcard", () => {
    expect(
      inOrg(customer(), member("viewer"), { permission: "bots.read" }),
    ).toEqual({
      allowed: true,
      role: "viewer",
      isOwner: false,
      via: "membership",
      patterns: ["bots.read"],
    });
    expect(
      allowed(
        inOrg(customer(), member("viewer"), { permission: "bots.write" }),
      ),
    ).toBe(false);
    expect(
      allowed(inOrg(customer(), member("quant"), { permission: "bots.write" })),
    ).toBe(true);
    expect(
      allowed(inOrg(customer(), member("quant"), { permission: "risk.read" })),
    ).toBe(false);
    // admin holds members.* but not the owner-only org.delete.
    expect(
      allowed(
        inOrg(customer(), member("admin"), { permission: "members.manage" }),
      ),
    ).toBe(true);
    expect(
      allowed(inOrg(customer(), member("admin"), { permission: "org.delete" })),
    ).toBe(false);
  });

  it("owner flag adds ownerCan and passes atLeast for any role", () => {
    const owner = member("viewer", { isOwner: true });
    expect(inOrg(customer(), owner, { permission: "org.delete" })).toEqual({
      allowed: true,
      role: "viewer",
      isOwner: true,
      via: "membership",
      patterns: ["bots.read", "org.delete"],
    });
    expect(allowed(inOrg(customer(), owner, { atLeast: "admin" }))).toBe(true);
    expect(allowed(inOrg(customer(), owner, { atLeast: "viewer" }))).toBe(true);
    // The flag means nothing on a kind that isn't owned.
    expect(
      evaluate(
        {
          kind: app,
          caller: customer(),
          lookup: member("user", { isOwner: true }),
          now: NOW,
        },
        { atLeast: "admin" },
      ),
    ).toEqual(DENIED);
    // The flag does not add the higher role's permissions.
    expect(
      allowed(inOrg(customer(), owner, { permission: "members.manage" })),
    ).toBe(false);
  });

  it("suspended membership denies", () => {
    const suspended = member("admin", { isOwner: true, suspended: true });
    expect(inOrg(customer(), suspended, { permission: "bots.read" })).toEqual(
      DENIED,
    );
    expect(inOrg(customer(), suspended, { permission: "org.delete" })).toEqual(
      DENIED,
    );
    expect(inOrg(customer(), suspended, { atLeast: "viewer" })).toEqual(DENIED);
    // A suspended member fails every check in the scope, grants and baseline included.
    const withGrant: Lookup = {
      ...suspended,
      grants: [
        {
          grantId: "g",
          role: "admin",
          grantKind: "breakglass",
          expiresAt: NOW + 1,
        },
      ],
    };
    expect(inOrg(customer(), withGrant, { permission: "bots.read" })).toEqual(
      DENIED,
    );
    expect(
      evaluate(
        {
          kind: app,
          caller: customer(),
          lookup: member("admin", { suspended: true }),
          now: NOW,
        },
        { permission: "app.browse" },
      ),
    ).toEqual(DENIED);
  });

  it("grant allows until expiresAt and denies at expiresAt", () => {
    const lookup = grant("viewer", "breakglass", NOW + 1, "grant_9");
    expect(inOrg(customer(), lookup, { permission: "bots.read" })).toEqual({
      allowed: true,
      role: "viewer",
      isOwner: false,
      via: "grant",
      grantId: "grant_9",
      patterns: ["bots.read"],
    });
    expect(
      allowed(
        inOrg(customer(), grant("viewer", "breakglass", NOW), {
          permission: "bots.read",
        }),
      ),
    ).toBe(false);
    expect(
      allowed(
        inOrg(customer(), grant("viewer", "breakglass", NOW - 1), {
          permission: "bots.read",
        }),
      ),
    ).toBe(false);
    expect(
      allowed(
        inOrg(customer(), grant("admin", "breakglass", NOW), {
          atLeast: "viewer",
        }),
      ),
    ).toBe(false);
  });

  it("closed grant denies", () => {
    // lookup.get returns open grants only (closedAt unset), so a closed
    // grant reaches evaluate as an absent row.
    const open = grant("viewer", "breakglass", NOW + 60_000);
    expect(allowed(inOrg(customer(), open, { permission: "bots.read" }))).toBe(
      true,
    );
    const closed: Lookup = { membership: null, grants: [] };
    expect(inOrg(customer(), closed, { permission: "bots.read" })).toEqual(
      DENIED,
    );
  });

  it("grant kind issuers override the scope kind's", () => {
    const lookup = grant("admin", "support", NOW + 60_000);
    const grantIssuers = { support: ["https://staff"] };
    expect(
      allowed(
        inOrg(
          staff(),
          lookup,
          { permission: "members.read" },
          { grantIssuers },
        ),
      ),
    ).toBe(true);
    // Without the override the grant kind falls back to org's issuers.
    expect(inOrg(staff(), lookup, { permission: "members.read" })).toEqual(
      DENIED,
    );
    // The override replaces, not extends, the scope kind's issuers.
    expect(
      inOrg(
        customer(),
        lookup,
        { permission: "members.read" },
        { grantIssuers },
      ),
    ).toEqual(DENIED);
    // A staff caller gains nothing from a membership row in org.
    expect(
      inOrg(
        staff(),
        member("admin"),
        { permission: "members.read" },
        {
          grantIssuers,
        },
      ),
    ).toEqual(DENIED);
  });

  it("signedIn baseline applies only to accepted issuers", () => {
    const inApp = (caller: Caller | null, permission: string) =>
      evaluate({ kind: app, caller, lookup: null, now: NOW }, { permission });
    expect(inApp(customer(), "app.use")).toEqual({
      allowed: true,
      role: "user",
      isOwner: false,
      via: "baseline",
      patterns: ["app.use", "app.browse"],
    });
    expect(allowed(inApp(customer(), "app.admin"))).toBe(false);
    expect(inApp(staff(), "app.use")).toEqual(DENIED);
    // A signed-in caller from an issuer the kind refuses gets no anonymous role either.
    expect(inApp(staff(), "app.browse")).toEqual(DENIED);
    // No baseline is declared on org.
    expect(inOrg(customer(), null, { permission: "bots.read" })).toEqual(
      DENIED,
    );
  });

  it("anonymous applies only with no caller and only when declared", () => {
    expect(
      evaluate(
        { kind: app, caller: null, lookup: null, now: NOW },
        { permission: "app.browse" },
      ),
    ).toEqual({
      allowed: true,
      role: "guest",
      isOwner: false,
      via: "baseline",
      patterns: ["app.browse"],
    });
    expect(
      allowed(
        evaluate(
          { kind: app, caller: null, lookup: null, now: NOW },
          { permission: "app.use" },
        ),
      ),
    ).toBe(false);
    expect(inOrg(null, null, { permission: "bots.read" })).toEqual(DENIED);
    // signedIn alone gives nothing to a request with no caller.
    const { anonymous: _, ...signedInOnly } = app;
    expect(
      evaluate(
        { kind: signedInOnly, caller: null, lookup: null, now: NOW },
        { permission: "app.browse" },
      ),
    ).toEqual(DENIED);
  });

  it('reach allows only listed permissions and reports via "reach"', () => {
    expect(viaReach(staff(), "ops", { permission: "members.manage" })).toEqual({
      allowed: true,
      role: "ops",
      isOwner: false,
      via: "reach",
      patterns: ["members.manage", "members.read"],
    });
    expect(
      allowed(viaReach(staff(), "ops", { permission: "members.read" })),
    ).toBe(true);
    expect(
      allowed(viaReach(staff(), "ops", { permission: "members.invite" })),
    ).toBe(false);
    expect(allowed(viaReach(staff(), "ops", { permission: "bots.read" }))).toBe(
      false,
    );
    // Roles without a reach list reach nothing, super_admin's "*" included.
    expect(
      allowed(viaReach(staff(), "super_admin", { permission: "members.read" })),
    ).toBe(false);
    // Reach is locked to the platform kind's issuers.
    expect(
      allowed(viaReach(customer(), "ops", { permission: "members.read" })),
    ).toBe(false);
    // Reach applies only to the kind it names.
    expect(
      evaluate(
        {
          kind: app,
          caller: staff(),
          lookup: null,
          now: NOW,
          platform: {
            kindDef: platform,
            lookup: member("ops"),
            targetKind: "app",
          },
        },
        { permission: "app.use" },
      ),
    ).toEqual(DENIED);
    // Reach lists are exact even if an unvalidated policy slips in a pattern.
    const loose: ScopeKindDef = {
      ...platform,
      roles: {
        ...platform.roles,
        ops: { rank: 3, can: [], reach: { org: ["members.*", "*"] } },
      },
    };
    expect(
      evaluate(
        {
          kind: org,
          caller: staff(),
          lookup: null,
          now: NOW,
          platform: {
            kindDef: loose,
            lookup: member("ops"),
            targetKind: "org",
          },
        },
        { permission: "members.invite" },
      ),
    ).toEqual(DENIED);
    // A suspended platform membership reaches nothing.
    expect(
      evaluate(
        {
          kind: org,
          caller: staff(),
          lookup: null,
          now: NOW,
          platform: {
            kindDef: platform,
            lookup: member("ops", { suspended: true }),
            targetKind: "org",
          },
        },
        { permission: "members.read" },
      ),
    ).toEqual(DENIED);
  });

  it("reach can't satisfy org.delete", () => {
    expect(
      allowed(viaReach(staff(), "ops", { permission: "org.delete" })),
    ).toBe(false);
  });

  it("reach never passes atLeast", () => {
    for (const role of ["admin", "quant", "risk_manager", "viewer"]) {
      expect(viaReach(staff(), "ops", { atLeast: role })).toEqual(DENIED);
    }
  });

  it("atLeast compares ranks; ties pass", () => {
    const risk = member("risk_manager");
    expect(inOrg(customer(), risk, { atLeast: "quant" })).toEqual({
      allowed: true,
      role: "risk_manager",
      isOwner: false,
      via: "membership",
      patterns: ["risk.read", "bots.read"],
    });
    expect(allowed(inOrg(customer(), risk, { atLeast: "viewer" }))).toBe(true);
    expect(allowed(inOrg(customer(), risk, { atLeast: "admin" }))).toBe(false);
    // A higher grant passes where the membership falls short.
    const both: Lookup = {
      membership: { role: "viewer", isOwner: false, suspended: false },
      grants: [
        {
          grantId: "g2",
          role: "admin",
          grantKind: "breakglass",
          expiresAt: NOW + 1,
        },
      ],
    };
    expect(inOrg(customer(), both, { atLeast: "admin" })).toEqual({
      allowed: true,
      role: "admin",
      isOwner: false,
      via: "grant",
      grantId: "g2",
      patterns: [
        "bots.read",
        "members.*",
        "grants.open",
        "bots.*",
        "risk.read",
      ],
    });
    // When both allow, membership wins the report.
    expect(inOrg(customer(), both, { atLeast: "viewer" })).toMatchObject({
      allowed: true,
      role: "viewer",
      via: "membership",
    });
  });

  it('freshWithin: fresh passes, stale and missing verifiedAt return "reverify"', () => {
    const lookup = member("admin");
    const check = { permission: "members.manage" };
    expect(
      allowed(inOrg(customer(), lookup, check, { freshWithin: 5_000 })),
    ).toBe(true);
    expect(
      allowed(inOrg(customer(), lookup, check, { freshWithin: 1_000 })),
    ).toBe(true);
    expect(inOrg(customer(), lookup, check, { freshWithin: 999 })).toBe(
      "reverify",
    );
    expect(
      inOrg(customer({ verifiedAt: undefined }), lookup, check, {
        freshWithin: 5_000,
      }),
    ).toBe("reverify");
    // A check that would be denied stays a plain deny.
    expect(
      inOrg(customer(), member("viewer"), check, { freshWithin: 1 }),
    ).toEqual(DENIED);
    expect(
      inOrg(customer({ verifiedAt: undefined }), null, check, {
        freshWithin: 5_000,
      }),
    ).toEqual(DENIED);
  });
});

describe("holdings", () => {
  it("reports every pattern held, with the first source's role", () => {
    const lookup: Lookup = {
      membership: { role: "viewer", isOwner: true, suspended: false },
      grants: [
        {
          grantId: "g",
          role: "quant",
          grantKind: "breakglass",
          expiresAt: NOW + 1,
        },
        {
          grantId: "old",
          role: "admin",
          grantKind: "breakglass",
          expiresAt: NOW,
        },
      ],
    };
    expect(
      holdings({ kind: org, caller: customer(), lookup, now: NOW }),
    ).toEqual({
      allowed: true,
      role: "viewer",
      isOwner: true,
      via: "membership",
      patterns: ["bots.read", "org.delete", "bots.*"],
    });
    expect(holdings({ kind: org, caller: staff(), lookup, now: NOW })).toEqual(
      DENIED,
    );
    expect(
      holdings({ kind: org, caller: null, lookup: null, now: NOW }),
    ).toEqual(DENIED);
  });
});

describe("canAssign", () => {
  const strict: ScopeKindDef = { ...org, ceiling: "strict" };
  const decide = (lookup: Lookup) => {
    const d = inOrg(customer(), lookup, { atLeast: "viewer" });
    if (d === "reverify") throw new Error("unexpected reverify");
    return d;
  };

  it("inclusive lets rank 4 assign rank 4", () => {
    expect(canAssign(org, 4, "admin")).toBe(true);
    expect(canAssign(org, 4, "admin", "admin")).toBe(true);
    expect(canAssign(org, 4, "viewer", "quant")).toBe(true);
  });

  it("strict refuses", () => {
    expect(canAssign(strict, 4, "admin")).toBe(false);
    expect(canAssign(strict, 4, "quant", "admin")).toBe(false);
    expect(canAssign(strict, 4, "quant")).toBe(true);
    expect(canAssign(strict, 2, "quant")).toBe(false);
    expect(canAssign(strict, 2, "viewer", "viewer")).toBe(true);
  });

  it("nobody but the owner path assigns above own rank", () => {
    expect(canAssign(org, 2, "admin")).toBe(false);
    expect(canAssign(org, 2, "viewer", "admin")).toBe(false);
    expect(canAssign(org, 1, "quant")).toBe(false);
    expect(canAssign(org, Number.NEGATIVE_INFINITY, "viewer")).toBe(false);
    expect(canAssign(org, Number.POSITIVE_INFINITY, "admin", "admin")).toBe(
      true,
    );
    expect(canAssign(strict, Number.POSITIVE_INFINITY, "admin", "admin")).toBe(
      true,
    );
    // Unknown roles are never assignable; an unknown current role only by the owner.
    expect(canAssign(org, Number.POSITIVE_INFINITY, "nope")).toBe(false);
    expect(canAssign(org, 4, "viewer", "gone")).toBe(false);
    expect(canAssign(org, Number.POSITIVE_INFINITY, "viewer", "gone")).toBe(
      true,
    );
    expect(canAssign(org, 4, "constructor")).toBe(false);

    const owner = decide(member("viewer", { isOwner: true }));
    expect(effectiveRank(org, owner)).toBe(Number.POSITIVE_INFINITY);
    expect(effectiveRank(org, decide(member("admin")))).toBe(4);
    expect(effectiveRank(org, DENIED)).toBe(Number.NEGATIVE_INFINITY);
  });

  it("reach rank can assign admin but effectiveRank stays below Infinity", () => {
    const reach = viaReach(staff(), "ops", { permission: "members.manage" });
    if (reach === "reverify") throw new Error("unexpected reverify");
    const rank = effectiveRank(org, reach);
    expect(rank).toBe(4.5);
    expect(rank).toBeLessThan(Number.POSITIVE_INFINITY);
    const strict: ScopeKindDef = { ...org, ceiling: "strict" };
    for (const kind of [org, strict]) {
      expect(canAssign(kind, rank, "admin")).toBe(true);
      expect(canAssign(kind, rank, "viewer", "admin")).toBe(true);
      expect(canAssign(kind, rank, "quant", "risk_manager")).toBe(true);
    }
  });
});
