<template>
  <div
    class="min-h-screen theme-bg theme-text py-12 px-4 sm:px-6 lg:px-8 font-sans relative overflow-hidden"
  >
    <!-- Optional: Confetti Container -->
    <div id="confetti-container" class="absolute inset-0 pointer-events-none z-50"></div>

    <div class="max-w-3xl mx-auto space-y-8">
      <!-- Header -->
      <div class="flex items-center gap-4">
        <NuxtLink
          :to="localePath('/contribute')"
          class="theme-text-muted theme-hover-text transition-colors p-2 rounded-full theme-hover-surface-muted"
        >
          <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M10 19l-7-7m0 0l7-7m-7 7h18"
            />
          </svg>
        </NuxtLink>
        <h1 class="text-3xl font-bold theme-text capitalize">
          {{ $t("contribute.enrichData") }}
        </h1>
      </div>

      <label for="contribution-category" class="block text-sm font-medium theme-text">
        {{ $t("common.filter") }}
        <select
          id="contribution-category"
          v-model="selectedCategory"
          :disabled="isSubmitting"
          class="mt-2 w-full theme-input border theme-border-subtle rounded-lg px-4 py-3 theme-focus"
        >
          <option value="any">{{ $t("contribute.categoryAll") }}</option>
          <option value="enrich_voice_actor">{{ $t("contribute.categoryVoiceActors") }}</option>
          <option value="enrich_studio">{{ $t("contribute.categoryStudios") }}</option>
          <option value="assign_project_studio">
            {{ $t("contribute.categoryProjectStudio") }}
          </option>
          <option value="localize_character">{{ $t("contribute.categoryCharacterNames") }}</option>
          <option value="match_external_id">{{ $t("contribute.categoryExternalIds") }}</option>
          <option value="review_wikipedia_credit">
            {{ $t("contribute.categoryWikipediaCredits") }}
          </option>
          <option value="confirm_work_credit">{{ $t("contribute.categoryCreditChecks") }}</option>
          <option value="report_duplicate_actor">{{ $t("contribute.categoryDuplicates") }}</option>
          <option value="confirm_external_id">
            {{ $t("contribute.categoryExternalIdChecks") }}
          </option>
        </select>
      </label>

      <p
        v-if="notice"
        role="status"
        data-test="answer-notice"
        class="rounded-xl border theme-border-subtle theme-surface-muted px-4 py-3 text-sm theme-text"
      >
        {{ notice }}
      </p>

      <!-- Main Task Card -->
      <div class="theme-surface rounded-2xl border theme-border-subtle p-6 sm:p-8 relative">
        <div v-if="requiresLogin || (mounted && !user)" class="text-center py-12">
          <NuxtLink :to="loginLocation" class="theme-primary-text underline">
            {{ $t("nav.login") }}
          </NuxtLink>
        </div>
        <!-- Loading State -->
        <div
          v-else-if="!mounted || isLoading"
          role="status"
          aria-live="polite"
          class="flex flex-col items-center justify-center py-12 space-y-4"
        >
          <div
            class="w-12 h-12 border-4 theme-border-subtle border-t-[var(--app-color-primary)] rounded-full animate-spin"
          ></div>
          <p class="theme-text-muted animate-pulse">
            {{ $t("contribute.findingTask") }}
          </p>
        </div>

        <!-- Error / No Tasks State -->
        <div v-else-if="error && !currentTask" role="alert" class="text-center py-12 space-y-6">
          <div
            class="inline-flex items-center justify-center w-16 h-16 rounded-full border theme-status-danger"
          >
            <svg class="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <div>
            <h3 class="text-xl font-bold theme-text mb-2">
              {{ $t("contribute.oops") }}
            </h3>
            <p class="theme-text-muted">{{ error }}</p>
          </div>
          <button
            @click="retryTask"
            data-test="retry-task"
            class="min-h-11 px-6 py-2 theme-surface-muted theme-hover-surface-muted border theme-border-subtle theme-text rounded-xl font-medium transition-colors theme-focus"
          >
            {{ $t("contribute.tryAgain") }}
          </button>
        </div>

        <div v-else-if="noTask" role="status" class="text-center py-12 space-y-6">
          <p class="theme-text-muted">{{ $t("contribute.noTasksAvailable") }}</p>
          <button
            data-test="retry-task"
            @click="retryTask"
            class="min-h-11 px-6 py-2 theme-surface-muted theme-hover-surface-muted border theme-border-subtle rounded-xl font-medium theme-focus"
          >
            {{ $t("common.retry") }}
          </button>
        </div>

        <ContributionAnswerTask
          v-else-if="answerTask"
          :key="claimId ?? undefined"
          :task="answerTask"
          :submitting="isSubmitting"
          :error="error"
          @answer="submitAnswerTask"
          @skip="skipTask"
        />

        <!-- Task Content -->
        <div v-else-if="currentTask" class="space-y-8">
          <div class="text-center space-y-2">
            <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
              {{ $t("contribute.whoIsThis") }}
            </h2>
            <p class="text-2xl font-bold theme-text">
              {{
                currentTask.name ||
                (currentTask.firstname
                  ? `${currentTask.firstname} ${currentTask.lastname || ""}`.trim()
                  : null) ||
                $t("contribute.unknownEntity")
              }}
            </p>
            <p class="text-sm theme-text-muted">
              {{ $t("contribute.helpCompleteProfile") }}
            </p>
          </div>

          <!-- Form Area -->
          <p v-if="error" role="alert" class="theme-status-danger-text">
            {{ error }}
          </p>
          <form class="space-y-6" @submit.prevent="submit">
            <!-- Voice Actor Fields -->
            <template v-if="activeCategory === 'enrich_voice_actor'">
              <div v-if="currentTask.profile_picture === null" class="space-y-2">
                <label class="block text-sm font-medium theme-text">{{
                  $t("contribute.profilePicture")
                }}</label>
                <div
                  class="border-2 border-dashed theme-border rounded-xl p-8 text-center hover:border-[var(--app-color-primary)] transition-colors cursor-pointer relative theme-focus"
                  role="button"
                  tabindex="0"
                  :aria-label="$t('contribute.clickOrDropImage')"
                  @keydown.enter.prevent="triggerFileInput"
                  @keydown.space.prevent="triggerFileInput"
                  @click="triggerFileInput"
                  @dragover.prevent="isDragging = true"
                  @dragleave.prevent="isDragging = false"
                  @drop.prevent="handleDrop"
                  :class="{ 'theme-primary-border theme-selected': isDragging }"
                >
                  <input
                    :disabled="isSubmitting"
                    type="file"
                    ref="fileInput"
                    class="hidden"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    @change="handleFileSelect"
                  />
                  <div v-if="previewUrl" class="space-y-4">
                    <img
                      :src="previewUrl"
                      class="max-h-48 mx-auto rounded-lg shadow-lg object-cover"
                    />
                    <button
                      type="button"
                      @click.stop="clearFile"
                      class="text-sm theme-status-danger-text theme-hover-danger-text"
                    >
                      {{ $t("contribute.removeImage") }}
                    </button>
                  </div>
                  <div v-else class="space-y-4">
                    <div
                      class="mx-auto w-12 h-12 rounded-full theme-surface-muted flex items-center justify-center theme-text-muted"
                    >
                      <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                        />
                      </svg>
                    </div>
                    <p class="text-sm theme-text-muted">
                      {{ $t("contribute.clickOrDropImage") }}
                    </p>
                  </div>
                </div>
              </div>

              <div v-if="currentTask.nationality === null" class="space-y-2">
                <label class="block text-sm font-medium theme-text">{{
                  $t("profile.nationality")
                }}</label>
                <select
                  :disabled="isSubmitting"
                  v-model="formFields.nationality"
                  class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus appearance-none"
                >
                  <option value="" disabled>
                    {{ $t("voiceActorEdit.selectNationality") }}
                  </option>
                  <option value="Français">{{ $t("language.fr") }}</option>
                  <option value="Belge">
                    {{ $t("voiceActorEdit.nationalityBelgian") }}
                  </option>
                  <option value="Suisse">
                    {{ $t("voiceActorEdit.nationalitySwiss") }}
                  </option>
                  <option value="Québécois(e)">
                    {{ $t("voiceActorEdit.nationalityQuebecois") }}
                  </option>
                  <option value="Américain(e)">
                    {{ $t("voiceActorEdit.nationalityAmerican") }}
                  </option>
                  <option value="Britannique">
                    {{ $t("voiceActorEdit.nationalityBritish") }}
                  </option>
                  <option value="Japonais(e)">
                    {{ $t("voiceActorEdit.nationalityJapanese") }}
                  </option>
                  <option value="Autre">
                    {{ $t("report.reasons.other") }}
                  </option>
                </select>
              </div>

              <div v-if="currentTask.date_of_birth === null" class="space-y-2">
                <label class="block text-sm font-medium theme-text">{{
                  $t("voiceActorEdit.dateOfBirth")
                }}</label>
                <input
                  :disabled="isSubmitting"
                  v-model="formFields.date_of_birth"
                  type="date"
                  class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus"
                />
              </div>

              <div v-if="currentTask.bio === null" class="space-y-2">
                <label class="block text-sm font-medium theme-text">{{
                  $t("profile.biography")
                }}</label>
                <textarea
                  :disabled="isSubmitting"
                  v-model="formFields.bio"
                  rows="4"
                  placeholder="Brief biography..."
                  class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus"
                ></textarea>
              </div>

              <!-- External IDs -->
              <div class="space-y-4 pt-4 border-t theme-border-subtle">
                <h3 class="text-lg font-medium theme-text">
                  {{ $t("contribute.externalIds") }}
                </h3>

                <div class="space-y-2">
                  <label class="block text-sm font-medium theme-text-muted">{{
                    $t("voiceActorEdit.tmdbId")
                  }}</label>
                  <input
                    :value="currentTask.tmdb_id != null ? currentTask.tmdb_id : formFields.tmdb_id"
                    @input="formFields.tmdb_id = readInput($event)"
                    type="number"
                    placeholder="e.g. 12345"
                    class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                    :disabled="isSubmitting || currentTask.tmdb_id != null"
                  />
                </div>

                <div class="space-y-2">
                  <label class="block text-sm font-medium theme-text-muted">{{
                    $t("voiceActorEdit.wikidataId")
                  }}</label>
                  <input
                    :value="
                      currentTask.wikidata_id != null
                        ? currentTask.wikidata_id
                        : formFields.wikidata_id
                    "
                    @input="formFields.wikidata_id = readInput($event)"
                    type="text"
                    placeholder="e.g. Q12345"
                    class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                    :disabled="isSubmitting || currentTask.wikidata_id != null"
                  />
                </div>
              </div>

              <!-- Social Links -->
              <div class="space-y-4 pt-4 border-t theme-border-subtle">
                <h3 class="text-lg font-medium theme-text">
                  {{ $t("contribute.socialLinks") }}
                </h3>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div class="space-y-2">
                    <label class="block text-sm font-medium theme-text-muted">{{
                      $t("contribute.twitter")
                    }}</label>
                    <input
                      :value="currentTask.social_media_links?.twitter || formFields.twitter"
                      @input="formFields.twitter = readInput($event)"
                      type="url"
                      placeholder="https://x.com/..."
                      class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                      :disabled="isSubmitting || currentTask.social_media_links?.twitter != null"
                    />
                  </div>
                  <div class="space-y-2">
                    <label class="block text-sm font-medium theme-text-muted">{{
                      $t("voiceActorEdit.instagram")
                    }}</label>
                    <input
                      :value="currentTask.social_media_links?.instagram || formFields.instagram"
                      @input="formFields.instagram = readInput($event)"
                      type="url"
                      placeholder="https://instagram.com/..."
                      class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                      :disabled="isSubmitting || currentTask.social_media_links?.instagram != null"
                    />
                  </div>
                  <div class="space-y-2">
                    <label class="block text-sm font-medium theme-text-muted">{{
                      $t("voiceActorEdit.tiktok")
                    }}</label>
                    <input
                      :value="currentTask.social_media_links?.tiktok || formFields.tiktok"
                      @input="formFields.tiktok = readInput($event)"
                      type="url"
                      placeholder="https://tiktok.com/@..."
                      class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                      :disabled="isSubmitting || currentTask.social_media_links?.tiktok != null"
                    />
                  </div>
                  <div class="space-y-2">
                    <label class="block text-sm font-medium theme-text-muted">{{
                      $t("voiceActorEdit.facebook")
                    }}</label>
                    <input
                      :value="currentTask.social_media_links?.facebook || formFields.facebook"
                      @input="formFields.facebook = readInput($event)"
                      type="url"
                      placeholder="https://facebook.com/..."
                      class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                      :disabled="isSubmitting || currentTask.social_media_links?.facebook != null"
                    />
                  </div>
                </div>
              </div>
            </template>

            <!-- Studio Fields -->
            <template v-if="activeCategory === 'enrich_studio'">
              <div v-if="currentTask.logo_url === null" class="space-y-2">
                <label class="block text-sm font-medium theme-text">{{
                  $t("admin.studios.studioLogo")
                }}</label>
                <div
                  class="border-2 border-dashed theme-border rounded-xl p-8 text-center hover:border-[var(--app-color-primary)] transition-colors cursor-pointer relative theme-focus"
                  role="button"
                  tabindex="0"
                  :aria-label="$t('contribute.clickOrDropImage')"
                  @keydown.enter.prevent="triggerFileInput"
                  @keydown.space.prevent="triggerFileInput"
                  @click="triggerFileInput"
                  @dragover.prevent="isDragging = true"
                  @dragleave.prevent="isDragging = false"
                  @drop.prevent="handleDrop"
                  :class="{
                    'theme-primary-border theme-selected': isDragging,
                  }"
                >
                  <input
                    :disabled="isSubmitting"
                    type="file"
                    ref="fileInput"
                    class="hidden"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    @change="handleFileSelect"
                  />
                  <div v-if="previewUrl" class="space-y-4">
                    <img
                      :src="previewUrl"
                      class="max-h-48 mx-auto rounded-lg shadow-lg object-contain"
                    />
                    <button
                      type="button"
                      @click.stop="clearFile"
                      class="text-sm theme-status-danger-text theme-hover-danger-text"
                    >
                      {{ $t("contribute.removeImage") }}
                    </button>
                  </div>
                  <div v-else class="space-y-4">
                    <div
                      class="mx-auto w-12 h-12 rounded-full theme-surface-muted flex items-center justify-center theme-text-muted"
                    >
                      <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
                        />
                      </svg>
                    </div>
                    <p class="text-sm theme-text-muted">
                      {{ $t("contribute.clickOrDropLogo") }}
                    </p>
                  </div>
                </div>
              </div>

              <div v-if="currentTask.country === null" class="space-y-2">
                <label class="block text-sm font-medium theme-text">{{
                  $t("common.country")
                }}</label>
                <input
                  :disabled="isSubmitting"
                  v-model="formFields.country"
                  type="text"
                  placeholder="e.g. United States"
                  class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus"
                />
              </div>

              <div v-if="currentTask.city === null" class="space-y-2">
                <label class="block text-sm font-medium theme-text">{{ $t("common.city") }}</label>
                <input
                  :disabled="isSubmitting"
                  v-model="formFields.city"
                  type="text"
                  placeholder="e.g. Los Angeles"
                  class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus"
                />
              </div>

              <div v-if="currentTask.website_url === null" class="space-y-2">
                <label class="block text-sm font-medium theme-text">{{
                  $t("admin.studios.websiteUrl")
                }}</label>
                <input
                  :disabled="isSubmitting"
                  v-model="formFields.website_url"
                  type="url"
                  placeholder="https://..."
                  class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus"
                />
              </div>

              <!-- Social Links -->
              <div class="space-y-4 pt-4 border-t theme-border-subtle">
                <h3 class="text-lg font-medium theme-text">
                  {{ $t("contribute.socialLinks") }}
                </h3>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div class="space-y-2">
                    <label class="block text-sm font-medium theme-text-muted">{{
                      $t("contribute.twitter")
                    }}</label>
                    <input
                      :value="currentTask.social_media_links?.twitter || formFields.twitter"
                      @input="formFields.twitter = readInput($event)"
                      type="url"
                      placeholder="https://x.com/..."
                      class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                      :disabled="isSubmitting || currentTask.social_media_links?.twitter != null"
                    />
                  </div>
                  <div class="space-y-2">
                    <label class="block text-sm font-medium theme-text-muted">{{
                      $t("voiceActorEdit.instagram")
                    }}</label>
                    <input
                      :value="currentTask.social_media_links?.instagram || formFields.instagram"
                      @input="formFields.instagram = readInput($event)"
                      type="url"
                      placeholder="https://instagram.com/..."
                      class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                      :disabled="isSubmitting || currentTask.social_media_links?.instagram != null"
                    />
                  </div>
                  <div class="space-y-2">
                    <label class="block text-sm font-medium theme-text-muted">{{
                      $t("voiceActorEdit.tiktok")
                    }}</label>
                    <input
                      :value="currentTask.social_media_links?.tiktok || formFields.tiktok"
                      @input="formFields.tiktok = readInput($event)"
                      type="url"
                      placeholder="https://tiktok.com/@..."
                      class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                      :disabled="isSubmitting || currentTask.social_media_links?.tiktok != null"
                    />
                  </div>
                  <div class="space-y-2">
                    <label class="block text-sm font-medium theme-text-muted">{{
                      $t("voiceActorEdit.facebook")
                    }}</label>
                    <input
                      :value="currentTask.social_media_links?.facebook || formFields.facebook"
                      @input="formFields.facebook = readInput($event)"
                      type="url"
                      placeholder="https://facebook.com/..."
                      class="w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus disabled:opacity-50 disabled:cursor-not-allowed"
                      :disabled="isSubmitting || currentTask.social_media_links?.facebook != null"
                    />
                  </div>
                </div>
              </div>
            </template>

            <!-- Actions -->
            <div class="flex items-center gap-4 pt-4 border-t theme-border-subtle">
              <button
                type="button"
                @click="skipTask"
                class="flex-1 min-h-11 py-3 px-4 theme-surface-muted theme-hover-surface-muted border theme-border-subtle theme-text rounded-xl font-medium transition-colors theme-focus"
                :disabled="isSubmitting"
              >
                {{ $t("contribute.skipTask") }}
              </button>
              <button
                type="submit"
                class="flex-1 min-h-11 py-3 px-4 theme-primary-bg theme-hover-primary-bg rounded-xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex justify-center items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-color-focus)]"
                :disabled="!hasAnyInput || isSubmitting"
              >
                <svg
                  v-if="isSubmitting"
                  class="animate-spin h-5 w-5"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    class="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    stroke-width="4"
                  ></circle>
                  <path
                    class="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  ></path>
                </svg>
                <span>{{
                  isSubmitting ? $t("contribute.submitting") : $t("contribute.submitAndEarnPoints")
                }}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, reactive, watch, onMounted, onBeforeUnmount } from "vue";
