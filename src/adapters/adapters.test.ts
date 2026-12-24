import type { Auth, UserIdentity } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clerk } from "./clerk.js";
import { combine } from "./combine.js";
import { convexAuth } from "./convexAuth.js";
import { oidc } from "./oidc.js";
import type { Adapter, AdapterCtx } from "./types.js";
import { workos } from "./workos.js";

const authWith = (identity: unknown): Auth =>
  ({ getUserIdentity: async () => identity }) as unknown as Auth;
const throwing: Auth = {
  getUserIdentity: async () => {
    throw new Error("no token");
  },
} as unknown as Auth;
const id = (extra: Record<string, unknown> = {}): UserIdentity =>
  ({
    subject: "user_1",
    issuer: "https://clerk.example.com/",
    tokenIdentifier: "x|user_1",
    ...extra,
  }) as unknown as UserIdentity;

afterEach(() => vi.useRealTimers());

describe("clerk", () => {
  it("derives verifiedAt from the most recent factor", async () => {
    const c = await clerk()({
      auth: authWith(id({ fva: [7, -1], iat: 1_000_000 })),
    });
    expect(c?.verifiedAt).toBe(1_000_000_000 - 420_000);
  });

  it("uses now minus the token lifetime without iat", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);
    const c = await clerk()({ auth: authWith(id({ fva: [7, -1] })) });
    expect(c?.verifiedAt).toBe(5_000_000 - 60_000 - 420_000);
    const d = await clerk({ tokenLifetimeMs: 600_000 })({
      auth: authWith(id({ fva: [7, -1] })),
    });
    expect(d?.verifiedAt).toBe(5_000_000 - 600_000 - 420_000);
  });

  it("refuses a token lifetime that is negative or not finite", () => {
    for (const tokenLifetimeMs of [
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(() => clerk({ tokenLifetimeMs })).toThrow(/tokenLifetimeMs/);
    }
    expect(() => clerk({ tokenLifetimeMs: 0 })).not.toThrow();
  });

  it("takes the smallest non-negative entry", async () => {
    const c = await clerk()({
      auth: authWith(id({ fva: [10, 2], iat: 1000 })),
    });
    expect(c?.verifiedAt).toBe(1_000_000 - 120_000);
  });

  it("reports no verifiedAt without fva, with both -1, or malformed", async () => {
    for (const extra of [
      {},
      { fva: [-1, -1] },
      { fva: "x" },
      { fva: [1] },
      { fva: [1, "a"] },
    ]) {
      const c = await clerk()({ auth: authWith(id(extra)) });
      expect(c).not.toBeNull();
      expect(c && "verifiedAt" in c).toBe(false);
    }
  });

  it("strips trailing slashes and maps optional fields", async () => {
    const c = await clerk()({
      auth: authWith(
        id({ sid: "sess_1", email: "a@b.c", emailVerified: true }),
      ),
    });
    expect(c).toEqual({
      subject: "user_1",
      issuer: "https://clerk.example.com",
      sessionId: "sess_1",
      email: "a@b.c",
      emailVerified: true,
    });
  });
});

describe("workos", () => {
  it("maps auth_time and sid", async () => {
    const c = await workos()({
      auth: authWith(
        id({ issuer: "https://api.workos.com/", auth_time: 1234, sid: "s" }),
      ),
    });
    expect(c).toEqual({
      subject: "user_1",
      issuer: "https://api.workos.com",
      verifiedAt: 1_234_000,
      sessionId: "s",
    });
  });

  it("omits verifiedAt when auth_time is not a number", async () => {
    const c = await workos()({ auth: authWith(id({ auth_time: "1" })) });
    expect(c && "verifiedAt" in c).toBe(false);
  });
});

