import type { MediaDubbingProject, PaginatedResponse } from "../types";
import type { IgdbCharacter } from "../types";

export type DetailCollection =
  | "media-cast"
  | "actor-filmography"
  | "actor-voice-actors"
  | "studio-projects"
  | "studio-voice-actors";

export type DetailCollectionParams = {
  collection: DetailCollection;
  id: string | number;
  type?: string;
  projectId?: string | number;
  seasonNumber?: string | number;
  episodeNumber?: string | number;
  query?: string;
  category?: string;
  sort?: string;
  view?: string;
  language?: string;
  lang?: string;
  page?: string | number;
  pageSize?: string | number;
};

export type DetailCollectionProject = Pick<
  MediaDubbingProject,
  "id" | "language" | "has_voice_actor" | "voice_actor_count" | "work_count" | "studio_data"
> & {
  crew?: Array<{
    id: number;
    job?: { name: string } | null;
    person?: { id: number; firstname?: string; lastname?: string } | null;
  }>;
  works?: Array<{
    id: number;
    voice_actor_id?: number | null;
    voice_actor?: { id: number } | null;
  }>;
};

type DetailRecord = Record<string, unknown>;
type DetailVoiceActor = DetailRecord & {
  id?: number;
  firstname?: string;
  lastname?: string;
  profile_picture?: string | null;
  performance?: string | null;
  note?: string | null;
};

export type MediaWorkCastCard = {
  work_id: number;
  voice_actor_id?: number;
  firstname: string;
  lastname: string;
  character_name: string;
  performance: string;
  note: string;
  reviewed_status?: string;
  profile_picture: string | null;
};

export type GameDetailCastCard = {
  id: number | string;
  name: string;
  game_character_id?: string | null;
  /** The linked DubbingBase character, which has its own page across titles. */
  character_id?: string | null;
  /** IGDB's public page for the character, when it comes from IGDB. */
  url?: string;
  mug_shot?: { image_id?: string; url?: string | null } | null;
  work_id?: number;
  /** Editors flagged this role as a main/relevant character. */
  highlighted?: boolean;
  /** Position of the character in the game's cast order (1 = first), shared by every language. */
  castRank?: number;
  voiceActor: DetailVoiceActor | null;
};

function isDetailRecord(value: unknown): value is DetailRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return true;
}

function asRecord(value: unknown): DetailRecord | undefined {
  return isDetailRecord(value) ? value : undefined;
}

