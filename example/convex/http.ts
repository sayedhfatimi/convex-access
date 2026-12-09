import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server.js";
import { access } from "./access.js";

const http = httpRouter();

/** Constant-time string comparison, so response times don't leak the secret. */
function sameSecret(given: string | null, expected: string): boolean {
  if (given === null || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * The sign-in provider's "user created" webhook accepts a pending staff
 * invitation for the new user [D11]. An HTTP action has no token, so
 * `asSystem` runs. The shared-secret header stands in for the provider's
 * signature check (verify the real signature, e.g. Svix, in production);
 * only a verified payload may claim `emailVerified: true`.
 */
http.route({
  path: "/webhooks/signup",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.WEBHOOK_SECRET;
    if (
      !secret ||
      !sameSecret(request.headers.get("x-webhook-secret"), secret)
    ) {
      return new Response("Unauthorized", { status: 401 });
    }
    const { token, subject, email } = (await request.json()) as {
      token: string;
      subject: string;
      email: string;
    };
    const result = await access
      .asSystem("signup-webhook", "provider sign-up webhook")
      .acceptInvitationFor(ctx, token, {
        subject,
        email,
        emailVerified: true,
      });
    return Response.json(result);
  }),
});

export default http;
