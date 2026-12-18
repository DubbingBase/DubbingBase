<template>
  <div class="space-y-6">
    <!-- Header -->
    <header
      class="theme-surface-overlay p-6 rounded-2xl border theme-border flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div>
        <h1 class="text-lg font-bold theme-text">{{ $t("admin.queue.title") }}</h1>
        <p class="text-sm theme-text-muted">{{ $t("admin.queue.pipelineHelp") }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="isDev"
          type="button"
          :disabled="isClearing || isLoading"
          class="inline-flex items-center gap-2 rounded-xl border border-[var(--app-color-danger-border)] theme-status-danger theme-status-danger-text px-4 py-2 text-sm font-semibold disabled:opacity-50"
          @click="clearQueue"
        >
          <Trash2Icon class="size-4" aria-hidden="true" />
          {{ $t("admin.queue.clearQueue") }}
        </button>
        <button
          type="button"
          :disabled="isLoading"
          class="inline-flex items-center gap-2 rounded-xl border theme-border theme-surface-muted px-4 py-2 text-sm font-semibold theme-text disabled:opacity-50"
          @click="() => refreshQueue()"
        >
          <RefreshCwIcon class="size-4" :class="{ 'animate-spin': isLoading }" aria-hidden="true" />
          {{ $t("admin.queue.refreshQueue") }}
        </button>
      </div>
    </header>

    <div
      v-if="error"
      class="p-4 theme-status-danger border border-[var(--app-color-danger-border)] rounded-xl text-sm theme-status-danger-text"
      role="alert"
    >
      {{ error }}
    </div>

    <!-- A missing server secret pauses a stage: nothing is failing, requests wait untouched -->
    <section
      v-if="pausedStages.length > 0"
      class="rounded-2xl border p-5 theme-status-danger border-[var(--app-color-danger-border)]"
      role="alert"
    >
      <div class="flex items-start gap-3">
        <AlertTriangleIcon
          class="mt-0.5 size-5 shrink-0 theme-status-danger-text"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1 space-y-1">
          <p class="font-semibold theme-text">{{ $t("admin.queue.pausedTitle") }}</p>
          <p
            v-for="paused in pausedStages"
            :key="paused.stage"
            class="text-sm theme-text-secondary"
          >
            {{
              $t("admin.queue.pausedBody", {
                stage: $t(`admin.queue.stage.${paused.stage}.name`),
                keys: paused.missing.join(", "),
              })
            }}
          </p>
        </div>
      </div>
    </section>

    <!-- Where the queue stands: one sentence, then the facts behind it -->
    <section
      class="rounded-2xl border p-5"
      :class="
        headline.tone === 'success'
          ? 'theme-status-success'
          : headline.tone === 'warning'
            ? 'theme-status-warning'
            : 'theme-surface-overlay theme-border'
      "
      aria-live="polite"
    >
      <div class="flex items-start gap-3">
        <component :is="headline.icon" class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div class="min-w-0 flex-1 space-y-2">
          <p class="font-semibold theme-text">{{ headline.text }}</p>
          <ul class="flex flex-wrap gap-x-6 gap-y-1 text-sm theme-text-secondary">
            <li v-if="health.oldestPendingMs !== null">
              {{ $t("admin.queue.oldestWaiting", { age: oldestWaitingText }) }}
            </li>
            <li>
              {{ $t("admin.queue.runningNow", { count: health.processing }, health.processing) }}
            </li>
            <li v-if="health.manualPending > 0">
              {{
                $t(
                  "admin.queue.manualWaiting",
                  { count: health.manualPending },
                  health.manualPending,
                )
              }}
            </li>
            <li v-if="failureGroups.length > 0">
              <button type="button" class="underline font-medium" @click="selectTab('attention')">
                {{
                  $t(
                    "admin.queue.recentFailures",
                    { count: failedItems.length, causes: failureGroups.length },
                    failedItems.length,
                  )
                }}
              </button>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <!-- The queues the dispatcher drains, in the order a request travels -->
    <section aria-labelledby="queue-stages" class="space-y-3">
      <h2 id="queue-stages" class="sr-only">{{ $t("admin.queue.stagesTitle") }}</h2>
      <ol class="grid gap-3 sm:grid-cols-2">
        <li v-for="(snapshot, index) in stageSnapshots" :key="snapshot.stage">
          <button
            type="button"
            class="h-full w-full rounded-2xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-color-focus)]"
            :class="
              filterQueue === snapshot.stage
                ? 'theme-selected theme-primary-border'
                : 'theme-surface-overlay theme-border theme-hover-surface-muted'
            "
            :aria-pressed="filterQueue === snapshot.stage"
            :title="$t('admin.queue.filterByStage')"
            @click="toggleStage(snapshot.stage)"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold uppercase tracking-wider theme-text-muted">
                {{ index + 1 }} · {{ $t(`admin.queue.stage.${snapshot.stage}.name`) }}
              </span>
              <span
                v-if="snapshot.failureRate !== null"
                class="text-xs font-semibold"
                :class="failureRateClass(snapshot.failureRate)"
              >
                {{
                  $t("admin.queue.failureRate", { rate: Math.round(snapshot.failureRate * 100) })
                }}
              </span>
            </div>
            <p class="mt-1 text-xs leading-relaxed theme-text-muted">
              {{ $t(`admin.queue.stage.${snapshot.stage}.help`) }}
            </p>
            <dl class="mt-3 grid grid-cols-3 gap-2 text-center">
              <div>
                <dt class="text-[10px] uppercase tracking-wider theme-text-muted">
                  {{ $t("admin.queue.waiting") }}
                </dt>
                <dd class="text-xl font-bold theme-text">{{ snapshot.pending }}</dd>
              </div>
              <div>
                <dt class="text-[10px] uppercase tracking-wider theme-text-muted">
                  {{ $t("admin.queue.running") }}
                </dt>
                <dd class="text-xl font-bold theme-text">{{ snapshot.processing }}</dd>
              </div>
              <div>
                <dt class="text-[10px] uppercase tracking-wider theme-text-muted">
                  {{ $t("admin.queue.done") }}
                </dt>
                <dd class="text-xl font-bold theme-text">{{ compact(snapshot.completed) }}</dd>
              </div>
            </dl>
            <div
              v-if="snapshot.failureRate !== null"
              class="mt-3 h-1.5 overflow-hidden rounded-full theme-surface-muted"
              aria-hidden="true"
            >
              <div
                class="h-full rounded-full bg-[var(--app-color-danger-text)]"
                :style="{ width: `${Math.max(2, Math.round(snapshot.failureRate * 100))}%` }"
              ></div>
            </div>
          </button>
        </li>
      </ol>
    </section>

    <!-- Tabs and filters -->
    <section
      class="flex flex-wrap items-center gap-3 theme-surface-overlay p-4 rounded-2xl border theme-border"
    >
      <div role="tablist" class="flex items-center theme-input p-1 rounded-xl border theme-border">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTab === tab.id"
          class="px-3 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 flex items-center gap-1.5"
          :class="
            activeTab === tab.id
              ? 'theme-primary-bg shadow-md'
              : 'theme-text-muted theme-hover-text'
          "
          @click="selectTab(tab.id)"
        >
          <span>{{ tab.label }}</span>
          <span v-if="tab.count !== null" class="tabular-nums opacity-80">{{ tab.count }}</span>
        </button>
      </div>

      <label class="flex items-center gap-2 text-xs font-semibold uppercase theme-text-muted">
        {{ $t("admin.queue.type") }}
        <select
          v-model="filterType"
          class="theme-surface-muted border theme-border theme-text text-xs rounded-lg px-3 py-1.5 normal-case font-normal"
        >
          <option value="all">{{ $t("admin.queue.all") }}</option>
          <option v-for="type in mediaTypes" :key="type" :value="type">{{ type }}</option>
        </select>
      </label>
      <label class="flex items-center gap-2 text-xs font-semibold uppercase theme-text-muted">
        {{ $t("admin.queue.search") }}
        <input
          v-model="filterSearch"
          type="text"
          inputmode="numeric"
          :placeholder="$t('admin.queue.searchPlaceholder')"
          class="theme-surface-muted border theme-border theme-text text-xs rounded-lg px-3 py-1.5 w-32 normal-case font-normal"
        />
      </label>
      <button
        v-if="hasActiveFilter"
        type="button"
        class="text-xs font-semibold underline theme-text-muted theme-hover-text"
        @click="resetFilters"
      >
        {{ $t("admin.queue.resetFilters") }}
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-lg border theme-border theme-surface-muted px-3 py-1.5 text-xs font-semibold theme-text-secondary theme-hover-surface-muted"
        :title="$t('admin.queue.sortToggle')"
        @click="toggleSort"
      >
        <ArrowUpDownIcon class="size-3.5" aria-hidden="true" />
        {{ sortOrder === "oldest" ? $t("admin.queue.sortOldest") : $t("admin.queue.sortNewest") }}
      </button>
      <span class="ml-auto text-xs theme-text-muted">
        {{
          $t("admin.queue.filterCount", { filtered: filteredItems.length, total: tabItems.length })
        }}
      </span>
    </section>

    <!-- Needs attention: failures by cause -->
    <section
      v-if="activeTab === 'attention' && failureGroups.length > 0"
      class="theme-surface-overlay border theme-border rounded-2xl overflow-hidden"
    >
      <div class="px-5 py-4 border-b theme-border">
        <h2 class="font-semibold theme-text">{{ $t("admin.queue.failuresTitle") }}</h2>
        <p class="text-xs theme-text-muted">
          {{ $t("admin.queue.failuresHelp", { count: failedItems.length }) }}
        </p>
      </div>
      <ul class="divide-y theme-divide">
        <li
          v-for="group in failureGroups"
          :key="group.key"
          class="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3"
          :class="selectedCause === group.key ? 'theme-selected' : ''"
        >
          <span
            class="inline-flex min-w-10 justify-center rounded-full theme-status-danger px-2 py-0.5 text-xs font-bold tabular-nums"
          >
            {{ group.count }}
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate font-mono text-xs theme-text" :title="group.sample">
              {{ group.sample }}
            </p>
            <p class="mt-0.5 flex flex-wrap gap-x-2 text-[11px] theme-text-muted">
              <span>{{ $t("admin.queue.affects") }}</span>
              <span v-for="stage in group.stages" :key="stage" class="font-semibold">
                {{ $t(`admin.queue.stage.${stage}.name`) }}
              </span>
            </p>
          </div>
          <button
            type="button"
            class="rounded-lg border theme-border px-3 py-1.5 text-xs font-semibold theme-text-secondary theme-hover-surface-muted"
            @click="selectedCause = selectedCause === group.key ? null : group.key"
          >
            {{
              selectedCause === group.key
                ? $t("admin.queue.showAllCauses")
                : $t("admin.queue.showGroup")
            }}
          </button>
          <button
            type="button"
            :disabled="retryProgress !== null"
            class="inline-flex items-center gap-1.5 rounded-lg theme-primary-bg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            @click="retryGroup(group)"
          >
            <RotateCwIcon class="size-3.5" aria-hidden="true" />
            {{ $t("admin.queue.retryGroup", { count: group.count }) }}
          </button>
        </li>
      </ul>
      <p
        v-if="retryProgress"
        class="px-5 py-3 text-xs theme-text-secondary border-t theme-border"
        aria-live="polite"
      >
        {{ $t("admin.queue.retrying", retryProgress) }}
      </p>
    </section>

    <!-- Archived: what the scanner decided -->
    <section
      v-if="activeTab === 'archived' && outcomeChips.length > 0"
      class="flex flex-wrap items-center gap-2"
    >
      <span class="text-xs font-semibold uppercase theme-text-muted">
        {{ $t("admin.queue.outcomes") }}
      </span>
      <button
        v-for="chip in outcomeChips"
        :key="chip.id"
        type="button"
        class="rounded-full border px-3 py-1 text-xs font-semibold transition-colors"
        :class="
          outcomeFilter === chip.id
            ? 'theme-selected theme-primary-border'
            : 'theme-border theme-text-secondary theme-hover-surface-muted'
        "
        :aria-pressed="outcomeFilter === chip.id"
        @click="outcomeFilter = outcomeFilter === chip.id ? 'all' : chip.id"
      >
        {{ chip.label }} <span class="tabular-nums opacity-70">{{ chip.count }}</span>
      </button>
    </section>

    <!-- List -->
    <div
      v-if="isLoading"
      class="flex flex-col items-center justify-center py-24 space-y-3 theme-surface-overlay border theme-border rounded-2xl"
    >
      <Loader2Icon class="size-8 animate-spin theme-text-muted" aria-hidden="true" />
      <p class="theme-text-muted text-sm">{{ $t("admin.queue.loadingQueue") }}</p>
    </div>

    <div
      v-else-if="filteredItems.length === 0"
      class="text-center py-16 theme-surface-overlay border theme-border rounded-2xl space-y-2"
    >
      <CheckCircle2Icon class="mx-auto size-8 theme-text-muted" aria-hidden="true" />
      <p class="theme-text font-semibold">{{ emptyTitle }}</p>
      <p class="text-xs theme-text-muted">{{ emptyHelp }}</p>
    </div>

    <div v-else>
      <ul
        class="theme-surface-overlay border theme-border rounded-2xl overflow-hidden divide-y theme-divide"
      >
        <QueueItemRow
          v-for="item in visibleItems"
          :key="`${item.queue_name}:${item.id}`"
          :item="item"
          :requester-label="requesterLabel(item.requested_by)"
          :now="now"
          :busy="busyKey === itemKey(item)"
          @prioritize="prioritizeItem"
          @retry="reEnqueueItem"
          @remove="deleteItem"
        />
      </ul>
      <ShowMoreButton
        :remaining-count="filteredItems.length - visibleItems.length"
        @click="visibleCount += PAGE_SIZE"
      />
      <ShowMoreButton
        v-if="activeTab === 'archived' && visibleCount >= filteredItems.length"
        :remaining-count="olderArchivedCount"
        :loading="isLoadingOlder"
        :label="$t('admin.queue.loadOlder')"
        @click="loadOlderArchived"
      />
    </div>

    <div
      v-if="toast.show"
      class="fixed bottom-6 right-6 z-50 p-4 rounded-xl border shadow-2xl text-sm max-w-sm"
      :class="
        toast.type === 'success'
          ? 'theme-status-success border-[var(--app-color-success-border)] theme-status-success-text'
          : toast.type === 'error'
            ? 'theme-status-danger border-[var(--app-color-danger-border)] theme-status-danger-text'
            : 'theme-surface-overlay theme-border theme-text'
      "
      role="status"
    >
      {{ toast.message }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { refDebounced, useIntervalFn, useNow } from "@vueuse/core";
import {
  AlertTriangle as AlertTriangleIcon,
  ArrowUpDown as ArrowUpDownIcon,
  CheckCircle2 as CheckCircle2Icon,
  Loader2 as Loader2Icon,
  RefreshCw as RefreshCwIcon,
  RotateCw as RotateCwIcon,
  Trash2 as Trash2Icon,
  Workflow as WorkflowIcon,
} from "lucide-vue-next";
import { isRecord, readProperty } from "@app/shared-logic";
import QueueItemRow from "~/components/admin/QueueItemRow.vue";
import type { QueueItem } from "~/utils/queue-item";
import { readErrorMessage } from "~/utils/error-message";
import {
  activeHealth,
  describeArchiveOutcome,
  errorCauseKey,
  formatAge,
  groupFailures,
  isQueueStage,
  ACTIVE_STAGES,
  isPrioritizable,
  sortQueueItems,
  type SortOrder,
  stageSnapshot,
  type FailureGroup,
  type QueueStage,
} from "~/utils/queue-insights";

type Tab = "active" | "attention" | "archived";
type OutcomeFilter = string;

interface ListUsersResponse {
  users?: Array<{ id: string; email: string }>;
}

interface AdminQueueResponse {
  items: QueueItem[];
}

interface ToastState {
  show: boolean;
  message: string;
  type: "success" | "error" | "info";
}

const { t } = useI18n();

definePageMeta({
  layout: "admin",
  middleware: "admin",
});

/** Rows drawn at once, so a long list never lands in the DOM whole. */
const PAGE_SIZE = 25;
/** Newest failures kept for the cause breakdown. */
const FAILURE_WINDOW = 200;
/** Most requests the admin API returns in one call. */
const API_PAGE = 500;
/** Active requests read in all, so the oldest ones are present when sorting oldest first. */
const ACTIVE_WINDOW = 2000;
const ARCHIVE_STEP = 100;

const isClearing = ref(false);
const isLoadingOlder = ref(false);
const busyKey = ref<string | null>(null);
const retryProgress = ref<{ done: number; total: number } | null>(null);
const error = ref("");
const isDev = import.meta.env.DEV;

const route = useRoute();
const activeTab = ref<Tab>("active");
const filterQueue = ref<QueueStage | "all">("all");
const filterType = ref("all");
const filterSearch = ref("");
const debouncedFilterSearch = refDebounced(filterSearch, 150);
const selectedCause = ref<string | null>(null);
const outcomeFilter = ref<OutcomeFilter>("all");
const visibleCount = ref(PAGE_SIZE);
const archivedLimit = ref(ARCHIVE_STEP);

// Ages only need minute precision, so tick once a minute instead of every frame.
const clock = useNow({ scheduler: (tick) => useIntervalFn(tick, 60_000) });
const now = computed(() => clock.value.getTime());

watch(
  () => [route.query.queue, route.query.status],
  ([queue, status]) => {
    filterQueue.value = isQueueStage(queue) ? queue : "all";
    activeTab.value =
      status === "archived" || status === "all"
        ? "archived"
        : status === "failed"
          ? "attention"
          : "active";
  },
  { immediate: true },
);

function selectTab(tab: Tab): void {
  activeTab.value = tab;
  selectedCause.value = null;
  outcomeFilter.value = "all";
}

function toggleStage(stage: QueueStage): void {
  filterQueue.value = filterQueue.value === stage ? "all" : stage;
}

// Every list below is read once and filtered in memory: the admin API caps a page, and the lists
// that matter (what waits, what failed lately) are small.
async function fetchItems(
  status: string,
  limit: number,
  signal: AbortSignal,
): Promise<AdminQueueResponse> {
  const items: QueueItem[] = [];
  while (items.length < limit) {
    const page = await $fetch<AdminQueueResponse>("/api/admin/queue", {
      query: {
        projection: "items",
        status,
        limit: Math.min(API_PAGE, limit - items.length),
        offset: items.length,
      },
      signal,
    });
    items.push(...page.items);
    if (page.items.length < API_PAGE) break;
  }
  return { items };
}

const {
  data: activeData,
  status: activeStatus,
  error: activeError,
  refresh: refreshActive,
} = useAsyncData(
  "admin-queue-active",
  (_nuxtApp, { signal }) => fetchItems("active", ACTIVE_WINDOW, signal),
  { server: false, getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp) },
);

const {
  data: failedData,
  status: failedStatus,
  error: failedError,
  refresh: refreshFailed,
} = useAsyncData(
  "admin-queue-failed",
  (_nuxtApp, { signal }) => fetchItems("failed", FAILURE_WINDOW, signal),
  { server: false, getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp) },
);

