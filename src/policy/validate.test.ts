import { describe, expect, it } from "vitest";
import type { Policy } from "./types.js";
import { validatePolicy } from "./validate.js";

/** A fresh, valid policy each call, so a test can break one thing. */
function base(): Policy {
  return {
    scopes: {
      platform: {
        issuers: ["https://staff/"],
        singleton: true,
        permissions: ["tickets.read", "tickets.reply", "users.read"],
        roles: {
          super_admin: { rank: 2, can: ["*"] },
          ops: {
            rank: 1,
            can: ["tickets.*"],
            reach: { org: ["members.read"] },
          },
        },
      },
      org: {
        issuers: ["https://customer", "https://other//"],
        permissions: [
          "members.read",
          "members.manage",
          "bots.read",
          "org.delete",
        ],
        owner: { ownerCan: ["org.delete"] },
        signedIn: "viewer",
        roles: {
          admin: { rank: 2, can: ["members.*", "bots.read"] },
          viewer: { rank: 1, can: ["bots.read"] },
        },
      },
    },
    grants: {
      support: { issuers: ["https://staff/"], maxDurationMs: 60_000 },
      breakglass: { maxDurationMs: 60_000 },
    },
  };
}

/** Narrow access for the mutations below. */
const kind = (p: Policy, k: string) => {
  const def = p.scopes[k];
  if (!def) throw new Error(`no kind ${k}`);
  return def;
};
const role = (p: Policy, k: string, r: string) => {
  const def = kind(p, k).roles[r];
  if (!def) throw new Error(`no role ${r}`);
  return def;
};

