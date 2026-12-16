interface MediaDubbingData {
  dubbingProjects?: readonly unknown[];
}

/** Existing page projections used by the shared HTML cache policy. */
export interface PublicDetailData {
  media?: MediaDubbingData | null;
  season?: {
    dubbingProjects: { has_voice_actor: boolean }[];
  } | null;
  episode?: MediaDubbingData | null;
  actor?: { voiceRoles: readonly unknown[]; dubbingReadFailed?: boolean } | null;
  voiceActor?: { workCount: number } | null;
  studio?: { dubbedProjects: readonly unknown[] } | null;
}