const {
  data: archivedData,
  status: archivedStatus,
  error: archivedError,
  execute: loadArchived,
  refresh: refreshArchived,
} = useAsyncData(
  "admin-queue-archived",
  (_nuxtApp, { signal }) => fetchItems("archived", archivedLimit.value, signal),
  { server: false, immediate: false },
);

watch(
  activeTab,
  (tab) => {
    if (tab === "archived" && archivedStatus.value === "idle") void loadArchived();
  },
  { immediate: true },
);

const activeItems = computed(() => activeData.value?.items ?? []);
const failedItems = computed(() => failedData.value?.items ?? []);
const archivedItems = computed(() => archivedData.value?.items ?? []);

const isLoading = computed(() => {
  const status =
    activeTab.value === "active"
      ? activeStatus.value
      : activeTab.value === "attention"
        ? failedStatus.value
        : archivedStatus.value;
  return status === "idle" || (status === "pending" && tabItems.value.length === 0);
});

const tabItems = computed(() => {
  switch (activeTab.value) {
    case "active":
      return activeItems.value;
    case "attention":
      return failedItems.value;
    default:
      return archivedItems.value;
  }
});

const { data: statsData, refresh: refreshStats } = useFetch<{
  stats: unknown;
  missingConfig?: unknown;
}>("/api/admin/queue", {
  key: "admin-queue-stats",
  query: { projection: "stats" },
  server: false,
  getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
});
const stats = computed(() => (isRecord(statsData.value?.stats) ? statsData.value.stats : null));
// Stages the worker refuses to run because a server secret is missing (see queue-config.ts).
const pausedStages = computed(() =>
  ACTIVE_STAGES.flatMap((stage) => {
    const raw = readProperty(statsData.value?.missingConfig, stage);
    const missing = Array.isArray(raw)
      ? raw.filter((name): name is string => typeof name === "string")
      : [];
    return missing.length > 0 ? [{ stage, missing }] : [];
  }),
);
const totals = computed(() => (isRecord(stats.value?.totals) ? stats.value.totals : null));
const stageSnapshots = computed(() =>
  ACTIVE_STAGES.map((stage) => stageSnapshot(stats.value, stage)),
);

