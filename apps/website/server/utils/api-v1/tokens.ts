import { isApiScope, isTrustedEditorialScope, scopesForOwner, type ApiScope } from "../../../shared/api-scopes";
import { useSupabaseAdmin } from "../db/client";
import { getHeader, type H3Event } from "h3";

export const API_TOKEN_PREFIX = "dbk_live_";
const LAST_USED_REFRESH_MS = 5 * 60 * 1000;

export interface ApiPrincipal {
  tokenId: string;
  userId: string;
  scopes: ApiScope[];
  trustedIssued?: true;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function hashApiToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 256 random bits behind a recognizable prefix, so secret scanners can flag a leaked token. */
export async function generateApiToken() {
  const token = `${API_TOKEN_PREFIX}${base64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
  return { token, prefix: token.slice(0, 14), hash: await hashApiToken(token) };
}

export function readBearerToken(event: H3Event): string | null {
  const header = getHeader(event, "authorization");
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  return match?.[1]?.startsWith(API_TOKEN_PREFIX) ? match[1] : null;
}

/**
 * Resolves a bearer token to its owner and scopes, or `null` when it is unknown, revoked or
 * expired, or when its owner is no longer eligible.
 */
export async function authenticateApiToken(
  event: H3Event,
  token: string,
): Promise<ApiPrincipal | null> {
  const supabase = useSupabaseAdmin(event);
  const { data, error } = await supabase
    .from("api_tokens")
    .select("id, user_id, scopes, expires_at, revoked_at, last_used_at, created_at, trusted_issued")
    .eq("token_hash", await hashApiToken(token))
    .maybeSingle();
  // A failed lookup is an outage, not a bad credential: let it surface as a 500.
  if (error) throw new Error("API token lookup failed");
  if (!data || data.revoked_at) return null;
  if (data.expires_at && Date.parse(data.expires_at) <= Date.now()) return null;

  // Recheck the token owner on each request so revoked account permissions take effect immediately.
  const { data: owner, error: ownerError } = await supabase.auth.admin.getUserById(data.user_id);
  if (ownerError) {
    if (ownerError.status === 404 || ownerError.code === "user_not_found") return null;
    throw new Error("API token owner lookup failed");
  }
  const banned = owner.user?.banned_until
    ? Date.parse(owner.user.banned_until) > Date.now()
    : false;
  const ownerIsAdmin = owner.user?.app_metadata?.role === "admin";
  if (!owner.user || banned || owner.user.app_metadata?.blocked === true) return null;
  if (data.trusted_issued) {
    const issued = Date.parse(data.created_at);
    const expiry = data.expires_at ? Date.parse(data.expires_at) : NaN;
    if (
      ownerIsAdmin ||
      owner.user.app_metadata?.trusted !== true ||
      !owner.user.email_confirmed_at ||
      !Number.isFinite(issued) ||
      !Number.isFinite(expiry) ||
      expiry <= issued ||
      expiry - issued > 30 * 86_400_000 ||
      data.scopes.length !== 1 ||
      !isTrustedEditorialScope(data.scopes[0])
    ) return null;
  } else if (!ownerIsAdmin) {
    // Includes legacy and new administrator-issued credentials.
    return null;
  }
  const scopes = scopesForOwner(data.scopes.filter(isApiScope), !data.trusted_issued);

  const lastUsed = data.last_used_at ? Date.parse(data.last_used_at) : 0;
  if (Date.now() - lastUsed > LAST_USED_REFRESH_MS) {
    await supabase
      .from("api_tokens")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", data.id);
  }
  return { tokenId: data.id, userId: data.user_id, scopes, ...(data.trusted_issued ? { trustedIssued: true as const } : {}) };
}
