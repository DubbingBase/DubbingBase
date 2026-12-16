<template>
  <div class="min-h-screen theme-bg theme-text py-12 px-4 sm:px-6 lg:px-8 font-sans">
    <div class="max-w-5xl mx-auto space-y-12">
      <!-- Header Section -->
      <div class="text-center space-y-4">
        <h1
          class="text-4xl md:text-5xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-emerald-400 animate-pulse-slow"
        >
          {{ $t("contribute.title") }}
        </h1>
        <p class="text-lg md:text-xl theme-text-muted max-w-2xl mx-auto">
          {{ $t("contribute.description") }}
        </p>
      </div>

      <section class="theme-surface rounded-2xl p-6 border theme-border space-y-4">
        <h2 class="text-2xl font-bold">{{ $t("contribute.yourProgress") }}</h2>
        <NuxtLink v-if="!userId" :to="loginLocation" class="underline theme-focus">
          {{ $t("contribute.signInForProgress") }}
        </NuxtLink>
        <template v-else>
          <NuxtLink :to="localePath('/profile')" class="font-semibold underline theme-focus">
            {{ displayName || $t("common.profile") }}
          </NuxtLink>
          <p v-if="scoreStatus === 'error'" class="theme-text-muted">
            {{ $t("contribute.scoreUnavailable") }}
            <button type="button" class="underline theme-focus" @click="refreshScore()">
              {{ $t("contribute.tryAgain") }}
            </button>
          </p>
          <p v-else-if="score === null" class="theme-text-muted" role="status">
            {{ $t("common.loading") }}
          </p>
          <div v-else class="space-y-3">
            <p>
              {{
                $t(
                  score >= silverThreshold
                    ? "contribute.silverContributor"
                    : "contribute.bronzeContributor",
                )
              }}
            </p>
            <p class="theme-text-muted">
              {{ $t("contribute.currentScore") }}
              <strong class="theme-status-success-text">{{
                $t("contribute.points", { points: n(score) })
              }}</strong>
            </p>
            <label v-if="score < silverThreshold" class="block space-y-2">
              <span class="flex justify-between gap-3 text-sm theme-text-muted">
                <span>{{ $t("contribute.progressToSilver") }}</span>
                <span>{{ $t("contribute.points", { points: n(silverThreshold) }) }}</span>
              </span>
              <progress
                :value="score"
                :max="silverThreshold"
                class="block w-full accent-blue-500"
              />
            </label>
          </div>
        </template>
      </section>

      <!-- Start Contributing CTA -->
      <div
        class="flex flex-col items-center justify-center space-y-6 py-12 theme-surface rounded-3xl border theme-border shadow-2xl relative overflow-hidden"
      >
        <div
          class="absolute inset-0 pointer-events-none bg-gradient-to-br from-blue-500/5 to-purple-500/5"
        ></div>
        <h2 class="text-3xl font-bold theme-text text-center relative z-10">
          {{ $t("contribute.readyToHelp") }}
        </h2>
        <p class="theme-text-muted text-center max-w-lg relative z-10 text-lg">
          {{ $t("contribute.readyToHelpDescription") }}
        </p>
        <NuxtLink
          :to="localePath('/contribute/task/play')"
          class="group relative mt-4 px-10 py-5 bg-gradient-to-r from-blue-600 to-purple-600 rounded-2xl font-bold text-xl text-white shadow-[0_0_40px_rgba(59,130,246,0.4)] hover:shadow-[0_0_60px_rgba(168,85,247,0.6)] hover:-translate-y-1 transition-all overflow-hidden flex items-center gap-3"
        >
          <div
            class="absolute inset-0 bg-white/10 translate-y-full group-hover:translate-y-0 transition-transform duration-300"
          ></div>
          <span class="relative z-10">{{ $t("contribute.startContributing") }}</span>
          <svg
            class="w-6 h-6 relative z-10 group-hover:translate-x-1 transition-transform"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M13 10V3L4 14h7v7l9-11h-7z"
            />
          </svg>
        </NuxtLink>
      </div>

      <section class="theme-surface-raised rounded-xl p-6 border theme-border space-y-4">
        <h2 class="text-2xl font-bold">{{ $t("contribute.communityActivity") }}</h2>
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
            class="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3"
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
            <span class="theme-status-success-text font-semibold">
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

const {
  data: recentActivity,
  status: activityStatus,
  refresh: refreshActivity,
} = await useAsyncData("recent-contributions", fetchRecentActivity, {
  getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
});
</script>

<style scoped>
.animate-pulse-slow {
  animation: pulse 4s cubic-bezier(0.4, 0, 0.6, 1) infinite;
}
</style>