function totalOf(field: string): number | null {
  const value = totals.value?.[field];
  return typeof value === "number" ? value : null;
}
const activeCount = computed(() => totalOf("total_active"));
const archivedCount = computed(() => {
  const completed = totalOf("completed");
  const failed = totalOf("error");
  return completed !== null && failed !== null ? completed + failed : null;
});

const tabs = computed<Array<{ id: Tab; label: string; count: number | null }>>(() => [
  { id: "active", label: t("admin.queue.active"), count: activeCount.value },
  {
    id: "attention",
    label: t("admin.queue.attention"),
    count: failedData.value ? failedItems.value.length : null,
  },
  { id: "archived", label: t("admin.queue.archived"), count: archivedCount.value },
]);

const health = computed(() => activeHealth(activeItems.value, now.value));
const failureGroups = computed<FailureGroup[]>(() => groupFailures(failedItems.value));

const oldestWaitingText = computed(() => {
  const age = formatAge(health.value.oldestPendingMs ?? 0);
  const text = t(`admin.queue.age.${age.unit}`, { count: age.value });
  // Only ACTIVE_WINDOW requests are read, so a longer queue may hide an older one.
  return (activeCount.value ?? 0) > activeItems.value.length ? `≥ ${text}` : text;
});

const headline = computed(() => {
  if (health.value.stalePending > 0) {
    return {
      tone: "warning",
      icon: AlertTriangleIcon,
      text: t(
        "admin.queue.headlineStale",
        { count: health.value.stalePending },
        health.value.stalePending,
      ),
    };
  }
  if (activeItems.value.length === 0 && failedItems.value.length === 0) {
    return { tone: "success", icon: CheckCircle2Icon, text: t("admin.queue.headlineIdle") };
  }
  return {
    tone: "neutral",
    icon: WorkflowIcon,
    text: t("admin.queue.headlineMoving", { count: activeCount.value ?? activeItems.value.length }),
  };
});

