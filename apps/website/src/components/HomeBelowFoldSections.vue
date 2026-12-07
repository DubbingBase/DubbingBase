<template>
  <div class="space-y-8 md:space-y-12">
    <!-- Trending Games -->
    <!-- Card links use document navigation so the browser can restore Home on Back. -->
    <section v-if="!errorGames">
      <h2 class="text-xl md:text-2xl font-bold mb-4 md:mb-6 theme-text tracking-wide">
        {{ $t("game.trendingGames", "Jeux du moment") }}
      </h2>
      <div v-if="isLoadingGames" class="home-card-rail flex gap-3 overflow-x-auto pb-4 sm:gap-4">
        <div
          v-for="i in 4"
          :key="i"
          class="h-54 w-36 theme-surface-muted animate-pulse rounded-xl flex-shrink-0 sm:h-72 sm:w-48"
        ></div>
      </div>
      <HomeScrollRail v-else id="home-games" :label="$t('game.trendingGames')">
        <div
          v-for="game in trendingGames"
          :key="game.id"
          class="w-36 flex-shrink-0 snap-start sm:w-48"
        >
          <NuxtLink
            external
            :to="localePath('/game/' + game.id)"
            class="group transition-transform hover:-translate-y-1 block"
          >
            <div
              class="relative h-54 w-full rounded-xl overflow-hidden mb-3 theme-surface-muted sm:h-72"
            >
              <NuxtImg
                v-if="game.cover?.image_id || game.cover?.url"
                :src="
                  mediaImage(game.cover?.image_id || game.cover?.url, { igdbSize: 'cover_big' })
                "
                :alt="game.name"
                format="webp"
                class="object-cover w-full h-full transition duration-300"
                loading="lazy"
                decoding="async"
              />
            </div>
            <h3 class="font-semibold text-sm theme-text line-clamp-2">
              {{ game.name }}
            </h3>
          </NuxtLink>
        </div>
      </HomeScrollRail>
    </section>

    <!-- Trending Voice Actors -->
    <section v-if="!errorTrendingVoiceActors">
      <h2 class="text-xl md:text-2xl font-bold mb-4 md:mb-6 theme-text tracking-wide">
        {{ $t("home.trendingVoiceActors30Days") }}
      </h2>
      <div
        v-if="isLoadingTrendingVoiceActors"
        class="home-actor-rail flex gap-4 overflow-x-auto pb-4 pt-4 px-2"
      >
        <div v-for="i in 4" :key="i" class="w-36 flex-shrink-0 flex flex-col items-center gap-3">
          <div class="w-28 h-28 theme-surface-muted rounded-full animate-pulse"></div>
          <div class="h-4 w-20 theme-surface-muted rounded animate-pulse"></div>
        </div>
      </div>
      <HomeScrollRail
        v-else
        id="home-trending-actors"
        :label="$t('home.trendingVoiceActors30Days')"
        variant="actor"
      >
        <div v-for="va in trendingVoiceActors" :key="va.id" class="w-36 flex-shrink-0 snap-start">
          <NuxtLink
            external
            :to="localePath('/voice-actor/' + va.id)"
            class="flex flex-col items-center gap-3 group transition-transform hover:-translate-y-1 relative"
          >
            <div
              class="absolute top-0 right-2 bg-gradient-to-br from-cyan-400 to-blue-600 text-white text-xs font-bold px-2 py-0.5 rounded-full shadow-lg border-2 border-white theme-border flex items-center justify-center min-w-[28px] z-10 transition-transform group-hover:scale-110 group-hover:rotate-6"
            >
              {{ va.work_count }}
            </div>
            <div
              class="relative w-28 h-28 rounded-full overflow-hidden theme-surface-muted border-2 border-transparent theme-hover-primary-border transition-colors shadow-md"
            >
              <NuxtImg
                v-if="va.profile_picture"
                :src="
                  mediaImage(va.profile_picture, { storageBucket: 'voice_actor_profile_pictures' })
                "
                :alt="va.firstname + ' ' + va.lastname"
                format="webp"
                class="object-cover w-full h-full"
                loading="lazy"
                decoding="async"
              />
              <div
                v-else
                class="w-full h-full flex items-center justify-center theme-surface-muted theme-text-muted text-3xl font-bold uppercase"
              >
                {{ va.firstname?.[0] }}{{ va.lastname?.[0] }}
              </div>
            </div>
            <h3 class="font-semibold text-sm text-center theme-text w-full px-2">
              {{ va.firstname }} {{ va.lastname }}
            </h3>
          </NuxtLink>
        </div>
      </HomeScrollRail>
    </section>

    <!-- Top Voice Actors -->
    <section v-if="!errorTopVoiceActors">
      <h2 class="text-xl md:text-2xl font-bold mb-4 md:mb-6 theme-text tracking-wide">
        {{ $t("home.topVoiceActors") }}
      </h2>
      <div
        v-if="isLoadingTopVoiceActors"
        class="home-actor-rail flex gap-4 overflow-x-auto pb-4 pt-4 px-2"
      >
        <div v-for="i in 4" :key="i" class="w-36 flex-shrink-0 flex flex-col items-center gap-3">
          <div class="w-28 h-28 theme-surface-muted rounded-full animate-pulse"></div>
          <div class="h-4 w-20 theme-surface-muted rounded animate-pulse"></div>
        </div>
      </div>
      <HomeScrollRail
        v-else
        id="home-top-actors"
        :label="$t('home.topVoiceActors')"
        variant="actor"
      >
        <div v-for="va in topVoiceActors" :key="va.id" class="w-36 flex-shrink-0 snap-start">
          <NuxtLink
            external
            :to="localePath('/voice-actor/' + va.id)"
            class="flex flex-col items-center gap-3 group transition-transform hover:-translate-y-1"
          >
            <div
              class="relative w-28 h-28 rounded-full overflow-hidden theme-surface-muted border-2 border-transparent theme-hover-primary-border transition-colors shadow-md"
            >
              <NuxtImg
                v-if="va.profile_picture"
                :src="
                  mediaImage(va.profile_picture, { storageBucket: 'voice_actor_profile_pictures' })
                "
                :alt="va.firstname + ' ' + va.lastname"
                format="webp"
                class="object-cover w-full h-full"
                loading="lazy"
                decoding="async"
              />
              <div
                v-else
                class="w-full h-full flex items-center justify-center theme-surface-muted theme-text-muted text-3xl font-bold uppercase"
              >
                {{ va.firstname?.[0] }}{{ va.lastname?.[0] }}
              </div>
            </div>
            <h3 class="font-semibold text-sm text-center theme-text w-full px-2">
              {{ va.firstname }} {{ va.lastname }}
            </h3>
          </NuxtLink>
        </div>
      </HomeScrollRail>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { HomeDataPayload } from "@app/shared-logic";
