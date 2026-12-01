import type { NewMovieCharacter } from "./dubbing-project-save";

/** A film role as the editor knows it: the TMDB cast entry it stands for, when there is one. */
export interface MovieRoleOption {
  id: string;
  name: string;
  tmdb_cast_id: number | null;
  /** The TVDB character the role already stands for. */
  tvdb_character_id?: number | null;
}

/** What the plan needs of a cast row. */
export interface MovieRolePlanRow {
  key: string;
  /** TMDB person id, a UI-only `custom_…` id for a character that is not in the TMDB cast, or null. */
  actor_id: number | string | null;
  character_name: string;
  voice_actor_id: number | null;
  /** The role the saved credit has now. */
  movie_character_id?: string | null;
}

export interface MovieRolePlan {
  /** The role each credited row should carry, by row key. Rows that are not credited are absent. */
  roles: Map<string, string>;
  /** Roles to register with the save, by draft id. */
  drafts: Record<string, NewMovieCharacter>;
}

function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

/**
 * Decides the role of every credited row of a film cast. A film role is one TMDB cast entry, so a
 * row takes the role of the cast entry of its original actor; a row without one (a character TMDB
 * does not list) takes the role of that name. A role that does not exist yet becomes a draft the
 * save registers, shared by every row that needs it.
 *
 * @param castIds TMDB `cast_id` of each TMDB person (`id`) of the movie's cast.
 * @param draftIdFor A stable draft id for a draft key, so a retried save sends the same payload.
 */
export function planMovieRoles(
  rows: readonly MovieRolePlanRow[],
  castIds: ReadonlyMap<number, number>,
  existing: readonly MovieRoleOption[],
  draftIdFor: (draftKey: string) => string,
): MovieRolePlan {
  const roles = new Map<string, string>();
  const drafts: Record<string, NewMovieCharacter> = {};

  for (const row of rows) {
    const name = row.character_name.trim();
    if (row.voice_actor_id === null || name === "") continue;
    const castId = typeof row.actor_id === "number" ? (castIds.get(row.actor_id) ?? null) : null;

    const known =
      castId === null
        ? existing.find((role) => role.tmdb_cast_id === null && sameName(role.name, name))
        : existing.find((role) => role.tmdb_cast_id === castId);
    if (known) {
      roles.set(row.key, known.id);
      continue;
    }

    const draftId = draftIdFor(castId === null ? `name:${name.toLowerCase()}` : `cast:${castId}`);
    drafts[draftId] ??= { name, tmdb_cast_id: castId };
    roles.set(row.key, draftId);
  }
  return { roles, drafts };
}