const mediaTypes = computed(() =>
  [...new Set(tabItems.value.map((item) => item.media_type))].sort(),
);

const outcomeChips = computed(() => {
  const counts = new Map<string, number>();
  let review = 0;
  for (const item of archivedItems.value) {
    if (!item.archive_reason) continue;
    counts.set(item.archive_reason, (counts.get(item.archive_reason) ?? 0) + 1);
    if (describeArchiveOutcome(item.archive_reason)?.needsDecision) review += 1;
  }
  const chips = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => ({
      id: reason,
      count,
      label: describeArchiveOutcome(reason) ? t(`admin.queue.outcome.${reason}.label`) : reason,
    }));
  return review > 0
    ? [{ id: "review", count: review, label: t("admin.queue.needsHumanLook") }, ...chips]
    : chips;
});

// The active list defaults to the order the workers take requests in (oldest first); the history
// reads best newest first.
const sortOrder = ref<SortOrder>("oldest");
watch(
  activeTab,
  (tab) => {
    sortOrder.value = tab === "active" ? "oldest" : "newest";
  },
  { immediate: true },
);

function toggleSort(): void {
  sortOrder.value = sortOrder.value === "oldest" ? "newest" : "oldest";
}

const filteredItems = computed(() => {
  const search = debouncedFilterSearch.value.trim();
  const matching = tabItems.value.filter((item) => {
    if (filterQueue.value !== "all" && item.queue_name !== filterQueue.value) return false;
    if (filterType.value !== "all" && item.media_type !== filterType.value) return false;
    if (search && !String(item.tmdb_id).includes(search)) return false;
    if (
      activeTab.value === "attention" &&
      selectedCause.value !== null &&
      (!item.error_message || errorCauseKey(item.error_message) !== selectedCause.value)
    ) {
      return false;
    }
    if (activeTab.value === "archived" && outcomeFilter.value !== "all") {
      if (outcomeFilter.value === "review") {
        return describeArchiveOutcome(item.archive_reason)?.needsDecision === true;
      }
      return item.archive_reason === outcomeFilter.value;
    }
    return true;
  });
  return sortQueueItems(matching, sortOrder.value, activeTab.value === "active");
});