import {
  useContribute,
  type ContributionAnswer,
  type ContributionCategory,
} from "../../../composables/useContribute";
import ContributionAnswerTask from "../../../components/contribute/ContributionAnswerTask.vue";
import { isAnswerCategory } from "../../../utils/contribution-tasks";
import { rememberSkippedTask } from "../../../composables/useSkippedTasks";

const localePath = useLocalePath();
const route = useRoute();
const router = useRouter();
const user = useSupabaseUser();
const mounted = ref(false);
const selectedCategory = computed<ContributionCategory>({
  get: () => {
    const category = route.query.category;
    return category === "enrich_voice_actor" ||
      category === "enrich_studio" ||
      isAnswerCategory(category)
      ? category
      : "any";
  },
  set: (category) => {
    void router.replace({ query: { ...route.query, category } });
  },
});
const loginLocation = computed(() => ({
  path: localePath("/login"),
  query: { redirect: route.fullPath },
}));

const {
  getRandomTask,
  submitTask,
  submitAnswer,
  reset,
  answerTask,
  currentTask,
  activeCategory,
  claimId,
  isLoading,
  isSubmitting,
  error,
  noTask,
  requiresLogin,
} = useContribute();

const fileInput = ref<HTMLInputElement | null>(null);
const isDragging = ref(false);
const selectedFile = ref<File | null>(null);
const previewUrl = ref<string | null>(null);

