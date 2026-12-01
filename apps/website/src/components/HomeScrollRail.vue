<script setup lang="ts">
import { useResizeObserver, useScroll } from "@vueuse/core";
import { ChevronLeft, ChevronRight } from "lucide-vue-next";

const props = defineProps<{ id: string; label: string; variant?: "actor" }>();

const rail = ref<HTMLElement | null>(null);
const { arrivedState, measure } = useScroll(rail);
useResizeObserver(rail, measure);
const scrollLeft = useHistoryEntryState(`home-rail:${props.id}`, () => rail.value?.scrollLeft);
onMounted(() => {
  if (scrollLeft === undefined) return;
  rail.value?.scrollTo({ left: scrollLeft, behavior: "instant" });
  measure();
});

function scrollPage(direction: number) {
  if (!rail.value || (direction < 0 ? arrivedState.left : arrivedState.right)) return;
  rail.value.scrollBy({ left: direction * rail.value.clientWidth });
}
</script>

<template>
  <div
    class="group/rail relative [content-visibility:auto]"
    :class="
      variant === 'actor'
        ? '[contain-intrinsic-size:auto_12rem]'
        : '[contain-intrinsic-size:auto_22rem]'
    "
  >
    <div
      :id="id"
      ref="rail"
      class="flex snap-x snap-mandatory overflow-x-auto pb-4 motion-safe:scroll-smooth"
      :class="variant === 'actor' ? 'gap-6 pt-4 px-2 [scroll-padding-inline:0.5rem]' : 'gap-4'"
    >
      <slot />
    </div>

    <div
      v-if="!arrivedState.left || !arrivedState.right"
      class="pointer-events-none absolute inset-x-2 top-1/2 hidden -translate-y-1/2 items-center justify-between gap-2 opacity-0 transition-opacity motion-reduce:transition-none group-focus-within/rail:opacity-100 group-hover/rail:opacity-100 [@media(any-hover:hover)_and_(any-pointer:fine)]:flex"
    >
      <button
        v-for="direction in [-1, 1]"
        :key="direction"
        type="button"
        class="pointer-events-auto grid size-11 cursor-pointer place-items-center rounded-full border theme-border theme-surface-raised theme-text shadow-lg theme-hover-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-color-focus)] aria-disabled:cursor-default aria-disabled:opacity-50"
        :aria-label="`${label} · ${$t(direction === -1 ? 'admin.spreadsheet.previous' : 'admin.spreadsheet.next')}`"
        :aria-controls="id"
        :aria-disabled="direction === -1 ? arrivedState.left : arrivedState.right"
        @click="scrollPage(direction)"
      >
        <ChevronLeft v-if="direction === -1" class="size-5" aria-hidden="true" />
        <ChevronRight v-else class="size-5" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
