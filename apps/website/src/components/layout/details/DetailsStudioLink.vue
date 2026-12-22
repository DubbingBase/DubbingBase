<template>
  <DetailsActionButton
    :to="localePath(`/studio/${studio.id}`)"
    hover="primary"
    :title="$t('details.dubbingStudio')"
  >
    <StudioLogo
      :src="mediaImage(studio.logo_url, { storageBucket: 'studio_logos' })"
      :alt="studio.name ?? ''"
      class="w-6 text-xs"
    />
    <span
      class="font-medium text-sm theme-hover-primary-text transition-colors truncate max-w-[120px]"
      >{{ studio.name }}</span
    >
  </DetailsActionButton>
  <div class="h-6 w-px theme-surface-muted"></div>
</template>

<script setup lang="ts">
import StudioLogo from "~/components/studio/StudioLogo.vue";
import DetailsActionButton from "./DetailsActionButton.vue";
import { useMediaImage } from "~/composables/useMediaImage";

const mediaImage = useMediaImage();
const localePath = useLocalePath();
defineProps<{
  studio: { id: number; name?: string | null; logo_url?: string | null };
}>();
</script>
