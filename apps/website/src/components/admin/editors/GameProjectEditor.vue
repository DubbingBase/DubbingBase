<template>
  <AdminProjectEditorLayout
    v-model:section="section"
    v-model:language="dubbingLanguage"
    :title="mediaTitle || $t('projectEditor.createGameProject')"
    :eyebrow="
      isEditMode ? $t('projectEditor.editGameProject') : $t('projectEditor.createGameProject')
    "
    :poster-url="posterUrl"
    :back-to="igdbGameId ? localePath(`/game/${igdbGameId}`) : localePath('/')"
    :back-label="igdbGameId ? $t('projectEditor.backToGame') : $t('projectEditor.backHome')"
    :chips="heroChips"
    :projects-base-path="igdbGameId ? `/game/${igdbGameId}` : null"
    :projects="gameDubbingProjects"
    :project-id-param="projectIdParam"
    :language-label="getDisplayLanguage"
    form-id="game-project-form"
    :save-label="$t('projectEditor.saveGameProject')"
    :form="form"
    :is-loading="isLoading"
    :load-error="loadError"
    :cast-count="castRows.length"
    @submit="saveGameProject"
  >
    <template #cast>
      <div class="space-y-4">
        <!-- One order per game, shared by every language; saved on its own, not with the project. -->
        <AdminGameCastOrderCard
          v-if="igdbGameId && !trustedEditor"
          :game-id="igdbGameId"
          :characters="castOrderCatalog"
          :project-character-ids="projectCharacterIds"
          @saved="castRanks = $event"
          @registered="reloadGameCharacterOptions"
        />
        <AdminProjectCastWorkspace
          v-model:selected-key="selectedCastKey"
          :rows="castView"
          :show-original-actor="false"
          @add="addCastRow"
          @remove="removeCastRow"
        >
          <template #detail>
            <div v-if="selectedRow" :key="selectedRow.key" class="space-y-5">
              <AdminFormField :label="$t('projectEditor.character')">
                <AdminAsyncAutocomplete
                  v-model="selectedRow.character_ref"
                  @update:model-value="
                    (val: string | number | null) => handleCharacterSelect(selectedRow!, val)
                  "
                  :options="initialCharacterOptions"
                  :search-fn="searchCharacters"
                  :placeholder="$t('projectEditor.searchGameCharacter')"
                  :allow-create="true"
                  :display-fn="
                    (id: string | number) => getCharacterName(id) || selectedRow!.character_name
                  "
                  @create="(query: string) => handleCharacterCreate(selectedRow!, query)"
                >
                  <template #leading>
                    <AdminCastAvatar
                      size="xs"
                      :name="
                        selectedRow.character_name || getCharacterName(selectedRow.character_ref)
                      "
                      :src="characterImageById(selectedRow.character_ref)"
                    />
                  </template>
                  <template #option="{ option }">
                    <span class="flex items-center gap-2">
                      <AdminCastAvatar
                        size="sm"
                        :name="option.name"
                        :src="igdbImageUrl(option.mug_shot)"
                      />{{ option.name }}
                    </span>
                  </template>
                </AdminAsyncAutocomplete>
                <button
                  type="button"
                  class="text-xs theme-text-muted underline-offset-2 hover:underline"
                  @click="handleCharacterFreeText(selectedRow!)"
                >
                  {{ $t("projectEditor.gameFreeTextRole") }}
                </button>
                <p
                  v-if="characterCatalogStatus === 'unavailable'"
                  role="status"
                  class="text-xs theme-status-warning-text"
                >
                  {{ $t("projectEditor.gameCharactersUnavailable") }}
                </p>
                <p
                  v-else-if="providerCharacterCount === 0"
                  role="status"
                  class="text-xs theme-text-muted"
                >
                  {{ $t("projectEditor.gameNoProviderCharacters") }}
                </p>
                <div
                  v-if="getLocalCharacter(selectedRow!)"
                  class="mt-2 space-y-2 rounded-lg border theme-border theme-surface-muted p-3"
                >
                  <div
                    v-for="candidate in getIgdbCandidates(selectedRow!)"
                    :key="candidate.id"
                    class="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span class="theme-text-secondary">
                      {{ $t("projectEditor.gamePossibleMatch", { name: candidate.name }) }}
                    </span>
                    <button
                      type="button"
                      class="theme-status-info-text underline-offset-2 hover:underline disabled:opacity-50"
                      :disabled="isUpdatingCharacterReferences"
                      @click="
                        updateGameCharacterReferences(selectedRow!, {
                          igdb_character_id: candidate.igdb_character_id,
                        })
                      "
                    >
                      {{ $t("projectEditor.gameConfirmLink") }}
                    </button>
                  </div>
                  <div class="flex flex-wrap items-end gap-2">
                    <label class="min-w-48 flex-1 text-xs theme-text-secondary">
                      {{ $t("projectEditor.gameWikidataQid") }}
                      <input
                        :value="getWikidataDraft(selectedRow!)"
                        type="text"
                        inputmode="text"
                        placeholder="Q12345"
                        class="mt-1 w-full rounded-lg border theme-border theme-input px-2 py-1.5"
                        @input="setWikidataDraft(selectedRow!, $event)"
                      />
                    </label>
                    <button
                      type="button"
                      class="theme-status-info-text underline-offset-2 hover:underline disabled:opacity-50"
                      :disabled="isUpdatingCharacterReferences"
                      @click="saveWikidataReference(selectedRow!)"
                    >
                      {{ $t("projectEditor.gameSaveQid") }}
                    </button>
                    <button
                      v-if="getLocalCharacter(selectedRow!)?.igdb_character_id"
                      type="button"
                      class="theme-status-danger-text underline-offset-2 hover:underline disabled:opacity-50"
                      :disabled="isUpdatingCharacterReferences"
                      @click="
                        updateGameCharacterReferences(selectedRow!, {
                          igdb_character_id: null,
                        })
                      "
                    >
                      {{ $t("projectEditor.gameUnlinkIgdb") }}
                    </button>
                  </div>
                </div>
              </AdminFormField>

              <AdminCastVoiceActorField
                v-model="selectedRow.voice_actor_id"
                :options="initialVoiceActorOptions"
                :lookups="lookups"
                @create="
                  (query: string) =>
                    openCreateVaDialog(query, (id: number) => (selectedRow!.voice_actor_id = id))
                "
              />
              <AdminCastPerformanceField v-model="selectedRow.performance" />
              <AdminCastNote v-model:note="selectedRow.note" />
            </div>
          </template>
        </AdminProjectCastWorkspace>
      </div>
    </template>

    <template #overview>
      <AdminFormCard
        :title="$t('admin.movieEditor.mediaInfo')"
        :description="$t('projectEditor.igdbLinked')"
      >
        <div class="grid grid-cols-1 gap-5 md:grid-cols-2">
          <AdminTextField
            v-model="contentId"
            id="game-project-igdb-id"
            type="number"
            required
            :disabled="!!igdbGameId"
            :label="$t('projectEditor.igdbGameId')"
          />
          <AdminTextField
            v-model="mediaTitle"
            id="game-project-title"
            required
            readonly
            :label="$t('admin.movieEditor.mediaTitle')"
          />
        </div>
      </AdminFormCard>
    </template>

    <template #settings>
      <AdminProjectSettingsCard
        v-model:language="dubbingLanguage"
        v-model:status="status"
        id-prefix="game-project"
      />
    </template>

    <template #crew>
      <AdminProjectCrewCard
        v-model:studio-id="selectedStudioId"
        v-model:other-companies="otherCompanies"
        :title="$t('admin.movieEditor.technicalDubbingTeam')"
        :description="$t('admin.movieEditor.crewAttributes')"
        :studio-label="$t('details.dubbingStudio')"
        :fields="crewState.fields.value"
        :crew="crewState.values.value"
        :studio-options="initialStudioOptions"
        :voice-actor-options="initialVoiceActorOptions"
        :lookups="lookups"
        @update:crew="crewState.set"
        @create-studio="openCreateStudioDialog"
        @create-voice-actor="openCreateVaDialog"
      />
    </template>

    <!-- Inline Create Studio Dialog -->
    <AdminCreateStudioDialog
      v-model:open="isCreateStudioOpen"
      :initial-name="newStudioName"
      :create="lookups.createStudio"
      @created="onStudioCreated"
    />

    <!-- Inline Create Voice Actor Dialog -->
    <AdminCreateVoiceActorDialog
      v-model:open="isCreateVaOpen"
      :initial-query="newVaQuery"
      @created="onVoiceActorCreated"
    />

    <AdminEditorToast :toast="toast" />
  </AdminProjectEditorLayout>
