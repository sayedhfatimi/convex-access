# The system path

This page explains `asSystem`: changes with no signed-in caller, for internal functions, crons, webhooks and HTTP actions.

## Why it exists

Some changes have no user behind them: the first super admin, an org your sales team sets up for a customer, break-glass opened from your staff tooling, an invitation accepted on a provider's sign-up webhook, recovering a scope whose owner is gone. `access.asSystem(name, reason)` makes those changes. Each one is audited with the actor `{ type: "system", name }` and the reason.

```ts
/** The first super admin. Run it once, from the dashboard or `npx convex run`. */
export const bootstrap = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) =>
    await access
      .asSystem("bootstrap", "first platform setup")
      .createScope(ctx, access.scope("platform"), {
        owner: { subject, role: "super_admin" },
      }),
});
```

The system path checks no permission and no ceiling: your server code is trusted. The component's own rules still hold. There is one owner per owned scope, and the owner is never removed (recovery is a transfer). An invitation is accepted once, and a grant always has a reason and an expiry.

## The limit: call it from server code only

`asSystem` refuses (`FORBIDDEN`) when `ctx.auth` holds a signed-in identity, unless you pass `{ allowSignedIn: true }`. That catches the common mistake: a public function that a signed-in user calls.

It can't tell an internal function from a public one that forgot to check its caller. A public mutation called with no sign-in has no identity either, so `asSystem` runs. Only call it from:

- internal functions (`internalMutation`, `internalAction`) and crons, which no client can call;
- webhooks and HTTP actions that you authenticate yourself (a verified signature, a constant-time secret compare).

Never call it from a public query, mutation or action that has not authorised its caller first.

## A sign-up webhook

When a staff member is invited before they have an account, your provider's "user created" webhook accepts for them:

```ts
/** Constant-time comparison, so response times don't leak the secret. */
function sameSecret(given: string | null, expected: string): boolean {
  if (given === null || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Your sign-in provider's "user created" webhook accepts a pending staff
 * invitation for the new user. Route it in `convex/http.ts`. Verify the
 * provider's real signature (for example Svix) in production; only a
 * verified payload may claim `emailVerified: true`.
 */
export const signupWebhook = httpAction(async (ctx, request) => {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret || !sameSecret(request.headers.get("x-webhook-secret"), secret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { token, subject, email } = (await request.json()) as {
    token: string;
    subject: string;
    email: string;
  };
  const result = await access
    .asSystem("signup-webhook", "provider sign-up webhook")
    .acceptInvitationFor(ctx, token, { subject, email, emailVerified: true });
  return Response.json(result);
});
```

`acceptInvitationFor` applies the same binding as a signed-in accept. For an email invitation, pass the email and `emailVerified: true` only when your server verified that email, from a signed webhook payload. A missing or false `emailVerified` is refused.

## Inside a signed-in call

Some actions start with a signed-in user but need the system path, such as an owner deleting their org (`deleteScope` exists only on the system path). Check the user first, then opt in:

```ts
/**
 * The owner deletes the org. The app checks the owner first, then runs the
 * system path inside the signed-in call, opted in with `allowSignedIn`.
 */
export const deleteOrg = mutation({
  args: { orgId: v.id("orgs") },
  handler: async (ctx, { orgId }) => {
    const org = access.scope("org", orgId);
    await access.require(ctx, org, "org.delete", { freshWithin: 10 * 60_000 });
    // The org row goes first. Its id is never reused, so no new org can
    // take over what is left while the deletion runs.
    await ctx.db.delete(orgId);
    const more = await deleteOrgBatch(
      ctx,
      orgId,
      access.asSystem("org-delete", "the owner deleted the org", {
        allowSignedIn: true,
      }),
    );
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.finishDelete, {
        orgId,
      });
    }
    return null;
  },
});

/** Deletes the rest of an org, one batch per run. */
export const finishDelete = internalMutation({
  args: { orgId: v.id("orgs") },
  handler: async (ctx, { orgId }): Promise<null> => {
    const more = await deleteOrgBatch(
      ctx,
      orgId,
      access.asSystem("org-delete", "the owner deleted the org"),
    );
    if (more) {
      await ctx.scheduler.runAfter(0, internal.readmeExamples.finishDelete, {
        orgId,
      });
    }
    return null;
  },
});

/** One batch: your own rows for the org first, then the scope's. */
async function deleteOrgBatch(
  ctx: MutationCtx,
  orgId: string,
  system: ReturnType<typeof access.asSystem>,
): Promise<boolean> {
  const rows = [
    ...(await ctx.db
      .query("projects")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .take(100)),
    ...(await ctx.db
      .query("activity")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .take(100)),
  ];
  for (const row of rows) await ctx.db.delete(row._id);
  if (rows.length > 0) return true;
  const { more } = await system.deleteScope(ctx, access.scope("org", orgId));
  return more;
}
```

`allowSignedIn` is hard-coded per call, never taken from arguments. The audit entry names the system actor, not the owner. If you need to know who asked, record it in your own log; don't put a user id in the audit entry's `metadata`, because erasure does not scrub it.

## Batches

`deleteScope`, `redactSubject`, `redactEmail` and `purgeAudit` work in batches and return `more`. While `more` is `true`, schedule another call in a new mutation, as `finishDelete` does. Never loop inside one mutation.

## Next steps

- [Machine callers](machine-callers.md): callers that are keys, not people.
- [System path reference](reference/system.md#assystem).
