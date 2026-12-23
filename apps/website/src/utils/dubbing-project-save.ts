import type { ProjectCompanyInput } from "./project-companies";
import type { Tables, TablesInsert } from "@app/supabase/types";
import { readProperty } from "@app/shared-logic";

export const DUBBING_PROJECT_MEDIA_TYPES = [
  "movie",
  "tv",
  "video_game",
  "audiobook",
  "podcast",
  "advertisement",
  "toy",
] as const;

export type DubbingProjectMediaType = (typeof DUBBING_PROJECT_MEDIA_TYPES)[number];

export type DubbingProjectStatus = "validated" | "pending" | "draft";

export function getEditableDubbingProjectStatus(value: string | null): DubbingProjectStatus {
  if (value === "validated" || value === "pending" || value === "draft") return value;
  return "validated";
}

export type WorkExpectedValues = Pick<
  Tables<"work">,
  "actor_id" | "character_name" | "voice_actor_id" | "performance" | "note" | "status"
> & {
  game_character_id?: Tables<"work">["game_character_id"];
  /** Sent by the movie editor, which compares the role too; other editors leave it out. */
  movie_character_id?: Tables<"work">["movie_character_id"];
  /** Sent by the show editor, like `movie_character_id` by the movie editor. */
  show_character_id?: Tables<"work">["show_character_id"];
};

export type DubbingProjectCrewSaveRow = Pick<
  Tables<"dubbing_project_crew">,
  "job_id" | "person_id"
>;

export const EDITOR_CREDIT_SELECT =
  "id, actor_id, voice_actor_id, character_name:saved_credit_character_name, game_character_id, movie_character_id, show_character_id, performance, note, status, updated_at";

export type DubbingProjectCastSaveRow = Partial<
  Pick<
    TablesInsert<"work">,
    | "actor_id"
    | "game_character_id"
    | "movie_character_id"
    | "show_character_id"
    | "voice_actor_id"
    | "performance"
    | "note"
  >
> & {
  id?: number;
  character_name?: string | null;
  expected_updated_at?: string | null;
  expected?: WorkExpectedValues;
  remove?: true;
};

export interface GameProjectCastRemoval {
  id: number;
  expected_updated_at: string | null;
  expected: WorkExpectedValues;
  remove: true;
}

export interface GameProjectCastEditorRow {
  /** Client-only stable identity for keyed rendering; never sent to the save API. */
  key: string;
  id?: number;
  character_ref: number | string | null;
  game_character_id?: string | null;
  character_name: string;
  voice_actor_id: number | null;
  performance: string;
  note: string;
  expectedUpdatedAt?: string | null;
  expected?: WorkExpectedValues;
}

export function serializeGameProjectCastRows(
  rows: readonly GameProjectCastEditorRow[],
): DubbingProjectCastSaveRow[] {
  return rows.flatMap((row) => {
    if (!row.voice_actor_id && !row.character_name) return [];
    if (
      row.id !== undefined &&
      (row.expected === undefined || row.expectedUpdatedAt === undefined)
    ) {
      throw new Error("Reload this project before saving its cast.");
    }

    return [
      {
        ...(row.id === undefined
          ? {}
          : {
              id: row.id,
              expected_updated_at: row.expectedUpdatedAt,
              expected: row.expected,
            }),
        character_name: row.character_name || null,
        game_character_id: row.game_character_id ?? null,
        voice_actor_id: row.voice_actor_id || null,
        performance: row.performance || "dialogues",
        note: row.note || null,
      },
    ];
  });
}

export interface DubbingProjectSaveRequest {
  project_id: number | null;
  expected_updated_at: string | null;
  project: {
    content_id: number;
    content_type: DubbingProjectMediaType;
    language: string;
    studio_id: number | null;
    /** The whole list; its first `studio` entry becomes `studio_id`. */
    companies?: ProjectCompanyInput[];
    status: DubbingProjectStatus;
  };
  crew: DubbingProjectCrewSaveRow[];
  cast: DubbingProjectCastSaveRow[];
  new_game_characters?: Record<string, string>;
  /** Roles to register with the save, by the draft id the cast rows carry in `movie_character_id`. */
  new_movie_characters?: Record<string, NewMovieCharacter>;
  /** Roles to register with the save, by the draft id the cast rows carry in `show_character_id`. */
  new_show_characters?: Record<string, NewShowCharacter>;
}

/** A show role registered by the save: the TMDB credit it stands for, when there is one. */
export interface NewShowCharacter {
  name: string;
  tmdb_credit_id: string | null;
  /** The TVDB character it stands for, when TVDB lists one for it. */
  tvdb_character_id?: number | null;
}

/** A film role registered by the save: the TMDB cast entry it stands for, when there is one. */
export interface NewMovieCharacter {
  name: string;
  tmdb_cast_id: number | null;
  /** The TVDB character it stands for, when TVDB lists one for it. */
  tvdb_character_id?: number | null;
}

export interface DubbingProjectSaveResponse {
  success: true;
  projectId: number;
  updatedAt: string | null;
  auditLogId: string;
  replayed: boolean;
}

export type DubbingProjectSaveTransport = (
  request: DubbingProjectSaveRequest & { request_id: string },
) => Promise<DubbingProjectSaveResponse>;

export function createRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createStableRequestIdFactory(randomUUID: () => string = createRequestId) {
  let previousPayload: string | null = null;
  let previousRequestId: string | null = null;

  return {
    forPayload(payload: unknown) {
      const fingerprint = JSON.stringify(payload);
      if (fingerprint !== previousPayload || previousRequestId === null) {
        previousPayload = fingerprint;
        previousRequestId = randomUUID();
      }
      return previousRequestId;
    },
    clear() {
      previousPayload = null;
      previousRequestId = null;
    },
  };
}

export function createDubbingProjectSaveClient(
  transport: DubbingProjectSaveTransport,
  randomUUID: () => string = createRequestId,
) {
  const requestIds = createStableRequestIdFactory(randomUUID);

  return async (request: DubbingProjectSaveRequest) => {
    const response = await transport({
      ...request,
      request_id: requestIds.forPayload(request),
    });
    requestIds.clear();
    return response;
  };
}

export function isDubbingProjectSaveConflict(error: unknown): boolean {
  const status = readProperty(error, "statusCode") ?? readProperty(error, "status");
  const dataStatus = readProperty(readProperty(error, "data"), "statusCode");
  return status === 409 || dataStatus === 409;
}

export function getDubbingProjectSaveErrorMessage(error: unknown): string {
  const data = readProperty(error, "data");
  const dataMessage = readProperty(data, "statusMessage") ?? readProperty(data, "message");
  const message = readProperty(error, "statusMessage") ?? readProperty(error, "message");
  if (isDubbingProjectSaveConflict(error)) {
    return "This project changed in another editor. Your changes are still here; reload before saving again.";
  }
  if (typeof dataMessage === "string") return dataMessage;
  if (typeof message === "string") return message;
  return "Project save failed. Your changes are still here.";
}
