<template>
  <div v-if="route.params.seasonNumber === undefined">
    <MediaSkeleton v-if="pending && !serie" />
    <MediaDetailsLayout
      v-else-if="serie"
      :share-dub="activeIsOriginal ? 'original' : activeDubProject?.id"
      :title="serie.name"
      :backdrop-url="backdropUrl"
      :poster-url="posterUrl"
      :loading="pending"
    >
      <template #metadata>
        <DetailsMetaChip>
          {{ serie.first_air_date ? serie.first_air_date.split("-")[0] : "" }}
          <template v-if="serie.number_of_seasons"
            >{{ $t("common.separator") }}{{ serie.number_of_seasons }}
            {{ $t("details.seasons") }}</template
          >
        </DetailsMetaChip>
        <DetailsMetaChip v-if="serie.original_name !== serie.name" variant="secondary">
          {{ serie.original_name }}
        </DetailsMetaChip>
        <DetailsMetaChip variant="rating">
          <StarIcon class="w-4 h-4 theme-rating fill-current" />
          {{ serie.vote_average?.toFixed(1) }}
        </DetailsMetaChip>
        <div class="contents">
          <DetailsExternalLink
            :href="`https://www.themoviedb.org/tv/${serie.id}`"
            :label="$t('common.tmdb')"
          />
          <DetailsExternalLink
            v-if="tvdbId"
            :href="`https://thetvdb.com/search?query=${tvdbId}`"
            :label="$t('common.tvdb')"
          />
        </div>
      </template>

      <template #actions-left>
        <DetailsDubTabs
          :projects="dubbingProjects"
          :active-id="activeDubId ?? 0"
          :language-label="getDisplayLanguage"
          :count="projectVoiceActorCount"
          :original="
            canShowOriginalVersion
              ? {
                  active: isOriginalVersion,
                  count: aggregateCredits.cast?.length || 0,
                }
              : null
          "
        />
      </template>

      <template #actions-right>
        <DetailsStudioLink
          v-if="activeDubProject?.studio_data"
          :studio="activeDubProject.studio_data"
        />

        <DetailsEditLink
          v-if="isAdmin && serie?.id && !isOriginalVersion"
          :to="
            localePath(
              activeDubId
                ? `/show/${serie.id}/projects/${activeDubId}/edit`
                : `/show/${serie.id}/projects/new`,
            )
          "
          :label="$t('common.edit')"
        />

        <ForceEnqueueButton v-if="serie?.id" media-type="tv" :media-id="serie.id" />

        <DetailsReportButton @click="openReportModal" />
      </template>

      <template #content>
        <DetailsSynopsis :text="serie.overview" />

        <!-- Seasons -->
        <section v-if="seasonTotal > 0" class="mb-10">
          <h2 class="text-2xl font-bold mb-6">
            {{ $t("details.seasons") }}
          </h2>
          <ProgressiveResponsiveGrid
            :items="seasonItems"
            :total-items="seasonTotal"
            :batch-size="12"
            grid-class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 md:gap-6"
            :item-key="(season) => season.season_number"
            @show-more="showMoreSeasons"
          >
            <template #default="{ item: season }">
              <NuxtLink
                :key="season.season_number"
                :to="season.detailLocation"
                class="group cursor-pointer block theme-input border theme-border-subtle theme-border rounded-2xl p-3 shadow-sm transition-colors theme-hover-border hover:shadow-md"
              >
                <div
                  class="relative w-full aspect-[2/3] rounded-xl overflow-hidden mb-3 theme-surface-muted"
                >
                  <img
                    decoding="async"
                    loading="lazy"
                    v-if="season.poster_path"
                    :src="
                      resolveMediaImage(season.poster_path, { tmdbSize: 'original' }) ?? undefined
                    "
                    class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    :alt="season.name ?? ''"
                  />
                  <div
                    v-else
                    class="w-full h-full flex items-center justify-center theme-text-muted theme-text-secondary"
                  >
                    <ClapperboardIcon class="w-8 h-8" />
                  </div>
                </div>
                <div class="flex flex-col">
                  <h3
                    class="font-bold text-sm theme-text truncate theme-hover-primary-text transition-colors"
                  >
                    {{ season.name }}
                  </h3>
                  <div v-if="season.episode_count" class="text-xs theme-text-muted mt-0.5">
                    {{ season.episode_count }} {{ $t("details.episodes") }}
                  </div>
                </div>
              </NuxtLink>
            </template>
          </ProgressiveResponsiveGrid>
        </section>

        <!-- Voice Cast -->
        <section
          :ref="observeCharacterImages(castItems.map((actor) => actor.characterImageRequest))"
        >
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
              :completion="isAdmin ? castCompletion : null"
              :subtitle="
                $t('media.rolesCount', {
                  shown: castItems.length,
                  total: castTotal,
                })
              "
            >
              <p v-if="dubCreditCount != null" class="theme-text-muted text-sm mt-1">
                {{ $t("media.dubCreditsListed", { count: dubCreditCount }) }}
              </p>
              <span v-if="isOriginalVersion" class="theme-text-muted text-sm">
                {{ $t("details.originalAudio") }}
              </span>
            </DetailsCastHeader>

            <ProgressiveResponsiveGrid
              :key="searchQuery"
              :items="castCards"
              :total-items="castTotal"
              :batch-size="MEDIA_CAST_PAGE_SIZE"
              grid-class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 md:gap-6"
              :item-key="(actor) => actor.id"
              @show-more="showMoreCast"
            >
              <template #default="{ item: actor }">
                <div
                  :key="actor.id"
                  class="theme-input border theme-border-subtle theme-border rounded-2xl p-4 shadow-sm transition-colors theme-hover-border [content-visibility:auto] [contain-intrinsic-size:auto_260px]"
                >
                  <div class="flex flex-col sm:grid sm:grid-cols-3 gap-4">
                    <!-- Original Actor -->
                    <div
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start"
                    >
                      <component
                        :is="actor.actorId ? NuxtLink : 'div'"
                        :to="actor.actorLinkPath"
                        class="w-16 sm:w-full group relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                      >
                        <img
                          decoding="async"
                          loading="lazy"
                          v-if="actor.profile_path"
                          :src="actor.profile_path"
                          class="w-full h-full object-cover transition-transform duration-300"
                          alt="Actor"
                        />
                        <PortraitPlaceholder v-else :name="actor.name" />
                      </component>
                      <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                        <div
                          class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                        >
                          <ClapperboardIcon class="w-3 h-3 flex-shrink-0" />
                          <span class="truncate block w-full">{{ $t("details.actor") }}</span>
                        </div>
                        <component
                          :is="actor.actorId ? NuxtLink : 'div'"
                          :to="actor.actorLinkPath"
                          class="font-bold text-sm theme-text truncate hover:underline block w-full"
                          :title="actor.name"
                        >
                          {{ actor.name }}
                        </component>
                      </div>
                    </div>

                    <!-- Character -->
                    <div
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start"
                    >
                      <div
                        class="w-16 sm:w-full relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                      >
                        <CharacterPhoto
                          :image="imageFor(actor.characterImageRequest)"
                          :alt="actor.character || actor.workCharacterName || ''"
                          @error="reportImageError(actor.characterImageRequest)"
                        >
                          <PortraitPlaceholder :name="actor.roleLabel || actor.workCharacterName" />
                        </CharacterPhoto>
                      </div>
                      <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                        <div
                          class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                        >
                          <UserIcon class="w-3 h-3 flex-shrink-0" />
                          <span class="truncate block w-full">{{ $t("details.character") }}</span>
                        </div>
                        <NuxtLink
                          v-if="actor.characterDetailPath"
                          :to="actor.characterDetailPath"
                          class="font-bold text-sm theme-text truncate block w-full hover:underline"
                          :title="actor.roleLabel || actor.workCharacterName || ''"
                        >
                          {{
                            actor.roleLabel ||
                            actor.workCharacterName ||
                            $t("details.unknownCharacter")
                          }}
                        </NuxtLink>
                        <div
                          v-else
                          class="font-bold text-sm theme-text truncate block w-full"
                          :title="actor.roleLabel || actor.workCharacterName || ''"
                        >
                          {{
                            actor.roleLabel ||
                            actor.workCharacterName ||
                            $t("details.unknownCharacter")
                          }}
                        </div>
                      </div>
                    </div>

                    <!-- Voice Actor, or the original actor for the original version -->
                    <div
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start border-t theme-border-subtle theme-border sm:border-t-0 pt-4 sm:pt-0 mt-2 sm:mt-0"
                    >
                      <template v-if="actor.voiceActor && !isOriginalVersion">
                        <NuxtLink
                          :to="actor.voiceActorLinkPath"
                          class="w-16 sm:w-full group relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                        >
                          <img
                            decoding="async"
                            loading="lazy"
                            v-if="actor.voiceActor.profile_picture"
                            :src="
                              mediaImage(actor.voiceActor.profile_picture, {
                                storageBucket: 'voice_actor_profile_pictures',
                              })
                            "
                            class="w-full h-full object-cover transition-transform duration-300"
                            alt="Voice Actor"
                          />
                          <PortraitPlaceholder
                            v-else
                            :name="`${actor.voiceActor.firstname ?? ''} ${actor.voiceActor.lastname ?? ''}`"
                          />
                        </NuxtLink>
                        <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                          <div
                            class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                          >
                            <MicIcon class="w-3 h-3 flex-shrink-0" />
                            <span class="truncate block w-full">{{
                              $t("details.voiceActor")
                            }}</span>
                            <CreditStatusBadge :status="actor.voiceActor.reviewed_status" />
                          </div>
                          <NuxtLink
                            :to="actor.voiceActorLinkPath"
                            class="font-bold text-sm theme-text truncate hover:underline block w-full"
                            :title="actor.voiceActor.firstname + ' ' + actor.voiceActor.lastname"
                          >
                            {{ actor.voiceActor.firstname }}
                            {{ actor.voiceActor.lastname }}
                          </NuxtLink>
                          <div v-if="actor.voiceActor.note" class="text-xs theme-text-muted mt-1">
                            {{ actor.voiceActor.note }}
                          </div>
                        </div>
                      </template>
                      <template v-else-if="isOriginalVersion">
                        <component
                          :is="actor.actorId ? NuxtLink : 'div'"
                          :to="actor.actorLinkPath"
                          class="w-16 sm:w-full group relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                          :aria-label="actor.name"
                        >
                          <img
                            decoding="async"
                            loading="lazy"
                            v-if="actor.profile_path"
                            :src="actor.profile_path"
                            class="w-full h-full object-cover transition-transform duration-300"
                            alt="Actor"
                          />
                          <PortraitPlaceholder v-else :name="actor.name" />
                        </component>
                        <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                          <div
                            class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                          >
                            <ClapperboardIcon class="w-3 h-3 flex-shrink-0" />
                            <span class="truncate block w-full">{{ $t("details.actor") }}</span>
                          </div>
                          <component
                            :is="actor.actorId ? NuxtLink : 'div'"
                            :to="actor.actorLinkPath"
                            class="font-bold text-sm theme-text truncate hover:underline block w-full"
                            :title="actor.name"
                          >
                            {{ actor.name }}
                          </component>
                        </div>
                      </template>
                      <template v-else>
                        <div
                          class="w-16 sm:w-full relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                        >
                          <PortraitPlaceholder />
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
            </ProgressiveResponsiveGrid>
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
      {{ $t("series.notFound") }}
    </div>

    <LazyReportModal
      v-if="hasOpenedReportModal"
      v-model:open="isReportModalOpen"
      :target-url="currentUrl"
    />
  </div>
  <NuxtPage v-else />
