<template>
  <section
    v-if="isAdmin"
    class="theme-border theme-surface-muted rounded-xl border p-4 sm:p-5"
    :aria-labelledby="headingId"
  >
    <h2 :id="headingId" class="text-sm font-semibold uppercase tracking-wider theme-text-muted">
      {{ $t("characterIdentity.tvdbTitle") }}
    </h2>
    <p class="mt-3 text-sm theme-text-secondary">
      {{ $t("characterIdentity.tvdbNotRegistered", { name }) }}
    </p>
    <div class="mt-4 flex flex-wrap gap-3">
      <button
        type="button"
        class="theme-primary-bg min-h-11 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
        :disabled="isBusy"
        @click="createCharacter"
      >
        {{ $t("characterIdentity.tvdbCreate") }}
      </button>
      <button
        type="button"
        class="theme-border theme-hover-surface-muted min-h-11 rounded-lg border px-4 py-2 text-sm theme-text disabled:opacity-50"
        :disabled="isBusy"
        @click="registerOnly"
      >
        {{ $t("characterIdentity.tvdbLinkExisting") }}
      </button>
    </div>
    <p v-if="errorMessage" role="alert" class="mt-3 text-sm theme-status-danger-text">
      {{ errorMessage }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { useCharacterIdentity } from "~/composables/useCharacterIdentity";
import { useClientUser } from "~/composables/useClientUser";
import { getDubbingProjectSaveErrorMessage } from "~/utils/dubbing-project-save";

/**
 * Admin shortcuts on a TVDB character that DubbingBase has no role for yet. Registering the role makes the
 * regular link panel appear; "create" also creates the global character in the same step.
 */
const props = defineProps<{
  mediaType: "movie" | "tv";
  mediaId: number;
  tvdbCharacterId: number;
  name: string;
}>();
const emit = defineEmits<{ changed: [] }>();

const { isAdmin } = useClientUser();
const { registerTvdbRole, createCharacterForRole } = useCharacterIdentity();
const headingId = useId();
const isBusy = ref(false);
const errorMessage = ref("");

async function run(withCharacter: boolean) {
  isBusy.value = true;
  errorMessage.value = "";
  try {
    const role = await registerTvdbRole({
      mediaType: props.mediaType,
      mediaId: props.mediaId,
      tvdbCharacterId: props.tvdbCharacterId,
      name: props.name,
    });
    if (withCharacter) {
      await createCharacterForRole(
        { id: role.role_id, updatedAt: role.updated_at },
        null,
        role.kind,
      );
    }
    emit("changed");
  } catch (error) {
    errorMessage.value = getDubbingProjectSaveErrorMessage(error);
  } finally {
    isBusy.value = false;
  }
}
const createCharacter = () => run(true);
const registerOnly = () => run(false);
</script>
