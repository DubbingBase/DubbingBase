<template>
  <AdminFormCard :title="title" :description="description">
    <div class="grid grid-cols-1 gap-5 md:grid-cols-2">
      <AdminFormField v-if="!trustedEditor" :label="studioLabel">
        <AdminAsyncAutocomplete
          v-model="studioId"
          :options="studioOptions"
          :search-fn="lookups.searchStudios"
          :placeholder="$t('projectEditor.searchStudio')"
          :allow-create="!trustedEditor"
          :display-fn="lookups.studioLabel"
          @create="(query: string) => emit('createStudio', query, (id: number) => (studioId = id))"
        />
      </AdminFormField>

      <AdminProjectCompaniesField
        v-if="!trustedEditor"
        v-model="otherCompanies"
        class="md:col-span-2"
        :options="studioOptions"
        :lookups="lookups"
      />

      <AdminFormField v-for="field in fields" :key="field.key" :label="field.label">
        <AdminAsyncAutocomplete
          :model-value="crew[field.key] ?? null"
          :options="voiceActorOptions"
          :search-fn="lookups.searchVoiceActors"
          :placeholder="$t('projectEditor.searchVoiceActor')"
          :prevent-clear="trustedEditor"
          :allow-create="!trustedEditor"
          :display-fn="lookups.voiceActorLabel"
          @update:model-value="
            (value: string | number | null) =>
              emit('update:crew', field.key, typeof value === 'number' ? value : null)
          "
          @create="
            (query: string) =>
              emit('createVoiceActor', query, (id: number) => emit('update:crew', field.key, id))
          "
        />
      </AdminFormField>
    </div>
  </AdminFormCard>
</template>

<script setup lang="ts">
const { trustedEditor } = useClientUser();
import type { AdminLookupOption, AdminLookups } from "~/composables/useAdminLookups";
import type { ProjectCompanyRow } from "~/utils/project-companies";

export interface CrewFieldDefinition {
  key: string;
  label: string;
}

/** Company plus crew pickers, shared by every project editor. */
defineProps<{
  title: string;
  description?: string;
  studioLabel: string;
  fields: CrewFieldDefinition[];
  /** Current crew member (voice actor id) per field key. */
  crew: Record<string, number | null>;
  studioOptions: AdminLookupOption[];
  voiceActorOptions: AdminLookupOption[];
  lookups: AdminLookups;
}>();
const emit = defineEmits<{
  "update:crew": [key: string, value: number | null];
  createStudio: [query: string, apply: (id: number) => void];
  createVoiceActor: [query: string, apply: (id: number) => void];
}>();
const studioId = defineModel<number | null>("studioId", { required: true });
const otherCompanies = defineModel<ProjectCompanyRow[]>("otherCompanies", { required: true });
</script>
