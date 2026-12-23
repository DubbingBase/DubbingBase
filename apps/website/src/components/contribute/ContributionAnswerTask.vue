<template>
  <div class="space-y-6" data-test="answer-task">
    <!-- Which studio dubbed this? -->
    <template v-if="task.category === 'assign_project_studio'">
      <div class="text-center space-y-2">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.assignStudioTitle") }}
        </h2>
        <p class="text-2xl font-bold theme-text">
          <ContributionMediaTitle :media="task.media" />
        </p>
        <p class="text-sm theme-text-muted">
          {{ $t("contribute.dubbedIn", { language: languageLabel(task.language) }) }} ·
          {{ $t("contribute.creditsCount", { count: task.workCount }) }}
        </p>
      </div>
      <label class="block text-sm font-medium theme-text">
        {{ $t("contribute.assignStudioSearch") }}
        <input
          v-model="studioQuery"
          type="search"
          :disabled="submitting"
          class="mt-2 w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus"
        />
      </label>
      <ul class="space-y-2" role="listbox" :aria-label="$t('contribute.assignStudioSearch')">
        <li v-for="studio in studios" :key="studio.id">
          <button
            type="button"
            role="option"
            :aria-selected="studioChoice?.id === studio.id"
            class="w-full text-left px-4 py-3 rounded-lg border theme-border-subtle theme-focus"
            :class="
              studioChoice?.id === studio.id
                ? 'theme-selected theme-primary-border'
                : 'theme-surface-muted'
            "
            @click="studioChoice = { id: studio.id, name: studio.name }"
          >
            {{ studio.name }}
          </button>
        </li>
        <li v-if="canCreateStudio">
          <button
            type="button"
            data-test="create-studio"
            class="w-full text-left px-4 py-3 rounded-lg border border-dashed theme-border-subtle theme-focus"
            :class="
              studioChoice?.id === undefined && studioChoice
                ? 'theme-selected theme-primary-border'
                : ''
            "
            @click="studioChoice = { name: trimmedStudioQuery }"
          >
            {{ $t("contribute.assignStudioCreate", { name: trimmedStudioQuery }) }}
          </button>
        </li>
      </ul>
    </template>

    <!-- Name of a character in the contributor's language -->
    <template v-else-if="task.category === 'localize_character'">
      <div class="text-center space-y-2">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.localizeTitle") }}
        </h2>
        <p class="text-2xl font-bold theme-text">{{ task.name }}</p>
        <p v-if="task.appearances.length" class="text-sm theme-text-muted">
          {{ $t("contribute.appearsIn") }}
          <template
            v-for="(media, index) in task.appearances"
            :key="`${media.kind}:${media.contentId}`"
          >
            <span v-if="index > 0">, </span>
            <ContributionMediaTitle :media="media" />
          </template>
        </p>
      </div>
      <label class="block text-sm font-medium theme-text">
        {{ $t("contribute.localizeLabel") }}
        <input
          v-model="localizedName"
          type="text"
          maxlength="200"
          :disabled="submitting"
          class="mt-2 w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus"
        />
      </label>
    </template>

    <!-- Paste the TMDB or Wikidata id of a profile -->
    <template v-else-if="task.category === 'match_external_id'">
      <div class="text-center space-y-2">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.externalIdTitle") }}
        </h2>
        <p class="text-2xl font-bold theme-text">{{ fullName(task) }}</p>
        <p class="text-sm theme-text-muted">
          {{ $t("contribute.externalIdHint") }}
          · {{ $t("contribute.creditsCount", { count: task.workCount }) }}
        </p>
        <p class="text-sm">
          <a
            :href="`https://www.themoviedb.org/search/person?query=${encodeURIComponent(fullName(task))}`"
            target="_blank"
            rel="noopener noreferrer"
            class="theme-primary-text underline"
            >{{ $t("contribute.searchTmdb") }}</a
          >
          ·
          <a
            :href="`https://www.wikidata.org/w/index.php?search=${encodeURIComponent(fullName(task))}`"
            target="_blank"
            rel="noopener noreferrer"
            class="theme-primary-text underline"
            >{{ $t("contribute.searchWikidata") }}</a
          >
        </p>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <label class="block text-sm font-medium theme-text">
          {{ $t("contribute.externalIdSource") }}
          <select
            v-model="externalField"
            :disabled="submitting"
            class="mt-2 w-full theme-input border theme-border-subtle rounded-lg px-4 py-3 theme-focus"
          >
            <option value="tmdb_id">TMDB</option>
            <option value="wikidata_id">Wikidata</option>
          </select>
        </label>
        <label class="block text-sm font-medium theme-text sm:col-span-2">
          {{ $t("contribute.externalIdValue") }}
          <input
            v-model="externalValue"
            type="text"
            :placeholder="externalField === 'tmdb_id' ? '12345' : 'Q12345'"
            :disabled="submitting"
            class="mt-2 w-full theme-input border theme-border-subtle rounded-lg theme-text px-4 py-3 theme-focus"
          />
        </label>
      </div>
    </template>

    <!-- Which role does a Wikipedia credit match? -->
    <template v-else-if="task.category === 'review_wikipedia_credit'">
      <div class="text-center space-y-2">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.wikipediaTitle") }}
        </h2>
        <p class="text-lg theme-text">
          {{
            $t("contribute.wikipediaEvidence", {
              actor: task.actor,
              character: task.sourceCharacterName,
            })
          }}
          <ContributionMediaTitle :media="task.media" />
        </p>
      </div>
      <fieldset class="space-y-2">
        <legend class="sr-only">{{ $t("contribute.wikipediaTitle") }}</legend>
        <label
          v-for="role in task.roles"
          :key="role.id"
          class="flex items-center gap-3 px-4 py-3 rounded-lg border theme-border-subtle theme-focus cursor-pointer"
          :class="
            roleChoice === role.id ? 'theme-selected theme-primary-border' : 'theme-surface-muted'
          "
        >
          <input
            v-model="roleChoice"
            type="radio"
            name="role"
            :value="role.id"
            :disabled="submitting"
          />
          {{ role.name }}
        </label>
        <label
          class="flex items-center gap-3 px-4 py-3 rounded-lg border theme-border-subtle cursor-pointer"
          :class="
            roleChoice === 'none' ? 'theme-selected theme-primary-border' : 'theme-surface-muted'
          "
        >
          <input
            v-model="roleChoice"
            type="radio"
            name="role"
            value="none"
            :disabled="submitting"
          />
          {{ $t("contribute.wikipediaNone") }}
        </label>
      </fieldset>
    </template>

    <!-- Is this credit correct? -->
    <template v-else-if="task.category === 'confirm_work_credit'">
      <div class="text-center space-y-3">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.workTitle") }}
        </h2>
        <p class="text-xl font-bold theme-text">
          {{ $t("contribute.workQuestion", { actor: fullName(task.actor), role: task.role }) }}
          <ContributionMediaTitle :media="task.media" />
        </p>
        <p class="text-sm theme-text-muted">
          {{ $t("contribute.dubbedIn", { language: languageLabel(task.language) }) }}
        </p>
      </div>
    </template>

    <!-- Same person? -->
    <template v-else-if="task.category === 'report_duplicate_actor'">
      <div class="text-center">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.duplicateTitle") }}
        </h2>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div
          v-for="actor in task.actors"
          :key="actor.id"
          class="rounded-xl border theme-border-subtle theme-surface-muted p-4 space-y-1"
        >
          <NuxtLink
            :to="localePath(`/voice-actor/${actor.id}`)"
            target="_blank"
            rel="noopener"
            class="font-bold theme-primary-text underline"
            >{{ fullName(actor) }}</NuxtLink
          >
          <p class="text-sm theme-text-muted">
            {{ $t("contribute.creditsCount", { count: actor.workCount }) }}
          </p>
          <p v-if="actor.nationality" class="text-sm theme-text-muted">{{ actor.nationality }}</p>
          <p v-if="actor.dateOfBirth" class="text-sm theme-text-muted">{{ actor.dateOfBirth }}</p>
          <p v-if="actor.tmdbId" class="text-sm theme-text-muted">TMDB {{ actor.tmdbId }}</p>
          <p v-if="actor.wikidataId" class="text-sm theme-text-muted">
            Wikidata {{ actor.wikidataId }}
          </p>
        </div>
      </div>
    </template>

    <!-- Is this the right profile for the id? -->
    <template v-else-if="task.category === 'confirm_external_id'">
      <div class="text-center space-y-3">
        <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
          {{ $t("contribute.confirmIdTitle") }}
        </h2>
        <p class="text-xl font-bold theme-text">
          {{
            $t("contribute.confirmIdQuestion", {
              source: task.field === "tmdb_id" ? "TMDB" : "Wikidata",
              value: task.value,
              found: task.foundName,
              actor: fullName(task.actor),
            })
          }}
        </p>
        <a
          :href="externalProfileUrl(task.field, task.value)"
          target="_blank"
          rel="noopener noreferrer"
          class="text-sm theme-primary-text underline"
          >{{ $t("contribute.confirmIdOpen") }}</a
        >
      </div>
    </template>

    <p v-if="error" role="alert" class="theme-status-danger-text">{{ error }}</p>

    <div class="flex flex-wrap items-center gap-4 pt-4 border-t theme-border-subtle">
      <button
        type="button"
        data-test="skip-task"
        class="flex-1 min-h-11 py-3 px-4 theme-surface-muted theme-hover-surface-muted border theme-border-subtle theme-text rounded-xl font-medium transition-colors theme-focus"
        :disabled="submitting"
        @click="emit('skip')"
      >
        {{ $t("contribute.skipTask") }}
      </button>
      <template v-if="isVote">
        <button
          type="button"
          data-test="answer-negative"
          class="flex-1 min-h-11 py-3 px-4 theme-surface-muted theme-hover-surface-muted border theme-border-subtle theme-text rounded-xl font-medium transition-colors theme-focus"
          :disabled="submitting"
          @click="
            emit('answer', {
              answer: task.category === 'report_duplicate_actor' ? 'different' : 'no',
            })
          "
        >
          {{
            task.category === "report_duplicate_actor"
              ? $t("contribute.duplicateDifferent")
              : $t("contribute.no")
          }}
        </button>
        <button
          type="button"
          data-test="answer-positive"
          class="flex-1 min-h-11 py-3 px-4 theme-primary-bg theme-hover-primary-bg rounded-xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-color-focus)]"
          :disabled="submitting"
          @click="
            emit('answer', { answer: task.category === 'report_duplicate_actor' ? 'same' : 'yes' })
          "
        >
          {{
            task.category === "report_duplicate_actor"
              ? $t("contribute.duplicateSame")
              : $t("contribute.yes")
          }}
        </button>
      </template>
      <button
        v-else
        type="button"
        data-test="submit-answer"
        class="flex-1 min-h-11 py-3 px-4 theme-primary-bg theme-hover-primary-bg rounded-xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-color-focus)]"
        :disabled="!pendingAnswer || submitting"
        @click="pendingAnswer && emit('answer', pendingAnswer)"
      >
        {{ submitting ? $t("contribute.submitting") : $t("contribute.submitAndEarnPoints") }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { refDebounced } from "@vueuse/core";
import ContributionMediaTitle from "./ContributionMediaTitle.vue";
import { useAdminLookups, type AdminLookupOption } from "../../composables/useAdminLookups";
import { useDubbingLanguageLabel } from "../../composables/useDubbingLanguageLabel";
import type { ContributionAnswer } from "../../composables/useContribute";
import type { AnswerTask } from "../../utils/contribution-tasks";

const props = defineProps<{ task: AnswerTask; submitting: boolean; error: string | null }>();
const emit = defineEmits<{ answer: [answer: ContributionAnswer]; skip: [] }>();

const localePath = useLocalePath();
const { locale } = useI18n();
const languageLabel = useDubbingLanguageLabel();
const { searchStudios } = useAdminLookups();

const isVote = computed(
  () =>
    props.task.category === "confirm_work_credit" ||
    props.task.category === "report_duplicate_actor" ||
    props.task.category === "confirm_external_id",
);

const fullName = (person: { firstname: string; lastname: string }): string =>
  `${person.firstname} ${person.lastname}`.trim();

const externalProfileUrl = (field: "tmdb_id" | "wikidata_id", value: string): string =>
  field === "tmdb_id"
    ? `https://www.themoviedb.org/person/${encodeURIComponent(value)}`
    : `https://www.wikidata.org/wiki/${encodeURIComponent(value)}`;

// ----- studio choice -----
const studioQuery = ref("");
const debouncedStudioQuery = refDebounced(studioQuery, 250);
const studios = ref<AdminLookupOption[]>([]);
const studioChoice = ref<{ id?: number; name: string } | null>(null);
const trimmedStudioQuery = computed(() => studioQuery.value.trim());
const canCreateStudio = computed(
  () =>
    trimmedStudioQuery.value.length > 0 &&
    !studios.value.some(
      (studio) => studio.name.trim().toLowerCase() === trimmedStudioQuery.value.toLowerCase(),
    ),
);
let studioSearch = 0;
watch(
  debouncedStudioQuery,
  async (query) => {
    const current = ++studioSearch;
    try {
      const options = await searchStudios(query.trim(), { studiosOnly: true });
      if (current === studioSearch) studios.value = options;
    } catch {
      if (current === studioSearch) studios.value = [];
    }
  },
  { immediate: true },
);

// ----- other single answers -----
const localizedName = ref("");
const externalField = ref<"tmdb_id" | "wikidata_id">("tmdb_id");
const externalValue = ref("");
const roleChoice = ref<string | null>(null);

const pendingAnswer = computed<ContributionAnswer | null>(() => {
  switch (props.task.category) {
    case "assign_project_studio": {
      const choice = studioChoice.value;
      if (!choice) return null;
      return choice.id !== undefined ? { studio_id: choice.id } : { studio_name: choice.name };
    }
    case "localize_character": {
      const name = localizedName.value.trim();
      return name ? { language: locale.value.slice(0, 2).toLowerCase(), name } : null;
    }
    case "match_external_id": {
      const value = externalValue.value.trim();
      return value ? { field: externalField.value, value } : null;
    }
    case "review_wikipedia_credit":
      return roleChoice.value ? { answer: roleChoice.value } : null;
    default:
      return null;
  }
});
</script>
