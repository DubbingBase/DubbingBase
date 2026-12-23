import { isProjectCompanyList } from "../../src/utils/project-companies";
import type { H3Event as H3EventType } from "h3";
import { defineUserHandler } from "../utils/auth-handlers";
import { useSupabaseAdmin } from "../utils/db/client";
import { invalidateKnownContentIds } from "../utils/db/known-content-ids";
import { useIgdbClient, useOpenLibraryClient, usePodcastClient, useTmdbClient } from "../utils";
import { requireDubbingLanguage } from "../utils/dubbing-language";
import {
  DUBBING_PROJECT_MEDIA_TYPES,
  type DubbingProjectCastSaveRow,
  type DubbingProjectCrewSaveRow,
  type DubbingProjectMediaType,
  type DubbingProjectSaveRequest,
  type NewMovieCharacter,
  type NewShowCharacter,
  type WorkExpectedValues,
} from "../../src/utils/dubbing-project-save";
import { eqMediaRef, isRecord } from "@app/shared-logic";
import { findTmdbCastEntry } from "../utils/api-v1/movie-characters";
import { findTmdbCreditRole } from "../utils/api-v1/show-characters";

import { canEditCatalog } from "../../src/utils/catalog-editor-access";

function projectSaveError(statusCode: number, message: string) {
  return createError({ statusCode, statusMessage: message, message });
}

type ProjectSaveBody = DubbingProjectSaveRequest & { request_id: string };
type CastSaveRow = DubbingProjectCastSaveRow;
type CrewSaveRow = DubbingProjectCrewSaveRow;
type MediaType = DubbingProjectMediaType;

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isMediaType(value: unknown): value is MediaType {
  return DUBBING_PROJECT_MEDIA_TYPES.some((mediaType) => mediaType === value);
}

function isPositiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isOptionalUuid(value: unknown): value is string | null {
  return (
    value === null ||
    (typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))
  );
}

function isMediaContentId(value: unknown, mediaType: MediaType): value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value === 0) {
    return false;
  }
  return value > 0 || mediaType === "advertisement" || mediaType === "toy";
}

function isOptionalId(value: unknown): value is number | null {
  return value === null || isPositiveId(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isOptionalText(value: unknown): value is string | null {
  return value === null || isText(value);
}

function isOptionalTimestamp(value: unknown): value is string | null {
  return value === null || (isText(value) && Number.isFinite(Date.parse(value)));
}

function isExpectedValues(value: unknown): value is WorkExpectedValues {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "actor_id",
      "game_character_id",
      "movie_character_id",
      "show_character_id",
      "character_name",
      "voice_actor_id",
      "performance",
      "note",
      "status",
    ]) ||
    !("actor_id" in value) ||
    !("character_name" in value) ||
    !("voice_actor_id" in value) ||
    !("performance" in value) ||
    !("note" in value) ||
    !("status" in value)
  ) {
    return false;
  }
  return (
    isOptionalId(value.actor_id) &&
    (!("game_character_id" in value) || isOptionalUuid(value.game_character_id)) &&
    (!("movie_character_id" in value) || isOptionalUuid(value.movie_character_id)) &&
    (!("show_character_id" in value) || isOptionalUuid(value.show_character_id)) &&
    isOptionalText(value.character_name) &&
    isOptionalId(value.voice_actor_id) &&
    isOptionalText(value.performance) &&
    isOptionalText(value.note) &&
    isOptionalText(value.status)
  );
}

