# System path

Changes with no signed-in caller, for internal functions, crons, webhooks and HTTP actions. `asSystem` is on `Access`; build it as described in [Access client](access-client.md#defineaccess). The topic page is [The system path](../system-changes.md).

## `asSystem`

```ts
asSystem(name: string, reason: string, opts?: { allowSignedIn?: boolean }): SystemAccess<Pol>;
```

The system path's methods, for one named system actor and one reason. It needs no `ctx`; each method takes one.

**Parameters:**

- `name` (`string`), required. Names the system actor on every audit entry, such as `"signup-webhook"`. Not blank.
- `reason` (`string`), required. Stored on every audit entry. Not blank.
- `opts` (object), optional:
  - `allowSignedIn` (`boolean`), default `false`. Let the methods run when `ctx.auth` holds a signed-in identity. Hard-code it per call, after your own check of the caller; never take it from arguments.

**Returns:** [`SystemAccess<Pol>`](#systemaccess).

**Errors:**

- `asSystem needs a name and a reason`: either is missing or blank. The code is `INVALID`.

**Behaviour:**

- **Server code only.** Every method first refuses (`FORBIDDEN`) when `ctx.auth` holds an identity, unless `allowSignedIn` is set. That catches a public function called by a signed-in user. It can't catch a public function called with no sign-in, so call `asSystem` only from internal functions, crons, and webhooks or HTTP actions you authenticate yourself.
- An HTTP action without a token counts as no identity.
- No permission or ceiling is checked. The component's invariants still hold: one owner per owned scope, the owner is never removed, single-use invitations, grants with a reason and an expiry.
- Every entry's actor is `{ type: "system", name }`.

**See also:** [The system path](../system-changes.md).

## `SystemAccess`

```ts
export type SystemAccess<Pol extends Policy> = {
  /**
   * Create a scope. `owner` becomes the owner of an owned kind (required
   * there: an owned scope has exactly one owner from creation), or the first
   * member (with that role) of any other kind, singletons included; one
   * change, one `scope.created` entry.
   */
  createScope<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    opts?: {
      owner?: { subject: string; role: NoInfer<RoleOf<Pol, K>> };
    } & SystemOptions,
  ): Promise<null>;
  assign<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    subject: string,
    role: NoInfer<RoleOf<Pol, K>>,
    opts?: SystemOptions,
  ): Promise<AssignResult>;
  /** Remove a member; never the owner (transfer first). */
  revoke<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    subject: string,
    opts?: SystemOptions,
  ): Promise<null>;
  suspend<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    subject: string,
    opts?: SystemOptions,
  ): Promise<null>;
  resume<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    subject: string,
    opts?: SystemOptions,
  ): Promise<null>;
  /** Move the owner flag to member `to`; also recovers a legacy scope with no owner. */
  transferOwnership<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    to: string,
    opts?: SystemOptions,
  ): Promise<null>;
  /** Invite someone; returns the raw token once (only its hash is stored). */
  invite<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    opts: Omit<InviteOptions<Pol, NoInfer<K>>, "reason">,
  ): Promise<{ token: string; invitationId: string }>;
  /**
   * Accept an invitation for a subject the app verified itself, e.g. on the
   * provider's sign-up webhook [D11]. The same binding applies: for
   * `bind: "email"`, pass the email and `emailVerified: true` only when your
   * server verified that email (a signed webhook payload); a missing or
   * false `emailVerified` is refused. `bind: "hook"` needs `acceptCheck`.
   * The system reason goes on `invitation.accepted` (and a membership's
   * entry); a grant invitation's `grant.opened` keeps the reason the
   * inviter gave the grant. Nobody accepts an invitation they created.
   */
  acceptInvitationFor(
    ctx: SystemCtx,
    token: string,
    invitee: SystemInvitee,
    opts?: { acceptCheck?: SystemAcceptCheck } & SystemOptions,
  ): Promise<AcceptResult>;
  /** Open a grant; its reason is the system reason. */
  openGrant<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    opts: {
      subject: string;
      role: NoInfer<RoleOf<Pol, K>>;
      kind: GrantKindOf<Pol>;
      durationMs: number;
    } & SystemOptions,
  ): Promise<string>;
  closeGrant<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    grantId: string,
    opts?: SystemOptions,
  ): Promise<null>;
  /**
   * Delete a scope's memberships, grants and invitations, then the scope
   * (audit entries stay) [D8]. Works in batches: while `more` is true, call
   * again in a new mutation (schedule one); never loop inside one.
   */
  deleteScope<K extends KindOf<Pol>>(
    ctx: SystemCtx,
    scope: ScopeRef<K>,
    opts?: SystemOptions,
  ): Promise<{ more: boolean }>;
  /**
   * Erase a subject: refuses while they own a scope; otherwise deletes their
   * memberships, grants and accepted invitations and pseudonymises them in
   * the audit trail [D8]. Batched like `deleteScope`.
   */
  redactSubject(
    ctx: SystemCtx,
    subject: string,
    opts?: SystemOptions,
  ): Promise<{ more: boolean }>;
  /**
   * Erase an email address: deletes the invitations addressed to it and
   * replaces it with a pseudonym in their audit entries. Memberships and
   * grants those invitations produced stay (erase the person with
   * `redactSubject`). Batched like `deleteScope`.
   */
  redactEmail(
    ctx: SystemCtx,
    email: string,
    opts?: SystemOptions,
  ): Promise<{ more: boolean }>;
  /**
   * Retention: delete audit entries older than `olderThanMs` (500 per call;
   * call again while `more` is true). Writes no entry of its own.
   */
  purgeAudit(
    ctx: SystemCtx,
    opts: { olderThanMs: number },
  ): Promise<{ deleted: number; more: boolean }>;
  /** The scope's grants, newest first, at most 200: the admin view (every grant). */
  listGrants<K extends KindOf<Pol>>(
    ctx: RunQueryCtx & { auth: Auth },
    scope: ScopeRef<K>,
    opts?: { includeClosed?: boolean },
  ): Promise<Grant[]>;
  /** The scope's audit trail, newest first: the admin view (every entry). */
  listAudit<K extends KindOf<Pol>>(
    ctx: RunQueryCtx & { auth: Auth },
    scope: ScopeRef<K>,
    paginationOpts: PaginationOptions,
  ): Promise<PaginationResult<AuditEntry>>;
  /**
   * Every entry about `subject` across scopes, newest first: for a data
   * subject's access request. The admin view.
   */
  listAuditForSubject(
    ctx: RunQueryCtx & { auth: Auth },
    subject: string,
    paginationOpts: PaginationOptions,
  ): Promise<PaginationResult<AuditEntry>>;
};
```

What [`asSystem`](#assystem) returns. Every change works from a mutation or an action (an HTTP action included); the three lists also work from a query. Every method refuses in a signed-in call unless `allowSignedIn` was given:

- `asSystem refuses to run in a signed-in call`: `ctx.auth` holds an identity and `allowSignedIn` is not set. The code is `FORBIDDEN`.

## `SystemAccess.createScope`

```ts
createScope<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: { owner?: { subject: string; role: NoInfer<RoleOf<Pol, K>> } } & SystemOptions): Promise<null>;
```

Create a scope, singletons included, optionally with its first member.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` (object), optional:
  - `owner` (object), required for an owned kind, optional otherwise. The first member: the owner of an owned kind, or a member with this role otherwise.
    - `subject` (`string`), required.
    - `role` (`RoleOf<Pol, K>`), required.
  - `metadata` (`unknown`), optional. Stored on the audit entry under `metadata.app`.

**Returns:** `Promise<null>`.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `" has an owner; pass owner`: the kind is owned and `owner` is missing. The code is `INVALID`.
- `The owner needs a subject`: `owner.subject` is blank. The code is `INVALID`.
- `Unknown role`: `owner.role` is not a role of the kind. The code is `INVALID`.

**Behaviour:**

- A scope that already exists is refused with the code `CONFLICT`.
- An owned scope has exactly one owner from creation.
- One mutation, one `scope.created` entry.

**See also:** [The system path](../system-changes.md#why-it-exists).

## `SystemAccess.assign`

```ts
assign<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, role: NoInfer<RoleOf<Pol, K>>, opts?: SystemOptions): Promise<AssignResult>;
```

Give a subject a role, as [`assign`](members.md#assign) does, with no permission or ceiling check.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `subject` (`string`), required.
- `role` (`RoleOf<Pol, K>`), required.
- `opts` ([`SystemOptions`](#systemoptions)), optional.

**Returns:** `Promise<AssignResult>`; see [`AssignResult`](members.md#assignresult).

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `Unknown role`: `role` is not a role of the kind. The code is `INVALID`.

**Behaviour:**

- A scope that does not exist is refused with the code `NOT_FOUND`.
- It can change the owner's role; the owner flag stays.

## `SystemAccess.revoke`

```ts
revoke<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: SystemOptions): Promise<null>;
```

Remove a member; never the owner.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `subject` (`string`), required.
- `opts` ([`SystemOptions`](#systemoptions)), optional.

**Returns:** `Promise<null>`.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `is not a member of`: `subject` holds no membership here. The code is `NOT_FOUND`.
- `The owner cannot be`: `subject` is the owner; transfer ownership first. The code is `CONFLICT`.

## `SystemAccess.suspend`

```ts
suspend<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: SystemOptions): Promise<null>;
```

Suspend a member; never the owner.

**Parameters:** as [`SystemAccess.revoke`](#systemaccessrevoke).

**Returns:** `Promise<null>`.

**Errors:** as [`SystemAccess.revoke`](#systemaccessrevoke).

- `The owner cannot be`: `subject` is the owner. The code is `CONFLICT`.

## `SystemAccess.resume`

```ts
resume<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: SystemOptions): Promise<null>;
```

Lift a suspension.

**Parameters:** as [`SystemAccess.revoke`](#systemaccessrevoke).

**Returns:** `Promise<null>`.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `is not a member of`: `subject` holds no membership here. The code is `NOT_FOUND`.

## `SystemAccess.transferOwnership`

```ts
transferOwnership<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, to: string, opts?: SystemOptions): Promise<null>;
```

Move the owner flag to member `to`. It also recovers a scope left with no owner by an earlier version, which let the system path create one.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required. A scope of an owned kind.
- `to` (`string`), required. A member who is not suspended.
- `opts` ([`SystemOptions`](#systemoptions)), optional.

**Returns:** `Promise<null>`.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `" has no owner`: the kind is not owned. The code is `INVALID`.
- `is not a member of`: `to` is not a member. The code is `CONFLICT`.
- `is suspended and cannot own`: `to` is suspended. The code is `CONFLICT`.

**Behaviour:**

- `to` must not already be the owner (`CONFLICT`).

**See also:** [Ownership](../ownership.md).

## `SystemAccess.invite`

```ts
invite<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: Omit<InviteOptions<Pol, NoInfer<K>>, "reason">): Promise<{ token: string; invitationId: string }>;
```

Create an invitation, as [`invite`](invitations.md#invite) does, with no permission or ceiling check. The token is returned once.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` (object), required. The fields of [`InviteOptions`](invitations.md#inviteoptions) except `reason` (the system reason is used): `target`, `role`, `bind`, `grant`, `expiresInMs` and `metadata`.

**Returns:** `Promise<{ token: string; invitationId: string }>`.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `Unknown role`: `role` is not a role of the kind. The code is `INVALID`.
- `An invitation needs a target`: `target` is blank. The code is `INVALID`.
- `A target that is not an email needs an explicit bind`: `target` has no `@` and `bind` is not given. The code is `INVALID`.
- `Unknown grant kind`: `grant.kind` is not in the policy. The code is `INVALID`.

**Behaviour:**

- The other errors of [`invite`](invitations.md#invite) about `expiresInMs` and the grant apply too.

## `SystemAccess.acceptInvitationFor`

```ts
acceptInvitationFor(ctx: MutationCtx | ActionCtx, token: string, invitee: SystemInvitee, opts?: { acceptCheck?: SystemAcceptCheck } & SystemOptions): Promise<AcceptResult>;
```

Accept an invitation for a subject your app verified itself, for example on your provider's sign-up webhook.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `token` (`string`), required. The raw token.
- `invitee` ([`SystemInvitee`](#systeminvitee)), required:
  - `subject` (`string`), required. Who accepts.
  - `email` (`string`), optional. Their email, for an email invitation.
  - `emailVerified` (`boolean`), optional. `true` only when your server verified that email, from a signed webhook payload.
- `opts` (object), optional:
  - `acceptCheck` ([`SystemAcceptCheck`](#systemacceptcheck)), optional. Required for a `"hook"` invitation.
  - `metadata` (`unknown`), optional.

**Returns:** `Promise<AcceptResult>`; see [`AcceptResult`](invitations.md#acceptresult).

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `acceptInvitationFor needs a subject`: `invitee.subject` is blank. The code is `INVALID`.
- `Invitation not found`: no invitation has this token. The code is `NOT_FOUND`.
- `Not allowed`: a hook invitation's `acceptCheck` is missing or did not return `true`. The code is `FORBIDDEN`.
- `This invitation is bound to another verified email`: an email invitation, and `invitee.email` is missing or different, or `emailVerified` is not `true`. The code is `FORBIDDEN`.
- `You can't accept your own invitation`: `invitee.subject` created the invitation. The code is `FORBIDDEN`.
- `Invitation is no longer open`: it was accepted or revoked. The code is `CONFLICT`.
- `Invitation has expired`: it is past its expiry. The code is `INVALID`.

**Behaviour:**

- No issuer is checked: there is no token, only the subject you pass.
- The system reason goes on `invitation.accepted`. A grant invitation's `grant.opened` keeps the reason the inviter gave the grant.

**See also:** [A sign-up webhook](../system-changes.md#a-sign-up-webhook).

## `SystemAccess.openGrant`

```ts
openGrant<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: { subject: string; role: NoInfer<RoleOf<Pol, K>>; kind: GrantKindOf<Pol>; durationMs: number } & SystemOptions): Promise<string>;
```

Open a grant. Its reason is the system reason.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` (object), required:
  - `subject` (`string`), required.
  - `role` (`RoleOf<Pol, K>`), required.
  - `kind` (`GrantKindOf<Pol>`), required.
  - `durationMs` (`number`), required. More than zero and at most the kind's `maxDurationMs`.
  - `metadata` (`unknown`), optional.

**Returns:** `Promise<string>`, the grant's id.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `A grant needs a subject`: `subject` is blank. The code is `INVALID`.
- `Unknown role`: `role` is not a role of the kind. The code is `INVALID`.
- `Unknown grant kind`: `kind` is not in the policy. The code is `INVALID`.
- `A grant needs a positive duration`: `durationMs` is not more than zero. The code is `INVALID`.
- `grant lasts at most`: `durationMs` is over the kind's maximum. The code is `INVALID`.

**See also:** [Grants](../grants.md#opening-and-closing).

## `SystemAccess.closeGrant`

```ts
closeGrant<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, grantId: string, opts?: SystemOptions): Promise<null>;
```

Close a grant of the scope.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `grantId` (`string`), required.
- `opts` ([`SystemOptions`](#systemoptions)), optional.

**Returns:** `Promise<null>`.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `Grant not found`: there is no such grant in this scope. The code is `NOT_FOUND`.

## `SystemAccess.deleteScope`

```ts
deleteScope<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: SystemOptions): Promise<{ more: boolean }>;
```

Delete a scope's memberships, grants and invitations, then the scope. Its audit entries stay until the retention purge. It works in batches of 500 rows.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` ([`SystemOptions`](#systemoptions)), optional.

**Returns:** `Promise<{ more: boolean }>`. While `more` is `true`, call again in a new mutation (schedule one); never loop inside one.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.

**Behaviour:**

- Open grants are closed first (`"scopeDeleted"`). Each call that changed something writes one `scope.deleted` entry with `{ more }` in its metadata.

**See also:** [Inside a signed-in call](../system-changes.md#inside-a-signed-in-call).

## `SystemAccess.redactSubject`

```ts
redactSubject(ctx: MutationCtx | ActionCtx, subject: string, opts?: SystemOptions): Promise<{ more: boolean }>;
```

Erase a subject. It refuses while they own a scope; otherwise it closes and deletes their grants, deletes their memberships and the invitations they accepted, and replaces their subject with a pseudonym in audit entries and actor fields. It works in batches of 500 rows.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `subject` (`string`), required.
- `opts` ([`SystemOptions`](#systemoptions)), optional.

**Returns:** `Promise<{ more: boolean }>`. While `more` is `true`, call again in a new mutation.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `redactSubject needs a subject`: `subject` is blank. The code is `INVALID`.
- `transfer ownership or delete the scope first`: the subject owns a scope. The message names the scopes. The code is `CONFLICT`.

**Behaviour:**

- Each call uses its own pseudonym and writes one `subject.redacted` entry when it changed something.
- `reason` and `metadata` text is not scrubbed. Invitations addressed to the subject's email but never accepted are not found by subject: erase them with [`SystemAccess.redactEmail`](#systemaccessredactemail).

**See also:** [Erasure](../audit-and-erasure.md#erasure).

## `SystemAccess.redactEmail`

```ts
redactEmail(ctx: MutationCtx | ActionCtx, email: string, opts?: SystemOptions): Promise<{ more: boolean }>;
```

Erase an email address. It deletes every invitation addressed to it, in any state, and replaces the address with a pseudonym in those invitations' audit entries (`metadata.target`). It works in batches of 500 invitations.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `email` (`string`), required. Matched trimmed and lowercased, as email-bound invitations store their target. Bearer and hook targets are opaque strings stored as given, matched only if equal to the normalised address.
- `opts` ([`SystemOptions`](#systemoptions)), optional.

**Returns:** `Promise<{ more: boolean }>`. While `more` is `true`, call again in a new mutation.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `redactEmail needs an email`: `email` is blank. The code is `INVALID`.

**Behaviour:**

- Each call uses its own pseudonym and writes one `subject.redacted` entry when it changed something: the pseudonym as `subject`, `{ email: true, more }` in its metadata. The address is never written.
- Memberships and grants the invitations produced stay. Erase the person with [`SystemAccess.redactSubject`](#systemaccessredactsubject).
- Invitations already deleted by `deleteScope` are not found; their entries keep the address.

**See also:** [Erasure](../audit-and-erasure.md#erasure).

## `SystemAccess.purgeAudit`

```ts
purgeAudit(ctx: MutationCtx | ActionCtx, opts: { olderThanMs: number }): Promise<{ deleted: number; more: boolean }>;
```

Retention: delete audit entries older than `olderThanMs`, oldest first, up to 500 per call. It writes no entry of its own.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `opts` (object), required:
  - `olderThanMs` (`number`), required. An age in milliseconds, zero or more. The cut-off is now minus this.

**Returns:** `Promise<{ deleted: number; more: boolean }>`. While `more` is `true`, call again in a new mutation.

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `olderThanMs must be a finite number >= 0`: `olderThanMs` is negative or not finite. The code is `INVALID`.

**See also:** [Retention](../audit-and-erasure.md#retention).

## `SystemAccess.listGrants`

```ts
listGrants<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: { includeClosed?: boolean }): Promise<Grant[]>;
```

The scope's grants, newest first, at most 200, in the admin view: every grant, `hidden` and open `afterClose` ones included.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` (object), optional:
  - `includeClosed` (`boolean`), default `false`. Include closed and expired grants.

**Returns:** `Promise<Grant[]>`; see [`Grant`](grants.md#grant).

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.

**Behaviour:**

- A scope that does not exist is refused with the code `NOT_FOUND`.

**See also:** [Visibility](../grants.md#visibility).

## `SystemAccess.listAudit`

```ts
listAudit<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, paginationOpts: PaginationOptions): Promise<PaginationResult<AuditEntry>>;
```

The scope's audit trail, newest first, a page at a time, in the admin view: every entry.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `paginationOpts` (`PaginationOptions`), required.

**Returns:** `Promise<PaginationResult<AuditEntry>>`; see [`AuditEntry`](audit.md#auditentry).

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.

**See also:** [The audit trail](../audit-and-erasure.md#the-audit-trail).

## `SystemAccess.listAuditForSubject`

```ts
listAuditForSubject(ctx: QueryCtx | MutationCtx | ActionCtx, subject: string, paginationOpts: PaginationOptions): Promise<PaginationResult<AuditEntry>>;
```

Every entry about `subject` across scopes, newest first, a page at a time: for a data subject's access request. It matches the entry's `subject` field, not its actor.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `subject` (`string`), required.
- `paginationOpts` (`PaginationOptions`), required.

**Returns:** `Promise<PaginationResult<AuditEntry>>`; see [`AuditEntry`](audit.md#auditentry).

**Errors:**

- `asSystem refuses to run in a signed-in call`: see [`SystemAccess`](#systemaccess). The code is `FORBIDDEN`.
- `listAuditForSubject needs a subject`: `subject` is blank. The code is `INVALID`.

**See also:** [Erasure](../audit-and-erasure.md#erasure).

## `SystemCtx`

```ts
export type SystemCtx = ChangeCtx & { auth: Auth };
```

The context the system path runs in: a mutation, action or HTTP action. `auth` is needed for the signed-in guard.

## `SystemOptions`

```ts
export type SystemOptions = { metadata?: unknown };
```

App-supplied metadata for a system change's audit entries, stored under `metadata.app`. The reason is the one given to `asSystem`.

## `SystemInvitee`

```ts
export type SystemInvitee = {
  subject: string;
  email?: string;
  /** `true` only for an email your server verified (a provider webhook). */
  emailVerified?: boolean;
};
```

Who a [`SystemAccess.acceptInvitationFor`](#systemaccessacceptinvitationfor) is for, as your app verified them.

## `SystemAcceptCheck`

```ts
export type SystemAcceptCheck = (
  invitee: SystemInvitee,
  invitation: Invitation,
) => boolean | Promise<boolean>;
```

Decides a `"hook"` invitation accepted through the system path. Only `true` lets the invitee accept.
