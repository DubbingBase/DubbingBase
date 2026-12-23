import type { MediaEmbed } from "@app/shared-logic";
import type { Tables } from "@app/supabase/types";
import type { WorkExpectedValues } from "./dubbing-project-save";

/** Shapes loaded by the admin project editors; they mirror the Supabase selects they run. */
export interface EditorSelectOption {
  id: number;
  name: string;
}

export interface EditorProjectTab {
  id: number;
  language: string | null;
  studios: { name: string | null } | null;
}

type VoiceActorName = Pick<Tables<"voice_actors">, "firstname" | "lastname">;

export type EditorProjectCrew = Pick<Tables<"dubbing_project_crew">, "job_id" | "person_id"> & {
  voice_actors: VoiceActorName | null;
};

export type EditorProjectWork = Pick<
  Tables<"work">,
  | "id"
  | "actor_id"
  | "character_name"
  | "voice_actor_id"
  | "performance"
  | "note"
  | "status"
  | "movie_character_id"
  | "show_character_id"
> & {
  /** Nullable here although the column is not: editors tolerate rows without a version stamp. */
  updated_at: Tables<"work">["updated_at"] | null;
  voice_actors:
    | (VoiceActorName & {
        /** Optional: only selected by editors that show voice actor pictures. */
        profile_picture?: Tables<"voice_actors">["profile_picture"];
      })
    | null;
};

export type EditorProjectRecord = Pick<
  Tables<"dubbing_projects">,
  "id" | "language" | "status" | "studio_id" | "updated_at"
> & {
  /** Embedded `MEDIA_EMBED` of the project. */
  media: MediaEmbed | null;
  studios: Pick<Tables<"companies">, "name"> | null;
  project_companies: Array<{
    company_id: number;
    role: string;
    company: { name: string | null } | null;
  }>;
  work: EditorProjectWork[];
};

/** Client-only cast row fields shared by every admin project editor. */
export interface EditorCastRowBase {
  /** Client-only stable identity for keyed rendering and row actions. */
  key: string;
  id?: number;
  voice_actor_id: Tables<"work">["voice_actor_id"];
  character_name: string;
  performance: string;
  note: string;
  expectedUpdatedAt?: string | null;
  expected?: WorkExpectedValues;
}

/** A provider cast member offered by the original-actor autocomplete. */
export interface EditorTmdbCastMember {
  id: number | string;
  name: string;
  character?: string | null;
  /** TMDB's id of this cast entry in a movie's credits (not the person's id); shows have none. */
  cast_id?: number;
  profile_path?: string | null;
  roles?: { character?: string | null; credit_id?: string }[];
}
