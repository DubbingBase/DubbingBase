<template>
  <section class="theme-surface-overlay rounded-2xl border theme-border p-6 space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="text-lg font-bold theme-text">{{ t("admin.queue.creditReview.title") }}</h3>
      <button class="text-sm theme-text underline" type="button" @click="loadFirstPage">
        {{ t("common.refresh") }}
      </button>
    </div>

    <p v-if="error" role="alert" class="theme-status-danger-text text-sm">{{ error }}</p>
    <p v-else-if="status === 'pending'" class="theme-text-muted text-sm">
      {{ t("common.loading") }}
    </p>
    <p v-else-if="data?.items.length === 0" class="theme-text-muted text-sm">
      {{ t("admin.queue.creditReview.empty") }}
    </p>

    <ul class="divide-y theme-border">
      <li v-for="item in data?.items ?? []" :key="item.id" class="py-3">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="space-y-1">
            <p class="font-medium theme-text">{{ item.voiceActor }} · {{ item.language }}</p>
            <p v-if="item.character || item.originalActor" class="text-sm theme-text-muted">
              {{ [item.character, item.originalActor].filter(Boolean).join(" · ") }}
            </p>
            <div class="flex flex-wrap gap-3 text-sm">
              <NuxtLink v-if="item.mediaPath" :to="item.mediaPath" class="theme-text underline">
                {{ item.contentType }} #{{ item.contentId }}
              </NuxtLink>
              <a
                :href="item.source"
                target="_blank"
                rel="noopener noreferrer"
                class="theme-text underline"
              >
                Wikipedia
              </a>
              <span v-if="item.provisionalWorkId" class="theme-text-muted">
                {{ t("admin.queue.creditReview.provisional") }}
              </span>
              <span class="theme-text-muted">{{
                t(`admin.queue.creditReview.reason.${item.reason}`)
              }}</span>
            </div>
          </div>
          <button
            type="button"
            class="theme-text underline text-sm"
            @click="selectItem(item.id, item.provisionalRoleId)"
          >
            {{ t("admin.queue.creditReview.open") }}
          </button>
        </div>

        <form
          v-if="selectedId === item.id"
          class="mt-4 grid gap-3 sm:grid-cols-2"
          @submit.prevent="publish"
        >
          <label class="grid gap-1 text-sm theme-text">
            {{ t("admin.queue.creditReview.findRole") }}
            <input
              v-model="roleQuery"
              class="theme-input rounded-lg border theme-border px-3 py-2"
            />
          </label>
          <label class="grid gap-1 text-sm theme-text">
            {{ t("admin.queue.creditReview.existingRole") }}
            <select v-model="roleId" class="theme-input rounded-lg border theme-border px-3 py-2">
              <option value="" disabled>{{ t("admin.queue.creditReview.selectRole") }}</option>
              <option value="new">{{ t("admin.queue.creditReview.newRole") }}</option>
              <option v-for="role in options?.roles ?? []" :key="role.id" :value="role.id">
                {{ role.name }} · {{ role.id.slice(0, 8) }}
              </option>
            </select>
          </label>
          <label v-if="roleId === 'new'" class="grid gap-1 text-sm theme-text">
            {{ t("admin.queue.creditReview.roleName") }}
            <input
              v-model.trim="roleName"
              maxlength="300"
              required
              class="theme-input rounded-lg border theme-border px-3 py-2"
            />
          </label>
          <AdminFormField
            v-if="!item.provisionalRoleId"
            :label="t('admin.queue.creditReview.voiceActor')"
          >
            <AdminAsyncAutocomplete
              v-model="voiceActorId"
              :search-fn="lookups.searchVoiceActors"
              :display-fn="lookups.voiceActorLabel"
              :placeholder="t('admin.queue.creditReview.useSourceVoiceActor')"
            />
          </AdminFormField>
          <label
            v-if="item.contentType !== 'video_game' && !existingWorkId"
            class="grid gap-1 text-sm theme-text"
          >
            {{ t("admin.queue.creditReview.actorId") }}
            <input
              v-model.number="actorId"
              type="number"
              min="1"
              class="theme-input rounded-lg border theme-border px-3 py-2"
            />
          </label>
          <label v-if="!item.provisionalRoleId" class="grid gap-1 text-sm theme-text">
            {{ t("admin.queue.creditReview.existingWork") }}
            <select
              v-model.number="existingWorkId"
              :required="item.reason === 'existing_credit'"
              class="theme-input rounded-lg border theme-border px-3 py-2"
            >
              <option value="">{{ t("admin.queue.creditReview.newCredit") }}</option>
              <option v-for="credit in options?.credits ?? []" :key="credit.id" :value="credit.id">
                #{{ credit.id }} · {{ credit.character_name || credit.performance || "—" }}
                <template v-if="credit.actor_id"> · TMDB #{{ credit.actor_id }}</template>
              </option>
            </select>
          </label>
          <p v-if="rolesError" role="alert" class="theme-status-danger-text text-sm sm:col-span-2">
            {{ t("projectEditor.lookupFailed") }}
          </p>
          <p v-if="submitError" role="alert" class="theme-status-danger-text text-sm sm:col-span-2">
            {{ submitError }}
          </p>
          <div class="flex items-center gap-4 sm:col-span-2">
            <button
              type="submit"
              class="theme-text underline font-medium disabled:opacity-50"
              :disabled="
                saving ||
                (item.provisionalRoleId !== null && !item.provisionalWorkId) ||
                !roleId ||
                (roleId === 'new' && !roleName) ||
                (item.reason === 'existing_credit' && !existingWorkId)
              "
            >
              {{
                t(
                  item.provisionalRoleId
                    ? "admin.queue.creditReview.move"
                    : "admin.queue.creditReview.publish",
                )
              }}
            </button>
            <button
              type="button"
              class="theme-text-muted text-sm disabled:opacity-50"
              :disabled="saving"
              @click="dismiss"
            >
              {{ t(item.provisionalWorkId ? "admin.queue.creditReview.keep" : "common.dismiss") }}
            </button>
            <button
              v-if="item.provisionalWorkId"
              type="button"
              class="theme-status-danger-text text-sm disabled:opacity-50"
              :disabled="saving"
              @click="removeCredit"
            >
              {{ t("admin.queue.creditReview.remove") }}
            </button>
          </div>
        </form>
      </li>
    </ul>
    <button
      v-if="data?.after"
      type="button"
      class="theme-text underline text-sm"
      @click="after = data.after"
    >
      {{ t("admin.queue.creditReview.next") }}
    </button>
  </section>
