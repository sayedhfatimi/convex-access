/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as checksProbe from "../checksProbe.js";
import type * as errorProbe from "../errorProbe.js";
import type * as http from "../http.js";
import type * as livetest from "../livetest.js";
import type * as orgs from "../orgs.js";
import type * as posts from "../posts.js";
import type * as probes from "../probes.js";
import type * as readmeExamples from "../readmeExamples.js";
import type * as referenceNames from "../referenceNames.js";
import type * as referenceSignatures from "../referenceSignatures.js";
import type * as staff from "../staff.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  checksProbe: typeof checksProbe;
  errorProbe: typeof errorProbe;
  http: typeof http;
  livetest: typeof livetest;
  orgs: typeof orgs;
  posts: typeof posts;
  probes: typeof probes;
  readmeExamples: typeof readmeExamples;
  referenceNames: typeof referenceNames;
  referenceSignatures: typeof referenceSignatures;
  staff: typeof staff;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  access: import("../../../src/component/_generated/component.js").ComponentApi<"access">;
};