const visibleItems = computed(() => filteredItems.value.slice(0, visibleCount.value));

watch(
  [activeTab, filterQueue, filterType, debouncedFilterSearch, selectedCause, outcomeFilter],
  () => {
    visibleCount.value = PAGE_SIZE;
  },
);

const hasActiveFilter = computed(
  () =>
    filterQueue.value !== "all" ||
    filterType.value !== "all" ||
    filterSearch.value !== "" ||
    selectedCause.value !== null ||
    outcomeFilter.value !== "all",
);

function resetFilters(): void {
  filterQueue.value = "all";
  filterType.value = "all";
  filterSearch.value = "";
  selectedCause.value = null;
  outcomeFilter.value = "all";
}

const emptyTitle = computed(() => {
  if (hasActiveFilter.value) return t("admin.queue.noMatchingItems");
  if (activeTab.value === "attention") return t("admin.queue.attentionEmpty");
  return t("admin.queue.noMediaRequests");
});
const emptyHelp = computed(() => {
  if (hasActiveFilter.value) return t("admin.queue.noMatchingHelp");
  if (activeTab.value === "attention") return t("admin.queue.attentionEmptyHelp");
  return t("admin.queue.queueEmpty");
});

const olderArchivedCount = computed(() =>
  Math.max(0, (archivedCount.value ?? 0) - archivedItems.value.length),
);