</template>

<script setup lang="ts">
import {
  otherCompanyRows,
  projectCompaniesPayload,
  type ProjectCompanyRow,
} from "~/utils/project-companies";
import { MEDIA_EMBED, mediaRefFromEmbed, validateDubbingLanguage } from "@app/shared-logic";
import { ref, onMounted, computed, nextTick, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  EDITOR_CREDIT_SELECT,
  createDubbingProjectSaveClient,
  createRequestId,
  createStableRequestIdFactory,
  getDubbingProjectSaveErrorMessage,
  getEditableDubbingProjectStatus,
  type DubbingProjectStatus,
  serializeGameProjectCastRows,
  type GameProjectCastEditorRow,
  type GameProjectCastRemoval,
  type DubbingProjectSaveResponse,
} from "~/utils/dubbing-project-save";
import { useAdminLookups, type AdminLookupOption } from "~/composables/useAdminLookups";
import type { Tables } from "@app/supabase/types";
import type {
  EditorProjectCrew,
  EditorProjectRecord,
  EditorProjectWork,
} from "~/utils/admin-project-editor-types";
import { useFullCrewState } from "~/composables/useFullCrewState";
import type { EditorSection } from "~/components/admin/ProjectEditorLayout.vue";
import type { CastWorkspaceRow } from "~/utils/cast-workspace";
import { useDisplayLanguage } from "~/composables/useDisplayLanguage";
import { useEditorToast } from "~/composables/useEditorToast";
import { createEditorRowKey, useEditorFormState } from "~/composables/useEditorFormState";
import { useMediaImage } from "~/composables/useMediaImage";
import { sortRowsByCastRank } from "~/utils/game-cast-order";
import type { CastOrderCatalogCharacter } from "~/components/admin/GameCastOrderCard.vue";

