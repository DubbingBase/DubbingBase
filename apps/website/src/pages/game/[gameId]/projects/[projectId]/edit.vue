<template><GameProjectEditor /></template>

<script setup lang="ts">
import GameProjectEditor from "~/components/admin/editors/GameProjectEditor.vue";

definePageMeta({ middleware: "catalog-editor" });
</script>
