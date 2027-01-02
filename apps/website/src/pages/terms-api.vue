<template>
  <div class="max-w-4xl mx-auto px-6 py-12 theme-text">
    <h1 class="text-4xl font-extrabold mb-4 theme-text">
      {{ $t("legal.termsApi.title") }}
    </h1>
    <p class="text-sm theme-text-muted mb-8">
      <strong>{{ $t("legal.lastUpdated") }}</strong>
      {{ formatLegalDate(new Date("2027-01-02")) }}
    </p>

    <h2 class="text-2xl font-bold mt-8 mb-4 theme-text">
      {{ $t("legal.termsApi.section1") }}
    </h2>
    <p class="mb-4">{{ $t("legal.termsApi.section1Body") }}</p>

    <h2 class="text-2xl font-bold mt-8 mb-4 theme-text">
      {{ $t("legal.termsApi.section2") }}
    </h2>
    <p class="mb-4">{{ $t("legal.termsApi.access") }}</p>
    <p class="mb-4">{{ $t("legal.terms.databaseRightsIntro") }}</p>
    <p class="mb-4">{{ $t("legal.terms.dataUse") }}</p>

    <h2 class="text-2xl font-bold mt-8 mb-4 theme-text">
      {{ $t("legal.termsApi.section3") }}
    </h2>
    <p class="mb-4">
      {{ $t("legal.termsApi.attributionIntro")
      }}<strong>{{ $t("legal.termsApi.dataProvided") }}</strong
      >{{ $t("legal.termsApi.linkToSite") }}
    </p>

    <h2 class="text-2xl font-bold mt-8 mb-4 theme-text">
      {{ $t("legal.termsApi.section4") }}
    </h2>
    <p class="mb-4">{{ $t("legal.termsApi.paidOffers") }}</p>
    <p class="mb-4">{{ $t("legal.terms.modifications") }}</p>
    <p class="mb-4">{{ $t("legal.terms.paidChanges") }}</p>
    <p class="mb-4">{{ $t("legal.terms.prevailingLanguage") }}</p>
  </div>
</template>

<script setup lang="ts">
import { formatLegalDate } from "~/utils/legal-date";

const { t } = useI18n();

useHead({
  title: computed(() => t("legal.termsApi.title")),
  meta: [
    {
      name: "description",
      content: computed(() => t("legal.termsApi.metaDescription")),
    },
  ],
});
</script>
