<template>
  <DetailsPage v-if="studio">
    <DetailsHero
      :title="studio.name"
      :backdrop-url="null"
      :image-url="mediaImage(studio.logo_url, { storageBucket: 'studio_logos' })"
      image-aspect-ratio="logo"
    >
      <template #metadata>
        <span
          v-for="role in otherRoles"
          :key="role"
          class="theme-text font-semibold text-sm theme-surface-overlay backdrop-blur-md px-3 py-1 rounded-lg"
          >{{ $t(`companyRole.${role}`) }}</span
        >
        <span
          v-if="studio.city || studio.country"
          class="theme-text font-semibold text-base md:text-lg theme-surface-overlay backdrop-blur-md px-3 py-1 rounded-lg flex items-center gap-2"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            class="w-4 h-4 opacity-75"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
            <circle cx="12" cy="10" r="3"></circle>
          </svg>
          {{ [studio.city, studio.country].filter(Boolean).join(", ") }}
        </span>
      </template>
    </DetailsHero>

    <DetailsActionBar>
      <template #left v-if="studio.website_url">
        <a
          :href="studio.website_url"
          target="_blank"
          class="px-4 py-2 rounded-lg text-sm font-medium transition-colors border theme-border-subtle theme-border theme-surface theme-text-secondary theme-hover-surface-muted flex items-center gap-2"
          >{{ $t("studio.visitWebsite") }}<ExternalLinkIcon class="w-4 h-4 opacity-70" />
        </a>
      </template>
      <template #right>
        <EntityHistory
          type="studio"
          :entity-id="studio.id"
          :entity-name="studio.name"
          @reverted="onHistoryReverted"
        />
        <DetailsEditLink
          v-if="user"
          :to="localePath(`/studio/${studio.id}/edit`)"
          :label="$t('studioEdit.titleEdit')"
        />
        <DetailsShareButton :title="studio.name" />
      </template>
    </DetailsActionBar>

    <div class="w-full p-4 md:p-8 max-w-6xl mx-auto">
      <!-- Overview -->
      <div class="mb-12 max-w-4xl" v-if="studio.description">
        <section>
          <h2 class="text-2xl font-bold mb-4">{{ $t("studio.about") }}</h2>
          <p class="theme-text-secondary leading-relaxed text-lg">
            {{ studio.description }}
          </p>
        </section>
      </div>

      <!-- Dubbed Projects -->
      <section class="mb-12" v-if="projectTotal > 0">
        <div
          class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6"
        >
          <div>
            <h2 class="text-2xl font-bold">
              {{
                $t("studio.dubbingProjectsCount", {
                  count: projectTotal,
                })
              }}
            </h2>
            <div class="theme-text-muted text-sm mt-1">
              {{
                $t("studio.shownCount", {
                  shown: projectItems.length,
                  total: projectTotal,
                })
              }}
            </div>
          </div>
          <div class="relative w-full sm:w-64" v-if="projectTotal > 8">
            <SearchIcon class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 theme-text-muted" />
            <input
              v-model="searchInput"
              type="search"
              :placeholder="$t('studio.projectSearchPlaceholder')"
              :aria-label="$t('studio.projectSearchPlaceholder')"
              class="w-full theme-input border theme-border-subtle theme-border rounded-xl pl-10 pr-4 py-2 text-sm theme-focus transition-all theme-text"
            />
          </div>
        </div>
        <ProgressiveResponsiveGrid
          :items="projectItems"
          :total-items="projectTotal"
          :batch-size="24"
          grid-class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 md:gap-6"
          :item-key="(project) => project.id"
          @show-more="showMoreProjects"
        >
          <template #default="{ item: project }">
            <NuxtLink
              :key="project.id"
              :to="localePath(getMediaLink(project.content_type, project.content_id))"
              class="group transition-transform hover:-translate-y-1 block flex flex-col"
            >
              <div
                class="relative w-full aspect-[2/3] rounded-xl overflow-hidden mb-3 theme-surface-muted shadow-sm border theme-border-subtle theme-border theme-hover-primary-border transition-colors"
              >
                <NuxtImg
                  v-if="project.media?.poster_path"
                  loading="lazy"
                  :src="
                    mediaImage(
                      project.media.poster_path,
                      project.content_type === 'video_game'
                        ? { igdbSize: 'cover_big' }
                        : { tmdbSize: 'w342' },
                    )
                  "
                  :alt="project.media?.title || project.media?.name"
                  format="webp"
                  decoding="async"
                  class="object-cover w-full h-full transition duration-300"
                />
                <div v-else class="w-full h-full flex items-center justify-center theme-text-muted">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    class="w-12 h-12 opacity-50"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"></rect>
                    <line x1="7" y1="2" x2="7" y2="22"></line>
                    <line x1="17" y1="2" x2="17" y2="22"></line>
                    <line x1="2" y1="12" x2="22" y2="12"></line>
                    <line x1="2" y1="7" x2="7" y2="7"></line>
                    <line x1="2" y1="17" x2="7" y2="17"></line>
                    <line x1="17" y1="17" x2="22" y2="17"></line>
                    <line x1="17" y1="7" x2="22" y2="7"></line>
                  </svg>
                </div>

                <!-- Language badge -->
                <div
                  class="absolute top-2 right-2 px-2 py-1 bg-black/60 backdrop-blur-md rounded-md text-xs font-semibold text-white"
                >
                  <span>{{
                    project.language
                      ? displayDubbingLanguage(project.language, locale)
                      : t("details.notSpecified")
                  }}</span>
                </div>
              </div>

              <h3 class="font-semibold text-sm md:text-base theme-text line-clamp-2">
                {{ project.media?.title || project.media?.name || `Media #${project.content_id}` }}
              </h3>
              <div class="text-xs theme-text-muted mt-1 uppercase font-bold tracking-wider">
                {{ getMediaTypeLabel(project.content_type) }}
                <template
                  v-if="project.company_roles?.length && !project.company_roles.includes('studio')"
                >
                  · {{ project.company_roles.map((role) => $t(`companyRole.${role}`)).join(", ") }}
                </template>
              </div>
            </NuxtLink>
          </template>
        </ProgressiveResponsiveGrid>
      </section>

      <!-- Voice Actors Roster -->
      <section v-if="rosterTotal > 0">
        <div class="flex items-center justify-between mb-6">
          <div>
            <h2 class="text-2xl font-bold">
              {{
                $t("studio.voiceActorsCount", {
                  count: rosterTotal,
                })
              }}
            </h2>
            <div class="theme-text-muted text-sm mt-1" v-if="rosterTotal > 20">
              {{
                $t("studio.shownCount", {
                  shown: rosterItems.length,
                  total: rosterTotal,
                })
              }}
            </div>
          </div>
        </div>
        <ProgressiveResponsiveGrid
          :items="rosterItems"
          :total-items="rosterTotal"
          :batch-size="24"
          grid-class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4"
          :item-key="(va) => va.id"
          @show-more="showMoreRoster"
        >
          <template #default="{ item: va }">
            <NuxtLink :key="va.id" :to="localePath(`/voice-actor/${va.id}`)" class="group">
              <div
                class="theme-surface border theme-border-subtle theme-border rounded-xl overflow-hidden theme-hover-primary-border transition-colors flex flex-col items-center p-4 text-center"
              >
                <div
                  class="w-20 h-20 rounded-full overflow-hidden mb-3 theme-surface-muted shrink-0 border-2 border-transparent theme-hover-primary-border transition-colors"
                >
                  <img
                    v-if="va.profile_picture"
                    :src="getProfileUrl(va.profile_picture)"
                    loading="lazy"
                    decoding="async"
                    class="w-full h-full object-cover"
                    :alt="`${va.firstname} ${va.lastname}`"
                  />
                  <div
                    v-else
                    class="w-full h-full flex items-center justify-center font-bold text-xl theme-text-muted"
                  >
                    {{ va.firstname?.charAt(0) || "" }}{{ va.lastname?.charAt(0) || "" }}
                  </div>
                </div>
                <h3
                  class="font-semibold theme-text line-clamp-1 theme-hover-primary-text transition-colors"
                >
                  {{ va.firstname }} {{ va.lastname }}
                </h3>
              </div>
            </NuxtLink>
          </template>
        </ProgressiveResponsiveGrid>
      </section>
    </div>
  </DetailsPage>

  <PersonSkeleton v-else-if="loading" />

  <div v-else-if="error" class="container mx-auto p-8 text-center theme-status-danger-text">
    {{ error }}
  </div>
