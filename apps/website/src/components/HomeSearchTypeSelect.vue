<template>
  <div ref="root" class="relative min-w-0 sm:shrink-0">
    <button
      :id="controlId"
      type="button"
      :data-testid="controlId"
      :aria-expanded="open"
      :aria-controls="`${controlId}-list`"
      :aria-label="`${t('home.hero.searchTypeLabel')}, ${labelFor(modelValue)}`"
      :title="labelFor(modelValue)"
      class="flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-full py-2 pl-3 pr-2 text-sm font-semibold theme-text transition theme-hover-surface-muted theme-focus sm:min-h-0 md:py-2.5 md:pl-4 md:text-base"
      @click="open = !open"
      @keydown.down.prevent="move(1)"
      @keydown.up.prevent="move(-1)"
      @keydown.esc="open = false"
    >
      <component
        :is="searchTypeIcons[modelValue]"
        class="h-4 w-4 shrink-0 md:h-5 md:w-5"
        :class="searchTypeColors[modelValue]"
        aria-hidden="true"
      />
      <span class="truncate">{{ labelFor(modelValue) }}</span>
      <ChevronDownIcon
        class="size-4 shrink-0 theme-text-muted transition-transform"
        :class="open ? 'rotate-180' : ''"
        aria-hidden="true"
      />
    </button>
    <ul
      v-show="open"
      :id="`${controlId}-list`"
      class="absolute left-0 top-full z-20 mt-2 max-h-60 min-w-48 overflow-y-auto overscroll-contain rounded-2xl border p-1 shadow-xl theme-surface-raised theme-border sm:max-h-none"
    >
      <li v-for="option in searchTypeOptions" :key="option">
        <button
          type="button"
          :aria-current="option === modelValue ? 'true' : undefined"
          class="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium transition theme-hover-surface-muted theme-focus sm:min-h-0"
          :class="option === modelValue ? 'theme-selected' : 'theme-text-secondary'"
          @click="select(option)"
        >
          <component
            :is="searchTypeIcons[option]"
            class="h-4 w-4"
            :class="searchTypeColors[option]"
            aria-hidden="true"
          />
          {{ labelFor(option) }}
        </button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { onClickOutside } from "@vueuse/core";
import { ChevronDown as ChevronDownIcon } from "lucide-vue-next";
import {
  searchTypeColors,
  searchTypeIcons,
  searchTypeLabelKeys,
  searchTypeOptions,
  type SearchMediaType,
} from "../utils/search-type-display";

const props = withDefaults(defineProps<{ modelValue: SearchMediaType; controlId?: string }>(), {
  controlId: "home-search-type",
});
const emit = defineEmits<{ "update:modelValue": [value: SearchMediaType] }>();

const { t } = useI18n();
const open = ref(false);
const root = ref<HTMLElement | null>(null);
onClickOutside(root, () => {
  open.value = false;
});

const labelFor = (type: SearchMediaType): string => t(searchTypeLabelKeys[type]);

const select = (type: SearchMediaType): void => {
  emit("update:modelValue", type);
  open.value = false;
};

/** Arrow keys cycle the value without opening the list, like a native select. */
const move = (step: number): void => {
  const index = searchTypeOptions.indexOf(props.modelValue);
  const next =
    searchTypeOptions[(index + step + searchTypeOptions.length) % searchTypeOptions.length];
  if (next) emit("update:modelValue", next);
};
</script>
