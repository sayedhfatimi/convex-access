# Invitations

This page explains invitations: how they are created, sent, proven and accepted, and the three ways to bind one to a person.

## Invite, then send

`invite` creates an invitation and returns its token once. Only the token's SHA-256 hash is stored, so the raw token can't be read back later: send it now. The component never sends email; your app does, with any mailer.

```ts
/** Invite someone by email. The token goes to them, never back to the client. */
export const inviteMember = mutation({
  args: {
    orgId: v.string(),
    email: v.string(),
    role: v.union(v.literal("admin"), v.literal("editor"), v.literal("viewer")),
  },
  handler: async (ctx, { orgId, email, role }) => {
    const { token, invitationId } = await access.invite(
      ctx,
      access.scope("org", orgId),
      { target: email, role },
    );
    await ctx.scheduler.runAfter(0, internal.readmeExamples.sendInvitation, {
      email,
      token,
    });
    return { invitationId };
  },
});

/** Mail the invitation link with your mailer (convex-email, Resend, ...). */
export const sendInvitation = internalAction({
  args: { email: v.string(), token: v.string() },
  handler: async (_ctx, { email, token }) => {
    const link = `https://app.example.com/invite?token=${token}`;
    // Send `link` to `email` here. Never log the token.
    void [email, link];
  },
});
```

Return the invitation id to the client, not the token. The token is the invitee's to hold.

An invitation has a scope, a role, a target, a bind and an expiry (seven days unless you pass `expiresInMs`). Inviting needs the invite permission (`members.invite`) and the role within your [ceiling](scopes-and-roles.md#the-ceiling).

## Accept

The accept page shows what the invitation is for, then the signed-in invitee accepts it:

```ts
/** What an invitation is for, to show on the accept page. */
export const invitation = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await access.peekInvitation(ctx, token),
});

/** Accept as the signed-in caller; an email invitation needs their verified email. */
export const acceptInvitation = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await access.acceptInvitation(ctx, token),
});
```

Accepting gives the invited role. If the invitee is already a member with a lower role, it replaces it; a higher role is kept. A suspended member is refused (resume them first). The caller's issuer must be one the scope kind accepts, or, for a grant invitation, one the grant kind accepts.

The invitee is the one who accepts, so the membership's `grantedBy` and the grant's `openedBy` name the invitee. The membership or grant also carries the invitation's `invitationId`, so you can show "via invitation" and find who sent it with `listInvitations`. A later `assign` replaces `grantedBy` and removes the link. `redactEmail` erases invitations but leaves the access they gave, so a link can point at an invitation that no longer exists: treat a missing invitation as "via an invitation, details erased". The link is left out when the invitation's creator acted through a grant the owner can't see (`hidden`, or `afterClose` while it is open), because an id the owner's `listInvitations` doesn't return would tell them that hidden activity happened.

## Three ways to bind

- **`"email"`** (the default when the target contains `@`): only a caller whose verified email equals the target may accept. The comparison ignores case and surrounding spaces. The caller's token must say the email is verified (`emailVerified === true`); a token without `email_verified` refuses every email invitation. See your provider's page: [Clerk](get-started/clerk.md#email-invitations-need-email_verified), [WorkOS](get-started/workos.md#email-invitations-need-a-jwt-template), [Valeon Identity](get-started/valeon-identity.md#the-adapter), [Convex Auth](get-started/convex-auth.md#what-it-cant-do).
- **`"bearer"`**: whoever holds the token may accept. The target is just a label. Use it for invite links, and keep them short-lived:

```ts
/** A link anyone signed in may use once: the token is the proof. */
export const inviteByLink = mutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    const { token } = await access.invite(ctx, access.scope("org", orgId), {
      target: "invite link",
      role: "viewer",
      bind: "bearer",
      expiresInMs: DAY,
    });
    return { link: `https://app.example.com/invite?token=${token}` };
  },
});
```

- **`"hook"`**: your `acceptCheck(caller, invitation)` decides. Without it, the accept refuses. For example, anyone with a verified email at a domain:

```ts
/** A hook invitation for a whole email domain, stored as `domain:<domain>`. */
export const acceptByDomain = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) =>
    await access.acceptInvitation(ctx, token, {
      acceptCheck: (caller, invitation) => {
        const domain = invitation.target.replace(/^domain:/, "").toLowerCase();
        return (
          invitation.target.startsWith("domain:") &&
          caller.emailVerified === true &&
          (caller.email ?? "").toLowerCase().endsWith(`@${domain}`)
        );
      },
    }),
});
```

## Rules that always hold

- **Single use.** An invitation is accepted once. After that, or once revoked or expired, it refuses.
- **Not by its creator.** Nobody accepts an invitation they created.
- **Pending invitations outlive the inviter's role.** If the inviter is later demoted or removed, their open invitations still work. Revoke them if that matters to you.
- **Revoking needs the same bar as inviting:** the invite permission and the invited role within your ceiling, and for a grant invitation the grants permission too.

```ts
/** Withdraw an invitation that is still open. */
export const revokeInvitation = mutation({
  args: { orgId: v.string(), invitationId: v.string() },
  handler: async (ctx, { orgId, invitationId }) =>
    await access.revokeInvitation(
      ctx,
      access.scope("org", orgId),
      invitationId,
    ),
});
```

## Invitations that open a grant

An invitation can open a time-limited [grant](grants.md) instead of a membership. This is how a customer gives your staff support access: they name a staff member's email, and acceptance opens an expiring, audited grant.

```ts
/** The owner gives a named staff member support access for two days. */
export const inviteSupport = mutation({
  args: { orgId: v.string(), staffEmail: v.string(), ticket: v.string() },
  handler: async (ctx, { orgId, staffEmail, ticket }) => {
    const { token, invitationId } = await access.invite(
      ctx,
      access.scope("org", orgId),
      {
        target: staffEmail,
        role: "editor",
        grant: {
          kind: "support",
          reason: `Support ticket ${ticket}`,
          durationMs: 2 * DAY,
        },
      },
    );
    await ctx.scheduler.runAfter(0, internal.readmeExamples.sendInvitation, {
      email: staffEmail,
      token,
    });
    return { invitationId };
  },
});
```

Inviting with a grant also needs the grants permission. The grant's duration starts when the invitation is accepted.

## Accepting on a sign-up webhook

When an invitee has no account yet, your provider's "user created" webhook can accept for them through the system path. See [The system path](system-changes.md#a-sign-up-webhook).

## Next steps

- [Invitations reference](reference/invitations.md#invite).
