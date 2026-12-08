<template>
  <div class="mx-auto max-w-6xl space-y-6">
    <header class="flex items-center justify-between gap-3">
      <h1 class="text-xl font-bold tracking-tight theme-text sm:text-2xl">
        {{ t("admin.creditReview.title") }}
      </h1>
      <button
        class="theme-surface-overlay theme-border theme-hover-surface-muted inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-medium disabled:opacity-50"
        type="button"
        :disabled="status === 'pending' || saving"
        @click="loadFirstPage"
      >
        <RefreshCwIcon class="size-4" aria-hidden="true" />
        <span class="sr-only sm:not-sr-only">{{ t("common.refresh") }}</span>
      </button>
    </header>

    <p v-if="error" class="theme-status-danger rounded-xl border p-4 text-sm" role="alert">
      {{ readErrorMessage(error) ?? t("projectEditor.lookupFailed") }}
    </p>
    <div
      v-else-if="!groups.length"
      class="theme-surface-overlay theme-border-subtle grid justify-items-center gap-3 rounded-xl border px-4 py-14 text-center"
      role="status"
    >
      <LoaderCircleIcon
        v-if="status === 'idle' || status === 'pending'"
        class="theme-primary-text size-6 motion-safe:animate-spin"
        aria-hidden="true"
      />
      <ListChecksIcon v-else class="theme-text-muted size-6" aria-hidden="true" />
      <p class="text-sm theme-text-secondary">
        {{
          t(
            status === "idle" || status === "pending"
              ? "common.loading"
              : "admin.creditReview.empty",
          )
        }}
      </p>
    </div>

    <section
      v-for="group in groups"
      :key="group.key"
      :aria-labelledby="`credit-group-${group.key}`"
      class="theme-surface-overlay theme-border-subtle overflow-hidden rounded-xl border"
    >
      <header
        class="theme-surface-muted theme-border-subtle flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5"
      >
        <div class="flex min-w-0 items-center gap-3">
          <span
            class="theme-surface-raised theme-border-subtle theme-primary-text grid size-9 shrink-0 place-items-center rounded-lg border"
          >
            <FilmIcon v-if="group.contentType === 'movie'" class="size-4.5" aria-hidden="true" />
            <TvIcon v-else-if="group.contentType === 'tv'" class="size-4.5" aria-hidden="true" />
            <Gamepad2Icon v-else class="size-4.5" aria-hidden="true" />
          </span>
          <h2
            :id="`credit-group-${group.key}`"
            class="text-sm font-semibold theme-text sm:text-base"
          >
            <NuxtLink
              v-if="group.mediaPath"
              :to="localePath(group.mediaPath)"
              class="theme-hover-primary-text inline-flex items-center gap-2"
            >
              {{ t(mediaTypeLabels[group.contentType] ?? "admin.queue.type") }} #{{
                group.contentId
              }}
              <ArrowUpRightIcon class="theme-text-muted size-3.5" aria-hidden="true" />
            </NuxtLink>
            <template v-else>{{ group.contentType }} #{{ group.contentId }}</template>
          </h2>
        </div>
        <div v-if="group.reason || group.source" class="flex flex-wrap items-center gap-2">
          <AppChip v-if="group.reason" tone="warning">
            {{ t(`admin.creditReview.reason.${group.reason}`) }}
          </AppChip>
          <AppChip v-if="group.source" :href="group.source">Wikipedia</AppChip>
        </div>
      </header>

      <ul class="theme-divide divide-y">
        <li v-for="item in group.items" :key="item.id" class="px-4 py-3 sm:px-5">
          <div
            class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 xl:grid-cols-[minmax(10rem,1fr)_minmax(8rem,0.85fr)_minmax(11rem,1fr)_auto] xl:gap-x-5"
          >
            <div class="col-start-1 min-w-0 xl:row-start-1">
              <p class="break-words text-sm font-semibold theme-text">{{ item.voiceActor }}</p>
              <p class="mt-0.5 text-xs theme-text-muted">{{ item.language }}</p>
            </div>
            <div
              v-if="item.character || item.originalActor"
              class="col-start-1 row-start-2 min-w-0 xl:col-start-2 xl:row-start-1"
            >
              <p v-if="item.character" class="break-words text-sm theme-text-secondary">
                {{ item.character }}
              </p>
              <p v-if="item.originalActor" class="break-words text-xs theme-text-muted">
                {{ item.originalActor }}
              </p>
            </div>
            <div
              v-if="!group.reason || item.provisionalWorkId || !group.source"
              class="col-span-2 col-start-1 row-start-3 flex flex-wrap items-center gap-1.5 xl:col-span-1 xl:col-start-3 xl:row-start-1"
            >
              <AppChip v-if="!group.reason" tone="warning" size="xs">{{
                t(`admin.creditReview.reason.${item.reason}`)
              }}</AppChip>
              <AppChip v-if="item.provisionalWorkId" tone="info" size="xs">
                {{ t("admin.creditReview.provisional") }}
              </AppChip>
              <AppChip v-if="!group.source" :href="item.source" size="xs">Wikipedia</AppChip>
            </div>
            <button
              type="button"
              class="col-start-2 row-start-1 inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50 xl:col-start-4"
              :class="
                selectedId === item.id
                  ? 'theme-selected theme-primary-border theme-hover-surface-muted'
                  : 'theme-surface-raised theme-border theme-hover-primary-border theme-hover-primary-text'
              "
              :aria-expanded="selectedId === item.id"
              :aria-controls="selectedId === item.id ? `credit-review-${item.id}` : undefined"
              :disabled="saving"
              @click="selectItem(item.id, item.provisionalRoleId)"
            >
              {{ t(selectedId === item.id ? "common.close" : "admin.creditReview.open") }}
              <ChevronDownIcon
                class="size-4"
                :class="{ 'rotate-180': selectedId === item.id }"
                aria-hidden="true"
              />
            </button>
          </div>

          <form
            v-if="selectedId === item.id"
            :id="`credit-review-${item.id}`"
            class="theme-input theme-border-subtle mt-3 grid gap-4 rounded-xl border p-4 sm:grid-cols-2 sm:p-5"
            @submit.prevent="publish"
          >
            <label class="grid min-w-0 content-start gap-1.5 text-sm font-medium theme-text">
              {{ t("admin.creditReview.findRole") }}
              <input
                v-model="roleQuery"
                class="theme-surface-raised theme-border min-h-10 w-full rounded-lg border px-3 py-2"
              />
            </label>
            <label class="grid min-w-0 content-start gap-1.5 text-sm font-medium theme-text">
              {{ t("admin.creditReview.existingRole") }}
              <select
                v-model="roleId"
                class="theme-surface-raised theme-border min-h-10 w-full rounded-lg border px-3 py-2"
              >
                <option value="" disabled>{{ t("admin.creditReview.selectRole") }}</option>
                <option value="new">{{ t("admin.creditReview.newRole") }}</option>
                <option v-for="role in options?.roles ?? []" :key="role.id" :value="role.id">
                  {{ role.name }} · {{ role.id.slice(0, 8) }}
                </option>
              </select>
            </label>
            <label
              v-if="roleId === 'new'"
              class="grid min-w-0 content-start gap-1.5 text-sm font-medium theme-text"
            >
              {{ t("admin.creditReview.roleName") }}
              <input
                v-model.trim="roleName"
                maxlength="300"
                required
                class="theme-surface-raised theme-border min-h-10 w-full rounded-lg border px-3 py-2"
              />
            </label>
            <AdminFormField
              v-if="!item.provisionalRoleId"
              :label="t('admin.creditReview.voiceActor')"
            >
              <AdminAsyncAutocomplete
                v-model="voiceActorId"
                :search-fn="lookups.searchVoiceActors"
                :display-fn="lookups.voiceActorLabel"
                :placeholder="t('admin.creditReview.useSourceVoiceActor')"
              />
            </AdminFormField>
            <label
              v-if="item.contentType !== 'video_game' && !existingWorkId"
              class="grid min-w-0 content-start gap-1.5 text-sm font-medium theme-text"
            >
              {{ t("admin.creditReview.actorId") }}
              <input
                v-model.number="actorId"
                type="number"
                min="1"
                class="theme-surface-raised theme-border min-h-10 w-full rounded-lg border px-3 py-2"
              />
            </label>
            <label
              v-if="!item.provisionalRoleId"
              class="grid min-w-0 content-start gap-1.5 text-sm font-medium theme-text"
            >
              {{ t("admin.creditReview.existingWork") }}
              <select
                v-model.number="existingWorkId"
                :required="item.reason === 'existing_credit'"
                class="theme-surface-raised theme-border min-h-10 w-full rounded-lg border px-3 py-2"
              >
                <option value="">{{ t("admin.creditReview.newCredit") }}</option>
                <option
                  v-for="credit in options?.credits ?? []"
                  :key="credit.id"
                  :value="credit.id"
                >
                  #{{ credit.id }} · {{ credit.character_name || credit.performance || "—" }}
                  <template v-if="credit.actor_id"> · TMDB #{{ credit.actor_id }}</template>
                </option>
              </select>
            </label>
            <p
              v-if="rolesError"
              role="alert"
              class="theme-status-danger-text text-sm sm:col-span-2"
            >
              {{ t("projectEditor.lookupFailed") }}
            </p>
            <p
              v-if="submitError"
              role="alert"
              class="theme-status-danger-text text-sm sm:col-span-2"
            >
              {{ submitError }}
            </p>
            <div
              class="theme-border-subtle flex flex-wrap items-center gap-2 border-t pt-4 sm:col-span-2"
            >
              <button
                type="submit"
                class="theme-primary-bg theme-hover-primary-bg min-h-9 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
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
                      ? "admin.creditReview.move"
                      : "admin.creditReview.publish",
                  )
                }}
              </button>
              <button
                type="button"
                class="theme-surface-raised theme-border theme-hover-surface-muted min-h-9 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50"
                :disabled="saving"
                @click="dismiss"
              >
                {{ t(item.provisionalWorkId ? "admin.creditReview.keep" : "common.dismiss") }}
              </button>
              <button
                v-if="item.provisionalWorkId"
                type="button"
                class="theme-status-danger theme-hover-surface-muted min-h-9 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50"
                :disabled="saving"
                @click="removeCredit"
              >
                {{ t("admin.creditReview.remove") }}
              </button>
            </div>
          </form>
        </li>
      </ul>
    </section>

    <div v-if="data?.after" class="flex justify-end">
      <button
        type="button"
        class="theme-surface-overlay theme-border theme-hover-surface-muted inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium disabled:opacity-50"
        :disabled="status === 'pending' || saving"
        @click="after = data.after"
      >
        {{ t("admin.creditReview.next") }}
        <ChevronRightIcon class="size-4" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { refDebounced } from "@vueuse/core";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FilmIcon,
  Gamepad2Icon,
  ListChecksIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  TvIcon,
} from "lucide-vue-next";
import { readErrorMessage } from "~/utils/error-message";

