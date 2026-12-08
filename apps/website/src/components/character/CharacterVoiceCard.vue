<template>
  <NuxtLink
    :to="localePath(`/voice-actor/${actorId}`)"
    :class="[
      'group border-app-border-subtle bg-app-surface hover:border-app-border-strong block overflow-hidden rounded-2xl border shadow-sm transition-colors',
      variant === 'strip' ? 'w-40 shrink-0 snap-start sm:w-44' : 'flex',
    ]"
  >
    <span
      :class="[
        'bg-app-surface-muted relative block shrink-0 overflow-hidden',
        variant === 'strip' ? 'aspect-[4/5] w-full' : 'aspect-[4/5] w-24 sm:w-28',
      ]"
    >
      <img
        v-if="image"
        :src="image"
        :alt="name"
        class="size-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-105"
        loading="lazy"
        decoding="async"
      />
      <span
        v-else
        class="text-app-text-muted flex size-full items-center justify-center text-4xl font-bold"
        aria-hidden="true"
      >
        {{ initials }}
      </span>
    </span>
    <span :class="['min-w-0 flex-1', variant === 'strip' ? 'block p-3' : 'flex flex-col p-4']">
      <span
        :class="[
          'group-hover:text-app-primary block font-semibold transition-colors',
          variant === 'strip' ? 'truncate text-sm' : 'text-lg leading-tight',
        ]"
      >
        {{ name }}
      </span>
      <span class="text-app-text-muted mt-0.5 block text-xs">
        {{ titles }} {{ $t("characterIdentity.statTitles", titles) }}
      </span>
      <span v-if="languages.length > 0" class="mt-3 flex flex-wrap gap-1.5">
        <AppChip v-for="language in languages" :key="language" size="xs">{{ language }}</AppChip>
      </span>
      <span
        v-if="variant === 'featured'"
        class="text-app-primary mt-auto flex items-center gap-1 pt-4 text-sm font-medium"
      >
        {{ $t("characterIdentity.viewProfile") }}
        <ChevronRightIcon class="size-4" aria-hidden="true" />
      </span>
    </span>
  </NuxtLink>
</template>

<script setup lang="ts">
import { ChevronRightIcon } from "lucide-vue-next";
import AppChip from "../AppChip.vue";

withDefaults(
  defineProps<{
    actorId: number;
    name: string;
    initials: string;
    image: string | null;
    /** Number of titles in which the actor voices the character. */
    titles: number;
    /** Languages shown as chips (already localized). */
    languages?: readonly string[];
    /** "strip" is a portrait card of a horizontal row; "featured" is the single-actor card. */
    variant?: "strip" | "featured";
  }>(),
  { languages: () => [], variant: "strip" },
);

const localePath = useLocalePath();
</script>
