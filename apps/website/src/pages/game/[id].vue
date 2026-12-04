<template>
  <div>
    <MediaSkeleton v-if="pending && !game" />
    <MediaDetailsLayout
      v-else-if="game"
      :share-dub="activeDubProject?.id"
      :title="game.name"
      :backdrop-url="backdropUrl"
      :poster-url="coverUrl"
      :loading="pending"
    >
      <template #metadata>
        <DetailsMetaChip v-if="game.first_release_date">
          {{ formatReleaseYear(game.first_release_date) }}
        </DetailsMetaChip>
        <DetailsMetaChip v-if="game.rating" variant="rating">
          <StarIcon class="w-4 h-4 theme-rating fill-current" />
          {{ (game.rating / 10).toFixed(1) }}
        </DetailsMetaChip>
        <div v-if="game.slug" class="flex gap-2 ml-2">
          <DetailsExternalLink
            :href="`https://www.igdb.com/games/${game.slug}`"
            :label="$t('game.igdb')"
          />
        </div>
      </template>

      <template #actions-left>
        <DetailsDubTabs
          :projects="dubbingProjects"
          :active-id="activeDubId ?? 0"
          :language-label="getDisplayLanguage"
          :count="projectVoiceActorCount"
        />
      </template>

      <template #actions-right>
        <DetailsStudioLink
          v-if="activeDubProject?.studio_data"
          :studio="activeDubProject.studio_data"
        />

        <ClientOnly>
          <button
            v-if="isAdmin"
            @click="showPrepareDialog = true"
            :disabled="isPreparing"
            class="text-sm theme-primary-text theme-hover-primary-text transition-colors flex items-center gap-1.5 font-medium"
          >
            <Loader2Icon v-if="isPreparing" class="w-4 h-4 animate-spin" />
            <Gamepad2Icon v-else class="w-4 h-4" />
            <span class="hidden sm:inline">{{ $t("game.prepareCredits") }}</span>
          </button>

          <DetailsEditLink
            v-if="isAdmin && game?.id"
            :to="
              localePath(
                activeDubId
                  ? `/game/${game.id}/projects/${activeDubId}/edit`
                  : `/game/${game.id}/projects/new`,
              )
            "
            :label="$t('common.edit')"
          />
        </ClientOnly>

        <ForceEnqueueButton v-if="game?.id" media-type="video_game" :media-id="game.id" />

        <DetailsReportButton @click="isReportModalOpen = true" />
      </template>

      <template #content>
        <DetailsSynopsis :text="game.summary">
          <details
            v-if="hasGameFacts"
            id="game-details"
            class="group mt-4 border-t theme-border-subtle theme-border"
          >
            <summary
              class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-md py-2 text-sm font-medium theme-text-secondary theme-hover-text theme-focus [&::-webkit-details-marker]:hidden"
            >
              <span>{{ $t("game.details") }}</span>
              <ChevronDownIcon
                class="size-4 shrink-0 theme-text-muted motion-safe:transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <dl
              class="grid gap-x-8 gap-y-4 pt-2 pb-3 text-sm leading-relaxed theme-text sm:grid-cols-2"
            >
              <div v-if="developers" class="min-w-0">
                <dt
                  :title="$t('game.developer')"
                  class="flex min-h-5 items-center theme-text-muted"
                >
                  <CodeXmlIcon class="size-4" aria-hidden="true" />
                  <span class="sr-only">{{ $t("game.developer") }}</span>
                </dt>
                <dd class="mt-1 wrap-break-word">{{ developers }}</dd>
              </div>
              <div v-if="publishers" class="min-w-0">
                <dt
                  :title="$t('game.publisher')"
                  class="flex min-h-5 items-center theme-text-muted"
                >
                  <MegaphoneIcon class="size-4" aria-hidden="true" />
                  <span class="sr-only">{{ $t("game.publisher") }}</span>
                </dt>
                <dd class="mt-1 wrap-break-word">{{ publishers }}</dd>
              </div>
              <div v-if="genres" class="min-w-0">
                <dt class="theme-text-muted">{{ $t("game.genres") }}</dt>
                <dd class="mt-1 wrap-break-word">{{ genres }}</dd>
              </div>
              <div v-if="platforms" class="min-w-0">
                <dt class="theme-text-muted">{{ $t("game.platforms") }}</dt>
                <dd class="mt-1 wrap-break-word">{{ platforms }}</dd>
              </div>
            </dl>
          </details>
        </DetailsSynopsis>

        <!-- Voice Cast -->
        <section>
          <DetailsSectionTabs
            v-if="hasCrew"
            v-model="activeTab"
            :tabs="tabs"
            :label="$t('details.tabsLabel')"
            id-prefix="cast-crew"
          />
          <div
            v-show="activeTab === 'cast'"
            id="cast-crew-panel-cast"
            :role="hasCrew ? 'tabpanel' : undefined"
            :aria-labelledby="hasCrew ? 'cast-crew-tab-cast' : undefined"
          >
            <DetailsCastHeader
              v-model:search="searchInput"
              :title="$t('details.castAndCrew')"
              :searchable="completeCastItems.length > 0"
              :subtitle="
                castTotal > 0
                  ? $t('media.rolesCount', { shown: castItems.length, total: castTotal })
                  : undefined
              "
            />

            <DetailsEmptyState v-if="castTotal === 0">
              {{ completeCastItems.length > 0 ? $t("search.noResults") : $t("details.noCast") }}
            </DetailsEmptyState>

            <PaginatedResponsiveGrid
              v-else
              :key="searchQuery"
              :items="castItems"
              :total-items="castTotal"
              :page="castPage"
              :page-size="MEDIA_CAST_PAGE_SIZE"
              grid-class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 md:gap-6"
              :item-key="(character) => character.id"
              @update:page="setCastPage"
            >
              <template #default="{ item: char }">
                <div
                  :key="char.id"
                  class="theme-input border theme-border-subtle theme-border rounded-2xl p-4 shadow-sm transition-colors theme-hover-border [content-visibility:auto] [contain-intrinsic-size:auto_260px]"
                >
                  <!-- 2 Column Layout for Games (Character -> Voice Actor) -->
                  <div class="flex flex-col sm:grid sm:grid-cols-2 gap-4">
                    <!-- Character -->
                    <div
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start"
                    >
                      <component
                        :is="char.characterDetailPath ? NuxtLink : 'div'"
                        :to="char.characterDetailPath"
                        class="w-16 sm:w-full relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                      >
                        <img
                          decoding="async"
                          loading="lazy"
                          v-if="char.mug_shot?.image_id || char.mug_shot?.url"
                          :src="
                            mediaImage(char.mug_shot?.image_id || char.mug_shot?.url, {
                              igdbSize: '1080p',
                            })
                          "
                          class="w-full h-full object-cover"
                          alt=""
                        />
                        <div
                          v-else
                          class="w-full h-full flex items-center justify-center theme-text-muted"
                        >
                          <UserIcon class="w-8 h-8 opacity-50" />
                        </div>
                      </component>
                      <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                        <div
                          class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                        >
                          <UserIcon class="w-3 h-3 flex-shrink-0" />
                          <span class="truncate block w-full">{{ $t("details.character") }}</span>
                        </div>
                        <div
                          class="flex items-center gap-1 font-bold text-sm theme-text w-full min-w-0"
                          :title="char.name"
                        >
                          <component
                            :is="char.characterDetailPath ? NuxtLink : 'span'"
                            :to="char.characterDetailPath"
                            class="truncate"
                            :class="{ 'hover:underline': char.characterDetailPath }"
                          >
                            {{ char.name }}
                          </component>
                          <a
                            v-if="char.url"
                            :href="char.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            :aria-label="`${char.name} (IGDB)`"
                            title="IGDB"
                            class="flex-shrink-0 rounded theme-text-muted theme-hover-text transition-colors"
                          >
                            <IgdbIcon class="w-5 h-5" />
                          </a>
                        </div>
                      </div>
                    </div>

                    <!-- Voice Actor -->
                    <div
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start border-t theme-border-subtle theme-border sm:border-t-0 pt-4 sm:pt-0 mt-2 sm:mt-0"
                    >
                      <template v-if="char.voiceActor">
                        <NuxtLink
                          :to="char.voiceActorProfilePath"
                          class="w-16 sm:w-full group relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                        >
                          <img
                            decoding="async"
                            loading="lazy"
                            v-if="char.voiceActor.profile_picture"
                            :src="
                              mediaImage(char.voiceActor.profile_picture, {
                                storageBucket: 'voice_actor_profile_pictures',
                              })
                            "
                            class="w-full h-full object-cover transition-transform duration-300"
                            alt="Voice Actor"
                          />
                          <div
                            v-else
                            class="w-full h-full flex items-center justify-center text-2xl font-bold theme-text-muted uppercase theme-surface-muted"
                          >
                            {{ char.voiceActor.firstname?.[0] }}{{ char.voiceActor.lastname?.[0] }}
                          </div>
                        </NuxtLink>
                        <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                          <div
                            class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                          >
                            <MicIcon class="w-3 h-3 flex-shrink-0" />
                            <span class="truncate block w-full">{{
                              $t("details.voiceActor")
                            }}</span>
                          </div>
                          <NuxtLink
                            :to="char.voiceActorProfilePath"
                            class="font-bold text-sm theme-text truncate hover:underline block w-full"
                            :title="char.voiceActor.firstname + ' ' + char.voiceActor.lastname"
                          >
                            {{ char.voiceActor.firstname }}
                            {{ char.voiceActor.lastname }}
                          </NuxtLink>
                          <div
                            v-if="char.voiceActor.performance"
                            class="text-xs theme-primary-text truncate mt-1"
                          >
                            {{ char.voiceActor.performance }}
                          </div>
                          <div v-if="char.voiceActor.note" class="text-xs theme-text-muted mt-1">
                            {{ char.voiceActor.note }}
                          </div>
                        </div>
                      </template>
                      <template v-else>
                        <div
                          class="w-16 sm:w-full relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                        >
                          <div
                            class="w-full h-full flex items-center justify-center theme-text-muted"
                          >
                            <UserIcon class="w-8 h-8 opacity-50" />
                          </div>
                        </div>
                        <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                          <div
                            class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                          >
                            <MicIcon class="w-3 h-3 opacity-50 flex-shrink-0" />
                            <span class="truncate block w-full">{{
                              $t("details.voiceActor")
                            }}</span>
                          </div>
                          <div class="text-sm theme-text-muted italic truncate block w-full">
                            {{ $t("details.notSpecified") }}
                          </div>
                        </div>
                      </template>
                    </div>
                  </div>
                </div>
              </template>
            </PaginatedResponsiveGrid>
            <span v-if="castTotal > 0" class="block text-xs theme-text-muted mt-4">{{
              $t("media.rolesCount", {
                shown: castItems.length,
                total: castTotal,
              })
            }}</span>
          </div>
          <div
            v-if="activeTab === 'crew'"
            id="cast-crew-panel-crew"
            role="tabpanel"
            aria-labelledby="cast-crew-tab-crew"
          >
            <DetailsCrewList :crew="crewMembers" />
          </div>
        </section>
      </template>
    </MediaDetailsLayout>

    <div v-else-if="!pending" class="text-center py-20 theme-text-muted min-h-screen">
      {{ $t("game.notFound") }}
    </div>

    <ReportModal v-model:open="isReportModalOpen" :target-url="currentUrl" />

    <div
      v-if="showPrepareDialog && isAdmin"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="presentation"
      @click.self="showPrepareDialog = false"
    >
      <form
        class="w-full max-w-lg space-y-5 rounded-2xl border theme-border theme-surface-overlay p-6 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prepare-game-dialog-title"
        @submit.prevent="triggerPrepareGame"
      >
        <div class="space-y-2">
          <h2 id="prepare-game-dialog-title" class="text-lg font-bold theme-text">
            {{ $t("game.prepareDialogTitle") }}
          </h2>
          <p class="text-sm theme-text-muted">
            {{ $t("game.prepareDialogDescription") }}
          </p>
        </div>
        <label for="prepare-game-wikipedia-language" class="block space-y-2">
          <span class="text-sm font-semibold theme-text">
            {{ $t("game.wikipediaSourceLanguage") }}
          </span>
          <input
            id="prepare-game-wikipedia-language"
            v-model="prepareWikipediaLanguage"
            type="text"
            required
            pattern="[a-z][a-z0-9-]*"
            autocomplete="off"
            class="w-full rounded-xl border theme-border theme-input px-4 py-2.5 text-sm theme-text"
          />
          <span class="block text-xs theme-text-muted">
            {{ $t("game.wikipediaSourceHint") }}
          </span>
        </label>
        <label for="prepare-game-dubbing-language" class="block space-y-2">
          <span class="text-sm font-semibold theme-text">
            {{ $t("admin.regionalDubbingLanguage") }}
          </span>
          <AdminLanguageSelect
            id="prepare-game-dubbing-language"
            v-model="prepareDubbingLanguage"
            required
          />
        </label>
        <div class="flex justify-end gap-3">
          <button
            type="button"
            class="rounded-xl border theme-border px-4 py-2 text-sm theme-text"
            @click="showPrepareDialog = false"
          >
            {{ $t("common.cancel") }}
          </button>
          <button
            type="submit"
            :disabled="isPreparing || !canPrepareGame"
            class="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {{ $t("game.prepareCredits") }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import MediaSkeleton from "../../components/MediaSkeleton.vue";
