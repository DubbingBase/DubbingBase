<template>
  <!-- Logos are drawn for light backgrounds (some are near-black on transparency), so the tile
       stays white in both themes. It is round so that circular logos leave no white corners. -->
  <div
    class="aspect-square shrink-0 rounded-full overflow-hidden flex items-center justify-center border theme-border-subtle"
    :class="src ? 'bg-white' : 'theme-surface-muted'"
  >
    <img
      v-if="src"
      ref="image"
      :src="src"
      :alt="alt"
      :loading="loading"
      decoding="async"
      class="w-full h-full object-contain"
      :class="isSquare ? '' : 'p-[12%]'"
      @load="measure"
    />
    <span v-else class="font-bold uppercase theme-text-muted">{{ alt.charAt(0) }}</span>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, useTemplateRef, watch } from "vue";

const props = withDefaults(
  defineProps<{ src?: string; alt?: string; loading?: "lazy" | "eager" }>(),
  { src: undefined, alt: "", loading: "lazy" },
);

// Square files (badges, app-style icons) fill the circle; wordmarks need room to avoid clipping.
const isSquare = ref(false);
const image = useTemplateRef<HTMLImageElement>("image");

function measure() {
  const element = image.value;
  if (!element?.naturalWidth) return;
  const ratio = element.naturalWidth / element.naturalHeight;
  isSquare.value = ratio > 0.95 && ratio < 1.05;
}

// A server-rendered image can finish loading before hydration attaches the load listener.
onMounted(measure);
watch(
  () => props.src,
  () => {
    isSquare.value = false;
  },
);
</script>