</template>

<script setup lang="ts">
import { setPublicDetailData } from "../../utils/public-page-cache";
import { resolveMediaImage } from "@app/shared-logic";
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
import CharacterPhoto from "../../components/CharacterPhoto.vue";
import {
  useCharacterImages,
  type CharacterImageRequest,
} from "../../composables/useCharacterImages";
import { useCharacterImageViewport } from "../../composables/useCharacterImageViewport";
import { useRoute, useRouter } from "vue-router";
import type { Link as HeadLink } from "@unhead/vue";
import { NuxtLink } from "#components";

import type { MediaDetailCredits, MediaDetailDubbingProject } from "@app/shared-logic";
import { computed, ref, watch } from "vue";
import { refDebounced } from "@vueuse/core";
import { ArrowLeftIcon, ClapperboardIcon, UserIcon, MicIcon, StarIcon } from "lucide-vue-next";
import {
  hasOriginalVersion,
  isOriginalVersionQuery,
  matchCastWorks,
  MEDIA_CAST_PAGE_SIZE,
  originalVersionCast,
  countCreditedDubWorks,
  mediaDubLanguagePriority,
  summarizeCastCompletion,
  type DisplayCastActor,
  type MediaProjectView,
} from "../../utils/media-cast";
import { useMediaImage } from "~/composables/useMediaImage";
import { useSupabasePreconnect } from "~/composables/useSupabasePreconnect";
import {
  absoluteUrl,
  breadcrumbList,
  isoDate,
  jsonLdScript,
  personNodes,
  SCHEMA_CONTEXT,
  STRUCTURED_DATA_CAST_LIMIT,
  truncateMetaText,
  validHttpUrl,
} from "../../utils/structured-data";
import type { TVSeries, WithContext } from "schema-dts";

