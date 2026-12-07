<template>
  <div class="relative pr-5 sm:pr-0">
    <div
      ref="rail"
      class="flex gap-1.5 overflow-x-auto no-scrollbar rounded-xl py-1 outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-color-focus)] sm:gap-2 sm:pr-5"
      role="group"
      tabindex="0"
      :aria-label="t('common.filter')"
    >
      <button
        v-for="filter in filters"
        :key="filter.value"
        type="button"
        :data-filter="filter.value"
        class="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-transparent px-3 text-xs font-semibold leading-none transition theme-focus cursor-pointer sm:h-10 sm:gap-2 sm:px-4 sm:text-sm"
        :class="
          modelValue === filter.value
            ? 'theme-selected'
            : 'theme-surface-raised theme-text-secondary theme-hover-surface-muted theme-hover-border-strong'
        "
        :aria-pressed="modelValue === filter.value"
        @pointerdown="keepTouchFocus"
        @click="$emit('update:modelValue', filter.value)"
      >
        <component
          :is="filter.icon"
          class="h-4 w-4"
          :class="filterIconColors[filter.value]"
          aria-hidden="true"
        />
        {{ filter.label }}
      </button>
    </div>
    <span
      aria-hidden="true"
      class="pointer-events-none absolute inset-y-0 right-0 flex w-5 items-center justify-center bg-[var(--app-color-background)] sm:hidden"
    >
      <ChevronRightIcon class="h-3.5 w-3.5 theme-text-muted" />
    </span>
    <span
      aria-hidden="true"
      class="pointer-events-none absolute inset-y-0 right-0 z-10 hidden w-5 bg-gradient-to-l from-[var(--app-color-background)] to-transparent sm:block"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watchPostEffect, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronRight as ChevronRightIcon, Layers as LayersIcon } from "lucide-vue-next";
import type { SearchFilter } from "../utils/search-routes";
import {
  searchTypeColors,
  searchTypeIcons,
  searchTypeLabelKeys,
  searchTypeOptions,
} from "../utils/search-type-display";

const props = defineProps<{
  modelValue: SearchFilter;
}>();

defineEmits<{
  "update:modelValue": [value: SearchFilter];
}>();

const { t } = useI18n();
const rail = ref<HTMLElement | null>(null);

watchPostEffect(() => {
  const active = rail.value?.querySelector(`[data-filter="${props.modelValue}"]`);
  if (!rail.value || !active || !window.matchMedia("(width < 640px)").matches) return;
  const bounds = rail.value.getBoundingClientRect();
  const chip = active.getBoundingClientRect();
  if (chip.left < bounds.left) rail.value.scrollLeft += chip.left - bounds.left;
  else if (chip.right > bounds.right) rail.value.scrollLeft += chip.right - bounds.right;
});

/** Keep the text input focused when a touch user selects a filter. */
const keepTouchFocus = (event: PointerEvent): void => {
  if (event.pointerType === "touch") event.preventDefault();
};

const filterIconColors: Record<SearchFilter, string> = {
  all: "text-[var(--app-color-primary)]",
  ...searchTypeColors,
};

const filters = computed<Array<{ label: string; value: SearchFilter; icon: Component }>>(() => [
  { label: t("search.all"), value: "all", icon: LayersIcon },
  ...searchTypeOptions.map((type) => ({
    label: t(searchTypeLabelKeys[type]),
    value: type,
    icon: searchTypeIcons[type],
  })),
]);
</script>