import { toRefs } from "vue";
import { useMediaImage } from "~/composables/useMediaImage";

const mediaImage = useMediaImage();

type Props = {
  hydrateOnVisible?: boolean;
  trendingGames: HomeDataPayload["trendingGames"];
  isLoadingGames: boolean;
  errorGames: HomeDataPayload["errorGames"];
  trendingVoiceActors: HomeDataPayload["trendingVoiceActors"];
  isLoadingTrendingVoiceActors: boolean;
  errorTrendingVoiceActors: HomeDataPayload["errorTrendingVoiceActors"];
  topVoiceActors: HomeDataPayload["topVoiceActors"];
  isLoadingTopVoiceActors: boolean;
  errorTopVoiceActors: HomeDataPayload["errorTopVoiceActors"];
};

const props = defineProps<Props>();
const localePath = useLocalePathPrefix();

const {
  trendingGames,
  isLoadingGames,
  errorGames,
  trendingVoiceActors,
  isLoadingTrendingVoiceActors,
  errorTrendingVoiceActors,
  topVoiceActors,
  isLoadingTopVoiceActors,
  errorTopVoiceActors,
} = toRefs(props);
</script>

<style scoped>
.home-card-rail {
  content-visibility: auto;
  contain-intrinsic-size: auto 17rem;
}

@media (min-width: 640px) {
  .home-card-rail {
    contain-intrinsic-size: auto 22rem;
  }
}

.home-actor-rail {
  content-visibility: auto;
  contain-intrinsic-size: auto 12rem;
}
</style>