const mediaImage = useMediaImage();

const supabase = useSupabaseClient();
const { fetchProjectTabs } = useDubbingProjectTabs();
const saveDubbingProject = createDubbingProjectSaveClient((body) =>
  $fetch<DubbingProjectSaveResponse>("/api/save-dubbing-project", {
    method: "POST",
    body,
  }),
);
const characterReferenceRequestIds = createStableRequestIdFactory();
const voiceActorCreateRequestIds = createStableRequestIdFactory();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();

const gameIdParam = Array.isArray(route.params.gameId)
  ? route.params.gameId[0]
  : route.params.gameId;
const projectIdParam = Array.isArray(route.params.projectId)
  ? route.params.projectId[0]
  : route.params.projectId;

const isEditMode = computed(() => !!projectIdParam && projectIdParam !== "new");
const igdbGameId = computed(() =>
  gameIdParam && gameIdParam !== "new" ? Number(gameIdParam) : null,
);

const gameDubbingProjects = ref<GameProjectTab[]>([]);

// Form state
const contentId = ref<number | null>(null);
const mediaTitle = ref("");
const contentType = ref("video_game");
const dubbingLanguage = ref("");
const posterUrl = ref("");
const status = ref<DubbingProjectStatus>("validated");
const selectedStudioId = ref<number | null>(null);
const otherCompanies = ref<ProjectCompanyRow[]>([]);
const projectUpdatedAt = ref<string | null>(null);

// Crew state
const crewState = useFullCrewState(t);

// Autocomplete State: each autocomplete owns its search results; labels are cached by id.
const lookups = useAdminLookups();
const initialStudioOptions = ref<SelectOption[]>([]);
const initialVoiceActorOptions = ref<SelectOption[]>([]);

// Dialog State
const isCreateStudioOpen = ref(false);
const newStudioName = ref("");
const isCreateVaOpen = ref(false);
const newVaQuery = ref("");
let pendingStudioSelect: ((id: number) => void) | null = null;
let pendingVaSelect: ((id: number) => void) | null = null;

// Cast Rows
type CastRow = GameProjectCastEditorRow;
const castRows = ref<CastRow[]>([]);
const removedCastRows = ref<GameProjectCastRemoval[]>([]);

type SelectOption = AdminLookupOption;
type GameProjectTab = {
  id: number;
  language: string | null;
  studio_id: number | null;
  studios: { name: string | null } | null;
};
type GameProjectCrew = EditorProjectCrew;
type GameProjectWork = Omit<EditorProjectWork, "voice_actors"> &
  Pick<Tables<"work">, "game_character_id"> & {
    voice_actors: Pick<Tables<"voice_actors">, "firstname" | "lastname" | "profile_picture"> | null;
  };
type GameProjectRecord = Omit<EditorProjectRecord, "work"> & { work: GameProjectWork[] };
type GameApiResponse = {
  game: { name: string; cover?: { image_id?: string; url?: string | null } | null } | null;
  characters: GameCharacterApiRow[];
  character_catalog_status: "available" | "unavailable";
};
type GameEditorData = {
  igdbData: GameApiResponse | null;
  projects: GameProjectTab[];
  project: GameProjectRecord | null;
  studioName: string | null;
  crew: GameProjectCrew[];
  works: GameProjectWork[];
  initialStudios: SelectOption[];
  initialVoiceActors: SelectOption[];
};

