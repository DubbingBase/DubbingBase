<template>
  <div>
    <MediaSkeleton v-if="pending && !movie" />
    <MediaDetailsLayout
      v-else-if="movie"
      :share-dub="activeIsOriginal ? 'original' : activeDubProject?.id"
      :title="movie.title"
      :backdrop-url="backdropUrl"
      :poster-url="posterUrl"
      :loading="pending"
    >
      <template #metadata>
        <DetailsMetaChip>{{
          movie.release_date ? movie.release_date.split("-")[0] : ""
        }}</DetailsMetaChip>
        <DetailsMetaChip v-if="movie.original_title !== movie.title" variant="secondary">
          {{ movie.original_title }}
        </DetailsMetaChip>
        <DetailsMetaChip variant="rating">
          <StarIcon class="w-4 h-4 theme-rating fill-current" />
          {{ movie.vote_average?.toFixed(1) }}
        </DetailsMetaChip>
        <div class="contents">
          <DetailsExternalLink
            :href="`https://www.themoviedb.org/movie/${movie.id}`"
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
                  count: movie?.credits?.cast?.length || 0,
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
          v-if="isAdmin && movie?.id && !isOriginalVersion"
          :to="
            localePath(
              activeDubId
                ? `/movie/${movie.id}/projects/${activeDubId}/edit`
                : `/movie/${movie.id}/projects/new`,
            )
          "
          :label="$t('common.edit')"
        />

        <ForceEnqueueButton v-if="movie?.id" media-type="movie" :media-id="movie.id" />

        <DetailsReportButton @click="openReportModal" />
      </template>

      <template #content>
        <DetailsSynopsis :text="movie.overview" />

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
                        :is="actor.actorProfilePath ? NuxtLink : 'div'"
                        :to="actor.actorProfilePath"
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
                          <span class="truncate block w-full">{{ cardLabels.actor }}</span>
                        </div>
                        <component
                          :is="actor.actorProfilePath ? NuxtLink : 'div'"
                          :to="actor.actorProfilePath"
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
                          <PortraitPlaceholder :name="actor.character || actor.workCharacterName" />
                        </CharacterPhoto>
                      </div>
                      <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                        <div
                          class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                        >
                          <UserIcon class="w-3 h-3 flex-shrink-0" />
                          <span class="truncate block w-full">{{ cardLabels.character }}</span>
                        </div>
                        <NuxtLink
                          v-if="actor.characterDetailPath"
                          :to="actor.characterDetailPath"
                          class="font-bold text-sm theme-text truncate block w-full hover:underline"
                          :title="actor.character || actor.workCharacterName || ''"
                        >
                          {{
                            actor.character ||
                            actor.workCharacterName ||
                            cardLabels.unknownCharacter
                          }}
                        </NuxtLink>
                        <div
                          v-else
                          class="font-bold text-sm theme-text truncate block w-full"
                          :title="actor.character || actor.workCharacterName || ''"
                        >
                          {{
                            actor.character ||
                            actor.workCharacterName ||
                            cardLabels.unknownCharacter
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
                          :to="actor.voiceActorProfilePath"
                          class="w-16 sm:w-full group relative block overflow-hidden rounded-xl aspect-[2/3] theme-surface-muted sm:mb-3 flex-shrink-0"
                          :aria-label="`${actor.voiceActor.firstname} ${actor.voiceActor.lastname}`"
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
                          <div
                            v-else
                            class="w-full h-full flex items-center justify-center text-2xl font-bold theme-text-muted"
                          >
                            {{ actor.voiceActor.firstname?.[0]
                            }}{{ actor.voiceActor.lastname?.[0] }}
                          </div>
                        </NuxtLink>
                        <div class="flex flex-col min-w-0 flex-1 w-full overflow-hidden">
                          <div
                            class="flex items-center gap-1.5 text-[10px] theme-text-muted uppercase tracking-widest font-semibold mb-1"
                          >
                            <MicIcon class="w-3 h-3 flex-shrink-0" />
                            <span class="truncate block w-full">{{ cardLabels.voiceActor }}</span>
                            <CreditStatusBadge :status="actor.voiceActor.reviewed_status" />
                          </div>
                          <NuxtLink
                            :to="actor.voiceActorProfilePath"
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
                          :is="actor.actorProfilePath ? NuxtLink : 'div'"
                          :to="actor.actorProfilePath"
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
                            <span class="truncate block w-full">{{ cardLabels.actor }}</span>
                          </div>
                          <component
                            :is="actor.actorProfilePath ? NuxtLink : 'div'"
                            :to="actor.actorProfilePath"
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
                            <span class="truncate block w-full">{{ cardLabels.voiceActor }}</span>
                          </div>
                          <div class="text-sm theme-text-muted italic truncate block w-full">
                            {{ cardLabels.notSpecified }}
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
      {{ $t("movie.notFound") }}
    </div>

    <LazyReportModal
      v-if="hasOpenedReportModal"
      v-model:open="isReportModalOpen"
      :target-url="currentUrl"
    />
  </div>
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
import { useRoute, useRouter } from "vue-router";
import { NuxtLink } from "#components";

import { fetchMovieData, type MediaDetailDubbingProject } from "@app/shared-logic";
import { computed, ref, watch } from "vue";
import { refDebounced } from "@vueuse/core";
import { ArrowLeftIcon, ClapperboardIcon, UserIcon, MicIcon, StarIcon } from "lucide-vue-next";
import CharacterPhoto from "../../components/CharacterPhoto.vue";
import {
  useCharacterImages,
  type CharacterImageRequest,
} from "../../composables/useCharacterImages";
import { useCharacterImageViewport } from "../../composables/useCharacterImageViewport";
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
import type { Movie, WithContext } from "schema-dts";
import { trackAnalytics } from "~/utils/analytics";

const mediaImage = useMediaImage();
useSupabasePreconnect();

const isReportModalOpen = ref(false);
const hasOpenedReportModal = ref(false);

function openReportModal(): void {
  hasOpenedReportModal.value = true;
  isReportModalOpen.value = true;
}

const route = useRoute();
const router = useRouter();
const movieId = (Array.isArray(route.params.id) ? route.params.id[0] : route.params.id) || "";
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
  notSpecified: t("details.notSpecified"),
}));
const pageUrl = computed(() => new URL(localePath(`/movie/${movieId}`), siteUrl).href);
const cacheKey = `movie-${movieId}-${locale.value}`;

