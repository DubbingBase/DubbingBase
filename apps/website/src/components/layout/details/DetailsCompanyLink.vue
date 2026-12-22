<template>
  <component
    :is="company.website_url ? 'a' : 'div'"
    v-bind="linkAttrs"
    class="inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium theme-border-subtle theme-border theme-surface theme-text-secondary"
    :class="company.website_url ? 'theme-hover-surface-muted theme-hover-primary-text' : ''"
    :title="$t('details.maker')"
  >
    <StudioLogo
      :src="mediaImage(company.logo_url, { storageBucket: 'studio_logos' })"
      :alt="company.name"
      class="w-6 text-xs"
    />
    <span class="truncate max-w-[120px]">{{ company.name }}</span>
  </component>
  <div class="h-6 w-px theme-surface-muted"></div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { MediaCompany } from "@app/shared-logic";
import StudioLogo from "~/components/studio/StudioLogo.vue";
import { useMediaImage } from "~/composables/useMediaImage";

const props = defineProps<{ company: MediaCompany }>();
const mediaImage = useMediaImage();

// There is no company page yet: the chip leads to the company's own website, when it has one.
const linkAttrs = computed(() =>
  props.company.website_url
    ? { href: props.company.website_url, target: "_blank", rel: "noopener noreferrer" }
    : {},
);
</script>
