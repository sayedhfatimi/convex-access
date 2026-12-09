# Machine callers

This page explains callers that are not signed-in people: API keys, plugin tokens and workers.

## One door

A machine credential arrives in arguments or HTTP headers, never through `ctx.auth`, so no adapter sees it. Your app verifies it (a hash lookup, a constant-time compare), builds a caller with `verifiedCaller`, and checks through `withCaller`:

```ts
/** SHA-256 hex of an API key: only the hash is stored. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** An API key posts an event to a feed. The key is the credential. */
export const postEvent = mutation({
  args: { apiKey: v.string(), feedId: v.string(), body: v.string() },
  handler: async (ctx, { apiKey, feedId, body }) => {
    const tokenHash = await sha256Hex(apiKey);
    const key = await ctx.db
      .query("apiKeys")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (!key) throw new Error("Unknown API key");
    // Verified: the hash matched a key your app issued.
    const caller = access.verifiedCaller({
      issuer: "app:apikey",
      subject: key.subject,
    });
    await access
      .withCaller(caller)
      .require(ctx, access.scope("feed", feedId), "events.write");
    void body;
    return null;
  },
});
```

Give machine callers an issuer of your own, such as `"app:apikey"`, and list it in the `issuers` of the kinds they may hold roles in. They then hold roles like any subject, issuer-locked like any caller. In the example policy from [Your policy](get-started/policy.md):

```ts
    // Machine callers: API keys your app verifies itself.
    feed: {
      issuers: ["app:apikey"],
      permissions: ["events.read", "events.write"],
      roles: {
        writer: { rank: 2, can: ["events.*"] },
        reader: { rank: 1, can: ["events.read"] },
      },
    },
```

Give a key its role through the system path or an admin who holds the kind's manage permission:

```ts
/** Give a key a role in a feed. Keys are created by your own staff tools. */
export const grantKey = internalMutation({
  args: { feedId: v.string(), keySubject: v.string() },
  handler: async (ctx, { feedId, keySubject }) =>
    await access
      .asSystem("key-admin", "API key issued")
      .assign(ctx, access.scope("feed", feedId), keySubject, "writer"),
});
```

## What `verifiedCaller` does not do

**`verifiedCaller` verifies nothing.** It builds a caller from what you pass. Call it only after your own check passed, with the subject your check found. Never build a caller from request arguments.

`withCaller` trusts any `Caller` it is given. A hand-built caller with a provider's issuer acts as that provider's user, and a `verifiedAt` on it passes `freshWithin`. Pass it only callers from `verifiedCaller` for a credential your server verified, or the caller from `access.caller(ctx)`.

A caller from `verifiedCaller` has no `verifiedAt`, so it never passes a `freshWithin` check. `withCaller` does not run `resolveSubject`.

## Next steps

- [Checks reference](reference/checks.md#verifiedcaller).
