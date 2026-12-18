import { resolveMediaImage } from "@app/shared-logic";
export const MEDIA_CAST_PAGE_SIZE = 48;

export function mediaDubLanguagePriority(language: string | null | undefined, locale: string) {
  const normalizedLanguage = language?.toLowerCase();
  // On French pages, prefer the France dub before other French-language versions.
  if (locale === "fr" && normalizedLanguage === "fr-fr") return 2;
  return normalizedLanguage?.startsWith(locale) ? 1 : 0;
}

export interface CastActorReference {
  id: number;
  name?: string;
  profile_path?: string | null;
  character?: string | null;
  cast_id?: number;
  roles?: Array<{ character: string; episode_count?: number; credit_id?: string }>;
}

export interface CharacterProfilePicture {
  name?: string | null;
  image?: string | null;
}

export interface CastWorkReference {
  id: number;
  actor_id: number | string | null;
  voice_actor_id?: number | null;
  character_name?: string | null;
  note?: string | null;
  reviewed_status?: string | null;
  movie_character_id?: string | null;
  show_character_id?: string | null;
  character_id?: string | null;
  voice_actor?: {
    id: number;
    firstname?: string | null;
    lastname?: string | null;
    profile_picture?: string | null;
    note?: string | null;
    reviewed_status?: string | null;
  } | null;
}

export interface DisplayCastActor {
  id: number | string;
  actorId?: number;
  name?: string;
  character?: string | null;
  profile_path?: string | null;
  cast_id?: number;
  roles?: Array<{ character: string; episode_count?: number; credit_id?: string }>;
  voiceActor?: CastWorkReference["voice_actor"];
  dubbingWorkId?: number;
  characterImage?: string | null;
  workCharacterName?: string | null;
  /** The film or show role of the credit and its DubbingBase character, when the credit is linked. */
  movieCharacterId?: string | null;
  showCharacterId?: string | null;
  tvdbCharacterId?: number | null;
  characterId?: string | null;
}

/** Multiple rendered cards can represent the same credited work. Count the credit once. */
export function countCreditedDubWorks(cast: readonly DisplayCastActor[]): number {
  const credited = new Set<number>();
  for (const card of cast) {
    if (card.dubbingWorkId != null && card.voiceActor != null) credited.add(card.dubbingWorkId);
  }
  return credited.size;
}

export interface CastCompletion {
  complete: number;
  total: number;
  percent: number;
  requiresVoiceActor: boolean;
}

export function summarizeCastCompletion(
  cast: readonly DisplayCastActor[],
  hasSavedTvdbLink: (actor: DisplayCastActor) => boolean,
  requiresVoiceActor: boolean,
): CastCompletion | null {
  const total = cast.length;
  if (total === 0) return null;

  const complete = cast.filter(
    (actor) => (!requiresVoiceActor || actor.voiceActor != null) && hasSavedTvdbLink(actor),
  ).length;
  return { complete, total, percent: Math.floor((complete * 100) / total), requiresVoiceActor };
}

export type MediaProjectView<Project> =
  | { kind: "original"; key: "original"; language: string }
  | { kind: "dubbing"; key: number; project: Project };

export function hasOriginalVersion(
  language: string | null | undefined,
  cast: readonly CastActorReference[] | null | undefined,
): language is string {
  return Boolean(language?.trim() && cast?.length);
}

export function isOriginalVersionQuery(value: unknown): boolean {
  return value === "original" || (Array.isArray(value) && value[0] === "original");
}

export function originalVersionCast<Actor extends CastActorReference>(
  actors: Actor[],
): DisplayCastActor[] {
  return actors.map((actor) => ({
    ...actor,
    actorId: actor.id,
    profile_path: resolveMediaImage(actor.profile_path, { tmdbSize: "w185" }),
    voiceActor: null,
  }));
}

export interface CastWorkMatchResult<
  Actor extends CastActorReference,
  Work extends CastWorkReference,
> {
  matches: Array<{ actor: Actor; works: Work[] }>;
  unmatchedWorks: Work[];
}

export function sameMediaId(
  left: number | string | null | undefined,
  right: number | string | null | undefined,
): boolean {
  return (
    left !== null &&
    left !== undefined &&
    right !== null &&
    right !== undefined &&
    String(left) === String(right)
  );
}

export function matchCastWorks<Actor extends CastActorReference, Work extends CastWorkReference>(
  actors: Actor[],
  works: Work[],
): CastWorkMatchResult<Actor, Work> {
  const actorIds = new Set(actors.map((actor) => String(actor.id)));
  const worksByActorId = new Map<string, Work[]>();
  const matchedWorkIds = new Set<number>();

  for (const work of works) {
    if (work.actor_id === null) continue;

    const actorId = String(work.actor_id);
    if (!actorIds.has(actorId)) continue;

    const actorWorks = worksByActorId.get(actorId);
    if (actorWorks) {
      actorWorks.push(work);
    } else {
      worksByActorId.set(actorId, [work]);
    }
    matchedWorkIds.add(work.id);
  }

  const matches = actors.map((actor) => {
    return {
      actor,
      works: worksByActorId.get(String(actor.id))?.slice() ?? [],
    };
  });

  return {
    matches,
    unmatchedWorks: works.filter((work) => !matchedWorkIds.has(work.id)),
  };
}
