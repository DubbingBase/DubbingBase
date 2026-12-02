<script setup lang="ts">
import * as v from "valibot";
import {
  MergePicture,
  type MergeField,
  type VoiceActorMergeApplyInput,
  type VoiceActorMergePreview,
  type VoiceActorMergeReceipt,
} from "~~/shared/voice-actor-merge";
import { createRequestId } from "~/utils/dubbing-project-save";
import { readErrorMessage } from "~/utils/error-message";
import { readPath } from "@app/shared-logic";

const props = defineProps<{ keepId: number; duplicateIds: number[] }>();
const emit = defineEmits<{ done: [] }>();
const { t } = useI18n();
const localePath = useLocalePath();
const mediaImage = useMediaImage();
const preview = ref<VoiceActorMergePreview>();
const receipt = ref<VoiceActorMergeReceipt>();
const choices = ref<VoiceActorMergeApplyInput["fieldSources"]>({});
const reason = ref("");
const pending = ref(false);
const error = ref("");
const requestId = ref<string>();
const submitted = ref<VoiceActorMergeApplyInput>();
const route = computed(() => `/api/admin/voice-actors/${props.keepId}`);
const canApply = computed(
  () =>
    preview.value &&
    preview.value.blockers.length === 0 &&
    reason.value.trim() &&
    preview.value.fields.every((field) => !field.conflict || choices.value[field.field]),
);

const labels: Record<v.InferOutput<typeof MergeField>, string> = {
  firstname: "admin.duplicates.firstName",
  lastname: "admin.duplicates.lastName",
  bio: "admin.mergeReview.bio",
  nationality: "admin.mergeReview.nationality",
  date_of_birth: "admin.mergeReview.birthDate",
  tmdb_id: "admin.mergeReview.tmdb",
  wikidata_id: "admin.mergeReview.wikidata",
  awards: "admin.mergeReview.awards",
  years_active: "admin.mergeReview.yearsActive",
  social_media_links: "admin.mergeReview.socialLinks",
  profile_picture: "admin.mergeReview.picture",
};

function picture(value: unknown) {
  const result = v.safeParse(MergePicture, value);
  return result.success ? result.output : null;
}

function actorLabel(id: number) {
  const actor = preview.value?.actors.find((candidate) => candidate.id === id);
  return actor ? `${actor.firstname} ${actor.lastname} (#${id})` : `#${id}`;
}

function valueLabel(value: unknown): string {
  return typeof value === "object" ? (JSON.stringify(value) ?? "") : String(value);
}

async function loadPreview() {
  pending.value = true;
  error.value = "";
  preview.value = undefined;
  choices.value = {};
  requestId.value = undefined;
  submitted.value = undefined;
  try {
    preview.value = await $fetch<VoiceActorMergePreview>(`${route.value}/merge-preview`, {
      method: "POST",
      body: { duplicateIds: props.duplicateIds },
    });
  } catch (failure: unknown) {
    error.value = readErrorMessage(failure) ?? t("admin.mergeReview.previewError");
  } finally {
    pending.value = false;
  }
}