const mediaImage = useMediaImage();
useSupabasePreconnect();

const isReportModalOpen = ref(false);
const hasOpenedReportModal = ref(false);

function openReportModal(): void {
  hasOpenedReportModal.value = true;
  isReportModalOpen.value = true;
}

const route = useRoute();
const isShowRoute = computed(() => route.params.seasonNumber === undefined);
const router = useRouter();
const showId = computed(
  () => (Array.isArray(route.params.id) ? route.params.id[0] : route.params.id) || "",
);
const siteUrl = useSiteConfig().url;
const currentUrl = computed(() => new URL(route.fullPath, siteUrl).href);

const { isAdmin } = useClientUser();

const { locale, t } = useI18n();
const localePath = useLocalePath();
const localePrefix = useLocalePathPrefix();
// Labels are resolved once per render, not once per card.
const cardLabels = computed(() => ({
  actor: t("details.actor"),
  character: t("details.character"),
  voiceActor: t("details.voiceActor"),
  unknownCharacter: t("details.unknownCharacter"),
}));
const pageUrl = computed(() => new URL(localePath(`/show/${showId.value}`), siteUrl).href);

const showPageRequest = useShowPageData(showId, locale);
await showPageRequest;
const { currentData: data, pending, error } = showPageRequest;
if (import.meta.server && error.value) throw error.value;
setPublicDetailData({ media: data.value });

