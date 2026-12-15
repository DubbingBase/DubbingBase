<script setup lang="ts">
import { ChevronDown as ChevronDownIcon, Loader2 as Loader2Icon } from "lucide-vue-next";

const props = withDefaults(
  defineProps<{
    remainingCount: number;
    loading?: boolean;
    label?: string;
  }>(),
  {
    loading: false,
    label: undefined,
  },
);

const emit = defineEmits<{
  click: [];
}>();

function handleClick() {
  if (props.loading || props.remainingCount <= 0) return;
  emit("click");
}
</script>

<template>
  <div v-if="remainingCount > 0" class="mt-6 flex justify-center">
    <button
      type="button"
      :disabled="loading"
      class="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border theme-border theme-surface-overlay px-5 py-2.5 text-sm font-semibold theme-text shadow-sm transition theme-hover-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-color-focus)] disabled:cursor-wait disabled:opacity-60 cursor-pointer"
      @click="handleClick"
    >
      <Loader2Icon v-if="loading" aria-hidden="true" class="h-4 w-4 animate-spin" />
      <ChevronDownIcon v-else aria-hidden="true" class="h-4 w-4" />
      <span>
        {{
          label ??
          $t("common.showMoreRemaining", {
            remaining: remainingCount,
          })
        }}
      </span>
    </button>
  </div>
</template>
