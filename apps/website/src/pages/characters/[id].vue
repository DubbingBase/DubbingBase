<template>
  <div>
    <PersonSkeleton v-if="pending && !character" />
    <DetailsPage v-else-if="character">
      <header class="theme-surface-muted border-b theme-border-subtle theme-border">
        <div
          class="mx-auto flex max-w-7xl items-center gap-5 px-4 py-6 sm:px-6 md:gap-8 md:px-8 md:py-10"
        >
          <div
            class="h-28 w-20 shrink-0 overflow-hidden rounded-xl border theme-border-subtle theme-border theme-input shadow-sm sm:h-36 sm:w-24 md:h-44 md:w-32"
          >
            <NuxtImg
              v-if="character.image"
              :src="mediaImage(character.image, { igdbSize: '1080p' })"
              :alt="character.name"
              class="h-full w-full object-cover"
              format="webp"
            />
            <div
              v-else
              class="flex h-full w-full items-center justify-center theme-text-muted text-4xl font-bold uppercase"
            >
              {{ character.name[0] }}
            </div>
          </div>
          <div class="min-w-0 flex-1">
            <div class="mb-2 text-xs font-semibold uppercase tracking-wider theme-text-muted">
              {{ $t("characterIdentity.pageLabel") }}
            </div>
            <h1
              class="break-words text-3xl font-bold leading-tight theme-text sm:text-4xl md:text-5xl"
            >
              {{ character.name }}
            </h1>
            <p
              v-if="character.name !== character.defaultName"
              class="mt-2 text-sm theme-text-muted"
            >
              {{ $t("characterIdentity.alsoKnownAs", { name: character.defaultName }) }}
            </p>
          </div>
        </div>
      </header>

      <DetailsActionBar>
        <template #right>
          <DetailsShareButton :title="character.name" />
        </template>
      </DetailsActionBar>

      <div class="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 md:px-8 md:py-10">
        <form
          v-if="isAdmin"
          class="theme-border theme-surface-muted mb-8 max-w-2xl space-y-4 rounded-xl border p-4 sm:p-5"
          @submit.prevent="saveNames"
        >
          <h2 class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
            {{ $t("characterIdentity.editNames") }}
          </h2>
          <div>
            <label class="block text-sm font-medium theme-text" for="character-default-name">
              {{ $t("characterIdentity.nameField") }}
            </label>
            <input
              id="character-default-name"
              v-model="nameDraft"
              type="text"
              :disabled="isSaving"
              maxlength="300"
              class="theme-border theme-input mt-2 min-h-11 w-full rounded-lg border px-3 py-2 text-sm theme-text"
            />
          </div>
          <fieldset>
            <legend class="text-sm font-medium theme-text">
              {{ $t("characterIdentity.labelsHeading") }}
            </legend>
            <p class="mt-1 text-xs theme-text-muted">{{ $t("characterIdentity.labelsHint") }}</p>
            <div class="mt-2 grid gap-3 sm:grid-cols-2">
              <div v-for="code in SUPPORTED_LOCALES" :key="code">
                <label class="block text-xs font-medium theme-text-muted" :for="`label-${code}`">
                  {{ code }}
                </label>
                <input
                  :id="`label-${code}`"
                  v-model="labelDrafts[code]"
                  type="text"
                  :disabled="isSaving"
                  maxlength="300"
                  class="theme-border theme-input mt-1 min-h-11 w-full rounded-lg border px-3 py-2 text-sm theme-text"
                />
              </div>
            </div>
          </fieldset>
          <div class="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              class="theme-primary-bg min-h-11 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
              :disabled="isSaving || nameDraft.trim() === ''"
            >
              {{ $t("characterIdentity.saveNames") }}
            </button>
            <p v-if="saveMessage" role="status" class="text-sm theme-text-secondary">
              {{ saveMessage }}
            </p>
            <p v-if="saveError" role="alert" class="text-sm theme-status-danger-text">
              {{ saveError }}
            </p>
          </div>
        </form>

        <section>
          <div class="mb-5 flex items-baseline justify-between gap-3">
            <h2 class="text-2xl font-bold theme-text">{{ $t("characterIdentity.appearances") }}</h2>
            <span class="text-sm theme-text-muted">{{ character.appearances.length }}</span>
          </div>
          <DetailsEmptyState v-if="character.appearances.length === 0">
            {{ $t("characterIdentity.noAppearances") }}
          </DetailsEmptyState>
          <PaginatedResponsiveGrid
            v-else
            :items="appearances"
            :item-key="(appearance) => appearance.mediaId"
            grid-class="grid gap-4"
          >
            <template #default="{ item: appearance }">
              <article
                class="grid gap-4 rounded-xl border theme-border theme-input p-4 sm:p-5 md:grid-cols-[minmax(12rem,0.8fr)_minmax(0,1.2fr)] md:gap-6"
              >
                <NuxtLink
                  :to="localePath(`/game/${appearance.contentId}`)"
                  class="min-w-0 break-words font-semibold theme-text hover:underline"
                >
                  {{
                    appearance.title ??
                    $t("characterIdentity.gameFallback", { id: appearance.contentId })
                  }}
                </NuxtLink>
                <ul class="min-w-0 space-y-4 md:border-l md:theme-border-subtle md:pl-6">
                  <li v-for="role in appearance.roles" :key="role.id">
                    <NuxtLink
                      :to="localePath(`/character/game/${role.id}`)"
                      class="text-sm font-medium theme-primary-text hover:underline"
                    >
                      {{ $t("characterIdentity.creditedAs", { name: role.name }) }}
                    </NuxtLink>
                    <p v-if="role.credits.length === 0" class="mt-1 text-sm theme-text-muted">
                      {{ $t("characterIdentity.noCredits") }}
                    </p>
                    <ul v-else class="mt-2 space-y-3">
                      <li
                        v-for="credit in role.credits"
                        :key="credit.id"
                        class="border-t theme-border-subtle pt-3"
                      >
                        <div class="text-sm theme-text-muted">
                          {{ credit.language }}
                          <span v-if="credit.studio"> · {{ credit.studio }}</span>
                        </div>
                        <NuxtLink
                          v-if="credit.voiceActor"
                          :to="localePath(`/voice-actor/${credit.voiceActor.id}`)"
                          class="mt-1 inline-block text-sm theme-primary-text hover:underline"
                        >
                          {{ credit.voiceActor.firstname }} {{ credit.voiceActor.lastname }}
                        </NuxtLink>
                        <p v-if="credit.performance" class="mt-1 text-sm theme-text">
                          {{ credit.performance }}
                        </p>
                        <p v-if="credit.note" class="mt-1 text-sm theme-text-muted">
                          {{ credit.note }}
                        </p>
                      </li>
                    </ul>
                  </li>
                </ul>
              </article>
            </template>
          </PaginatedResponsiveGrid>
        </section>
      </div>
    </DetailsPage>
    <div v-else class="py-20 text-center theme-text-muted" role="status">
      <span v-if="error && error.statusCode !== 404">{{ $t("characterIdentity.loadError") }}</span>
      <span v-else>{{ $t("characterIdentity.notFound") }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { SUPPORTED_LOCALES } from "@app/shared-logic";
import DetailsActionBar from "../../components/layout/details/DetailsActionBar.vue";
import DetailsEmptyState from "../../components/layout/details/DetailsEmptyState.vue";
import DetailsPage from "../../components/layout/details/DetailsPage.vue";
import DetailsShareButton from "../../components/layout/details/DetailsShareButton.vue";
import PersonSkeleton from "../../components/PersonSkeleton.vue";
import { useCharacterIdentity } from "~/composables/useCharacterIdentity";
import { useClientUser } from "~/composables/useClientUser";
import { useMediaImage } from "~/composables/useMediaImage";
import { useSupabasePreconnect } from "~/composables/useSupabasePreconnect";
import { getDubbingProjectSaveErrorMessage } from "~/utils/dubbing-project-save";

const mediaImage = useMediaImage();
useSupabasePreconnect();
useHead({
  link: [
    { rel: "preconnect", href: "https://images.igdb.com" },
    { rel: "dns-prefetch", href: "https://images.igdb.com" },
  ],
});

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const { isAdmin } = useClientUser();
const { updateCharacterNames } = useCharacterIdentity();

const {
  data: character,
  pending,
  error,
  refresh,
} = await useFetch(() => `/api/characters/${String(route.params.id)}`, {
  query: () => ({ locale: locale.value }),
});
type CharacterAppearance = NonNullable<typeof character.value>["appearances"][number];
const appearances = computed<readonly CharacterAppearance[]>(
  () => character.value?.appearances ?? [],
);

useHead({ title: () => character.value?.name ?? "" });

const nameDraft = ref("");
const labelDrafts = reactive<Record<string, string>>({});
const isSaving = ref(false);
const saveMessage = ref("");
const saveError = ref("");

watch(
  character,
  (value) => {
    nameDraft.value = value?.defaultName ?? "";
    for (const code of SUPPORTED_LOCALES) labelDrafts[code] = value?.localizedNames[code] ?? "";
  },
  { immediate: true },
);

async function saveNames() {
  if (!character.value) return;
  isSaving.value = true;
  saveMessage.value = "";
  saveError.value = "";
  // Locales this form does not offer (for example pt-BR) keep their stored labels.
  const localizedNames: Record<string, string> = { ...character.value.localizedNames };
  for (const code of SUPPORTED_LOCALES) {
    const label = labelDrafts[code]?.trim() ?? "";
    if (label === "") delete localizedNames[code];
    else localizedNames[code] = label;
  }
  try {
    await updateCharacterNames(
      { id: character.value.id, updatedAt: character.value.updatedAt },
      { name: nameDraft.value.trim(), localizedNames },
    );
    await refresh();
    saveMessage.value = t("characterIdentity.namesSaved");
  } catch (failure) {
    saveError.value = getDubbingProjectSaveErrorMessage(failure);
  } finally {
    isSaving.value = false;
  }
}
</script>