function parseCastRow(value: unknown, contentType: MediaType): CastSaveRow {
  if (isRecord(value) && "remove" in value) {
    if (
      contentType !== "video_game" ||
      value.remove !== true ||
      !hasOnlyKeys(value, ["id", "expected_updated_at", "expected", "remove"]) ||
      !isPositiveId(value.id) ||
      !isOptionalTimestamp(value.expected_updated_at) ||
      !isExpectedValues(value.expected)
    ) {
      throw projectSaveError(400, "Invalid cast removal");
    }
    return {
      id: value.id,
      expected_updated_at: value.expected_updated_at,
      expected: value.expected,
      remove: true,
    };
  }

  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "id",
      "expected_updated_at",
      "expected",
      "actor_id",
      "game_character_id",
      "movie_character_id",
      "show_character_id",
      "character_name",
      "voice_actor_id",
      "performance",
      "note",
    ])
  ) {
    throw projectSaveError(400, "Invalid cast assignments");
  }

  const hasId = "id" in value;
  if (
    (hasId && !isPositiveId(value.id)) ||
    (hasId &&
      (!isOptionalTimestamp(value.expected_updated_at) || !isExpectedValues(value.expected))) ||
    (!hasId && ("expected_updated_at" in value || "expected" in value)) ||
    ("actor_id" in value && !isOptionalId(value.actor_id)) ||
    ("game_character_id" in value && !isOptionalUuid(value.game_character_id)) ||
    ("movie_character_id" in value && !isOptionalUuid(value.movie_character_id)) ||
    ("show_character_id" in value && !isOptionalUuid(value.show_character_id)) ||
    ("voice_actor_id" in value && !isOptionalId(value.voice_actor_id)) ||
    ("character_name" in value && !isOptionalText(value.character_name)) ||
    ("performance" in value && !isOptionalText(value.performance)) ||
    ("note" in value && !isOptionalText(value.note)) ||
    ("actor_id" in value && contentType !== "movie" && contentType !== "tv") ||
    ("game_character_id" in value && contentType !== "video_game") ||
    ("movie_character_id" in value && contentType !== "movie") ||
    ("show_character_id" in value && contentType !== "tv")
  ) {
    throw projectSaveError(400, "Invalid or protected cast fields");
  }

  const row: CastSaveRow = {};
  if (hasId && isPositiveId(value.id)) {
    row.id = value.id;
    if (isOptionalTimestamp(value.expected_updated_at)) {
      row.expected_updated_at = value.expected_updated_at;
    }
    if (isExpectedValues(value.expected)) row.expected = value.expected;
  }
  if ("actor_id" in value && isOptionalId(value.actor_id)) row.actor_id = value.actor_id;
  if ("game_character_id" in value && isOptionalUuid(value.game_character_id))
    row.game_character_id = value.game_character_id;
  if ("movie_character_id" in value && isOptionalUuid(value.movie_character_id))
    row.movie_character_id = value.movie_character_id;
  if ("show_character_id" in value && isOptionalUuid(value.show_character_id))
    row.show_character_id = value.show_character_id;
  if ("voice_actor_id" in value && isOptionalId(value.voice_actor_id))
    row.voice_actor_id = value.voice_actor_id;
  if ("character_name" in value && isOptionalText(value.character_name))
    row.character_name = value.character_name;
  if ("performance" in value && isOptionalText(value.performance))
    row.performance = value.performance;
  if ("note" in value && isOptionalText(value.note)) row.note = value.note;
  return row;
}

