import type { H3Event } from "h3";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@app/shared-logic";
import { defineUserHandler } from "../utils/auth-handlers";
import { useSupabaseAdmin } from "../utils/db/client";
import { invalidateKnownContentIds } from "../utils/db/known-content-ids";
import { notifyContributionEdit } from "../utils/notifications/contribution";
import { useIgdbClient, useOpenLibraryClient, usePodcastClient, useTmdbClient } from "../utils";
import { mediaLabel, segmentOf, sitePath } from "../utils/api-v1/media";
import { requireDubbingLanguage } from "../utils/dubbing-language";
import {
  DUBBING_PROJECT_MEDIA_TYPES,
  type DubbingProjectMediaType,
} from "../../src/utils/dubbing-project-save";
import { eqMediaRef, isRecord, MEDIA_FILTER_EMBED } from "@app/shared-logic";

type MediaType = DubbingProjectMediaType;

const PERFORMANCES = [
  "dialogues",
  "chant",
  "dialogues & chant",
  "bruitages",
  "narration",
  "ambiances",
  "voice",
] as const;

interface LinkBody {
  request_id: string;
  voice_actor_id: number;
  media_type: MediaType;
  media_id: number;
  character_name: string;
  performance: (typeof PERFORMANCES)[number];
  actor_id: number | null;
  game_character_id: string | null;
  movie_character_id: string | null;
  show_character_id: string | null;
  dubbing_language: string;
}