</template>

<script setup lang="ts">
import { setPublicDetailData } from "../../utils/public-page-cache";
import {
  displayDubbingLanguage,
  filterDetailCollectionItems,
  resolveLocaleLanguage,
} from "@app/shared-logic";
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useStudioData, fetchStudioDetails } from "@app/shared-logic";
import { ExternalLinkIcon, SearchIcon } from "lucide-vue-next";
import { refDebounced } from "@vueuse/core";
import DetailsPage from "../../components/layout/details/DetailsPage.vue";
import DetailsHero from "../../components/layout/details/DetailsHero.vue";
import DetailsActionBar from "../../components/layout/details/DetailsActionBar.vue";
import DetailsEditLink from "../../components/layout/details/DetailsEditLink.vue";
import DetailsShareButton from "../../components/layout/details/DetailsShareButton.vue";
import PersonSkeleton from "../../components/PersonSkeleton.vue";

import { useI18n } from "vue-i18n";
import { useMediaImage } from "~/composables/useMediaImage";
import { useSupabasePreconnect } from "~/composables/useSupabasePreconnect";
import {
  absoluteUrl,
  breadcrumbList,
  jsonLdScript,
  sameAsUrls,
  SCHEMA_CONTEXT,
  validHttpUrl,
} from "../../utils/structured-data";
import type { Organization, WithContext } from "schema-dts";

