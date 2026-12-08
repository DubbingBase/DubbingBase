import { createStableRequestIdFactory } from "../utils/dubbing-project-save";

/** The medium a role belongs to; each has its own role table and admin routes. */
export type RoleKind = "game" | "movie" | "show";

const ROLE_ROUTES = {
  game: "game-characters",
  movie: "movie-characters",
  show: "show-characters",
} as const satisfies Record<RoleKind, string>;

export interface CharacterSearchResult {
  id: string;
  name: string;
  defaultName: string;
  roleCount: number;
}

/** Search, link and name global characters through the website's server routes. */
export function useCharacterIdentity() {
  const linkRequestIds = createStableRequestIdFactory();
  const createRequestIds = createStableRequestIdFactory();
  const nameRequestIds = createStableRequestIdFactory();
  const registerRequestIds = createStableRequestIdFactory();

  async function searchCharacters(
    text: string,
    locale: string,
  ): Promise<readonly CharacterSearchResult[]> {
    const { characters } = await $fetch("/api/characters", { query: { q: text, locale } });
    return characters;
  }

  /** Link a role to a character, move it to another, or unlink it (`characterId` null). */
  async function linkRole(
    role: { id: string; updatedAt: string },
    characterId: string | null,
    kind: RoleKind = "game",
  ) {
    const payload = { expected_updated_at: role.updatedAt, character_id: characterId };
    const result = await $fetch(`/api/${ROLE_ROUTES[kind]}/${role.id}/character`, {
      method: "PUT",
      body: { request_id: linkRequestIds.forPayload({ role: role.id, ...payload }), ...payload },
    });
    linkRequestIds.clear();
    return result;
  }

  /** Create a character and link the role to it in one step; the name defaults to the role's. */
  async function createCharacterForRole(
    role: { id: string; updatedAt: string },
    name: string | null,
    kind: RoleKind = "game",
  ) {
    const payload = {
      expected_updated_at: role.updatedAt,
      ...(name === null ? {} : { name }),
    };
    const result = await $fetch(`/api/${ROLE_ROUTES[kind]}/${role.id}/character`, {
      method: "POST",
      body: { request_id: createRequestIds.forPayload({ role: role.id, ...payload }), ...payload },
    });
    createRequestIds.clear();
    return result;
  }

  /** Register a TVDB character as a role of one film or show, so it can be linked to a global character. */
  async function registerTvdbRole(tvdb: {
    mediaType: "movie" | "tv";
    mediaId: number;
    tvdbCharacterId: number;
    name: string;
  }) {
    const payload = {
      media_type: tvdb.mediaType,
      media_id: tvdb.mediaId,
      tvdb_character_id: tvdb.tvdbCharacterId,
      name: tvdb.name,
    };
    const result = await $fetch("/api/tvdb-character-register", {
      method: "POST",
      body: { request_id: registerRequestIds.forPayload(payload), ...payload },
    });
    registerRequestIds.clear();
    return result;
  }

  async function updateCharacterNames(
    character: { id: string; updatedAt: string },
    names: { name?: string; localizedNames?: Record<string, string> },
  ) {
    const payload = {
      expected_updated_at: character.updatedAt,
      ...(names.name === undefined ? {} : { name: names.name }),
      ...(names.localizedNames === undefined ? {} : { localized_names: names.localizedNames }),
    };
    const result = await $fetch(`/api/characters/${character.id}`, {
      method: "PATCH",
      body: {
        request_id: nameRequestIds.forPayload({ character: character.id, ...payload }),
        ...payload,
      },
    });
    nameRequestIds.clear();
    return result;
  }

  return {
    searchCharacters,
    linkRole,
    createCharacterForRole,
    registerTvdbRole,
    updateCharacterNames,
  };
}