const { data, pending, error } = await useAsyncData(
  cacheKey,
  () => fetchMovieData(movieId, locale.value, { projection: "media-page" }),
  {
    getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
  },
);
if (import.meta.server && error.value) throw error.value;
setPublicDetailData({ media: data.value });

const movie = computed(() => data.value?.movie);
onMounted(() => {
  if (movie.value && !error.value) trackAnalytics({ name: "movie_viewed" });
});
const dubbingProjectData = computed(() => {
  const projects: MediaDetailDubbingProject[] = [];
  const projectVoiceActorCounts = new WeakMap<MediaDetailDubbingProject, number>();

  for (const project of data.value?.dubbingProjects || []) {
    let hasVoiceActor = false;
    const voiceActorIds = new Set<number>();
    for (const work of project.works || []) {
      const voiceActorId = work.voice_actor_id ?? work.voice_actor?.id;
      if (voiceActorId !== undefined && voiceActorId !== null) hasVoiceActor = true;
      if (voiceActorId) voiceActorIds.add(voiceActorId);
    }

    if (!hasVoiceActor) continue;
    projects.push(project);
    projectVoiceActorCounts.set(project, voiceActorIds.size);
  }

  const currentLocale = locale.value.toLowerCase();
  projects.sort((a, b) => {
    const aIsPref = mediaDubLanguagePriority(a.language, currentLocale);
    const bIsPref = mediaDubLanguagePriority(b.language, currentLocale);

    if (aIsPref !== bIsPref) {
      return bIsPref - aIsPref;
    }

    const aWorks = a.works?.length || 0;
    const bWorks = b.works?.length || 0;
    return bWorks - aWorks;
  });

  return { projects, projectVoiceActorCounts };
});
const dubbingProjects = computed(() => dubbingProjectData.value.projects);
const canShowOriginalVersion = computed(() =>
  hasOriginalVersion(movie.value?.original_language, movie.value?.credits?.cast),
);
const originalVersionRequested = computed(() => isOriginalVersionQuery(route.query.dub));
const isOriginalVersion = computed(
  () => canShowOriginalVersion.value && originalVersionRequested.value,
);
const voiceActorsById = computed(
  () => new Map((data.value?.voiceActors || []).map((voiceActor) => [voiceActor.id, voiceActor])),
);

function projectVoiceActorCount(project: MediaDetailDubbingProject): number {
  return dubbingProjectData.value.projectVoiceActorCounts.get(project) ?? 0;
}

const backdropUrl = computed(() =>
  resolveMediaImage(movie.value?.backdrop_path, { tmdbSize: "original" }),
);