function linkError(statusCode: number, message: string) {
  return createError({ statusCode, statusMessage: message, message });
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isPositiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isMediaType(value: unknown): value is MediaType {
  return DUBBING_PROJECT_MEDIA_TYPES.some((mediaType) => mediaType === value);
}

function isPerformance(value: unknown): value is (typeof PERFORMANCES)[number] {
  return PERFORMANCES.some((performance) => performance === value);
}

function parseBody(value: unknown): LinkBody {
  if (!isRecord(value)) {
    throw linkError(400, "Invalid voice actor work request");
  }

  if ("targetUserId" in value) {
    throw linkError(403, "Acting user is taken from the authenticated session");
  }

  if (
    !hasOnlyKeys(value, [
      "request_id",
      "voice_actor_id",
      "media_type",
      "media_id",
      "character_name",
      "performance",
      "actor_id",
      "game_character_id",
      "movie_character_id",
      "show_character_id",
      "dubbing_language",
    ])
  ) {
    throw linkError(400, "Request contains an unknown or protected field");
  }

  const actorId = value.actor_id;
  const gameCharacterId = value.game_character_id;
  const movieCharacterId = value.movie_character_id;
  const showCharacterId = value.show_character_id;
  const mediaType = value.media_type;
  const mediaId = value.media_id;
  const characterName = value.character_name;
  const performance = value.performance;
  if (
    !isUuid(value.request_id) ||
    !isPositiveId(value.voice_actor_id) ||
    !isMediaType(mediaType) ||
    typeof mediaId !== "number" ||
    !Number.isSafeInteger(mediaId) ||
    mediaId === 0 ||
    (mediaId < 0 && mediaType !== "advertisement" && mediaType !== "toy") ||
    (actorId !== undefined && actorId !== null && actorId !== 0 && !isPositiveId(actorId)) ||
    (gameCharacterId !== undefined && gameCharacterId !== null && !isUuid(gameCharacterId)) ||
    (movieCharacterId !== undefined && movieCharacterId !== null && !isUuid(movieCharacterId)) ||
    (showCharacterId !== undefined && showCharacterId !== null && !isUuid(showCharacterId)) ||
    typeof characterName !== "string" ||
    characterName.trim().length === 0 ||
    characterName.length > 300 ||
    !isPerformance(performance) ||
    typeof value.dubbing_language !== "string"
  ) {
    throw linkError(400, "Voice actor work fields are invalid");
  }

  const parsedActorId = actorId === undefined || actorId === null || actorId === 0 ? null : actorId;
  if (
    parsedActorId !== null &&
    mediaType !== "movie" &&
    mediaType !== "tv" &&
    mediaType !== "video_game"
  ) {
    throw linkError(400, "The selected media type does not support actor ids");
  }
  const parsedGameCharacterId =
    gameCharacterId === undefined || gameCharacterId === null ? null : gameCharacterId;
  if (parsedGameCharacterId !== null && mediaType !== "video_game") {
    throw linkError(400, "Local game characters require a video game");
  }
  if (parsedGameCharacterId !== null && parsedActorId !== null) {
    throw linkError(400, "Local game characters cannot use provider actor ids");
  }

  const parsedMovieCharacterId =
    movieCharacterId === undefined || movieCharacterId === null ? null : movieCharacterId;
  if (parsedMovieCharacterId !== null && mediaType !== "movie") {
    throw linkError(400, "Movie characters require a movie");
  }

  const parsedShowCharacterId =
    showCharacterId === undefined || showCharacterId === null ? null : showCharacterId;
  if (parsedShowCharacterId !== null && mediaType !== "tv") {
    throw linkError(400, "Show characters require a show");
  }
  if (parsedShowCharacterId !== null && parsedMovieCharacterId !== null) {
    throw linkError(400, "Use either a movie character or a show character");
  }

  return {
    request_id: value.request_id,
    voice_actor_id: value.voice_actor_id,
    media_type: mediaType,
    media_id: mediaId,
    character_name: characterName,
    performance,
    actor_id: parsedActorId,
    game_character_id: parsedGameCharacterId,
    movie_character_id: parsedMovieCharacterId,
    show_character_id: parsedShowCharacterId,
    dubbing_language: value.dubbing_language,
  };
}

function providerError(error: unknown, provider: string) {
  const missing = error instanceof Error && /(?:404|not found)/i.test(error.message);
  throw linkError(
    missing ? 422 : 503,
    missing
      ? `The selected media does not exist in ${provider}`
      : `${provider} could not verify this link; try again`,
  );
}

async function validateMediaReference(event: H3Event, body: LinkBody) {
  if (body.media_type === "movie" || body.media_type === "tv") {
    let media: unknown;
    try {
      media = await useTmdbClient().fetchMediaDetails(body.media_id, body.media_type);
    } catch (error) {
      providerError(error, "TMDB");
    }
    if (!isRecord(media) || media.id !== body.media_id) {
      throw linkError(422, "The selected media does not exist in TMDB");
    }
    if (body.actor_id !== null) {
      const credits = media.credits;
      const cast = isRecord(credits) ? credits.cast : null;
      if (
        !Array.isArray(cast) ||
        !cast.some((person: unknown) => isRecord(person) && person.id === body.actor_id)
      ) {
        throw linkError(422, "The selected actor does not belong to this media");
      }
    }
    if (body.movie_character_id) {
      const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
      const { data, error } = await eqMediaRef(
        supabase
          .from("movie_characters")
          .select(`id, ${MEDIA_FILTER_EMBED}`)
          .eq("id", body.movie_character_id),
        "movie",
        body.media_id,
      ).maybeSingle();
      if (error) throw linkError(500, "Movie character could not be verified");
      if (!data) throw linkError(422, "The selected character does not belong to this movie");
    }
    if (body.show_character_id) {
      const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
      const { data, error } = await eqMediaRef(
        supabase
          .from("show_characters")
          .select(`id, ${MEDIA_FILTER_EMBED}`)
          .eq("id", body.show_character_id),
        "tv",
        body.media_id,
      ).maybeSingle();
      if (error) throw linkError(500, "Show character could not be verified");
      if (!data) throw linkError(422, "The selected character does not belong to this show");
    }
    return;
  }

  if (body.media_type === "video_game") {
    if (body.game_character_id) {
      const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
      const { data, error } = await eqMediaRef(
        supabase
          .from("game_characters")
          .select(`id, ${MEDIA_FILTER_EMBED}`)
          .eq("id", body.game_character_id),
        "video_game",
        body.media_id,
      ).maybeSingle();
      if (error) throw linkError(500, "Local game character could not be verified");
      if (!data) throw linkError(422, "The selected character does not belong to this game");
      return;
    }
    const igdb = useIgdbClient();
    let game: Awaited<ReturnType<typeof igdb.getGame>> | undefined;
    try {
      game = await igdb.getGame(body.media_id);
    } catch (error) {
      providerError(error, "IGDB");
    }
    if (!game || game.id !== body.media_id) {
      throw linkError(422, "The selected game does not exist in IGDB");
    }
    if (body.actor_id !== null) {
      try {
        const characters = await igdb.getGameCharacters(body.media_id);
        if (!characters.some((character) => character.id === body.actor_id)) {
          throw linkError(422, "The selected character does not belong to this game");
        }
      } catch (error) {
        if (error && typeof error === "object" && "statusCode" in error) {
          throw error;
        }
        providerError(error, "IGDB");
      }
    }
    return;
  }

  if (body.media_type === "audiobook") {
    let book: Awaited<ReturnType<ReturnType<typeof useOpenLibraryClient>["getBook"]>> | undefined;
    try {
      book = await useOpenLibraryClient().getBook(body.media_id);
    } catch (error) {
      providerError(error, "Open Library");
    }
    if (!book || book.id !== body.media_id) {
      throw linkError(422, "The selected audiobook does not exist in Open Library");
    }
    return;
  }

  if (body.media_type === "podcast") {
    let podcast: Awaited<ReturnType<ReturnType<typeof usePodcastClient>["getPodcast"]>> | undefined;
    try {
      podcast = await usePodcastClient().getPodcast(body.media_id);
    } catch (error) {
      providerError(error, "iTunes");
    }
    if (!podcast || podcast.id !== body.media_id || podcast.title === `Podcast #${body.media_id}`) {
      throw linkError(422, "The selected podcast does not exist in iTunes");
    }
    return;
  }

  const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
  const { data, error } = await eqMediaRef(
    supabase.from("dubbing_projects").select(`id, ${MEDIA_FILTER_EMBED}`),
    body.media_type,
    body.media_id,
  )
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("Failed to verify internal media reference", {
      code: error.code,
    });
    throw linkError(500, "The selected internal media could not be verified");
  }
  if (!data) {
    throw linkError(422, "The selected internal media does not exist");
  }
}

