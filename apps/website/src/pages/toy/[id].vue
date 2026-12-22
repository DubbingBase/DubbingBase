<template>
  <div>
    <MediaSkeleton v-if="pending && !toy" />

    <MediaDetailsLayout
      v-else-if="toy"
      :share-dub="activeDubProject?.id"
      :title="toy.name"
      :backdrop-url="null"
      :poster-url="toy.cover_url"
      :loading="pending"
    >
      <template #metadata>
        <DetailsMetaChip v-if="toy.manufacturer">{{ toy.manufacturer }}</DetailsMetaChip>
        <DetailsMetaChip v-if="toy.release_year">{{ toy.release_year }}</DetailsMetaChip>
        <DetailsMetaChip v-if="toy.product_line" variant="tag" :label="$t('toy.productLine')">
          {{ toy.product_line }}
        </DetailsMetaChip>
      </template>

      <template #actions-left>
        <DetailsDubTabs
          :projects="dubbingProjects"
          :active-id="activeDubId"
          :language-label="getDisplayLanguage"
        />
      </template>

      <template #actions-right>
        <DetailsCompanyLink v-for="company in companies" :key="company.id" :company="company" />

        <DetailsStudioLink
          v-if="activeDubProject?.studio_data"
          :studio="activeDubProject.studio_data"
        />

        <ClientOnly>
          <DetailsEditLink
            v-if="isAdmin || (canEditProjects && activeDubProject)"
            :to="
              localePath(
                activeDubProject
                  ? `/toy/${toy.id}/projects/${activeDubProject.id}/edit`
                  : `/toy/${toy.id}/projects/new`,
              )
            "
            :label="activeDubProject ? $t('common.edit') : $t('common.addVoice')"
          />
        </ClientOnly>
        <ForceEnqueueButton media-type="toy" :media-id="toy.id" />
        <DetailsReportButton @click="isReportModalOpen = true" />
      </template>

      <template #content>
        <DetailsSynopsis v-if="toy.description" :text="toy.description" />

        <DetailsCrewCard :title="$t('podcast.productionTeam')" :crew="toyCrew" />

        <section>
          <DetailsCastHeader
            :title="$t('toyEditor.voiceNarrators')"
            :subtitle="
              $t('media.rolesCount', {
                shown: castItems.length,
                total: castTotal,
              })
            "
            :searchable="false"
          />

          <DetailsEmptyState v-if="castTotal === 0">{{ $t("toy.noVoicesYet") }}</DetailsEmptyState>

          <ProgressiveResponsiveGrid
            v-else
            :items="castItems"
            :total-items="castTotal"
            :batch-size="MEDIA_CAST_PAGE_SIZE"
            :loading="loadingMoreCast"
            grid-class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4"
            :item-key="(item) => item.work_id"
            @show-more="loadMoreCast"
          >
            <template #default="{ item }">
              <DetailsVoiceCastCard :item="item" :fallback-role="$t('common.roleCharacter')" />
            </template>
          </ProgressiveResponsiveGrid>
        </section>
      </template>
    </MediaDetailsLayout>

    <div v-else-if="!pending" class="text-center py-24 theme-text-muted">
      {{ $t("toy.notFound") }}
    </div>

    <ReportModal v-model:open="isReportModalOpen" :target-url="currentUrl" />
  </div>
</template>

<script setup lang="ts">
import { disablePublicPageCache, setPublicDetailData } from "../../utils/public-page-cache";
import {
  absoluteUrl,
  breadcrumbList,
  isoDate,
  jsonLdScript,
  SCHEMA_CONTEXT,
  truncateMetaText,
  validHttpUrl,
} from "../../utils/structured-data";
import type { CreativeWork, WithContext } from "schema-dts";
import { computed, ref } from "vue";
import { MEDIA_CAST_PAGE_SIZE } from "../../utils/media-cast";
import { useRoute } from "vue-router";
import { useI18n } from "vue-i18n";
import MediaSkeleton from "../../components/MediaSkeleton.vue";
import MediaDetailsLayout from "../../components/layout/MediaDetailsLayout.vue";
import DetailsDubTabs from "../../components/layout/details/DetailsDubTabs.vue";
import DetailsStudioLink from "../../components/layout/details/DetailsStudioLink.vue";
import DetailsCompanyLink from "../../components/layout/details/DetailsCompanyLink.vue";
import DetailsEditLink from "../../components/layout/details/DetailsEditLink.vue";
import DetailsReportButton from "../../components/layout/details/DetailsReportButton.vue";
import DetailsMetaChip from "../../components/layout/details/DetailsMetaChip.vue";
import DetailsSynopsis from "../../components/layout/details/DetailsSynopsis.vue";
import DetailsCrewCard from "../../components/layout/details/DetailsCrewCard.vue";
import DetailsCastHeader from "../../components/layout/details/DetailsCastHeader.vue";
import DetailsEmptyState from "../../components/layout/details/DetailsEmptyState.vue";
import DetailsVoiceCastCard from "../../components/layout/details/DetailsVoiceCastCard.vue";
import ReportModal from "../../components/ReportModal.vue";
import {
  fetchToyData,
  fetchDetailCollection,
  resolveDetailCollectionProject,
} from "@app/shared-logic";
import type { DetailCollectionProject, MediaWorkCastCard, Toy } from "@app/shared-logic";

