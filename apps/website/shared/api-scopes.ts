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
