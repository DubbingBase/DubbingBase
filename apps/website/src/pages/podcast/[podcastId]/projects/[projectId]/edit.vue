<template><PodcastProjectEditor /></template>

<script setup lang="ts">
import PodcastProjectEditor from "~/components/admin/editors/PodcastProjectEditor.vue";

definePageMeta({ middleware: "catalog-editor" });
</script>
