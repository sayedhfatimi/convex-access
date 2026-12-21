/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";

const raw = (glob: Record<string, unknown>) => glob as Record<string, string>;

const docs = raw(
  import.meta.glob(["../../README.md", "../../docs/**/*.md"], {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);
const readmeSource = Object.values(
  raw(
    import.meta.glob("./readmeExamples.ts", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ),
)[0] as string;
/** Every file a reference page's ts blocks may be copied from. */
const referenceSources = Object.values(
  raw(
    import.meta.glob(
      [
        "./referenceSignatures.ts",
        "./readmeExamples.ts",
        "./testing.test.ts",
        "../../src/client/index.ts",
        "../../src/client/admin.ts",
        "../../src/client/caller.ts",
        "../../src/client/checks.ts",
        "../../src/client/system.ts",
        "../../src/policy/types.ts",
        "../../src/shared/types.ts",
        "../../src/shared/errors.ts",
        "../../src/shared/match.ts",
        "../../src/adapters/clerk.ts",
        "../../src/adapters/workos.ts",
        "../../src/adapters/valeonIdentity.ts",
        "../../src/adapters/convexAuth.ts",
        "../../src/adapters/combine.ts",
        "../../src/adapters/types.ts",
        "../../src/rls/index.ts",
        "../../src/test.ts",
        "../../src/component/convex.config.ts",
      ],
      { query: "?raw", import: "default", eager: true },
    ),
  ),
);

const CONDENSED = "<!-- sample: condensed -->";
/** Condensed blocks across README.md and docs/**; update when one is added or removed. */
const CONDENSED_TOTAL = 3;

/** Repo-relative path of a glob key, e.g. docs/reference/checks.md. */
const repoPath = (path: string) => path.replace(/^(\.\.\/)+/, "");

/** The source text a docs page's ts blocks are copied from, if it has one. */
function sourceFor(path: string): string | string[] | undefined {
  const rel = repoPath(path);
  if (/^docs\/reference\/[^/]+\.md$/.test(rel)) return referenceSources;
  return readmeSource;
}

/** Every ```ts block: its body, its opening fence line (1-based), and the line above it. */
function tsBlocks(markdown: string) {
  const blocks: { body: string; line: number; prev: string }[] = [];
  for (const m of markdown.matchAll(/^```ts\n([\s\S]*?)^```$/gm)) {
    const before = markdown.slice(0, m.index);
    const lines = before.split("\n");
    blocks.push({
      body: m[1] as string,
      line: lines.length,
      prev: lines[lines.length - 2] ?? "",
    });
  }
  return blocks;
}

describe("documentation samples", () => {
  test("every docs ts block is copied verbatim from its source", () => {
    let checked = 0;
    const mismatched: string[] = [];
    for (const [path, text] of Object.entries(docs)) {
      const source = sourceFor(path);
      if (source === undefined) continue; // reported by the "has a source" test
      for (const block of tsBlocks(text)) {
        if (block.prev === CONDENSED) continue;
        checked++;
        const sources = Array.isArray(source) ? source : [source];
        if (!sources.some((s) => s.includes(block.body))) {
          mismatched.push(`${repoPath(path)}:${block.line}`);
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(163);
    expect(mismatched).toEqual([]);
  });

  test("every docs file with ts blocks has a source", () => {
    const unmapped = Object.entries(docs)
      .filter(
        ([path, text]) =>
          tsBlocks(text).length > 0 && sourceFor(path) === undefined,
      )
      .map(([path]) => repoPath(path));
    expect(unmapped).toEqual([]);
  });

  test("condensed markers", () => {
    let total = 0;
    const misplaced: string[] = [];
    for (const [path, text] of Object.entries(docs)) {
      const lines = text.split("\n");
      lines.forEach((l, i) => {
        if (l !== CONDENSED) return;
        total++;
        if (lines[i + 1] !== "```ts") {
          misplaced.push(`${repoPath(path)}:${i + 1}`);
        }
      });
    }
    expect(misplaced).toEqual([]);
    expect(total).toBe(CONDENSED_TOTAL);
  });

  test("every public sample checks its caller and takes no caller identity from args", () => {
    const { functions, noCheck, badArgs } = scanPublic(readmeSource);
    expect(functions).toBeGreaterThanOrEqual(30);
    expect(noCheck).toEqual([]);
    expect(badArgs).toEqual([]);
  });
});

/** Arg names that would identify the caller, their role or their tenant. */
const SENSITIVE = ["subject", "userId", "tenant", "orgId", "role", "issuer"];

/**
 * Intended target args: whom a change is about, or the role it gives,
 * never who the caller is. Each one is reviewed.
 */
const TARGET_ARGS = new Set([
  "setMemberRole.subject",
  "setMemberRole.role",
  "removeMember.subject",
  "inviteMember.role",
  "openGrant.subject",
]);

/** How a public sample may authorise: the client, or the documented helpers over it. */
const CHECKS =
  /await\s+(access\s*\.|requireStaff\(|withAccessRules\(ctx,\s*access\b)/;

/** The top-level keys of the `args: { ... }` object in a function's source. */
function argNames(chunk: string): string[] {
  const at = chunk.indexOf("args: {");
  if (at === -1) return [];
  const names: string[] = [];
  let depth = 0;
  let key = "";
  for (let i = at + "args: ".length; i < chunk.length; i++) {
    const c = chunk[i] as string;
    if ("({[".includes(c)) depth++;
    else if (")}]".includes(c)) {
      depth--;
      if (depth === 0) break;
    } else if (depth === 1 && /[\w$]/.test(c)) key += c;
    else if (depth === 1 && c === ":" && key !== "") {
      names.push(key);
      key = "";
    } else if (depth === 1 && !/\s/.test(c)) key = "";
  }
  return names;
}

/**
 * Every public function (`query`, `mutation`, `action`, `httpAction`) in a
 * samples file must authorise in its handler (`CHECKS`), and its args must
 * not carry the caller's identity. A tenant arg (`orgId`, `tenant`) is
 * allowed only as the id of the scope the handler checks
 * (`access.scope("<kind>", <arg>)`); any other sensitive arg must be in
 * `TARGET_ARGS`. A handler that calls `createScope` may not name a scope by
 * any arg: the server mints the id of a scope the caller will own.
 */
function scanPublic(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  const chunks = code.split(/^export const /m).slice(1);
  const noCheck: string[] = [];
  const badArgs: string[] = [];
  let functions = 0;
  for (const chunk of chunks) {
    const name = chunk.slice(0, chunk.indexOf(" "));
    if (!/^\w+ = (query|mutation|action|httpAction)\(/.test(chunk)) continue;
    functions++;
    const handlerAt = chunk.indexOf("handler:");
    const body = handlerAt === -1 ? chunk : chunk.slice(handlerAt);
    if (!CHECKS.test(body)) noCheck.push(name);
    const createsScope = /\.createScope\(/.test(body);
    for (const arg of argNames(chunk)) {
      const namesScope = new RegExp(
        `access\\.scope\\(\\s*"\\w+",\\s*${arg}\\s*\\)`,
      ).test(body);
      // A scope the caller creates gets a server-minted id, never one from args.
      if (createsScope && namesScope) {
        badArgs.push(`${name}.${arg}`);
        continue;
      }
      if (!SENSITIVE.includes(arg) || TARGET_ARGS.has(`${name}.${arg}`)) {
        continue;
      }
      const isScopeId = (arg === "orgId" || arg === "tenant") && namesScope;
      if (!isScopeId) badArgs.push(`${name}.${arg}`);
    }
  }
  return { functions, noCheck, badArgs };
}

describe("the public-sample scan itself", () => {
  test("it rejects a scope id from args for a scope the caller creates", () => {
    const createOrg = `
export const createOrg = mutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) =>
    await access.createScope(ctx, access.scope("org", orgId), {
      ownerRole: "admin",
    }),
});
export const createTeam = mutation({
  args: { teamId: v.string() },
  handler: async (ctx, { teamId }) => {
    const team = access.scope("team", teamId);
    await access.createScope(ctx, team, { ownerRole: "lead" });
    return null;
  },
});
`;
    expect(scanPublic(createOrg).badArgs).toEqual([
      "createOrg.orgId",
      "createTeam.teamId",
    ]);
  });

  test("it accepts a scope id the server minted", () => {
    const createOrg = `
export const createOrg = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const orgId = await ctx.db.insert("orgs", { name });
    await access.createScope(ctx, access.scope("org", orgId), {
      ownerRole: "admin",
    });
    return orgId;
  },
});
`;
    expect(scanPublic(createOrg)).toEqual({
      functions: 1,
      noCheck: [],
      badArgs: [],
    });
  });

  test("it rejects a tenant arg written to a row instead of checked", () => {
    const moveProject = `
export const moveProject = mutation({
  args: { projectId: v.id("projects"), orgId: v.string() },
  handler: async (ctx, { projectId, orgId }) => {
    const { db } = await withAccessRules(ctx, access, projectRules);
    await db.patch(projectId, { orgId });
    return null;
  },
});
`;
    expect(scanPublic(moveProject)).toEqual({
      functions: 1,
      noCheck: [],
      badArgs: ["moveProject.orgId"],
    });
  });

  test("it accepts a tenant arg that names the scope it checks", () => {
    const list = `
export const list = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    await access.require(ctx, access.scope("org", orgId), "projects.read");
    return null;
  },
});
`;
    expect(scanPublic(list).badArgs).toEqual([]);
  });

  test("it rejects a function that only mentions access, and caller args", () => {
    const sloppy = `
export const whoami = query({
  args: { userId: v.string(), role: v.string(), issuer: v.string() },
  // uses access somewhere, honest
  handler: async (ctx, { userId }) => ({ userId, access: true }),
});
export const helper = internalMutation({
  args: { subject: v.string() },
  handler: async () => null,
});
`;
    expect(scanPublic(sloppy)).toEqual({
      functions: 1,
      noCheck: ["whoami"],
      badArgs: ["whoami.userId", "whoami.role", "whoami.issuer"],
    });
  });
});
