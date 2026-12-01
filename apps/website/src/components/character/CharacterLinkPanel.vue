<template>
  <section
    v-if="isAdmin"
    class="theme-border theme-surface-muted rounded-xl border p-4 sm:p-5"
    :aria-labelledby="headingId"
  >
    <h2 :id="headingId" class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
      {{ $t("characterIdentity.linkTitle") }}
    </h2>

    <div v-if="globalCharacter" class="mt-3 flex flex-wrap items-center gap-3">
      <NuxtLink
        :to="localePath(`/characters/${globalCharacter.id}`)"
        class="font-semibold theme-primary-text hover:underline"
      >
        {{ globalCharacter.name }}
      </NuxtLink>
      <button
        type="button"
        class="theme-border theme-hover-surface-muted min-h-11 rounded-lg border px-4 py-2 text-sm theme-text disabled:opacity-50"
        :disabled="isBusy"
        @click="unlink"
      >
        {{ $t("characterIdentity.unlink") }}
      </button>
      <button
        type="button"
        class="theme-border theme-hover-surface-muted min-h-11 rounded-lg border px-4 py-2 text-sm theme-text disabled:opacity-50"
        :disabled="isBusy"
        @click="isChanging = !isChanging"
      >
        {{ $t("characterIdentity.change") }}
      </button>
    </div>
    <p v-else class="mt-3 text-sm theme-text-secondary">
      {{ $t("characterIdentity.notLinked") }}
    </p>

    <div v-if="!globalCharacter || isChanging" class="mt-4">
      <label class="block text-sm font-medium theme-text" :for="searchId">
        {{ $t("characterIdentity.searchLabel") }}
      </label>
      <input
        :id="searchId"
        v-model="query"
        type="search"
        autocomplete="off"
        class="theme-border theme-input theme-placeholder mt-2 min-h-11 w-full rounded-lg border px-3 py-2 text-sm theme-text"
        :placeholder="$t('characterIdentity.searchPlaceholder')"
      />
      <p v-if="searchFailed" role="alert" class="mt-2 text-sm theme-status-danger-text">
        {{ $t("characterIdentity.searchError") }}
      </p>
      <ul v-else-if="results.length > 0" class="mt-2 space-y-1">
        <li v-for="result in results" :key="result.id">
          <button
            type="button"
            class="theme-hover-surface-muted flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm theme-text disabled:opacity-50"
            :disabled="isBusy"
            @click="link(result.id)"
          >
            <span class="min-w-0 break-words">{{ result.name }}</span>
            <span class="shrink-0 theme-text-muted">
              {{ $t("characterIdentity.roleCount", { count: result.roleCount }) }}
            </span>
          </button>
        </li>
      </ul>
      <p v-else-if="searched" class="mt-2 text-sm theme-text-muted" role="status">
        {{ $t("characterIdentity.noResults") }}
      </p>
      <button
        v-if="!globalCharacter"
        type="button"
        class="theme-primary-bg mt-3 min-h-11 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
        :disabled="isBusy"
        @click="createAndLink"
      >
        {{ $t("characterIdentity.createAndLink", { name: roleName }) }}
      </button>
    </div>

    <p v-if="errorMessage" role="alert" class="mt-3 text-sm theme-status-danger-text">
      {{ errorMessage }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { refDebounced } from "@vueuse/core";
import { useCharacterIdentity } from "~/composables/useCharacterIdentity";
import type { CharacterSearchResult, RoleKind } from "~/composables/useCharacterIdentity";
import { useClientUser } from "~/composables/useClientUser";
import { getDubbingProjectSaveErrorMessage } from "~/utils/dubbing-project-save";

const props = withDefaults(
  defineProps<{
    /** Which medium's role table the role comes from. */
    roleKind?: RoleKind;
    roleId: string;
    roleName: string;
    updatedAt: string;
    globalCharacter: { id: string; name: string } | null;
  }>(),
  { roleKind: "game" },
);
const emit = defineEmits<{ changed: [] }>();

const { isAdmin } = useClientUser();
const { locale } = useI18n();
const localePath = useLocalePath();
const { searchCharacters, linkRole, createCharacterForRole } = useCharacterIdentity();

const headingId = useId();
const searchId = useId();
const query = ref("");
const debouncedQuery = refDebounced(query, 250);
const results = ref<readonly CharacterSearchResult[]>([]);
const searched = ref(false);
const searchFailed = ref(false);
const isChanging = ref(false);
const isBusy = ref(false);
const errorMessage = ref("");

// Only the newest search may change what is shown, whether it succeeds or fails.
let latestSearch = 0;

watch(debouncedQuery, async (text) => {
  const trimmed = text.trim();
  const search = ++latestSearch;
  searchFailed.value = false;
  if (trimmed.length < 2) {
    results.value = [];
    searched.value = false;
    return;
  }
  try {
    const found = await searchCharacters(trimmed, locale.value);
    if (search === latestSearch) {
      results.value = found;
      searched.value = true;
    }
  } catch {
    if (search === latestSearch) {
      results.value = [];
      searchFailed.value = true;
    }
  }
});

async function run(action: () => Promise<unknown>) {
  isBusy.value = true;
  errorMessage.value = "";
  try {
    await action();
    isChanging.value = false;
    query.value = "";
    results.value = [];
    searched.value = false;
    emit("changed");
  } catch (error) {
    errorMessage.value = getDubbingProjectSaveErrorMessage(error);
  } finally {
    isBusy.value = false;
  }
}

const role = () => ({ id: props.roleId, updatedAt: props.updatedAt });
const link = (characterId: string) => run(() => linkRole(role(), characterId, props.roleKind));
const unlink = () => run(() => linkRole(role(), null, props.roleKind));
const createAndLink = () => run(() => createCharacterForRole(role(), null, props.roleKind));
</script>
