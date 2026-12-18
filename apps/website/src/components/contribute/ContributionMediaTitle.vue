<template>
  <NuxtLink
    v-if="path"
    :to="localePath(path)"
    target="_blank"
    rel="noopener"
    class="theme-primary-text underline"
  >
    {{ label }}
  </NuxtLink>
  <span v-else>{{ label }}</span>
</template>

<script setup lang="ts">
import { computed, toRef } from "vue";
import {
  mediaPagePath,
  useContributionMediaTitle,
} from "../../composables/useContributionMediaTitle";
import type { MediaRef } from "../../utils/contribution-tasks";

const props = defineProps<{ media: MediaRef }>();
const localePath = useLocalePath();
const title = useContributionMediaTitle(toRef(props, "media"));
const path = computed(() => mediaPagePath(props.media));
const label = computed(() => title.value ?? `${props.media.kind} #${props.media.contentId}`);
</script>
