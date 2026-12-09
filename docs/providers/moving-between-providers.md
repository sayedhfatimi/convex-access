# Moving between providers

This page moves an app from one sign-in provider to another, here Clerk to WorkOS, keeping every role, membership and grant.

## Key memberships by your own user id

Memberships are keyed by a subject string. If it is the provider's user id, moving provider means every subject changes. Key them by your own user id instead, with `resolveSubject`:

```ts
/** Your users table, keyed by the provider's issuer and subject together. */
const resolveSubject: ResolveSubject = async (ctx, caller) => {
  if (!ctx.db) return null; // actions: look the user up with ctx.runQuery
  const db = ctx.db as GenericDatabaseReader<DataModel>;
  const user = await db
    .query("users")
    .withIndex("by_issuer_provider_subject", (q) =>
      q.eq("issuer", caller.issuer).eq("providerSubject", caller.subject),
    )
    .unique();
  return user?._id ?? null;
};

/** Memberships keyed by your own user id, not the provider's subject. */
export const accessByUser = defineAccess(components.access, {
  ...policy,
  adapter: clerk(),
  resolveSubject,
});
```

`resolveSubject` is a trust boundary: the caller becomes the subject it returns. Key the lookup on the issuer and the subject together, as above. A subject is unique only within its issuer, so a lookup on the subject alone lets a token from another accepted issuer that reuses the subject become your user.

Return `null` for an unknown user: the request then has no caller.

Use your own user id when every grant and invitation is made inside the same deployment. When several deployments write each other's access (a console that sets an instance's owner, a staff app that opens break-glass in a customer's deployment), use a subject all of them know, such as the provider's user id or a shared account id.

## During the move

While both providers issue tokens, list both issuers in each kind's `issuers`, and read each token with its own adapter. The built-in adapters don't filter by issuer, so wrap each:

```ts
/** Runs `adapter` only for tokens from `issuer`. */
function onlyFrom(issuer: string, adapter: Adapter): Adapter {
  return async (ctx) => {
    const caller = await adapter(ctx);
    return caller?.issuer === issuer ? caller : null;
  };
}

/** During a move from Clerk to WorkOS, each token is read by its own adapter. */
export const accessDuringMove = defineAccess(components.access, {
  ...policy,
  adapter: combine(
    onlyFrom("https://clerk.example.com", clerk()),
    onlyFrom("https://api.workos.com/user_management/client_123", workos()),
  ),
  resolveSubject,
});
```

Map each provider's user id to the same row of your users table (moving the users is yours to do). The same memberships then pass the same checks through either adapter; the package's own test suite checks exactly this.

After the move, drop the old issuer from the policy and the old adapter from `combine`. No stored row changes.

## What does change

Each adapter reads different claims, so step-up and email invitations depend on the provider: see [Capabilities](README.md). With Clerk, `freshWithin` uses `fva`; with WorkOS, it means "signed in within".