type GameCharacterOption = {
  id: number | string;
  name: string;
  game_character_id: string | null;
  igdb_character_id: number | null;
  wikidata_qid: string | null;
  identity_source: "igdb" | "local" | "draft";
  local_name: string | null;
  local_updated_at: string | null;
  igdb_candidate_ids: number[];
  /** Position in the game's cast order (registered characters only); null when unranked. */
  cast_rank?: number | null;
  mug_shot?: { image_id: string; url?: string } | null;
};

type GameCharacterApiRow = Omit<GameCharacterOption, "id"> & {
  id: number | null;
  stable_id: string;
  identity_source: "igdb" | "local";
};

const { toast, showToast } = useEditorToast();

const getDisplayLanguage = useDisplayLanguage();

const isUpdatingCharacterReferences = ref(false);
const wikidataDrafts = ref<Record<string, string>>({});
const draftCharacters = ref<Record<string, string>>({});
const isLoading = ref(true);
const loadError = ref<string | null>(null);

const form = useEditorFormState({
  snapshot: () => ({
    contentId: contentId.value,
    dubbingLanguage: dubbingLanguage.value,
    status: status.value,
    selectedStudioId: selectedStudioId.value,
    otherCompanies: otherCompanies.value,
    crew: crewState.snapshot(),
    castRows: castRows.value,
    removedCastRows: removedCastRows.value,
    draftCharacters: draftCharacters.value,
  }),
  restore: (saved) => {
    contentId.value = saved.contentId;
    dubbingLanguage.value = saved.dubbingLanguage;
    status.value = saved.status;
    selectedStudioId.value = saved.selectedStudioId;
    otherCompanies.value = saved.otherCompanies;
    crewState.restore(saved.crew);
    castRows.value = saved.castRows;
    removedCastRows.value = saved.removedCastRows;
    draftCharacters.value = saved.draftCharacters;
  },
});
// Workspace presentation state
const section = ref<EditorSection>("cast");
const heroChips = computed(() =>
  [
    dubbingLanguage.value ? getDisplayLanguage(dubbingLanguage.value) : "",
    selectedStudioId.value ? lookups.studioLabel(selectedStudioId.value) : "",
    t(`admin.movieEditor.${status.value}`),
  ].filter((chip) => chip.length > 0),
);
const selectedCastKey = ref<string | null>(null);
const selectedRow = computed(
  () => castRows.value.find((row) => row.key === selectedCastKey.value) ?? null,
);

const addCastRow = () => {
  const key = createEditorRowKey();
  selectedCastKey.value = key;
  section.value = "cast";
  castRows.value.push({
    key,
    character_ref: null,
    game_character_id: null,
    character_name: "",
    voice_actor_id: null,
    performance: "dialogues",
    note: "",
  });
};
const removeCastRow = (key: string) => {
  const row = castRows.value.find((entry) => entry.key === key);
  if (row?.id !== undefined) {
    if (row.expected === undefined || row.expectedUpdatedAt === undefined) {
      showToast(t("common.error"), "error");
      return;
    }
    removedCastRows.value.push({
      id: row.id,
      expected_updated_at: row.expectedUpdatedAt,
      expected: row.expected,
      remove: true,
    });
  }
  castRows.value = castRows.value.filter((row) => row.key !== key);
  if (selectedCastKey.value === key) selectedCastKey.value = null;
};

const igdbCharacters = ref<GameCharacterOption[]>([]);
const characterOptions = computed<GameCharacterOption[]>(() => [
  ...Object.entries(draftCharacters.value).map(([id, name]): GameCharacterOption => ({
    id: `draft_game_character:${id}`,
    name,
    game_character_id: id,
    igdb_character_id: null,
    wikidata_qid: null,
    identity_source: "draft",
    local_name: null,
    local_updated_at: null,
    igdb_candidate_ids: [],
  })),
  ...igdbCharacters.value,
]);
const initialCharacterOptions = computed(() => characterOptions.value.slice(0, 50));
const characterCatalogStatus = ref<"available" | "unavailable">("available");
const providerCharacterCount = computed(
  () => igdbCharacters.value.filter((character) => character.identity_source === "igdb").length,
);
let lastCharacterQuery = "";

