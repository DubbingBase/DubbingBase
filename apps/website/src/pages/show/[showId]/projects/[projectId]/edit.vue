<template><ShowProjectEditor /></template>

<script setup lang="ts">
import ShowProjectEditor from "~/components/admin/editors/ShowProjectEditor.vue";

definePageMeta({ middleware: "catalog-editor" });
</script>
