import {
  createError,
  defineEventHandler,
  getQuery,
  getRequestHeader,
  readBody,
  sendRedirect,
  setResponseHeaders,
} from "h3";
import { serverSupabaseClient } from "#supabase/server";

const confirmationPath = "/auth/confirm";

function readEmailConfirmation(input: unknown) {
  if (typeof input !== "object" || input === null) return null;
  if (!("token_hash" in input) || !("type" in input)) return null;

  const { token_hash, type } = input;
  // Supabase includes this prefix in TokenHash for PKCE email flows.
  if (typeof token_hash !== "string" || !/^(?:pkce_)?[a-f0-9]{32,128}$/.test(token_hash)) {
    return null;
  }
  if (type !== "email" && type !== "signup" && type !== "magiclink") return null;

  return { token_hash, type } as const;
}

export default defineEventHandler(async (event) => {
  event.context.disablePublicPageCache = true;
  setResponseHeaders(event, {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
    "content-security-policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
  });

  if (event.method === "GET") {
    const confirmation = readEmailConfirmation(getQuery(event));
    if (!confirmation) throw createError({ statusCode: 400, statusMessage: "Invalid email link" });

    // Link previews and mail scanners may GET this page. Only the user's click consumes the token.
    // The strictly validated token and allowlisted type are safe in HTML attributes.
    setResponseHeaders(event, { "content-type": "text/html; charset=utf-8" });
    return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>DubbingBase · Confirm your email link</title>
<main><h1>Continue to DubbingBase</h1>
<p>Continue to confirm this email link and sign in. If you did not request it, close this page.</p>
<form action="${confirmationPath}" method="post">
<input type="hidden" name="token_hash" value="${confirmation.token_hash}">
<input type="hidden" name="type" value="${confirmation.type}">
<button type="submit">Continue to DubbingBase</button>
</form></main></html>`;
  }

  if (event.method !== "POST") {
    setResponseHeaders(event, { allow: "GET, POST" });
    throw createError({ statusCode: 405, statusMessage: "Method not allowed" });
  }

  // This form is served and submitted on the same origin. Do not accept cross-site submissions.
  if (getRequestHeader(event, "sec-fetch-site") !== "same-origin") {
    throw createError({ statusCode: 403, statusMessage: "Open the email link before continuing" });
  }

  const confirmation = readEmailConfirmation(await readBody<unknown>(event));
  if (!confirmation) throw createError({ statusCode: 400, statusMessage: "Invalid email link" });

  const supabase = await serverSupabaseClient(event);
  const { data, error } = await supabase.auth.verifyOtp(confirmation);
  if (error || !data.session) {
    throw createError({ statusCode: 400, statusMessage: "This email link is invalid or expired" });
  }

  // Never redirect to a user-provided destination. The server client writes the session cookies.
  return sendRedirect(event, "/profile", 303);
});
