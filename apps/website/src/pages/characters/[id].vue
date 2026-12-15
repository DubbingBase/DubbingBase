<template>
  <div>
    <MediaSkeleton v-if="pending && !character" />
    <div v-else-if="character" class="bg-app-background text-app-text min-h-screen">
      <!-- Hero: the backdrop dissolves into the page background so the name stays readable in
           every theme, and the portrait overlaps the fade. -->
      <header class="relative isolate overflow-hidden">
        <div
          class="absolute inset-x-0 top-0 -z-10 h-[26rem] sm:h-[30rem] lg:h-[34rem]"
          aria-hidden="true"
        >
          <img
            v-if="heroBackdrop"
            :src="heroBackdrop"
            alt=""
            class="h-full w-full object-cover"
            fetchpriority="high"
          />
          <div
            v-else
            class="from-app-primary/25 via-app-surface-raised to-app-background h-full w-full bg-gradient-to-br"
          ></div>
          <div class="theme-backdrop-scrim absolute inset-0"></div>
          <div
            class="from-app-background via-app-background/80 absolute inset-0 bg-gradient-to-t via-35% to-transparent"
          ></div>
        </div>

        <div class="absolute top-4 right-4 z-10 sm:top-6 sm:right-6 lg:right-8">
          <DetailsShareButton :title="character.name" />
        </div>

        <div class="mx-auto max-w-7xl px-4 pt-36 pb-14 sm:px-6 sm:pt-44 lg:px-8 lg:pt-52">
          <div class="flex flex-col gap-6 sm:flex-row sm:items-end sm:gap-8 lg:gap-10">
            <div
              class="border-app-border-strong/40 bg-app-surface-raised relative aspect-[3/4] w-40 shrink-0 overflow-hidden rounded-3xl border shadow-2xl shadow-black/30 sm:w-52 lg:w-64"
            >
              <NuxtImg
                v-if="heroImage"
                :src="heroImage"
                :alt="character.name"
                class="h-full w-full object-cover"
                format="webp"
                width="256"
                height="341"
                sizes="(min-width: 1024px) 256px, (min-width: 640px) 208px, 160px"
                fetchpriority="high"
              />
              <span
                v-else
                class="text-app-text-muted flex h-full w-full items-center justify-center text-7xl font-bold uppercase"
                aria-hidden="true"
              >
                {{ Array.from(character.name.trim())[0] }}
              </span>
              <div
                class="ring-app-text/10 pointer-events-none absolute inset-0 rounded-3xl ring-1 ring-inset"
              ></div>
            </div>

            <div class="min-w-0 flex-1 lg:pb-2">
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="text-app-primary border-app-primary/30 bg-app-primary/10 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tracking-wider uppercase backdrop-blur-md"
                >
                  <component :is="searchTypeIcons.character" class="size-3.5" aria-hidden="true" />
                  {{ $t("characterIdentity.characterLabel") }}
                </span>
                <span
                  v-if="character.species"
                  class="border-app-border bg-app-surface/70 text-app-text-secondary inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold tracking-wider uppercase backdrop-blur-md"
                >
                  {{ character.species }}
                </span>
              </div>

              <h1
                class="mt-3 text-4xl leading-[1.05] font-extrabold tracking-tight break-words sm:text-5xl lg:text-7xl"
              >
                {{ character.name }}
              </h1>
              <p
                v-if="character.name !== character.defaultName"
                class="text-app-text-muted mt-2 text-sm sm:text-base"
              >
                {{ $t("characterIdentity.alsoKnownAs", { name: character.defaultName }) }}
              </p>

              <dl class="mt-6 grid max-w-xl grid-cols-3 gap-2 sm:gap-3">
                <div
                  v-for="stat in stats"
                  :key="stat.key"
                  class="border-app-border-subtle bg-app-surface/70 rounded-2xl border px-3 py-3 backdrop-blur-md sm:px-4"
                >
                  <dd class="text-2xl font-bold tabular-nums sm:text-3xl">{{ stat.value }}</dd>
                  <dt class="text-app-text-muted mt-0.5 truncate text-xs font-medium sm:text-sm">
                    {{ stat.label }}
                  </dt>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </header>

      <div class="mx-auto max-w-7xl space-y-12 px-4 pb-24 sm:px-6 lg:px-8">
        <div
          :class="
            soloVoice && character.description
              ? 'grid gap-10 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-12'
              : 'space-y-12'
          "
        >
          <section
            v-if="character.description"
            class="min-w-0"
            aria-labelledby="character-about-heading"
          >
            <h2 id="character-about-heading" class="text-2xl font-bold tracking-tight">
              {{ $t("characterIdentity.about") }}
            </h2>
            <p
              :class="[
                'text-app-text-secondary mt-3 max-w-3xl text-base leading-relaxed whitespace-pre-line md:text-lg',
                aboutExpanded ? '' : 'line-clamp-4',
              ]"
            >
              {{ character.description }}
            </p>
            <button
              v-if="character.description.length > ABOUT_CLAMP_THRESHOLD"
              type="button"
              class="text-app-primary hover:text-app-primary-hover mt-2 text-sm font-medium transition-colors"
              :aria-expanded="aboutExpanded"
              @click="aboutExpanded = !aboutExpanded"
            >
              {{ aboutExpanded ? $t("common.showLess") : $t("common.readMore") }}
            </button>
          </section>

          <!-- Who voices this character. One actor (the usual case) gets a profile card next to the
               About text; a larger cast becomes a horizontal row of profiles, one language at a time. -->
          <section
            class="min-w-0"
            :class="soloVoice ? '' : 'space-y-4'"
            aria-labelledby="character-voices-heading"
          >
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h2
                id="character-voices-heading"
                :class="
                  soloVoice && character.description
                    ? 'text-app-text-muted flex items-center gap-2 text-xs font-semibold tracking-wider uppercase'
                    : 'flex items-center gap-2 text-2xl font-bold tracking-tight'
                "
              >
                <component
                  :is="searchTypeIcons.voice_actor"
                  :class="soloVoice && character.description ? 'size-4' : 'size-6'"
                  aria-hidden="true"
                />
                {{ $t("characterIdentity.voicedBy") }}
              </h2>
              <div
                v-if="voiceGroups.length > 1"
                class="flex flex-wrap gap-1.5"
                role="group"
                :aria-label="$t('characterIdentity.filterLanguage')"
              >
                <button
                  v-for="group in voiceGroups"
                  :key="group.key"
                  type="button"
                  :aria-pressed="group.key === activeVoiceGroup?.key"
                  :class="[
                    'min-h-8 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
                    group.key === activeVoiceGroup?.key
                      ? 'theme-primary-bg border-transparent'
                      : 'border-app-border bg-app-surface text-app-text-secondary hover:bg-app-surface-muted',
                  ]"
                  @click="selectedVoiceKey = group.key"
                >
                  {{ voiceGroupLabel(group.language) }}
                  <span class="tabular-nums opacity-70">{{ group.voices.length }}</span>
                </button>
              </div>
            </div>

            <p v-if="voiceGroups.length === 0" class="text-app-text-muted text-sm">
              {{ $t("characterIdentity.noVoiceActors") }}
            </p>
            <CharacterVoiceCard
              v-else-if="soloVoice"
              :class="character.description ? '' : 'max-w-2xl'"
              class="mt-3"
              variant="featured"
              :actor-id="soloVoice.actor.id"
              :name="actorName(soloVoice.actor)"
              :initials="actorInitials(soloVoice.actor)"
              :image="actorImage(soloVoice.actor)"
              :titles="soloVoice.titles"
              :languages="soloVoice.languages.map((language) => getDisplayLanguage(language))"
            />
            <ul
              v-else
              class="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-3 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"
            >
              <li
                v-for="voice in activeVoiceGroup?.voices ?? []"
                :key="voice.actor.id"
                class="flex"
              >
                <CharacterVoiceCard
                  :actor-id="voice.actor.id"
                  :name="actorName(voice.actor)"
                  :initials="actorInitials(voice.actor)"
                  :image="actorImage(voice.actor)"
                  :titles="voice.titles"
                />
              </li>
            </ul>
          </section>
        </div>

        <div class="space-y-12">
          <details
            v-if="isAdmin"
            class="border-app-border-subtle bg-app-surface group rounded-2xl border shadow-sm"
          >
            <summary
              class="text-app-text-muted flex cursor-pointer list-none items-center justify-between gap-2 px-5 py-4 text-xs font-semibold tracking-wider uppercase [&::-webkit-details-marker]:hidden"
            >
              <span class="flex items-center gap-2">
                <PencilIcon class="size-4" aria-hidden="true" />
                {{ $t("characterIdentity.editNames") }}
              </span>
              <ChevronDownIcon
                class="size-4 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <form
              class="border-app-border-subtle space-y-4 border-t p-5"
              @submit.prevent="saveNames"
            >
              <div>
                <label class="text-app-text block text-sm font-medium" for="character-default-name">
                  {{ $t("characterIdentity.nameField") }}
                </label>
                <input
                  id="character-default-name"
                  v-model="nameDraft"
                  type="text"
                  :disabled="isSaving"
                  maxlength="300"
                  class="border-app-border bg-app-input text-app-text mt-2 min-h-11 w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
              <fieldset>
                <legend class="text-app-text text-sm font-medium">
                  {{ $t("characterIdentity.labelsHeading") }}
                </legend>
                <p class="text-app-text-muted mt-1 text-xs">
                  {{ $t("characterIdentity.labelsHint") }}
                </p>
                <div class="mt-2 grid gap-3 sm:grid-cols-2">
                  <div v-for="code in SUPPORTED_LOCALES" :key="code">
                    <label
                      class="text-app-text-muted block text-xs font-medium"
                      :for="`label-${code}`"
                    >
                      {{ code }}
                    </label>
                    <input
                      :id="`label-${code}`"
                      v-model="labelDrafts[code]"
                      type="text"
                      :disabled="isSaving"
                      maxlength="300"
                      class="border-app-border bg-app-input text-app-text mt-1 min-h-11 w-full rounded-lg border px-3 py-2 text-sm"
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
                <p v-if="saveMessage" role="status" class="text-app-text-secondary text-sm">
                  {{ saveMessage }}
                </p>
                <p v-if="saveError" role="alert" class="text-app-danger-text text-sm">
                  {{ saveError }}
                </p>
              </div>
            </form>
          </details>

          <section aria-labelledby="character-appearances-heading">
            <div class="mb-6 flex flex-wrap items-center justify-between gap-4">
              <div class="flex items-center gap-3">
                <h2 id="character-appearances-heading" class="text-2xl font-bold tracking-tight">
                  {{ $t("characterIdentity.appearances") }}
                </h2>
                <AppChip size="md">{{ appearances.length }}</AppChip>
              </div>
              <div
                v-if="languages.length > 1"
                class="flex flex-wrap items-center gap-1.5"
                role="group"
                :aria-label="$t('characterIdentity.filterLanguage')"
              >
                <button
                  v-for="option in languageOptions"
                  :key="option.value ?? 'all'"
                  type="button"
                  :aria-pressed="selectedLanguage === option.value"
                  :class="[
                    'min-h-9 rounded-full border px-3.5 text-sm font-medium transition-colors',
                    selectedLanguage === option.value
                      ? 'theme-primary-bg border-transparent'
                      : 'border-app-border bg-app-surface text-app-text-secondary hover:bg-app-surface-muted',
                  ]"
                  @click="selectedLanguage = option.value"
                >
                  {{ option.label }}
                </button>
              </div>
            </div>

            <DetailsEmptyState v-if="appearances.length === 0">
              {{ $t("characterIdentity.noAppearances") }}
            </DetailsEmptyState>
            <ProgressiveResponsiveGrid
              v-else
              :items="appearanceViews"
              :batch-size="12"
              :item-key="(view) => view.appearance.mediaId"
              grid-class="grid gap-6"
            >
              <template #default="{ item: view }">
                <!-- One header per title, then one identical compact row per credit (TMDB-style):
                     portrait, name, and the dubbed actor and role in grey. Rows share one fixed
                     height and sit on an aligned grid, so every title reads the same. -->
                <article
                  class="border-app-border-subtle bg-app-surface overflow-hidden rounded-3xl border shadow-sm"
                >
                  <header
                    class="border-app-border-subtle flex flex-wrap items-center gap-x-4 gap-y-3 border-b p-4 sm:px-5"
                  >
                    <NuxtLink
                      :to="appearancePath(view.appearance)"
                      class="bg-app-surface-muted border-app-border-subtle block aspect-[2/3] w-12 shrink-0 overflow-hidden rounded-lg border sm:w-14"
                      :aria-label="view.appearance.title ?? undefined"
                    >
                      <NuxtImg
                        v-if="appearanceCover(view.appearance)"
                        :src="appearanceCover(view.appearance) ?? undefined"
                        :alt="view.appearance.title ?? ''"
                        class="h-full w-full object-cover"
                        format="webp"
                        loading="lazy"
                        decoding="async"
                      />
                      <span
                        v-else
                        class="text-app-text-muted flex h-full w-full items-center justify-center text-xl font-bold uppercase"
                        aria-hidden="true"
                      >
                        {{ (view.appearance.title ?? "?")[0] }}
                      </span>
                    </NuxtLink>
                    <div class="min-w-0 flex-1 basis-56">
                      <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span
                          class="border-app-border-subtle bg-app-surface-raised text-app-text-secondary inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold"
                        >
                          <component
                            :is="searchTypeIcons[view.appearance.contentType]"
                            :class="['size-4', searchTypeColors[view.appearance.contentType]]"
                            aria-hidden="true"
                          />
                          {{ kindLabel(view.appearance) }}
                        </span>
                        <span
                          v-if="appearanceYear(view.appearance)"
                          class="border-app-border-subtle bg-app-surface-raised text-app-text-secondary inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums"
                        >
                          {{ appearanceYear(view.appearance) }}
                        </span>
                      </p>
                      <h3 class="mt-0.5 text-lg leading-tight font-bold break-words sm:text-xl">
                        <NuxtLink
                          :to="appearancePath(view.appearance)"
                          class="hover:text-app-primary transition-colors"
                        >
                          {{ appearanceTitle(view.appearance) }}
                        </NuxtLink>
                      </h3>
                    </div>
                    <div
                      v-if="(view.appearance.game?.platforms.length ?? 0) > 0 || hasLinks(view)"
                      class="flex flex-wrap items-center gap-2 sm:justify-end"
                    >
                      <AppChip
                        v-for="platform in view.appearance.game?.platforms.slice(0, 4) ?? []"
                        :key="platform"
                        size="sm"
                      >
                        {{ platform }}
                      </AppChip>
                      <AppChip
                        v-if="view.appearance.game?.slug"
                        :href="`https://www.igdb.com/games/${view.appearance.game.slug}`"
                        size="sm"
                      >
                        {{ $t("characterIdentity.igdbGame") }}
                      </AppChip>
                      <template v-for="role in view.roles" :key="role.id">
                        <CharacterRoleLinks :role="role" :kind="roleKind(view.appearance)" />
                      </template>
                    </div>
                  </header>

                  <div class="p-4 sm:p-5">
                    <p
                      v-if="creditTiles(view).length === 0"
                      class="border-app-border text-app-text-muted rounded-2xl border border-dashed px-4 py-3 text-sm"
                    >
                      {{ $t("characterIdentity.noCredits") }}
                    </p>
                    <ul v-else class="grid gap-x-8 gap-y-4 md:grid-cols-2 2xl:grid-cols-3">
                      <li
                        v-for="tile in visibleTiles(view)"
                        :key="tile.credit.id"
                        class="flex min-w-0 items-start gap-3"
                      >
                        <component
                          :is="tile.credit.voiceActor ? NuxtLink : 'div'"
                          :to="
                            tile.credit.voiceActor
                              ? localePath(`/voice-actor/${tile.credit.voiceActor.id}`)
                              : undefined
                          "
                          class="shrink-0"
                          :tabindex="tile.credit.voiceActor ? undefined : -1"
                        >
                          <PortraitFrame
                            class="w-14"
                            :src="voicePortrait(tile)"
                            :name="
                              tile.credit.voiceActor ? actorName(tile.credit.voiceActor) : null
                            "
                          />
                        </component>
                        <div class="min-w-0 flex-1 space-y-0.5">
                          <p class="flex min-w-0 items-center gap-1.5">
                            <component
                              :is="tile.credit.voiceActor ? NuxtLink : 'span'"
                              :to="
                                tile.credit.voiceActor
                                  ? localePath(`/voice-actor/${tile.credit.voiceActor.id}`)
                                  : undefined
                              "
                              class="hover:text-app-primary min-w-0 truncate font-semibold transition-colors"
                            >
                              {{
                                tile.credit.voiceActor
                                  ? actorName(tile.credit.voiceActor)
                                  : $t("voiceActor.unknownActor")
                              }}
                            </component>
                            <CreditStatusBadge :status="tile.credit.reviewedStatus" />
                          </p>
                          <p class="text-app-text-muted truncate text-sm">
                            <NuxtLink
                              v-if="tile.performer"
                              :to="localePath(`/actor/${tile.performer.id}`)"
                              class="hover:text-app-primary transition-colors"
                            >
                              {{ tile.performer.name }}
                            </NuxtLink>
                            <span v-if="tile.performer"> · </span>
                            <NuxtLink
                              :to="tile.rolePath"
                              class="hover:text-app-primary transition-colors"
                            >
                              {{ tile.alias ?? character?.name }}
                            </NuxtLink>
                          </p>
                          <p
                            v-if="tile.credit.performance || tile.credit.studio"
                            class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-0.5"
                          >
                            <span
                              v-if="tile.credit.performance"
                              class="bg-app-surface-raised text-app-text-secondary rounded-full px-2 py-0.5 text-xs font-medium"
                            >
                              {{ performanceLabel(tile.credit.performance) }}
                            </span>
                            <NuxtLink
                              v-if="tile.credit.studio"
                              :to="localePath(`/studio/${tile.credit.studio.id}`)"
                              class="group/studio text-app-text-muted hover:text-app-primary inline-flex min-w-0 items-center gap-1.5 text-xs transition-colors"
                              :title="$t('details.dubbingStudio')"
                            >
                              <img
                                v-if="tile.credit.studio.logoUrl"
                                :src="
                                  mediaImage(tile.credit.studio.logoUrl, {
                                    storageBucket: 'studio_logos',
                                  })
                                "
                                :alt="tile.credit.studio.name ?? ''"
                                class="size-4 shrink-0 object-contain"
                                loading="lazy"
                                decoding="async"
                              />
                              <span class="truncate">{{ tile.credit.studio.name }}</span>
                            </NuxtLink>
                          </p>
                          <p
                            v-if="tile.credit.note"
                            class="text-app-text-muted pt-0.5 text-xs break-words"
                          >
                            {{ tile.credit.note }}
                          </p>
                        </div>
                      </li>
                    </ul>
                    <button
                      v-if="creditTiles(view).length > CREDIT_PREVIEW"
                      type="button"
                      class="text-app-primary hover:text-app-primary-hover mt-4 text-sm font-medium transition-colors"
                      :aria-expanded="expandedTitles.has(view.appearance.mediaId)"
                      @click="toggleTitle(view.appearance.mediaId)"
                    >
                      {{
                        expandedTitles.has(view.appearance.mediaId)
                          ? $t("common.showLess")
                          : $t("characterIdentity.showAll", { count: creditTiles(view).length })
                      }}
                    </button>
                  </div>
                </article>
              </template>
            </ProgressiveResponsiveGrid>
          </section>
        </div>
      </div>
    </div>
    <div v-else class="text-app-text-muted py-20 text-center" role="status">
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
import { ChevronDownIcon, ChevronRightIcon, PencilIcon } from "lucide-vue-next";
import { SUPPORTED_LOCALES } from "@app/shared-logic";
import AppChip from "../../components/AppChip.vue";
import PortraitFrame from "../../components/PortraitFrame.vue";
import CharacterVoiceCard from "../../components/character/CharacterVoiceCard.vue";
import CharacterRoleLinks from "../../components/character/CharacterRoleLinks.vue";
import CreditStatusBadge from "../../components/CreditStatusBadge.vue";
import MediaSkeleton from "../../components/MediaSkeleton.vue";
import DetailsShareButton from "../../components/layout/details/DetailsShareButton.vue";
import DetailsEmptyState from "../../components/layout/details/DetailsEmptyState.vue";
import { searchTypeColors, searchTypeIcons } from "~/utils/search-type-display";
import { useCharacterIdentity } from "~/composables/useCharacterIdentity";
import { useClientUser } from "~/composables/useClientUser";
import { useDubbingLanguageLabel } from "~/composables/useDubbingLanguageLabel";
import { usePerformanceLabel } from "~/composables/usePerformanceLabel";
import { useMediaImage } from "~/composables/useMediaImage";
import { useSupabasePreconnect } from "~/composables/useSupabasePreconnect";
import { getDubbingProjectSaveErrorMessage } from "~/utils/dubbing-project-save";