const mediaImage = useMediaImage();
useSupabasePreconnect();

const route = useRoute();
const { user } = useClientUser();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const siteUrl = useSiteConfig().url;
const pageUrl = computed(() => absoluteUrl(siteUrl, localePath(`/studio/${route.params.id}`)));

function getMediaLink(contentType?: string, mediaId?: number | string) {
  if (contentType === "tv") return `/show/${mediaId}`;
  if (contentType === "video_game") return `/game/${mediaId}`;
  if (contentType === "audiobook") return `/audiobook/${mediaId}`;
  if (contentType === "podcast") return `/podcast/${mediaId}`;
  if (contentType === "advertisement") return `/advertisement/${mediaId}`;
  if (contentType === "toy") return `/toy/${mediaId}`;
  return `/movie/${mediaId}`;
}

function getMediaTypeLabel(contentType?: string) {
  if (contentType === "movie") return t("search.movie");
  if (contentType === "tv") return t("search.tv");
  if (contentType === "video_game") return t("search.videoGame");
  if (contentType === "audiobook") return t("search.audiobook");
  if (contentType === "podcast") return t("search.podcast");
  if (contentType === "advertisement") return t("search.advertisement");
  if (contentType === "toy") return t("search.toy");
  return contentType || t("search.media");
}

const {
  data: initialStudioDetails,
  refresh: refreshStudioDetails,
  error: initialStudioError,
} = await useAsyncData(
  () => `studio-${route.params.id}-${locale.value}`,
  () =>
    fetchStudioDetails(
      String(route.params.id),
      "studio-page",
      resolveLocaleLanguage(locale.value) || "en-US",
    ),
  {
    getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
  },
);

setPublicDetailData({ studio: initialStudioError.value ? undefined : initialStudioDetails.value });

const { studio, dubbedProjects, voiceActorsRoster, loading, error } = useStudioData(
  [],
  initialStudioDetails.value,
);
// The page says what a company is when it is more than a dubbing studio.
const otherRoles = computed(() => {
  const roles = studio.value?.roles ?? [];
  return roles.length === 1 && roles[0] === "studio" ? [] : roles;
});

async function onHistoryReverted(): Promise<void> {
  await refreshStudioDetails();
  const fresh = initialStudioDetails.value;
  if (!fresh) return;
  studio.value = fresh.studio;
  dubbedProjects.value = fresh.dubbedProjects;
  voiceActorsRoster.value = fresh.voiceActorsRoster;
}

const searchInput = ref("");
const visibleProjectsCount = ref(24);
const visibleRosterCount = ref(24);
const debouncedSearch = refDebounced(searchInput, 150);

watch(debouncedSearch, () => {
  visibleProjectsCount.value = 24;
});

function showMoreProjects() {
  visibleProjectsCount.value += 24;
}

function showMoreRoster() {
  visibleRosterCount.value += 24;
}

const filteredProjects = computed(() =>
  filterDetailCollectionItems(dubbedProjects.value, debouncedSearch.value),
);
const projectTotal = computed(() => filteredProjects.value.length);
const projectItems = computed(() => filteredProjects.value.slice(0, visibleProjectsCount.value));
const rosterTotal = computed(() => voiceActorsRoster.value.length);
const rosterItems = computed(() => voiceActorsRoster.value.slice(0, visibleRosterCount.value));

const getProfileUrl = (path: string) =>
  mediaImage(path, { storageBucket: "voice_actor_profile_pictures" });

useHead({
  title: computed(() => studio.value?.name || t("seo.studioTitleFallback")),
  meta: [
    {
      name: "description",
      content: computed(() => {
        const name = studio.value?.name || "";
        return (
          studio.value?.description ||
          (name ? t("seo.studioDescription", { name }) : t("seo.studioDescriptionFallback"))
        );
      }),
    },
  ],
  link: [
    { rel: "preconnect", href: "https://image.tmdb.org" },
    { rel: "dns-prefetch", href: "https://image.tmdb.org" },
  ],
  script: computed(() => {
    const current = studio.value;
    if (!current) return [];
    return [
      jsonLdScript([
        {
          "@context": SCHEMA_CONTEXT,
          "@type": "Organization",
          name: current.name,
          url: pageUrl.value,
          sameAs: sameAsUrls([current.website_url]),
          logo: validHttpUrl(mediaImage(current.logo_url, { storageBucket: "studio_logos" })),
          description: current.description ?? undefined,
          address: current.city
            ? { "@type": "PostalAddress", addressLocality: current.city }
            : undefined,
        } satisfies WithContext<Organization>,
        breadcrumbList([
          { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
          { name: t("footer.studios"), url: absoluteUrl(siteUrl, localePath("/studios")) },
          { name: current.name, url: pageUrl.value },
        ]),
      ]),
    ];
  }),
});
</script>