async function loadOlderArchived(): Promise<void> {
  isLoadingOlder.value = true;
  try {
    archivedLimit.value += ARCHIVE_STEP;
    await refreshArchived();
    visibleCount.value += PAGE_SIZE;
  } finally {
    isLoadingOlder.value = false;
  }
}

function failureRateClass(rate: number): string {
  if (rate >= 0.2) return "theme-status-danger-text";
  if (rate >= 0.05) return "theme-status-warning-text";
  return "theme-text-muted";
}

function compact(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: "compact" }).format(value);
}

const { data: requesterData } = useFetch<ListUsersResponse>("/api/list_users", {
  query: { projection: "admin-list" },
  server: false,
  getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
});
const usersMap = computed(() =>
  Object.fromEntries((requesterData.value?.users ?? []).map(({ id, email }) => [id, email])),
);

function requesterLabel(userId: string | null): string {
  if (!userId) return t("admin.queue.automatic");
  return usersMap.value[userId] || `User (${userId.substring(0, 8)})`;
}

function itemKey(item: QueueItem): string {
  return `${item.queue_name}:${item.id}`;
}

function refreshQueue() {
  void refreshStats();
  void refreshFailed();
  if (archivedStatus.value !== "idle") void refreshArchived();
  return refreshActive();
}

