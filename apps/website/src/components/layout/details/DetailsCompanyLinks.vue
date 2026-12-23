<template>
  <DetailsStudioLink
    v-for="company in linkedCompanies(links)"
    :key="`${company.roles[0]}-${company.id}`"
    :studio="company"
  />
</template>

<script setup lang="ts">
import type { ProjectCompanyLink } from "@app/shared-logic";
import { linkedCompanies } from "~/utils/project-companies";
import DetailsStudioLink from "./DetailsStudioLink.vue";

defineProps<{ links?: ProjectCompanyLink[] | null }>();
</script>