import DetailsCrewList from "../../components/layout/details/DetailsCrewList.vue";
import DetailsSectionTabs from "../../components/layout/details/DetailsSectionTabs.vue";
import { useCastCrewTabs } from "~/composables/useCastCrewTabs";
import MediaDetailsLayout from "../../components/layout/MediaDetailsLayout.vue";
import DetailsDubTabs from "../../components/layout/details/DetailsDubTabs.vue";
import DetailsStudioLink from "../../components/layout/details/DetailsStudioLink.vue";
import DetailsEditLink from "../../components/layout/details/DetailsEditLink.vue";
import DetailsReportButton from "../../components/layout/details/DetailsReportButton.vue";
import DetailsMetaChip from "../../components/layout/details/DetailsMetaChip.vue";
import DetailsExternalLink from "../../components/layout/details/DetailsExternalLink.vue";
import DetailsSynopsis from "../../components/layout/details/DetailsSynopsis.vue";
import DetailsCastHeader from "../../components/layout/details/DetailsCastHeader.vue";
import DetailsEmptyState from "../../components/layout/details/DetailsEmptyState.vue";
import IgdbIcon from "../../components/IgdbIcon.vue";
import { NuxtLink } from "#components";
import { useRoute, useRouter } from "vue-router";
import type { DubbingProjectCrewMember } from "@app/shared-logic";
import {
  fetchGameData,
  filterDetailCollectionItems,
  formatGameDetailCastCards,
  paginateDetailCollection,
  resolveDetailCollectionProject,
} from "@app/shared-logic";
import { buildPrepareGameRequest } from "./prepare-game-request";
import { MEDIA_CAST_PAGE_SIZE } from "../../utils/media-cast";

