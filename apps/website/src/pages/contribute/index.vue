<template>
  <div class="min-h-screen theme-bg theme-text py-12 px-4 sm:px-6 lg:px-8 font-sans">
    <div class="max-w-3xl mx-auto space-y-6">
      <header class="space-y-2 pb-2">
        <h1 class="text-3xl md:text-4xl font-bold tracking-tight theme-text">
          {{ $t("contribute.title") }}
        </h1>
        <p class="text-base md:text-lg theme-text-muted">
          {{ $t("contribute.description") }}
        </p>
      </header>

      <section class="theme-surface rounded-2xl border theme-border-subtle p-6 sm:p-8 space-y-6">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.yourProgress") }}
        </h2>
        <NuxtLink
          v-if="!userId"
          :to="loginLocation"
          class="theme-primary-text underline theme-focus"
        >
          {{ $t("contribute.signInForProgress") }}
        </NuxtLink>
        <template v-else>
          <div class="flex items-center justify-between gap-4">
            <div class="flex min-w-0 items-center gap-4">
              <span
                class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border theme-border-subtle theme-surface-muted theme-text-muted text-lg font-bold uppercase"
                aria-hidden="true"
              >
                {{ initial }}
              </span>
              <div class="min-w-0 space-y-1">
                <NuxtLink
                  :to="localePath('/profile')"
                  class="block truncate font-semibold theme-text hover:underline theme-focus"
                >
                  {{ displayName || $t("common.profile") }}
                </NuxtLink>
                <p
                  v-if="score !== null && scoreStatus !== 'error'"
                  class="inline-flex items-center rounded-full border theme-border px-2.5 py-0.5 text-xs font-semibold theme-primary-text"
                >
                  {{
                    $t(isSilver ? "contribute.silverContributor" : "contribute.bronzeContributor")
                  }}
                </p>
              </div>
            </div>
            <p v-if="score !== null && scoreStatus !== 'error'" class="shrink-0 text-right">
              <span class="block text-xs theme-text-muted">{{
                $t("contribute.currentScore")
              }}</span>
              <strong class="text-3xl font-bold theme-text tabular-nums">{{
                $t("contribute.points", { points: n(score) })
              }}</strong>
            </p>
          </div>
          <p v-if="scoreStatus === 'error'" class="theme-text-muted">
            {{ $t("contribute.scoreUnavailable") }}
            <button type="button" class="underline theme-focus" @click="refreshScore()">
              {{ $t("contribute.tryAgain") }}
            </button>
          </p>
          <p v-else-if="score === null" class="theme-text-muted" role="status">
            {{ $t("common.loading") }}
          </p>
          <label v-else-if="!isSilver" class="block space-y-2">
            <span class="flex justify-between gap-3 text-sm theme-text-muted">
              <span>{{ $t("contribute.progressToSilver") }}</span>
              <span class="tabular-nums">{{
                $t("contribute.points", { points: n(silverThreshold) })
              }}</span>
            </span>
            <progress :value="score" :max="silverThreshold" class="contribution-progress" />
            <span class="block text-sm theme-text-muted tabular-nums">
              {{ $t("contribute.pointsToSilver", { points: n(silverThreshold - score) }) }}
            </span>
          </label>
        </template>
      </section>

      <section
        class="theme-surface rounded-2xl border theme-border-subtle p-6 sm:p-8 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="space-y-1">
          <h2 class="text-xl font-semibold theme-text">{{ $t("contribute.readyToHelp") }}</h2>
          <p class="theme-text-muted">{{ $t("contribute.readyToHelpDescription") }}</p>
        </div>
        <NuxtLink
          :to="localePath('/contribute/task/play')"
          class="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl px-6 py-3 font-bold theme-primary-bg theme-hover-primary-bg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-color-focus)]"
        >
          <span>{{ $t("contribute.startContributing") }}</span>
          <svg
            class="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M13 10V3L4 14h7v7l9-11h-7z"
            />
          </svg>
        </NuxtLink>
      </section>

      <section class="theme-surface rounded-2xl border theme-border-subtle p-6 sm:p-8 space-y-4">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.communityActivity") }}
        </h2>
        <p v-if="activityStatus === 'error'" class="theme-text-muted">
          {{ $t("contribute.activityUnavailable") }}
          <button type="button" class="underline theme-focus" @click="refreshActivity()">
            {{ $t("contribute.tryAgain") }}
          </button>
        </p>
        <p v-else-if="activityStatus === 'pending'" class="theme-text-muted" role="status">
          {{ $t("common.loading") }}
        </p>
        <ul v-else-if="recentActivity?.length" class="divide-y theme-divide">
          <li
            v-for="entry in recentActivity"
            :key="entry.id"
            class="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
          >
            <div class="min-w-0 break-words">
              {{
                $t("contribute.activityEntry", { user: entry.user_name, entity: entry.entity_name })
              }}
              <time
                v-if="entry.created_at"
                :datetime="entry.created_at"
                class="block text-sm theme-text-muted"
              >
                {{ d(new Date(entry.created_at), { dateStyle: "medium", timeZone: "UTC" }) }}
              </time>
            </div>
            <span class="theme-status-success-text font-semibold tabular-nums">
              {{ $t("profile.pointsAwarded", { pts: n(entry.points_awarded) }) }}
            </span>
          </li>
        </ul>
        <p v-else class="theme-text-muted">{{ $t("contribute.noRecentActivities") }}</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { readPath } from "@app/shared-logic";

