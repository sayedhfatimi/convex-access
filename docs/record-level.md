# Record-level rules

This page explains `withAccessRules`: rules about rows ("only the author edits this post"), over convex-helpers' row-level security.

## Rules on your tables

Roles and permissions answer "may this person do this, here?". Record-level rules answer "may they see or change this row?". They run in your app, where they can read your tables; the component never reads app data.

`withAccessRules(ctx, access, rules)` returns `ctx` with `db` replaced by a guarded reader (in a query) or writer (in a mutation). Your rules get `who`, the caller resolved once for the call:

```ts
/** Who sees and edits which project. Tables without a rule are denied. */
const projectRules = (
  who: Who<typeof access.policy>,
): Rules<unknown, DataModel> => {
  const org = (orgId: string) => access.scope("org", orgId);
  return {
    projects: {
      read: async (_ctx, project) =>
        await who.can(org(project.orgId), "projects.read"),
      insert: async (_ctx, project) =>
        project.ownerId === who.subject &&
        (await who.can(org(project.orgId), "projects.write")),
      // Editors change their own projects; admins change any.
      modify: async (_ctx, project) =>
        (project.ownerId === who.subject &&
          (await who.can(org(project.orgId), "projects.write"))) ||
        (await who.can(org(project.orgId), { atLeast: "admin" })),
    },
  };
};

/** Every project the caller may read, across orgs. */
export const visibleProjects = query({
  args: {},
  handler: async (ctx) => {
    const { db } = await withAccessRules(ctx, access, projectRules);
    return await db.query("projects").collect();
  },
});

/**
 * Rename through the guarded `db`: the `modify` rule decides, on the stored
 * row. Only the name comes from args, never `orgId` or `ownerId`.
 */
export const renameWithRules = mutation({
  args: { projectId: v.id("projects"), name: v.string() },
  handler: async (ctx, { projectId, name }) => {
    const { db } = await withAccessRules(ctx, access, projectRules);
    await db.patch(projectId, { name });
    return null;
  },
});
```

`who` has three things:

- `caller`: the request's caller, or `null`.
- `subject`: the caller's subject, or `null`.
- `can(scope, check)`: whether the caller passes a permission or `{ atLeast: role }` in a scope. It is memoised per scope and check for the call, so a rule run for every row costs one lookup per distinct scope.

Build rules from `who`, never from request arguments.

## Deny by default, per operation

Each table's rule has up to three parts:

- `read`: which rows `get` and `query` return. A hidden row looks missing.
- `insert`: which new rows may be inserted.
- `modify`: which rows `patch`, `replace` and `delete` may change. They also need `read`.

The default is deny, unlike convex-helpers (allow), and it applies to each part on its own. A table with no rule reads as empty and refuses every write. A table with a `read` rule but no `insert` rule refuses inserts. Pass `{ defaultPolicy: "allow" }` as the fourth argument to let tables without a rule through.

Rules receive the unguarded `ctx`, so a rule's own reads are not filtered.

Only an exact `"allow"` opts out. Any other value, missing or misspelt, is deny.

## `modify` sees the stored row

The `modify` rule sees the document as it is stored, not the patch. It can't tell what a `patch` or `replace` will write. So never let request arguments choose ownership or tenant fields (an author, an owner, an org id): take them from the caller, as `createProject` takes `ownerId` from `require`, and patch only fields the caller may set, as `renameWithRules` does.

## Next steps

- [Record-level reference](reference/record-level.md#withaccessrules).
