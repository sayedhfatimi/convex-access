/**
 * Functions the client tests call. Every public function derives its caller
 * from `ctx.auth` through `access`; the generic probes are internal.
 */
import { v } from "convex/values";
import type { Access } from "../../src/client/index.js";
import type { Policy } from "../../src/policy/types.js";
import { internalQuery, query } from "./_generated/server.js";
import { access, accessByUser } from "./access.js";

/** The bots an org member may see. */
export const orgBots = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    const { role, via } = await access.require(
      ctx,
      access.scope("org", orgId),
      "bots.read",
    );
    return { role, via };
  },
});

/** Staff tickets, in the singleton platform scope. */
export const tickets = query({
  args: {},
  handler: async (ctx) => {
    await access.require(ctx, access.scope("platform"), "tickets.read");
    return [];
  },
});

const vCheck = v.union(
  v.object({ permission: v.string() }),
  v.object({ atLeast: v.string() }),
);
const checkArgs = {
  kind: v.string(),
  scopeId: v.string(),
  check: vCheck,
  freshWithin: v.optional(v.number()),
};

type Loose = Access<Policy>;
const loose = (a: unknown) => a as Loose;
const toCheck = (c: { permission: string } | { atLeast: string }) =>
  "permission" in c ? c.permission : c;
const opts = (freshWithin?: number) =>
  freshWithin === undefined ? undefined : { freshWithin };

/** `require` with any kind and check; returns the CheckResult or throws. */
export const requireAny = internalQuery({
  args: { ...checkArgs, byUser: v.optional(v.boolean()) },
  handler: async (ctx, { kind, scopeId, check, freshWithin, byUser }) => {
    const a = loose(byUser ? accessByUser : access);
    return await a.require(
      ctx,
      a.scope(kind, scopeId),
      toCheck(check),
      opts(freshWithin),
    );
  },
});

/** `can` with any kind and check. */
export const canAny = internalQuery({
  args: checkArgs,
  handler: async (ctx, { kind, scopeId, check, freshWithin }) => {
    const a = loose(access);
    return await a.can(
      ctx,
      a.scope(kind, scopeId),
      toCheck(check),
      opts(freshWithin),
    );
  },
});

/** `permissions` for any scope. */
export const permissionsAny = internalQuery({
  args: { kind: v.string(), scopeId: v.string() },
  handler: async (ctx, { kind, scopeId }) => {
    const a = loose(access);
    return await a.permissions(ctx, a.scope(kind, scopeId));
  },
});

/** `myGrants` with any kind, or none. */
export const myGrantsAny = internalQuery({
  args: { kind: v.optional(v.string()) },
  handler: async (ctx, { kind }) => await loose(access).myGrants(ctx, kind),
});

/** `caller(ctx)` from either instance. */
export const callerOf = internalQuery({
  args: { byUser: v.optional(v.boolean()) },
  handler: async (ctx, { byUser }) =>
    await (byUser ? accessByUser : access).caller(ctx),
});

/**
 * A machine caller. Stands in for an app function that has already verified
 * an API key (a hash lookup) and so knows the key's subject.
 */
export const machineCan = internalQuery({
  args: { subject: v.string(), ...checkArgs },
  handler: async (ctx, { subject, kind, scopeId, check }) => {
    const caller = access.verifiedCaller({ issuer: "app:apikey", subject });
    const a = loose(access);
    return await a
      .withCaller(caller)
      .can(ctx, a.scope(kind, scopeId), toCheck(check));
  },
});
