import type { FunctionReturnType, PaginationResult } from "convex/server";
import { expectTypeOf, it } from "vitest";
import type { ComponentApi } from "../component/_generated/component.js";
import type { Member } from "./admin.js";

it("members.list is typed by its returns validator", () => {
  expectTypeOf<
    FunctionReturnType<ComponentApi["members"]["list"]>
  >().toEqualTypeOf<PaginationResult<Member>>();
});
