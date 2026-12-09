import type { Auth, PaginationOptions, PaginationResult } from "convex/server";
import { readIdentity } from "../adapters/identity.js";
import type {
  GrantKindOf,
  KindOf,
  Policy,
  RoleOf,
  ScopeKindDef,
} from "../policy/types.js";
import { accessError } from "../shared/errors.js";
import { sha256Hex } from "../shared/token.js";
import type { Actor, ScopeRef } from "../shared/types.js";
import {
  type AcceptResult,
  type AssignResult,
  type AuditEntry,
  assertRole,
  type ChangeCtx,
  type Core,
  defined,
  type Grant,
  grantSpec,
  type Invitation,
  type InviteOptions,
  invitationTerms,
  mintToken,
  peek,
  resolveScope,
  rolesBelow,
} from "./admin.js";
import type { RunQueryCtx } from "./caller.js";

/** A context the system path runs in: mutation, action or HTTP action. */
export type SystemCtx = ChangeCtx & { auth: Auth };

/** App-supplied metadata for a system change's audit entries. */
export type SystemOptions = { metadata?: unknown };

/** Who a system acceptance is for, as the app verified them. */
export type SystemInvitee = {
  subject: string;
  email?: string;
  /** `true` only for an email your server verified (a provider webhook). */
  emailVerified?: boolean;
};

/** Decides a hook-bound invitation accepted through the system path. */
export type SystemAcceptCheck = (
  invitee: SystemInvitee,
  invitation: Invitation,
) => boolean | Promise<boolean>;

/**
 * Changes with no signed-in caller, from `access.asSystem(name, reason)`
 * [D10]. Every change is audited with actor `{ type: "system", name }` and
 * the reason. Owner invariants still hold: recovery is a transfer, never a
 * removal of the last owner.
 */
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

const blank = (s: unknown) => typeof s !== "string" || s.trim() === "";

