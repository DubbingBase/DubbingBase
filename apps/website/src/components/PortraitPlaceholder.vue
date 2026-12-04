<template>
  <div
    class="flex h-full w-full items-center justify-center theme-text-muted"
    :role="initials ? 'img' : undefined"
    :aria-label="initials ? name || undefined : undefined"
    :aria-hidden="initials ? undefined : 'true'"
  >
    <span
      v-if="initials"
      aria-hidden="true"
      class="select-none font-bold"
      :class="compact ? 'text-lg' : 'text-xl sm:text-3xl'"
      >{{ initials }}</span
    >
    <UserIcon
      v-else
      :class="compact ? 'h-8 w-8 opacity-50' : 'h-6 w-6 opacity-50 sm:h-8 sm:w-8'"
      aria-hidden="true"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * The one fallback for a portrait without a photo: initials when the person or character is
 * named, the person icon when no name is known. Never a "?". It fills its parent, which owns the
 * shape, border and background; `compact` is for the fixed round avatars.
 */
import { UserIcon } from "lucide-vue-next";
import { computed } from "vue";
import { getInitials } from "~/utils/cast-workspace";

const props = defineProps<{ name?: string | null; compact?: boolean }>();
const initials = computed(() => getInitials(props.name ?? ""));
</script>
