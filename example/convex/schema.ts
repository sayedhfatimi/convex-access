import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  /**
   * App users, keyed by their sign-in provider's issuer and subject (see
   * `accessByUser`): a subject is unique only within its issuer.
   */
  users: defineTable({
    issuer: v.string(),
    providerSubject: v.string(),
    name: v.string(),
  }).index("by_issuer_provider_subject", ["issuer", "providerSubject"]),
});
