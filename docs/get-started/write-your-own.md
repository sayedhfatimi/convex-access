# Write your own adapter

This page writes an adapter for a provider convex-access does not ship one for. A provider that issues standard OpenID Connect ID tokens needs none: use [`oidc()`](oidc.md).

## What an adapter is

An adapter is a function from the request's `ctx.auth` to a `Caller`, or `null` when nobody is signed in. Convex has already verified the token; the adapter only reads its claims.

```ts
/** A hand-written adapter, for a provider none of the shipped ones fit. */
export const myAdapter: Adapter = async ({ auth }) => {
  // An HTTP action without a token throws here: that is "signed out".
  const identity = await auth.getUserIdentity().catch(() => null);
  if (!identity) return null;
  const caller: Caller = {
    subject: identity.subject,
    issuer: identity.issuer.replace(/\/+$/, ""),
  };
  if (identity.email !== undefined) caller.email = identity.email;
  if (identity.emailVerified !== undefined) {
    caller.emailVerified = identity.emailVerified;
  }
  // `auth_time` is when the user last signed in, in seconds.
  if (typeof identity.auth_time === "number") {
    caller.verifiedAt = identity.auth_time * 1000;
  }
  return caller;
};

export const accessOnMyAdapter = defineAccess(components.access, {
  ...policy,
  adapter: myAdapter,
});
```

## The rules

- **Return `null` when signed out.** In an HTTP action with no token, `getUserIdentity()` throws: treat that as signed out, not as an error.
- **Set `subject` and `issuer` from the token.** A missing or blank one means no caller. Strip a trailing slash from the issuer, so it matches your policy's `issuers` either way.
- **Set `verifiedAt` only from a claim that means "verified at"**, in milliseconds. Leave it out if your provider has none; `freshWithin` then fails closed.
- **Set `emailVerified: true` only when the provider says the email is verified.** An email invitation trusts it.
- **Don't look anything up by argument.** The adapter sees `ctx.auth` and, optionally, `runQuery`. It never sees request arguments, and it shouldn't.

## Several providers

`combine(a, b, ...)` tries adapters in order and returns the first caller. Without the `issuers` option, a built-in adapter returns a caller for any signed-in token, so the first would always answer. Pass each adapter its `issuers` (`clerk({ issuers: [...] })`) so it answers only for its own; see [Moving between providers](../providers/moving-between-providers.md#during-the-move). Give your own adapter the same rule if you combine it.
