# Members

Create scopes, change who is in them, and list them. Every method here is on `Access`; build it as described in [Access client](access-client.md#defineaccess). Each change resolves the caller, checks the kind's admin permission and the [ceiling](../scopes-and-roles.md#the-ceiling), and writes one audit entry with the caller as actor. For changes with no caller, see [System path](system.md).

## `createScope`

```ts
createScope<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: { ownerRole: NoInfer<RoleOf<Pol, K>> } & ChangeOptions): Promise<null>;
```

Create a scope with the caller in it: as owner of an owned kind, or as a member with `ownerRole` otherwise. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required. The new scope.
- `opts` (object), required:
  - `ownerRole` (`RoleOf<Pol, K>`), required. The caller's role in the new scope.
  - `reason` (`string`), optional. Stored on the audit entry.
  - `metadata` (`unknown`), optional. Any JSON, stored on the audit entry under `metadata.app`.

**Returns:** `Promise<null>`.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `A singleton scope is created by the system path`: the kind is a singleton. The code is `FORBIDDEN`.
- `Not allowed`: the kind does not accept the caller's issuer. The code is `FORBIDDEN`.
- `Unknown role`: `ownerRole` is not a role of the kind. The code is `INVALID`.

**Behaviour:**

- A scope that already exists is refused with the code `CONFLICT`.
- One mutation writes the scope, the caller's membership and one `scope.created` entry naming them.
- No permission is needed: any caller the kind accepts may create a scope. Gate it in your own code if creating scopes should be limited.

**See also:** [Ownership](../ownership.md), [`SystemAccess.createScope`](system.md#systemaccesscreatescope).

## `assign`

```ts
assign<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, role: NoInfer<RoleOf<Pol, K>>, opts?: ChangeOptions): Promise<AssignResult>;
```

Give a subject a role in the scope: add them as a member, or change their role. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `subject` (`string`), required. Who gets the role. Not the caller.
- `role` (`RoleOf<Pol, K>`), required. The new role.
- `opts` ([`ChangeOptions`](#changeoptions)), optional.

**Returns:** `Promise<AssignResult>`: `"assigned"` (a new member), `"changed"` (a new role) or `"unchanged"` (they already held it; no audit entry).

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller lacks the manage permission (`members.manage` by default), or the new role or the target's current role is above the caller's ceiling, or the target is the owner. The code is `FORBIDDEN`.
- `You can't change your own membership; use leave`: `subject` is the caller. The code is `FORBIDDEN`.
- `Unknown role`: `role` is not a role of the kind. The code is `INVALID`.

**Behaviour:**

- A scope that does not exist is refused with the code `NOT_FOUND`.
- The entry is `member.assigned` or `member.roleChanged`. Its actor is the caller, as `{ type: "reach", ... }` when only [staff reach](../staff-reach.md) allowed the change.

**See also:** [Scopes and roles](../scopes-and-roles.md).

## `revoke`

```ts
revoke<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: ChangeOptions): Promise<null>;
```

Remove a member. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `subject` (`string`), required. The member to remove.
- `opts` ([`ChangeOptions`](#changeoptions)), optional.

**Returns:** `Promise<null>`.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller lacks the manage permission, the member's role is above the caller's ceiling, or the member is the owner. The code is `FORBIDDEN`.
- `You can't change your own membership; use leave`: `subject` is the caller. The code is `FORBIDDEN`.
- `is not a member of this scope`: `subject` holds no membership here. The code is `NOT_FOUND`.

**Behaviour:**

- Writes `member.revoked`. Grants the subject holds in the scope are not touched; close them with [`closeGrant`](grants.md#closegrant).

## `suspend`

```ts
suspend<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: ChangeOptions): Promise<null>;
```

Suspend a member: they keep their row and fail every check in the scope until resumed. It works from a mutation or an action.

**Parameters:** as [`revoke`](#revoke).

**Returns:** `Promise<null>`.

**Errors:** as [`revoke`](#revoke).

- `Not allowed`: as for `revoke`; the owner can't be suspended. The code is `FORBIDDEN`.

**Behaviour:**

- Writes `member.suspended`. A suspended member can't accept an invitation to the same scope.

## `resume`

```ts
resume<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, subject: string, opts?: ChangeOptions): Promise<null>;
```

Lift a suspension. It works from a mutation or an action.

**Parameters:** as [`revoke`](#revoke).

**Returns:** `Promise<null>`.

**Errors:** as [`revoke`](#revoke).

- `Not allowed`: as for `revoke`. The code is `FORBIDDEN`.

**Behaviour:**

- Writes `member.resumed`.

## `leave`

```ts
leave<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: ChangeOptions): Promise<null>;
```

The caller leaves the scope. It works from a mutation or an action. No permission is needed.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` ([`ChangeOptions`](#changeoptions)), optional.

**Returns:** `Promise<null>`.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the kind does not accept the caller's issuer. The code is `FORBIDDEN`.
- `You are not a member of this scope`: the caller holds no membership here. The code is `NOT_FOUND`.
- `transfer ownership first`: the caller is the owner. The code is `CONFLICT`.

**Behaviour:**

- Writes `member.left`.

## `transferOwnership`

```ts
transferOwnership<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, to: string, opts?: { freshWithin?: number } & ChangeOptions): Promise<null>;
```

Move the owner flag to another member. Owner only; staff reach never can. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required. A scope of an owned kind.
- `to` (`string`), required. The new owner: a member who is not suspended.
- `opts` (object), optional:
  - `freshWithin` (`number`), optional. The owner's `verifiedAt` must be at most this many milliseconds old.
  - `reason` (`string`), optional. As in [`ChangeOptions`](#changeoptions).
  - `metadata` (`unknown`), optional. As in [`ChangeOptions`](#changeoptions).

**Returns:** `Promise<null>`.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `" has no owner`: the kind is not owned. The message reads `Scope kind "<kind>" has no owner`. The code is `INVALID`.
- `Not allowed`: the caller is not the owner. The code is `FORBIDDEN`.
- `Verify your sign-in again to continue`: `freshWithin` is set and the owner's `verifiedAt` is missing, older, not a finite number, or more than a minute in the future (the same rule as [`require`](checks.md#require)). The code is `REVERIFY`.
- `is not a member of`: `to` is not a member. The code is `CONFLICT`.
- `is suspended and cannot own`: `to` is suspended. The code is `CONFLICT`.

**Behaviour:**

- Both people keep their roles; only the flag moves. Writes `owner.transferred`.
- `to` must not already be the owner (`CONFLICT`).

**See also:** [Ownership](../ownership.md), [`SystemAccess.transferOwnership`](system.md#systemaccesstransferownership).

## `listMembers`

```ts
listMembers<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, paginationOpts: PaginationOptions): Promise<PaginationResult<Member>>;
```

The scope's members, a page at a time. It works from a query, mutation or action.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `paginationOpts` (`PaginationOptions`), required. From `paginationOptsValidator` in your function's args.

**Returns:** `Promise<PaginationResult<Member>>`; see [`Member`](#member).

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller lacks the read permission (`members.read` by default). The code is `FORBIDDEN`.

## `myScopes`

```ts
myScopes(ctx: QueryCtx | MutationCtx | ActionCtx, kind?: KindOf<Pol>): Promise<MyScope[]>;
```

The scopes the caller is a member of, at most 200, optionally of one kind. It works from a query, mutation or action.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `kind` (`KindOf<Pol>`), optional. Only scopes of this kind.

**Returns:** `Promise<MyScope[]>`; see [`MyScope`](#myscope). Only kinds that accept the caller's issuer are listed, so a staff sign-in never sees a customer's memberships with the same subject. Suspended memberships are listed, with `suspended: true`. Grants are not listed.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Unknown scope kind`: `kind` is not in the policy. The code is `INVALID`.

## `myGrants`

```ts
myGrants(ctx: QueryCtx | MutationCtx | ActionCtx, kind?: KindOf<Pol>): Promise<MyGrant[]>;
```

The caller's own open grants, at most 200, optionally in scopes of one kind. It works from a query, mutation or action, and needs no permission. A grant's [visibility](../grants.md#visibility) governs what the scope's side sees, never the holder: a `hidden` grant is listed to the person holding it.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `kind` (`KindOf<Pol>`), optional. Only grants in scopes of this kind.

**Returns:** `Promise<MyGrant[]>`; see [`MyGrant`](#mygrant). Closed and expired grants are left out, and so are grants whose grant kind doesn't accept the caller's issuer, grant kinds the policy doesn't declare, and roles the scope kind doesn't declare. A grant in a scope where the caller's membership is suspended is listed, with `suspended: true`.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Unknown scope kind`: `kind` is not in the policy. The code is `INVALID`.

## `AdminMethods`

```ts
export type AdminMethods<Pol extends Policy, Q, M> = {
  /**
   * Create a scope with the caller in it: as owner (an owned kind) or as a
   * member with `ownerRole`, in one change with one `scope.created` entry.
   * The caller's issuer must be one the kind accepts. Singleton kinds are
   * created by the system path only.
   */
  createScope<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    opts: { ownerRole: NoInfer<RoleOf<Pol, K>> } & ChangeOptions,
  ): Promise<null>;
  /** Give `subject` `role` (manage permission; both the new and the current role within the ceiling). */
  assign<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    subject: string,
    role: NoInfer<RoleOf<Pol, K>>,
    opts?: ChangeOptions,
  ): Promise<AssignResult>;
  /** Remove a member (manage permission; their role within the ceiling; never the owner). */
  revoke<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    subject: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /** Suspend a member: they fail every check and keep the row. [D7] */
  suspend<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    subject: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /** Lift a suspension. [D7] */
  resume<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    subject: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /** The caller leaves the scope. The owner can't: transfer ownership first. */
  leave<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    opts?: ChangeOptions,
  ): Promise<null>;
  /**
   * Move the owner flag to member `to`. Owner only (reach never can); with
   * `freshWithin`, the owner's sign-in must be that recent (`REVERIFY`).
   */
  transferOwnership<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    to: string,
    opts?: { freshWithin?: number } & ChangeOptions,
  ): Promise<null>;
  /**
   * Invite someone (invite permission; the role within the ceiling; a
   * `grant` also needs the grants permission). Returns the raw token once:
   * only its SHA-256 hash is stored, so send it now. [D4]
   */
  invite<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    opts: InviteOptions<Pol, NoInfer<K>>,
  ): Promise<{ token: string; invitationId: string }>;
  /** What an invitation token is for; `null` when there is none. Needs no caller. */
  peekInvitation(ctx: Q, token: string): Promise<Invitation | null>;
  /**
   * Accept an invitation as the caller. The caller's issuer must be one the
   * scope kind accepts (a membership) or the grant kind accepts (a grant)
   * [D1]. `bind: "email"` needs the caller's verified email to match;
   * `bind: "hook"` needs `acceptCheck` to return true. Nobody accepts an
   * invitation they created (`FORBIDDEN`).
   */
  acceptInvitation(
    ctx: M,
    token: string,
    opts?: { acceptCheck?: AcceptCheck } & ChangeOptions,
  ): Promise<AcceptResult>;
  /**
   * Revoke an open invitation of this scope: the invite permission with the
   * invited role within the ceiling; a grant invitation also needs the
   * grants permission.
   */
  revokeInvitation<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    invitationId: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /** Open a time-limited grant (grants permission; the role within the ceiling). Returns its id. */
  openGrant<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    opts: GrantOptions<Pol, NoInfer<K>>,
  ): Promise<string>;
  /** Close a grant of this scope: its own subject may, or a holder of the grants permission. */
  closeGrant<K extends KindOf<Pol>>(
    ctx: M,
    scope: ScopeRef<K>,
    grantId: string,
    opts?: ChangeOptions,
  ): Promise<null>;
  /**
   * Records a grant session: when `result.via === "grant"`, marks the
   * caller's session (`sessionId`, or `"no-session"`) on the grant, writing
   * one `grant.sessionOpened` entry the first time. Call it from a mutation
   * the client fires when a grant holder first acts. Returns whether a new
   * session was recorded.
   */
  noteGrantSession(ctx: RunMutationCtx, result: CheckResult): Promise<boolean>;
  /** Members of the scope (read permission). */
  listMembers<K extends KindOf<Pol>>(
    ctx: Q,
    scope: ScopeRef<K>,
    paginationOpts: PaginationOptions,
  ): Promise<PaginationResult<Member>>;
  /**
   * Invitations of the scope, newest first, at most 200 (invite permission).
   * The same sides as `listGrants`: the scope side doesn't see invitations
   * carrying a `hidden` grant, nor an `afterClose` one until its grant closes.
   */
  listInvitations<K extends KindOf<Pol>>(
    ctx: Q,
    scope: ScopeRef<K>,
    opts?: { state?: Invitation["state"] },
  ): Promise<Invitation[]>;
  /**
   * Grants of the scope, newest first, at most 200 (grants permission). The
   * view depends on the side the caller's access comes from: through staff
   * reach, or a grant whose kind declares `issuers` the scope kind doesn't
   * accept (the platform side), every grant; through anything else (the
   * scope side), the owner view, which hides `hidden` grants and
   * `afterClose` ones still open. The owner always gets the owner view, even
   * without the permission.
   */
  listGrants<K extends KindOf<Pol>>(
    ctx: Q,
    scope: ScopeRef<K>,
    opts?: { includeClosed?: boolean },
  ): Promise<Grant[]>;
  /** The scope's audit trail, newest first, with the same owner/admin views as `listGrants`. */
  listAudit<K extends KindOf<Pol>>(
    ctx: Q,
    scope: ScopeRef<K>,
    paginationOpts: PaginationOptions,
  ): Promise<PaginationResult<AuditEntry>>;
  /** The caller's memberships (at most 200), in kinds that accept the caller's issuer. */
  myScopes(ctx: Q, kind?: KindOf<Pol>): Promise<MyScope[]>;
  /**
   * The caller's own open, unexpired grants (at most 200), whatever their
   * visibility, in kinds the policy declares, whose grant kind accepts the
   * caller's issuer.
   */
  myGrants(ctx: Q, kind?: KindOf<Pol>): Promise<MyGrant[]>;
};
```

Every change and list method of `Access`, and of [`withCaller`](checks.md#withcaller)'s result. `Q` is the context the lists take and `M` the one changes take. Each method is documented on its own: [Members](#createscope), [Invitations](invitations.md#invite), [Grants](grants.md#opengrant) and [Audit](audit.md#listaudit).

## `ChangeOptions`

```ts
export type ChangeOptions = {
  /** Why; stored on the audit entry. */
  reason?: string;
  /** Any JSON; stored on the audit entry under `metadata.app`. */
  metadata?: unknown;
};
```

What every change accepts besides its own arguments. Keep personal data out of both: [erasure](../audit-and-erasure.md#erasure) does not scrub them.

## `ChangeCtx`

```ts
export type ChangeCtx = RunQueryCtx & RunMutationCtx;
```

The context a change made through [`withCaller`](checks.md#withcaller) takes: `runQuery` and `runMutation`. On `Access` itself, changes also need `auth`.

## `RunMutationCtx`

```ts
export type RunMutationCtx = Pick<
  GenericActionCtx<GenericDataModel>,
  "runMutation"
>;
```

A context that can run mutations: a mutation, action or HTTP action. [`noteGrantSession`](grants.md#notegrantsession) takes it.

## `AssignResult`

```ts
export type AssignResult = "assigned" | "changed" | "unchanged";
```

What [`assign`](#assign) and [`SystemAccess.assign`](system.md#systemaccessassign) return.

## `Member`

```ts
export type Member = NonNullable<
  FunctionReturnType<ComponentApi["members"]["get"]>
>;
```

A member as [`listMembers`](#listmembers) returns them: `subject`, `role`, `isOwner`, `suspended`, `grantedBy` (the [`Actor`](audit.md#actor) who added them), `createdAt`, `updatedAt`, and `invitationId` when an accepted invitation gave them their current role (the invitation may since have been erased by `redactEmail`).

## `MyScope`

```ts
export type MyScope = FunctionReturnType<
  ComponentApi["members"]["ofSubject"]
>[number];
```

A scope the caller belongs to, from [`myScopes`](#myscopes): `kind`, `scopeId`, `role`, `isOwner` and `suspended`.

## `MyGrant`

```ts
export type MyGrant = FunctionReturnType<
  ComponentApi["grants"]["ofSubject"]
>[number];
```

One of the caller's own grants, from [`myGrants`](#mygrants): `grantId`, `kind`, `scopeId`, `role`, `grantKind`, `reason`, `expiresAt` (ms since the epoch) and `suspended` (whether the caller's membership in that scope is suspended).
