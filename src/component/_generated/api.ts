/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as audit from "../audit.js";
import type * as grants from "../grants.js";
import type * as invitations from "../invitations.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_batch from "../lib/batch.js";
import type * as lib_grants from "../lib/grants.js";
import type * as lib_members from "../lib/members.js";
import type * as lib_scope from "../lib/scope.js";
import type * as lookup from "../lookup.js";
import type * as members from "../members.js";
import type * as scopes from "../scopes.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import { anyApi, componentsGeneric } from "convex/server";

const fullApi: ApiFromModules<{
  audit: typeof audit;
  grants: typeof grants;
  invitations: typeof invitations;
  "lib/audit": typeof lib_audit;
  "lib/batch": typeof lib_batch;
  "lib/grants": typeof lib_grants;
  "lib/members": typeof lib_members;
  "lib/scope": typeof lib_scope;
  lookup: typeof lookup;
  members: typeof members;
  scopes: typeof scopes;
}> = anyApi as any;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
> = anyApi as any;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
> = anyApi as any;

export const components = componentsGeneric() as unknown as {};
