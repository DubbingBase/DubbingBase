<template>
  <div>
    <MediaSkeleton v-if="pending && !character" />
    <MediaDetailsLayout
      v-else-if="character"
      :title="character.name"
      :backdrop-url="heroBackdrop"
      :poster-url="heroImage"
    >
      <template #metadata>
        <DetailsMetaChip variant="tag">{{ $t("characterIdentity.pageLabel") }}</DetailsMetaChip>
        <DetailsMetaChip v-if="character.species" variant="tag">
          {{ character.species }}
        </DetailsMetaChip>
        <DetailsMetaChip>
          {{ appearances.length }} {{ $t("characterIdentity.statTitles", appearances.length) }}
        </DetailsMetaChip>
        <DetailsMetaChip v-if="actorCount > 0">
          {{ actorCount }} {{ $t("characterIdentity.statActors", actorCount) }}
        </DetailsMetaChip>
        <DetailsMetaChip v-for="language in languages" :key="language" variant="secondary">
          {{ getDisplayLanguage(language) }}
        </DetailsMetaChip>
        <DetailsMetaChip v-if="character.name !== character.defaultName" variant="secondary">
          {{ $t("characterIdentity.alsoKnownAs", { name: character.defaultName }) }}
        </DetailsMetaChip>
      </template>

      <template #content>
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

        <DetailsSynopsis v-if="character.description" :text="character.description" />

        <section>
          <div class="mb-6 flex items-center gap-3">
            <h2 class="theme-text text-2xl font-bold">
              {{ $t("characterIdentity.appearances") }}
            </h2>
            <AppChip size="md">{{ appearances.length }}</AppChip>
          </div>
          <DetailsEmptyState v-if="appearances.length === 0">
            {{ $t("characterIdentity.noAppearances") }}
          </DetailsEmptyState>
          <PaginatedResponsiveGrid
            v-else
            :items="appearances"
            :item-key="(appearance) => appearance.mediaId"
            grid-class="grid gap-6"
          >
            <template #default="{ item: appearance }">
              <article
                class="theme-surface-overlay theme-border-subtle theme-border overflow-hidden rounded-2xl border shadow-md"
              >
                <div class="flex gap-4 p-4 sm:gap-5 sm:p-5">
                  <NuxtLink
                    :to="appearancePath(appearance)"
                    class="theme-surface-muted theme-border-subtle theme-border relative block h-28 w-20 shrink-0 overflow-hidden rounded-lg border shadow-md sm:h-36 sm:w-28"
                    :aria-label="appearance.title ?? undefined"
                  >
                    <NuxtImg
                      v-if="appearanceCover(appearance)"
                      :src="appearanceCover(appearance) ?? undefined"
                      :alt="appearance.title ?? ''"
                      class="h-full w-full object-cover"
                      format="webp"
                      loading="lazy"
                      decoding="async"
                    />
                    <span
                      v-else
                      class="theme-text-muted flex h-full w-full items-center justify-center text-3xl font-bold uppercase"
                      aria-hidden="true"
                    >
                      {{ (appearance.title ?? "?")[0] }}
                    </span>
                  </NuxtLink>
                  <div class="min-w-0 flex-1">
                    <NuxtLink
                      :to="appearancePath(appearance)"
                      class="theme-text theme-hover-primary-text block break-words text-lg font-bold transition-colors sm:text-xl"
                    >
                      {{
                        appearance.title ??
                        $t(
                          appearance.contentType === "movie"
                            ? "characterIdentity.movieFallback"
                            : appearance.contentType === "tv"
                              ? "characterIdentity.showFallback"
                              : "characterIdentity.gameFallback",
                          { id: appearance.contentId },
                        )
                      }}
                    </NuxtLink>
                    <div class="mt-2 flex flex-wrap items-center gap-2">
                      <AppChip v-if="appearanceYear(appearance)" size="md">
                        {{ appearanceYear(appearance) }}
                      </AppChip>
                      <AppChip
                        v-for="platform in appearance.game?.platforms.slice(0, 4) ?? []"
                        :key="platform"
                        size="md"
                      >
                        {{ platform }}
                      </AppChip>
                    </div>
                    <div class="mt-2 flex flex-wrap items-center gap-2">
                      <AppChip
                        v-if="appearance.game?.slug"
                        :href="`https://www.igdb.com/games/${appearance.game.slug}`"
                        size="md"
                      >
                        {{ $t("characterIdentity.igdbGame") }}
                      </AppChip>
                      <template v-for="role in appearance.roles" :key="role.id">
                        <CharacterRoleLinks
                          v-if="!showsRoleLabel(appearance, role)"
                          :role="role"
                          :kind="roleKind(appearance)"
                        />
                      </template>
                    </div>
                  </div>
                </div>

                <div class="theme-border-subtle space-y-5 border-t p-4 sm:p-5">
                  <div v-for="role in appearance.roles" :key="role.id">
                    <div
                      v-if="showsRoleLabel(appearance, role)"
                      class="mb-3 flex flex-wrap items-center gap-2"
                    >
                      <AppChip tone="info" size="md">
                        {{ $t("characterIdentity.creditedAs", { name: role.name }) }}
                      </AppChip>
                      <CharacterRoleLinks :role="role" :kind="roleKind(appearance)" />
                    </div>
                    <p v-if="role.credits.length === 0" class="theme-text-muted text-sm">
                      {{ $t("characterIdentity.noCredits") }}
                    </p>
                    <ul v-else class="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
                      <li
                        v-for="credit in role.credits"
                        :key="credit.id"
                        class="theme-surface-overlay theme-border-subtle theme-border flex min-w-0 items-center gap-4 rounded-2xl border p-4 shadow-md"
                      >
                        <NuxtLink
                          v-if="credit.voiceActor"
                          :to="localePath(`/voice-actor/${credit.voiceActor.id}`)"
                          class="theme-surface-muted theme-border-subtle theme-border flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border"
                          :aria-label="actorName(credit.voiceActor)"
                        >
                          <img
                            v-if="credit.voiceActor.profilePicture"
                            :src="
                              mediaImage(credit.voiceActor.profilePicture, {
                                storageBucket: 'voice_actor_profile_pictures',
                              })
                            "
                            :alt="actorName(credit.voiceActor)"
                            class="h-full w-full object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                          <span v-else class="theme-text-muted text-sm font-bold">
                            {{ actorInitials(credit.voiceActor) }}
                          </span>
                        </NuxtLink>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5">
                            <NuxtLink
                              v-if="credit.voiceActor"
                              :to="localePath(`/voice-actor/${credit.voiceActor.id}`)"
                              class="theme-text theme-hover-primary-text block truncate text-sm font-bold transition-colors"
                            >
                              {{ actorName(credit.voiceActor) }}
                            </NuxtLink>
                            <CreditStatusBadge :status="credit.reviewedStatus" />
                          </div>
                          <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <AppChip v-if="credit.language" size="xs">
                              {{ getDisplayLanguage(credit.language) }}
                            </AppChip>
                            <NuxtLink
                              v-if="credit.studio"
                              :to="localePath(`/studio/${credit.studio.id}`)"
                              class="theme-text-muted theme-hover-primary-text truncate text-xs transition-colors"
                            >
                              {{ credit.studio.name }}
                            </NuxtLink>
                          </div>
                          <span
                            v-if="credit.performance"
                            class="theme-text-muted mt-1 block break-words text-xs"
                          >
                            {{ credit.performance }}
                          </span>
                          <span
                            v-if="credit.note"
                            class="theme-text-muted mt-1 block break-words text-xs"
                          >
                            {{ credit.note }}
                          </span>
                        </div>
                      </li>
                    </ul>
                  </div>
                </div>
              </article>
            </template>
          </PaginatedResponsiveGrid>
        </section>
      </template>
    </MediaDetailsLayout>
    <div v-else class="py-20 text-center theme-text-muted" role="status">
      <span v-if="error && error.statusCode !== 404">{{ $t("characterIdentity.loadError") }}</span>
      <span v-else>{{ $t("characterIdentity.notFound") }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  absoluteUrl,
  breadcrumbList,
  creativeWorkNodes,
  jsonLdLanguage,
  jsonLdScript,
  SCHEMA_CONTEXT,
  validHttpUrl,
} from "../../utils/structured-data";
import type { ProfilePage, WithContext } from "schema-dts";
import { SUPPORTED_LOCALES } from "@app/shared-logic";
import AppChip from "../../components/AppChip.vue";
import CharacterRoleLinks from "../../components/character/CharacterRoleLinks.vue";
import CreditStatusBadge from "../../components/CreditStatusBadge.vue";
import MediaSkeleton from "../../components/MediaSkeleton.vue";
import MediaDetailsLayout from "../../components/layout/MediaDetailsLayout.vue";
import DetailsMetaChip from "../../components/layout/details/DetailsMetaChip.vue";
import DetailsSynopsis from "../../components/layout/details/DetailsSynopsis.vue";
import DetailsEmptyState from "../../components/layout/details/DetailsEmptyState.vue";
import { useCharacterIdentity } from "~/composables/useCharacterIdentity";
import { useClientUser } from "~/composables/useClientUser";
import { useDubbingLanguageLabel } from "~/composables/useDubbingLanguageLabel";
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
const siteUrl = useSiteConfig().url;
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

