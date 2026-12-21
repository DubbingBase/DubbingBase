import type { H3Event } from "h3";
import {
  beginDiscordDigest,
  errorFields,
  shortText,
  flushDiscordDigest,
  sendDiscordAdminNotification,
} from "../utils/notifications/discord";
import {
  checkMediaDubbingSections,
  extractMediaDubbingCredits,
  type CheckSectionsResult,
  type ExtractCreditsResult,
} from "../utils/services/media-preparation";
import {
  createMediaResponseError,
  fetchMediaRequest,
  isRetryableMediaRequestError,
} from "../utils/retryable-request";
import { useSupabaseAdmin } from "../utils/db/client";
import { requireAdmin } from "../utils/auth";
import { useWikipediaCache, useCache } from "../utils";
import { extractAvailableLanguages } from "../utils/cache/wikipedia";
import { detectDubbingRegionFromWikitext } from "../utils/dubbing-region-detection";
import { areAllLlmQuotasExhausted } from "../utils/llm";
import { missingConfigByQueue } from "../utils/queue-config";
import { getErrorMessage } from "../utils/error-message";
import {
  queueRequesterRpcArgs,
  validateCheckPayload,
  validateDiscoveryPayload,
  validateExtractPayload,
} from "../utils/queue-payload";
import { wikiCheckDisposition } from "../utils/wiki-check-disposition";
import type { Database, Json } from "@app/supabase/types";
import { eqMediaRef, MEDIA_FILTER_EMBED, readProperty } from "@app/shared-logic";
import { queueMediaPath } from "../utils/notifications/queue-links";
import { buildScanMetadata } from "../utils/scan-metadata";
import { resolveInternalSecret } from "../utils/internal-secret";

// One message per request: the queue worker processes messages one after another, so provider
// calls are never fanned out in parallel.
const FAST_QUEUE_BATCH_SIZE = 1;
const FAST_QUEUE_VISIBILITY_TIMEOUT_SECONDS = 180;
// Reads (= attempts) after which a request that keeps failing is archived as failed.
const MAX_RETRY_ATTEMPTS = 10;
// One admin notice per queue and hour while a required secret is missing, not one per cron tick.
const MISSING_CONFIG_NOTICE_INTERVAL_MS = 60 * 60 * 1000;
const lastMissingConfigNoticeAt = new Map<string, number>();

type QueueMessage = Database["public"]["Functions"]["pop_media_queue_batch"]["Returns"][number];
type QueuePopResult = {
  data: QueueMessage[] | null;
  error: { message: string } | null;
};
type QueuePayload = {
  tmdb_id: number;
  media_type: "movie" | "tv" | "season" | "episode";
  season_number?: number;
  episode_number?: number;
  /** Deprecated alias for the Wikipedia source edition only. */
  language?: string;
  wikipedia_language?: string;
  dubbing_language?: string;
  requested_by?: string;
  page_id?: number;
  section_indexes?: number[];
  is_manual?: boolean;
  priority?: "high" | "normal";
  wiki_id?: string;
  title?: string;
  page_title?: string;
  revision_id?: number;
  poster_path?: string;
  section_headings?: string[];
};
type QueueItemResult = Record<string, unknown>;

class WikiCheckArchiveFailure extends Error {
  constructor(
    readonly kind: "rpc_error" | "unconfirmed",
    message: string,
  ) {
    super(message);
    this.name = "WikiCheckArchiveFailure";
  }
}

function assertWikiCheckArchived(
  archived: boolean | null,
  error: { message: string } | null,
  msgId: number,
): void {
  if (error) throw new WikiCheckArchiveFailure("rpc_error", error.message);
  if (archived !== true) {
    throw new WikiCheckArchiveFailure(
      "unconfirmed",
      `Wiki check item ${msgId} was not confirmed archived; it may already be finalized.`,
    );
  }
}

function getStringProperty(value: unknown, key: string): string | undefined {
  const property = readProperty(value, key);
  return typeof property === "string" ? property : undefined;
}

function parseQueuePayload(value: Json): QueuePayload | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  const mediaType = value.media_type;
  if (
    typeof value.tmdb_id !== "number" ||
    (mediaType !== "movie" &&
      mediaType !== "tv" &&
      mediaType !== "season" &&
      mediaType !== "episode")
  ) {
    return null;
  }

  const sectionIndexes = value.section_indexes;
  const parsedSectionIndexes =
    Array.isArray(sectionIndexes) &&
    sectionIndexes.every((index): index is number => typeof index === "number")
      ? sectionIndexes
      : undefined;

  return {
    tmdb_id: value.tmdb_id,
    media_type: mediaType,
    ...(typeof value.season_number === "number" ? { season_number: value.season_number } : {}),
    ...(typeof value.episode_number === "number" ? { episode_number: value.episode_number } : {}),
    ...(typeof value.language === "string" ? { language: value.language } : {}),
    ...(typeof value.wikipedia_language === "string"
      ? { wikipedia_language: value.wikipedia_language }
      : {}),
    ...(typeof value.dubbing_language === "string"
      ? { dubbing_language: value.dubbing_language }
      : {}),
    ...(typeof value.requested_by === "string" ? { requested_by: value.requested_by } : {}),
    ...(typeof value.page_id === "number" ? { page_id: value.page_id } : {}),
    ...(parsedSectionIndexes ? { section_indexes: parsedSectionIndexes } : {}),
    ...(typeof value.is_manual === "boolean" ? { is_manual: value.is_manual } : {}),
    ...(value.priority === "high" || value.priority === "normal"
      ? { priority: value.priority }
      : {}),
    ...(typeof value.wiki_id === "string" ? { wiki_id: value.wiki_id } : {}),
    ...(typeof value.title === "string" ? { title: value.title } : {}),
    ...(typeof value.page_title === "string" ? { page_title: value.page_title } : {}),
    ...(typeof value.revision_id === "number" ? { revision_id: value.revision_id } : {}),
    ...(typeof value.poster_path === "string" ? { poster_path: value.poster_path } : {}),
    ...(Array.isArray(value.section_headings) &&
    value.section_headings.every((heading) => typeof heading === "string")
      ? { section_headings: value.section_headings }
      : {}),
  };
}

// Queue worker requests share a digest. A manual run owns its own digest.
export default defineEventHandler(async (event) => {
  if (event.context.discordDigestScope) return handleQueueRequest(event);
  beginDiscordDigest(event);
  try {
    return await handleQueueRequest(event);
  } finally {
    await flushDiscordDigest(event);
  }
});