/** The system path's methods; see `Access.asSystem`. */
export function systemMethods<Pol extends Policy>(
  core: Core,
  name: string,
  reason: string,
  opts?: { allowSignedIn?: boolean },
): SystemAccess<Pol> {
  if (blank(name) || blank(reason)) {
    throw accessError("INVALID", "asSystem needs a name and a reason");
  }
  const { component, compiled } = core;
  const actor: Actor = { type: "system", name };
  const allowSignedIn = opts?.allowSignedIn === true;
  const ref = (scope: ScopeRef) => ({ kind: scope.kind, scopeId: scope.id });
  const audit = (o?: SystemOptions) =>
    defined({ reason, metadata: o?.metadata });

  /** Refuses inside a signed-in call unless `allowSignedIn` was given. */
  async function guard(ctx: { auth: Auth }) {
    // A throw (an HTTP action without a token) counts as no identity.
    const identity = await readIdentity(ctx.auth);
    if (identity && !allowSignedIn) {
      throw accessError(
        "FORBIDDEN",
        "asSystem refuses to run in a signed-in call; pass { allowSignedIn: true } to opt in",
      );
    }
  }

  async function begin(
    ctx: SystemCtx,
    given: ScopeRef,
  ): Promise<{ scope: ScopeRef; kindDef: ScopeKindDef }> {
    await guard(ctx);
    return resolveScope(compiled, given);
  }

  const methods: SystemAccess<Pol> = {
    async createScope(ctx, given, o) {
      const { scope, kindDef } = await begin(ctx, given);
      const owner = o?.owner;
      // An owned kind has exactly one owner from creation.
      if (kindDef.owner && !owner) {
        throw accessError(
          "INVALID",
          `Scope kind "${scope.kind}" has an owner; pass owner`,
        );
      }
      if (owner) {
        if (blank(owner.subject)) {
          throw accessError("INVALID", "The owner needs a subject");
        }
        assertRole(kindDef, owner.role);
      }
      // One mutation, one scope.created entry, with the first member on it.
      const first = owner ? { subject: owner.subject, role: owner.role } : null;
      return await ctx.runMutation(component.scopes.create, {
        ...ref(scope),
        ...(first
          ? kindDef.owner
            ? { owner: first }
            : { member: first }
          : {}),
        actor,
        ...audit(o),
      });
    },

    async assign(ctx, given, subject, role, o) {
      const { scope, kindDef } = await begin(ctx, given);
      assertRole(kindDef, role);
      return await ctx.runMutation(component.members.assign, {
        ...ref(scope),
        subject,
        role,
        actor,
        ...audit(o),
      });
    },

    async revoke(ctx, given, subject, o) {
      const { scope } = await begin(ctx, given);
      return await ctx.runMutation(component.members.revoke, {
        ...ref(scope),
        subject,
        actor,
        ...audit(o),
      });
    },

    async suspend(ctx, given, subject, o) {
      const { scope } = await begin(ctx, given);
      return await ctx.runMutation(component.members.suspend, {
        ...ref(scope),
        subject,
        actor,
        ...audit(o),
      });
    },

    async resume(ctx, given, subject, o) {
      const { scope } = await begin(ctx, given);
      return await ctx.runMutation(component.members.resume, {
        ...ref(scope),
        subject,
        actor,
        ...audit(o),
      });
    },

    async transferOwnership(ctx, given, to, o) {
      const { scope, kindDef } = await begin(ctx, given);
      if (!kindDef.owner) {
        throw accessError("INVALID", `Scope kind "${scope.kind}" has no owner`);
      }
      return await ctx.runMutation(component.members.transferOwnership, {
        ...ref(scope),
        to,
        actor,
        ...audit(o),
      });
    },

    async invite(ctx, given, o) {
      const { scope, kindDef } = await begin(ctx, given);
      assertRole(kindDef, o.role);
      const { bind, expiresAt } = invitationTerms(o);
      const grant = o.grant ? grantSpec(compiled, o.grant) : undefined;
      const { token, tokenHash } = await mintToken();
      const invitationId = await ctx.runMutation(component.invitations.create, {
        ...ref(scope),
        role: o.role,
        target: o.target,
        bind,
        tokenHash,
        expiresAt,
        actor,
        ...defined({ grant }),
        ...audit(o),
      });
      return { token, invitationId };
    },

    async acceptInvitationFor(ctx, token, invitee, o) {
      await guard(ctx);
      if (blank(invitee?.subject)) {
        throw accessError("INVALID", "acceptInvitationFor needs a subject");
      }
      const inv = await peek(ctx, core, token);
      if (!inv) throw accessError("NOT_FOUND", "Invitation not found");
      if (!Object.hasOwn(compiled.policy.scopes, inv.kind)) {
        throw accessError("FORBIDDEN", "Not allowed");
      }
      if (inv.bind === "hook") {
        const check = o?.acceptCheck;
        if (!check || (await check({ ...invitee }, inv)) !== true) {
          throw accessError("FORBIDDEN", "Not allowed");
        }
      }
      return await ctx.runMutation(component.invitations.accept, {
        tokenHash: await sha256Hex(token),
        subject: invitee.subject,
        replaceIfBelow: rolesBelow(compiled.policy.scopes[inv.kind], inv.role),
        actor,
        ...defined({
          email: invitee.email,
          emailVerified: invitee.emailVerified,
        }),
        ...audit(o),
      });
    },

    async openGrant(ctx, given, o) {
      const { scope, kindDef } = await begin(ctx, given);
      if (blank(o?.subject)) {
        throw accessError("INVALID", "A grant needs a subject");
      }
      assertRole(kindDef, o.role);
      const spec = grantSpec(compiled, {
        kind: o.kind,
        reason,
        durationMs: o.durationMs,
      });
      return await ctx.runMutation(component.grants.open, {
        ...ref(scope),
        subject: o.subject,
        role: o.role,
        grantKind: spec.grantKind,
        reason,
        visibility: spec.visibility,
        expiresAt: Date.now() + spec.durationMs,
        actor,
        ...defined({ metadata: o.metadata }),
      });
    },

    async closeGrant(ctx, given, grantId, o) {
      const { scope } = await begin(ctx, given);
      const grant = await ctx.runQuery(component.grants.get, { grantId });
      if (!grant || grant.kind !== scope.kind || grant.scopeId !== scope.id) {
        throw accessError("NOT_FOUND", "Grant not found");
      }
      return await ctx.runMutation(component.grants.close, {
        grantId,
        actor,
        ...audit(o),
      });
    },

    async deleteScope(ctx, given, o) {
      const { scope } = await begin(ctx, given);
      return await ctx.runMutation(component.scopes.remove, {
        ...ref(scope),
        actor,
        ...audit(o),
      });
    },

    async redactSubject(ctx, subject, o) {
      await guard(ctx);
      if (blank(subject)) {
        throw accessError("INVALID", "redactSubject needs a subject");
      }
      return await ctx.runMutation(component.audit.redactSubject, {
        subject,
        actor,
        ...audit(o),
      });
    },

    async redactEmail(ctx, email, o) {
      await guard(ctx);
      if (blank(email)) {
        throw accessError("INVALID", "redactEmail needs an email");
      }
      return await ctx.runMutation(component.audit.redactEmail, {
        email,
        actor,
        ...audit(o),
      });
    },

    async purgeAudit(ctx, o) {
      await guard(ctx);
      return await ctx.runMutation(component.audit.purge, {
        olderThanMs: o?.olderThanMs,
      });
    },

    async listGrants(ctx, given, o) {
      await guard(ctx);
      const { scope } = resolveScope(compiled, given);
      return await ctx.runQuery(component.grants.list, {
        ...ref(scope),
        view: "admin",
        includeClosed: o?.includeClosed ?? false,
      });
    },

    async listAudit(ctx, given, paginationOpts) {
      await guard(ctx);
      const { scope } = resolveScope(compiled, given);
      return (await ctx.runQuery(component.audit.list, {
        ...ref(scope),
        view: "admin",
        paginationOpts,
      })) as PaginationResult<AuditEntry>;
    },

    async listAuditForSubject(ctx, subject, paginationOpts) {
      await guard(ctx);
      if (blank(subject)) {
        throw accessError("INVALID", "listAuditForSubject needs a subject");
      }
      return (await ctx.runQuery(component.audit.listForSubject, {
        subject,
        paginationOpts,
      })) as PaginationResult<AuditEntry>;
    },
  };
  return methods;
}