watch(
  [activeError, failedError, archivedError],
  ([active, failed, archived]) => {
    const failure = active ?? failed ?? archived;
    if (failure) {
      error.value = failure.message || "Failed to load queue data.";
      console.error("Error fetching queue items:", failure);
    } else {
      error.value = "";
    }
  },
  { immediate: true },
);

const toast = ref<ToastState>({ show: false, message: "", type: "info" });

const showToast = (message: string, type: "success" | "error" | "info" = "info") => {
  toast.value = { show: true, message, type };
  setTimeout(() => {
    toast.value.show = false;
  }, 3000);
};

const clearQueue = async () => {
  if (
    !confirm(
      "Are you sure you want to completely clear the queue? This will delete all pending and archived items.",
    )
  )
    return;

  isClearing.value = true;
  showToast(t("admin.queue.clearingQueue"), "info");

  try {
    await $fetch("/api/admin/queue/clear", { method: "POST" });
    showToast(t("admin.queue.cleared"), "success");
  } catch (err: unknown) {
    console.error("Error clearing queue:", err);
    showToast(readErrorMessage(err) || t("admin.queue.failedToClear"), "error");
  } finally {
    isClearing.value = false;
    await refreshQueue();
  }
};

const prioritizeItem = async (item: QueueItem) => {
  if (!isPrioritizable(item)) return;

  busyKey.value = itemKey(item);
  try {
    await $fetch("/api/admin/queue/prioritize", {
      method: "POST",
      body: { id: item.id, queueName: item.queue_name },
    });
    showToast(t("admin.queue.prioritized"), "success");
    await refreshQueue();
  } catch (err: unknown) {
    console.error("Error prioritizing item:", err);
    showToast(readErrorMessage(err) || t("admin.queue.failedToPrioritize"), "error");
    await refreshQueue();
  } finally {
    busyKey.value = null;
  }
};

