<template>
  <div class="max-w-4xl mx-auto px-6 py-12 theme-text">
    <h1 class="text-4xl font-extrabold mb-4 theme-text">
      {{ $t("legal.legal.title") }}
    </h1>
    <p class="text-sm theme-text-muted mb-8">
      <strong>{{ $t("legal.lastUpdated") }}</strong>
      {{ formatLegalDate() }}
    </p>

    <p class="mb-8">{{ $t("legal.legal.intro") }}</p>

    <h2 class="text-2xl font-bold mt-8 mb-4 theme-text">
      {{ $t("legal.legal.section1") }}
    </h2>
    <ul class="list-none space-y-2 mb-6">
      <li>
        <strong>{{ $t("legal.legal.entityName") }}</strong>{{ $t("legal.legal.publisherName") }}
      </li>
      <li>
        <strong>{{ $t("legal.legal.legalFormLabel") }}</strong>{{ $t("legal.legal.legalForm") }}
      </li>
      <li><strong>{{ $t("legal.legal.siretLabel") }}</strong>{{ $t("legal.legal.siret") }}</li>
      <li>
        <strong>{{ $t("legal.legal.registeredAddress") }}</strong
        >{{ $t("legal.legal.registeredAddressBody") }}
      </li>
      <li>
        <strong>{{ $t("legal.legal.email") }}</strong>
        <a href="mailto:contact@dubbingbase.com" class="theme-primary-text hover:underline"
          >contact@dubbingbase.com</a
        >
      </li>
    </ul>

    <h2 class="text-2xl font-bold mt-8 mb-4 theme-text">
      {{ $t("legal.legal.section2") }}
    </h2>
    <ul class="list-none space-y-2 mb-6">
      <li><strong>{{ $t("legal.legal.name") }}</strong>{{ $t("legal.legal.publisherName") }}</li>
      <li>
        <strong>{{ $t("legal.legal.contact") }}</strong>
        <a href="mailto:contact@dubbingbase.com" class="theme-primary-text hover:underline"
          >contact@dubbingbase.com</a
        >
      </li>
    </ul>

    <h2 class="text-2xl font-bold mt-8 mb-4 theme-text">
      {{ $t("legal.legal.section3") }}
    </h2>
    <p class="mb-4">{{ $t("legal.legal.hostingProvidersIntro") }}</p>

    <h3 class="text-lg font-semibold mt-4 mb-2 theme-text">
      {{ $t("legal.legal.webServer") }}
    </h3>
    <ul class="list-none space-y-2 mb-6">
      <li><strong>{{ $t("legal.legal.hostName") }}</strong>{{ $t("legal.legal.ovhName") }}</li>
      <li><strong>{{ $t("legal.legal.address") }}</strong>{{ $t("legal.legal.ovhAddress") }}</li>
      <li>
        <strong>{{ $t("legal.legal.website") }}</strong>
        <a
          href="https://www.ovhcloud.com"
          target="_blank"
          rel="noopener noreferrer"
          class="theme-primary-text hover:underline"
          >{{ $t("legal.legal.ovhWebsite") }}</a
        >
      </li>
    </ul>

    <h3 class="text-lg font-semibold mt-4 mb-2 theme-text">
      {{ $t("legal.legal.frontendCdn") }}
    </h3>
    <ul class="list-none space-y-2 mb-6">
      <li>
        <strong>{{ $t("legal.legal.hostName") }}</strong>{{ $t("legal.legal.cloudflareName") }}
      </li>
      <li>
        <strong>{{ $t("legal.legal.address") }}</strong>{{ $t("legal.legal.cloudflareAddress") }}
      </li>
      <li>
        <strong>{{ $t("legal.legal.website") }}</strong>
        <a
          href="https://www.cloudflare.com"
          target="_blank"
          rel="noopener noreferrer"
          class="theme-primary-text hover:underline"
          >{{ $t("legal.legal.cloudflareWebsite") }}</a
        >
      </li>
    </ul>

    <h3 class="text-lg font-semibold mt-4 mb-2 theme-text">
      {{ $t("legal.legal.backendDatabase") }}
    </h3>
    <ul class="list-none space-y-2 mb-12">
      <li><strong>{{ $t("legal.legal.hostName") }}</strong>{{ $t("legal.legal.supabaseName") }}</li>
      <li>
        <strong>{{ $t("legal.legal.address") }}</strong>{{ $t("legal.legal.supabaseAddress") }}
      </li>
      <li>
        <strong>{{ $t("legal.legal.website") }}</strong>
        <a
          href="https://supabase.com"
          target="_blank"
          rel="noopener noreferrer"
          class="theme-primary-text hover:underline"
          >{{ $t("legal.legal.supabaseWebsite") }}</a
        >
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { formatLegalDate } from "~/utils/legal-date";

const { t } = useI18n();

useHead({
  title: computed(() => t("seo.legalPageTitle")),
  meta: [
    {
      name: "description",
      content: computed(() => t("seo.legalPageDescription")),
    },
  ],
});
</script>
