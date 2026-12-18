<template>
  <div v-if="projects.length > 0 || original" class="flex flex-wrap gap-2">
    <NuxtLink v-if="original" :to="tabTarget('original')" :class="tabClass(original.active)">
      {{ $t("details.originalVersion") }}
      <span :class="countClass(original.active)">{{ original.count }}</span>
    </NuxtLink>
    <NuxtLink
      v-for="project in projects"
      :key="project.id"
      :to="tabTarget(project.id)"
      :class="tabClass(activeId === project.id)"
      @click="selectProject($event, project.language)"
    >
      {{ languageLabel(project.language) }}
      <span v-if="count" :class="countClass(activeId === project.id)">{{ count(project) }}</span>
    </NuxtLink>
  </div>
  <div v-else class="text-sm theme-text-muted font-medium">
    {{ $t("details.noDubbingProjects") }}
  </div>
</template>

<script setup lang="ts" generic="P extends { id: number; language?: string | null }">
const props = defineProps<{
  projects: P[];
  activeId: number;
  languageLabel: (code: string | undefined | null) => string;
  count?: (project: P) => number;
  /** Optional "original version" tab (movies and shows). */
  original?: { active: boolean; count: number } | null;
  /** Link to another route (e.g. the episode page) instead of the current one. */
  path?: string;
}>();

const emit = defineEmits<{ select: [language: string | null | undefined] }>();

function selectProject(event: MouseEvent, language: string | null | undefined) {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return;
  emit("select", language);
}

function tabTarget(dub: number | "original") {
  return props.path ? { path: props.path, query: { dub } } : { query: { dub } };
}

function tabClass(active: boolean): string[] {
  return [
    "px-4 py-2 rounded-lg text-sm font-medium transition-colors border theme-border-subtle theme-border flex items-center gap-1.5",
    active
      ? "theme-primary-bg theme-primary-border"
      : "theme-surface theme-text-secondary theme-hover-surface-muted",
  ];
}

function countClass(active: boolean): string[] {
  return [
    "text-xs px-1.5 py-0.5 rounded-full font-medium transition-colors",
    // Active: the tab's own on-primary text colour on the plain primary background, outlined so the
    // badge still reads as a pill. Black text on a darkened primary failed contrast in the light theme.
    active
      ? "text-[var(--app-color-on-primary)] ring-1 ring-inset ring-current/50"
      : "theme-surface-raised theme-surface-muted theme-text-muted",
  ];
}
</script>
