import type { Actor } from "../../shared/types.js";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "../_generated/server.js";

export type AuditEntry = Omit<Doc<"audit">, "_id" | "_creationTime" | "at">;

/** The subject of a user or reach actor; system actors have none. */
export function actorSubjectOf(actor: Actor): string | undefined {
  return actor.type === "system" ? undefined : actor.subject;
}

/**
 * The entry's `metadata`: the component's own fields, plus the app's metadata
 * under `app` when the caller passed some (so app keys never collide with
 * the component's).
 */
export function withAppMetadata(
  own: Record<string, unknown> | undefined,
  app: unknown,
): Record<string, unknown> | undefined {
  if (app === undefined) return own;
  return { ...own, app };
}

type Visibility = NonNullable<Doc<"audit">["grantVisibility"]>;

/** The grant a change was made through, when the actor acted via a grant. */
export type ActingGrant = { grantId?: Id<"grants">; visibility: Visibility };

/**
 * The grant a change was made through, from the grant ids the client sent
 * (one per acting decision; usually one). The strictest visibility decides:
 * any `hidden` grant, or a row that is gone, makes it `hidden`; two different
 * `afterClose` grants also fail closed to `hidden`, since one entry tracks
 * one acting grant. Otherwise the single `afterClose` grant, or the first
 * `visible` one.
 */
export async function actingGrant(
  ctx: QueryCtx,
  ids: Id<"grants">[] | undefined,
): Promise<ActingGrant | undefined> {
  const unique = [...new Set(ids ?? [])];
  if (unique.length === 0) return undefined;
  const found: ActingGrant[] = [];
  for (const id of unique) {
    const grant = await ctx.db.get(id);
    found.push(
      grant
        ? { grantId: grant._id, visibility: grant.visibility }
        : { visibility: "hidden" },
    );
  }
  return strictest(found);
}

/**
 * The strictest of several acting grants, by the rule `actingGrant` applies:
 * any `hidden` one wins; two different `afterClose` grants fail closed to
 * `hidden`; otherwise the single `afterClose` grant, or the first `visible`.
 * `undefined` (no acting grant) is skipped.
 */
export function strictest(
  given: (ActingGrant | undefined)[],
): ActingGrant | undefined {
  const found = given.filter((g): g is ActingGrant => g !== undefined);
  const hidden = found.find((g) => g.visibility === "hidden");
  if (hidden) return hidden;
  const late = found.filter((g) => g.visibility === "afterClose");
  if (new Set(late.map((g) => g.grantId)).size > 1)
    return { grantId: late[0]?.grantId, visibility: "hidden" };
  return late[0] ?? found[0];
}

/**
 * Stamps an entry with the grant the change was made through
 * (`actingGrantId`, `actingGrantVisibility`), which the owner view checks
 * besides the entry's own grant. An entry with no grant of its own also
 * takes it as its `grantId` and `grantVisibility`.
 */
function stamp(entry: AuditEntry, acting: ActingGrant | undefined): AuditEntry {
  if (!acting) return entry;
  const own =
    entry.grantId === undefined && entry.grantVisibility === undefined
      ? { grantId: acting.grantId, grantVisibility: acting.visibility }
      : {};
  return {
    ...entry,
    ...own,
    actingGrantId: acting.grantId,
    actingGrantVisibility: acting.visibility,
  };
}

/**
 * Append one audit entry. Sets `at` to now and copies `actor.subject` into
 * `actorSubject` for user and reach actors (system actors have none). With
 * `acting`, the entry is stamped with the grant the change was made through.
 */
export async function writeAudit(
  ctx: MutationCtx,
  entry: AuditEntry,
  acting?: ActingGrant,
): Promise<Id<"audit">> {
  const actorSubject = entry.actorSubject ?? actorSubjectOf(entry.actor);
  return await ctx.db.insert("audit", {
    ...stamp(entry, acting),
    actorSubject,
    at: Date.now(),
  });
}

/**
 * Owner view rule, failing closed; also decides which invitations the owner
 * view lists (pass the invitation's id, its grant's visibility and the acting
 * grant stored on it). The grant visibility comes from the entry's
 * stamp; an entry about a grant or invitation with no stamp is decided by
 * looking the row up (a deleted row hides the entry; an invitation without a
 * grant is visible). `hidden` is never shown. `afterClose` is hidden until the
 * grant is closed: for a grant entry that is its grant, for an invitation
 * entry the grant that invitation opened (found through its `grant.opened`
 * entry). An invitation never accepted has opened none, so it stays hidden. A
 * deleted grant counts as closed. An entry made through an acting grant is
 * also hidden while that grant would be: `hidden` always, `afterClose` until
 * it closes. So an entry tied to two grants shows only once both allow it.
 */
export async function hiddenFromOwner(
  ctx: QueryCtx,
  entry: Pick<
    Doc<"audit">,
    | "grantId"
    | "invitationId"
    | "grantVisibility"
    | "actingGrantId"
    | "actingGrantVisibility"
  >,
): Promise<boolean> {
  // A change made through a grant stays hidden as that grant does.
  if (entry.actingGrantVisibility === "hidden") return true;
  if (entry.actingGrantVisibility === "afterClose") {
    if (!entry.actingGrantId) return true;
    const acting = await ctx.db.get(entry.actingGrantId);
    if (acting !== null && acting.closedAt === undefined) return true;
  }
  let visibility = entry.grantVisibility;
  if (visibility === undefined) {
    if (entry.grantId) {
      const grant = await ctx.db.get(entry.grantId);
      if (!grant) return true;
      visibility = grant.visibility;
    } else if (entry.invitationId) {
      const inv = await ctx.db.get(entry.invitationId);
      if (!inv) return true;
      visibility = inv.grant?.visibility ?? "visible";
    } else {
      return false;
    }
  }
  if (visibility === "hidden") return true;
  if (visibility !== "afterClose") return false;
  let grantId = entry.grantId;
  if (!grantId && entry.invitationId) {
    const invitationId = entry.invitationId;
    const opened = await ctx.db
      .query("audit")
      .withIndex("by_invitation", (q) => q.eq("invitationId", invitationId))
      .filter((q) => q.eq(q.field("action"), "grant.opened"))
      .first();
    if (!opened) return true;
    grantId = opened.grantId;
  }
  if (!grantId) return true;
  const grant = await ctx.db.get(grantId);
  return grant !== null && grant.closedAt === undefined;
}
