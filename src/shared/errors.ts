import { ConvexError } from "convex/values";
import type { AccessErrorCode } from "./types.js";

export function accessError(
  code: AccessErrorCode,
  message: string,
): ConvexError<{ code: AccessErrorCode; message: string }> {
  return new ConvexError({ code, message });
}
