<template>
  <fieldset class="space-y-3">
    <legend class="mb-2 text-sm font-medium theme-text">
      {{ $t("projectEditor.otherCompanies") }}
    </legend>
    <div v-for="(row, index) in rows" :key="index" class="flex flex-wrap items-center gap-2">
      <div class="min-w-48 flex-1">
        <AdminAsyncAutocomplete
          :model-value="row.company_id"
          :options="options"
          :search-fn="lookups.searchStudios"
          :placeholder="$t('projectEditor.searchCompany')"
          :display-fn="lookups.studioLabel"
          @update:model-value="
            (value: string | number | null) =>
              update(index, { company_id: typeof value === 'number' ? value : null })
          "
        />
      </div>
      <select
        :value="row.role"
        :aria-label="$t('projectEditor.companyRole')"
        class="h-11 rounded-xl border theme-border theme-input px-3 text-base sm:text-sm theme-text focus:outline-none focus:ring-2 focus:ring-[var(--app-color-focus)]"
        @change="onRoleChange(index, $event)"
      >
        <option v-for="role in COMPANY_ROLES" :key="role" :value="role">
          {{ $t(`companyRole.${role}`) }}
        </option>
      </select>
      <button
        type="button"
        class="h-11 rounded-xl border theme-border px-3 text-sm theme-text"
        @click="rows = rows.filter((_, position) => position !== index)"
      >
        {{ $t("projectEditor.removeCompany") }}
      </button>
    </div>
    <button
      type="button"
      class="rounded-xl border theme-border px-3 py-2 text-sm theme-text disabled:opacity-50"
      :disabled="rows.length >= MAX_PROJECT_COMPANIES - 1"
      @click="rows = [...rows, { company_id: null, role: 'manufacturer' }]"
    >
      {{ $t("projectEditor.addCompany") }}
    </button>
  </fieldset>
</template>

<script setup lang="ts">
import { COMPANY_ROLES } from "@app/shared-logic";
import type { AdminLookupOption, AdminLookups } from "~/composables/useAdminLookups";
import {
  MAX_PROJECT_COMPANIES,
  isCompanyRole,
  type ProjectCompanyRow,
} from "~/utils/project-companies";

/** The companies of a project besides its main dubbing studio, each with its role. */
defineProps<{ options: AdminLookupOption[]; lookups: AdminLookups }>();
const rows = defineModel<ProjectCompanyRow[]>({ required: true });

const update = (index: number, change: Partial<ProjectCompanyRow>) => {
  rows.value = rows.value.map((row, position) =>
    position === index ? { ...row, ...change } : row,
  );
};

const onRoleChange = (index: number, event: Event) => {
  if (event.target instanceof HTMLSelectElement && isCompanyRole(event.target.value)) {
    update(index, { role: event.target.value });
  }
};
</script>