const formFields = reactive<Record<string, string>>({
  nationality: "",
  date_of_birth: "",
  bio: "",
  country: "",
  city: "",
  website_url: "",
  tmdb_id: "",
  wikidata_id: "",
  twitter: "",
  instagram: "",
  tiktok: "",
  facebook: "",
});

const resetForm = () => {
  Object.keys(formFields).forEach((key) => {
    formFields[key] = "";
  });
  clearFile();
};

const notice = ref<string | null>(null);

const loadTask = async (skipClaimId?: string) => {
  if (isSubmitting.value) return;
  resetForm();
  if (!user.value) {
    reset();
    await navigateTo(loginLocation.value);
    return;
  }
  await getRandomTask(selectedCategory.value, skipClaimId);
};

const skipTask = async () => {
  if (!claimId.value) return;
  // Hide this profile from the contributor's next tasks for a while.
  const skipped = currentTask.value?.id ?? answerTask.value?.id;
  if (skipped !== undefined && activeCategory.value && activeCategory.value !== "any") {
    rememberSkippedTask(activeCategory.value, skipped);
  }
  notice.value = null;
  await loadTask(claimId.value);
};

const retryTask = async () => loadTask();

const hasAnyInput = computed(() => {
  if (selectedFile.value) return true;
  return Object.values(formFields).some((val) => val.trim() !== "");
});

