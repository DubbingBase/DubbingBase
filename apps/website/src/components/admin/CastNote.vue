<template>
  <AdminFormField :label="$t('projectEditor.castNote')" for-id="cast-detail-note">
    <input
      id="cast-detail-note"
      v-model="note"
      type="text"
      enterkeyhint="done"
      class="h-11 w-full rounded-xl border theme-border theme-input px-4 text-base sm:text-sm theme-text focus:outline-none focus:ring-2 focus:ring-[var(--app-color-focus)]"
    />
  </AdminFormField>
</template>

<script setup lang="ts">
/** Free-text note of a cast role. */
const note = defineModel<string>("note", { required: true });
</script>