interface GameDubbingWork {
  voice_actor?: { id?: number | null } | null;
}

interface GameDubbingProject {
  id: number;
  language?: string | null;
  works?: GameDubbingWork[] | null;
  crew?: DubbingProjectCrewMember[];
  studio_data?: {
    id: number;
    logo_url?: string | null;
    name?: string | null;
  } | null;
}

import { computed, ref, watch } from "vue";
import { refDebounced } from "@vueuse/core";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  CodeXmlIcon,
  UserIcon,
  MicIcon,
  Gamepad2Icon,
  Loader2Icon,
  MegaphoneIcon,
  StarIcon,
} from "lucide-vue-next";
import ReportModal from "../../components/ReportModal.vue";
import { useMediaImage } from "~/composables/useMediaImage";
import { useSupabasePreconnect } from "~/composables/useSupabasePreconnect";
import {
  absoluteUrl,
  breadcrumbList,
  jsonLdScript,
  SCHEMA_CONTEXT,
  validHttpUrl,
} from "../../utils/structured-data";
import type { Organization, VideoGame, WithContext } from "schema-dts";

const mediaImage = useMediaImage();
useSupabasePreconnect();

const isReportModalOpen = ref(false);

const route = useRoute();
const router = useRouter();
const supabase = useSupabaseClient();
const gameId = (Array.isArray(route.params.id) ? route.params.id[0] : route.params.id) || "";
const siteUrl = useSiteConfig().url;
const currentUrl = computed(() => new URL(route.fullPath, siteUrl).href);

