<template>
  <DetailsActionButton :to="localePath(`/studio/${studio.id}`)" hover="primary" :title="title">
    <StudioLogo
      :src="mediaImage(studio.logo_url, { storageBucket: 'studio_logos' })"
      :alt="studio.name ?? ''"
      class="w-6 text-xs"
    />
    <span
      class="font-medium text-sm theme-hover-primary-text transition-colors truncate max-w-[120px]"
      >{{ studio.name }}</span
    >
    <span v-if="studio.roles && !studio.roles.includes('studio')" class="text-xs opacity-75">{{
      title
    }}</span>
  </DetailsActionButton>
  <div class="h-6 w-px theme-surface-muted"></div>
</template>

<script setup lang="ts">
import StudioLogo from "~/components/studio/StudioLogo.vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import DetailsActionButton from "./DetailsActionButton.vue";
import { useMediaImage } from "~/composables/useMediaImage";

const mediaImage = useMediaImage();
const localePath = useLocalePath();
const props = defineProps<{
  studio: {
    id: number;
    name?: string | null;
    logo_url?: string | null;
    roles?: string[] | null;
  };
}>();

// A project's company is not always a dubbing studio: a toy's maker, for instance.
const { t } = useI18n();
const title = computed(() => {
  const roles = props.studio.roles ?? [];
  if (roles.length === 0 || roles.includes("studio")) return t("details.dubbingStudio");
  return roles.map((role) => t(`companyRole.${role}`)).join(", ");
});
</script>
