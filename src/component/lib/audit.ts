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
 * The acting grant for `actingGrantId`, read from its row. A row that is gone
 * counts as `hidden` (fail closed).
 */
export async function actingGrant(
  ctx: QueryCtx,
  actingGrantId: Id<"grants"> | undefined,
): Promise<ActingGrant | undefined> {
  if (actingGrantId === undefined) return undefined;
  const grant = await ctx.db.get(actingGrantId);
  return grant
    ? { grantId: grant._id, visibility: grant.visibility }
    : { visibility: "hidden" };
}

const STRICTNESS: Record<Visibility, number> = {
  visible: 0,
  afterClose: 1,
  hidden: 2,
};

/**
 * Stamps an entry with the grant the change was made through, so the owner
 * view hides it as it hides the grant. An entry with no grant of its own
 * takes the acting grant's `grantId` and `grantVisibility`. An entry about a
 * grant or a grant invitation keeps its own unless the acting grant is
 * stricter: `hidden` wins; `afterClose` takes the acting `grantId` when the
 * entry has none, and otherwise (its `grantId` is its own grant) fails closed
 * to `hidden`.
 */
function stamp(entry: AuditEntry, acting: ActingGrant | undefined): AuditEntry {
  if (!acting) return entry;
  if (entry.grantId === undefined && entry.grantVisibility === undefined) {
    return {
      ...entry,
      grantId: acting.grantId,
      grantVisibility: acting.visibility,
    };
  }
  const own = entry.grantVisibility ?? "visible";
  if (STRICTNESS[acting.visibility] <= STRICTNESS[own]) return entry;
  if (
    acting.visibility === "afterClose" &&
    entry.grantId === undefined &&
    acting.grantId !== undefined
  ) {
    return { ...entry, grantId: acting.grantId, grantVisibility: "afterClose" };
  }
  return { ...entry, grantVisibility: "hidden" };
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
 * view lists (pass the invitation's id and its grant's visibility). The grant visibility comes from the entry's
 * stamp; an entry about a grant or invitation with no stamp is decided by
 * looking the row up (a deleted row hides the entry; an invitation without a
 * grant is visible). `hidden` is never shown. `afterClose` is hidden until the
 * grant is closed: for a grant entry that is its grant, for an invitation
 * entry the grant that invitation opened (found through its `grant.opened`
 * entry). An invitation never accepted has opened none, so it stays hidden. A
 * deleted grant counts as closed.
 */
export async function hiddenFromOwner(
  ctx: QueryCtx,
  entry: Pick<Doc<"audit">, "grantId" | "invitationId" | "grantVisibility">,
): Promise<boolean> {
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
