# Errors

What the client throws, and how to read it. From `@sayedhfatimi/convex-access`.

Every refusal an app might act on is a `ConvexError` whose `data` is `{ code, message }`. On the client, read `error.data.code`. A mistake in the policy or the configuration is a plain `Error`, thrown when the module loads.

## `ACCESS_ERROR_CODES`

```ts
/** Every code an access error carries in `error.data.code`. */
export const ACCESS_ERROR_CODES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "REVERIFY",
  "NOT_FOUND",
  "CONFLICT",
  "INVALID",
] as const satisfies readonly AccessErrorCode[];
```

Every code an access error carries:

- `UNAUTHENTICATED`: no caller. Send the user to sign in.
- `FORBIDDEN`: the caller may not do this. A check's message is always `Not allowed`.
- `REVERIFY`: a `freshWithin` check was not met. Ask the user to re-verify or sign in again.
- `NOT_FOUND`: the member, invitation, grant or scope does not exist.
- `CONFLICT`: the change breaks an invariant: the scope exists, the owner can't be removed, the invitation is no longer open.
- `INVALID`: a bad argument: an unknown kind, role or grant kind, a blank reason, a duration out of range.

## `AccessErrorCode`

```ts
export type AccessErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "REVERIFY"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID";
```

The type of `error.data.code`.

## `accessError`

```ts
export function accessError(
  code: AccessErrorCode,
  message: string,
): ConvexError<{ code: AccessErrorCode; message: string }> {
```

Build an error in the same shape, for your own wrappers. It needs no `ctx`.

**Parameters:**

- `code` ([`AccessErrorCode`](#accesserrorcode)), required.
- `message` (`string`), required.

**Returns:** a `ConvexError<{ code, message }>` to throw.
