/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    audit: {
      list: FunctionReference<
        "query",
        "internal",
        {
          kind: string;
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          scopeId: string;
          view: "owner" | "admin";
        },
        any,
        Name
      >;
      listForSubject: FunctionReference<
        "query",
        "internal",
        {
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          subject: string;
        },
        any,
        Name
      >;
      purge: FunctionReference<
        "mutation",
        "internal",
        { olderThanMs: number },
        { deleted: number; more: boolean },
        Name
      >;
      redactEmail: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          email: string;
          metadata?: any;
          reason?: string;
        },
        { more: boolean },
        Name
      >;
      redactSubject: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          metadata?: any;
          reason?: string;
          subject: string;
        },
        { more: boolean },
        Name
      >;
    };
    grants: {
      close: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          grantId: string;
          metadata?: any;
          reason?: string;
        },
        null,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { grantId: string },
        null | {
          closeReason?: "revoked" | "expired" | "scopeDeleted" | "redacted";
          closedAt?: number;
          closedBy?:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          expiresAt: number;
          grantId: string;
          grantKind: string;
          invitationId?: string;
          kind: string;
          openedAt: number;
          openedBy:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          reason: string;
          role: string;
          scopeId: string;
          sessionKeys: Array<string>;
          subject: string;
          visibility: "visible" | "afterClose" | "hidden";
        },
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        {
          includeClosed: boolean;
          kind: string;
          scopeId: string;
          view: "owner" | "admin";
        },
        Array<{
          closeReason?: "revoked" | "expired" | "scopeDeleted" | "redacted";
          closedAt?: number;
          closedBy?:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          expiresAt: number;
          grantId: string;
          grantKind: string;
          invitationId?: string;
          kind: string;
          openedAt: number;
          openedBy:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          reason: string;
          role: string;
          scopeId: string;
          sessionKeys: Array<string>;
          subject: string;
          visibility: "visible" | "afterClose" | "hidden";
        }>,
        Name
      >;
      markSession: FunctionReference<
        "mutation",
        "internal",
        { grantId: string; sessionKey: string },
        boolean,
        Name
      >;
      ofSubject: FunctionReference<
        "query",
        "internal",
        { kind?: string; subject: string },
        Array<{
          expiresAt: number;
          grantId: string;
          grantKind: string;
          kind: string;
          reason: string;
          role: string;
          scopeId: string;
          suspended: boolean;
        }>,
        Name
      >;
      open: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          expiresAt: number;
          grantKind: string;
          kind: string;
          metadata?: any;
          reason: string;
          role: string;
          scopeId: string;
          subject: string;
          visibility: "visible" | "afterClose" | "hidden";
        },
        string,
        Name
      >;
    };
    invitations: {
      accept: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          email?: string;
          emailVerified?: boolean;
          metadata?: any;
          reason?: string;
          replaceIfBelow: Array<string>;
          subject: string;
          tokenHash: string;
        },
        | { kind: string; outcome: "membership"; role: string; scopeId: string }
        | { grantId: string; kind: string; outcome: "grant"; scopeId: string },
        Name
      >;
      create: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          bind: "email" | "bearer" | "hook";
          expiresAt: number;
          grant?: {
            durationMs: number;
            grantKind: string;
            reason: string;
            visibility: "visible" | "afterClose" | "hidden";
          };
          kind: string;
          metadata?: any;
          reason?: string;
          role: string;
          scopeId: string;
          target: string;
          tokenHash: string;
        },
        string,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { invitationId: string },
        null | {
          bind: "email" | "bearer" | "hook";
          expiresAt: number;
          grantKind?: string;
          invitationId: string;
          kind: string;
          role: string;
          scopeId: string;
          state: "pending" | "accepted" | "revoked" | "expired";
          target: string;
        },
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        {
          kind: string;
          scopeId: string;
          state?: "pending" | "accepted" | "revoked" | "expired";
          view: "owner" | "admin";
        },
        Array<{
          bind: "email" | "bearer" | "hook";
          expiresAt: number;
          grantKind?: string;
          invitationId: string;
          kind: string;
          role: string;
          scopeId: string;
          state: "pending" | "accepted" | "revoked" | "expired";
          target: string;
        }>,
        Name
      >;
      peek: FunctionReference<
        "query",
        "internal",
        { tokenHash: string },
        null | {
          bind: "email" | "bearer" | "hook";
          expiresAt: number;
          grantKind?: string;
          invitationId: string;
          kind: string;
          role: string;
          scopeId: string;
          state: "pending" | "accepted" | "revoked" | "expired";
          target: string;
        },
        Name
      >;
      revoke: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          invitationId: string;
          metadata?: any;
          reason?: string;
          scope?: { kind: string; scopeId: string };
        },
        null,
        Name
      >;
    };
    lookup: {
      get: FunctionReference<
        "query",
        "internal",
        { kind: string; scopeId: string; subject: string },
        {
          grants: Array<{
            expiresAt: number;
            grantId: string;
            grantKind: string;
            role: string;
          }>;
          membership: null | {
            isOwner: boolean;
            role: string;
            suspended: boolean;
          };
        },
        Name
      >;
    };
    members: {
      assign: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          kind: string;
          metadata?: any;
          reason?: string;
          role: string;
          scopeId: string;
          subject: string;
        },
        "assigned" | "changed" | "unchanged",
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { kind: string; scopeId: string; subject: string },
        null | {
          createdAt: number;
          grantedBy:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          invitationId?: string;
          isOwner: boolean;
          role: string;
          subject: string;
          suspended: boolean;
          updatedAt: number;
        },
        Name
      >;
      leave: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          kind: string;
          metadata?: any;
          reason?: string;
          scopeId: string;
        },
        null,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        {
          kind: string;
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          scopeId: string;
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            createdAt: number;
            grantedBy:
              | { issuer: string; role?: string; subject: string; type: "user" }
              | {
                  issuer: string;
                  platformRole: string;
                  subject: string;
                  type: "reach";
                }
              | { name: string; type: "system" };
            invitationId?: string;
            isOwner: boolean;
            role: string;
            subject: string;
            suspended: boolean;
            updatedAt: number;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        },
        Name
      >;
      ofSubject: FunctionReference<
        "query",
        "internal",
        { kind?: string; subject: string },
        Array<{
          isOwner: boolean;
          kind: string;
          role: string;
          scopeId: string;
          suspended: boolean;
        }>,
        Name
      >;
      resume: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          kind: string;
          metadata?: any;
          reason?: string;
          scopeId: string;
          subject: string;
        },
        null,
        Name
      >;
      revoke: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          kind: string;
          metadata?: any;
          reason?: string;
          scopeId: string;
          subject: string;
        },
        null,
        Name
      >;
      suspend: FunctionReference<
        "mutation",
        "internal",
        {
          actingGrantIds?: Array<string>;
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          kind: string;
          metadata?: any;
          reason?: string;
          scopeId: string;
          subject: string;
        },
        null,
        Name
      >;
      transferOwnership: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          kind: string;
          metadata?: any;
          reason?: string;
          scopeId: string;
          to: string;
        },
        null,
        Name
      >;
    };
    scopes: {
      create: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          kind: string;
          member?: { role: string; subject: string };
          metadata?: any;
          owner?: { role: string; subject: string };
          reason?: string;
          scopeId: string;
        },
        null,
        Name
      >;
      remove: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { issuer: string; role?: string; subject: string; type: "user" }
            | {
                issuer: string;
                platformRole: string;
                subject: string;
                type: "reach";
              }
            | { name: string; type: "system" };
          kind: string;
          metadata?: any;
          reason?: string;
          scopeId: string;
        },
        { more: boolean },
        Name
      >;
    };
  };
