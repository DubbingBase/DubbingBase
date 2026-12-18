<template><ToyProjectEditor /></template>

<script setup lang="ts">
import ToyProjectEditor from "~/components/admin/editors/ToyProjectEditor.vue";

definePageMeta({ middleware: "catalog-editor" });
</script>
