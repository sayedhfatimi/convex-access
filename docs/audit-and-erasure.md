# Audit and erasure

This page explains the audit trail, retention, and erasing a person.

## The audit trail

Every change writes exactly one audit entry, in the same mutation as the change: assignments and role changes, removals, suspensions, transfers, invitations created, revoked and accepted, grants opened, closed and expired, a grant's first session, scopes created and deleted, and erasures. An entry holds the actor, the action, the scope, the subject and role, the reason, the time, and your `metadata` under `metadata.app`.

The actor says who acted: `{ type: "user", subject, issuer, role }`, `{ type: "reach", subject, issuer, platformRole }` for [staff reach](staff-reach.md), or `{ type: "system", name }` for [the system path](system-changes.md).

Read a scope's trail, newest first:

```ts
/** The org's audit trail, newest first, a page at a time. */
export const orgAudit = query({
  args: { orgId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { orgId, paginationOpts }) =>
    await access.listAudit(ctx, access.scope("org", orgId), paginationOpts),
});
```

Reading needs the audit permission (`audit.read` by default). The owner of an owned scope can always read it, in the owner view: it hides grants of `hidden` kinds, and grants of `afterClose` kinds until they close (see [Grants](grants.md#visibility)). Anyone else on the scope's side gets the owner view too. Only staff reach, or a grant whose grant kind declares `issuers` the scope kind doesn't accept, sees every entry, and so does the system path's `listAudit`.

**Owner view pages can be short.** Hidden entries are filtered after the page is read, so a page may hold fewer entries than you asked for, or none, while more remain. Keep paging until `isDone` is `true`.

The trail records access changes only. What someone did with their access ("renamed project X") is your own log; [tag it with the grant id](grants.md#tag-your-own-log).

## Retention

Audit entries stay until you purge them. Purge from a cron, through the system path. `purgeAudit` deletes up to 500 entries older than the cut-off per call and writes no entry of its own; while it returns `more`, schedule another call:

```ts
/** Retention: delete audit entries older than 90 days, one batch per run. */
export const purge = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const { more } = await access
      .asSystem("retention", "audit retention")
      .purgeAudit(ctx, { olderThanMs: 90 * DAY });
    if (more) await ctx.scheduler.runAfter(0, internal.access.purge, {});
    return null;
  },
});
```

Run it daily:

```ts
/** Export this as the default from `convex/crons.ts`. */
export const exampleCrons = () => {
  const crons = cronJobs();
  crons.interval("purge access audit", { hours: 24 }, internal.access.purge);
  return crons;
};
```

where `internal.access.purge` is the `purge` mutation above, in your `convex/access.ts`.

## Erasure

`redactSubject` erases a person from the component, for example on an erasure request. It:

- refuses while they own a scope, naming the scopes. Transfer ownership or delete the scope first.
- closes and deletes their grants, deletes their memberships and the invitations they accepted, and writes a `subject.redacted` entry.
- replaces their subject with a pseudonym (one per call) in audit entries, in actor fields too, so the trail keeps its shape: break-glass evidence survives until the retention purge.

It works in batches of 500 rows. While it returns `more`, schedule another call:

```ts
/** Erase a person, one batch per run, after your own erasure checks. */
export const eraseSubject = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }): Promise<null> => {
    const { more } = await access
      .asSystem("privacy", "erasure request")
      .redactSubject(ctx, subject);
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.eraseSubject, {
        subject,
      });
    }
    return null;
  },
});
```

An email invitation's target is an address, not a subject, so `redactSubject` can't find the invitations addressed to someone who never accepted them. Erase the address with `redactEmail`: it deletes every invitation addressed to it, pending, revoked, expired or accepted, and replaces the address with a pseudonym in those invitations' audit entries. It matches the address trimmed and lowercased, the way email-bound invitations store their target, so it finds email-bound invitations. A bearer or hook invitation's target is an opaque string stored as you gave it; `redactEmail` finds one only if that string equals the normalised address. It writes a `subject.redacted` entry with `{ email: true }` in its metadata, never the address, and works in batches the same way:

```ts
/** Erase an email address: invitations to it, and the address in their entries. */
export const eraseEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }): Promise<null> => {
    const { more } = await access
      .asSystem("privacy", "erasure request")
      .redactEmail(ctx, email);
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.eraseEmail, {
        email,
      });
    }
    return null;
  },
});
```

`redactEmail` leaves the memberships and grants those invitations produced: erasing an address is not erasing a person.

What neither does:

- **Scrub your text.** `reason` and `metadata` are stored as you gave them. Never put a subject id, an email or other personal data in them.
- **Reach invitations already deleted.** `deleteScope` deletes a scope's invitations and keeps their audit entries, which still hold the address; erase an address before deleting the scope if you need it gone from those entries.
- **Touch your own tables.** Erase your users table and your own log yourself.

Whether and when to erase is your legal question; the component gives you the means.

## Deleting a scope

`deleteScope` deletes a scope's memberships, grants and invitations, then the scope, through the system path. Its audit entries stay until the retention purge. It works in batches like `redactSubject`; see [The system path](system-changes.md#inside-a-signed-in-call) for an owner-initiated delete.

## Next steps

- [Audit reference](reference/audit.md#listaudit).
- [System path reference](reference/system.md#systemaccesspurgeaudit).