const { t } = useI18n();
const localePath = useLocalePath();
const lookups = useAdminLookups();
const after = ref<number>();
const { data, error, status, refresh } = useFetch("/api/admin/wikipedia-credit-review", {
  query: { after },
  server: false,
});

type ReviewItem = NonNullable<typeof data.value>["items"][number];
interface ReviewGroup {
  key: string;
  contentType: string;
  contentId: number;
  mediaPath?: string;
  source?: string;
  reason?: ReviewItem["reason"];
  items: ReviewItem[];
}

const mediaTypeLabels: Record<string, string> = {
  movie: "admin.queue.movie",
  tv: "admin.queue.tv",
  video_game: "admin.queue.typeGame",
};

const groups = computed(() => {
  const groupsByTitle = new Map<string, ReviewGroup>();
  for (const item of data.value?.items ?? []) {
    const key = `${item.contentType}-${item.contentId}`;
    const group = groupsByTitle.get(key);
    if (group) {
      group.items.push(item);
      if (group.source !== item.source) group.source = undefined;
      if (group.reason !== item.reason) group.reason = undefined;
    } else {
      groupsByTitle.set(key, {
        key,
        contentType: item.contentType,
        contentId: item.contentId,
        mediaPath: item.mediaPath,
        source: item.source,
        reason: item.reason,
        items: [item],
      });
    }
  }
  return [...groupsByTitle.values()];
});

function loadFirstPage() {
  if (after.value === undefined) {
    void refresh();
  } else {
    after.value = undefined;
  }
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
  if (window.confirm(t("admin.creditReview.confirmRemove"))) await resolve("remove");
}

async function dismiss() {
  await resolve("dismiss");
}
</script>