function parseBody(value: unknown): ProjectSaveBody {
  if (!isRecord(value)) {
    throw projectSaveError(400, "Invalid project save request");
  }
  if (
    !hasOnlyKeys(value, [
      "request_id",
      "project_id",
      "expected_updated_at",
      "project",
      "crew",
      "cast",
      "new_game_characters",
      "new_movie_characters",
      "new_show_characters",
    ])
  ) {
    throw projectSaveError(400, "Invalid project save request");
  }

  if (
    !isText(value.request_id) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.request_id,
    ) ||
    !(value.project_id === null || isPositiveId(value.project_id)) ||
    !isOptionalTimestamp(value.expected_updated_at) ||
    !isRecord(value.project) ||
    !hasOnlyKeys(value.project, [
      "content_id",
      "content_type",
      "language",
      "studio_id",
      "status",
      "companies",
    ]) ||
    !Array.isArray(value.crew) ||
    !Array.isArray(value.cast)
  ) {
    throw projectSaveError(400, "Invalid project save request");
  }

  const project = value.project;
  const contentType = project.content_type;
  if (
    !isMediaType(contentType) ||
    !isMediaContentId(project.content_id, contentType) ||
    !isText(project.language) ||
    !isOptionalId(project.studio_id) ||
    !(project.companies === undefined || isProjectCompanyList(project.companies)) ||
    !(project.status === "validated" || project.status === "pending" || project.status === "draft")
  ) {
    throw projectSaveError(400, "Invalid project fields");
  }
  const contentId = project.content_id;
  const languageValue = project.language;
  const statusValue = project.status;
  const studioId = project.studio_id;
  const companies = project.companies;

  const crew: CrewSaveRow[] = [];
  const crewJobs = new Set<number>();
  for (const item of value.crew) {
    if (
      !isRecord(item) ||
      !hasOnlyKeys(item, ["job_id", "person_id"]) ||
      !isPositiveId(item.job_id) ||
      !isPositiveId(item.person_id) ||
      crewJobs.has(item.job_id)
    ) {
      throw projectSaveError(400, "Invalid crew assignments");
    }
    crewJobs.add(item.job_id);
    crew.push({ job_id: item.job_id, person_id: item.person_id });
  }

  const newGameCharacters: Record<string, string> = {};
  if ("new_game_characters" in value) {
    if (contentType !== "video_game" || !isRecord(value.new_game_characters)) {
      throw projectSaveError(400, "Invalid new game characters");
    }
    for (const [id, name] of Object.entries(value.new_game_characters)) {
      if (
        !isOptionalUuid(id) ||
        id !== id.toLowerCase() ||
        id === value.request_id.toLowerCase() ||
        typeof name !== "string" ||
        name.length === 0 ||
        name.length > 300 ||
        name !== name.trim()
      ) {
        throw projectSaveError(400, "Invalid new game character fields");
      }
      newGameCharacters[id] = name;
    }
  }

  const newMovieCharacters: Record<string, NewMovieCharacter> = {};
  if ("new_movie_characters" in value) {
    if (contentType !== "movie" || !isRecord(value.new_movie_characters)) {
      throw projectSaveError(400, "Invalid new movie characters");
    }
    for (const [id, role] of Object.entries(value.new_movie_characters)) {
      if (
        !isOptionalUuid(id) ||
        id !== id.toLowerCase() ||
        id === value.request_id.toLowerCase() ||
        !isRecord(role) ||
        !hasOnlyKeys(role, ["name", "tmdb_cast_id", "tvdb_character_id"]) ||
        ("tvdb_character_id" in role && !isOptionalId(role.tvdb_character_id)) ||
        typeof role.name !== "string" ||
        role.name.length === 0 ||
        role.name.length > 300 ||
        role.name !== role.name.trim() ||
        !("tmdb_cast_id" in role) ||
        !isOptionalId(role.tmdb_cast_id)
      ) {
        throw projectSaveError(400, "Invalid new movie character fields");
      }
      newMovieCharacters[id] = {
        name: role.name,
        tmdb_cast_id: role.tmdb_cast_id,
        ...(isPositiveId(role.tvdb_character_id)
          ? { tvdb_character_id: role.tvdb_character_id }
          : {}),
      };
    }
  }

  const newShowCharacters: Record<string, NewShowCharacter> = {};
  if ("new_show_characters" in value) {
    if (contentType !== "tv" || !isRecord(value.new_show_characters)) {
      throw projectSaveError(400, "Invalid new show characters");
    }
    for (const [id, role] of Object.entries(value.new_show_characters)) {
      if (
        !isOptionalUuid(id) ||
        id !== id.toLowerCase() ||
        id === value.request_id.toLowerCase() ||
        !isRecord(role) ||
        !hasOnlyKeys(role, ["name", "tmdb_credit_id", "tvdb_character_id"]) ||
        ("tvdb_character_id" in role && !isOptionalId(role.tvdb_character_id)) ||
        typeof role.name !== "string" ||
        role.name.length === 0 ||
        role.name.length > 300 ||
        role.name !== role.name.trim() ||
        !("tmdb_credit_id" in role) ||
        !(
          role.tmdb_credit_id === null ||
          (typeof role.tmdb_credit_id === "string" && /^[0-9a-f]{24}$/.test(role.tmdb_credit_id))
        )
      ) {
        throw projectSaveError(400, "Invalid new show character fields");
      }
      newShowCharacters[id] = {
        name: role.name,
        tmdb_credit_id: role.tmdb_credit_id,
        ...(isPositiveId(role.tvdb_character_id)
          ? { tvdb_character_id: role.tvdb_character_id }
          : {}),
      };
    }
  }

  const cast: CastSaveRow[] = [];
  const castIds = new Set<number>();
  const assignedDrafts = new Set<string>();
  const assignedMovieDrafts = new Set<string>();
  const assignedShowDrafts = new Set<string>();
  for (const item of value.cast) {
    const row = parseCastRow(item, contentType);
    if (row.remove && value.project_id === null) {
      throw projectSaveError(400, "New projects cannot remove cast roles");
    }
    if (row.id !== undefined && castIds.has(row.id)) {
      throw projectSaveError(400, "Duplicate cast row id");
    }
    if (row.id !== undefined) castIds.add(row.id);
    if (row.game_character_id && Object.hasOwn(newGameCharacters, row.game_character_id)) {
      if (row.character_name !== newGameCharacters[row.game_character_id]) {
        throw projectSaveError(400, "Invalid assignment for a new game character");
      }
      assignedDrafts.add(row.game_character_id);
    }
    if (row.movie_character_id && Object.hasOwn(newMovieCharacters, row.movie_character_id)) {
      assignedMovieDrafts.add(row.movie_character_id);
    }
    if (row.show_character_id && Object.hasOwn(newShowCharacters, row.show_character_id)) {
      assignedShowDrafts.add(row.show_character_id);
    }
    cast.push(row);
  }
  if (assignedShowDrafts.size !== Object.keys(newShowCharacters).length) {
    throw projectSaveError(400, "Every new show character must be assigned to the cast");
  }
  if (assignedMovieDrafts.size !== Object.keys(newMovieCharacters).length) {
    throw projectSaveError(400, "Every new movie character must be assigned to the cast");
  }
  if (assignedDrafts.size !== Object.keys(newGameCharacters).length) {
    throw projectSaveError(400, "Every new game character must be assigned to the cast");
  }

  const requestId = value.request_id;
  const projectId = value.project_id;
  const expectedUpdatedAt = value.expected_updated_at;
  if (projectId === null && expectedUpdatedAt !== null) {
    throw projectSaveError(400, "New projects cannot include an update version");
  }
  return {
    request_id: requestId,
    project_id: projectId,
    expected_updated_at: expectedUpdatedAt,
    project: {
      content_id: contentId,
      content_type: contentType,
      language: requireDubbingLanguage(languageValue),
      studio_id: studioId,
      status: statusValue,
      ...(companies === undefined ? {} : { companies }),
    },
    crew,
    cast,
    ...(assignedDrafts.size > 0 ? { new_game_characters: newGameCharacters } : {}),
    ...(assignedMovieDrafts.size > 0 ? { new_movie_characters: newMovieCharacters } : {}),
    ...(assignedShowDrafts.size > 0 ? { new_show_characters: newShowCharacters } : {}),
  };
}

