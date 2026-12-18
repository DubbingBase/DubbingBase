<template>
  <li
    class="grid gap-x-6 gap-y-3 px-5 py-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.5fr)_auto] lg:items-start theme-hover-surface-muted transition-colors"
  >
    <!-- Which work -->
    <div class="min-w-0 space-y-1.5">
      <p class="truncate text-sm font-semibold theme-text">
        <ContributionMediaTitle v-if="mediaRef" :media="mediaRef" />
        <span v-else class="theme-text-secondary">{{ item.media_type }} #{{ item.tmdb_id }}</span>
      </p>
      <div class="flex flex-wrap items-center gap-1.5 text-xs theme-text-muted">
        <AppChip size="xs" uppercase tone="neutral">{{ item.media_type }}</AppChip>
        <span
          v-if="typeof item.season_number === 'number'"
          class="font-semibold theme-text-secondary"
        >
          {{ $t("admin.queue.seasonNumber", { number: item.season_number }) }}
        </span>
        <span
          v-if="typeof item.episode_number === 'number'"
          class="font-semibold theme-text-secondary"
        >
          {{ $t("admin.queue.episodeNumber", { number: item.episode_number }) }}
        </span>
        <span class="font-mono">{{ $t("common.tmdbLabel") }}{{ item.tmdb_id }}</span>
        <AppChip v-if="item.is_manual" size="xs" uppercase tone="danger">
          {{ $t("admin.queue.priority") }}
        </AppChip>
      </div>
      <p v-if="languageLine" class="text-xs theme-text-muted">{{ languageLine }}</p>
    </div>

    <!-- What happened, and what it means -->
    <div class="min-w-0 space-y-2 text-sm">
      <div class="flex flex-wrap items-center gap-1.5">
        <AppChip size="xs" uppercase tone="info">{{ stageLabel }}</AppChip>
        <AppChip size="xs" uppercase :tone="statusTone">
          <span
            v-if="item.status === 'processing' && !retrying"
            class="size-2 rounded-full bg-[var(--app-color-info-text)] animate-pulse"
            aria-hidden="true"
          ></span>
          {{ statusLabel }}
        </AppChip>
        <AppChip v-if="outcome" size="xs" :tone="outcome.tone">
          {{ $t(`admin.queue.outcome.${outcome.outcome}.label`) }}
        </AppChip>
        <AppChip v-if="outcome?.needsDecision" size="xs" tone="warning" uppercase>
          {{ $t("admin.queue.needsHumanLook") }}
        </AppChip>
        <span v-if="item.read_ct > 1" class="text-xs theme-text-muted">
          {{ $t("admin.queue.attempt", { count: item.read_ct }) }}
        </span>
      </div>

      <p v-if="outcome" class="text-xs leading-relaxed theme-text-secondary">
        {{ $t(`admin.queue.outcome.${outcome.outcome}.meaning`) }}
      </p>
      <p v-else-if="item.archive_reason" class="font-mono text-xs theme-text-muted">
        {{ item.archive_reason }}
      </p>
      <p v-else-if="item.status === 'pending'" class="text-xs" :class="waitingClass">
        {{ $t("admin.queue.waitingFor", { age: ageText }) }}
      </p>
      <p v-else-if="retrying" class="text-xs theme-status-warning-text">
        {{ $t("admin.queue.retryScheduled", { count: item.read_ct - 1, max: MAX_QUEUE_ATTEMPTS }) }}
      </p>
      <p v-else-if="item.status === 'processing'" class="text-xs theme-text-secondary">
        {{ $t("admin.queue.runningSince", { age: ageText }) }}
      </p>

      <div
        v-if="item.error_message"
        class="rounded-xl border border-[var(--app-color-danger-border)] theme-status-danger p-2.5 text-xs leading-relaxed theme-status-danger-text"
      >
        <p class="line-clamp-3 break-words font-mono">{{ item.error_message }}</p>
        <a
          v-if="errorLink"
          :href="errorLink.href"
          target="_blank"
          rel="noopener noreferrer"
          class="mt-1.5 inline-flex items-center gap-1 font-sans font-medium underline"
        >
          {{ errorLink.label }}
          <ExternalLinkIcon class="size-3" aria-hidden="true" />
        </a>
      </div>

      <details
        v-if="item.archive_details || item.detected_regions || item.candidate_sections"
        class="text-xs"
      >
        <summary class="cursor-pointer theme-text-muted theme-hover-text">
          {{ $t("admin.queue.archiveDiagnostics") }}
        </summary>
        <p v-if="item.archive_details" class="mt-1 break-words theme-text-secondary">
          {{ item.archive_details }}
        </p>
        <div v-if="item.detected_regions" class="mt-1">
          <p class="font-semibold">{{ $t("admin.queue.detectedRegions") }}</p>
          <pre class="max-h-32 overflow-auto whitespace-pre-wrap">{{
            formatJson(item.detected_regions)
          }}</pre>
        </div>
        <div v-if="item.candidate_sections" class="mt-1">
          <p class="font-semibold">{{ $t("admin.queue.candidateSections") }}</p>
          <pre class="max-h-32 overflow-auto whitespace-pre-wrap">{{
            formatJson(item.candidate_sections)
          }}</pre>
        </div>
      </details>
    </div>

    <!-- Who, when, and what you can do -->
    <div class="flex items-center justify-between gap-4 lg:flex-col lg:items-end lg:gap-2">
      <div class="min-w-0 text-xs lg:text-right">
        <p class="max-w-[14rem] truncate font-medium theme-text-secondary">{{ requesterLabel }}</p>
        <p class="theme-text-muted" :title="item.created_at">{{ ageText }}</p>
      </div>
      <div class="flex items-center gap-1">
        <NuxtLink
          :to="appPath"
          target="_blank"
          :title="$t('admin.queue.openInApp')"
          :aria-label="$t('admin.queue.openInApp')"
          class="rounded-lg p-2 theme-text-muted theme-hover-text theme-hover-surface-muted"
        >
          <ArrowUpRightIcon class="size-4" aria-hidden="true" />
        </NuxtLink>
        <a
          v-if="tmdbHref"
          :href="tmdbHref"
          target="_blank"
          rel="noopener noreferrer"
          :title="$t('admin.queue.viewOnTmdb')"
          :aria-label="$t('admin.queue.viewOnTmdb')"
          class="rounded-lg px-2 py-1.5 text-[11px] font-bold theme-text-muted theme-hover-text theme-hover-surface-muted"
        >
          TMDB
        </a>
        <a
          v-if="wikipediaHref"
          :href="wikipediaHref"
          target="_blank"
          rel="noopener noreferrer"
          :title="$t('admin.queue.viewOnWikipedia')"
          :aria-label="$t('admin.queue.viewOnWikipedia')"
          class="rounded-lg px-2 py-1.5 text-[11px] font-bold theme-text-muted theme-hover-text theme-hover-surface-muted"
        >
          Wiki
        </a>
        <button
          v-if="prioritizable"
          type="button"
          :disabled="busy"
          :title="$t('admin.queue.prioritize')"
          :aria-label="$t('admin.queue.prioritize')"
          class="rounded-lg p-2 theme-text-muted hover:text-[var(--app-color-info-text)] hover:bg-[var(--app-color-info-bg)] disabled:opacity-50"
          @click="emit('prioritize', item)"
        >
          <ArrowUpToLineIcon class="size-4" aria-hidden="true" />
        </button>
        <button
          v-if="item.status === 'failed' || item.status === 'completed'"
          type="button"
          :disabled="busy"
          :title="$t('admin.queue.reEnqueueItem')"
          :aria-label="$t('admin.queue.reEnqueueItem')"
          class="rounded-lg p-2 theme-text-muted hover:text-[var(--app-color-info-text)] hover:bg-[var(--app-color-info-bg)] disabled:opacity-50"
          @click="emit('retry', item)"
        >
          <RotateCwIcon class="size-4" :class="{ 'animate-spin': busy }" aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="busy"
          :title="$t('admin.queue.deleteItem')"
          :aria-label="$t('admin.queue.deleteItem')"
          class="rounded-lg p-2 theme-text-muted hover:text-[var(--app-color-danger-text)] hover:bg-[var(--app-color-danger-bg)] disabled:opacity-50"
          @click="emit('remove', item)"
        >
          <Trash2Icon class="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  </li>