const serie = computed(() => {
  const show = data.value?.serie;
  return show && String(show.id) === showId.value ? show : undefined;
});
type ShowSeasonItem = {
  season_number: number;
  name?: string | null;
  poster_path?: string | null;
  episode_count?: number | null;
};
const seasons = computed<ShowSeasonItem[]>(() => serie.value?.seasons || []);
const visibleSeasonsCount = ref(12);
watch(showId, () => {
  visibleSeasonsCount.value = 12;
});
function showMoreSeasons() {
  visibleSeasonsCount.value += 12;
}
const seasonTotal = computed(() => seasons.value.length);
const seasonItems = computed(() => {
  return seasons.value.slice(0, visibleSeasonsCount.value).map((season) => ({
    ...season,
    detailLocation: {
      path: localePath(`/show/${showId.value}/season/${season.season_number}`),
      query: isOriginalVersion.value
        ? { dub: "original" }
        : activeDubId.value
          ? { dub: activeDubId.value }
          : {},
    },
  }));
});
const projectVoiceActorMetrics = computed(() => {
  const visibleProjects: MediaDetailDubbingProject[] = [];
  const actorCounts = new Map<number, number>();

  for (const project of data.value?.dubbingProjects || []) {
    let hasVoiceActor = false;
    const actorIds = new Set<number>();

    for (const work of project.works || []) {
      const voiceActorId = work.voice_actor_id ?? work.voice_actor?.id;
      if (voiceActorId !== undefined && voiceActorId !== null) {
        hasVoiceActor = true;
        if (voiceActorId) actorIds.add(voiceActorId);
      }
    }

    actorCounts.set(project.id, actorIds.size);
    if (hasVoiceActor) visibleProjects.push(project);
  }

  const currentLocale = locale.value.toLowerCase();
  visibleProjects.sort((a, b) => {
    const aIsPref = mediaDubLanguagePriority(a.language, currentLocale);
    const bIsPref = mediaDubLanguagePriority(b.language, currentLocale);

    if (aIsPref !== bIsPref) {
      return bIsPref - aIsPref;
    }

    const aWorks = a.works?.length || 0;
    const bWorks = b.works?.length || 0;
    return bWorks - aWorks;
  });

  return { projects: visibleProjects, actorCounts };
});
const dubbingProjects = computed(() => projectVoiceActorMetrics.value.projects);
const voiceActorsById = computed(
  () => new Map((data.value?.voiceActors || []).map((voiceActor) => [voiceActor.id, voiceActor])),
);

