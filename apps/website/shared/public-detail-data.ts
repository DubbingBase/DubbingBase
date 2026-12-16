interface MediaDubbingData {
  dubbingProjects?: readonly unknown[];
  game_data_status?: "available" | "degraded";
}

/** Existing page projections used by the shared HTML cache policy. */
export interface PublicDetailData {
  media?: MediaDubbingData | null;
  season?: {
    serie: object | null;
    dubbingProjects: { has_voice_actor: boolean }[];
  } | null;
  episode?: MediaDubbingData | null;
  actor?: { voiceRoles: readonly unknown[]; degraded?: boolean } | null;
  voiceActor?: { workCount: number } | null;
  studio?: { dubbedProjects: readonly unknown[]; degraded?: boolean } | null;
}