describe("oidc", () => {
  // The claims as Convex's customJwt form passes them: raw keys, JSON types
  // kept. The extra claims stand for any provider-specific ones, which the
  // adapter leaves out of the caller.
  const token = (extra: Record<string, unknown> = {}) =>
    id({
      subject: "user_01",
      issuer: "https://auth.example.com",
      auth_time: 1234,
      email: "a@b.c",
      email_verified: true,
      acr: "0",
      amr: ["pwd"],
      staff: true,
      ...extra,
    });

  it("maps sub, iss, auth_time and the email claims, and nothing else", async () => {
    const c = await oidc()({ auth: authWith(token()) });
    expect(c).toEqual({
      subject: "user_01",
      issuer: "https://auth.example.com",
      verifiedAt: 1_234_000,
      email: "a@b.c",
      emailVerified: true,
    });
  });

  it("omits verifiedAt when auth_time is not a number", async () => {
    for (const auth_time of ["1234", undefined, null, Number.NaN]) {
      const c = await oidc()({ auth: authWith(token({ auth_time })) });
      expect(c).not.toBeNull();
      expect(c && "verifiedAt" in c).toBe(false);
    }
  });

  it("omits email and emailVerified when the token has neither", async () => {
    const c = await oidc()({
      auth: authWith(token({ email: undefined, email_verified: undefined })),
    });
    expect(c).toEqual({
      subject: "user_01",
      issuer: "https://auth.example.com",
      verifiedAt: 1_234_000,
    });
  });

  it("sets no sessionId, even from a sid claim", async () => {
    const c = await oidc()({ auth: authWith(token({ sid: "s" })) });
    expect(c && "sessionId" in c).toBe(false);
  });

  it("strips a trailing slash from the issuer", async () => {
    const c = await oidc()({
      auth: authWith(token({ issuer: "https://auth.example.com/" })),
    });
    expect(c?.issuer).toBe("https://auth.example.com");
  });
});

describe("emailVerified", () => {
  const cases: [string, Record<string, unknown>, boolean | undefined][] = [
    ["standard field", { emailVerified: true }, true],
    ["raw boolean claim", { email_verified: false }, false],
    ["raw string claim true", { email_verified: "true" }, true],
    ["raw string claim false", { email_verified: "false" }, false],
    ["absent", {}, undefined],
  ];
  for (const [name, extra, want] of cases) {
    for (const [pn, adapter] of [
      ["clerk", clerk()],
      ["workos", workos()],
      ["oidc", oidc()],
    ] as const) {
      it(`${pn}: ${name}`, async () => {
        const c = await adapter({ auth: authWith(id(extra)) });
        expect(c?.emailVerified).toBe(want);
        if (want === undefined) expect(c && "emailVerified" in c).toBe(false);
      });
    }
  }
});

describe("convexAuth", () => {
  const calls: { ref: unknown; args: unknown }[] = [];
  const mk = (result: { userId: string } | null) =>
    (async (ref: unknown, args: unknown) => {
      calls.push({ ref, args });
      return result;
    }) as unknown as NonNullable<AdapterCtx["runQuery"]>;
  const component = {
    public: { getSession: "REF" },
  } as unknown as Parameters<typeof convexAuth>[0] extends infer O
    ? NonNullable<O extends { component?: infer C } ? C : never>
    : never;

  it("resolves the user through getSession", async () => {
    calls.length = 0;
    const c = await convexAuth({ component })({
      auth: authWith(id({ subject: "sess|1" })),
      runQuery: mk({ userId: "u9" }),
    });
    expect(c).toEqual({
      subject: "u9",
      issuer: "https://clerk.example.com",
      sessionId: "sess|1",
    });
    expect(calls).toEqual([{ ref: "REF", args: { sessionId: "sess|1" } }]);
  });

  it("returns null for a gone session", async () => {
    const c = await convexAuth({ component })({
      auth: authWith(id()),
      runQuery: mk(null),
    });
    expect(c).toBeNull();
  });

  it("throws a configuration error without runQuery", async () => {
    await expect(
      convexAuth({ component })({ auth: authWith(id()) }),
    ).rejects.toThrow(/runQuery/);
  });

  it("defaults to the generic auth component", async () => {
    calls.length = 0;
    await convexAuth()({ auth: authWith(id()), runQuery: mk(null) });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toEqual({ sessionId: "user_1" });
  });

  it("lets runQuery errors propagate", async () => {
    const boom = (async () => {
      throw new Error("component down");
    }) as unknown as NonNullable<AdapterCtx["runQuery"]>;
    await expect(
      convexAuth({ component })({ auth: authWith(id()), runQuery: boom }),
    ).rejects.toThrow("component down");
  });
});