const { isAdmin } = useClientUser();

const isPreparing = ref(false);
const showPrepareDialog = ref(false);
const prepareWikipediaLanguage = ref("");
const prepareDubbingLanguage = ref("");
const canPrepareGame = computed(
  () =>
    buildPrepareGameRequest(
      Number(gameId),
      prepareWikipediaLanguage.value,
      prepareDubbingLanguage.value,
    ) !== null,
);

const { locale, t } = useI18n();
const localePath = useLocalePath();
const pageUrl = computed(() => absoluteUrl(siteUrl, localePath(`/game/${gameId}`)));

const cacheKey = `game-${gameId}-${locale.value}`;
const { data, pending, refresh, error } = await useAsyncData(
  cacheKey,
  () => fetchGameData(gameId, locale.value, "media-page"),
  {
    getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
  },
);
if (import.meta.server && error.value) throw error.value;
if (import.meta.server && data.value?.game_data_status === "degraded") {
  const requestEvent = useRequestEvent();
  if (requestEvent) requestEvent.context.disablePublicPageCache = true;
}

const game = computed(() => data.value?.game);
const dubbingProjects = computed(() => {
  const projects: GameDubbingProject[] = [...(data.value?.dubbingProjects || [])].filter(
    projectHasVoiceActor,
  );
  const currentLocale = locale.value.toLowerCase();
  return projects.sort((a, b) => {
    const aIsPref = a.language?.toLowerCase().startsWith(currentLocale) ? 1 : 0;
    const bIsPref = b.language?.toLowerCase().startsWith(currentLocale) ? 1 : 0;

    if (aIsPref !== bIsPref) {
      return bIsPref - aIsPref;
    }

    const aWorks = a.works?.length || 0;
    const bWorks = b.works?.length || 0;
    return bWorks - aWorks;
  });
});

