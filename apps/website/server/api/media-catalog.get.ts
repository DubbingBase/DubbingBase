import type { Advertisement, Audiobook, PaginatedResponse, Podcast, Toy } from "@app/shared-logic";
import {
  useAdvertisementClient,
  useIgdbClient,
  useOpenLibraryClient,
  usePodcastClient,
  useToyClient,
} from "../utils";
import { useSupabaseAdmin } from "../utils/db/client";
import { isIgdbGame } from "../utils/api/igdb";
import { parsePagination } from "../utils/pagination";
import { cachePublicData } from "../utils/cache/public-data";
import { setPublicCacheHeaders } from "../utils/cache/http";

const MEDIA_CATEGORIES = {
  game: { contentType: "video_game", path: "/game" },
  audiobook: { contentType: "audiobook", path: "/audiobook" },
  podcast: { contentType: "podcast", path: "/podcast" },
  advertisement: { contentType: "advertisement", path: "/advertisement" },
  toy: { contentType: "toy", path: "/toy" },
} as const;

type MediaCategory = keyof typeof MEDIA_CATEGORIES;
type NonGameCategory = Exclude<MediaCategory, "game">;

type CatalogItem = {
  id: number;
  title: string;
  coverUrl: string | null;
  href: string;
  degraded?: true;
};

function isMediaCategory(value: unknown): value is MediaCategory {
  return typeof value === "string" && Object.hasOwn(MEDIA_CATEGORIES, value);
}

function catalogItem(
  category: MediaCategory,
  id: number,
  title: string,
  coverUrl: string | null,
  degraded = false,
): CatalogItem {
  return {
    id,
    title,
    coverUrl,
    href: `${MEDIA_CATEGORIES[category].path}/${id}`,
    ...(degraded ? { degraded: true } : {}),
  };
}

async function resolveCatalogItem(category: NonGameCategory, id: number): Promise<CatalogItem> {
  const fallbackTitle = {
    audiobook: `Audiobook #${id}`,
    podcast: `Podcast #${id}`,
    advertisement: `Commercial #${id}`,
    toy: `Toy #${id}`,
  }[category];

  try {
    switch (category) {
      case "audiobook": {
        const audiobook: Audiobook | null = await useOpenLibraryClient().getBook(id);
        return catalogItem(
          category,
          id,
          audiobook?.title || fallbackTitle,
          audiobook?.cover_url || null,
          !audiobook,
        );
      }
      case "podcast": {
        const podcast: Podcast | null = await usePodcastClient().getPodcast(id);
        return catalogItem(
          category,
          id,
          podcast?.title || fallbackTitle,
          podcast?.cover_url || null,
          !podcast,
        );
      }
      case "advertisement": {
        const advertisement: Advertisement | null =
          await useAdvertisementClient().getAdvertisement(id);
        return catalogItem(
          category,
          id,
          advertisement?.title || fallbackTitle,
          advertisement?.poster_url || null,
          !advertisement,
        );
      }
      case "toy": {
        const toy: Toy | null = await useToyClient().getToy(id);
        return catalogItem(category, id, toy?.name || fallbackTitle, toy?.cover_url || null, !toy);
      }
    }
  } catch (error: unknown) {
    console.error(`[media-catalog] Failed to load ${category} ${id}:`, error);
  }

  return catalogItem(category, id, fallbackTitle, null, true);
}

async function resolveGameCatalogItems(ids: number[]): Promise<CatalogItem[]> {
  if (ids.length === 0) return [];

  try {
    const games = await useIgdbClient().query(
      "games",
      `fields id, name, cover.image_id;
       where id = (${ids.join(",")});
       limit ${ids.length};`,
      isIgdbGame,
    );
    const gamesById = new Map(games.map((game) => [game.id, game]));

    return ids.map((id) => {
      const game = gamesById.get(id);
      return catalogItem(
        "game",
        id,
        game?.name || `Video Game #${id}`,
        game?.cover?.image_id ?? null,
        !game,
      );
    });
  } catch (error: unknown) {
    console.error("[media-catalog] Failed to load game metadata:", error);
    return ids.map((id) => catalogItem("game", id, `Video Game #${id}`, null, true));
  }
}

async function queryCatalogPage(category: MediaCategory, page: number, pageSize: number) {
  const { data, error } = await useSupabaseAdmin().rpc("page_media_catalog", {
    p_content_type: MEDIA_CATEGORIES[category].contentType,
    p_page: page,
    p_page_size: pageSize,
  });
  if (error || !data?.[0]) {
    console.error(`[media-catalog] Failed to load ${category} IDs:`, error);
    throw createError({ statusCode: 500, message: "Failed to load media catalog" });
  }
  return data[0];
}

const loadCatalogPage = cachePublicData("catalog-page", queryCatalogPage);

export default defineEventHandler(
  async (
    event,
  ): Promise<PaginatedResponse<Omit<CatalogItem, "degraded">> & { degraded?: true }> => {
    const category = getQuery(event).type;
    if (!isMediaCategory(category)) {
      throw createError({ statusCode: 400, message: "Invalid media type" });
    }

    const requestedPagination = parsePagination(getQuery(event));
    // The listing uses the standard page size and first page most often. Keep arbitrary
    // deep or differently sized requests from filling the shared store with clamped copies.
    const loadPage =
      requestedPagination.page === 1 && requestedPagination.pageSize === 12
        ? loadCatalogPage
        : queryCatalogPage;
    const page = await loadPage(category, requestedPagination.page, requestedPagination.pageSize);
    const { content_ids: items, page: currentPage, page_size: pageSize } = page;
    const pagination = {
      page: currentPage,
      pageSize,
      totalItems: page.total_items,
      totalPages: page.total_pages,
    };
    const catalogItems =
      category === "game"
        ? await resolveGameCatalogItems(items)
        : await Promise.all(items.map((id) => resolveCatalogItem(category, id)));

    const degraded = catalogItems.some((item) => item.degraded);
    if (!degraded && loadPage === loadCatalogPage) setPublicCacheHeaders(event, "discovery");
    return {
      data: catalogItems.map(({ degraded: _degraded, ...item }) => item),
      pagination,
      ...(degraded ? { degraded: true } : {}),
    };
  },
);
