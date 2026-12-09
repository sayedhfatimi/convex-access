import type { Auth, GenericDataModel, GenericQueryCtx } from "convex/server";
import type { Caller } from "../shared/types";

/** What an adapter needs from a Convex function context. */
export type AdapterCtx = {
  auth: Auth;
  runQuery?: GenericQueryCtx<GenericDataModel>["runQuery"];
};

/** Turns the request's sign-in state into a `Caller`, or `null` when signed out. */
export type Adapter = (ctx: AdapterCtx) => Promise<Caller | null>;