function projectVoiceActorCount(project: MediaDetailDubbingProject): number {
  return projectVoiceActorMetrics.value.actorCounts.get(project.id) || 0;
}
const aggregateCredits = computed<MediaDetailCredits>(
  () => data.value?.aggregateCredits || { cast: [] },
);
const canShowOriginalVersion = computed(() =>
  hasOriginalVersion(serie.value?.original_language, aggregateCredits.value.cast),
);
const originalVersionRequested = computed(() => isOriginalVersionQuery(route.query.dub));
const isOriginalVersion = computed(
  () => canShowOriginalVersion.value && originalVersionRequested.value,
);

const backdropUrl = computed(() =>
  resolveMediaImage(serie.value?.backdrop_path, { tmdbSize: "original" }),
);

const posterUrl = computed(() =>
  resolveMediaImage(serie.value?.poster_path, { tmdbSize: "original" }),
);

const activeDubId = computed(() => {
  if (originalVersionRequested.value) return null;
  if (route.query.dub) {
    const requestedId = Number(route.query.dub);
    if (
      Number.isSafeInteger(requestedId) &&
      dubbingProjects.value.some((project) => project.id === requestedId)
    ) {
      return requestedId;
    }
  }
  return dubbingProjects.value[0]?.id || null;
});

const activeProjectView = computed<MediaProjectView<MediaDetailDubbingProject> | undefined>(() => {
  if (originalVersionRequested.value) {
    if (!isOriginalVersion.value || !serie.value?.original_language) return undefined;
    return {
      kind: "original",
      key: "original",
      language: serie.value.original_language,
    };
  }
  const project =
    dubbingProjects.value.find((candidate) => candidate.id === activeDubId.value) ||
    dubbingProjects.value[0];
  return project ? { kind: "dubbing", key: project.id, project } : undefined;
});
const activeDubProject = computed(() =>
  activeProjectView.value?.kind === "dubbing" ? activeProjectView.value.project : undefined,
);
const activeIsOriginal = computed(() => activeProjectView.value?.kind === "original");

const getDisplayLanguage = useDubbingLanguageLabel();

// Format cast and attach voice actors
type ShowDisplayCastActor = DisplayCastActor & {
  actorLinkPath?: string;
  roleLabel: string;
  characterImageRequest: CharacterImageRequest;
  voiceActorLinkPath: string;
};

