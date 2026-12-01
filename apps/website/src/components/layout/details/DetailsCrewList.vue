<template>
  <!-- A project can credit hundreds of people: render one bounded page of cards at a time. -->
  <PaginatedResponsiveGrid
    :items="members"
    :item-key="(member) => member.key"
    :page-size="MEDIA_CAST_PAGE_SIZE"
    grid-class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
  >
    <template #default="{ item: member }">
      <div
        class="theme-surface-overlay theme-border-subtle theme-border flex items-center gap-4 rounded-2xl border p-4 shadow-md"
      >
        <component
          :is="member.hasCredits ? NuxtLink : 'div'"
          v-bind="
            member.hasCredits
              ? { to: localePath(`/voice-actor/${member.id}`), 'aria-label': member.name }
              : {}
          "
          class="theme-surface-muted theme-border-subtle theme-border flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border"
        >
          <img
            v-if="member.picture"
            :src="mediaImage(member.picture, { storageBucket: 'voice_actor_profile_pictures' })"
            :alt="member.hasCredits ? member.name : ''"
            class="h-full w-full object-cover"
            loading="lazy"
            decoding="async"
          />
          <span v-else class="theme-text-muted text-sm font-bold">{{ member.initials }}</span>
        </component>
        <div class="min-w-0 flex-1">
          <NuxtLink
            v-if="member.hasCredits"
            :to="localePath(`/voice-actor/${member.id}`)"
            class="theme-text theme-hover-primary-text block truncate text-sm font-bold transition-colors"
          >
            {{ member.name }}
          </NuxtLink>
          <p v-else class="theme-text block truncate text-sm font-bold">{{ member.name }}</p>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <AppChip v-for="job in member.jobs" :key="job" size="xs">{{ job }}</AppChip>
          </div>
        </div>
      </div>
    </template>
  </PaginatedResponsiveGrid>
</template>

<script setup lang="ts">
import type { DubbingProjectCrewMember } from "@app/shared-logic";
import { NuxtLink } from "#components";
import AppChip from "../../AppChip.vue";
import { useCrewJobLabel } from "~/composables/useCrewJobLabel";
import { useMediaImage } from "~/composables/useMediaImage";
import { MEDIA_CAST_PAGE_SIZE } from "~/utils/media-cast";

const props = defineProps<{ crew: readonly DubbingProjectCrewMember[] }>();

const mediaImage = useMediaImage();
const localePath = useLocalePath();
const { t } = useI18n();
const jobLabel = useCrewJobLabel();

// One card per person, listing every job they hold on the project.
const members = computed(() => {
  const byPerson = new Map<
    number,
    {
      key: number;
      id: number;
      name: string;
      initials: string;
      picture: string | null;
      hasCredits: boolean;
      jobs: string[];
    }
  >();
  for (const member of props.crew) {
    const person = member.person;
    if (!person) continue;
    const name = [person.firstname, person.lastname].filter(Boolean).join(" ");
    const job = member.job ? jobLabel(member.job) : t("common.team");
    const existing = byPerson.get(person.id);
    if (existing) {
      if (!existing.jobs.includes(job)) existing.jobs.push(job);
      continue;
    }
    byPerson.set(person.id, {
      key: person.id,
      id: person.id,
      name,
      initials: [person.firstname, person.lastname]
        .map((part) => (part ? Array.from(part.trim())[0] : undefined))
        .filter(Boolean)
        .join(""),
      picture: person.profile_picture ?? null,
      hasCredits: person.has_credits === true,
      jobs: [job],
    });
  }
  return [...byPerson.values()].sort((left, right) => left.name.localeCompare(right.name));
});
</script>
