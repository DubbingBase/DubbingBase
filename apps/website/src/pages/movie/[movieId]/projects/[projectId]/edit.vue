<template><MovieProjectEditor /></template>

<script setup lang="ts">
import MovieProjectEditor from "~/components/admin/editors/MovieProjectEditor.vue";

definePageMeta({ middleware: "catalog-editor" });
</script>