describe("every adapter", () => {
  const rq = (async () => ({ userId: "u" })) as unknown as NonNullable<
    AdapterCtx["runQuery"]
  >;
  const all: [string, Adapter][] = [
    ["clerk", clerk()],
    ["workos", workos()],
    ["oidc", oidc()],
    ["convexAuth", convexAuth()],
  ];
  for (const [name, adapter] of all) {
    it(`${name} returns null with no identity`, async () => {
      expect(await adapter({ auth: authWith(null), runQuery: rq })).toBeNull();
    });
    it(`${name} returns null when getUserIdentity throws`, async () => {
      expect(await adapter({ auth: throwing, runQuery: rq })).toBeNull();
    });
  }
});

describe("combine", () => {
  const caller = { subject: "a", issuer: "i" };
  const none: Adapter = async () => null;
  const some: Adapter = async () => caller;
  it("returns the first non-null", async () => {
    const other: Adapter = async () => ({ subject: "b", issuer: "i" });
    expect(await combine(none, some, other)({ auth: authWith(null) })).toBe(
      caller,
    );
  });
  it("returns null when all are null", async () => {
    expect(await combine(none, none)({ auth: authWith(null) })).toBeNull();
    expect(await combine()({ auth: authWith(null) })).toBeNull();
  });
});

describe("issuers option", () => {
  const CLERK = "https://clerk.example.com";
  const WORKOS = "https://api.workos.com/user_management/client_1";
  const rq = (async () => ({ userId: "u" })) as unknown as NonNullable<
    AdapterCtx["runQuery"]
  >;
  const listed: [string, Adapter][] = [
    ["clerk", clerk({ issuers: [`${CLERK}/`] })],
    ["workos", workos({ issuers: [CLERK] })],
    ["oidc", oidc({ issuers: [CLERK] })],
    ["convexAuth", convexAuth({ issuers: [CLERK] })],
  ];
  for (const [name, adapter] of listed) {
    it(`${name} answers for a listed issuer, slashes ignored`, async () => {
      for (const issuer of [CLERK, `${CLERK}/`]) {
        const c = await adapter({
          auth: authWith(id({ issuer })),
          runQuery: rq,
        });
        expect(c?.issuer).toBe(CLERK);
      }
    });
    it(`${name} returns null for an issuer it does not list`, async () => {
      const c = await adapter({
        auth: authWith(id({ issuer: WORKOS })),
        runQuery: rq,
      });
      expect(c).toBeNull();
    });
  }
  it("convexAuth filters before it calls the component", async () => {
    let calls = 0;
    const counting = (async () => {
      calls += 1;
      return { userId: "u" };
    }) as unknown as NonNullable<AdapterCtx["runQuery"]>;
    await convexAuth({ issuers: [CLERK] })({
      auth: authWith(id({ issuer: WORKOS })),
      runQuery: counting,
    });
    expect(calls).toBe(0);
  });
  it("combine picks the adapter whose issuer matches", async () => {
    const both = combine(
      clerk({ issuers: [CLERK] }),
      workos({ issuers: [WORKOS] }),
    );
    const fromWorkos = await both({
      auth: authWith(id({ issuer: WORKOS, auth_time: 1234, fva: [0, -1] })),
    });
    // WorkOS's reading: verifiedAt from auth_time, not from fva.
    expect(fromWorkos?.verifiedAt).toBe(1_234_000);
    expect(
      await both({ auth: authWith(id({ issuer: "https://other" })) }),
    ).toBeNull();
  });
  it("each adapter rejects an issuer built from an unset env var", () => {
    const make: [string, (issuers: string[]) => Adapter][] = [
      ["clerk", (issuers) => clerk({ issuers })],
      ["workos", (issuers) => workos({ issuers })],
      ["oidc", (issuers) => oidc({ issuers })],
      ["convexAuth", (issuers) => convexAuth({ issuers })],
    ];
    for (const [name, build] of make) {
      for (const bad of [
        "undefined/oauth",
        "https://x/null",
        "https://",
        "",
        " ",
      ]) {
        expect(() => build([CLERK, bad]), `${name} ${bad}`).toThrow(
          new RegExp(`${name}\\(\\).*environment variable.*unset`),
        );
      }
      expect(() => build([CLERK])).not.toThrow();
    }
  });
  it("an empty list accepts no issuer", async () => {
    expect(
      await clerk({ issuers: [] })({ auth: authWith(id({ issuer: CLERK })) }),
    ).toBeNull();
  });
});