const triggerFileInput = () => {
  if (isSubmitting.value) return;
  fileInput.value?.click();
};

const handleFileSelect = (event: Event) => {
  const target = event.target;
  if (
    target instanceof HTMLInputElement &&
    target.files &&
    target.files.length > 0 &&
    target.files[0]
  ) {
    setFile(target.files[0]);
  }
};

const handleDrop = (event: DragEvent) => {
  isDragging.value = false;
  if (
    event.dataTransfer?.files &&
    event.dataTransfer.files.length > 0 &&
    event.dataTransfer.files[0]
  ) {
    setFile(event.dataTransfer.files[0]);
  }
};

const setFile = (file: File) => {
  if (isSubmitting.value) return;
  if (!file.type.startsWith("image/")) {
    alert("Please select an image file.");
    return;
  }
  clearFile();
  selectedFile.value = file;
  previewUrl.value = URL.createObjectURL(file);
};

const clearFile = () => {
  selectedFile.value = null;
  if (previewUrl.value) {
    URL.revokeObjectURL(previewUrl.value);
    previewUrl.value = null;
  }
  if (fileInput.value) {
    fileInput.value.value = "";
  }
};

const playConfetti = () => {
  const container = document.getElementById("confetti-container");
  if (!container) return;

  for (let i = 0; i < 50; i++) {
    const confetti = document.createElement("div");
    confetti.className = "absolute w-3 h-3 rounded-sm";
    confetti.style.left = Math.random() * 100 + "vw";
    confetti.style.top = "-10px";
    const colors = ["#67e8f9", "#86efac", "#facc15", "#fca5a5"];
    confetti.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)] || "#67e8f9";
    confetti.style.transition = "all 2s ease-out";

    container.appendChild(confetti);

    setTimeout(() => {
      confetti.style.transform = `translate(${Math.random() * 200 - 100}px, 100vh) rotate(${Math.random() * 720}deg)`;
      confetti.style.opacity = "0";
    }, 50);

    setTimeout(() => {
      confetti.remove();
    }, 2000);
  }
};

