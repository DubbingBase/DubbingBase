<template>
  <div class="max-w-4xl mx-auto px-6 py-12">
    <h1 class="text-3xl font-extrabold theme-text mb-8">
      {{ t("about.title") }}
    </h1>

    <div class="space-y-8">
      <section>
        <h2 class="text-xl font-bold theme-text mb-4">
          {{ t("about.attributions") }}
        </h2>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div
            class="p-6 theme-surface border theme-border-subtle theme-border rounded-xl shadow-sm"
          >
            <h3 class="font-semibold theme-text mb-2">
              {{ t("about.usersTitle") }}
            </h3>
            <p class="theme-text-secondary theme-text-muted text-sm leading-relaxed">
              {{ t("about.usersDescription") }}
            </p>
          </div>

          <a
            href="https://thetvdb.com/"
            target="_blank"
            rel="noopener noreferrer"
            class="block p-6 theme-surface border theme-border-subtle theme-border rounded-xl shadow-sm theme-hover-border-strong transition-colors cursor-pointer"
          >
            <h3 class="font-semibold theme-text mb-2">
              {{ t("about.tvdbTitle") }}
            </h3>
            <p class="theme-text-secondary theme-text-muted text-sm leading-relaxed">
              {{ t("about.tvdbDescription") }}
            </p>
          </a>

          <a
            href="https://www.themoviedb.org/"
            target="_blank"
            rel="noopener noreferrer"
            class="block p-6 theme-surface border theme-border-subtle theme-border rounded-xl shadow-sm theme-hover-border-strong transition-colors cursor-pointer"
          >
            <h3 class="font-semibold theme-text mb-2">
              {{ t("about.tmdbTitle") }}
            </h3>
            <p class="theme-text-secondary theme-text-muted text-sm leading-relaxed">
              {{ t("about.tmdbDescription") }}
            </p>
            <img
              src="/tmdb-logo.svg"
              alt="TMDB"
              width="123"
              height="16"
              loading="lazy"
              decoding="async"
              class="mt-4 mb-2"
            />
            <p class="theme-text-muted text-xs leading-relaxed">
              {{ t("about.tmdbNotice") }}
            </p>
          </a>

          <a
            href="https://www.igdb.com/"
            target="_blank"
            rel="noopener noreferrer"
            class="block p-6 theme-surface border theme-border-subtle theme-border rounded-xl shadow-sm theme-hover-border-strong transition-colors cursor-pointer"
          >
            <h3 class="font-semibold theme-text mb-2">
              {{ t("about.igdbTitle") }}
            </h3>
            <p class="theme-text-secondary theme-text-muted text-sm leading-relaxed">
              {{ t("about.igdbDescription") }}
            </p>
          </a>

          <div
            class="p-6 theme-surface border theme-border-subtle theme-border rounded-xl shadow-sm"
          >
            <h3 class="font-semibold theme-text mb-2">
              {{ t("about.wikipediaTitle") }}
            </h3>
            <p class="theme-text-secondary theme-text-muted text-sm leading-relaxed mb-2">
              {{ t("about.wikipediaDescription") }}
            </p>
            <a
              href="https://creativecommons.org/licenses/by-sa/4.0/"
              target="_blank"
              rel="license noopener noreferrer"
              class="theme-text theme-hover-text text-sm underline"
            >
              {{ t("about.wikipediaLicense") }}
            </a>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  absoluteUrl,
  breadcrumbList,
  jsonLdLanguage,
  jsonLdScript,
  SCHEMA_CONTEXT,
} from "../utils/structured-data";
import type { AboutPage, WithContext } from "schema-dts";
const { t, locale } = useI18n();
const localePath = useLocalePath();
const siteUrl = useSiteConfig().url;

useHead({
  title: computed(() => t("seo.aboutPageTitle")),
  meta: [
    {
      name: "description",
      content: computed(() => t("seo.aboutPageDescription")),
    },
  ],
  script: computed(() => {
    const url = absoluteUrl(siteUrl, localePath("/about"));
    return [
      jsonLdScript([
        {
          "@context": SCHEMA_CONTEXT,
          "@type": "AboutPage",
          url,
          name: t("about.title"),
          inLanguage: jsonLdLanguage(locale.value),
        } satisfies WithContext<AboutPage>,
        breadcrumbList([
          { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
          { name: t("about.title"), url },
        ]),
      ]),
    ];
  }),
});
</script>
