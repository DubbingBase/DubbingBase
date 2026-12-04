/**
 * Permissions a public API token can carry, written `resource:action`. The `api_tokens.scopes`
 * check constraint accepts the same list, so adding a scope needs a migration as well.
 */
export const API_SCOPES = [
  "voice-actors:read",
  "voice-actors:create",
  "voice-actors:update",
  "voice-actors:merge",
  "credits:read",
  "credits:create",
  "credits:update",
  "credits:merge",
  "credits:delete",
  "characters:read",
  "characters:create",
  "characters:update",
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export function isApiScope(value: unknown): value is ApiScope {
  return API_SCOPES.some((scope) => scope === value);
}

/**
 * Scopes that delete, merge or overwrite existing records. Only an admin may hold them: a token owned
 * by anyone else is limited to the read and create scopes. Tokens are admin-only today, so this
 * holds in advance of token creation opening to other users.
 */
export const ADMIN_ONLY_API_SCOPES = [
  "voice-actors:update",
  "voice-actors:merge",
  "credits:update",
  "credits:merge",
  "credits:delete",
  "characters:update",
] as const satisfies readonly ApiScope[];

export function isAdminOnlyScope(scope: ApiScope): boolean {
  return ADMIN_ONLY_API_SCOPES.some((adminOnly) => adminOnly === scope);
}

/** The scopes an owner with this role may hold, from the ones requested. */
export function scopesForOwner(scopes: readonly ApiScope[], isAdmin: boolean): ApiScope[] {
  return isAdmin ? [...scopes] : scopes.filter((scope) => !isAdminOnlyScope(scope));
}