function projectHasVoiceActor(project: GameDubbingProject): boolean {
  return (project.works || []).some((work) => work.voice_actor);
}

function projectVoiceActorCount(project: GameDubbingProject): number {
  const ids = new Set<number>();
  for (const work of project.works || []) {
    if (work.voice_actor?.id) ids.add(work.voice_actor.id);
  }
  return ids.size;
}

const coverUrl = computed(() =>
  mediaImage(game.value?.cover?.image_id || game.value?.cover?.url, { igdbSize: "cover_big" }),
);
// Screenshots are always landscape; IGDB artworks are often square or portrait box art, which
// object-cover crops and upscales into a blurry banner. Artwork is only the fallback.
const backdropUrl = computed(() => {
  const screenshot = game.value?.screenshots?.[0];
  const artwork = game.value?.artworks?.[0];
  return (
    mediaImage(screenshot?.image_id || screenshot?.url, { igdbSize: "screenshot_huge" }) ??
    mediaImage(artwork?.image_id || artwork?.url, { igdbSize: "1080p" })
  );
});

const activeDubProject = computed(() =>
  resolveDetailCollectionProject(dubbingProjects.value, route.query.dub),
);
const activeDubId = computed(() => activeDubProject.value?.id || null);

const getDisplayLanguage = useDubbingLanguageLabel();

const developers = computed(() =>
  game.value?.involved_companies
    ?.filter((c) => c.developer)
    .map((c) => c.company.name)
    .join(", "),
);
const publishers = computed(() =>
  game.value?.involved_companies
    ?.filter((c) => c.publisher)
    .map((c) => c.company.name)
    .join(", "),
);
const genres = computed(() => game.value?.genres?.map((genre) => genre.name).join(", "));
const platforms = computed(() =>
  game.value?.platforms?.map((platform) => platform.name).join(", "),
);
const hasGameFacts = computed(() =>
  Boolean(developers.value || publishers.value || genres.value || platforms.value),
);
const formatReleaseYear = (ts?: number) => (ts ? new Date(ts * 1000).getFullYear().toString() : "");

const searchQuery = ref("");
const searchInput = ref("");
const { page: castPage, setPage: setCastPage } = useUrlPagination("castPage");
const debouncedSearch = refDebounced(searchInput, 150);
watch(debouncedSearch, (val) => {
  searchQuery.value = val;
});
watch([searchQuery, activeDubId], ([search, dub], [previousSearch, previousDub]) => {
  if (
    search !== previousSearch ||
    (typeof previousDub === "number" &&
      previousDub > 0 &&
      typeof dub === "number" &&
      dub > 0 &&
      dub !== previousDub)
  ) {
    void setCastPage(1);
  }
});