const posterUrl = computed(() =>
  resolveMediaImage(movie.value?.poster_path, { tmdbSize: "original" }),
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
    if (!isOriginalVersion.value || !movie.value?.original_language) return undefined;
    return {
      kind: "original",
      key: "original",
      language: movie.value.original_language,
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
const formattedCast = computed<DisplayCastActor[]>(() => {
  if (!movie.value?.credits?.cast) return [];

  if (activeIsOriginal.value) return originalVersionCast(movie.value.credits.cast);

  // Get works (dubbing links) for the currently active dubbing project
  const works = activeDubProject.value?.works || [];

  const { matches, unmatchedWorks } = matchCastWorks(movie.value.credits.cast, works);

  const matchedCards = matches.flatMap(({ actor, works: actorWorks }) => {
    const profilePath = resolveMediaImage(actor.profile_path, { tmdbSize: "w185" });

    // Find the voice actor work for this physical actor
    const cards = actorWorks.length > 0 ? actorWorks : [null];

    return cards.map((work) => {
      const voiceActor = work
        ? (work.voice_actor_id ? voiceActorsById.value.get(work.voice_actor_id) : undefined) ||
          work.voice_actor
        : undefined;
      // Fallback character name from DB when TMDB returns no character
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
        movieCharacterId: work?.movie_character_id ?? null,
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
      movieCharacterId: work.movie_character_id ?? null,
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
watch([searchQuery, () => route.query.dub], () => {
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
    ];
    return searchable.some((value) =>
      String(value || "")
        .toLowerCase()
        .includes(query),
    );
  });
});
const castTotal = computed(() => filteredCast.value.length);
const castItems = computed(() => {
  return filteredCast.value.slice(0, visibleCastCount.value).map((actor) => {
    return {
      ...actor,
      characterImageRequest: characterRequest(actor),
      actorProfilePath: actor.actorId ? localePrefix(`/actor/${actor.actorId}`) : undefined,
      voiceActorProfilePath: actor.voiceActor
        ? localePrefix(`/voice-actor/${actor.voiceActor.id}`)
        : undefined,
    };
  });
});

function savedTvdbRole(actor: Pick<DisplayCastActor, "cast_id">) {
  return actor.cast_id == null ? undefined : data.value?.tvdbCastRoles?.[actor.cast_id];
}
function savedTvdbCharacterId(actor: DisplayCastActor): number | null | undefined {
  return actor.movieCharacterId ? actor.tvdbCharacterId : savedTvdbRole(actor)?.tvdbCharacterId;
}
const movieCastRoleCounts = computed(() => {
  const counts = new Map<number, number>();
  for (const actor of movie.value?.credits?.cast ?? []) {
    counts.set(actor.id, (counts.get(actor.id) ?? 0) + 1);
  }
  return counts;
});
const dubCreditCount = computed(() =>
  activeDubProject.value ? countCreditedDubWorks(formattedCast.value) : null,
);
const castCompletion = computed(() =>
  summarizeCastCompletion(
    formattedCast.value,
    (actor) => savedTvdbCharacterId(actor) != null,
    activeDubProject.value != null,
  ),
);

function characterRequest(actor: DisplayCastActor): CharacterImageRequest {
  return {
    mediaType: "movie",
    mediaId: String(route.params.id),
    names: [actor.character, actor.workCharacterName],
    tvdbCharacterId: savedTvdbCharacterId(actor),
    performer:
      actor.actorId === undefined
        ? undefined
        : {
            name: actor.name,
            singleRole:
              Boolean(actor.character?.trim()) &&
              movieCastRoleCounts.value.get(actor.actorId) === 1,
          },
  };
}
const characterImageRequests = computed(() =>
  castItems.value.map((actor) => actor.characterImageRequest),
);
const { activeRequests, observe: observeCharacterImages } =
  useCharacterImageViewport(characterImageRequests);
const { imageFor, characterIdFor, reportImageError, tvdbIds } = useCharacterImages(activeRequests);
const tvdbId = computed(() => tvdbIds.value[`movie:${route.params.id}`]);
function characterDetailPath(
  actor: DisplayCastActor & { characterImageRequest: CharacterImageRequest },
): string | undefined {
  // Prefer the character across titles, then the registered role or a TVDB cast match.
  if (actor.characterId) return localePath(`/characters/${actor.characterId}`);
  if (actor.movieCharacterId && isAdmin.value) {
    return localePath(`/character/movie/${actor.movieCharacterId}?manage=1`);
  }
  if (actor.characterImageRequest.tvdbCharacterId != null) {
    const roleId = actor.movieCharacterId ?? savedTvdbRole(actor)?.roleId;
    if (roleId) return localePath(`/character/movie/${roleId}`);
  }
  // The TVDB view is an admin tool (register or link the character); visitors get no link here.
  const characterId = isAdmin.value ? characterIdFor(actor.characterImageRequest) : undefined;
  return characterId
    ? localePath({
        path: `/character/tvdb/${characterId}`,
        query: { manage: "1", mediaType: "movie", mediaId: route.params.id },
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
  () => ({ type: "movie", id: Number(movieId) }),
  { url: () => backdropUrl.value || posterUrl.value || "" },
  () => movie.value?.title ?? "",
);

useHead({
  title: computed(() => {
    const year = movie.value?.release_date
      ? ` (${new Date(movie.value.release_date).getFullYear()})`
      : "";
    let base = movie.value ? `${movie.value.title}${year}` : t("seo.movieTitleFallback");
    if (activeDubProject.value) {
      base += ` - ${t("details.dubbing", { lang: getDisplayLanguage(activeDubProject.value.language) })}`;
    }
    return truncateMetaText(base, 55);
  }),
  meta: [
    {
      name: "description",
      content: computed(() => {
        const title = movie.value?.title || "";
        let desc =
          movie.value?.overview ||
          (title ? t("seo.movieDescription", { title }) : t("seo.movieDescriptionFallback"));
        if (activeDubProject.value && title) {
          desc =
            t("seo.movieDescriptionDubbing", {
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
        const title = movie.value?.title || "";
        if (!title) return t("home.meta.keywords");
        return t("seo.movieKeywords", { title });
      }),
    },
    {
      property: "og:title",
      content: computed(() => {
        const year = movie.value?.release_date
          ? ` (${new Date(movie.value.release_date).getFullYear()})`
          : "";
        let base = movie.value ? `${movie.value.title}${year}` : t("seo.movieTitleFallback");
        if (activeDubProject.value) {
          base += ` - ${t("details.dubbing", { lang: getDisplayLanguage(activeDubProject.value.language) })}`;
        }
        return truncateMetaText(base, 55);
      }),
    },
    {
      property: "og:description",
      content: computed(() => {
        const title = movie.value?.title || "";
        let desc =
          movie.value?.overview ||
          (title ? t("seo.movieDescription", { title }) : t("seo.movieDescriptionFallback"));
        if (activeDubProject.value && title) {
          desc =
            t("seo.movieDescriptionDubbing", {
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
      content: "video.movie",
    },
    {
      name: "twitter:title",
      content: computed(() => {
        const year = movie.value?.release_date
          ? ` (${new Date(movie.value.release_date).getFullYear()})`
          : "";
        let base = movie.value ? `${movie.value.title}${year}` : t("seo.movieTitleFallback");
        if (activeDubProject.value) {
          base += ` - ${t("details.dubbing", { lang: getDisplayLanguage(activeDubProject.value.language) })}`;
        }
        return truncateMetaText(base, 55);
      }),
    },
    {
      name: "twitter:description",
      content: computed(() => {
        const title = movie.value?.title || "";
        let desc =
          movie.value?.overview ||
          (title ? t("seo.movieDescription", { title }) : t("seo.movieDescriptionFallback"));
        if (activeDubProject.value && title) {
          desc =
            t("seo.movieDescriptionDubbing", {
              lang: getDisplayLanguage(activeDubProject.value.language),
              title,
            }) +
            " " +
            desc;
        }
        return truncateMetaText(desc);
      }),
    },
  ],
  link: [
    { rel: "preconnect", href: "https://image.tmdb.org" },
    { rel: "dns-prefetch", href: "https://image.tmdb.org" },
  ],
  script: computed(() => {
    const title = movie.value?.title || "";
    // Nothing while the movie is loading or failed to load.
    if (!title) return [];
    return [
      jsonLdScript([
        {
          "@context": SCHEMA_CONTEXT,
          "@type": "Movie",
          url: pageUrl.value,
          name: title,
          image: validHttpUrl(posterUrl.value || backdropUrl.value),
          description: movie.value?.overview || t("seo.movieDescription", { title }),
          datePublished: isoDate(movie.value?.release_date),
          // Bounded: structured data needs a representative cast, not hundreds of entries.
          actor: personNodes(
            (movie.value?.credits?.cast ?? []).map((actor) => ({
              name: actor.name,
              url: absoluteUrl(siteUrl, localePrefix(`/actor/${actor.id}`)),
            })),
            STRUCTURED_DATA_CAST_LIMIT,
          ),
        } satisfies WithContext<Movie>,
        breadcrumbList([
          { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
          { name: t("footer.movies"), url: absoluteUrl(siteUrl, localePath("/movies")) },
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