const formattedCast = computed<DisplayCastActor[]>(() => {
  const cast = aggregateCredits.value.cast;
  if (!cast) return [];

  if (activeIsOriginal.value) return originalVersionCast(cast);

  // Get works (dubbing links) for the currently active dubbing project
  const works = activeDubProject.value?.works || [];

  const { matches, unmatchedWorks } = matchCastWorks(cast, works);

  const matchedCards = matches.flatMap(({ actor, works: actorWorks }) => {
    const profilePath = resolveMediaImage(actor.profile_path, { tmdbSize: "w185" });
    // Find the voice actor work for this physical actor
    const cards = actorWorks.length > 0 ? actorWorks : [null];
    return cards.map((work) => {
      const voiceActor = work
        ? (work.voice_actor_id ? voiceActorsById.value.get(work.voice_actor_id) : undefined) ||
          work.voice_actor
        : undefined;
      // Fallback character name from DB when TMDB returns no roles
      const workCharacterName = work?.character_name || null;

      return {
        ...actor,
        actorId: actor.id,
        id: work ? `${actor.id}-${work.id}` : actor.id,
        dubbingWorkId: work?.id,
        profile_path: profilePath,
        voiceActor: voiceActor
          ? { ...voiceActor, note: work?.note, reviewed_status: work?.reviewed_status }
          : null,
        workCharacterName,
        showCharacterId: work?.show_character_id ?? null,
        tvdbCharacterId: work?.tvdb_character_id ?? null,
        characterId: work?.character_id ?? null,
      };
    });
  });

  // Keep manually entered works visible even when TMDB no longer returns the
  // linked actor (or the work has no TMDB actor id).
  const unmatchedCards = unmatchedWorks.map((work) => {
    const voiceActor = work.voice_actor_id
      ? voiceActorsById.value.get(work.voice_actor_id)
      : work.voice_actor;

    return {
      id: `work-${work.id}`,
      dubbingWorkId: work.id,
      name: work.character_name || t("details.unknownCharacter"),
      profile_path: null,
      character: work.character_name || null,
      voiceActor: voiceActor
        ? { ...voiceActor, note: work.note, reviewed_status: work.reviewed_status }
        : null,
      workCharacterName: work.character_name || null,
      showCharacterId: work.show_character_id ?? null,
      tvdbCharacterId: work.tvdb_character_id ?? null,
      characterId: work.character_id ?? null,
    };
  });

  return [...matchedCards, ...unmatchedCards];
});

const searchQuery = ref("");
const searchInput = ref("");
const visibleCastCount = ref(MEDIA_CAST_PAGE_SIZE);
const debouncedSearch = refDebounced(searchInput, 150);
watch(debouncedSearch, (val) => {
  searchQuery.value = val;
});
watch([searchQuery, () => route.query.dub, showId, activeDubId], () => {
  visibleCastCount.value = MEDIA_CAST_PAGE_SIZE;
});

function showMoreCast() {
  visibleCastCount.value += MEDIA_CAST_PAGE_SIZE;
}

const filteredCast = computed(() => {
  const cast = formattedCast.value;
  const query = searchQuery.value.trim().toLowerCase();
  if (!query) return cast;

  return cast.filter((actor: DisplayCastActor) => {
    const searchable = [
      actor.name,
      actor.character,
      actor.workCharacterName,
      actor.voiceActor?.firstname,
      actor.voiceActor?.lastname,
      `${actor.voiceActor?.firstname || ""} ${actor.voiceActor?.lastname || ""}`.trim(),
      ...(actor.roles || []).map((role) => role.character),
    ];
    return searchable.some((value) =>
      String(value || "")
        .toLowerCase()
        .includes(query),
    );
  });
});
const castTotal = computed(() => filteredCast.value.length);
const castItems = computed<ShowDisplayCastActor[]>(() => {
  return filteredCast.value.slice(0, visibleCastCount.value).map((actor) => {
    const roles = actor.roles || [];
    const roleLabel = roles
      .map((role) =>
        role.episode_count ? `${role.character} (${role.episode_count} eps)` : role.character,
      )
      .join(", ");
    return {
      ...actor,
      characterImageRequest: characterRequest(actor),
      actorLinkPath: actor.actorId ? localePrefix(`/actor/${actor.actorId}`) : undefined,
      voiceActorLinkPath: actor.voiceActor
        ? localePrefix(`/voice-actor/${actor.voiceActor.id}`)
        : "",
      roleLabel,
    };
  });
});

