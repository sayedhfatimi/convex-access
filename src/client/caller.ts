import type { Auth, GenericActionCtx, GenericDataModel } from "convex/server";
import type { Adapter } from "../adapters/types.js";
import { accessError } from "../shared/errors.js";
import { normalizeIssuer } from "../shared/issuer.js";
import type { Caller } from "../shared/types.js";

/**
 * Any Convex context that can run a query: query, mutation, action or HTTP
 * action. (The action's `runQuery` is the narrowest of the four.)
 */
export type RunQueryCtx = Pick<GenericActionCtx<GenericDataModel>, "runQuery">;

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
 *
 * **A trust boundary.** The caller acts as whatever subject this returns and
 * inherits every membership, grant and reach that subject holds. Key the
 * lookup on the issuer *and* the subject (`caller.issuer`,
 * `caller.subject`): a subject is unique only within its issuer, so a
 * subject-only lookup lets a token from another accepted issuer that reuses
 * the subject become your user.
 */
export type ResolveSubject = (
  ctx: ResolveCtx,
  caller: Caller,
) => Promise<string | null>;

const usable = (s: unknown): s is string =>
  typeof s === "string" && s.trim() !== "";

/**
 * Runs the adapter, then `resolveSubject` if configured, and returns the
 * caller with the resolved `subject` (and `providerSubject` when it
 * changed). A missing or blank subject or issuer, and a `null` from
 * `resolveSubject`, all mean no caller.
 */
export async function resolveCaller(
  ctx: CallerCtx,
  adapter: Adapter,
  resolveSubject: ResolveSubject | undefined,
): Promise<Caller | null> {
  const found = await adapter({
    auth: ctx.auth,
    runQuery: ctx.runQuery.bind(ctx),
  });
  if (!found || !usable(found.subject) || !usable(found.issuer)) {
    return null;
  }
  // Only the client sets providerSubject.
  const { providerSubject: _, ...caller } = found;
  if (!resolveSubject) return caller;
  const subject = await resolveSubject(ctx, { ...caller });
  if (!usable(subject)) return null;
  return subject === caller.subject
    ? caller
    : { ...caller, subject, providerSubject: caller.subject };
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

/** Checks a caller passed to `withCaller`; it is used as is. */
export function checkedCaller(caller: Caller): Caller {
  if (!usable(caller?.subject) || !usable(caller?.issuer)) {
    throw accessError(
      "INVALID",
      "withCaller needs a caller with a subject and issuer",
    );
  }
  return caller;
}