function roleNameKey(value: string | null): string {
  return (value ?? "").trim().toLowerCase();
}

/**
 * A credit that has the same performer and role name but no role link is the same role as the one being
 * linked. Linking would add a second credit next to it, so stop and name the credit: an editor links it
 * in place and keeps its id and votes.
 */
async function rejectUnlinkedSameNameCredit(
  supabase: SupabaseClient<Database>,
  body: LinkBody,
  dubbingLanguage: string,
) {
  // Games, films and shows each identify a credit by their own kind of role.
  const roleColumn =
    body.media_type === "movie"
      ? "movie_character_id"
      : body.media_type === "tv"
        ? "show_character_id"
        : "game_character_id";
  const roleId = body[roleColumn];
  const { data: projects, error } = await eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`id, ${MEDIA_FILTER_EMBED}`)
      .eq("language", dubbingLanguage),
    body.media_type === "tv" ? "tv" : body.media_type === "movie" ? "movie" : "video_game",
    body.media_id,
  );
  if (error) throw linkError(500, "Existing credits could not be checked");
  if (projects.length === 0) return;

  const { data: credits, error: creditsError } = await supabase
    .from("work")
    .select(
      "id, actor_id, character_name:saved_credit_character_name, game_character_id, movie_character_id, show_character_id",
    )
    .in(
      "dubbing_project_id",
      projects.map((project) => project.id),
    )
    .eq("voice_actor_id", body.voice_actor_id);
  if (creditsError) throw linkError(500, "Existing credits could not be checked");

  const roleOf = (credit: (typeof credits)[number]) => credit[roleColumn];
  if (credits.some((credit) => roleOf(credit) === roleId)) return;
  const wanted = roleNameKey(body.character_name);
  const twin = credits.find(
    (credit) => roleOf(credit) === null && roleNameKey(credit.character_name) === wanted,
  );
  if (twin) {
    throw createError({
      statusCode: 409,
      statusMessage: "A credit with this role name is not linked to the character yet; link it",
      message: "A credit with this role name is not linked to the character yet; link it",
      data: { code: "unlinked_credit_exists", work_id: twin.id },
    });
  }
}

