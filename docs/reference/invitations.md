# Invitations

Create, show, accept and revoke invitations. Every method here is on `Access`; build it as described in [Access client](access-client.md#defineaccess). The topic page is [Invitations](../invitations.md).

## `invite`

```ts
invite<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: InviteOptions<Pol, NoInfer<K>>): Promise<{ token: string; invitationId: string }>;
```

Create an invitation to the scope and return its token once. Only the token's SHA-256 hash is stored, so send the token now. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` ([`InviteOptions<Pol, K>`](#inviteoptions)), required:
  - `target` (`string`), required. The invitee's email for `bind: "email"`; anything that identifies the invitation otherwise.
  - `role` (`RoleOf<Pol, K>`), required. The role acceptance gives, or the grant's role.
  - `bind` ([`InvitationBind`](#invitationbind)), optional. Defaults to `"email"` when `target` contains `@`; required otherwise.
  - `grant` (object), optional. Acceptance opens this grant instead of a membership:
    - `kind` (`GrantKindOf<Pol>`), required. A grant kind of the policy.
    - `reason` (`string`), required. Not blank.
    - `durationMs` (`number`), required. More than zero and at most the grant kind's `maxDurationMs`. Counted from acceptance.
  - `expiresInMs` (`number`), default seven days. How long the invitation stays open.
  - `reason` (`string`), optional. As in [`ChangeOptions`](members.md#changeoptions).
  - `metadata` (`unknown`), optional. As in [`ChangeOptions`](members.md#changeoptions).

**Returns:** `Promise<{ token: string; invitationId: string }>`. The raw `token`, returned only here, and the invitation's id.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller lacks the invite permission (`members.invite` by default), or `role` is above their ceiling, or, with `grant`, they lack the grants permission or `role` is above that ceiling. The code is `FORBIDDEN`.
- `Unknown role`: `role` is not a role of the kind. The code is `INVALID`.
- `An invitation needs a target`: `target` is missing or blank. The code is `INVALID`.
- `A target that is not an email needs an explicit bind`: `target` has no `@` and `bind` is not given. The code is `INVALID`.
- `expiresInMs must be a positive number`: `expiresInMs` is zero, negative or not finite. The code is `INVALID`.
- `Unknown grant kind`: `grant.kind` is not in the policy. The code is `INVALID`.
- `A grant needs a reason`: `grant.reason` is blank. The code is `INVALID`.
- `A grant needs a positive duration`: `grant.durationMs` is not more than zero. The code is `INVALID`.
- `grant lasts at most`: `grant.durationMs` is over the kind's maximum. The message reads `A <kind> grant lasts at most <ms> ms`. The code is `INVALID`.
- `An email invitation needs an email target`: `bind` is `"email"` and `target` is not an email. The code is `INVALID`.

**Behaviour:**

- Writes `invitation.created`. The entry stores the target, so for an email invitation it holds the invitee's address.
- Return the invitation id to your client, not the token.

**See also:** [Invitations](../invitations.md), [`SystemAccess.invite`](system.md#systemaccessinvite).

## `peekInvitation`

```ts
peekInvitation(ctx: QueryCtx | MutationCtx | ActionCtx, token: string): Promise<Invitation | null>;
```

What an invitation token is for, to show on an accept page. It needs no caller and works from a query, mutation or action.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `token` (`string`), required. The raw token.

**Returns:** `Promise<Invitation | null>`; see [`Invitation`](#invitation). `null` when no invitation has this token. It never returns the token or its hash.

**Errors:**

- `An invitation token is required`: `token` is empty. The code is `INVALID`.

## `acceptInvitation`

```ts
acceptInvitation(ctx: MutationCtx | ActionCtx, token: string, opts?: { acceptCheck?: AcceptCheck } & ChangeOptions): Promise<AcceptResult>;
```

Accept an invitation as the caller. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `token` (`string`), required. The raw token.
- `opts` (object), optional:
  - `acceptCheck` ([`AcceptCheck`](#acceptcheck)), optional. Required for a `"hook"` invitation: return `true` to let the caller accept.
  - `reason` (`string`), optional. As in [`ChangeOptions`](members.md#changeoptions).
  - `metadata` (`unknown`), optional. As in [`ChangeOptions`](members.md#changeoptions).

**Returns:** `Promise<AcceptResult>`; see [`AcceptResult`](#acceptresult).

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Invitation not found`: no invitation has this token. The code is `NOT_FOUND`.
- `Not allowed`: the caller's issuer is not accepted (by the scope kind, or by the grant kind for a grant invitation), or a hook invitation's `acceptCheck` is missing or did not return `true`. The code is `FORBIDDEN`.
- `Invitation is no longer open`: it was accepted or revoked. The code is `CONFLICT`.
- `Invitation has expired`: it is past its expiry. The code is `INVALID`.
- `You can't accept your own invitation`: the caller created it. The code is `FORBIDDEN`.
- `This invitation is bound to another verified email`: an email invitation, and the caller's email is missing, different, or not verified (`emailVerified !== true`). The code is `FORBIDDEN`.
- `is suspended; resume them before inviting`: the caller is a suspended member of the scope. The code is `CONFLICT`.
- `This invitation's role no longer exists`: the policy no longer has the invited role. The code is `FORBIDDEN`.

**Behaviour:**

- A membership invitation adds the caller with the invited role, or raises a lower role to it. An equal or higher role is kept, and only `invitation.accepted` is written.
- A grant invitation opens the grant for `durationMs` from now and writes `invitation.accepted` and `grant.opened`. The grant's entry keeps the reason the inviter gave.
- An email match ignores case and surrounding spaces.

**See also:** [Invitations](../invitations.md#accept), [`SystemAccess.acceptInvitationFor`](system.md#systemaccessacceptinvitationfor).

## `revokeInvitation`

```ts
revokeInvitation<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, invitationId: string, opts?: ChangeOptions): Promise<null>;
```

Revoke an open invitation of the scope. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required. The invitation's scope.
- `invitationId` (`string`), required.
- `opts` ([`ChangeOptions`](members.md#changeoptions)), optional.

**Returns:** `Promise<null>`.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller lacks the invite permission, or the invited role is above their ceiling, or, for a grant invitation, they lack the grants permission or the role is above that ceiling. The code is `FORBIDDEN`.
- `Invitation not found`: there is no such invitation in this scope. The code is `NOT_FOUND`.
- `Invitation is no longer open`: it was already accepted or revoked. The code is `CONFLICT`.

**Behaviour:**

- Writes `invitation.revoked`.

## `listInvitations`

```ts
listInvitations<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: { state?: Invitation["state"] }): Promise<Invitation[]>;
```

The scope's invitations, newest first, at most 200. It works from a query, mutation or action.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` (object), optional:
  - `state` (`"pending" | "accepted" | "revoked" | "expired"`), optional. Only invitations in this state.

**Returns:** `Promise<Invitation[]>`. The state filter runs after the 200 newest are read.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller lacks the invite permission. The code is `FORBIDDEN`.

**Behaviour:**

- The same sides as [`listGrants`](grants.md#listgrants): through staff reach, or a grant whose kind declares `issuers` the scope kind doesn't accept, every invitation. Through anything else, the owner view: an invitation carrying a grant of a `"hidden"` kind never appears, and one carrying an `"afterClose"` grant appears only once the grant it opened is closed (an invitation never accepted opened none).
- An invitation created through a grant remembers that grant: the owner view leaves it out while the grant would be hidden (`"hidden"` always, `"afterClose"` until it closes), and every entry its acceptance writes is stamped with it.

## `Invitation`

```ts
export type Invitation = NonNullable<
  FunctionReturnType<ComponentApi["invitations"]["peek"]>
>;
```

An invitation as [`peekInvitation`](#peekinvitation) and [`listInvitations`](#listinvitations) show it: `invitationId`, `kind`, `scopeId`, `role`, `grantKind` (for a grant invitation), `target`, `bind`, `expiresAt` and `state` (`"pending"`, `"accepted"`, `"revoked"` or `"expired"`). It never holds the token or its hash.

## `InvitationBind`

```ts
export type InvitationBind = "email" | "bearer" | "hook";
```

How an invitation is proven: `"email"` (the caller's verified email equals the target), `"bearer"` (the token alone) or `"hook"` (your `acceptCheck`).

## `InviteOptions`

```ts
export type InviteOptions<Pol extends Policy, K extends KindOf<Pol>> = {
  /** An email for `bind: "email"`; anything that identifies the invitee otherwise. */
  target: string;
  role: RoleOf<Pol, K>;
  /** Default `"email"` when `target` contains `@`; otherwise required. */
  bind?: InvitationBind;
  /** Acceptance opens this grant instead of a membership. */
  grant?: { kind: GrantKindOf<Pol>; reason: string; durationMs: number };
  /** Default seven days. */
  expiresInMs?: number;
} & ChangeOptions;
```

The options of [`invite`](#invite). Each field is documented there.

## `AcceptCheck`

```ts
export type AcceptCheck = (
  caller: Caller,
  invitation: Invitation,
) => boolean | Promise<boolean>;
```

Decides a `"hook"` invitation in [`acceptInvitation`](#acceptinvitation). It gets a copy of the caller and the invitation. Only `true` lets the caller accept.

## `AcceptResult`

```ts
export type AcceptResult = FunctionReturnType<
  ComponentApi["invitations"]["accept"]
>;
```

What accepting produced: `{ kind, scopeId, outcome: "membership", role }`, with the role the caller now holds, or `{ kind, scopeId, outcome: "grant", grantId }`.