</template>

<script setup lang="ts">
import { computed } from "vue";
import {
  ArrowUpRight as ArrowUpRightIcon,
  ArrowUpToLine as ArrowUpToLineIcon,
  ExternalLink as ExternalLinkIcon,
  RotateCw as RotateCwIcon,
  Trash2 as Trash2Icon,
} from "lucide-vue-next";
import type { AppChipTone } from "~/components/AppChip.vue";
import ContributionMediaTitle from "~/components/contribute/ContributionMediaTitle.vue";
import type { QueueItem } from "~/utils/queue-item";
import {
  ageMs,
  describeArchiveOutcome,
  formatAge,
  isPrioritizable,
  isQueueStage,
  isRetrying,
  MAX_QUEUE_ATTEMPTS,
  STALE_PENDING_MS,
  titleKind,
  tmdbUrl,
  wikipediaUrl,
} from "~/utils/queue-insights";

const props = defineProps<{
  item: QueueItem;
  requesterLabel: string;
  /** Current time, so every row of a list ages against the same instant. */
  now: number;
  busy: boolean;
}>();

const emit = defineEmits<{
  prioritize: [item: QueueItem];
  retry: [item: QueueItem];
  remove: [item: QueueItem];
}>();

const { t } = useI18n();

const kind = computed(() => titleKind(props.item.media_type));
const mediaRef = computed(() =>
  kind.value ? { kind: kind.value, contentId: props.item.tmdb_id } : null,
);