const searchCharacters = (query: string) => {
  lastCharacterQuery = query;
  if (!query) return initialCharacterOptions.value;
  return characterOptions.value
    .filter((c) => c.name.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 50);
};

const getCharacterName = (id: number | string | null) => {
  if (!id) return "";
  const char = characterOptions.value.find((c) => c.id === id);
  return char ? char.name : "";
};

const handleCharacterSelect = (row: CastRow, val: number | string | null) => {
  if (val === null) {
    row.character_ref = null;
    row.game_character_id = null;
    row.character_name = "";
    return;
  }
  const char = characterOptions.value.find((c) => c.id === val);
  if (char?.identity_source === "igdb") {
    // A provider character is only a suggestion until it is registered for this game. Reuse the
    // local character that already carries or matches it, or a draft of the same name in this
    // session, so one provider character never becomes two local characters.
    const local = characterOptions.value.find(
      (candidate) =>
        candidate.identity_source === "local" &&
        char.igdb_character_id !== null &&
        (candidate.igdb_character_id === char.igdb_character_id ||
          candidate.igdb_candidate_ids.includes(char.igdb_character_id)),
    );
    const draft = characterOptions.value.find(
      (candidate) =>
        candidate.identity_source === "draft" &&
        candidate.name.trim().toLowerCase() === char.name.trim().toLowerCase(),
    );
    const existing = local ?? draft;
    if (existing) {
      handleCharacterSelect(row, existing.id);
      return;
    }
    handleCharacterCreate(row, char.name);
    return;
  }
  if (char) {
    row.character_ref = char.id;
    row.game_character_id = char.game_character_id;
    row.character_name = char.local_name || char.name;
  }
};

const handleCharacterFreeText = (row: CastRow) => {
  const name = lastCharacterQuery.trim() || row.character_name.trim();
  if (!name) {
    showToast(t("projectEditor.gameEnterRoleName"), "error");
    return;
  }
  row.character_ref = `custom_${name}`;
  row.game_character_id = null;
  row.character_name = name;
  lastCharacterQuery = "";
};

const handleCharacterCreate = (row: CastRow, query: string) => {
  const gameId = contentId.value ?? igdbGameId.value;
  const name = query.trim();
  if (!gameId || !name) return;
  if (name.length > 300) {
    showToast(t("projectEditor.gameCharacterNameTooLong"), "error");
    return;
  }
  const id = createRequestId();
  draftCharacters.value[id] = name;
  handleCharacterSelect(row, `draft_game_character:${id}`);
};

const getLocalCharacter = (row: CastRow) =>
  row.game_character_id
    ? (igdbCharacters.value.find(
        (character) => character.game_character_id === row.game_character_id,
      ) ?? null)
    : null;

const getIgdbCandidates = (row: CastRow) => {
  const local = getLocalCharacter(row);
  if (!local) return [];
  return local.igdb_candidate_ids.flatMap((id: number) => {
    const candidate = igdbCharacters.value.find(
      (character) => character.identity_source === "igdb" && character.igdb_character_id === id,
    );
    return candidate ? [candidate] : [];
  });
};

const getWikidataDraft = (row: CastRow) => {
  if (!row.game_character_id) return "";
  return wikidataDrafts.value[row.game_character_id] ?? getLocalCharacter(row)?.wikidata_qid ?? "";
};

const setWikidataDraft = (row: CastRow, event: Event) => {
  if (!row.game_character_id || !(event.target instanceof HTMLInputElement)) return;
  wikidataDrafts.value[row.game_character_id] = event.target.value;
};

const gameEditorFetch = useRequestFetch();

const reloadGameCharacterOptions = async () => {
  const gameId = contentId.value ?? igdbGameId.value;
  if (!gameId) return;
  const data = await gameEditorFetch<{
    characters: GameCharacterApiRow[];
    character_catalog_status: "available" | "unavailable";
  }>(`/api/game/${gameId}`, { query: { projection: "editor" } });
  characterCatalogStatus.value = data.character_catalog_status;
  igdbCharacters.value = data.characters.map((character) => ({
    ...character,
    id: character.stable_id ?? `igdb_character:${character.id}`,
  }));
};

