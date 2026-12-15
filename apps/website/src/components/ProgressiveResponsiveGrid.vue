<script setup lang="ts" generic="T">
import { computed, ref, watch } from "vue";
import ShowMoreButton from "./ShowMoreButton.vue";

const props = withDefaults(
  defineProps<{
    items: readonly T[];
    totalItems?: number;
    batchSize?: number;
    loading?: boolean;
    gridClass?: string;
    itemKey?: (item: T, index: number) => string | number;
    showMoreLabel?: string;
  }>(),
  {
    totalItems: undefined,
    batchSize: 48,
    loading: false,
    gridClass: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4",
    itemKey: undefined,
    showMoreLabel: undefined,
  },
);

const emit = defineEmits<{
  showMore: [nextCount: number];
}>();

defineSlots<{
  default(props: { item: T; index: number }): unknown;
}>();

const safeBatchSize = computed(() => Math.max(1, props.batchSize));
const isExternallySliced = computed(() => props.totalItems !== undefined);
const localVisibleCount = ref(safeBatchSize.value);

watch(
  () => [props.items, safeBatchSize.value] as const,
  ([, batchSize]) => {
    if (!isExternallySliced.value) {
      localVisibleCount.value = batchSize;
    }
  },
  { deep: false },
);

const visibleItems = computed(() => {
  if (isExternallySliced.value) return props.items;
  return props.items.slice(0, localVisibleCount.value);
});

const resolvedTotalItems = computed(() => props.totalItems ?? props.items.length);
const remainingCount = computed(() =>
  Math.max(0, resolvedTotalItems.value - visibleItems.value.length),
);

function revealMore() {
  if (props.loading || remainingCount.value === 0) return;
  const nextCount = visibleItems.value.length + safeBatchSize.value;
  if (!isExternallySliced.value) {
    localVisibleCount.value = nextCount;
  }
  emit("showMore", nextCount);
}
</script>

<template>
  <div>
    <div :class="gridClass">
      <template v-for="(item, index) in visibleItems" :key="itemKey?.(item, index) ?? index">
        <slot :item="item" :index="index" />
      </template>
    </div>

    <ShowMoreButton
      :remaining-count="remainingCount"
      :loading="loading"
      :label="showMoreLabel"
      @click="revealMore"
    />
  </div>
</template>