const deleteItem = async (item: QueueItem) => {
  if (!confirm(t("admin.queue.confirmDelete"))) return;

  busyKey.value = itemKey(item);
  try {
    await $fetch("/api/admin/queue/item", {
      method: "DELETE",
      body: { id: item.id, queueName: item.queue_name },
    });
    showToast(t("admin.queue.itemDeleted"), "success");
    await refreshQueue();
  } catch (err: unknown) {
    console.error("Error deleting item:", err);
    showToast(readErrorMessage(err) || t("admin.queue.failedToDelete"), "error");
  } finally {
    busyKey.value = null;
  }
};

/** Puts a finished request back in its queue and drops the archived record. */
async function reEnqueue(item: QueueItem): Promise<{ alreadyQueued: boolean; message?: string }> {
  const enqueueResult = await $fetch<{
    alreadyQueued?: boolean;
    message?: string;
  }>("/api/media-queue", {
    method: "POST",
    body: {
      action: "enqueue",
      mediaId: item.tmdb_id,
      tmdbId: item.tmdb_id,
      mediaType: item.media_type,
      seasonNumber: item.season_number ?? undefined,
      episodeNumber: item.episode_number ?? undefined,
      wikipedia_language: item.wikipedia_language ?? item.language ?? undefined,
      dubbing_language: item.dubbing_language ?? undefined,
    },
  });

  if (enqueueResult.alreadyQueued) {
    return { alreadyQueued: true, message: enqueueResult.message };
  }
  try {
    await $fetch("/api/admin/queue/item", {
      method: "DELETE",
      body: { id: item.id, queueName: item.queue_name },
    });
  } catch (deleteError: unknown) {
    console.warn("Failed to delete old archived item:", deleteError);
  }
  return { alreadyQueued: false };
}

const reEnqueueItem = async (item: QueueItem) => {
  if (!confirm(t("admin.queue.confirmReEnqueue"))) return;

  busyKey.value = itemKey(item);
  try {
    const result = await reEnqueue(item);
    if (result.alreadyQueued) {
      if (result.message) showToast(result.message, "info");
    } else {
      showToast(t("admin.queue.reEnqueued"), "success");
    }
    await refreshQueue();
  } catch (err: unknown) {
    console.error("Error re-enqueuing item:", err);
    showToast(readErrorMessage(err) || t("admin.queue.failedToReEnqueue"), "error");
  } finally {
    busyKey.value = null;
  }
};

/** Retries every failure sharing a cause, once, after the admin has fixed what caused it. */
async function retryGroup(group: FailureGroup): Promise<void> {
  if (!confirm(t("admin.queue.confirmRetryGroup", { count: group.count }))) return;

  let succeeded = 0;
  let failed = 0;
  retryProgress.value = { done: 0, total: group.items.length };
  for (const item of group.items) {
    try {
      await reEnqueue(item);
      succeeded += 1;
    } catch (err: unknown) {
      console.error("Error re-enqueuing item:", err);
      failed += 1;
    }
    retryProgress.value = { done: succeeded + failed, total: group.items.length };
  }
  retryProgress.value = null;
  showToast(
    t("admin.queue.retriedSummary", { ok: succeeded, failed }),
    failed > 0 ? "error" : "success",
  );
  selectedCause.value = null;
  await refreshQueue();
}
</script>
