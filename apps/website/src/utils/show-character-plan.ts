import type { NewShowCharacter } from "./dubbing-project-save";

/** A show role as the editor knows it: the TMDB credit it stands for, when there is one. */
export interface ShowRoleOption {
  id: string;
  name: string;
  tmdb_credit_id: string | null;
  /** The TVDB character the role already stands for. */
  tvdb_character_id?: number | null;
}

/** One character a TMDB person plays in the show (an entry of the aggregate credits' `roles`). */
export interface TmdbShowRole {
  creditId: string;
  character: string;
}

/** What the plan needs of a cast row. */
export interface ShowRolePlanRow {
  key: string;
  /** TMDB person id, a UI-only `custom_…` id for a character that is not in the TMDB cast, or null. */
  actor_id: number | string | null;
  character_name: string;
  voice_actor_id: number | null;
}

export interface ShowRolePlan {
  /** The role each credited row should carry, by row key. Rows that are not credited are absent. */
  roles: Map<string, string>;
  /** Roles to register with the save, by draft id. */
  drafts: Record<string, NewShowCharacter>;
}

function normalized(value: string): string {
  return value
    .replace(/\s*\((?:voice|voix)\)\s*$/i, "")
    .trim()
    .toLowerCase();
}

/**
 * The credit a row stands for: the one of its original actor named like the row's character, or the
 * actor's only credit. An actor with several characters and a row that matches none has no credit.
 */
function creditFor(
  row: ShowRolePlanRow,
  rolesByPerson: ReadonlyMap<number, readonly TmdbShowRole[]>,
): TmdbShowRole | null {
  if (typeof row.actor_id !== "number") return null;
  const roles = rolesByPerson.get(row.actor_id) ?? [];
  const name = normalized(row.character_name);
  return (
    roles.find((role) => normalized(role.character) === name) ??
    (roles.length === 1 ? (roles[0] ?? null) : null)
  );
}

/**
 * Decides the role of every credited row of a show cast. A show role is one TMDB credit (a person playing a
 * character), so a row takes the role of the credit of its original actor; a row without one (a character
 * TMDB does not list for that actor) takes the role of that name. A role that does not exist yet becomes
 * a draft the save registers, shared by every row that needs it.
 *
 * @param draftIdFor A stable draft id for a draft key, so a retried save sends the same payload.
 */
export function planShowRoles(
  rows: readonly ShowRolePlanRow[],
  rolesByPerson: ReadonlyMap<number, readonly TmdbShowRole[]>,
  existing: readonly ShowRoleOption[],
  draftIdFor: (draftKey: string) => string,
): ShowRolePlan {
  const roles = new Map<string, string>();
  const drafts: Record<string, NewShowCharacter> = {};

  for (const row of rows) {
    const name = row.character_name.trim();
    if (row.voice_actor_id === null || name === "") continue;
    const credit = creditFor(row, rolesByPerson);

    const known =
      credit === null
        ? existing.find(
            (role) => role.tmdb_credit_id === null && normalized(role.name) === normalized(name),
          )
        : existing.find((role) => role.tmdb_credit_id === credit.creditId);
    if (known) {
      roles.set(row.key, known.id);
      continue;
    }

    const draftId = draftIdFor(
      credit === null ? `name:${normalized(name)}` : `credit:${credit.creditId}`,
    );
    drafts[draftId] ??= {
      name,
      tmdb_credit_id: credit?.creditId ?? null,
    };
    roles.set(row.key, draftId);
  }
  return { roles, drafts };
}
