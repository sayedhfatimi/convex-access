# Grants

Open, close and list time-limited grants. Every method here is on `Access`; build it as described in [Access client](access-client.md#defineaccess). Grant kinds are declared in the policy ([`GrantKindDef`](policy.md#grantkinddef)). The topic page is [Grants](../grants.md).

## `openGrant`

```ts
openGrant<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, opts: GrantOptions<Pol, NoInfer<K>>): Promise<string>;
```

Give a subject a role in the scope for a while. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` ([`GrantOptions<Pol, K>`](#grantoptions)), required:
  - `subject` (`string`), required. Who holds the grant. Not the caller.
  - `role` (`RoleOf<Pol, K>`), required. The role the grant gives.
  - `kind` (`GrantKindOf<Pol>`), required. A grant kind of the policy.
  - `reason` (`string`), required. Not blank. Stored on the grant and its entries.
  - `durationMs` (`number`), required. More than zero and at most the kind's `maxDurationMs`.
  - `metadata` (`unknown`), optional. Any JSON, stored on the audit entry under `metadata.app`.

**Returns:** `Promise<string>`, the grant's id.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller lacks the grants permission (`grants.open` by default), or `role` is above their ceiling. The code is `FORBIDDEN`.
- `You can't change your own membership; use leave`: `subject` is the caller. The code is `FORBIDDEN`.
- `Unknown role`: `role` is not a role of the kind. The code is `INVALID`.
- `Unknown grant kind`: `kind` is not in the policy. The code is `INVALID`.
- `A grant needs a reason`: `reason` is blank. The code is `INVALID`.
- `A grant needs a positive duration`: `durationMs` is not more than zero. The code is `INVALID`.
- `grant lasts at most`: `durationMs` is over the kind's maximum. The code is `INVALID`.

**Behaviour:**

- Writes `grant.opened`, with the grant kind's visibility. At `expiresAt` a scheduled job closes the grant and writes `grant.expired`; checks deny it from `expiresAt` onwards either way.
- The holder must sign in with an issuer the grant kind accepts for the grant to count.

**See also:** [Grants](../grants.md), [`SystemAccess.openGrant`](system.md#systemaccessopengrant).

## `closeGrant`

```ts
closeGrant<K extends KindOf<Pol>>(ctx: MutationCtx | ActionCtx, scope: ScopeRef<K>, grantId: string, opts?: ChangeOptions): Promise<null>;
```

End a grant early. Its holder may, or anyone with the grants permission and the grant's role within their ceiling. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required. The grant's scope.
- `grantId` (`string`), required.
- `opts` ([`ChangeOptions`](members.md#changeoptions)), optional.

**Returns:** `Promise<null>`.

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Grant not found`: there is no such grant in this scope. The code is `NOT_FOUND`.
- `Not allowed`: the caller is not the holder (signed in with an issuer the grant kind accepts) and lacks the grants permission, or the grant's role is above their ceiling. The code is `FORBIDDEN`.

**Behaviour:**

- Writes `grant.closed`. Closing a grant that is already closed or expired writes nothing.

## `noteGrantSession`

```ts
noteGrantSession(ctx: MutationCtx | ActionCtx, result: CheckResult): Promise<boolean>;
```

Record that a grant holder acted in a session. When `result.via` is `"grant"`, it marks the caller's session on the grant and, the first time for that session, writes one `grant.sessionOpened` entry. It works from a mutation or an action.

**Parameters:**

- `ctx` (`MutationCtx | ActionCtx`), required.
- `result` ([`CheckResult`](checks.md#checkresult)), required. What [`require`](checks.md#require) returned.

**Returns:** `Promise<boolean>`: `true` when a new session was recorded. `false` when access did not come from a grant, the session was already recorded, or the grant is closed or expired.

**Behaviour:**

- The session is the caller's `sessionId`, or `"no-session"` when the adapter found none; then a grant gets one session entry in all.
- Queries can't write, so call it from a mutation the client fires when the holder first acts.

**See also:** [Tag your own log](../grants.md#tag-your-own-log).

## `listGrants`

```ts
listGrants<K extends KindOf<Pol>>(ctx: QueryCtx | MutationCtx | ActionCtx, scope: ScopeRef<K>, opts?: { includeClosed?: boolean }): Promise<Grant[]>;
```

The scope's grants, newest first, at most 200. It works from a query, mutation or action.

**Parameters:**

- `ctx` (`QueryCtx | MutationCtx | ActionCtx`), required.
- `scope` ([`ScopeRef<K>`](access-client.md#scoperef)), required.
- `opts` (object), optional:
  - `includeClosed` (`boolean`), default `false`. Also list closed and expired grants.

**Returns:** `Promise<Grant[]>`; see [`Grant`](#grant).

**Errors:**

- `Sign in to continue`: no caller. The code is `UNAUTHENTICATED`.
- `Not allowed`: the caller neither holds the grants permission nor owns the scope. The code is `FORBIDDEN`.

**Behaviour:**

- The view depends on where the caller's access comes from, not on the permission. Through staff reach, or through a grant whose grant kind declares `issuers` and the scope kind accepts none of them (the platform side), the caller sees every grant: the admin view.
- Through anything else (the scope side: a membership role, the owner flag, a baseline, or a grant of a kind without its own `issuers` or with an issuer the scope kind accepts), the caller gets the owner view: grants of `"hidden"` kinds never appear, and grants of `"afterClose"` kinds appear only once closed. The owner gets the owner view even without the grants permission.
- The deciding source is the one `require` would report: the caller's own sources first, reach only when none passes.
- The owner view is filtered after the 200 rows are read, so it can hold fewer.
- [`SystemAccess.listGrants`](system.md#systemaccesslistgrants) lists the admin view from server code.

**See also:** [Visibility](../grants.md#visibility).

## `Grant`

```ts
export type Grant = FunctionReturnType<ComponentApi["grants"]["list"]>[number];
```

A grant as [`listGrants`](#listgrants) returns it: `grantId`, `kind`, `scopeId`, `subject`, `role`, `grantKind`, `reason`, `visibility`, `openedBy` (an [`Actor`](audit.md#actor)), `openedAt`, `expiresAt`, `sessionKeys` (the sessions [`noteGrantSession`](#notegrantsession) recorded, at most the last 100), `invitationId` when an accepted invitation opened it (the invitation may since have been erased by `redactEmail`), and once closed `closedAt`, `closedBy` and `closeReason` (`"revoked"`, `"expired"`, `"scopeDeleted"` or `"redacted"`).

## `GrantOptions`

```ts
export type GrantOptions<Pol extends Policy, K extends KindOf<Pol>> = {
  subject: string;
  role: RoleOf<Pol, K>;
  kind: GrantKindOf<Pol>;
  reason: string;
  /** At most the grant kind's `maxDurationMs`. */
  durationMs: number;
  metadata?: unknown;
};
```

The options of [`openGrant`](#opengrant). Each field is documented there.

## `GrantVisibility`

```ts
export type GrantVisibility = "visible" | "afterClose" | "hidden";
```

What a grant kind shows the scope's owner: `"visible"` at once, `"afterClose"` once closed, or `"hidden"` never.