async function handleQueueRequest(event: H3Event) {
  // ponytail: cron-driven queue responses must never be edge-cached
  const internalSecret = getHeader(event, "x-internal-secret");
  const authHeader = getHeader(event, "authorization");
  const apiKeyHeader = getHeader(event, "apikey");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const config = useRuntimeConfig(event);
  const secretKey = resolveInternalSecret(config.supabaseSecretKey);
  const isInternalTrigger =
    Boolean(secretKey) &&
    ((Boolean(internalSecret) && internalSecret === secretKey) ||
      (Boolean(bearerToken) && bearerToken === secretKey) ||
      (Boolean(apiKeyHeader) && apiKeyHeader === secretKey));

  if (!isInternalTrigger) {
    await requireAdmin(event);
  }

  try {
    let targetQueueParam: string | undefined = undefined;

    try {
      const query = getQuery(event);
      if (query.queue && typeof query.queue === "string") {
        targetQueueParam = query.queue.trim().toLowerCase();
      }

      const body: unknown = await readBody(event);
      const bodyQueue = getStringProperty(body, "queue");
      if (bodyQueue) {
        targetQueueParam = bodyQueue.trim().toLowerCase();
      }
    } catch {
      // Ignore body/query parse errors
    }

    // Normalize targetQueueParam strictly (no backward compatibility aliases)
    let specificQueue: "wiki_extract" | "wiki_scan" | null = null;
    if (targetQueueParam) {
      if (targetQueueParam === "extract" || targetQueueParam === "wiki_extract") {
        specificQueue = "wiki_extract";
      } else if (
        ["check", "wiki_check", "discovery", "wiki_discovery", "scan", "wiki_scan"].includes(
          targetQueueParam,
        )
      ) {
        specificQueue = "wiki_scan";
      } else {
        throw createError({
          statusCode: 400,
          statusMessage: `Invalid queue name: ${targetQueueParam}. Must be 'scan' or 'extract'.`,
        });
      }
    }

    const supabaseAdmin = useSupabaseAdmin(event);
    // Queue check/extract refreshes Wikipedia section data to revalidate queue indexes.
    const cache = useCache();

    // Step 1: Pop a message based on queue selection / priority order
    // ponytail: check all quotas before dequeuing extract — if all models exhausted, keep element queued
    // A missing secret fails every request alike: leave the queue untouched (no read, no attempt
    // consumed) so everything is processed once the secret is set.
    const missingConfig = missingConfigByQueue();
    const blockedByConfig = specificQueue ? missingConfig[specificQueue] : [];
    if (specificQueue && blockedByConfig.length > 0) {
      const now = Date.now();
      const lastNotice = lastMissingConfigNoticeAt.get(specificQueue) ?? 0;
      console.error(
        `[QUEUE] ${specificQueue} paused: missing configuration ${blockedByConfig.join(", ")}`,
      );
      if (now - lastNotice >= MISSING_CONFIG_NOTICE_INTERVAL_MS) {
        lastMissingConfigNoticeAt.set(specificQueue, now);
        await sendDiscordAdminNotification(
          "Queue Paused: Missing Configuration",
          `Queue: ${specificQueue}\nMissing: ${blockedByConfig.join(", ")}\nAction: processing is paused and requests stay queued untouched until the secret is configured.`,
          {
            event,
            url: "/admin/queue",
            summary: `${specificQueue} paused · missing ${blockedByConfig.join(", ")}`,
            queue: specificQueue,
            color: 0xed4245,
          },
        );
      }
      return {
        ok: false,
        processed: 0,
        results: [],
        queue: specificQueue,
        reason: "missing_config",
        missing: blockedByConfig,
        message: `${specificQueue} is paused: missing ${blockedByConfig.join(", ")} (requests remain queued)`,
      };
    }
    const skipExtract = areAllLlmQuotasExhausted() || missingConfig.wiki_extract.length > 0;
    if (skipExtract) {
      console.warn(
        "[QUEUE] wiki_extract skipped: all LLM quotas exhausted (cached) or Gemini key missing",
      );
    }
    let targetQueue: "wiki_extract" | "wiki_scan" = specificQueue ?? "wiki_extract";
    let queueRes: QueuePopResult;
    let popRpcName: "pop_media_queue_message" | "pop_media_queue_batch" = "pop_media_queue_message";

    if (specificQueue) {
      if (specificQueue === "wiki_extract" && skipExtract) {
        return {
          ok: true,
          processed: 0,
          results: [],
          queue: "wiki_extract",
          reason: "quota_exhausted",
          message: "All LLM quotas exhausted, extract queue skipped (element remains queued)",
        };
      }
      popRpcName =
        specificQueue === "wiki_extract" ? "pop_media_queue_message" : "pop_media_queue_batch";
      queueRes =
        specificQueue === "wiki_extract"
          ? await supabaseAdmin.rpc("pop_media_queue_message", {
              p_queue_name: specificQueue,
              p_vt_seconds: 90,
            })
          : await supabaseAdmin.rpc("pop_media_queue_batch", {
              p_queue_name: specificQueue,
              p_vt_seconds: FAST_QUEUE_VISIBILITY_TIMEOUT_SECONDS,
              p_batch_size: FAST_QUEUE_BATCH_SIZE,
            });
    } else {
      // Priority 1: wiki_extract (LLM ready) — skip if quotas exhausted
      if (!skipExtract) {
        popRpcName = "pop_media_queue_message";
        queueRes = await supabaseAdmin.rpc("pop_media_queue_message", {
          p_queue_name: "wiki_extract",
          p_vt_seconds: 90,
        });
        targetQueue = "wiki_extract";
      } else {
        queueRes = { data: [], error: null };
      }

      // Priority 2: wiki_scan resolves metadata, then checks the current language page.
      if (
        missingConfig.wiki_scan.length === 0 &&
        !queueRes.error &&
        (!queueRes.data || queueRes.data.length === 0)
      ) {
        popRpcName = "pop_media_queue_batch";
        queueRes = await supabaseAdmin.rpc("pop_media_queue_batch", {
          p_queue_name: "wiki_scan",
          p_vt_seconds: FAST_QUEUE_VISIBILITY_TIMEOUT_SECONDS,
          p_batch_size: FAST_QUEUE_BATCH_SIZE,
        });
        targetQueue = "wiki_scan";
      }
    }

    const { data: rawQueueItems, error: popError } = queueRes;

    if (popError) {
      console.error(`[QUEUE] RPC ${popRpcName} error on ${targetQueue}:`, popError);
      throw new Error(`RPC ${popRpcName} failed for ${targetQueue}: ${JSON.stringify(popError)}`);
    }

    if (!rawQueueItems || rawQueueItems.length === 0) {
      console.log(`[QUEUE] No pending items in ${specificQueue ?? "any queue"}`);
      return {
        ok: true,
        processed: 0,
        results: [],
        queue: targetQueue,
        reason: "no_pending_items",
        message: `No pending items found in ${specificQueue ?? "any queue"} (items may be locked in visibility timeout or the queue is empty).`,
      };
    }

    const pendingArchiveIds: number[] = [];
    const processQueueItem = async (firstMsg: QueueMessage) => {
      const msgId = Number(firstMsg.msg_id);
      const readCt = Number(firstMsg.read_ct);
      const payload = parseQueuePayload(firstMsg.message);

      if (!payload) {
        const errorMessage = "Malformed message payload: missing tmdb_id or invalid media_type";
        const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
          "archive_media_queue_message_with_error",
          {
            p_queue_name: targetQueue,
            p_msg_id: msgId,
            p_error: errorMessage,
          },
        );
        if (targetQueue === "wiki_scan") {
          const archiveState = archiveError
            ? `archiving failed: ${archiveError.message}; item remains subject to queue visibility timeout`
            : archived === false
              ? "archive RPC reported that the item was not archived; visibility timeout permits retry"
              : archived === true
                ? "item archived as a non-retryable error"
                : "archive state was not confirmed; visibility timeout permits retry";
          await sendDiscordAdminNotification(
            "Wikipedia Queue Error",
            `TMDB ID: unavailable\nWikipedia language: unknown\nQueue: wiki_scan\nOperation: validate queue payload\nError: ${errorMessage}${archiveError ? `\nArchive error: ${archiveError.message}` : ""}\nAction: ${archiveState}.`,
            {
              event,
              summary: `Invalid payload for item #${msgId} · ${shortText(archiveState, 90)}`,
              url: `/admin/queue?queue=${targetQueue}&status=all`,
              fields: errorFields("validate queue payload", errorMessage, [
                {
                  name: "Archive",
                  value: shortText(
                    `${archiveState}${archiveError ? `: ${archiveError.message}` : ""}`,
                    300,
                  ),
                },
              ]),
              queue: "wiki_scan",
              color: 0xed4245,
            },
          );
        }
        return {
          ok: false,
          processed: 1,
          results: [
            {
              id: msgId,
              ok: false,
              error: errorMessage,
            },
          ],
          queue: targetQueue,
        };
      }

      const results: QueueItemResult[] = [];
      let mediaTitle = payload.title || `Media #${payload.tmdb_id}`;
      const mediaPath = queueMediaPath(
        payload.media_type,
        payload.tmdb_id,
        payload.season_number,
        payload.episode_number,
      );
      const adminQueuePath = `/admin/queue?queue=${targetQueue}&status=all`;
      const notificationUrl = mediaPath ?? adminQueuePath;
      const mediaScope = [
        { movie: "Film", tv: "Show", season: "Show", episode: "Show" }[payload.media_type],
        ...(payload.season_number === undefined ? [] : [`S${payload.season_number}`]),
        ...(payload.episode_number === undefined ? [] : [`E${payload.episode_number}`]),
      ].join(" ");
      const wikipediaSource = payload.wikipedia_language || payload.language;
      const queueStage =
        targetQueue === "wiki_extract"
          ? "wiki_extract"
          : wikipediaSource
            ? "wiki_scan"
            : "wiki_discovery";
      const scanTag = [
        mediaScope,
        payload.dubbing_language,
        wikipediaSource ? `WP ${wikipediaSource}` : "Discovery",
      ]
        .filter(Boolean)
        .join(" · ");
      const deferForRetry = async (
        errorMsg: string,
        delaySeconds = 60,
        context?: { operation?: string; details?: string },
      ) => {
        // A failure that never goes away (bad key, unreachable service, page that always breaks)
        // must not retry forever: past the cap the request is archived with its error so it shows
        // up under "Needs attention" instead of looping silently.
        if (readCt >= MAX_RETRY_ATTEMPTS) {
          const giveUpMessage = `Gave up after ${readCt} attempts: ${errorMsg}`;
          const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
            "archive_media_queue_message_with_error",
            { p_queue_name: targetQueue, p_msg_id: msgId, p_error: giveUpMessage },
          );
          if (!archiveError && archived === true) {
            results.push({ id: msgId, ok: false, error: giveUpMessage });
            await sendDiscordAdminNotification(
              "Queue Item Failed",
              `Media: **${mediaTitle}** (${payload.media_type}, TMDB ${payload.tmdb_id})\nQueue: ${targetQueue}\nOperation: ${context?.operation ?? "process queue item"}\nError: ${giveUpMessage}\nAction: archived as failed after ${readCt} attempts.`,
              {
                event,
                subject: mediaTitle,
                url: notificationUrl,
                tag: scanTag,
                summary: `Gave up after ${readCt} attempts: ${shortText(errorMsg, 110)}`,
                fields: errorFields(context?.operation ?? "process queue item", errorMsg),
                queue: queueStage,
                color: 0xed4245,
              },
            );
            return { ok: false, processed: 1, results, queue: targetQueue };
          }
          console.error(
            `[QUEUE] Could not archive ${msgId} after ${readCt} attempts; retrying instead:`,
            archiveError?.message ?? "archive was not confirmed",
          );
        }
        const { error } = await supabaseAdmin.rpc("delay_media_queue_message", {
          p_queue_name: targetQueue,
          p_msg_id: msgId,
          p_delay_seconds: delaySeconds,
        });
        if (error) {
          console.error(`[QUEUE] Failed to defer ${msgId}:`, error);
        }
        if (targetQueue === "wiki_scan") {
          const wikipediaLanguage = payload.wikipedia_language || payload.language || "unknown";
          await sendDiscordAdminNotification(
            "Wikipedia Queue Error",
            `Media: **${mediaTitle}** (${payload.media_type}, TMDB ${payload.tmdb_id})\nWikipedia language: ${wikipediaLanguage}\nQueue: wiki_scan\nOperation: ${context?.operation ?? "process Wikipedia scan"}\nError: ${errorMsg}${context?.details ? `\n${context.details}` : ""}${error ? `\nRetry scheduling error: ${error.message}` : ""}\nAction: ${error ? "retry scheduling failed" : `retry scheduled in ${delaySeconds} seconds`}.`,
            {
              event,
              subject: mediaTitle,
              url: notificationUrl,
              tag: scanTag,
              summary: `${context?.operation ?? "Wikipedia request"} failed: ${shortText(errorMsg, 110)} · ${error ? "could not schedule retry" : `retry in ${delaySeconds}s`}`,
              routine: !error && readCt > 1,
              fields: errorFields(context?.operation ?? "process Wikipedia scan", errorMsg),
              queue: queueStage,
              color: 0xed4245,
            },
          );
        }
        results.push({
          id: msgId,
          ok: false,
          error: errorMsg,
          retryable: true,
        });
        return { ok: false, processed: 1, results, queue: targetQueue };
      };

      // -------------------------------------------------------------------------
      // QUEUE 1: wiki_scan (Wikidata sitelink discovery & language fan-out)
      // -------------------------------------------------------------------------
      if (targetQueue === "wiki_scan" && !payload.wikipedia_language && !payload.language) {
        const valid = validateDiscoveryPayload(payload);
        if (!valid.ok) {
          const errMsg = `Broken queue element: ${valid.reason}`;
          await supabaseAdmin.rpc("archive_media_queue_message_with_error", {
            p_queue_name: targetQueue,
            p_msg_id: msgId,
            p_error: errMsg,
          });
          results.push({ id: msgId, ok: false, error: errMsg });
          await sendDiscordAdminNotification(
            "Queue Discovery Failed",
            `Discovery failed for **${mediaTitle}** (ID ${payload.tmdb_id}):\n\`\`\`\n${errMsg}\n\`\`\``,
            {
              event,
              subject: mediaTitle,
              url: notificationUrl,
              tag: scanTag,
              summary: `Discovery failed: ${errMsg}`,
              fields: errorFields("discovery", errMsg),
              queue: queueStage,
            },
          );
          return { ok: true, processed: 1, results, queue: targetQueue };
        }
        try {
          let wikiId: string | undefined = payload.wiki_id;
          let posterPath = payload.poster_path;

          if (!wikiId) {
            const tmdbType =
              payload.media_type === "season" || payload.media_type === "episode"
                ? "tv"
                : payload.media_type;

            const config = useRuntimeConfig(event);
            const response = await fetchMediaRequest(
              `https://api.themoviedb.org/3/${tmdbType}/${payload.tmdb_id}?append_to_response=external_ids`,
              {
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${config.tmdbApiKey}`,
                  Accept: "application/json",
                },
                signal: AbortSignal.timeout(5000),
              },
            );

            if (!response.ok) throw createMediaResponseError("TMDB", response);

            const movie: unknown = await response.json();
            mediaTitle =
              getStringProperty(movie, "title") ||
              getStringProperty(movie, "name") ||
              "Unknown title";
            wikiId = getStringProperty(readProperty(movie, "external_ids"), "wikidata_id");
            posterPath = getStringProperty(movie, "poster_path");

            if (readProperty(movie, "adult") === true) {
              pendingArchiveIds.push(msgId);

              await sendDiscordAdminNotification(
                "Queue Discovery Skipped (18+ Adult Content)",
                `**${mediaTitle}** (${payload.media_type} ${payload.tmdb_id}) is marked as adult content and was excluded.`,
                {
                  event,
                  subject: mediaTitle,
                  url: notificationUrl,
                  tag: scanTag,
                  summary: "18+ content excluded",
                  queue: queueStage,
                  routine: true,
                },
              );

              return {
                ok: true,
                processed: 1,
                results: [{ id: msgId, ok: true, changes: 0, note: "18+ skipped" }],
              };
            }
          }

          if (!wikiId) {
            const errMsg = `No Wikidata ID found for ${payload.media_type} ${payload.tmdb_id}.`;
            await supabaseAdmin.rpc("archive_media_queue_message_with_error", {
              p_queue_name: targetQueue,
              p_msg_id: msgId,
              p_error: errMsg,
            });

            await sendDiscordAdminNotification(
              "Queue Discovery Skipped",
              `No Wikidata ID found for **${mediaTitle}** (${payload.media_type} ${payload.tmdb_id}). Discovery archived.`,
              {
                event,
                subject: mediaTitle,
                url: notificationUrl,
                tag: scanTag,
                summary: "No Wikidata ID found; discovery archived",
                queue: queueStage,
                routine: true,
              },
            );

            return {
              ok: true,
              processed: 1,
              results: [{ id: msgId, ok: false, error: errMsg }],
            };
          }

          const wikipediaCache = useWikipediaCache(cache);
          const entity = await wikipediaCache.getAllSitelinksEntity(wikiId);
          const sitelinks = entity.entities[wikiId]?.sitelinks;
          const allLanguages = extractAvailableLanguages(sitelinks);
          const maxLanguagesPerDiscovery = 10;
          // Keep ranked discovery fan-out capped to avoid overwhelming downstream checks.
          const availableLanguages = allLanguages.slice(0, maxLanguagesPerDiscovery);

          console.log(
            `[QUEUE] Discovered ${allLanguages.length} languages for ${mediaTitle} (ranked, top ${maxLanguagesPerDiscovery} of ${allLanguages.length} enqueued)`,
          );

          if (availableLanguages.length === 0) {
            const wikidataUrl = `https://www.wikidata.org/wiki/${wikiId}`;
            const errMsg = `No Wikipedia sitelinks found on Wikidata (${wikidataUrl}).`;

            await supabaseAdmin.rpc("archive_media_queue_message_with_error", {
              p_queue_name: targetQueue,
              p_msg_id: msgId,
              p_error: errMsg,
            });

            await sendDiscordAdminNotification(
              "Queue Discovery: No Wikipedia Pages",
              `No Wikipedia pages found for **${mediaTitle}** (${payload.media_type} ${payload.tmdb_id}).\n\`\`\`\n${errMsg}\n\`\`\`\n🔗 **Wikidata Item:** ${wikidataUrl}`,
              {
                event,
                subject: mediaTitle,
                url: notificationUrl,
                tag: scanTag,
                summary: "No Wikipedia pages found",
                queue: queueStage,
                routine: true,
                link: { label: "Wikidata", url: wikidataUrl },
              },
            );

            return {
              ok: true,
              processed: 1,
              results: [{ id: msgId, ok: false, error: errMsg }],
            };
          }

          // Fan out into the same wiki_scan queue with resolved metadata attached.
          // The per-language enqueues are independent RPCs, so issue them together.
          const enqueueOutcomes = await Promise.all(
            availableLanguages.map(async (wikipediaLanguage) => {
              const pageTitle = sitelinks?.[`${wikipediaLanguage.replace(/-/g, "_")}wiki`]?.title;
              if (!pageTitle) return "skipped";
              const { error: enqueueError } = await supabaseAdmin.rpc("enqueue_media_fetch", {
                p_tmdb_id: payload.tmdb_id,
                p_media_type: payload.media_type,
                p_season_number: payload.season_number ?? undefined,
                p_episode_number: payload.episode_number ?? undefined,
                p_language: wikipediaLanguage,
                p_wikipedia_language: wikipediaLanguage,
                p_dubbing_language: valid.value.dubbingLanguage,
                p_wiki_id: wikiId,
                p_title: mediaTitle,
                p_page_title: pageTitle,
                p_poster_path: posterPath,
                p_is_manual: payload.is_manual ?? false,
                ...queueRequesterRpcArgs(valid.value.requestedBy),
              });
              if (!enqueueError) return "enqueued";
              if (
                enqueueError.message?.includes("already in the") ||
                enqueueError.message?.includes("already exists for")
              ) {
                return "deduped";
              }
              console.error(
                `[QUEUE] Failed to enqueue language ${wikipediaLanguage}:`,
                enqueueError,
              );
              return "failed";
            }),
          );
          const enqueuedCount = enqueueOutcomes.filter((o) => o === "enqueued").length;
          const alreadyEnqueuedCount = enqueueOutcomes.filter((o) => o === "deduped").length;

          pendingArchiveIds.push(msgId);

          results.push({
            id: msgId,
            ok: true,
            changes: 0,
            note: `Enqueued ${enqueuedCount} language checks for ${mediaTitle}`,
          });

          await sendDiscordAdminNotification(
            "Queue Discovery Completed",
            `Discovered **${allLanguages.length} language(s)** for **${mediaTitle}** (${payload.media_type} ${payload.tmdb_id}) [top ${maxLanguagesPerDiscovery}].\n• Enqueued **${enqueuedCount}** new checks\n• **${alreadyEnqueuedCount}** skipped/deduped.`,
            {
              event,
              subject: mediaTitle,
              url: notificationUrl,
              tag: scanTag,
              summary: `${allLanguages.length} language(s) found · ${enqueuedCount} queued · ${alreadyEnqueuedCount} already queued`,
              queue: queueStage,
              routine: true,
            },
          );
        } catch (err) {
          const errMsg = getErrorMessage(err);
          console.error(`[QUEUE] Error in discovery job ${msgId}:`, errMsg);

          if (isRetryableMediaRequestError(err)) {
            return deferForRetry(errMsg);
          }

          await supabaseAdmin.rpc("archive_media_queue_message_with_error", {
            p_queue_name: targetQueue,
            p_msg_id: msgId,
            p_error: errMsg,
          });

          results.push({ id: msgId, ok: false, error: errMsg });

          await sendDiscordAdminNotification(
            "Queue Discovery Failed",
            `Discovery failed for **${mediaTitle}** (ID ${payload.tmdb_id}):\n\`\`\`\n${errMsg}\n\`\`\``,
            {
              event,
              subject: mediaTitle,
              url: notificationUrl,
              tag: scanTag,
              summary: `Discovery failed: ${errMsg}`,
              fields: errorFields("discovery", errMsg),
              queue: queueStage,
            },
          );
        }

        return {
          ok: true,
          processed: results.length,
          results,
          queue: targetQueue,
        };
      }

      // -------------------------------------------------------------------------
      // QUEUE 2: wiki_scan (Instant TOC fetch + regex check -> enqueues to extract)
      // -------------------------------------------------------------------------
      if (targetQueue === "wiki_scan") {
        const valid = validateCheckPayload(payload);
        if (!valid.ok) {
          const errMsg = `Broken queue element: ${valid.reason}`;
          const wikipediaLanguage = payload.wikipedia_language || payload.language || "unknown";
          const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
            "archive_media_queue_message_with_error",
            {
              p_queue_name: targetQueue,
              p_msg_id: msgId,
              p_error: errMsg,
            },
          );
          const archiveState = archiveError
            ? `archiving failed: ${archiveError.message}; visibility timeout permits retry`
            : archived === false
              ? "archive RPC reported that the item was not archived; visibility timeout permits retry"
              : archived === true
                ? "item archived as a non-retryable error"
                : "archive state was not confirmed; visibility timeout permits retry";
          results.push({ id: msgId, ok: false, changes: 0, error: errMsg });
          await sendDiscordAdminNotification(
            "Wikipedia Queue Error",
            `Media: **${mediaTitle}** (${payload.media_type}, TMDB ${payload.tmdb_id})\nWikipedia language: ${wikipediaLanguage}\nQueue: wiki_scan\nOperation: validate queue payload\nError: ${errMsg}${archiveError ? `\nArchive error: ${archiveError.message}` : ""}\nAction: ${archiveState}.`,
            {
              event,
              subject: mediaTitle,
              url: notificationUrl,
              tag: scanTag,
              summary: `Invalid payload: ${errMsg}`,
              fields: errorFields("validate queue payload", errMsg),
              queue: queueStage,
              color: 0xed4245,
            },
          );
          return { ok: true, processed: 1, results, queue: targetQueue };
        }
        const wikipediaLanguage = valid.value.wikipediaLanguage;
        let operation = "fetch Wikipedia page and headings";
        let enqueueRegionResults: Array<{
          language: string;
          sectionIndexes: number[];
          status: "enqueued" | "already_queued" | "already_exists" | "failed";
          details?: string;
        }> = [];
        try {
          let checkResult: CheckSectionsResult;

          // Bypass only volatile Wikipedia section metadata so the queued check
          // validates against the page as it exists on this cron tick.
          checkResult = await checkMediaDubbingSections({
            tmdbId: payload.tmdb_id,
            type: payload.media_type,
            wikipediaLanguage,
            seasonNumber: payload.season_number,
            episodeNumber: payload.episode_number,
            ...(payload.wiki_id && payload.title && payload.page_title
              ? {
                  resolvedMetadata: {
                    title: payload.title,
                    wikiId: payload.wiki_id,
                    pageTitle: payload.page_title,
                  },
                }
              : {}),
            cache,
          });

          if (checkResult.title) {
            mediaTitle = checkResult.title;
          }

          if (checkResult.isAdult) {
            const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
              "archive_wiki_scan_with_outcome",
              {
                p_msg_id: msgId,
                p_archive_reason: "adult_content_excluded",
                p_archive_details: JSON.stringify({
                  details: "Adult content was excluded before section classification.",
                  skipped: [],
                }),
                p_detected_regions: [],
                p_candidate_sections: [],
              },
            );
            assertWikiCheckArchived(archived, archiveError, msgId);
            await sendDiscordAdminNotification(
              "Wikipedia Check Archived — Adult Content",
              `Media: **${mediaTitle}** (${payload.media_type})\nTMDB ID: ${payload.tmdb_id}\nWikipedia language: ${wikipediaLanguage}\nQueue: wiki_scan\nResult: adult_content_excluded\nAction: archived — no extraction created.`,
              {
                event,
                subject: mediaTitle,
                url: notificationUrl,
                tag: scanTag,
                summary: "18+ content excluded",
                routine: true,
                queue: queueStage,
                color: 0xfee75c,
              },
            );
            return {
              ok: true,
              processed: 1,
              results: [{ id: msgId, ok: true, changes: 0, note: "18+ skipped" }],
              queue: targetQueue,
            };
          }

          if (!checkResult.ok || typeof checkResult.pageId !== "number") {
            const errorMsg =
              checkResult.error || "Wikipedia check returned an invalid page response.";
            if (checkResult.retryable) return deferForRetry(errorMsg);
            const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
              "archive_media_queue_message_with_error",
              {
                p_queue_name: targetQueue,
                p_msg_id: msgId,
                p_error: errorMsg,
              },
            );
            const archiveState = archiveError
              ? `archiving failed: ${archiveError.message}; visibility timeout permits retry`
              : archived === false
                ? "archive RPC reported that the item was not archived; visibility timeout permits retry"
                : archived === true
                  ? "item archived as a non-retryable error"
                  : "archive state was not confirmed; visibility timeout permits retry";
            results.push({ id: msgId, ok: false, changes: 0, error: errorMsg });
            await sendDiscordAdminNotification(
              "Wikipedia Queue Error",
              "Media: **" +
                mediaTitle +
                "** (" +
                payload.media_type +
                ", TMDB " +
                payload.tmdb_id +
                ")\nWikipedia language: " +
                wikipediaLanguage +
                "\nQueue: wiki_scan\nOperation: resolve Wikipedia page and candidate sections\nError: " +
                errorMsg +
                (archiveError ? "\nArchive error: " + archiveError.message : "") +
                "\nAction: " +
                archiveState +
                ".",
              {
                event,
                subject: mediaTitle,
                url: notificationUrl,
                tag: scanTag,
                summary: `Wikipedia page unavailable · ${shortText(errorMsg, 100)} · ${archived === true && !archiveError ? "archived" : "archive unconfirmed"}`,
                fields: errorFields("resolve Wikipedia page and candidate sections", errorMsg),
                queue: queueStage,
                color: 0xed4245,
              },
            );
            return { ok: true, processed: 1, results, queue: targetQueue };
          }

          const sectionCandidates =
            checkResult.sectionCandidates ??
            (checkResult.sectionIndexes ?? []).map((index) => ({
              index,
              heading: "",
              headingKind: "generic_cast" as const,
            }));
          const candidateMetadata = sectionCandidates.map((candidate) => ({
            index: candidate.index,
            heading: candidate.heading,
            heading_kind: candidate.headingKind,
          }));
          const pageId = checkResult.pageId;
          const wikiUrl = checkResult.wikipediaUrl;
          if (sectionCandidates.length === 0) {
            const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
              "archive_wiki_scan_with_outcome",
              {
                p_msg_id: msgId,
                p_archive_reason: "no_candidate_sections",
                p_archive_details: JSON.stringify({ skipped: [] }),
                p_detected_regions: [],
                p_candidate_sections: candidateMetadata,
              },
            );
            assertWikiCheckArchived(archived, archiveError, msgId);
            results.push({
              id: msgId,
              ok: true,
              changes: 0,
              note: "no_candidate_sections",
            });
            await sendDiscordAdminNotification(
              "Wikipedia Check Archived — No Candidate Sections",
              "Media: **" +
                mediaTitle +
                "** (" +
                payload.media_type +
                ")\nTMDB ID: " +
                payload.tmdb_id +
                "\nWikipedia language: " +
                wikipediaLanguage +
                "\nWikipedia: " +
                (wikiUrl || "unavailable") +
                "\nQueue: wiki_scan\nResult: no_candidate_sections\nAction: archived — no extraction created.",
              {
                event,
                subject: mediaTitle,
                url: notificationUrl,
                tag: scanTag,
                summary: "No candidate sections",
                routine: true,
                queue: queueStage,
                ...(wikiUrl ? { link: { label: "Wikipedia", url: wikiUrl } } : {}),
              },
            );
            return { ok: true, processed: 1, results, queue: targetQueue };
          }

          const wikipediaCache = useWikipediaCache(cache);
          operation = "fetch candidate section wikitext";
          const candidateContents = await Promise.all(
            sectionCandidates.map(async (candidate) => {
              const sectionId = String(candidate.index);
              let section = await wikipediaCache.getPageSectionAsWikitext(
                pageId,
                sectionId,
                wikipediaLanguage,
                checkResult.revisionId,
              );
              let wikitext = section.parse?.wikitext;
              if (checkResult.revisionId && section.parse?.revid !== checkResult.revisionId) {
                const retryError = new Error(
                  "Wikipedia section revision did not match the checked TOC revision",
                );
                retryError.name = "RetryableQueueItemError";
                throw retryError;
              }
              if (typeof wikitext !== "string") {
                // Refresh the TOC once before retrying a possibly stale numeric section id.
                const refreshed = await wikipediaCache.getPageSections(pageId, wikipediaLanguage);
                const currentSection = refreshed.parse?.sections?.find(
                  (item) =>
                    item.index === candidate.index &&
                    (!candidate.heading || item.line === candidate.heading),
                );
                if (!currentSection) {
                  const retryError = new Error(
                    `Wikipedia candidate section ${candidate.index} changed or disappeared; retrying the check.`,
                  );
                  retryError.name = "RetryableQueueItemError";
                  throw retryError;
                }
                section = await wikipediaCache.getPageSectionAsWikitext(
                  pageId,
                  sectionId,
                  wikipediaLanguage,
                  checkResult.revisionId,
                );
                wikitext = section.parse?.wikitext;
              }
              if (typeof wikitext !== "string") {
                const retryError = new Error(
                  `Could not read Wikipedia section ${candidate.index} as wikitext after refreshing its TOC; retrying the check.`,
                );
                retryError.name = "RetryableQueueItemError";
                throw retryError;
              }
              return {
                index: candidate.index,
                heading: candidate.heading,
                wikitext,
              };
            }),
          );
          operation = "classify dubbing evidence";
          const evidence = detectDubbingRegionFromWikitext({
            wikipediaLanguage,
            sections: candidateContents,
          });
          const disposition = wikiCheckDisposition(
            evidence,
            sectionCandidates.map((candidate) => candidate.index),
            valid.value.dubbingLanguage,
          );

          const detectedRegions = evidence.resolved.map((region) => ({
            language: region.language,
            section_indexes: region.sectionIndexes,
          }));

          if (disposition.disposition === "archive") {
            operation = "archive terminal wiki_scan outcome";
            const archiveDetails = JSON.stringify({
              ...(disposition.details ? { details: disposition.details } : {}),
              skipped: disposition.skipped,
            });
            const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
              "archive_wiki_scan_with_outcome",
              {
                p_msg_id: msgId,
                p_archive_reason: disposition.reason,
                p_archive_details: archiveDetails,
                p_detected_regions: detectedRegions,
                p_candidate_sections: candidateMetadata,
              },
            );
            assertWikiCheckArchived(archived, archiveError, msgId);
            results.push({
              id: msgId,
              ok: true,
              changes: 0,
              note: disposition.reason,
            });

            const titleByReason = {
              no_candidate_sections: "Wikipedia Check Archived — No Candidate Sections",
              adult_content_excluded: "Wikipedia Check Archived — Adult Content",
              no_dubbing_evidence: "Wikipedia Check Archived — No Dubbing",
              ambiguous_region: "Wikipedia Check Archived — Ambiguous Region",
              unsupported_region: "Wikipedia Check Archived — Unsupported Region",
              target_conflict: "Wikipedia Check Archived — Target Conflict",
            };
            const candidateLines = candidateMetadata
              .map((candidate) => "- #" + candidate.index + " " + candidate.heading)
              .join("\n");
            const detectedLine = detectedRegions.length
              ? "Detected:\n" +
                detectedRegions
                  .map(
                    (region) =>
                      "- " + region.language + " → section #" + region.section_indexes.join(", #"),
                  )
                  .join("\n") +
                "\n"
              : "";
            const skippedLines = disposition.skipped
              .map(
                (item) =>
                  "- #" +
                  item.sectionIndexes.join(", #") +
                  " → " +
                  item.reason +
                  (item.details ? ": " + item.details : ""),
              )
              .join("\n");
            const requestedLine = valid.value.dubbingLanguage
              ? "Requested: " + valid.value.dubbingLanguage + "\n"
              : "";
            const archiveMessage =
              "Media: **" +
              mediaTitle +
              "** (" +
              payload.media_type +
              ")\nTMDB ID: " +
              payload.tmdb_id +
              "\nWikipedia language: " +
              wikipediaLanguage +
              "\nWikipedia: " +
              (wikiUrl || "unavailable") +
              "\nQueue: wiki_scan\n" +
              (candidateLines ? "Candidates:\n" + candidateLines + "\n" : "") +
              requestedLine +
              detectedLine +
              "Result: " +
              disposition.reason +
              (disposition.details ? " — " + disposition.details : "") +
              "\n" +
              (skippedLines ? "Skipped:\n" + skippedLines + "\n" : "") +
              "Action: archived — no extraction created for these sections.";
            await sendDiscordAdminNotification(titleByReason[disposition.reason], archiveMessage, {
              event,
              subject: mediaTitle,
              url: notificationUrl,
              tag: scanTag,
              summary: `${
                {
                  no_candidate_sections: "No candidate sections",
                  adult_content_excluded: "18+ content excluded",
                  no_dubbing_evidence: "No dubbing evidence",
                  ambiguous_region: "Dubbing region needs review",
                  unsupported_region: "Unsupported dubbing region",
                  target_conflict: "Requested and detected regions differ",
                }[disposition.reason]
              }${disposition.details ? ` · ${disposition.details}` : ""}`,
              routine:
                disposition.reason !== "ambiguous_region" &&
                disposition.reason !== "target_conflict",
              queue: queueStage,
              color: 0xfee75c,
              ...(wikiUrl ? { link: { label: "Wikipedia", url: wikiUrl } } : {}),
            });
            return { ok: true, processed: 1, results, queue: targetQueue };
          }
          operation = "enqueue wiki_extract jobs";
          // Targets are independent enqueue RPCs; issue them together, keeping target order.
          const targetOutcomes = await Promise.all(
            disposition.targets.map(
              async (target): Promise<(typeof enqueueRegionResults)[number]> => {
                const base = {
                  language: target.dubbingLanguage,
                  sectionIndexes: target.sectionIndexes,
                };
                try {
                  const { error: extractEnqueueErr } = await supabaseAdmin.rpc(
                    "enqueue_media_extract",
                    {
                      p_tmdb_id: payload.tmdb_id,
                      p_media_type: payload.media_type,
                      p_language: wikipediaLanguage,
                      p_wikipedia_language: wikipediaLanguage,
                      p_dubbing_language: target.dubbingLanguage,
                      p_page_id: pageId,
                      p_section_indexes: target.sectionIndexes,
                      p_scan_metadata: buildScanMetadata({
                        title: mediaTitle,
                        wikiId: checkResult.wikiId ?? payload.wiki_id,
                        pageTitle: checkResult.pageTitle ?? payload.page_title,
                        revisionId: checkResult.revisionId,
                        sectionHeadings: target.sectionIndexes.map(
                          (index) =>
                            sectionCandidates.find((candidate) => candidate.index === index)
                              ?.heading ?? "",
                        ),
                        posterPath: payload.poster_path,
                      }),
                      p_season_number: payload.season_number ?? undefined,
                      p_episode_number: payload.episode_number ?? undefined,
                      p_is_manual: payload.is_manual ?? false,
                      ...queueRequesterRpcArgs(valid.value.requestedBy),
                    },
                  );
                  if (!extractEnqueueErr) return { ...base, status: "enqueued" };
                  if (extractEnqueueErr.message?.includes("already in the")) {
                    return { ...base, status: "already_queued" };
                  }
                  if (extractEnqueueErr.message?.includes("Dubbing project already exists for")) {
                    return { ...base, status: "already_exists" };
                  }
                  return { ...base, status: "failed", details: extractEnqueueErr.message };
                } catch (error) {
                  return { ...base, status: "failed", details: getErrorMessage(error) };
                }
              },
            ),
          );
          enqueueRegionResults.push(...targetOutcomes);

          const failedEnqueues = enqueueRegionResults.filter(
            (result) => result.status === "failed",
          );
          if (failedEnqueues.length > 0) {
            const error = new Error(
              failedEnqueues
                .map(
                  (result) =>
                    `${result.language} section(s) ${result.sectionIndexes.join(", ")}: ${result.details}`,
                )
                .join("; "),
            );
            error.name = "RetryableQueueItemError";
            throw error;
          }

          operation = "archive terminal wiki_scan outcome";
          const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
            "archive_wiki_scan_with_outcome",
            {
              p_msg_id: msgId,
              p_archive_reason: "extraction_enqueued",
              p_archive_details: JSON.stringify({
                skipped: disposition.skipped,
                extractionResults: enqueueRegionResults,
              }),
              p_detected_regions: detectedRegions,
              p_candidate_sections: candidateMetadata,
            },
          );
          assertWikiCheckArchived(archived, archiveError, msgId);

          const enqueuedCount = enqueueRegionResults.filter(
            (result) => result.status === "enqueued",
          ).length;
          const alreadyQueuedCount = enqueueRegionResults.filter(
            (result) => result.status === "already_queued",
          ).length;
          const existingProjectCount = enqueueRegionResults.filter(
            (result) => result.status === "already_exists",
          ).length;

          results.push({
            id: msgId,
            ok: true,
            changes: 0,
            note:
              enqueuedCount +
              " extraction job(s) enqueued; " +
              alreadyQueuedCount +
              " already queued; " +
              existingProjectCount +
              " dubbing project(s) already exist.",
          });

          const targetSummary = enqueueRegionResults.map((target) => target.language).join(", ");
          const resolvedLines = enqueueRegionResults
            .map((result) => {
              const finalAction =
                result.status === "enqueued"
                  ? "extraction enqueued"
                  : result.status === "already_queued"
                    ? "extraction was already queued"
                    : "Dubbing project already exists; no duplicate extraction was created";
              return (
                "- " +
                result.language +
                " → #" +
                result.sectionIndexes.join(", #") +
                " → " +
                finalAction
              );
            })
            .join("\n");
          const skippedLines = disposition.skipped
            .map(
              (item) =>
                "- #" +
                item.sectionIndexes.join(", #") +
                " → " +
                item.reason +
                (item.details ? ": " + item.details : ""),
            )
            .join("\n");
          const partial = disposition.skipped.length > 0;
          const title = partial
            ? "Wikipedia Dubbing Partially Resolved"
            : "Wikipedia Dubbing Detected — " + targetSummary;
          const actionParts = [
            ...(enqueuedCount > 0 ? [enqueuedCount + " extraction job(s) enqueued"] : []),
            ...(alreadyQueuedCount > 0
              ? [alreadyQueuedCount + " extraction job(s) already queued"]
              : []),
            ...(existingProjectCount > 0
              ? [
                  existingProjectCount +
                    " target(s) already had a dubbing project; No duplicate extraction was created",
                ]
              : []),
          ];
          const message =
            "Media: **" +
            mediaTitle +
            "** (" +
            payload.media_type +
            ")\nTMDB ID: " +
            payload.tmdb_id +
            "\nWikipedia language: " +
            wikipediaLanguage +
            "\nWikipedia: " +
            (wikiUrl || "unavailable") +
            "\nQueue: wiki_scan\nResolved:\n" +
            resolvedLines +
            (skippedLines ? "\nSkipped:\n" + skippedLines : "") +
            "\nAction: " +
            actionParts.join("; ") +
            (partial ? "; unresolved sections archived." : ".");
          await sendDiscordAdminNotification(title, message, {
            event,
            subject: mediaTitle,
            url: notificationUrl,
            tag: scanTag,
            summary: partial
              ? `${targetSummary} · ${disposition.skipped.length} unresolved section group(s)`
              : `${targetSummary} · ${enqueuedCount} queued for extraction`,
            routine: !partial,
            queue: queueStage,
            color: partial ? 0xfee75c : 0x57f287,
            ...(wikiUrl ? { link: { label: "Wikipedia", url: wikiUrl } } : {}),
          });

          return { ok: true, processed: 1, results, queue: targetQueue };
        } catch (err) {
          const errMsg = getErrorMessage(err);
          console.error(`[QUEUE] Error checking sections for message ${msgId}:`, errMsg);

          if (err instanceof WikiCheckArchiveFailure) {
            if (err.kind === "rpc_error") {
              return deferForRetry(errMsg, 60, {
                operation: "archive terminal wiki_scan outcome",
              });
            }
            results.push({ id: msgId, ok: false, changes: 0, error: errMsg });
            await sendDiscordAdminNotification(
              "Wikipedia Queue Outcome Unconfirmed",
              `Media: **${mediaTitle}** (${payload.media_type}, TMDB ${payload.tmdb_id})\nWikipedia language: ${wikipediaLanguage}\nQueue: wiki_scan\nOperation: archive terminal outcome\nError: ${errMsg}\nAction: no fallback archive was attempted; existing archived state was preserved.`,
              {
                event,
                subject: mediaTitle,
                url: notificationUrl,
                tag: scanTag,
                summary: `Outcome unconfirmed: ${errMsg}`,
                fields: errorFields("archive terminal outcome", errMsg),
                queue: queueStage,
                color: 0xfee75c,
              },
            );
            return { ok: false, processed: 1, results, queue: targetQueue };
          }

          if (
            isRetryableMediaRequestError(err) ||
            (err instanceof Error && err.name === "RetryableQueueItemError")
          ) {
            return deferForRetry(errMsg, 60, {
              operation,
              details: `Extraction enqueue results:\n${enqueueRegionResults
                .map(
                  (result) =>
                    `- ${result.language} section(s) ${result.sectionIndexes.join(", ")}: ${result.status}${result.details ? ` — ${result.details}` : ""}`,
                )
                .join("\n")}`,
            });
          }

          const { data: archived, error: archiveError } = await supabaseAdmin.rpc(
            "archive_media_queue_message_with_error",
            {
              p_queue_name: targetQueue,
              p_msg_id: msgId,
              p_error: errMsg,
            },
          );
          const archiveState = archiveError
            ? `archiving failed: ${archiveError.message}; queue visibility timeout will permit a later retry`
            : archived === false
              ? "archive RPC reported that the item was not archived; queue visibility timeout will permit a later retry"
              : archived === true
                ? "item archived as a non-retryable error"
                : "archive state was not confirmed; queue visibility timeout will permit a later retry";

          results.push({ id: msgId, ok: false, changes: 0, error: errMsg });

          await sendDiscordAdminNotification(
            "Wikipedia Queue Error",
            `Media: **${mediaTitle}** (${payload.media_type}, TMDB ${payload.tmdb_id})\nWikipedia language: ${wikipediaLanguage}\nQueue: wiki_scan\nOperation: ${operation}\nError: ${errMsg}${enqueueRegionResults.length ? `\nExtraction enqueue results:\n${enqueueRegionResults.map((result) => `- ${result.language} section(s) ${result.sectionIndexes.join(", ")}: ${result.status}${result.details ? ` — ${result.details}` : ""}`).join("\n")}` : ""}${archiveError ? `\nArchive error: ${archiveError.message}` : ""}\nAction: ${archiveState}.`,
            {
              event,
              subject: mediaTitle,
              url: notificationUrl,
              tag: scanTag,
              summary: `${operation} failed · ${shortText(errMsg, 110)} · ${archived === true && !archiveError ? "archived" : "archive unconfirmed"}`,
              fields: errorFields(operation, errMsg),
              queue: queueStage,
              color: 0xed4245,
            },
          );

          return { ok: true, processed: 1, results, queue: targetQueue };
        }
      }

      // -------------------------------------------------------------------------
      // QUEUE 3: wiki_extract (LLM Gemini extraction of verified sections)
      // -------------------------------------------------------------------------
      if (targetQueue === "wiki_extract") {
        const valid = validateExtractPayload(payload);
        if (!valid.ok) {
          const errMsg = `Broken queue element: ${valid.reason}`;
          const wikipediaLanguage = String(
            payload.wikipedia_language || payload.language || "unknown",
          ).toUpperCase();
          await supabaseAdmin.rpc("archive_media_queue_message_with_error", {
            p_queue_name: targetQueue,
            p_msg_id: msgId,
            p_error: errMsg,
          });
          results.push({ id: msgId, ok: false, changes: 0, error: errMsg });
          await sendDiscordAdminNotification(
            `Queue Item Failed [${wikipediaLanguage}]`,
            `Failed to extract **${mediaTitle}** (${payload.media_type} ${payload.tmdb_id} [${wikipediaLanguage}]):\n\`\`\`\n${errMsg}\n\`\`\`\n• pipeline pipe3`,
            {
              event,
              subject: mediaTitle,
              url: notificationUrl,
              tag: scanTag,
              summary: errMsg,
              fields: errorFields("validate extract payload", errMsg),
              queue: "wiki_extract",
              color: 0xed4245,
            },
          );
          return { ok: true, processed: 1, results, queue: targetQueue };
        }
        const wikipediaLanguage = valid.value.wikipediaLanguage;
        const source = `https://${wikipediaLanguage}.wikipedia.org/?curid=${valid.value.pageId}`;
        try {
          const pageId = valid.value.pageId;
          const sectionIndexes = valid.value.sectionIndexes;

          let extractResult: ExtractCreditsResult;
          // Bypass only volatile Wikipedia sections and wikitext so edits made
          // after the check stage cannot leave stale extraction input cached.
          extractResult = await extractMediaDubbingCredits({
            tmdbId: payload.tmdb_id,
            type: payload.media_type,
            wikipediaLanguage,
            dubbingLanguage: valid.value.dubbingLanguage,
            pageId,
            sectionIndexes,
            seasonNumber: payload.season_number,
            episodeNumber: payload.episode_number,
            scanMetadata: {
              title: payload.title,
              wikiId: payload.wiki_id,
              pageTitle: payload.page_title,
              revisionId: payload.revision_id,
              sectionHeadings: payload.section_headings,
              posterPath: payload.poster_path,
            },
            cache,
          });

          if (extractResult.title) {
            mediaTitle = extractResult.title;
          }

          if (!extractResult.ok) {
            const error = new Error(extractResult.error || "Credit extraction failed");
            if (extractResult.retryable) {
              error.name = "RetryableQueueItemError";
            }
            throw error;
          }

          pendingArchiveIds.push(msgId);

          results.push({
            id: msgId,
            ok: true,
            changes: extractResult.changes,
            creditsAdded: extractResult.creditsAdded,
            llmModel: extractResult.llmModel,
            llmQuota: extractResult.llmQuota,
            note: extractResult.note,
          });

          // Label with the regional dubbing language (fr-FR vs fr-CA), not the
          // bare Wikipedia language, so same-language regions stay distinguishable.
          const dubbingLanguage = valid.value.dubbingLanguage;
          const credits = extractResult.creditsAdded ?? 0;
          const actors = extractResult.changes ?? 0;
          const mismatches = extractResult.creditsMismatched ?? 0;
          const pending = extractResult.creditsPending ?? 0;
          const changed = credits > 0 || actors > 0 || mismatches > 0;
          let castUrl = notificationUrl;
          if (changed && mediaPath) {
            // Extraction persists film/game projects and show-level projects, even for an
            // episode source. A failed look-up must not turn a completed import into a retry.
            const projectKind =
              payload.media_type === "season" || payload.media_type === "episode"
                ? "tv"
                : payload.media_type;
            const projectPath = queueMediaPath(projectKind, payload.tmdb_id) ?? mediaPath;
            try {
              const { data: project, error } = await eqMediaRef(
                supabaseAdmin.from("dubbing_projects").select(`id, ${MEDIA_FILTER_EMBED}`),
                projectKind,
                payload.tmdb_id,
              )
                .eq("language", dubbingLanguage)
                .maybeSingle();
              if (error)
                console.warn("[QUEUE] Could not resolve Discord cast link:", error.message);
              if (project) castUrl = `${projectPath}?dub=${project.id}`;
            } catch (error) {
              console.warn("[QUEUE] Could not resolve Discord cast link:", getErrorMessage(error));
            }
          }
          await sendDiscordAdminNotification(
            `Queue Item Processed [${dubbingLanguage}]`,
            `Successfully processed **${mediaTitle}**${
              payload.season_number ? ` (Season ${payload.season_number})` : ""
            }${
              payload.episode_number ? ` (Episode ${payload.episode_number})` : ""
            } [${dubbingLanguage}].\n• Added **${extractResult.creditsAdded ?? 0}** roles\n• Existing overlaps: **${extractResult.creditsOverlapped ?? 0}**; mismatched: **${extractResult.creditsMismatched ?? 0}**${extractResult.creditsMismatched ? " (existing values kept)" : extractResult.creditsOverlapped ? " (all matched)" : ""}\n• Added **${extractResult.changes ?? 0}** new voice actors.\n• LLM model: **${extractResult.llmModel ?? "unknown"}**${extractResult.llmQuota ? ` (quota: ${extractResult.llmQuota})` : ""}${extractResult.note ? `\n• Note: ${extractResult.note}` : ""}`,
            {
              event,
              subject: mediaTitle,
              url: castUrl,
              tag: `${mediaScope} · ${dubbingLanguage}`,
              summary:
                [
                  ...(credits ? [`${credits} credits added`] : []),
                  ...(actors ? [`${actors} new voice actors`] : []),
                  ...(pending ? [`${pending} credits need review`] : []),
                  ...(mismatches ? [`${mismatches} mismatches · existing credits kept`] : []),
                ].join(" · ") || "No credit changes",
              routine: !changed && pending === 0,
              color: mismatches || pending ? 0xfee75c : 0x57f287,
              queue: "wiki_extract",
              ...(extractResult.imageUrl ? { imageUrl: extractResult.imageUrl } : {}),
              link: { label: "Wikipedia", url: source },
            },
          );
        } catch (err) {
          const errMsg = getErrorMessage(err);
          // ponytail: log the raw value too — if errMsg ever degrades again,
          // worker logs still hold the unstringified error for diagnosis
          console.error(
            `[QUEUE:pipe3] Error extracting credits for message ${msgId}:`,
            errMsg,
            err,
          );

          if (err instanceof Error && err.name === "RetryableQueueItemError") {
            return deferForRetry(errMsg);
          }

          if (
            errMsg.includes("LLM API Rate Limited (429)") ||
            errMsg.includes("429") ||
            errMsg.includes("ResourceExhausted") ||
            errMsg.includes("RESOURCE_EXHAUSTED") ||
            errMsg.includes("quota")
          ) {
            // ponytail: never archive on quota exhaustion — keep element queued, delay 1h via RPC
            const MAX_RETRIES = 5;
            const { error: delayError } = await supabaseAdmin.rpc("delay_media_queue_message", {
              p_queue_name: targetQueue,
              p_msg_id: msgId,
              p_delay_seconds: 3600,
            });
            if (delayError) {
              console.error(`[QUEUE] Failed to delay ${msgId} after quota exhaustion:`, delayError);
            }
            results.push({
              id: msgId,
              ok: false,
              changes: 0,
              error:
                readCt >= MAX_RETRIES ? `Quota exhausted, delayed 1h (readCt ${readCt})` : errMsg,
              rate_limited: true,
            });
            // ponytail: notify once when first delayed, not on every cron tick
            if (readCt === MAX_RETRIES || delayError) {
              await sendDiscordAdminNotification(
                `Queue Extraction Rate-Limited [${wikipediaLanguage.toUpperCase()}]`,
                `Quota exhausted for **${mediaTitle}** (${payload.media_type} ${payload.tmdb_id} [${wikipediaLanguage.toUpperCase()}]): delayed 1h (readCt ${readCt}).\n\`\`\`\n${errMsg}\n\`\`\``,
                {
                  event,
                  subject: mediaTitle,
                  url: notificationUrl,
                  tag: scanTag,
                  summary: delayError
                    ? "Quota exhausted · could not schedule retry"
                    : "Quota exhausted · retry in 1h",
                  routine: !delayError,
                  link: { label: "Wikipedia", url: source },
                  fields: errorFields("extract credits", errMsg),
                  queue: "wiki_extract",
                  color: 0xed4245,
                },
              );
            } else {
              console.warn(
                `[QUEUE] Quota exhausted for ${mediaTitle} (${payload.media_type} ${payload.tmdb_id} [${wikipediaLanguage}]), delayed 1h (readCt ${readCt}, notification throttled)`,
              );
            }
          } else {
            await supabaseAdmin.rpc("archive_media_queue_message_with_error", {
              p_queue_name: targetQueue,
              p_msg_id: msgId,
              p_error: errMsg,
            });
            results.push({ id: msgId, ok: false, changes: 0, error: errMsg });

            await sendDiscordAdminNotification(
              `Queue Item Failed [${wikipediaLanguage.toUpperCase()}]`,
              `Failed to extract **${mediaTitle}** (${payload.media_type} ${payload.tmdb_id} [${wikipediaLanguage.toUpperCase()}]):\n\`\`\`\n${errMsg}\n\`\`\`\n• pipeline pipe3`,
              {
                event,
                subject: mediaTitle,
                url: notificationUrl,
                tag: scanTag,
                summary: `Extraction failed: ${errMsg}`,
                link: { label: "Wikipedia", url: source },
                fields: errorFields("extract credits", errMsg),
                queue: "wiki_extract",
                color: 0xed4245,
              },
            );
          }
        }

        const hasFailure = results.some((r) => !r.ok);
        return {
          ok: !hasFailure,
          processed: results.length,
          results,
          queue: targetQueue,
        };
      }

      return { ok: true, processed: 0, results: [], queue: targetQueue };
    };

    // Batch items are independent (distinct messages, shared caches), so run them concurrently
    // instead of serially: the cycle takes as long as its slowest item, not the sum.
    const batchResults = await Promise.all(
      rawQueueItems.map(
        async (queueItem): Promise<Awaited<ReturnType<typeof processQueueItem>>> => {
          try {
            return await processQueueItem(queueItem);
          } catch (error) {
            const errorMsg = getErrorMessage(error);
            const msgId = Number(queueItem.msg_id);
            console.error(`[QUEUE] Uncaught error processing batch item ${msgId}:`, errorMsg);
            return {
              ok: false,
              processed: 1,
              results: [{ id: msgId, ok: false, error: errorMsg }],
              queue: targetQueue,
            };
          }
        },
      ),
    );

    if (pendingArchiveIds.length > 0) {
      const { error: archiveError } = await supabaseAdmin.rpc("archive_media_queue_messages", {
        p_queue_name: targetQueue,
        p_msg_ids: pendingArchiveIds,
      });
      if (archiveError) {
        throw new Error(`Failed to archive processed queue batch: ${archiveError.message}`);
      }
    }

    return {
      ok:
        batchResults.every((result) => result.ok !== false) &&
        batchResults
          .flatMap((result) => result.results ?? [])
          .every((result) => readProperty(result, "ok") !== false),
      processed: batchResults.reduce((total, result) => total + (result.processed ?? 0), 0),
      results: batchResults.flatMap((result) => result.results ?? []),
      queue: targetQueue,
    };
  } catch (error) {
    if (readProperty(error, "statusCode") === 400) throw error;
    const errorMsg = getErrorMessage(error);
    console.error("[QUEUE] Uncaught error in process-media-queue:", errorMsg);

    await sendDiscordAdminNotification(
      "Queue Processor FAILED",
      `Critical failure in process-media-queue: ${errorMsg}`,
      {
        event,
        url: "/admin/queue?status=all",
        summary: errorMsg,
        fields: errorFields("process queue", errorMsg),
      },
    );

    throw createError({
      statusCode: 500,
      statusMessage: "Queue processing failed",
      data: { error: errorMsg },
    });
  }
}