describe("validatePolicy", () => {
  it("accepts a valid policy and normalises every issuer", () => {
    const input = base();
    const out = validatePolicy(input);
    expect(kind(out, "platform").issuers).toEqual(["https://staff"]);
    expect(kind(out, "org").issuers).toEqual([
      "https://customer",
      "https://other",
    ]);
    expect(out.grants?.support?.issuers).toEqual(["https://staff"]);
    expect(out.grants?.breakglass?.issuers).toBeUndefined();
    // The input is left untouched.
    expect(kind(input, "platform").issuers).toEqual(["https://staff/"]);
  });

  it("rejects a kind with no issuers", () => {
    const p = base();
    kind(p, "org").issuers = [];
    expect(() => validatePolicy(p)).toThrow(/org.*issuer/);
  });

  it("rejects an empty issuer", () => {
    const p = base();
    kind(p, "org").issuers = ["/"];
    expect(() => validatePolicy(p)).toThrow(/org.*issuer/);
  });

  describe("an issuer built from an unset env var", () => {
    // `${process.env.X}/oauth` with X unset; `String(null)`; a blank var.
    const unset = [
      "undefined/oauth",
      "undefined/components/auth",
      "undefined",
      "null",
      "null/",
      "https://undefined/oauth",
      "https://undefined.clerk.accounts.dev",
      "https://api.workos.com/user_management/undefined",
      "https://api.workos.com/user_management/null/",
      "https://auth.undefined.example.com",
      "https://auth.example.com:undefined",
      // A blank variable inside the issuer.
      "/oauth",
      "https://",
      "https://.example.com",
      "https://auth..example.com/oauth",
      "",
      "   ",
    ];

    it("is rejected on a scope kind, naming the kind and the env var", () => {
      for (const issuer of unset) {
        const p = base();
        kind(p, "org").issuers = ["https://customer", issuer];
        expect(() => validatePolicy(p), issuer).toThrow(
          /scope kind "org".*environment variable.*unset/,
        );
      }
    });

    it("is rejected on a grant kind, naming the grant kind", () => {
      for (const issuer of unset) {
        const p = base();
        (p.grants as NonNullable<Policy["grants"]>).support = {
          issuers: [issuer],
          maxDurationMs: 60_000,
        };
        expect(() => validatePolicy(p), issuer).toThrow(
          /grant kind "support".*environment variable.*unset/,
        );
      }
    });

    it("quotes the issuer it rejected", () => {
      const p = base();
      kind(p, "org").issuers = ["undefined/oauth"];
      expect(() => validatePolicy(p)).toThrow(/"undefined\/oauth"/);
    });

    it("leaves real issuers that merely contain the words alone", () => {
      const p = base();
      kind(p, "org").issuers = [
        "https://undefined-labs.example.com",
        "https://auth.example.com/nullable",
        "app:apikey",
        "nullsoft:apikey",
        "https://auth.example.com:8443/undefinedness",
      ];
      expect(() => validatePolicy(p)).not.toThrow();
    });

    it("names the kind when the entry itself is undefined", () => {
      // `issuers: [process.env.X!]` with X unset.
      const p = base();
      kind(p, "org").issuers = [undefined as unknown as string];
      expect(() => validatePolicy(p)).toThrow(
        /scope kind "org".*environment variable.*unset/,
      );
    });
  });

  it("rejects a rank that isn't a positive integer", () => {
    for (const rank of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const p = base();
      role(p, "org", "viewer").rank = rank;
      expect(() => validatePolicy(p)).toThrow(/org.*viewer.*rank/);
    }
  });

  it("rejects a permission name containing a wildcard", () => {
    const p = base();
    kind(p, "org").permissions = [...kind(p, "org").permissions, "bots.*"];
    expect(() => validatePolicy(p)).toThrow(/org.*bots\.\*/);
  });

  it("rejects a can entry missing from the kind's permissions", () => {
    const p = base();
    role(p, "org", "viewer").can = ["bots.raed"];
    expect(() => validatePolicy(p)).toThrow(/org.*viewer.*bots\.raed/);
  });

  it("rejects a can pattern that matches no permission", () => {
    const p = base();
    role(p, "org", "viewer").can = ["robots.*"];
    expect(() => validatePolicy(p)).toThrow(/org.*viewer.*robots\.\*/);
    const q = base();
    role(q, "org", "viewer").can = [".*"];
    expect(() => validatePolicy(q)).toThrow(/org.*viewer/);
  });

  it("rejects an ownerCan entry missing from the kind's permissions", () => {
    const p = base();
    kind(p, "org").owner = { ownerCan: ["org.destroy"] };
    expect(() => validatePolicy(p)).toThrow(/org.*ownerCan.*org\.destroy/);
  });

  it("rejects a reach entry missing from the target kind's permissions", () => {
    const p = base();
    role(p, "platform", "ops").reach = { org: ["members.raed"] };
    expect(() => validatePolicy(p)).toThrow(/ops.*reach.*members\.raed/);
  });

  it("rejects owner-only permissions in reach or an explicit can", () => {
    const p = base();
    role(p, "platform", "ops").reach = { org: ["org.delete"] };
    expect(() => validatePolicy(p)).toThrow(
      /ops.*reach.*org\.delete.*owner-only/,
    );
    const q = base();
    role(q, "org", "admin").can = ["members.*", "org.delete"];
    expect(() => validatePolicy(q)).toThrow(
      /org.*admin.*org\.delete.*owner-only/,
    );
    // Wildcards stay allowed; evaluate withholds ownerCan from them.
    const r = base();
    role(r, "org", "admin").can = ["*"];
    expect(() => validatePolicy(r)).not.toThrow();
  });

  it("rejects * or a pattern in a reach list", () => {
    const p = base();
    role(p, "platform", "ops").reach = { org: ["*"] };
    expect(() => validatePolicy(p)).toThrow(/ops.*reach.*\*/);
    const q = base();
    role(q, "platform", "ops").reach = { org: ["members.*"] };
    expect(() => validatePolicy(q)).toThrow(/ops.*reach.*members\.\*/);
  });

  it("rejects reach naming an unknown kind", () => {
    const p = base();
    role(p, "platform", "ops").reach = { orgz: ["members.read"] };
    expect(() => validatePolicy(p)).toThrow(/ops.*reach.*orgz/);
  });

  it("rejects reach declared outside the reachFrom kind or into it", () => {
    const p = base();
    role(p, "org", "admin").reach = { platform: ["users.read"] };
    expect(() => validatePolicy(p)).toThrow(/org.*admin.*reach/);
    const q = base();
    role(q, "platform", "ops").reach = { platform: ["users.read"] };
    expect(() => validatePolicy(q)).toThrow(/ops.*reach.*platform/);
  });

  it("rejects signedIn or anonymous naming an unknown role", () => {
    const p = base();
    kind(p, "org").signedIn = "member";
    expect(() => validatePolicy(p)).toThrow(/org.*signedIn.*member/);
    const q = base();
    kind(q, "org").anonymous = "constructor";
    expect(() => validatePolicy(q)).toThrow(/org.*anonymous.*constructor/);
  });

  it("rejects a grant kind whose maxDurationMs is not positive", () => {
    for (const maxDurationMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const p = base();
      p.grants = { support: { maxDurationMs } };
      expect(() => validatePolicy(p)).toThrow(/support.*maxDurationMs/);
    }
  });

  it("rejects a grant kind with an empty issuers list", () => {
    const p = base();
    p.grants = { support: { issuers: [], maxDurationMs: 60_000 } };
    expect(() => validatePolicy(p)).toThrow(/support.*issuers/);
  });

  it("accepts a boolean delegate and rejects anything else", () => {
    for (const delegate of [true, false]) {
      const p = base();
      p.grants = { temp: { maxDurationMs: 60_000, delegate } };
      expect(validatePolicy(p).grants?.temp?.delegate).toBe(delegate);
    }
    for (const delegate of ["false", 0, null]) {
      const p = base();
      p.grants = {
        temp: { maxDurationMs: 60_000, delegate: delegate as never },
      };
      expect(() => validatePolicy(p)).toThrow(/temp.*delegate/);
    }
  });

  it("rejects reach when the reachFrom kind is missing", () => {
    const p = base();
    p.reachFrom = "staff";
    expect(() => validatePolicy(p)).toThrow(/reachFrom.*staff/);
  });

  it("rejects reach when the reachFrom kind is not singleton", () => {
    const p = base();
    kind(p, "platform").singleton = false;
    expect(() => validatePolicy(p)).toThrow(/reachFrom.*platform.*singleton/);
  });

  it("honours a custom reachFrom", () => {
    const p = base();
    const staffKind = kind(p, "platform");
    delete p.scopes.platform;
    p.scopes.staff = staffKind;
    p.reachFrom = "staff";
    expect(() => validatePolicy(p)).not.toThrow();
  });

  it("allows a policy without reach to omit the reachFrom kind", () => {
    const p = base();
    delete p.scopes.platform;
    expect(() => validatePolicy(p)).not.toThrow();
  });
});
