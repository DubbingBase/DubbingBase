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
              :src="
                mediaImage(
                  character.image,
                  character.source === 'game' ? { igdbSize: '1080p' } : undefined,
                )
              "
              :alt="character.name"
              class="h-full w-full object-cover"
              format="webp"
            />
            <div
              v-else
              class="flex h-full w-full items-center justify-center theme-text-muted text-4xl font-bold uppercase"
            >
              {{ character.name?.[0] }}
            </div>
          </div>
          <div class="min-w-0 flex-1">
            <div class="mb-2 text-xs font-semibold uppercase tracking-wider theme-text-muted">
              {{ $t("character.profileLabel") }}
            </div>
            <h1
              class="break-words text-3xl font-bold leading-tight theme-text sm:text-4xl md:text-5xl"
            >
              {{ character.name }}
            </h1>
            <div class="mt-4 flex flex-wrap items-center gap-2">
              <DetailsMetaChip variant="tag">
                {{
                  character.source === "tvdb"
                    ? "TVDB"
                    : character.source === "movie"
                      ? $t("character.movieRole")
                      : character.source === "show"
                        ? $t("character.showRole")
                        : $t("game.characters")
                }}
              </DetailsMetaChip>
              <DetailsMetaChip
                v-if="character.source === 'game' && character.igdbCharacterId"
                variant="tag"
                label="IGDB"
              >
                #{{ character.igdbCharacterId }}
              </DetailsMetaChip>
              <DetailsMetaChip
                v-if="
                  (character.source === 'movie' || character.source === 'show') &&
                  character.tvdbCharacterId
                "
                variant="tag"
                label="TVDB"
              >
                #{{ character.tvdbCharacterId }}
              </DetailsMetaChip>
              <NuxtLink
                v-if="globalCharacter"
                :to="localePath(`/characters/${globalCharacter.id}`)"
                class="text-sm font-medium theme-primary-text hover:underline"
              >
                {{ $t("characterIdentity.viewAcrossTitles") }}
              </NuxtLink>
            </div>
          </div>
        </div>
      </header>

      <DetailsActionBar>
        <template #right>
          <DetailsBackLink
            v-if="character.source === 'game' && character.gameId"
            :to="localePath(`/game/${character.gameId}`)"
            :label="$t('character.gameAppearance')"
          />
          <DetailsBackLink
            v-else-if="character.source === 'movie'"
            :to="localePath(`/movie/${character.movieId}`)"
            :label="$t('character.movieBack')"
          />
          <DetailsBackLink
            v-else-if="character.source === 'show'"
            :to="localePath(`/show/${character.showId}`)"
            :label="$t('character.showBack')"
          />
          <DetailsExternalLink
            v-if="character.externalUrl"
            :href="character.externalUrl"
            label="TVDB"
          />
          <DetailsShareButton
            :title="character.name"
            :keep-query="{
              mediaType: queryText(route.query.mediaType),
              mediaId: queryText(route.query.mediaId),
            }"
          />
        </template>
      </DetailsActionBar>

      <div class="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 md:px-8 md:py-10">
        <template v-if="character.source === 'tvdb'">
          <CharacterLinkPanel
            v-if="character.role"
            class="mb-8 max-w-4xl"
            :role-kind="character.role.kind"
            :role-id="character.role.id"
            :role-name="character.name"
            :updated-at="character.role.updatedAt"
            :global-character="character.role.globalCharacter"
            @changed="refresh()"
          />
          <CharacterTvdbRegisterPanel
            v-else
            class="mb-8 max-w-4xl"
            :media-type="tvdbMedia.type"
            :media-id="tvdbMedia.id"
            :tvdb-character-id="character.id"
            :name="character.name"
            @changed="refresh()"
          />
        </template>
        <CharacterLinkPanel
          v-if="
            character.source === 'game' ||
            character.source === 'movie' ||
            character.source === 'show'
          "
          class="mb-8 max-w-4xl"
          :role-kind="character.source"
          :role-id="character.id"
          :role-name="character.name"
          :updated-at="character.updatedAt"
          :global-character="character.globalCharacter"
          @changed="refresh()"
        />
        <div v-if="character.description" class="mb-8 max-w-4xl">
          <h2 class="mb-2 text-sm font-semibold uppercase tracking-wider theme-text-muted">
            {{ $t("character.about") }}
          </h2>
          <p class="whitespace-pre-wrap leading-relaxed theme-text-secondary">
            {{ character.description }}
          </p>
        </div>
        <section>
          <div class="mb-5 flex items-baseline justify-between gap-3">
            <h2 class="text-2xl font-bold theme-text">{{ $t("character.credits") }}</h2>
            <span class="text-sm theme-text-muted">{{ character.appearances.length }}</span>
          </div>
          <DetailsEmptyState v-if="character.appearances.length === 0">
            {{ $t("character.noCredits") }}
          </DetailsEmptyState>
          <ProgressiveResponsiveGrid
            v-else
            :items="appearances"
            :batch-size="12"
            :item-key="(appearance) => appearance.project.id"
            grid-class="grid gap-4"
          >
            <template #default="{ item: appearance }">
              <article
                :key="appearance.project.id"
                class="grid gap-4 rounded-xl border theme-border theme-input p-4 sm:p-5 md:grid-cols-[minmax(12rem,0.8fr)_minmax(0,1.2fr)] md:gap-6"
              >
                <div class="min-w-0">
                  <NuxtLink
                    v-if="
                      appearance.project.content_type === 'movie' ||
                      appearance.project.content_type === 'tv'
                    "
                    :to="
                      localePath(
                        `/${appearance.project.content_type === 'tv' ? 'show' : 'movie'}/${appearance.project.content_id}`,
                      )
                    "
                    class="font-semibold theme-text hover:underline"
                  >
                    {{
                      appearance.project.title ||
                      (appearance.project.content_type === "tv"
                        ? $t("character.showAppearance")
                        : $t("character.movieAppearance"))
                    }}
                    <span v-if="!appearance.project.title"
                      >#{{ appearance.project.content_id }}</span
                    >
                  </NuxtLink>
                  <NuxtLink
                    v-else-if="appearance.project.content_type === 'video_game'"
                    :to="localePath(`/game/${appearance.project.content_id}`)"
                    class="font-semibold theme-text hover:underline"
                  >
                    {{ $t("character.gameAppearance") }} #{{ appearance.project.content_id }}
                  </NuxtLink>
                </div>
                <ul
                  v-if="appearance.originalPerformers.length || appearance.credits.length"
                  class="min-w-0 space-y-3 md:border-l md:theme-border-subtle md:pl-6"
                >
                  <li
                    v-for="performer in appearance.originalPerformers"
                    :key="`original-${performer.id}`"
                  >
                    <NuxtLink
                      :to="localePath(`/actor/${performer.id}`)"
                      class="text-sm theme-primary-text hover:underline"
                    >
                      <span class="theme-text-muted">{{ $t("character.originalPerformer") }}:</span>
                      {{ performer.name || $t("character.originalPerformer") }}
                    </NuxtLink>
                  </li>
                  <li
                    v-for="credit in appearance.credits"
                    :key="credit.id"
                    class="border-t theme-border-subtle pt-3"
                  >
                    <div class="text-sm theme-text-muted">
                      {{ credit.language }}<span v-if="credit.studio"> · {{ credit.studio }}</span>
                    </div>
                    <NuxtLink
                      v-if="credit.voiceActor?.id"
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
              </article>
            </template>
          </ProgressiveResponsiveGrid>
        </section>
      </div>
    </DetailsPage>
    <div v-else class="py-20 text-center theme-text-muted" role="status">
      <span v-if="error">{{ $t("character.loadError") }}</span>
      <span v-else>{{ $t("character.notFound") }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import CharacterLinkPanel from "../../../components/character/CharacterLinkPanel.vue";
import CharacterTvdbRegisterPanel from "../../../components/character/CharacterTvdbRegisterPanel.vue";
import DetailsBackLink from "../../../components/layout/details/DetailsBackLink.vue";
import DetailsEmptyState from "../../../components/layout/details/DetailsEmptyState.vue";
import DetailsExternalLink from "../../../components/layout/details/DetailsExternalLink.vue";
import DetailsMetaChip from "../../../components/layout/details/DetailsMetaChip.vue";
import DetailsActionBar from "../../../components/layout/details/DetailsActionBar.vue";
import DetailsShareButton from "../../../components/layout/details/DetailsShareButton.vue";
import DetailsPage from "../../../components/layout/details/DetailsPage.vue";
import PersonSkeleton from "../../../components/PersonSkeleton.vue";
import { useClientUser } from "~/composables/useClientUser";
import { useMediaImage } from "~/composables/useMediaImage";
import { useSupabasePreconnect } from "~/composables/useSupabasePreconnect";

const mediaImage = useMediaImage();
useSupabasePreconnect();

const route = useRoute();
function queryText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
const localePath = useLocalePath();
const source = computed(() => String(route.params.source));
const id = computed(() => String(route.params.id));
const { locale } = useI18n();
const {
  data: character,
  pending,
  error,
  refresh,
} = await useFetch(() => `/api/character/${source.value}/${id.value}`, {
  query: () =>
    source.value === "tvdb"
      ? { mediaType: route.query.mediaType, mediaId: route.query.mediaId }
      : { locale: locale.value },
});

// Game and movie roles are an editing surface: visitors get the global character page (or the game when the
// role is not linked yet). Admins open a role with `?manage=1`, which the global page links to.
// The server redirects everyone without it, so the cached HTML never shows a role to visitors.
const { isAdmin } = useClientUser();
/** The film or show the TVDB character is read in (from the link's query). */
const tvdbMedia = computed(() => ({
  type: route.query.mediaType === "tv" ? ("tv" as const) : ("movie" as const),
  id: Number(route.query.mediaId),
}));
const globalCharacter = computed(() => {
  const value = character.value;
  if (value?.source === "tvdb") return value.role?.globalCharacter ?? null;
  return value?.globalCharacter ?? null;
});
const managesRole = computed(() => route.query.manage === "1");
function visitorDestination(): string | null {
  const value = character.value;
  // A TVDB character is an admin tool: visitors get the global character when one is linked, else the title.
  if (value?.source === "tvdb") {
    if (value.role?.globalCharacter) {
      return localePath(`/characters/${value.role.globalCharacter.id}`);
    }
    return localePath(`/${tvdbMedia.value.type === "tv" ? "show" : "movie"}/${tvdbMedia.value.id}`);
  }
  if (value?.source !== "game" && value?.source !== "movie" && value?.source !== "show") {
    return null;
  }
  if (value.globalCharacter) return localePath(`/characters/${value.globalCharacter.id}`);
  if (value.source === "movie") return localePath(`/movie/${value.movieId}`);
  if (value.source === "show") return localePath(`/show/${value.showId}`);
  return value.gameId ? localePath(`/game/${value.gameId}`) : null;
}
if (!managesRole.value) {
  const destination = visitorDestination();
  if (destination) await navigateTo(destination, { replace: true });
}
onMounted(() => {
  // The signed-in user is only known on the client, so `?manage=1` is checked here.
  if (managesRole.value && !isAdmin.value) {
    const destination = visitorDestination();
    if (destination) void navigateTo(destination, { replace: true });
  }
});

type CharacterAppearance = NonNullable<typeof character.value>["appearances"][number];
const appearances = computed<readonly CharacterAppearance[]>(
  () => character.value?.appearances ?? [],
);
</script>
