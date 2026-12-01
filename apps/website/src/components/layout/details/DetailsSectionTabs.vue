<template>
  <div role="tablist" :aria-label="label" class="mb-6 flex flex-wrap gap-2">
    <button
      v-for="tab in tabs"
      :id="`${idPrefix}-tab-${tab.key}`"
      :key="tab.key"
      type="button"
      role="tab"
      :aria-selected="modelValue === tab.key"
      :aria-controls="`${idPrefix}-panel-${tab.key}`"
      :tabindex="modelValue === tab.key ? 0 : -1"
      :class="tabClass(modelValue === tab.key)"
      @click="emit('update:modelValue', tab.key)"
      @keydown.right.prevent="move(1)"
      @keydown.left.prevent="move(-1)"
    >
      {{ tab.label }}
      <span :class="countClass(modelValue === tab.key)">{{ tab.count }}</span>
    </button>
  </div>
</template>

<script setup lang="ts" generic="K extends string">
const props = defineProps<{
  modelValue: K;
  tabs: { key: K; label: string; count: number }[];
  label: string;
  /** Prefix of the ids the panels use for aria-controls / aria-labelledby. */
  idPrefix: string;
}>();
const emit = defineEmits<{ "update:modelValue": [key: K] }>();

function move(step: number) {
  const index = props.tabs.findIndex((tab) => tab.key === props.modelValue);
  const next = props.tabs[(index + step + props.tabs.length) % props.tabs.length];
  if (!next) return;
  emit("update:modelValue", next.key);
  // The newly selected tab takes focus, as the tabs pattern expects.
  void nextTick(() => document.getElementById(`${props.idPrefix}-tab-${next.key}`)?.focus());
}

// Same look as the dubbing-language tabs above the cast.
function tabClass(active: boolean): string[] {
  return [
    "px-4 py-2 rounded-lg text-sm font-medium transition-colors border theme-border-subtle theme-border flex items-center gap-1.5 theme-focus",
    active
      ? "theme-primary-bg theme-primary-border"
      : "theme-surface theme-text-secondary theme-hover-surface-muted",
  ];
}

function countClass(active: boolean): string[] {
  return [
    "text-xs px-1.5 py-0.5 rounded-full font-medium transition-colors",
    active
      ? "text-[var(--app-color-on-primary)] ring-1 ring-inset ring-current/50"
      : "theme-surface-raised theme-surface-muted theme-text-muted",
  ];
}
</script>
