import type { Auth, GenericActionCtx, GenericDataModel } from "convex/server";
import type { Caller } from "../shared/types.js";

/** What an adapter needs from a Convex function context. */
export type AdapterCtx = {
  auth: Auth;
  /** Query, mutation and action contexts' `runQuery` (the action's is the narrowest). */
  runQuery?: GenericActionCtx<GenericDataModel>["runQuery"];
};

/** Turns the request's sign-in state into a `Caller`, or `null` when signed out. */
export type Adapter = (ctx: AdapterCtx) => Promise<Caller | null>;
