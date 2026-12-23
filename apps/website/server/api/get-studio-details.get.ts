import { cachePublicData } from "../utils/cache/public-data";
import { setPublicCacheHeaders } from "../utils/cache/http";
import { asString } from "../utils/narrow";
import { useSupabaseAdmin } from "../utils/db/client";
import { useTmdbClient } from "../utils";
import {
  APP_LOCALES,
  MEDIA_EMBED,
  mediaRefFromEmbed,
  type StudioVoiceActor,
} from "@app/shared-logic";

interface StudioProject {
  id: number;
  company_roles: string[];
  language: string;
  content_type: string;
  content_id: number;
}
type TmdbMediaDetails = Awaited<ReturnType<ReturnType<typeof useTmdbClient>["fetchMediaDetails"]>>;
interface StudioMediaSummary {
  title?: string | null;
  name?: string | null;
  poster_path?: string | null;
}
type StudioMedia = StudioMediaSummary | TmdbMediaDetails;

const loadStudioDirectory = cachePublicData("studio-directory", async () => {
  const { data, count, error } = await useSupabaseAdmin()
    .from("companies")
    .select("id,name,city,country,logo_url", { count: "exact" })
    .contains("roles", ["studio"])
    .order("name")
    .range(0, 19);
  if (error) throw error;
  return { studios: data ?? [], total: count ?? 0 };
});

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const studioId = asString(query.studioId) || asString(query.studioid);
  const studioPageProjection = query.projection === "studio-page";
  const supabase = useSupabaseAdmin();

  // If no studioId, return all studios (for the studios listing page)
  if (!studioId) {
    try {
      const search = typeof query.query === "string" ? query.query.trim() : "";
      const requestedLimit = Number.parseInt(String(query.limit), 10);
      const requestedOffset = Number.parseInt(String(query.offset), 10);
      const hasPagination = Number.isFinite(requestedLimit) || Number.isFinite(requestedOffset);
      const limit = Number.isFinite(requestedLimit)
        ? Math.min(Math.max(requestedLimit, 1), 100)
        : 100;
      const offset = Number.isFinite(requestedOffset) ? Math.max(requestedOffset, 0) : 0;

      if (query.view === "directory" && !search && limit === 20 && offset === 0) {
        const directory = await loadStudioDirectory();
        setPublicCacheHeaders(event, "discovery");
        return directory;
      }

      const countMode: "exact" | undefined = hasPagination ? "exact" : undefined;
      const countOption = { count: countMode };
      let studiosQuery =
        query.view === "directory"
          ? supabase.from("companies").select("id,name,city,country,logo_url", countOption)
          : supabase.from("companies").select("*", countOption);
      // The studios page and pickers; a company without the role keeps its own page.
      studiosQuery = studiosQuery.contains("roles", ["studio"]);

      if (search) {
        const escapedSearch = search.replace(/[%_,()]/g, " ");
        studiosQuery = studiosQuery.or(
          `name.ilike.%${escapedSearch}%,city.ilike.%${escapedSearch}%,country.ilike.%${escapedSearch}%`,
        );
      }

      studiosQuery = studiosQuery.order("name");

      if (hasPagination) {
        studiosQuery = studiosQuery.range(offset, offset + limit - 1);
      }

      const { data: rows, count, error } = await studiosQuery;
      if (error) throw error;
      const studios = rows ?? [];
      return hasPagination ? { studios, total: count ?? 0 } : studios;
    } catch (error) {
      console.error("Error fetching studios:", error);
      throw createError({
        statusCode: 500,
        message: error instanceof Error ? error.message : "An unknown error occurred",
      });
    }
  }

  try {
    // 1. Fetch studio by ID or name
    let studio;
    if (!isNaN(Number(studioId))) {
      if (studioPageProjection) {
        const { data, error } = await supabase
          .from("companies")
          .select("id,name,city,country,description,logo_url,website_url,roles")
          .eq("id", Number(studioId))
          .maybeSingle();
        if (error) throw error;
        studio = data;
      } else {
        const { data } = await supabase
          .from("companies")
          .select("*")
          .eq("id", Number(studioId))
          .maybeSingle();
        studio = data;
      }
    } else {
      if (studioPageProjection) {
        const { data, error } = await supabase
          .from("companies")
          .select("id,name,city,country,description,logo_url,website_url,roles")
          .ilike("name", studioId)
          .maybeSingle();
        if (error) throw error;
        studio = data;
      } else {
        const { data } = await supabase
          .from("companies")
          .select("*")
          .ilike("name", studioId)
          .maybeSingle();
        studio = data;
      }
    }

    if (!studio) {
      studio = {
        id: isNaN(Number(studioId)) ? 0 : Number(studioId),
        name: studioId,
        city: null,
        country: null,
        created_at: null,
        description: null,
        logo_url: null,
        updated_at: null,
        website_url: null,
        social_media_links: null,
        roles: [],
      };
    }

    // 2. Fetch the projects this company takes part in, with its roles on each
    const projectStudioId = studio.id && !isNaN(Number(studio.id)) ? Number(studio.id) : 0;
    const { data: projectRows, error: projectError } = studioPageProjection
      ? await supabase
          .from("dubbing_projects")
          .select(`id,language,project_companies!inner(role),${MEDIA_EMBED}`)
          .eq("project_companies.company_id", projectStudioId)
      : await supabase
          .from("dubbing_projects")
          .select(`*,project_companies!inner(role),${MEDIA_EMBED}`)
          .eq("project_companies.company_id", projectStudioId);
    if (studioPageProjection && projectError) throw projectError;

    // Projects reference media by media_id; the API keeps exposing the provider reference.
    const projects: StudioProject[] = (projectRows ?? []).flatMap(
      ({ media, project_companies, ...project }) => {
        const ref = mediaRefFromEmbed(media);
        const company_roles = (project_companies ?? []).map((link) => link.role);
        return ref
          ? [
              {
                ...project,
                company_roles,
                content_type: ref.contentType,
                content_id: ref.contentId,
              },
            ]
          : [];
      },
    );

    // 3. Fetch media info for projects (deduplicated & batched)
    const tmdbClient = useTmdbClient();
    const igdbClient = useIgdbClient();
    const openLibraryClient = useOpenLibraryClient();
    const podcastClient = usePodcastClient();
    const adClient = useAdvertisementClient();
    const toyClient = useToyClient();
    const requestedLanguage = asString(query.lang);
    const acceptLanguage = APP_LOCALES.some((locale) => locale.language === requestedLanguage)
      ? requestedLanguage
      : getHeader(event, "accept-language") || undefined;

    const uniqueMediaKeys = Array.from(
      new Set(projects.map((p) => `${p.content_type || "movie"}:${p.content_id}`)),
    );

    const mediaMap = new Map<string, StudioMedia | null>();
    const BATCH_SIZE = 15;
    for (let i = 0; i < uniqueMediaKeys.length; i += BATCH_SIZE) {
      const batch = uniqueMediaKeys.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (key) => {
          const [contentType, contentIdStr] = key.split(":");
          const contentId = Number(contentIdStr);
          try {
            if (contentType === "audiobook") {
              const book = await openLibraryClient.getBook(contentId);
              mediaMap.set(key, book ? { title: book.title, poster_path: book.cover_url } : null);
            } else if (contentType === "podcast") {
              const podcast = await podcastClient.getPodcast(contentId);
              mediaMap.set(
                key,
                podcast ? { title: podcast.title, poster_path: podcast.cover_url } : null,
              );
            } else if (contentType === "advertisement") {
              const ad = await adClient.getAdvertisement(contentId);
              mediaMap.set(key, ad ? { title: ad.title, poster_path: ad.poster_url } : null);
            } else if (contentType === "toy") {
              const toy = await toyClient.getToy(contentId);
              mediaMap.set(key, toy ? { title: toy.name, poster_path: toy.cover_url } : null);
            } else if (contentType === "video_game") {
              const game = await igdbClient.getGame(contentId);
              mediaMap.set(
                key,
                game
                  ? {
                      title: game.name,
                      poster_path: game.cover?.image_id,
                    }
                  : null,
              );
            } else {
              const mediaType = contentType === "movie" ? "movie" : "tv";
              if (studioPageProjection) {
                const mediaSummary = await tmdbClient.fetchMediaSummary(
                  contentId,
                  mediaType,
                  acceptLanguage,
                );
                mediaMap.set(
                  key,
                  mediaSummary
                    ? {
                        title: mediaSummary.title,
                        name: mediaSummary.name,
                        poster_path: mediaSummary.poster_path,
                      }
                    : null,
                );
              } else {
                const mediaDetails = await tmdbClient.fetchMediaDetails(
                  contentId,
                  mediaType,
                  acceptLanguage,
                );
                mediaMap.set(key, mediaDetails);
              }
            }
          } catch (e) {
            console.error(`Failed to fetch details for ${contentType} ${contentId}`, e);
            mediaMap.set(key, null);
          }
        }),
      );
    }

    const projectsWithMedia = projects.map((p) => {
      const contentType = p.content_type || "movie";
      const key = `${contentType}:${p.content_id}`;
      return { ...p, media: mediaMap.get(key) || null };
    });

    // 4. Fetch linked voice actors from work table
    let voiceActorsRoster: StudioVoiceActor[] = [];
    if (projects.length > 0) {
      const projectIds = projects.map((p) => p.id);
      const { data: works, error: worksError } = await supabase
        .from("work")
        .select("voice_actor_id")
        .in("dubbing_project_id", projectIds)
        .not("voice_actor_id", "is", null);
      if (studioPageProjection && worksError) throw worksError;

      if (works && works.length > 0) {
        const vaIds = [
          ...new Set(works.map((w) => w.voice_actor_id).filter((id): id is number => id !== null)),
        ];
        if (vaIds.length > 0) {
          const { data: vaData, error: vaError } = await supabase
            .from("voice_actors")
            .select("id, firstname, lastname, profile_picture")
            .in("id", vaIds);
          if (studioPageProjection && vaError) throw vaError;
          voiceActorsRoster = vaData ?? [];
        }
      }
    }

    return {
      studio,
      dubbedProjects: projectsWithMedia,
      voiceActorsRoster,
    };
  } catch (error) {
    console.error("Error in get-studio-details:", error);
    throw createError({
      statusCode: 500,
      message: error instanceof Error ? error.message : "An unknown error occurred",
    });
  }
});
