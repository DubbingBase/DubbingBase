import { isError } from "h3";
import { useTmdbClient } from "../../utils";
import { MediaService } from "../../utils/services/media";
import { APP_LOCALES } from "@app/shared-logic";
import { useSupabaseAdmin } from "../../utils/db/client";
import { loadPictureCredits } from "../../utils/voice-actor-picture";
import { isVoiceActorClaimed } from "../../utils/voice-actor-claim";
/**
 * How long the page projection waits for provider data (titles, posters, dates) before it answers
 * with what is ready. With warm caches this is never reached and the answer is complete; on a cold
 * actor the rest keeps loading on the server and the page fetches it again a moment later.
 */
const PAGE_PROVIDER_BUDGET_MS = 1500;

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, message: "Missing id parameter" });
  }

  const voiceActorId = parseInt(id, 10);
  if (isNaN(voiceActorId)) {
    throw createError({ statusCode: 400, message: "Invalid id parameter" });
  }
  // TMDB language follows the route locale (?lang=), not the ambient browser
  // header: titles must match the page language. Allowlisted to the 4
  // canonical tags so cache keys stay collapsed; header is the fallback.
  const query = getQuery(event);
  const pageProjection = query.projection === "page";
  const rawLang = typeof query.lang === "string" ? query.lang.trim() : "";
  const canonicalLangs = APP_LOCALES.map((l) => l.language);
  const shortToCanonical: Record<string, string> = Object.fromEntries(
    APP_LOCALES.map((l) => [l.code, l.language]),
  );
  const headerLang =
    (getHeader(event, "accept-language") || "fr-FR").split(",")[0]?.trim() || "fr-FR";
  const acceptLanguage = canonicalLangs.includes(rawLang)
    ? rawLang
    : shortToCanonical[rawLang] || headerLang;
  try {
    const tmdbClient = useTmdbClient();
    const mediaService = new MediaService(tmdbClient, acceptLanguage);
    const getProfile = (actorId: number) =>
      mediaService.getVoiceActorWithWorkAndMedia(actorId, acceptLanguage, {
        includePotentialWikipediaUrl: !pageProjection,
        ...(pageProjection ? { providerBudgetMs: PAGE_PROVIDER_BUDGET_MS } : {}),
      });
    let mergedIntoId: number | null = null;
    const baseData = await getProfile(voiceActorId).catch(async (failure: unknown) => {
      if (
        !isError(failure) ||
        failure.statusCode !== 404 ||
        voiceActorId < 1 ||
        !Number.isSafeInteger(voiceActorId)
      ) {
        throw failure;
      }
      const { data: survivor, error } = await useSupabaseAdmin(event).rpc(
        "find_voice_actor_merge_survivor",
        { p_id: voiceActorId },
      );
      if (error) throw error;
      if (survivor === null) throw failure;
      mergedIntoId = survivor;
      return getProfile(survivor);
    });
    const picturePath = baseData.voiceActor.profile_picture;
    const pictureCredit = picturePath
      ? ((await loadPictureCredits(useSupabaseAdmin(event), [picturePath])).get(picturePath) ??
        null)
      : null;
    // Cosmetic (the claim block and the verified badge), so a failure must not break the page.
    const claimed = await isVoiceActorClaimed(
      useSupabaseAdmin(event),
      mergedIntoId ?? voiceActorId,
    ).catch((claimError: unknown) => {
      console.error("Failed to read voice actor claim state", claimError);
      return false;
    });
    if (!pageProjection) return { ...baseData, pictureCredit, claimed };

    return {
      ...baseData,
      pictureCredit,
      claimed,
      ...(mergedIntoId === null ? {} : { mergedIntoId }),
      workCount: baseData.voiceActor.work.length,
      voiceActor: { ...baseData.voiceActor, work: [] },
      enhancedWorks: baseData.enhancedWorks.map(({ media, ...work }) => ({
        ...work,
        media_id: media.id,
        media_type: media.media_type,
      })),
    };
  } catch (error) {
    console.error("Error fetching voice actor:", error);
    if (
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
    ) {
      throw error;
    }
    throw createError({
      statusCode: 500,
      message: "Failed to fetch voice actor data",
    });
  }
});
