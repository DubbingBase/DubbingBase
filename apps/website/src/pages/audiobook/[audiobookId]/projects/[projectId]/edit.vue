<template><AudiobookProjectEditor /></template>

<script setup lang="ts">
import AudiobookProjectEditor from "~/components/admin/editors/AudiobookProjectEditor.vue";

definePageMeta({ middleware: "catalog-editor" });
</script>