const route = useRoute();
const { locale, t } = useI18n();
const localePath = useLocalePath();
const siteUrl = useSiteConfig().url;
const { isAdmin, canEditProjects } = useClientUser();
const toyId = computed(() => {
  const idParam = route.params.id;
  const num = Number.parseInt(String(idParam), 10);
  return Number.isSafeInteger(num) ? num : 0;
});
const isReportModalOpen = ref(false);
const currentUrl = computed(() => route.fullPath);

const { data, pending, error } = await useAsyncData(
  `toy-${toyId.value}-${locale.value}`,
  () => fetchToyData(toyId.value, locale.value, "media-summary"),
  {
    getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
    watch: [toyId, locale],
  },
);
if (import.meta.server && error.value) throw error.value;
setPublicDetailData({ media: data.value });

const toy = computed<Toy | null>(() => data.value?.toy || null);
const companies = computed(() => data.value?.companies ?? []);
const dubbingProjects = computed<DetailCollectionProject[]>(
  () => data.value?.dubbingProjects || [],
);
const activeDubProject = computed(() =>
  resolveDetailCollectionProject(dubbingProjects.value, route.query.dub),
);
const activeDubId = computed(() => activeDubProject.value?.id || 0);

const {
  items: castItems,
  error: castError,
  totalItems: castTotal,
  loadingMore: loadingMoreCast,
  loadMore: loadMoreCast,
} = await useProgressiveDetailCollection<MediaWorkCastCard>({
  key: () => `toy-cast-${toyId.value}-${activeDubId.value}`,
  fetchPage: (page) =>
    activeDubId.value
      ? fetchDetailCollection<MediaWorkCastCard>({
          collection: "media-cast",
          id: toyId.value,
          type: "toy",
          projectId: activeDubId.value,
          page,
          pageSize: MEDIA_CAST_PAGE_SIZE,
        })
      : Promise.resolve(null),
  watch: [activeDubId],
});
if (castError.value) disablePublicPageCache();

const getDisplayLanguage = useDubbingLanguageLabel();

const toyCrew = computed(() =>
  (activeDubProject.value?.crew ?? []).map((member) => ({
    id: member.id,
    role: member.job?.name,
    personId: member.person?.id,
    name: `${member.person?.firstname ?? ""} ${member.person?.lastname ?? ""}`.trim(),
  })),
);

useHead({
  title: computed(() => (toy.value ? toy.value.name + " - " + t("toy.title") : t("toy.title"))),
  script: computed(() => {
    const current = toy.value;
    if (!current) return [];
    const pageUrl = absoluteUrl(siteUrl, localePath(`/toy/${toyId.value}`));
    return [
      jsonLdScript([
        // The page is about the toy's voices and stories. `Product` would promise offers and
        // reviews it does not have, and `manufacturer` is not a CreativeWork property, so the
        // manufacturer is given as the publisher of that content.
        {
          "@context": SCHEMA_CONTEXT,
          "@type": "CreativeWork",
          url: pageUrl,
          name: current.name,
          description: current.description ?? undefined,
          image: validHttpUrl(current.cover_url),
          dateCreated: isoDate(current.release_year ? String(current.release_year) : undefined),
          publisher: current.manufacturer
            ? { "@type": "Organization", name: current.manufacturer }
            : undefined,
        } satisfies WithContext<CreativeWork>,
        breadcrumbList([
          { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
          { name: t("search.toy"), url: absoluteUrl(siteUrl, localePath("/toys")) },
          { name: current.name, url: pageUrl },
        ]),
      ]),
    ];
  }),
  meta: [
    {
      name: "description",
      content: computed(
        () =>
          truncateMetaText(toy.value?.description ?? "") ||
          (toy.value?.name
            ? t("seo.toyDescription", { title: toy.value.name })
            : t("seo.toyDescriptionFallback")),
      ),
    },
  ],
});
</script>