function recordField(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

async function validateExternalReferences(body: ProjectSaveBody, event: H3EventType) {
  const { content_id: contentId, content_type: contentType } = body.project;

  if (contentType === "movie" || contentType === "tv") {
    try {
      const tmdbClient = useTmdbClient();
      const media = await tmdbClient.fetchMediaDetails(contentId, contentType);
      if (recordField(media, "id") !== contentId) {
        throw projectSaveError(422, "The selected media does not exist in TMDB");
      }
      const credits =
        contentType === "tv"
          ? await tmdbClient.fetchMediaCredits("tv", contentId)
          : recordField(media, "credits");
      const cast = recordField(credits, "cast");
      const actorIds = new Set(
        Array.isArray(cast)
          ? cast.map((actor) => recordField(actor, "id")).filter(isPositiveId)
          : [],
      );
      for (const row of body.cast) {
        if (row.actor_id !== undefined && row.actor_id !== null && !actorIds.has(row.actor_id)) {
          throw projectSaveError(422, "A selected actor does not belong to this media");
        }
      }
      // A role registered with the save stands for one TMDB cast entry of this movie, played by
      // the actor of the row that uses it.
      for (const [draftId, role] of Object.entries(body.new_show_characters ?? {})) {
        if (role.tmdb_credit_id === null) continue;
        const entry = findTmdbCreditRole(credits, role.tmdb_credit_id);
        const users = body.cast.filter((row) => row.show_character_id === draftId);
        if (!entry || users.some((row) => row.actor_id !== entry.personId)) {
          throw projectSaveError(422, "A new show character does not match a TMDB credit");
        }
      }
      for (const [draftId, role] of Object.entries(body.new_movie_characters ?? {})) {
        if (role.tmdb_cast_id === null) continue;
        const entry = findTmdbCastEntry(credits, role.tmdb_cast_id);
        const users = body.cast.filter((row) => row.movie_character_id === draftId);
        if (!entry || users.some((row) => row.actor_id !== entry.personId)) {
          throw projectSaveError(422, "A new movie character does not match a TMDB cast entry");
        }
      }
    } catch (error) {
      if (error && typeof error === "object" && "statusCode" in error) throw error;
      const missing = error instanceof Error && /(?:TMDB API error: 404|404)/.test(error.message);
      throw projectSaveError(
        missing ? 422 : 503,
        missing
          ? "The selected media does not exist in TMDB"
          : "TMDB could not verify this save; try again",
      );
    }
  } else if (contentType === "video_game") {
    const newGameCharacters = body.new_game_characters ?? {};
    const requestedLocalIds = [
      ...new Set(
        body.cast.flatMap((row) =>
          row.game_character_id && !Object.hasOwn(newGameCharacters, row.game_character_id)
            ? [row.game_character_id]
            : [],
        ),
      ),
    ];
    if (requestedLocalIds.length > 0) {
      const { data, error } = await eqMediaRef(
        useSupabaseAdmin(event)
          .from("game_characters")
          .select("id, media:media_id!inner(id,kind,content_id)"),
        "video_game",
        contentId,
      ).in("id", requestedLocalIds);
      if (error) {
        throw projectSaveError(503, "Local game characters could not be verified; try again");
      }
      if (data.length !== requestedLocalIds.length) {
        throw projectSaveError(422, "A selected local character does not belong to this game");
      }
    }

    // The save RPC confirms that an existing project still belongs to this game.
    if (
      body.project_id !== null &&
      (body.new_game_characters || body.cast.some((row) => row.remove))
    ) {
      return;
    }
    // Local characters already belong to this game; otherwise confirm the game itself exists.
    if (requestedLocalIds.length === 0) {
      try {
        const game = await useIgdbClient().getGame(contentId);
        if (!game || game.id !== contentId) {
          throw projectSaveError(422, "The selected game does not exist in IGDB");
        }
      } catch (error) {
        if (error && typeof error === "object" && "statusCode" in error) throw error;
        throw projectSaveError(503, "IGDB could not verify this save; try again");
      }
    }
  } else if (contentType === "audiobook") {
    let book: Awaited<ReturnType<ReturnType<typeof useOpenLibraryClient>["getBook"]>>;
    try {
      book = await useOpenLibraryClient().getBook(contentId);
    } catch {
      throw projectSaveError(503, "Open Library could not verify this save; try again");
    }
    if (!book || book.id !== contentId) {
      throw projectSaveError(422, "The selected audiobook does not exist in Open Library");
    }
  } else if (contentType === "podcast") {
    let podcast: Awaited<ReturnType<ReturnType<typeof usePodcastClient>["getPodcast"]>>;
    try {
      podcast = await usePodcastClient().getPodcast(contentId);
    } catch {
      throw projectSaveError(503, "iTunes could not verify this save; try again");
    }
    if (!podcast || podcast.id !== contentId || podcast.title === `Podcast #${contentId}`) {
      throw projectSaveError(422, "The selected podcast does not exist in iTunes");
    }
  }
}

export default defineUserHandler(async (event, user) => {
  if (!canEditCatalog(user.app_metadata))
    throw projectSaveError(403, "Catalog editor access required");
  const body = parseBody(await readBody(event));
  const admin = user.app_metadata?.role === "admin";
  if (!admin && (body.project_id === null || body.cast.some((row) => row.remove))) {
    throw projectSaveError(
      403,
      "Trusted editors can only add or correct credits on existing projects",
    );
  }
  await validateExternalReferences(body, event);

  const supabase = event.context.supabaseAdmin || useSupabaseAdmin(event);
  // The trusted path never calls character-creation RPCs. Keep source-validated draft
  // names on the credit itself; already-catalogued character references are preserved.
  if (!admin) {
    for (const row of body.cast) {
      for (const [field, drafts] of [
        ["movie_character_id", body.new_movie_characters],
        ["show_character_id", body.new_show_characters],
        ["game_character_id", body.new_game_characters],
      ] as const) {
        const id = row[field];
        const draft = id && drafts?.[id];
        if (!draft) continue;
        if (row.expected?.[field])
          throw projectSaveError(
            403,
            "Cannot replace a linked character with an unregistered role",
          );
        row.character_name = typeof draft === "string" ? draft : draft.name;
        delete row[field];
      }
    }
  }
  const args = {
    p_actor_id: user.id,
    p_request_id: body.request_id,
    p_project_id: body.project_id,
    p_expected_updated_at: body.expected_updated_at,
    p_project: body.project,
    p_crew: body.crew,
    p_cast: body.cast,
  };
  const { data, error } =
    admin && body.new_game_characters
      ? await supabase.rpc("save_dubbing_project_editor_with_characters", {
          ...args,
          p_new_game_characters: body.new_game_characters,
        })
      : admin && body.new_movie_characters
        ? await supabase.rpc("save_dubbing_project_editor_with_movie_characters", {
            ...args,
            p_new_movie_characters: body.new_movie_characters,
          })
        : admin && body.new_show_characters
          ? await supabase.rpc("save_dubbing_project_editor_with_show_characters", {
              ...args,
              p_new_show_characters: body.new_show_characters,
            })
          : await supabase.rpc("save_dubbing_project_editor", args);

  if (error) {
    if (error.code === "42501") {
      // Only log fixed labels, never raw Postgres text, submitted fields, or actor IDs.
      const reason = (() => {
        switch (error.message) {
          case "Only an administrator can save dubbing projects":
            return "legacy_actor_guard";
          case "This account cannot save this dubbing project":
            return "actor_guard";
          case "Editing project settings requires an administrator":
            return "project_settings";
          case "Removing a crew assignment requires an administrator":
            return "crew_removal";
          case "Removing a credit or its voice requires an administrator":
            return "cast_removal";
          case "Dubbing project writes must use a controlled operation":
            return "controlled_write_guard";
          default:
            return "other";
        }
      })();
      console.warn("Controlled project save denied", {
        reason,
        editor: admin ? "admin" : "trusted",
      });
      throw projectSaveError(403, "Project save is not authorized");
    }
    if (["55000", "23505", "40001", "PT409", "40P01"].includes(error.code)) {
      throw projectSaveError(409, "Project data changed; reload before saving again");
    }
    if (["22023", "23503", "22P02", "22003"].includes(error.code)) {
      throw projectSaveError(422, "Project, crew or cast references are invalid");
    }
    console.error("Controlled project save failed", { code: error.code });
    throw projectSaveError(500, "Project save failed; no changes were saved");
  }

  const result = data?.[0];
  if (!result) {
    console.error("Controlled project save returned no result");
    throw projectSaveError(500, "Project save failed; no changes were saved");
  }

  // The save may have created the first project or cast credit for a media or an actor.
  await invalidateKnownContentIds();

  return {
    success: true,
    projectId: result.project_id,
    updatedAt: result.updated_at,
    auditLogId: result.audit_log_id,
    replayed: result.replayed,
  };
});