const getDisplayLanguage = useDubbingLanguageLabel();

const heroImage = computed(() =>
  character.value?.image ? mediaImage(character.value.image, { igdbSize: "1080p" }) : null,
);
const heroBackdrop = computed(() =>
  character.value?.backdrop
    ? mediaImage(character.value.backdrop, { igdbSize: "screenshot_huge" })
    : null,
);

useHead({
  title: () => character.value?.name ?? "",
  script: computed(() => {
    const current = character.value;
    // Nothing while the character is loading or was not found.
    if (!current?.name) return [];
    const pageUrl = absoluteUrl(siteUrl, localePath(`/characters/${String(route.params.id)}`));
    return [
      jsonLdScript([
        // schema.org has no type for a fictional character: the page is a profile page about a Thing.
        {
          "@context": SCHEMA_CONTEXT,
          "@type": "ProfilePage",
          url: pageUrl,
          name: current.name,
          inLanguage: jsonLdLanguage(locale.value),
          mainEntity: {
            "@type": "Thing",
            name: current.name,
            image: validHttpUrl(heroImage.value),
            description: current.description ?? undefined,
            // Works the character appears in, as far as the page lists them.
            subjectOf: creativeWorkNodes(
              appearances.value.map((appearance) => ({
                name: appearance.title,
                url: absoluteUrl(siteUrl, appearancePath(appearance)),
              })),
            ),
          },
        } satisfies WithContext<ProfilePage>,
        // There is no characters listing page to put between the home page and the character.
        breadcrumbList([
          { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
          { name: current.name, url: pageUrl },
        ]),
      ]),
    ];
  }),
});

const credits = computed(() =>
  appearances.value.flatMap((appearance) => appearance.roles.flatMap((role) => role.credits)),
);
const actorCount = computed(
  () =>
    new Set(credits.value.flatMap((credit) => (credit.voiceActor ? [credit.voiceActor.id] : [])))
      .size,
);
const languages = computed(() => [
  ...new Set(credits.value.flatMap((credit) => (credit.language ? [credit.language] : []))),
]);

function gameCover(imageId: string | null) {
  return imageId ? mediaImage(imageId, { igdbSize: "cover_big" }) : null;
}

function appearancePath(appearance: CharacterAppearance) {
  const page =
    appearance.contentType === "movie"
      ? "movie"
      : appearance.contentType === "tv"
        ? "show"
        : "game";
  return localePath(`/${page}/${appearance.contentId}`);
}

function appearanceCover(appearance: CharacterAppearance) {
  if (appearance.contentType === "movie" || appearance.contentType === "tv") {
    const title = appearance.movie ?? appearance.show;
    return title?.poster ? mediaImage(title.poster, { tmdbSize: "w342" }) : null;
  }
  return gameCover(appearance.game?.cover ?? null);
}

function appearanceYear(appearance: CharacterAppearance) {
  return (
    appearance.game?.releaseYear ??
    appearance.movie?.releaseYear ??
    appearance.show?.releaseYear ??
    null
  );
}

function actorName(actor: { firstname: string | null; lastname: string | null }): string {
  return [actor.firstname, actor.lastname].filter(Boolean).join(" ");
}

function actorInitials(actor: { firstname: string | null; lastname: string | null }): string {
  return [actor.firstname, actor.lastname]
    .map((part) => (part ? Array.from(part.trim())[0] : undefined))
    .filter(Boolean)
    .join("");
}

// Roles live in one table per medium, and each has its own role page.
function roleKind(appearance: CharacterAppearance): "game" | "movie" | "show" {
  return appearance.contentType === "movie"
    ? "movie"
    : appearance.contentType === "tv"
      ? "show"
      : "game";
}

// A role is labelled only when its credited name adds something to the page title: another
// name, or several roles in the same game.
function showsRoleLabel(
  appearance: CharacterAppearance,
  role: CharacterAppearance["roles"][number],
) {
  return appearance.roles.length > 1 || role.name !== character.value?.name;
}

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
