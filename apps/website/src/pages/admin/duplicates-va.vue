<template>
  <div class="space-y-6">
    <!-- Header Card -->
    <div
      class="theme-surface-overlay p-6 rounded-2xl border theme-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
    >
      <div>
        <h3 class="text-lg font-bold theme-text">
          {{ $t("admin.duplicates.title") }}
        </h3>
        <p class="text-sm theme-text-muted">
          {{ $t("admin.duplicates.description") }}
        </p>
      </div>
      <button
        @click="fetchDuplicates"
        :disabled="loading"
        class="py-2.5 px-5 bg-blue-600 hover:bg-blue-500 disabled:bg-[var(--app-color-surface-muted)] disabled:text-[var(--app-color-text-muted)] text-white font-semibold rounded-xl shadow-lg transition-all duration-150 hover:scale-[1.01] active:scale-[0.99] flex items-center justify-center shrink-0"
      >
        <span
          v-if="loading"
          class="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"
        ></span>
        <span>{{
          loading ? $t("admin.duplicates.scanning") : $t("admin.duplicates.findDuplicates")
        }}</span>
      </button>
    </div>

    <!-- Error Alert -->
    <div
      v-if="error"
      class="p-4 theme-status-danger border border-[var(--app-color-danger-border)] rounded-xl flex items-center space-x-3 theme-status-danger-text text-sm"
    >
      <svg
        class="h-5 w-5 theme-status-danger-text shrink-0"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
        />
      </svg>
      <span>{{ error }}</span>
    </div>

    <!-- Scanner Loading State -->
    <div
      v-if="loading"
      class="flex flex-col items-center justify-center py-24 space-y-3 theme-surface-overlay border theme-border rounded-2xl"
    >
      <div class="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-500"></div>
      <p class="theme-text-muted text-sm">
        {{ $t("admin.duplicates.comparingProfiles") }}
      </p>
    </div>

    <!-- Empty State -->
    <div
      v-else-if="duplicates.length === 0"
      class="text-center py-20 theme-surface-overlay border theme-border rounded-2xl space-y-2"
    >
      <div
        class="h-12 w-12 rounded-full theme-surface-overlay flex items-center justify-center theme-text-muted mx-auto"
      >
        <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
      </div>
      <p class="theme-text-muted font-semibold">
        {{ $t("admin.duplicates.noDuplicatesFound") }}
      </p>
      <p class="text-xs theme-text-muted">
        {{ $t("admin.duplicates.allProfilesDistinct") }}
      </p>
    </div>

    <!-- Duplicates Group List -->
    <div v-else class="space-y-8">
      <div
        v-for="(group, idx) in duplicates"
        :key="group.actors.map((actor) => actor.id).join('-')"
        class="theme-surface-overlay border theme-border rounded-2xl p-6 space-y-6 shadow-xl"
      >
        <div class="flex items-center justify-between border-b theme-border pb-4">
          <h4 class="text-md font-bold theme-text flex items-center space-x-2">
            <span
              class="h-6 w-6 rounded-full theme-surface-muted theme-text-secondary text-xs font-semibold flex items-center justify-center"
            >
              {{ idx + 1 }}
            </span>
            <span>{{ $t("admin.duplicates.duplicateCandidates") }}</span>
          </h4>
          <AppChip>
            {{ $t("admin.duplicates.matchesDetected", { count: group.actors.length }) }}
          </AppChip>
        </div>

        <!-- Comparative Table -->
        <div class="overflow-x-auto rounded-xl border theme-border theme-input">
          <table class="w-full text-sm text-left">
            <thead>
              <tr>
                <th
                  class="p-4 theme-surface-overlay border-b theme-border w-32 theme-text-muted font-semibold uppercase tracking-wider text-xs"
                >
                  {{ $t("admin.duplicates.field") }}
                </th>
                <th
                  v-for="actor in group.actors"
                  :key="'h-' + actor.id"
                  class="p-4 theme-surface-overlay border-b border-l theme-border min-w-[280px]"
                  :class="group.selectedId === actor.id ? 'theme-selected' : ''"
                >
                  <div class="flex items-center justify-between">
                    <div class="flex items-center space-x-3">
                      <div
                        class="h-10 w-10 rounded-full overflow-hidden shrink-0 border theme-border theme-surface-overlay flex items-center justify-center theme-text-muted"
                      >
                        <NuxtImg
                          format="webp"
                          v-if="actor.profile_picture"
                          :src="
                            mediaImage(actor.profile_picture, {
                              storageBucket: 'voice_actor_profile_pictures',
                            })
                          "
                          class="h-full w-full object-cover"
                          :alt="`${actor.firstname} ${actor.lastname}`"
                          loading="lazy"
                          decoding="async"
                        />
                        <svg
                          v-else
                          class="h-5 w-5"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="2"
                            d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                          />
                        </svg>
                      </div>
                      <div class="min-w-0">
                        <h5 class="font-bold theme-text text-base">
                          {{ actor.firstname }} {{ actor.lastname }}
                        </h5>
                        <p class="text-xs theme-text-muted font-mono mt-0.5">
                          {{ $t("common.idLabel") }}{{ actor.id }}
                        </p>
                      </div>
                    </div>
                    <div class="flex gap-2 text-xs shrink-0">
                      <a
                        v-if="actor.tmdb_id"
                        :href="`https://www.themoviedb.org/person/${actor.tmdb_id}`"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="theme-status-info-text hover:underline"
                        >TMDB</a
                      >
                      <a
                        v-if="actor.wikidata_id"
                        :href="`https://www.wikidata.org/wiki/Special:GoToLinkedPage/${locale}wiki/${actor.wikidata_id}`"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="theme-status-info-text hover:underline"
                        >Wikipedia</a
                      >
                    </div>
                  </div>
                </th>
              </tr>
            </thead>
          </table>
        </div>

        <label class="block text-sm font-medium">
          {{ $t("admin.duplicates.chooseProfileToKeep") }}
          <select v-model="group.selectedId" class="ml-2 rounded-lg theme-input p-2">
            <option v-for="actor in group.actors" :key="actor.id" :value="actor.id">
              {{ actor.firstname }} {{ actor.lastname }} (#{{ actor.id }})
            </option>
          </select>
        </label>
        <fieldset class="flex flex-wrap gap-3 text-sm">
          <legend class="mb-1 font-medium">{{ $t("admin.mergeReview.includeProfiles") }}</legend>
          <label v-for="actor in group.actors" :key="actor.id" class="flex items-center gap-1">
            <input
              v-if="actor.id !== group.selectedId"
              v-model="group.includedIds"
              type="checkbox"
              :value="actor.id"
            />
            <input v-else type="checkbox" checked disabled />
            {{ actor.firstname }} {{ actor.lastname }} (#{{ actor.id }})
          </label>
        </fieldset>
        <VoiceActorMergeReview
          v-if="group.selectedId && donorIds(group).length"
          :key="`${group.selectedId}-${donorIds(group).join('-')}`"
          :keep-id="group.selectedId"
          :duplicate-ids="donorIds(group)"
          @done="fetchDuplicates"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
});

