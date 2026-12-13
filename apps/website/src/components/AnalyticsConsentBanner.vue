<template>
  <section
    v-if="ready && (!consent || settingsOpen)"
    class="ph-no-capture fixed inset-x-0 bottom-0 z-50 p-3 sm:p-5"
    aria-labelledby="analytics-consent-title"
  >
    <div
      class="mx-auto max-w-2xl max-h-[85dvh] overflow-y-auto rounded-2xl border theme-border-subtle theme-surface-raised theme-text p-4 shadow-xl sm:p-6"
    >
      <h2 id="analytics-consent-title" class="text-lg font-semibold">
        {{ t("analyticsConsent.title") }}
      </h2>
      <p class="mt-2 text-sm theme-text-secondary">
        {{ t("analyticsConsent.description") }}
        <NuxtLink :to="localePath('/privacy')" class="theme-primary-text underline">
          {{ t("footer.privacy") }}
        </NuxtLink>
      </p>
      <fieldset v-if="settingsOpen" class="mt-4 space-y-3">
        <legend class="sr-only">{{ t("analyticsConsent.settings") }}</legend>
        <label class="flex items-start gap-3 text-sm">
          <input v-model="analytics" type="checkbox" class="mt-1 size-4" />
          <span>
            <strong>{{ t("analyticsConsent.analytics") }}</strong>
            <span class="block theme-text-secondary">{{ t("analyticsConsent.analyticsBody") }}</span>
          </span>
        </label>
        <label class="flex items-start gap-3 text-sm">
          <input v-model="replay" :disabled="!analytics" type="checkbox" class="mt-1 size-4" />
          <span>
            <strong>{{ t("analyticsConsent.replay") }}</strong>
            <span class="block theme-text-secondary">{{ t("analyticsConsent.replayBody") }}</span>
          </span>
        </label>
      </fieldset>
      <div class="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <button
          type="button"
          class="min-h-11 rounded-xl border theme-border theme-focus px-4 py-2 text-sm font-semibold theme-hover-surface-muted"
          @click="saveConsent(false, false)"
        >
          {{ t("analyticsConsent.reject") }}
        </button>
        <button
          type="button"
          class="min-h-11 rounded-xl border theme-border theme-focus px-4 py-2 text-sm font-semibold theme-hover-surface-muted"
          @click="saveConsent(true, true)"
        >
          {{ t("analyticsConsent.accept") }}
        </button>
        <button
          v-if="!settingsOpen"
          type="button"
          class="col-span-2 min-h-11 rounded-xl border theme-border theme-focus px-4 py-2 text-sm"
          @click="settingsOpen = true"
        >
          {{ t("analyticsConsent.settings") }}
        </button>
        <button
          v-else
          type="button"
          class="col-span-2 min-h-11 rounded-xl border theme-border theme-focus px-4 py-2 text-sm"
          @click="saveConsent(analytics, replay)"
        >
          {{ t("analyticsConsent.save") }}
        </button>
        <button
          v-if="settingsOpen && consent"
          type="button"
          class="col-span-2 min-h-11 rounded-xl theme-focus px-4 py-2 text-sm"
          @click="settingsOpen = false"
        >
          {{ t("analyticsConsent.cancel") }}
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
const { t } = useI18n();
const localePath = useLocalePath();
const { consent, ready, settingsOpen, saveConsent } = useAnalyticsConsent();
const analytics = ref(false);
const replay = ref(false);

watch(settingsOpen, (open) => {
  if (open) {
    analytics.value = consent.value?.analytics ?? false;
    replay.value = consent.value?.replay ?? false;
  }
});
watch(analytics, (enabled) => {
  if (!enabled) replay.value = false;
});
watch(consent, (choice) => {
  if (settingsOpen.value) {
    analytics.value = choice?.analytics ?? false;
    replay.value = choice?.replay ?? false;
  }
});
</script>