const updateGameCharacterReferences = async (
  row: CastRow,
  references: {
    igdb_character_id?: number | null;
    wikidata_qid?: string | null;
  },
) => {
  const local = getLocalCharacter(row);
  if (!local || !local.local_updated_at || !row.game_character_id) return;
  const payload = {
    game_character_id: row.game_character_id,
    expected_updated_at: local.local_updated_at,
    ...references,
  };
  isUpdatingCharacterReferences.value = true;
  try {
    await $fetch(`/api/game-characters/${row.game_character_id}`, {
      method: "PUT",
      body: {
        request_id: characterReferenceRequestIds.forPayload(payload),
        expected_updated_at: payload.expected_updated_at,
        ...references,
      },
    });
    characterReferenceRequestIds.clear();
    await reloadGameCharacterOptions();
    showToast(t("projectEditor.gameReferenceUpdated"), "success");
  } catch (error) {
    showToast(getDubbingProjectSaveErrorMessage(error), "error");
  } finally {
    isUpdatingCharacterReferences.value = false;
  }
};

const saveWikidataReference = async (row: CastRow) => {
  const qid = getWikidataDraft(row).trim();
  if (qid && !/^Q[1-9][0-9]*$/.test(qid)) {
    showToast(t("projectEditor.gameInvalidQid"), "error");
    return;
  }
  await updateGameCharacterReferences(row, { wikidata_qid: qid || null });
};

const igdbImageUrl = (image: GameCharacterOption["mug_shot"]): string | null =>
  mediaImage(image?.image_id || image?.url, { igdbSize: "thumb" }) ?? null;
const characterImageById = (id: number | string | null): string | null =>
  igdbImageUrl(igdbCharacters.value.find((character) => character.id === id)?.mug_shot);
// Positions in the game's cast order, by game character; refreshed when the order is saved.
const castRanks = ref<Record<string, number>>({});
const castOrderCatalog = computed<CastOrderCatalogCharacter[]>(() => {
  const local = igdbCharacters.value.filter((character) => character.game_character_id !== null);
  const localNames = new Set(
    local.map((character) => (character.local_name ?? character.name).trim().toLowerCase()),
  );
  const localIgdbIds = new Set(
    local.flatMap((character) => [
      ...(character.igdb_character_id === null ? [] : [character.igdb_character_id]),
      ...character.igdb_candidate_ids,
    ]),
  );
  return [
    ...local.map((character) => ({
      key: String(character.id),
      name: character.local_name ?? character.name,
      gameCharacterId: character.game_character_id,
    })),
    // IGDB-only characters, unless a registered character already stands for them.
    ...igdbCharacters.value
      .filter(
        (character) =>
          character.identity_source === "igdb" &&
          !localNames.has(character.name.trim().toLowerCase()) &&
          (character.igdb_character_id === null || !localIgdbIds.has(character.igdb_character_id)),
      )
      .map((character) => ({
        key: String(character.id),
        name: character.name,
        gameCharacterId: null,
      })),
  ];
});
const projectCharacterIds = computed(() => [
  ...new Set(
    castRows.value.flatMap((row) =>
      row.game_character_id && !Object.hasOwn(draftCharacters.value, row.game_character_id)
        ? [row.game_character_id]
        : [],
    ),
  ),
]);

const { trustedEditor } = useClientUser();
const castView = computed<CastWorkspaceRow[]>(() =>
  castRows.value.map((row) => ({
    key: row.key,
    persisted: row.id !== undefined,
    characterName: row.character_name || getCharacterName(row.character_ref),
    characterImage: characterImageById(row.character_ref),
    originalActorName: "",
    originalActorImage: null,
    voiceActorName: row.voice_actor_id ? lookups.voiceActorLabel(row.voice_actor_id) : "",
    voiceActorImage: lookups.voiceActorImage(row.voice_actor_id),
    assigned: row.voice_actor_id !== null,
    performance: row.performance,
    ...(row.game_character_id && castRanks.value[row.game_character_id] !== undefined
      ? { castRank: castRanks.value[row.game_character_id] }
      : {}),
  })),
);

// Inline Creation
const openCreateStudioDialog = (query: string, callback?: (id: number) => void) => {
  newStudioName.value = query;
  pendingStudioSelect = callback || null;
  isCreateStudioOpen.value = true;
};

const onStudioCreated = (studio: AdminLookupOption) => {
  pendingStudioSelect?.(studio.id);
  pendingStudioSelect = null;
  showToast(
    t("projectEditor.toastCreated", { name: studio.name }),
    "success",
    `/studio/${studio.id}`,
  );
};

const openCreateVaDialog = (query: string, callback?: (id: number) => void) => {
  newVaQuery.value = query;
  pendingVaSelect = callback || null;
  isCreateVaOpen.value = true;
};

const onVoiceActorCreated = (voiceActor: AdminLookupOption) => {
  lookups.rememberVoiceActor(voiceActor.id, voiceActor.name);
  pendingVaSelect?.(voiceActor.id);
  pendingVaSelect = null;
  showToast(t("projectEditor.toastCreated", { name: voiceActor.name }), "success");
};