</template>

<script setup lang="ts">
import { refDebounced } from "@vueuse/core";
import { readErrorMessage } from "~/utils/error-message";

const { t } = useI18n();
const lookups = useAdminLookups();
const after = ref<number>();
const { data, error, status, refresh } = useFetch("/api/admin/wikipedia-credit-review", {
  query: { after },
  server: false,
});

function loadFirstPage() {
  after.value = undefined;
  void refresh();
}

const selectedId = ref<number | null>(null);
const roleQuery = ref("");
const debouncedRoleQuery = refDebounced(roleQuery, 150);
const roleId = ref("");
const roleName = ref("");
const voiceActorId = ref<number | null>(null);
const actorId = ref<number | "">("");
const existingWorkId = ref<number | "">("");
const saving = ref(false);
const submitError = ref("");
const { data: options, error: rolesError } = useAsyncData(
  "wikipedia-credit-review-roles",
  async (_nuxtApp, { signal }) => {
    const id = selectedId.value;
    if (id === null) return { roles: [], credits: [] };
    return await $fetch(`/api/admin/wikipedia-credit-review/${id}/options`, {
      query: { q: debouncedRoleQuery.value, voiceActorId: voiceActorId.value ?? undefined },
      signal,
    });
  },
  { watch: [selectedId, debouncedRoleQuery, voiceActorId], server: false },
);

function selectItem(id: number, provisionalRoleId: string | null) {
  if (saving.value) return;
  selectedId.value = selectedId.value === id ? null : id;
  roleId.value = provisionalRoleId ?? "";
  roleQuery.value = "";
  roleName.value = "";
  voiceActorId.value = null;
  actorId.value = "";
  existingWorkId.value = "";
  submitError.value = "";
}

async function resolve(action: "publish" | "dismiss" | "remove") {
  const id = selectedId.value;
  if (id === null || saving.value) return;
  saving.value = true;
  submitError.value = "";
  const body =
    action !== "publish"
      ? { action, id }
      : {
          action,
          id,
          ...(roleId.value === "new" ? { roleName: roleName.value } : { roleId: roleId.value }),
          voiceActorId: voiceActorId.value ?? undefined,
          actorId: existingWorkId.value ? undefined : actorId.value || undefined,
          existingWorkId: existingWorkId.value || undefined,
        };
  try {
    await $fetch("/api/admin/wikipedia-credit-review", { method: "POST", body });
    selectedId.value = null;
    await refresh();
    if (data.value?.items.length === 0 && after.value !== undefined) loadFirstPage();
  } catch (error: unknown) {
    submitError.value = readErrorMessage(error) ?? t("projectEditor.lookupFailed");
  } finally {
    saving.value = false;
  }
}

async function publish() {
  await resolve("publish");
}

async function removeCredit() {
  if (window.confirm(t("admin.queue.creditReview.confirmRemove"))) await resolve("remove");
}

async function dismiss() {
  await resolve("dismiss");
}
</script>
