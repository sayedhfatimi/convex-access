import type { Auth, GenericDataModel, GenericQueryCtx } from "convex/server";
import type { Adapter } from "../adapters/types";
import { accessError } from "../shared/errors";
import { normalizeIssuer } from "../shared/issuer";
import type { Caller } from "../shared/types";

/** Any Convex context that can run a query: query, mutation or action. */
export type RunQueryCtx = Pick<GenericQueryCtx<GenericDataModel>, "runQuery">;

/**
 * A context the caller can be derived from: query, mutation, action or HTTP
 * action.
 */
export type CallerCtx = RunQueryCtx & { auth: Auth };

/**
 * The context `resolveSubject` receives: the one the check was called with.
 * `db` is there in queries and mutations (cast it to your own
 * `DatabaseReader`); actions have none, so use `runQuery` there.
 */
export type ResolveCtx = CallerCtx & { db?: unknown };

/**
 * Maps the provider's subject to the subject memberships are keyed by (the
 * app's own user id). Return `null` for "no such user": the request then has
 * no caller.
 */
export type ResolveSubject = (
  ctx: ResolveCtx,
  caller: Caller,
) => Promise<string | null>;

/**
 * A derived caller: `caller` as the adapter reported it (provider subject),
 * `subject` the one access is checked for (after `resolveSubject`).
 */
export type Resolved = { caller: Caller; subject: string };

const usable = (s: unknown): s is string =>
  typeof s === "string" && s.trim() !== "";

/**
 * Runs the adapter, then `resolveSubject` if configured. A missing or blank
 * subject or issuer, and a `null` from `resolveSubject`, all mean no caller.
 */
export async function resolveCaller(
  ctx: CallerCtx,
  adapter: Adapter,
  resolveSubject: ResolveSubject | undefined,
): Promise<Resolved | null> {
  const caller = await adapter({
    auth: ctx.auth,
    runQuery: ctx.runQuery.bind(ctx),
  });
  if (!caller || !usable(caller.subject) || !usable(caller.issuer)) {
    return null;
  }
  if (!resolveSubject) return { caller, subject: caller.subject };
  const subject = await resolveSubject(ctx, caller);
  return usable(subject) ? { caller, subject } : null;
}

/** A caller the app built itself; see `Access.verifiedCaller`. */
export function makeVerifiedCaller(c: {
  issuer: string;
  subject: string;
}): Caller {
  if (!usable(c?.subject) || !usable(c?.issuer)) {
    throw accessError(
      "INVALID",
      "A verified caller needs a subject and issuer",
    );
  }
  const issuer = normalizeIssuer(c.issuer);
  if (issuer === "") {
    throw accessError(
      "INVALID",
      "A verified caller needs a subject and issuer",
    );
  }
  return { subject: c.subject, issuer };
}

/** A caller passed to `withCaller`, as a `Resolved` with its own subject. */
export function asResolved(caller: Caller): Resolved {
  if (!usable(caller?.subject) || !usable(caller?.issuer)) {
    throw accessError(
      "INVALID",
      "withCaller needs a caller with a subject and issuer",
    );
  }
  return { caller, subject: caller.subject };
}