const saveGameProject = async () => {
  if (!contentId.value) return showToast(t("projectEditor.igdbIdRequired"), "error");
  if (!dubbingLanguage.value) {
    // The language field lives in Settings; take the user there so the error is actionable.
    section.value = "settings";
    return showToast(t("projectEditor.languageRequired"), "error");
  }
  form.beginSave();
  try {
    let projectId = isEditMode.value ? Number(projectIdParam) : null;
    const crew = crewState.toSaveRows();

    const cast = serializeGameProjectCastRows(castRows.value);
    const usedCharacterIds = new Set(cast.map((row) => row.game_character_id));
    const usedDrafts = Object.entries(draftCharacters.value).filter(([id]) =>
      usedCharacterIds.has(id),
    );

    const result = await saveDubbingProject({
      project_id: projectId,
      expected_updated_at: projectId === null ? null : projectUpdatedAt.value,
      project: {
        content_id: contentId.value,
        content_type: "video_game",
        language: validateDubbingLanguage(dubbingLanguage.value),
        studio_id: selectedStudioId.value,
        companies: projectCompaniesPayload(selectedStudioId.value, otherCompanies.value),
        status: status.value,
      },
      crew,
      cast: [...cast, ...removedCastRows.value],
      ...(usedDrafts.length > 0 ? { new_game_characters: Object.fromEntries(usedDrafts) } : {}),
    });
    projectId = result.projectId;
    projectUpdatedAt.value = result.updatedAt;

    if (isEditMode.value) {
      await refreshProject();
      // Let the reload watcher apply persisted values before marking them clean.
      await nextTick();
      if (initialDataError.value) {
        loadError.value = t("projectEditor.gameSavedReloadFailed");
        form.saveFailed(loadError.value);
        return;
      }
    }
    draftCharacters.value = {};
    form.saveSucceeded();
    showToast(t("projectEditor.toastSaved"), "success");
    if (!isEditMode.value && projectId && contentId.value) {
      await router.push(localePath(`/game/${contentId.value}/projects/${projectId}/edit`));
    }
  } catch (err: unknown) {
    const message = getDubbingProjectSaveErrorMessage(err);
    form.saveFailed(message);
    showToast(message, "error");
  }
};

const {
  data: initialData,
  error: initialDataError,
  refresh: refreshProject,
} = await useAsyncData(
  `game-edit-${igdbGameId.value}-${projectIdParam}`,
  async () => {
    let igdbData: GameApiResponse | null = null;
    let projects: GameProjectTab[] = [];
    let project: GameProjectRecord | null = null;
    let studioName: string | null = null;
    let crew: GameProjectCrew[] = [];
    let works: GameProjectWork[] = [];

    if (igdbGameId.value) {
      // IGDB metadata
      try {
        const data = await gameEditorFetch<GameApiResponse>(`/api/game/${igdbGameId.value}`, {
          query: { projection: "editor" },
        });
        if (data) {
          igdbData = data;
        }
      } catch (e) {
        console.error("Failed to fetch IGDB data.", e);
      }

      // Fetch all dubbing projects for this game for the tabs
      projects = await fetchProjectTabs("video_game", igdbGameId.value);
    }

    if (isEditMode.value) {
      const projectId = Number(projectIdParam);
      const { data: proj, error: projectError } = await supabase
        .from("dubbing_projects")
        .select(
          `*, studios:companies(name), project_companies(company_id, role, company:companies(name)), work(${EDITOR_CREDIT_SELECT}, voice_actors(firstname, lastname, profile_picture)), ${MEDIA_EMBED}`,
        )
        .eq("id", projectId)
        .single();
      if (projectError || !proj) throw projectError || new Error("Project not found");
      project = proj;
      studioName = proj.studios?.name || null;
      works = proj.work || [];

      const { data: cData, error: crewError } = await supabase
        .from("dubbing_project_crew")
        .select("job_id, person_id, voice_actors(firstname, lastname)")
        .eq("dubbing_project_id", projectId);
      if (crewError) throw crewError;
      crew = cData || [];
    }

    // Pre-fetch initial dropdown options
    const { data: studiosData } = await supabase.from("companies").select("id, name").limit(10);
    const initialStudios = studiosData || [];

    const { data: vaData } = await supabase
      .from("voice_actors")
      .select("id, firstname, lastname, profile_picture")
      .limit(10);
    const initialVoiceActors = (vaData || []).map((va) => ({
      id: va.id,
      name: `${va.firstname || ""} ${va.lastname || ""}`.trim(),
      image: va.profile_picture,
    }));

    return {
      igdbData,
      projects,
      project,
      studioName,
      crew,
      works,
      initialStudios,
      initialVoiceActors,
    };
  },
  { getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp) },
);