const mediaImage = useMediaImage();
useSupabasePreconnect();
useHead({
  link: [
    { rel: "preconnect", href: "https://images.igdb.com" },
    { rel: "dns-prefetch", href: "https://images.igdb.com" },
    { rel: "preconnect", href: "https://image.tmdb.org" },
    { rel: "dns-prefetch", href: "https://image.tmdb.org" },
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
type AppearanceRole = CharacterAppearance["roles"][number];
type RoleCredit = AppearanceRole["credits"][number];
type VoiceActor = NonNullable<RoleCredit["voiceActor"]>;

/** An appearance with the roles that remain once the language filter is applied. */
interface AppearanceView {
  appearance: CharacterAppearance;
  roles: readonly AppearanceRole[];
}

const appearances = computed<readonly CharacterAppearance[]>(
  () => character.value?.appearances ?? [],
);

const getDisplayLanguage = useDubbingLanguageLabel();
const performanceLabel = usePerformanceLabel();

const heroImage = computed(() =>
  character.value?.image ? mediaImage(character.value.image, { igdbSize: "1080p" }) : null,
);
const heroBackdrop = computed(() =>
  character.value?.backdrop
    ? mediaImage(character.value.backdrop, { igdbSize: "screenshot_huge", tmdbSize: "w1280" })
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

const stats = computed(() => [
  {
    key: "titles",
    value: appearances.value.length,
    label: t("characterIdentity.statTitles", appearances.value.length),
  },
  {
    key: "actors",
    value: actorCount.value,
    label: t("characterIdentity.statActors", actorCount.value),
  },
  {
    key: "languages",
    value: languages.value.length,
    label: t("characterIdentity.statLanguages", languages.value.length),
  },
]);

// Language filter: narrows the credits shown per title; titles with no credit left are hidden.
const selectedLanguage = ref<string | null>(null);
const languageOptions = computed(() => [
  { value: null, label: t("characterIdentity.allLanguages") },
  ...languages.value.map((language) => ({ value: language, label: getDisplayLanguage(language) })),
]);

watch(languages, (available) => {
  if (selectedLanguage.value && !available.includes(selectedLanguage.value)) {
    selectedLanguage.value = null;
  }
});

const appearanceViews = computed<readonly AppearanceView[]>(() => {
  const language = selectedLanguage.value;
  if (!language) {
    return appearances.value.map((appearance) => ({ appearance, roles: appearance.roles }));
  }
  return appearances.value.flatMap((appearance) => {
    const roles = appearance.roles
      .map((role) => ({
        ...role,
        credits: role.credits.filter((credit) => credit.language === language),
      }))
      .filter((role) => role.credits.length > 0);
    return roles.length > 0 ? [{ appearance, roles }] : [];
  });
});

// "Voiced by" summary: every actor once per language, with the number of titles they voice.
const voiceGroups = computed(() => {
  const groups = new Map<
    string | null,
    Map<number, { actor: VoiceActor; mediaIds: Set<number> }>
  >();
  for (const appearance of appearances.value) {
    for (const role of appearance.roles) {
      for (const credit of role.credits) {
        if (!credit.voiceActor) continue;
        const language = credit.language ?? null;
        const group = groups.get(language) ?? new Map();
        const entry = group.get(credit.voiceActor.id) ?? {
          actor: credit.voiceActor,
          mediaIds: new Set<number>(),
        };
        entry.mediaIds.add(appearance.mediaId);
        group.set(credit.voiceActor.id, entry);
        groups.set(language, group);
      }
    }
  }
  return [...groups.entries()]
    .map(([language, group]) => ({
      language,
      key: language ?? "",
      voices: [...group.values()]
        .map((entry) => ({ actor: entry.actor, titles: entry.mediaIds.size }))
        .toSorted((a, b) => b.titles - a.titles),
    }))
    .toSorted((a, b) => b.voices.length - a.voices.length);
});

// The usual case: a single actor voices the character, in one or more languages.
const soloVoice = computed(() => {
  const actors = new Map<
    number,
    { actor: VoiceActor; mediaIds: Set<number>; languages: Set<string> }
  >();
  for (const appearance of appearances.value) {
    for (const role of appearance.roles) {
      for (const credit of role.credits) {
        if (!credit.voiceActor) continue;
        const entry = actors.get(credit.voiceActor.id) ?? {
          actor: credit.voiceActor,
          mediaIds: new Set<number>(),
          languages: new Set<string>(),
        };
        entry.mediaIds.add(appearance.mediaId);
        if (credit.language) entry.languages.add(credit.language);
        actors.set(credit.voiceActor.id, entry);
      }
    }
  }
  const [only, ...others] = actors.values();
  return only && others.length === 0
    ? { actor: only.actor, titles: only.mediaIds.size, languages: [...only.languages] }
    : null;
});

// A larger cast shows one language at a time; the language with the biggest cast opens first.
const selectedVoiceKey = ref<string | null>(null);
const activeVoiceGroup = computed(
  () =>
    voiceGroups.value.find((group) => group.key === selectedVoiceKey.value) ?? voiceGroups.value[0],
);

function actorImage(actor: VoiceActor): string | null {
  return actor.profilePicture
    ? (mediaImage(actor.profilePicture, { storageBucket: "voice_actor_profile_pictures" }) ?? null)
    : null;
}

function voiceGroupLabel(language: string | null): string {
  return language ? getDisplayLanguage(language) : t("characterIdentity.unknownLanguage");
}

// Credits shown per title before "Show all".
const CREDIT_PREVIEW = 6;
const expandedTitles = ref(new Set<number>());

function toggleTitle(mediaId: number) {
  const next = new Set(expandedTitles.value);
  if (!next.delete(mediaId)) next.add(mediaId);
  expandedTitles.value = next;
}

// About three lines of text at the widest layout.
const ABOUT_CLAMP_THRESHOLD = 320;
const aboutExpanded = ref(false);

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

function appearanceBackdrop(appearance: CharacterAppearance) {
  if (appearance.contentType === "movie" || appearance.contentType === "tv") {
    const title = appearance.movie ?? appearance.show;
    return title?.backdrop ? mediaImage(title.backdrop, { tmdbSize: "w780" }) : null;
  }
  return appearance.game?.backdrop
    ? mediaImage(appearance.game.backdrop, { igdbSize: "screenshot_huge" })
    : null;
}

function appearanceYear(appearance: CharacterAppearance) {
  return (
    appearance.game?.releaseYear ??
    appearance.movie?.releaseYear ??
    appearance.show?.releaseYear ??
    null
  );
}

function kindLabel(appearance: CharacterAppearance): string {
  return t(
    appearance.contentType === "movie"
      ? "characterIdentity.kindMovie"
      : appearance.contentType === "tv"
        ? "characterIdentity.kindShow"
        : "characterIdentity.kindGame",
  );
}

function appearanceTitle(appearance: CharacterAppearance): string {
  return (
    appearance.title ??
    t(
      appearance.contentType === "movie"
        ? "characterIdentity.movieFallback"
        : appearance.contentType === "tv"
          ? "characterIdentity.showFallback"
          : "characterIdentity.gameFallback",
      { id: appearance.contentId },
    )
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

// Credits of every role of a title in one list. Each carries the role as credited when that differs
// from the page title, and the original performer its role dubs, so three Spider-Man roles stay
// distinguishable.
function creditTiles(view: AppearanceView) {
  return view.roles.flatMap((role) =>
    role.credits.map((credit) => {
      const credited = credit.characterName?.trim() || role.name;
      return {
        credit,
        alias: credited !== character.value?.name ? credited : null,
        performer: role.originalPerformer?.name ? role.originalPerformer : null,
        // A role's own page redirects back to this character, so the role leads to its title.
        rolePath: appearancePath(view.appearance),
      };
    }),
  );
}

const NuxtLink = resolveComponent("NuxtLink");

function voicePortrait(tile: ReturnType<typeof creditTiles>[number]) {
  const picture = tile.credit.voiceActor?.profilePicture;
  return picture ? mediaImage(picture, { storageBucket: "voice_actor_profile_pictures" }) : null;
}

function visibleTiles(view: AppearanceView) {
  const tiles = creditTiles(view);
  return expandedTitles.value.has(view.appearance.mediaId) ? tiles : tiles.slice(0, CREDIT_PREVIEW);
}

// Platforms and external links sit in the chip row under the title.
function hasLinks(view: AppearanceView) {
  return (
    Boolean(view.appearance.game?.slug) ||
    view.roles.some((role) => Boolean(role.igdbUrl || role.tvdbUrl || role.wikidataQid))
  );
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