const submit = async () => {
  if (!hasAnyInput.value || !currentTask.value || !activeCategory.value) return;
  notice.value = null;

  const payload: Record<string, string | File | undefined> = {};
  if (selectedFile.value) payload.file = selectedFile.value;
  Object.keys(formFields).forEach((key) => {
    const val = formFields[key];
    if (val && val.trim() !== "") {
      payload[key] = val.trim();
    }
  });

  const result = await submitTask(payload);
  if (result?.success) {
    playConfetti();
    await loadTask(); // Load next task after confirmed success.
  }
};
const { t } = useI18n();

const noticeFor = (status: string, points: number, decision: string | null): string => {
  if (status === "stale_task") return t("contribute.alreadySettled");
  if (status === "already_voted") return t("contribute.alreadyAnswered");
  if (status === "duplicate_external_id") return t("contribute.idAlreadyUsed");
  if (points > 0) return t("contribute.pointsEarned", { points });
  return decision === "pending" || decision === "proposed"
    ? t("contribute.answerRecorded")
    : t("contribute.thanks");
};

const submitAnswerTask = async (answer: ContributionAnswer) => {
  const result = await submitAnswer(answer);
  if (!result) return;
  notice.value = noticeFor(result.status, result.pointsAwarded, result.decision);
  if (result.pointsAwarded > 0) playConfetti();
  await loadTask();
};

const readInput = (event: Event): string =>
  event.target instanceof HTMLInputElement ? event.target.value : "";

// Claims are mutations: never acquire them during SSR or speculative prefetch.
// Starting after mount also avoids repeating a server claim during hydration.
onMounted(() => {
  mounted.value = true;
  watch(
    [selectedCategory, () => user.value?.sub],
    (value, previous) => {
      if (value[1] !== previous?.[1]) reset();
      notice.value = null;
      void loadTask();
    },
    { immediate: true },
  );
});
watch(requiresLogin, (required) => {
  if (required) void navigateTo(loginLocation.value);
});
onBeforeUnmount(() => {
  reset(); // Ignore any response that arrives after navigation.
  clearFile();
});
</script>