const localePath = useLocalePath();
const route = useRoute();
const { t, n, d } = useI18n();

useHead({
  title: computed(() => t("seo.contributePageTitle")),
  meta: [
    {
      name: "description",
      content: computed(() => t("seo.contributePageDescription")),
    },
  ],
});

const user = useSupabaseUser();
const userId = computed(() => user.value?.sub);
const loginLocation = computed(() => ({
  path: localePath("/login"),
  query: { redirect: route.fullPath },
}));
const displayName = computed(() => {
  const username = readPath(user.value, "user_metadata", "username");
  const fullName = readPath(user.value, "user_metadata", "full_name");
  if (typeof username === "string" && username.trim()) return username.trim();
  return typeof fullName === "string" ? fullName.trim() : "";
});

const silverThreshold = 2_000;
const initial = computed(() => (displayName.value || "?").charAt(0));
const { fetchScore, fetchRecentActivity } = useContributionHub();
const scoreKey = computed(() => `contribution-score:${userId.value ?? "guest"}`);
const {
  data: scoreResult,
  status: scoreStatus,
  refresh: refreshScore,
} = useAsyncData(
  scoreKey,
  async () => {
    const id = userId.value;
    return { userId: id, score: id ? await fetchScore(id) : null };
  },
  { server: false, getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp) },
);
const score = computed(() =>
  scoreResult.value?.userId === userId.value ? (scoreResult.value?.score ?? null) : null,
);
const isSilver = computed(() => score.value !== null && score.value >= silverThreshold);

const {
  data: recentActivity,
  status: activityStatus,
  refresh: refreshActivity,
} = await useAsyncData("recent-contributions", fetchRecentActivity, {
  getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
});
</script>

<style scoped>
/* Themed bar: the native element keeps its progressbar semantics, the paint comes from tokens. */
.contribution-progress {
  appearance: none;
  display: block;
  width: 100%;
  height: 0.5rem;
  overflow: hidden;
  border: 0;
  border-radius: 9999px;
  background-color: var(--app-color-surface-muted);
}

.contribution-progress::-webkit-progress-bar {
  background-color: var(--app-color-surface-muted);
}

.contribution-progress::-webkit-progress-value {
  border-radius: 9999px;
  background-color: var(--app-color-primary);
  transition: width 0.6s ease;
}

.contribution-progress::-moz-progress-bar {
  border-radius: 9999px;
  background-color: var(--app-color-primary);
}
</style>
