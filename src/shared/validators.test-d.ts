import type { Infer } from "convex/values";
import { expectTypeOf, it } from "vitest";
import type { Actor, AuditAction, Caller, GrantVisibility } from "./types.js";
import type {
  vActor,
  vAuditAction,
  vCaller,
  vGrantVisibility,
} from "./validators.js";

it("validators mirror the TS types", () => {
  expectTypeOf<Infer<typeof vActor>>().toEqualTypeOf<Actor>();
  expectTypeOf<Infer<typeof vCaller>>().toEqualTypeOf<Caller>();
  expectTypeOf<
    Infer<typeof vGrantVisibility>
  >().toEqualTypeOf<GrantVisibility>();
  expectTypeOf<Infer<typeof vAuditAction>>().toEqualTypeOf<AuditAction>();
});