function asRecords(value: unknown): DetailRecord[] {
  return Array.isArray(value)
    ? value.flatMap((item) => {
        const record = asRecord(item);
        return record ? [record] : [];
      })
    : [];
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function projectWorks(project: unknown): DetailRecord[] {
  const record = asRecord(project);
  return asRecords(record?.works || record?.work || []);
}

function workVoiceActor(work: DetailRecord): DetailVoiceActor | undefined {
  const voiceActor = asRecord(work.voice_actor || work.voice_actors);
  if (!voiceActor) return undefined;
  return {
    ...voiceActor,
    ...(typeof voiceActor.id === "number" ? { id: voiceActor.id } : {}),
    ...(typeof voiceActor.firstname === "string" ? { firstname: voiceActor.firstname } : {}),
    ...(typeof voiceActor.lastname === "string" ? { lastname: voiceActor.lastname } : {}),
    ...(typeof voiceActor.profile_picture === "string" || voiceActor.profile_picture === null
      ? { profile_picture: voiceActor.profile_picture }
      : {}),
    ...(typeof voiceActor.performance === "string" || voiceActor.performance === null
      ? { performance: voiceActor.performance }
      : {}),
    ...(typeof work.note === "string" || work.note === null ? { note: work.note } : {}),
  };
}

export function selectDetailCollectionProject<T>(
  projects: readonly T[],
  projectId: unknown,
): T | undefined {
  const rawId = Array.isArray(projectId) ? projectId[0] : projectId;
  const requestedId =
    typeof rawId === "string" || typeof rawId === "number" ? String(rawId) : undefined;
  if (requestedId) {
    return projects.find((project) => {
      const id = asRecord(project)?.id;
      return id !== undefined && String(id) === requestedId;
    });
  }
  return projects[0];
}

export function resolveDetailCollectionProject<T>(
  projects: readonly T[],
  projectId: unknown,
): T | undefined {
  if (projectId === "original" || (Array.isArray(projectId) && projectId[0] === "original")) {
    return undefined;
  }
  return selectDetailCollectionProject(projects, projectId) ?? projects[0];
}

export function formatMediaWorkCastCards(project: unknown): MediaWorkCastCard[] {
  return projectWorks(project).map((work) => {
    const voiceActor = workVoiceActor(work);
    const voiceActorId = numberValue(voiceActor?.id) || numberValue(work.voice_actor_id);
    return {
      work_id: numberValue(work.id) ?? 0,
      ...(voiceActorId === undefined ? {} : { voice_actor_id: voiceActorId }),
      firstname: stringValue(voiceActor?.firstname) || "",
      lastname: stringValue(voiceActor?.lastname) || "",
      character_name: stringValue(work.character_name) || "",
      performance: stringValue(work.performance) || "",
      note: stringValue(work.note) || "",
      ...(stringValue(work.reviewed_status)
        ? { reviewed_status: stringValue(work.reviewed_status) }
        : {}),
      profile_picture: stringValue(voiceActor?.profile_picture) || null,
    };
  });
}

export function formatGameDetailCastCards(
  characters: readonly (Omit<IgdbCharacter, "id"> & {
    id: number | null;
    stable_id?: string;
    game_character_id?: string | null;
    character_id?: string | null;
    igdb_character_id?: number | null;
    /** The local game character's own name; `name` may be the linked IGDB character's. */
    local_name?: string | null;
    cast_rank?: number | null;
  })[],
  project: unknown,
): GameDetailCastCard[] {
  const works = projectWorks(project);
  const worksByCharacterId = new Map<string, number[]>();
  const worksByGameCharacterId = new Map<string, number[]>();
  for (let index = 0; index < works.length; index += 1) {
    const work = works[index];
    if (!work) continue;

    const gameCharacterId = stringValue(work.game_character_id);
    if (gameCharacterId) {
      const workIndexes = worksByGameCharacterId.get(gameCharacterId);
      if (workIndexes) workIndexes.push(index);
      else worksByGameCharacterId.set(gameCharacterId, [index]);
      continue;
    }
    const rawId = work.actor_id;
    if (rawId === null || rawId === undefined) continue;
    const id = String(rawId);
    const workIndexes = worksByCharacterId.get(id);
    if (workIndexes) workIndexes.push(index);
    else worksByCharacterId.set(id, [index]);
  }

  const matchedWorkIds = new Set<unknown>();
  const cards = characters.flatMap((character) => {
    const characterKey =
      character.id ?? character.stable_id ?? character.game_character_id ?? "local-character";
    const matchingWorkIndexes = new Set<number>();
    if (character.game_character_id) {
      for (const index of worksByGameCharacterId.get(character.game_character_id) || []) {
        matchingWorkIndexes.add(index);
      }
    }
    const providerId = character.igdb_character_id ?? character.id;
    if (providerId !== null) {
      const mappedCharacterId = 9_000_000_000 + Number(providerId);
      const fallbackCharacterId =
        Math.abs(
          String(character.name || "")
            .split("")
            .reduce((hash, value) => (hash * 31 + value.charCodeAt(0)) | 0, 0),
        ) + 8_000_000_000;
      const characterIds = new Set([
        String(providerId),
        String(mappedCharacterId),
        String(fallbackCharacterId),
      ]);
      for (const id of characterIds) {
        for (const index of worksByCharacterId.get(id) || []) matchingWorkIndexes.add(index);
      }
    }
    const matchingWorks: DetailRecord[] = [];
    for (const index of [...matchingWorkIndexes].sort((left, right) => left - right)) {
      const work = works[index];
      if (!work) continue;
      matchedWorkIds.add(work.id);
      matchingWorks.push(work);
    }
    const cardsForCharacter = matchingWorks.length > 0 ? matchingWorks : [null];
    // Several credits (and game characters) can link to one IGDB character, so the credit's own
    // name wins; the local game character name, then the IGDB name, are only fallbacks.
    const fallbackName = character.local_name?.trim() || character.name;
    const castRank = numberValue(character.cast_rank);
    return cardsForCharacter.map((work) => ({
      ...character,
      id: work ? `${characterKey}-${String(work.id)}` : characterKey,
      name: stringValue(work?.character_name).trim() || fallbackName,
      ...(work && numberValue(work.id) !== undefined ? { work_id: numberValue(work.id) } : {}),
      ...(work?.highlight === true ? { highlighted: true } : {}),
      ...(castRank !== undefined ? { castRank } : {}),
      voiceActor: work ? formatGameVoiceActor(work) : null,
    }));
  });

  const unmatchedCards = works
    .filter((work) => !matchedWorkIds.has(work.id))
    // Credits without a catalog character are never ranked: the cast order lists game characters.
    .map((work) => ({
      id: `work-${String(work.id)}`,
      name: stringValue(work.character_name) || "Unknown character",
      mug_shot: null,
      ...(numberValue(work.id) !== undefined ? { work_id: numberValue(work.id) } : {}),
      ...(work.highlight === true ? { highlighted: true } : {}),
      voiceActor: formatGameVoiceActor(work),
    }));

  // Explicitly ranked characters first, by rank. Then main (highlighted) characters, then voiced
  // ones; the sort is stable, so ties and each group keep the catalog's alphabetical order.
  const relevance = (card: GameDetailCastCard): number =>
    (card.highlighted ? 2 : 0) + (card.voiceActor ? 1 : 0);
  const allCards: GameDetailCastCard[] = [...cards, ...unmatchedCards];
  return allCards.sort((left, right) => {
    if (left.castRank !== undefined || right.castRank !== undefined) {
      if (left.castRank === undefined) return 1;
      if (right.castRank === undefined) return -1;
      if (left.castRank !== right.castRank) return left.castRank - right.castRank;
    }
    return relevance(right) - relevance(left);
  });
}

function formatGameVoiceActor(work: DetailRecord): GameDetailCastCard["voiceActor"] {
  return workVoiceActor(work) ?? null;
}

function recordField(record: DetailRecord | undefined, key: string): unknown {
  return record?.[key];
}

function normalized(value: unknown): string {
  return String(value || "")
    .trim()
    .toLowerCase();
}

export function matchesDetailCollectionSearch(item: unknown, query: unknown): boolean {
  const text = normalized(query);
  if (!text) return true;

  const record = asRecord(item);
  if (!record) return false;
  const voiceActor = asRecord(record.voiceActor);
  const media = asRecord(record.media);
  const data = asRecord(record.data);
  const actor = asRecord(data?.actor);
  const work = asRecord(record.work);
  const values = [
    record.name,
    record.title,
    record.character,
    record.character_name,
    record.performance,
    record.note,
    recordField(voiceActor, "firstname"),
    recordField(voiceActor, "lastname"),
    record.firstname,
    record.lastname,
    recordField(media, "title"),
    recordField(media, "name"),
    recordField(data, "character"),
    recordField(actor, "name"),
    recordField(work, "performance"),
  ];
  return values.some((value) => normalized(value).includes(text));
}

export function filterDetailCollectionItems<T>(items: readonly T[], query: unknown): T[] {
  return items.filter((item) => matchesDetailCollectionSearch(item, query));
}

export function paginateDetailCollection<T>(items: readonly T[], page: number, pageSize = 12): T[] {
  const safePageSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 12;
  const totalPages = Math.max(1, Math.ceil(items.length / safePageSize));
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const currentPage = Math.min(safePage, totalPages);
  const start = (currentPage - 1) * safePageSize;
  return items.slice(start, start + safePageSize);
}

export async function fetchDetailCollection<T>(
  params: DetailCollectionParams,
): Promise<PaginatedResponse<T>> {
  return await $fetch<PaginatedResponse<T>>("/api/detail-collections", {
    query: params,
  });
}