async function applyMerge() {
  if (pending.value || !preview.value || !canApply.value) return;
  const input: VoiceActorMergeApplyInput = {
    duplicateIds: props.duplicateIds,
    previewToken: preview.value.previewToken,
    fieldSources: { ...choices.value },
    reason: reason.value.trim(),
  };
  if (JSON.stringify(input) !== JSON.stringify(submitted.value)) {
    requestId.value = createRequestId();
    submitted.value = input;
  }
  if (!requestId.value) return;

  pending.value = true;
  error.value = "";
  try {
    receipt.value = await $fetch<VoiceActorMergeReceipt>(`${route.value}/merge`, {
      method: "POST",
      headers: { "Idempotency-Key": requestId.value },
      body: input,
    });
  } catch (failure: unknown) {
    if (readPath(failure, "data", "data", "code") === "stale_merge_preview") {
      preview.value = undefined;
      error.value = t("admin.mergeReview.stale");
    } else {
      error.value = readErrorMessage(failure) ?? t("admin.mergeReview.applyError");
    }
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <section class="space-y-4 rounded-xl border theme-border theme-surface-overlay p-4">
    <div v-if="receipt" class="space-y-2" role="status">
      <p class="font-semibold">{{ $t("admin.mergeReview.completed") }}</p>
      <p class="flex flex-wrap gap-3 text-sm">
        <NuxtLink :to="localePath(`/voice-actor/${receipt.keepId}`)" class="underline">
          {{ $t("admin.mergeReview.survivingProfile") }} #{{ receipt.keepId }}
        </NuxtLink>
        <span>{{ $t("admin.mergeReview.audit") }} {{ receipt.auditId }}</span>
      </p>
      <button type="button" class="rounded-lg border theme-border px-3 py-2" @click="emit('done')">
        {{ $t("admin.mergeReview.done") }}
      </button>
    </div>

    <template v-else>
      <p v-if="error" role="alert" class="theme-status-danger-text">{{ error }}</p>
      <button
        v-if="!preview"
        type="button"
        :disabled="pending"
        class="rounded-lg border theme-border px-4 py-2 disabled:opacity-50"
        @click="loadPreview"
      >
        {{ $t(pending ? "admin.mergeReview.loading" : "admin.mergeReview.preview") }}
      </button>

      <template v-else>
        <h3 class="font-semibold">{{ $t("admin.mergeReview.preview") }}</h3>
        <p class="text-sm theme-text-secondary">
          {{ actorLabel(keepId) }} ·
          {{
            $t("admin.mergeReview.effects", {
              move: preview.effects.creditsToMove,
              consolidate: preview.effects.creditsToConsolidate,
            })
          }}
        </p>

        <ul
          v-if="preview.blockers.length"
          class="list-disc space-y-1 pl-5 theme-status-warning-text"
        >
          <li v-for="blocker in preview.blockers" :key="blocker">
            {{ $t(`admin.mergeReview.${blocker}`) }}
          </li>
        </ul>

        <div class="space-y-3">
          <fieldset
            v-for="field in preview.fields.filter((item) => item.conflict)"
            :key="field.field"
            :disabled="pending"
            class="rounded-lg border theme-border p-3"
          >
            <legend class="px-1 text-sm font-medium">{{ $t(labels[field.field]) }}</legend>
            <div class="flex flex-wrap gap-2">
              <label
                v-for="option in field.options"
                :key="option.actorId"
                class="min-w-0 flex-1 basis-48 cursor-pointer rounded-lg border theme-border p-2 text-sm"
              >
                <span class="flex gap-2 font-medium">
                  <input
                    v-model="choices[field.field]"
                    type="radio"
                    :name="`merge-${keepId}-${field.field}`"
                    :value="option.actorId"
                  />
                  {{ actorLabel(option.actorId) }}
                </span>
                <template v-if="field.field === 'profile_picture' && picture(option.value)">
                  <NuxtImg
                    :src="
                      mediaImage(picture(option.value)?.path, {
                        storageBucket: 'voice_actor_profile_pictures',
                      })
                    "
                    alt=""
                    loading="lazy"
                    decoding="async"
                    class="my-2 size-20 rounded-lg object-cover"
                  />
                  <span
                    v-if="picture(option.value)?.credit"
                    class="block break-words theme-text-secondary"
                  >
                    {{ picture(option.value)?.credit?.author }} ·
                    {{ picture(option.value)?.credit?.license }}
                  </span>
                </template>
                <span
                  v-else
                  class="mt-1 block whitespace-pre-wrap break-words theme-text-secondary"
                >
                  {{ valueLabel(option.value) }}
                </span>
              </label>
            </div>
          </fieldset>
        </div>

        <details class="text-sm">
          <summary class="cursor-pointer font-medium">
            {{ $t("admin.mergeReview.automatic") }}
          </summary>
          <dl class="mt-2 space-y-2">
            <template
              v-for="field in preview.fields.filter((item) => !item.conflict)"
              :key="field.field"
            >
              <dt class="font-medium">{{ $t(labels[field.field]) }}</dt>
              <dd
                v-if="field.options[0]"
                class="whitespace-pre-wrap break-words theme-text-secondary"
              >
                <template
                  v-if="field.field === 'profile_picture' && picture(field.options[0].value)"
                >
                  <NuxtImg
                    :src="
                      mediaImage(picture(field.options[0].value)?.path, {
                        storageBucket: 'voice_actor_profile_pictures',
                      })
                    "
                    alt=""
                    loading="lazy"
                    decoding="async"
                    class="my-2 size-20 rounded-lg object-cover"
                  />
                  <span v-if="picture(field.options[0].value)?.credit">
                    {{ picture(field.options[0].value)?.credit?.author }} ·
                    {{ picture(field.options[0].value)?.credit?.license }}
                  </span>
                </template>
                <template v-else>{{ valueLabel(field.options[0].value) }}</template>
                <span class="block">{{ actorLabel(field.options[0].actorId) }}</span>
              </dd>
            </template>
          </dl>
        </details>

        <label v-if="preview.blockers.length === 0" class="block text-sm font-medium">
          {{ $t("admin.mergeReview.reason") }}
          <textarea
            v-model="reason"
            :disabled="pending"
            maxlength="1000"
            class="mt-1 block w-full rounded-lg theme-input p-2"
            rows="2"
          />
        </label>
        <button
          type="button"
          :disabled="pending || !canApply"
          class="rounded-lg border theme-border px-4 py-2 disabled:opacity-50"
          @click="applyMerge"
        >
          {{ $t(pending ? "admin.duplicates.merging" : "admin.duplicates.mergeSelected") }}
        </button>
      </template>
    </template>
  </section>
</template>
