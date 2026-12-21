import { requireDubbingLanguage } from "../utils/dubbing-language";
import { isWikipediaLanguage, readProperty } from "@app/shared-logic";
import { useSupabaseAdmin } from "../utils/db/client";
import { requireUser } from "../utils/auth";
import { errorFields, sendDiscordAdminNotification } from "../utils/notifications/discord";
import { queueMediaPath } from "../utils/notifications/queue-links";
import { scheduleBackgroundTask } from "../utils/background";

// Reads an optional season/episode number. Non-numeric values are treated as absent.
function parseOptionalInteger(value: unknown): number | undefined {
  if (value === undefined || value === null || isNaN(Number(value))) return undefined;
  return parseInt(String(value), 10);
}

export default defineEventHandler(async (event) => {
  // ponytail: queue responses must never be edge-cached
  const body: unknown = await readBody(event);
  const action = readProperty(body, "action");
  const mediaType = readProperty(body, "mediaType");
  const mediaId = readProperty(body, "mediaId");
  const tmdbId = readProperty(body, "tmdbId");
  const seasonNumber = readProperty(body, "seasonNumber");
  const episodeNumber = readProperty(body, "episodeNumber");
  const legacyWikipediaLanguage = readProperty(body, "language");
  const wikipedia_language = readProperty(body, "wikipedia_language");
  const dubbing_language = readProperty(body, "dubbing_language");

  if (!action || !mediaType) {
    throw createError({
      statusCode: 400,
      message: "Missing required parameters",
    });
  }
  if (typeof mediaType !== "string") {
    throw createError({
      statusCode: 400,
      message: "Invalid mediaType",
    });
  }

  const requestingUser = action === "enqueue" ? await requireUser(event) : null;

  // Only movies and shows have a Wikipedia dubbing scan.
  if (
    mediaType !== "movie" &&
    mediaType !== "tv" &&
    mediaType !== "season" &&
    mediaType !== "episode"
  ) {
    throw createError({
      statusCode: 400,
      message: "Invalid mediaType",
    });
  }

  const supabaseAdmin = useSupabaseAdmin();
  const rawTargetId = tmdbId || mediaId;
  const targetId = parseInt(String(rawTargetId), 10);

  if (isNaN(targetId)) {
    throw createError({
      statusCode: 400,
      message: `Invalid mediaId: ${String(rawTargetId)}`,
    });
  }

  const numSeason = parseOptionalInteger(seasonNumber);

  const numEpisode = parseOptionalInteger(episodeNumber);

  // Deprecated `language` remains an alias for Wikipedia source edition only.
  const rawWikipediaLanguage = wikipedia_language ?? legacyWikipediaLanguage;
  const wikipediaLanguage =
    typeof rawWikipediaLanguage === "string" && rawWikipediaLanguage.length > 0
      ? rawWikipediaLanguage
      : undefined;
  if (wikipediaLanguage && !isWikipediaLanguage(wikipediaLanguage)) {
    throw createError({
      statusCode: 400,
      message: "Invalid Wikipedia source language",
    });
  }
  const dubbingLanguage =
    dubbing_language == null ? undefined : requireDubbingLanguage(dubbing_language);

  if (action === "status") {
    const { data, error } = await supabaseAdmin.rpc("get_media_queue_status", {
      p_media_type: mediaType,
      p_tmdb_id: targetId,
      p_season_number: numSeason,
      p_episode_number: numEpisode,
      p_language: wikipediaLanguage,
      p_wikipedia_language: wikipediaLanguage,
      p_dubbing_language: dubbingLanguage,
    });

    if (error) {
      throw createError({
        statusCode: 400,
        message: error.message || "Failed to get queue status",
      });
    }
    return { data };
  } else if (action === "enqueue") {
    if (
      mediaType === "movie" ||
      mediaType === "tv" ||
      mediaType === "season" ||
      mediaType === "episode"
    ) {
      const config = useRuntimeConfig();
      if (config.tmdbApiKey) {
        const tmdbType = mediaType === "season" || mediaType === "episode" ? "tv" : mediaType;
        const res = await fetch(`https://api.themoviedb.org/3/${tmdbType}/${targetId}`, {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.tmdbApiKey}`,
            Accept: "application/json",
          },
        }).catch(() => null);
        if (res?.ok) {
          const item: unknown = await res.json().catch(() => null);
          if (readProperty(item, "adult") === true) {
            throw createError({
              statusCode: 400,
              message: "18+ adult content cannot be enqueued.",
            });
          }
        }
      }
    }

    const { error } = await supabaseAdmin.rpc("enqueue_media_fetch", {
      p_media_type: mediaType,
      p_tmdb_id: targetId,
      p_season_number: numSeason,
      p_episode_number: numEpisode,
      p_language: wikipediaLanguage,
      p_wikipedia_language: wikipediaLanguage,
      p_dubbing_language: dubbingLanguage,
      p_is_manual: true,
      p_requested_by: requestingUser?.id,
    });

    if (error) {
      if (error.message && error.message.includes("already in the")) {
        return {
          success: true,
          alreadyQueued: true,
          message: error.message,
        };
      }
      const queue = wikipediaLanguage ? "wiki_check" : "wiki_discovery";
      const mediaPath = queueMediaPath(mediaType, targetId, numSeason, numEpisode);
      const kind = mediaType === "movie" ? "Film" : "TV title";
      const context = [
        dubbingLanguage,
        wikipediaLanguage ? `Wikipedia · ${wikipediaLanguage}` : "Wikipedia discovery",
      ]
        .filter(Boolean)
        .join(" · ");
      await sendDiscordAdminNotification(
        "Could not queue a manual scan",
        `**${kind} #${targetId}**\n${context}`,
        {
          event,
          queue,
          url: mediaPath ?? "/admin/queue?status=all",
          link: { label: "Open media queue", url: "/admin/queue?status=all" },
          fields: errorFields("Queue the scan", error.message || "Failed to enqueue media"),
          color: 0xed4245,
        },
      );
      throw createError({
        statusCode: 400,
        message: error.message || "Failed to enqueue media",
      });
    }

    // Start draining now instead of waiting for the next minute tick. runTask shares an
    // already-running dispatcher in this isolate, so rapid manual adds do not stack up.
    scheduleBackgroundTask(
      event,
      async () => {
        await runTask("dispatcher", { context: event.context });
      },
      "manual-queue-kick",
    );

    return { success: true, alreadyQueued: false };
  }

  throw createError({ statusCode: 400, message: "Invalid action" });
});