const stageLabel = computed(() =>
  isQueueStage(props.item.queue_name)
    ? t(`admin.queue.stage.${props.item.queue_name}.name`)
    : props.item.queue_name,
);

const ageText = computed(() => {
  const age = formatAge(ageMs(props.item.created_at, props.now));
  return t(`admin.queue.age.${age.unit}`, { count: age.value });
});

const waitingClass = computed(() =>
  ageMs(props.item.created_at, props.now) >= STALE_PENDING_MS
    ? "font-semibold theme-status-danger-text"
    : "theme-text-secondary",
);

const statusLabel = computed(() => {
  switch (props.item.status) {
    case "pending":
      return t("admin.queue.pending");
    case "processing":
      return retrying.value ? t("admin.queue.retryingStatus") : t("admin.queue.processing");
    case "failed":
      return t("admin.queue.failed");
    case "completed":
      return t("admin.queue.completed");
    default:
      return props.item.status;
  }
});

const statusTone = computed<AppChipTone>(() => {
  switch (props.item.status) {
    case "completed":
      return "success";
    case "processing":
      return "info";
    case "pending":
      return "warning";
    case "failed":
      return "danger";
    default:
      return "neutral";
  }
});

const retrying = computed(() => isRetrying(props.item));

const prioritizable = computed(() => isPrioritizable(props.item));

const outcome = computed(() => describeArchiveOutcome(props.item.archive_reason));

const languageLine = computed(() => {
  const wikipedia = props.item.wikipedia_language;
  const dubbing = props.item.dubbing_language;
  if (wikipedia && dubbing) {
    return t("admin.queue.languageLine", {
      wikipedia: wikipedia.toUpperCase(),
      dubbing: dubbing.toUpperCase(),
    });
  }
  if (wikipedia) {
    return t("admin.queue.languageWikipediaOnly", { wikipedia: wikipedia.toUpperCase() });
  }
  return null;
});

const tmdbHref = computed(() => tmdbUrl(props.item));
const wikipediaHref = computed(() => wikipediaUrl(props.item));

const appPath = computed(() => {
  const {
    tmdb_id: id,
    media_type: type,
    season_number: season,
    episode_number: episode,
  } = props.item;
  switch (type) {
    case "tv":
    case "season":
    case "episode":
      if (typeof season === "number" && typeof episode === "number") {
        return `/show/${id}/season/${season}/episode/${episode}`;
      }
      if (typeof season === "number") return `/show/${id}/season/${season}`;
      return `/show/${id}`;
    case "video_game":
    case "game":
      return `/game/${id}`;
    case "audiobook":
      return `/audiobook/${id}`;
    case "podcast":
      return `/podcast/${id}`;
    case "advertisement":
      return `/advertisement/${id}`;
    case "toy":
      return `/toy/${id}`;
    default:
      return `/movie/${id}`;
  }
});

/** The first link an error message quotes, so the admin can check the source in one click. */
const errorLink = computed(() => {
  const href = props.item.error_message?.match(/https?:\/\/[^\s)\]]+/i)?.[0];
  if (!href) return null;
  return {
    href,
    label: href.includes("wikidata.org")
      ? t("admin.queue.openWikidata")
      : t("admin.queue.viewOnWikipedia"),
  };
});

function formatJson(value: unknown): string {
  const serialized = JSON.stringify(value ?? [], null, 2);
  return typeof serialized === "string" ? serialized : "[]";
}
</script>
