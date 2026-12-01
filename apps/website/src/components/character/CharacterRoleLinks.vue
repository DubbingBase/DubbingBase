<template>
  <AppChip v-if="isAdmin" :to="localePath(`/character/${kind}/${role.id}?manage=1`)" size="md">
    {{ $t("characterIdentity.rolePage") }}
  </AppChip>
  <AppChip v-if="role.igdbUrl" :href="role.igdbUrl" size="md">
    {{ $t("characterIdentity.igdbCharacter") }}
  </AppChip>
  <AppChip v-if="role.tvdbUrl" :href="role.tvdbUrl" size="md">TVDB</AppChip>
  <AppChip v-if="wikidataUrl" :href="wikidataUrl" size="md">Wikidata</AppChip>
</template>

<script setup lang="ts">
import AppChip from "../AppChip.vue";
import { useClientUser } from "~/composables/useClientUser";

const { isAdmin } = useClientUser();

// The role page edits the roles of one medium: games and films each have their own.
const props = defineProps<{
  kind: "game" | "movie" | "show";
  role: {
    id: string;
    igdbUrl: string | null;
    tvdbUrl: string | null;
    wikidataQid: string | null;
  };
}>();

const localePath = useLocalePath();

// Wikidata ids are Q followed by digits; anything else is not linked.
const wikidataUrl = computed(() =>
  props.role.wikidataQid && /^Q[1-9][0-9]*$/.test(props.role.wikidataQid)
    ? `https://www.wikidata.org/wiki/${props.role.wikidataQid}`
    : null,
);
</script>