function savedTvdbRole(actor: Pick<DisplayCastActor, "roles">) {
  const creditId = actor.roles?.length === 1 ? actor.roles[0]?.credit_id : undefined;
  return creditId ? data.value?.tvdbCastRoles?.[creditId] : undefined;
}
const dubCreditCount = computed(() =>
  activeDubProject.value ? countCreditedDubWorks(formattedCast.value) : null,
);
const castCompletion = computed(() =>
  summarizeCastCompletion(
    formattedCast.value,
    (actor) => {
      if (actor.showCharacterId) return actor.tvdbCharacterId != null;
      const roles = actor.roles ?? [];
      return (
        roles.length > 0 &&
        roles.every(({ credit_id }) => credit_id && data.value?.tvdbCastRoles?.[credit_id])
      );
    },
    activeDubProject.value != null,
  ),
);

function characterRequest(actor: DisplayCastActor): CharacterImageRequest {
  return {
    mediaType: "tv",
    mediaId: String(route.params.id),
    names: [...(actor.roles ?? []).map((role) => role.character), actor.workCharacterName],
    performer:
      actor.actorId === undefined
        ? undefined
        : { name: actor.name, singleRole: actor.roles?.length === 1 },
    tvdbCharacterId: actor.showCharacterId
      ? actor.tvdbCharacterId
      : savedTvdbRole(actor)?.tvdbCharacterId,
  };
}
const characterImageRequests = computed(() =>
  castItems.value.map((actor) => actor.characterImageRequest),
);
const { activeRequests, observe: observeCharacterImages } =
  useCharacterImageViewport(characterImageRequests);
const { imageFor, characterIdFor, reportImageError, tvdbIds } = useCharacterImages(activeRequests);
const tvdbId = computed(() => tvdbIds.value[`tv:${route.params.id}`]);
function characterDetailPath(
  actor: DisplayCastActor & { characterImageRequest: CharacterImageRequest },
): string | undefined {
  // Prefer the character across titles, then the registered role or a TVDB cast match.
  if (actor.characterId) return localePath(`/characters/${actor.characterId}`);
  if (actor.showCharacterId && isAdmin.value) {
    return localePath(`/character/show/${actor.showCharacterId}?manage=1`);
  }
  if (actor.characterImageRequest.tvdbCharacterId != null) {
    const roleId = actor.showCharacterId ?? savedTvdbRole(actor)?.roleId;
    if (roleId) return localePath(`/character/show/${roleId}`);
  }
  // The TVDB view is an admin tool (register or link the character); visitors get no link here.
  const characterId = isAdmin.value ? characterIdFor(actor.characterImageRequest) : undefined;
  return characterId
    ? localePath({
        path: `/character/tvdb/${characterId}`,
        query: { manage: "1", mediaType: "tv", mediaId: route.params.id },
      })
    : undefined;
}

// Resolve asynchronous character links once per visible card, not in each binding.
const castCards = computed(() =>
  castItems.value.map((actor) => ({
    ...actor,
    characterDetailPath: characterDetailPath(actor),
  })),
);

useOgImage(
  () => ({ type: "show", id: Number(showId.value) }),
  { url: () => backdropUrl.value || posterUrl.value || "" },
  () => serie.value?.name ?? "",
  () => isShowRoute.value,
);