const completeCastItems = computed(() =>
  formatGameDetailCastCards(data.value?.characters || [], activeDubProject.value),
);
const filteredCastItems = computed(() => {
  if (!searchQuery.value.trim()) return completeCastItems.value;
  return filterDetailCollectionItems(completeCastItems.value, searchQuery.value);
});
const castTotal = computed(() => filteredCastItems.value.length);
const castItems = computed(() =>
  paginateDetailCollection(filteredCastItems.value, castPage.value, MEDIA_CAST_PAGE_SIZE).map(
    (card) => ({
      ...card,
      // Linked roles open the character's page across titles. Unlinked roles have no public
      // page; admins reach the link panel from them.
      characterDetailPath: card.character_id
        ? localePath(`/characters/${card.character_id}`)
        : card.game_character_id && isAdmin.value
          ? localePath(`/character/game/${card.game_character_id}?manage=1`)
          : undefined,
      voiceActorProfilePath: card.voiceActor
        ? localePath(`/voice-actor/${card.voiceActor.id}`)
        : undefined,
    }),
  ),
);

async function triggerPrepareGame() {
  const body = buildPrepareGameRequest(
    Number(gameId),
    prepareWikipediaLanguage.value,
    prepareDubbingLanguage.value,
  );
  if (!isAdmin.value || !body) return;
  isPreparing.value = true;
  try {
    const result = await $fetch("/api/prepare_game", {
      method: "POST",
      body,
    });
    if (result.ok) {
      console.info(
        `[prepare_game] LLM: ${result.llmModel ?? "unknown"} | ${result.note ?? `${result.creditsAdded} credits added`}`,
      );
      showPrepareDialog.value = false;
    } else {
      console.error("prepare_game failed:", result.error);
    }
    await refresh();
  } catch (err) {
    console.error("prepare_game failed:", err);
  } finally {
    isPreparing.value = false;
  }
}

useOgImage(
  () => ({ type: "game", id: Number(gameId) }),
  { url: () => coverUrl.value || "", twitterCard: "summary" },
  () => game.value?.name ?? "",
);

useHead({
  title: computed(() => {
    const year = game.value?.first_release_date
      ? ` (${formatReleaseYear(game.value.first_release_date)})`
      : "";
    let base = game.value ? game.value.name + year : t("seo.gameTitleFallback");
    if (activeDubProject.value) {
      base +=
        " - " +
        t("details.dubbing", {
          lang: getDisplayLanguage(activeDubProject.value.language),
        });
    }
    return base;
  }),
  meta: [
    {
      name: "description",
      content: computed(() => {
        const title = game.value?.name || "";
        let desc =
          game.value?.summary ||
          (title ? t("seo.gameDescription", { title }) : t("seo.gameDescriptionFallback"));
        if (activeDubProject.value && title) {
          desc =
            t("seo.gameDescriptionDubbing", {
              lang: getDisplayLanguage(activeDubProject.value.language),
              title,
            }) +
            " " +
            desc;
        }
        return desc;
      }),
    },
  ],
  link: [
    { rel: "preconnect", href: "https://images.igdb.com" },
    { rel: "dns-prefetch", href: "https://images.igdb.com" },
  ],
  script: computed(() => {
    const current = game.value;
    if (!current) return [];
    const companies = (role: "developer" | "publisher"): Organization[] =>
      (current.involved_companies ?? [])
        .filter((company) => company[role])
        .map((company) => ({ "@type": "Organization", name: company.company.name }));
    return [
      jsonLdScript([
        {
          "@context": SCHEMA_CONTEXT,
          "@type": "VideoGame",
          url: pageUrl.value,
          name: current.name,
          image: validHttpUrl(coverUrl.value),
          description: current.summary,
          datePublished: current.first_release_date
            ? new Date(current.first_release_date * 1000).toISOString().slice(0, 10)
            : undefined,
          genre: (current.genres ?? []).map((genre) => genre.name),
          gamePlatform: (current.platforms ?? []).map((platform) => platform.name),
          author: companies("developer"),
          publisher: companies("publisher"),
        } satisfies WithContext<VideoGame>,
        breadcrumbList([
          { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
          { name: t("search.videoGame"), url: absoluteUrl(siteUrl, localePath("/games")) },
          { name: current.name, url: pageUrl.value },
        ]),
      ]),
    ];
  }),
});

const { activeTab, tabs, hasCrew, crewMembers } = useCastCrewTabs(
  () => activeDubProject.value?.crew,
  () => castTotal.value,
);
</script>