watch(
  [initialData, initialDataError],
  ([data, error]) => {
    if (error) {
      loadError.value = t("common.error");
      isLoading.value = false;
      return;
    }

    if (data) {
      if (data.igdbData) {
        contentId.value = igdbGameId.value;
        characterCatalogStatus.value =
          data.igdbData.character_catalog_status === "unavailable" ? "unavailable" : "available";
        if (data.igdbData.game) {
          mediaTitle.value = data.igdbData.game.name;
          const cover = data.igdbData.game.cover;
          posterUrl.value =
            mediaImage(cover?.image_id || cover?.url, { igdbSize: "cover_big" }) ?? "";
        }
        if (data.igdbData.characters) {
          igdbCharacters.value = data.igdbData.characters.map((character: GameCharacterApiRow) => ({
            ...character,
            id: character.stable_id ?? `igdb_character:${character.id}`,
          }));
        }
      }

      gameDubbingProjects.value = data.projects;

      if (data.project) {
        const mediaRef = mediaRefFromEmbed(data.project.media);
        if (mediaRef) {
          contentId.value = mediaRef.contentId;
          contentType.value = mediaRef.contentType;
        }
        dubbingLanguage.value = data.project.language || "";
        status.value = getEditableDubbingProjectStatus(data.project.status);
        selectedStudioId.value = data.project.studio_id;
        otherCompanies.value = otherCompanyRows(
          data.project.studio_id,
          data.project.project_companies,
        );
        for (const link of data.project.project_companies) {
          lookups.rememberStudio(link.company_id, link.company?.name);
        }
        projectUpdatedAt.value = data.project.updated_at;
        if (data.studioName && data.project.studio_id !== null) {
          lookups.rememberStudio(data.project.studio_id, data.studioName);
        }
      }

      if (data.crew) {
        data.crew.forEach((c) => {
          const name =
            `${c.voice_actors?.firstname || ""} ${c.voice_actors?.lastname || ""}`.trim();
          lookups.rememberVoiceActor(c.person_id, name);
        });
      }
      crewState.load(data.crew ?? []);

      if (data.works) {
        // Show the project's roles in the game's cast order: ranked characters first.
        const loadedRanks = Object.fromEntries(
          igdbCharacters.value.flatMap((character) =>
            character.game_character_id && typeof character.cast_rank === "number"
              ? [[character.game_character_id, character.cast_rank]]
              : [],
          ),
        );
        const rows = data.works.map((w): CastRow => {
          const gameCharacterId = w.game_character_id ?? null;
          if (w.voice_actors && w.voice_actor_id !== null) {
            const name =
              `${w.voice_actors.firstname || ""} ${w.voice_actors.lastname || ""}`.trim();
            lookups.rememberVoiceActor(w.voice_actor_id, name, w.voice_actors.profile_picture);
          }
          return {
            key: createEditorRowKey(),
            id: w.id,
            character_ref: gameCharacterId ? `game_character:${gameCharacterId}` : null,
            game_character_id: gameCharacterId,
            character_name: w.character_name || "",
            voice_actor_id: w.voice_actor_id,
            performance: w.performance || "dialogues",
            note: w.note || "",
            expectedUpdatedAt: w.updated_at,
            expected: {
              actor_id: w.actor_id,
              game_character_id: w.game_character_id ?? null,
              character_name: w.character_name,
              voice_actor_id: w.voice_actor_id,
              performance: w.performance,
              note: w.note,
              status: w.status,
            },
          };
        });
        castRows.value = sortRowsByCastRank(rows, (row) =>
          row.game_character_id ? (loadedRanks[row.game_character_id] ?? null) : null,
        );
        removedCastRows.value = [];
        castRanks.value = loadedRanks;
      }

      if (data.initialStudios) {
        initialStudioOptions.value = data.initialStudios;
        data.initialStudios.forEach((d) => lookups.rememberStudio(d.id, d.name));
      }

      if (data.initialVoiceActors) {
        initialVoiceActorOptions.value = data.initialVoiceActors;
        data.initialVoiceActors.forEach((f) => lookups.rememberVoiceActor(f.id, f.name, f.image));
      }

      isLoading.value = false;
      form.markClean();
    }
  },
  { immediate: true },
);
</script>
