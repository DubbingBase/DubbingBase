<template>
  <div
    class="bg-app-surface-muted border-app-border-subtle relative block aspect-[2/3] shrink-0 overflow-hidden rounded-xl border"
    :class="size ? SIZES[size] : undefined"
  >
    <img
      v-if="src"
      :key="src"
      :src="src"
      :data-character-image-source="imageSource"
      :alt="alt ?? name ?? ''"
      :data-character-image-source="imageSource ?? undefined"
      class="size-full object-cover object-top"
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      @error="emit('error')"
    />
    <PortraitPlaceholder v-else :name="name" />
    <slot />
  </div>
</template>

<script setup lang="ts">
/**
 * The one portrait of a person or a character: always a 2:3 rectangle, cropped from the top so
 * faces keep the same ratio whatever the source image, with initials when there is no image.
 * Size it with `size` or from the parent's width classes; the height always follows the ratio.
 * Anything in the default slot (a badge, for instance) overlays the image. The root is a `div`:
 * the placeholder and badges are blocks, which html-validate rejects inside a `span`.
 */
import PortraitPlaceholder from "./PortraitPlaceholder.vue";
import type { CharacterImage } from "../composables/useCharacterImages";

const SIZES = { sm: "w-16", md: "w-24", lg: "w-32" } as const;

withDefaults(
  defineProps<{
    src?: string | null;
    imageSource?: CharacterImage["source"];
    name?: string | null;
    alt?: string | null;
    /** Provider the image came from, exposed as `data-character-image-source` for tests. */
    imageSource?: string | null;
    size?: keyof typeof SIZES;
  }>(),
  { src: null, name: null, alt: null, imageSource: null, size: undefined },
);
const emit = defineEmits<{ error: [] }>();
</script>
