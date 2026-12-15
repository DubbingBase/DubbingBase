<template>
  <div>
    <DetailsPage v-if="!loading">
      <DetailsHero
        :title="name"
        :image-url="profileUrl"
        :backdrop-url="backdropUrl"
        image-aspect-ratio="profile"
      >
        <template v-if="$slots['hero-top-right']" #top-right>
          <slot name="hero-top-right"></slot>
        </template>
        <template #metadata>
          <slot name="metadata"></slot>
        </template>
      </DetailsHero>

      <DetailsActionBar>
        <template #right>
          <slot name="actions"></slot>
          <DetailsShareButton :title="name ?? ''" />
        </template>
      </DetailsActionBar>

      <div class="w-full p-8">
        <slot name="biography"></slot>
        <slot name="content"></slot>
      </div>
    </DetailsPage>
    <PersonSkeleton v-else />
  </div>
</template>

<script setup lang="ts">
import DetailsPage from "./details/DetailsPage.vue";
import DetailsHero from "./details/DetailsHero.vue";
import DetailsActionBar from "./details/DetailsActionBar.vue";
import DetailsShareButton from "./details/DetailsShareButton.vue";
defineProps<{
  name?: string;
  profileUrl?: string | null;
  backdropUrl?: string | null;
  loading?: boolean;
}>();
</script>
