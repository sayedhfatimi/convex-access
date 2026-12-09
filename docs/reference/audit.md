# Audit

Read a scope's audit trail, and the types of its entries. The method is on `Access`; build it as described in [Access client](access-client.md#defineaccess). Retention and erasure are on the system path: [`SystemAccess.purgeAudit`](system.md#systemaccesspurgeaudit) and [`SystemAccess.redactSubject`](system.md#systemaccessredactsubject). The topic page is [Audit and erasure](../audit-and-erasure.md).

## `listAudit`

```ts
listAudit<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, paginationOpts: PaginationOptions): Promise<PaginationResult<AuditEntry>>;
```

The scope's audit entries, newest first, a page at a time. It works from a query, mutation or action.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `paginationOpts` (`PaginationOptions`), required.

**Returns:** `Promise<PaginationResult<AuditEntry>>`; see [`AuditEntry`](#auditentry).

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller neither holds the audit permission (`audit.read` by default) nor owns the scope. The code is `FORBIDDEN`.

**Behaviour:**

- The view depends on where the caller's access comes from, as for [`listGrants`](grants.md#listgrants). Through staff reach, or a grant whose kind declares `issuers` the scope kind doesn't accept, the caller sees every entry.
- Through anything else, the caller gets the owner view: entries about grants of `"hidden"` kinds never appear, and entries about grants of `"afterClose"` kinds appear only once the grant is closed. So do changes made by someone acting through such a grant. The owner gets the owner view even without the audit permission.
- [`SystemAccess.listAudit`](system.md#systemaccesslistaudit) and [`SystemAccess.listAuditForSubject`](system.md#systemaccesslistauditforsubject) list the admin view from server code.
- In the owner view, hidden entries are removed after the page is read, so **a page can be short or empty while more remain**. Keep paging until `isDone` is `true`.
- Only entries written since the scope was created are listed, so a scope created again with an old id does not show the old scope's trail.

**See also:** [Audit and erasure](../audit-and-erasure.md).

## `AuditEntry`

```ts
export type AuditEntry = {
  _id: string;
  _creationTime: number;
  at: number;
  actor: Actor;
  actorSubject?: string;
  action: AuditAction;
  kind: string;
  scopeId: string;
  subject?: string;
  relatedSubject?: string;
  role?: string;
  grantId?: string;
  invitationId?: string;
  grantVisibility?: GrantVisibility;
  /** The grant the actor made the change through, when there was one. */
  actingGrantId?: string;
  actingGrantVisibility?: GrantVisibility;
  reason?: string;
  // biome-ignore lint/suspicious/noExplicitAny: app-supplied JSON
  metadata?: any;
};
```

One audit entry.

- `at`: when, in epoch milliseconds.
- `actor`: who acted; see [`Actor`](#actor). `actorSubject` is the actor's subject, for indexing.
- `action`: what happened; see [`AuditAction`](#auditaction).
- `kind`, `scopeId`: the scope.
- `subject`, `role`: whom the change was about, and the role involved. `relatedSubject` is the other party where there is one, such as the previous owner on a transfer.
- `grantId`, `invitationId`, `grantVisibility`: set on grant and invitation entries.
- `actingGrantId`, `actingGrantVisibility`: set on a change made by someone acting through a grant (an entry with no grant of its own also takes it as its `grantId` and `grantVisibility`). The owner view hides the entry while either its own grant or the acting grant would be hidden, so an entry tied to two `afterClose` grants appears only once both are closed. When a change needed two decisions through different grants (an invitation carrying a grant), the strictest visibility is stored; two different `afterClose` grants count as `"hidden"`.
- `reason`: the reason given with the change.
- `metadata`: the component's own fields (such as an invitation's `target` or a batch's `more`), and your `metadata` under `metadata.app`.

## `AuditAction`

```ts
export type AuditAction =
  | "scope.created"
  | "scope.deleted"
  | "member.assigned"
  | "member.roleChanged"
  | "member.revoked"
  | "member.left"
  | "member.suspended"
  | "member.resumed"
  | "owner.transferred"
  | "invitation.created"
  | "invitation.revoked"
  | "invitation.accepted"
  | "grant.opened"
  | "grant.closed"
  | "grant.expired"
  | "grant.sessionOpened"
  | "subject.redacted";
```

Every action the audit trail records. `grant.sessionOpened` comes from [`noteGrantSession`](grants.md#notegrantsession); `subject.redacted` from [`SystemAccess.redactSubject`](system.md#systemaccessredactsubject).

## `Actor`

```ts
export type Actor =
  | { type: "user"; subject: string; issuer: string; role?: string }
  | { type: "reach"; subject: string; issuer: string; platformRole: string }
  | { type: "system"; name: string };
```

Who performed a change:

- `"user"`: a signed-in caller (or a [`withCaller`](checks.md#withcaller) caller), with the role they acted from.
- `"reach"`: a staff member acting through [staff reach](../staff-reach.md), with their platform role.
- `"system"`: [the system path](system.md#assystem), with the name given to `asSystem`. Grant expiry is `{ type: "system", name: "expiry" }` and session entries `{ type: "system", name: "session" }`.