function mapRpcError(code: string) {
  if (code === "42501" || code === "28000") {
    throw linkError(403, "Voice actor work link is not authorized");
  }
  if (["55000", "23505", "40001", "PT409", "40P01"].includes(code)) {
    throw linkError(409, "Work changed or the request id was reused; reload and retry");
  }
  if (["22023", "23503", "22P02", "22003"].includes(code)) {
    throw linkError(422, "Voice actor work references or values are invalid");
  }
  console.error("Controlled voice actor work creation failed", { code });
  throw linkError(500, "Voice actor work link failed; no changes were saved");
}

export default defineUserHandler(async (event, user) => {
  const body = parseBody(await readBody(event));
  const dubbingLanguage = requireDubbingLanguage(body.dubbing_language);
  const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);

  // Any confirmed, unblocked contributor may add a credit. Reject accounts already known to be
  // blocked before spending external-provider quota; the RPC repeats this check under lock
  // (it reads the live flag, while this token claim can be stale), so this is an early
  // denial only and never the authorization boundary for the mutation.
  if (user.app_metadata?.blocked === true) {
    throw linkError(403, "Voice actor work link is not authorized");
  }

  const { data: voiceActor, error: voiceActorError } = await supabase
    .from("voice_actors")
    .select("*")
    .eq("id", body.voice_actor_id)
    .single();
  if (voiceActorError || !voiceActor) {
    throw linkError(404, "Voice actor not found");
  }

  await validateMediaReference(event, body);
  if (
    (body.media_type === "video_game" && body.game_character_id) ||
    (body.media_type === "movie" && body.movie_character_id) ||
    (body.media_type === "tv" && body.show_character_id)
  ) {
    await rejectUnlinkedSameNameCredit(supabase, body, dubbingLanguage);
  }
  const { data: result, error } = await supabase.rpc("create_voice_actor_work_link", {
    p_user_id: user.id,
    p_request_id: body.request_id,
    p_voice_actor_id: body.voice_actor_id,
    p_content_id: body.media_id,
    p_content_type: body.media_type,
    p_language: dubbingLanguage,
    p_actor_person_id: body.actor_id,
    p_game_character_id: body.game_character_id,
    ...(body.movie_character_id === null && body.show_character_id === null
      ? {}
      : {
          p_movie_character_id: body.movie_character_id,
          p_show_character_id: body.show_character_id,
        }),
    p_character_name: body.character_name,
    p_performance: body.performance,
  });
  if (error) mapRpcError(error.code);

  const mutation = result?.[0];
  if (!mutation) {
    throw linkError(500, "Voice actor work link failed; no changes were saved");
  }
  // The link may be the first credit for this actor or media.
  await invalidateKnownContentIds();
  const { data: work, error: workError } = await supabase
    .from("work")
    .select("*, display_character_name:character_name")
    .eq("id", mutation.work_id)
    .single();
  if (workError || !work) {
    console.error("Controlled work link committed but result could not be loaded", {
      code: workError?.code,
    });
    throw linkError(500, "Work link was saved but could not be loaded; retry safely");
  }

  if (!mutation.replayed) {
    const segment = segmentOf(body.media_type);
    const mediaPath = segment
      ? `${sitePath(segment, body.media_id)}?dub=${work.dubbing_project_id}`
      : undefined;
    notifyContributionEdit(event, user, {
      entity: "voice actor",
      entityId: body.voice_actor_id,
      subject: segment ? mediaLabel(segment, body.media_id) : undefined,
      media: segment ? { contentType: body.media_type, contentId: body.media_id } : undefined,
      detail: "Cast credit added",
      context:
        [`${voiceActor.firstname} ${voiceActor.lastname}`.trim(), body.character_name]
          .filter(Boolean)
          .join(" → ") +
        ` · ${dubbingLanguage} · ${work.reviewed_status?.replace(/_/g, " ") ?? "review pending"}`,
      path: mediaPath ?? `/voice-actor/${body.voice_actor_id}`,
    });
  }

  const { display_character_name, ...credit } = work;
  return {
    ...credit,
    character_name: display_character_name,
    voiceActorDetails: voiceActor,
    auditLogId: mutation.audit_log_id,
    replayed: mutation.replayed,
  };
});