import { ref } from "vue";
import VoiceActorMergeReview from "~/components/admin/VoiceActorMergeReview.vue";
import type { Tables } from "@app/supabase/types";
import { useMediaImage } from "~/composables/useMediaImage";

const mediaImage = useMediaImage();

const { locale } = useI18n();

type VoiceActorCandidate = Pick<
  Tables<"voice_actors">,
  | "id"
  | "firstname"
  | "lastname"
  | "bio"
  | "nationality"
  | "date_of_birth"
  | "tmdb_id"
  | "wikidata_id"
  | "profile_picture"
>;

interface DuplicateGroup {
  actors: VoiceActorCandidate[];
  selectedId: number | null;
  includedIds: number[];
}

interface DuplicateResponse {
  actors: VoiceActorCandidate[];
}

const duplicates = ref<DuplicateGroup[]>([]);
const loading = ref(false);
const error = ref("");
const calculateScore = (actor: VoiceActorCandidate) => {
  let score = 0;
  if (actor.bio) score += 1;
  if (actor.nationality) score += 1;
  if (actor.date_of_birth) score += 1;
  if (actor.tmdb_id) score += 2;
  if (actor.wikidata_id) score += 2;
  if (actor.profile_picture) score += 2;
  return score;
};

const preselectBest = (actors: VoiceActorCandidate[]) => {
  if (!actors || actors.length === 0 || !actors[0]) return null;

  let bestActor = actors[0];
  let bestScore = calculateScore(bestActor);

  for (let i = 1; i < actors.length; i++) {
    const actor = actors[i];
    if (!actor) continue;
    const score = calculateScore(actor);
    if (score > bestScore) {
      bestScore = score;
      bestActor = actor;
    } else if (score === bestScore) {
      // Prefer the oldest record in case of a tie
      if (actor.id < bestActor.id) {
        bestActor = actor;
      }
    }
  }

  return bestActor.id;
};

function donorIds(group: DuplicateGroup): number[] {
  return group.includedIds.filter((id) => id !== group.selectedId);
}

const fetchDuplicates = async () => {
  try {
    loading.value = true;
    error.value = "";
    duplicates.value = [];

    const data = await $fetch<DuplicateResponse[]>("/api/find_duplicate_voice_actors");

    duplicates.value = (data || []).map((group) => ({
      actors: group.actors,
      selectedId: preselectBest(group.actors),
      includedIds: group.actors.map((actor) => actor.id),
    }));
  } catch (err: unknown) {
    console.error("Error fetching voice actor duplicates:", err);
    error.value = err instanceof Error ? err.message : "Failed to find duplicate voice actors.";
  } finally {
    loading.value = false;
  }
};
</script>
