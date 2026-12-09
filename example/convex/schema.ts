import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  /** App users, keyed by their sign-in provider's subject (see `accessByUser`). */
  users: defineTable({ providerSubject: v.string(), name: v.string() }).index(
    "by_provider_subject",
    ["providerSubject"],
  ),
});
