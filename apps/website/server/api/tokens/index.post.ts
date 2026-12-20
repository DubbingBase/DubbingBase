import * as v from "valibot";
import { API_SCOPES, scopesForOwner } from "../../../shared/api-scopes";
import type { ApiTokenRecord } from "../../../shared/api-tokens";
import { defineUserHandler } from "../../utils/auth-handlers";
import { useSupabaseAdmin } from "../../utils/db/client";
import { generateApiToken } from "../../utils/api-v1/tokens";

const MAX_ACTIVE_TOKENS = 20;
const MAX_EXPIRY_DAYS = 365;

const CreateToken = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  scopes: v.pipe(v.array(v.picklist(API_SCOPES)), v.minLength(1)),
  /** Days until the token expires; omit for a token that never expires. */
  expires_in_days: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_EXPIRY_DAYS)),
  ),
});

/** Creates a token. The plaintext is returned once and cannot be retrieved again. */
export default defineUserHandler(async (event, admin) => {
  const isAdmin = admin.app_metadata?.role === "admin";
  if (admin.app_metadata?.blocked === true ||
      (!isAdmin && (admin.app_metadata?.trusted !== true || !admin.email_confirmed_at))) {
    throw createError({ statusCode: 403, message: "API token access denied" });
  }
  const parsed = v.safeParse(CreateToken, await readBody(event));
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: "Invalid API token request" });
  }
  const { name, scopes, expires_in_days } = parsed.output;
  if (
    (!isAdmin && scopes.length !== 1) || scopesForOwner(scopes, isAdmin).length !== scopes.length
  ) {
    throw createError({
      statusCode: 403,
      message: "These scopes are reserved for administrators",
    });
  }
  const supabase = useSupabaseAdmin(event);

  const { count } = await supabase
    .from("api_tokens")
    .select("id", { count: "exact", head: true })
    .eq("user_id", admin.id)
    .is("revoked_at", null)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
  if ((count ?? 0) >= MAX_ACTIVE_TOKENS) {
    throw createError({ statusCode: 409, message: "Too many active API tokens; revoke one first" });
  }

  const issuedAt = new Date();
  const { token, prefix, hash } = await generateApiToken();
  const { data, error } = await supabase
    .from("api_tokens")
    .insert({
      user_id: admin.id,
      trusted_issued: !isAdmin,
      created_at: issuedAt.toISOString(),
      name,
      prefix,
      token_hash: hash,
      scopes: [...new Set(scopes)],
      expires_at:
        !isAdmin
          ? new Date(issuedAt.getTime() + Math.min(expires_in_days ?? 30, 30) * 86_400_000).toISOString()
          : expires_in_days === undefined
          ? null
          : new Date(issuedAt.getTime() + expires_in_days * 86_400_000).toISOString(),
    })
    .select("id, name, prefix, scopes, expires_at, last_used_at, revoked_at, created_at")
    .single();
  if (error) {
    throw createError({ statusCode: 500, message: "Failed to create API token" });
  }
  setHeader(event, "Cache-Control", "no-store");
  setResponseStatus(event, 201);
  // Compile-time check: the selected columns must be exactly what the client expects.
  const record: ApiTokenRecord = data;
  return { token, record };
});