useHead({
  title: computed(() => {
    if (!isShowRoute.value) return undefined;
    const year = serie.value?.first_air_date
      ? ` (${new Date(serie.value.first_air_date).getFullYear()})`
      : "";
    let base = serie.value ? `${serie.value.name}${year}` : t("seo.showTitleFallback");
    if (activeDubProject.value) {
      base += ` - ${t("details.dubbing", { lang: getDisplayLanguage(activeDubProject.value.language) })}`;
    }
    return truncateMetaText(base, 55);
  }),
  meta: computed(() =>
    isShowRoute.value
      ? [
          {
            name: "description",
            content: computed(() => {
              const title = serie.value?.name || "";
              let desc =
                serie.value?.overview ||
                (title ? t("seo.showDescription", { title }) : t("seo.showDescriptionFallback"));
              if (activeDubProject.value && title) {
                desc =
                  t("seo.showDescriptionDubbing", {
                    lang: getDisplayLanguage(activeDubProject.value.language),
                    title,
                  }) +
                  " " +
                  desc;
              }
              return truncateMetaText(desc);
            }),
          },
          {
            name: "keywords",
            content: computed(() => {
              const title = serie.value?.name || "";
              if (!title) return t("home.meta.keywords");
              return t("seo.showKeywords", { title });
            }),
          },
          {
            property: "og:title",
            content: computed(() => {
              const year = serie.value?.first_air_date
                ? ` (${new Date(serie.value.first_air_date).getFullYear()})`
                : "";
              let base = serie.value ? `${serie.value.name}${year}` : t("seo.showTitleFallback");
              if (activeDubProject.value) {
                base += ` - ${t("details.dubbing", { lang: getDisplayLanguage(activeDubProject.value.language) })}`;
              }
              return truncateMetaText(base, 55);
            }),
          },
          {
            property: "og:description",
            content: computed(() => {
              const title = serie.value?.name || "";
              let desc =
                serie.value?.overview ||
                (title ? t("seo.showDescription", { title }) : t("seo.showDescriptionFallback"));
              if (activeDubProject.value && title) {
                desc =
                  t("seo.showDescriptionDubbing", {
                    lang: getDisplayLanguage(activeDubProject.value.language),
                    title,
                  }) +
                  " " +
                  desc;
              }
              return truncateMetaText(desc);
            }),
          },
          {
            property: "og:type",
            content: "video.tv_show",
          },
          {
            name: "twitter:title",
            content: computed(() => {
              const year = serie.value?.first_air_date
                ? ` (${new Date(serie.value.first_air_date).getFullYear()})`
                : "";
              let base = serie.value ? `${serie.value.name}${year}` : t("seo.showTitleFallback");
              if (activeDubProject.value) {
                base += ` - ${t("details.dubbing", { lang: getDisplayLanguage(activeDubProject.value.language) })}`;
              }
              return truncateMetaText(base, 55);
            }),
          },
          {
            name: "twitter:description",
            content: computed(() => {
              const title = serie.value?.name || "";
              let desc =
                serie.value?.overview ||
                (title ? t("seo.showDescription", { title }) : t("seo.showDescriptionFallback"));
              if (activeDubProject.value && title) {
                desc =
                  t("seo.showDescriptionDubbing", {
                    lang: getDisplayLanguage(activeDubProject.value.language),
                    title,
                  }) +
                  " " +
                  desc;
              }
              return truncateMetaText(desc);
            }),
          },
        ]
      : [],
  ),
  link: computed<HeadLink[]>(() =>
    isShowRoute.value
      ? [
          { rel: "preconnect", href: "https://image.tmdb.org" },
          { rel: "dns-prefetch", href: "https://image.tmdb.org" },
        ]
      : [],
  ),
  script: computed(() => {
    if (!isShowRoute.value) return [];
    const title = serie.value?.name || "";
    // Nothing while the show is loading or failed to load.
    if (!title) return [];
    return [
      jsonLdScript([
        {
          "@context": SCHEMA_CONTEXT,
          "@type": "TVSeries",
          url: pageUrl.value,
          name: title,
          image: validHttpUrl(posterUrl.value || backdropUrl.value),
          description: serie.value?.overview || t("seo.showDescription", { title }),
          startDate: isoDate(serie.value?.first_air_date),
          // Bounded: structured data needs a representative cast, not hundreds of entries. The
          // credited actors do not depend on the selected dub, so the page stays one document per URL.
          actor: personNodes(
            (aggregateCredits.value.cast ?? []).map((actor) => ({
              name: actor.name,
              url: absoluteUrl(siteUrl, localePrefix(`/actor/${actor.id}`)),
            })),
            STRUCTURED_DATA_CAST_LIMIT,
          ),
        } satisfies WithContext<TVSeries>,
        breadcrumbList([
          { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
          { name: t("footer.series"), url: absoluteUrl(siteUrl, localePath("/series")) },
          { name: title, url: pageUrl.value },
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
