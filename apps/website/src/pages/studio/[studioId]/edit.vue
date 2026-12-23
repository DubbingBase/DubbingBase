<template>
  <div class="theme-surface-raised theme-bg min-h-screen theme-text py-12 px-4">
    <div class="max-w-3xl mx-auto">
      <div class="mb-8 flex items-center justify-between">
        <div>
          <h1 class="text-3xl font-bold">
            {{ isEditMode ? $t("studioEdit.titleEdit") : $t("studioEdit.titleCreate") }}
          </h1>
          <p class="theme-text-muted mt-2">
            {{
              $t("studioEdit.fillInfo", {
                verb: isEditMode ? $t("studioEdit.saveUpdate") : $t("studioEdit.saveCreate"),
              })
            }}
          </p>
        </div>
        <NuxtLink
          :to="isEditMode ? localePath(`/studio/${studioId}`) : localePath('/studios')"
          class="px-4 py-2 theme-surface-muted theme-hover-surface-muted rounded-lg transition-colors text-sm font-medium"
          >{{ $t("common.cancelButton") }}</NuxtLink
        >
      </div>

      <div v-if="loading" class="flex justify-center py-12">
        <div class="animate-spin rounded-full h-8 w-8 border-b-2 border-cyan-500"></div>
      </div>

      <form
        v-else
        @submit.prevent="saveStudio"
        class="theme-surface rounded-2xl p-6 md:p-8 border theme-border-subtle theme-border shadow-sm"
      >
        <div class="space-y-6">
          <div>
            <label class="block text-sm font-semibold mb-2 theme-text-secondary">{{
              $t("studioEdit.studioName")
            }}</label>
            <input
              v-model="form.name"
              type="text"
              required
              class="w-full theme-surface-raised theme-input border theme-border-subtle theme-border rounded-xl px-4 py-3 focus:outline-none theme-focus transition-colors"
              placeholder="Ex: Dubbing Brothers"
            />
          </div>

          <fieldset v-if="canEditStudioLogo">
            <legend class="text-sm font-semibold mb-2 theme-text-secondary">
              {{ $t("studioEdit.roles") }}
            </legend>
            <div class="flex flex-wrap gap-4">
              <label v-for="role in COMPANY_ROLES" :key="role" class="flex items-center gap-2">
                <input v-model="selectedRoles" type="checkbox" :value="role" />
                {{ $t(`companyRole.${role}`) }}
              </label>
            </div>
          </fieldset>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label class="block text-sm font-semibold mb-2 theme-text-secondary">{{
                $t("common.country")
              }}</label>
              <input
                v-model="form.country"
                type="text"
                class="w-full theme-surface-raised theme-input border theme-border-subtle theme-border rounded-xl px-4 py-3 focus:outline-none theme-focus transition-colors"
                placeholder="Ex: France"
              />
            </div>
            <div>
              <label class="block text-sm font-semibold mb-2 theme-text-secondary">{{
                $t("common.city")
              }}</label>
              <input
                v-model="form.city"
                type="text"
                class="w-full theme-surface-raised theme-input border theme-border-subtle theme-border rounded-xl px-4 py-3 focus:outline-none theme-focus transition-colors"
                placeholder="Ex: Paris"
              />
            </div>
          </div>

          <div>
            <label class="block text-sm font-semibold mb-2 theme-text-secondary">{{
              $t("studioEdit.website")
            }}</label>
            <input
              v-model="form.website_url"
              type="url"
              class="w-full theme-surface-raised theme-input border theme-border-subtle theme-border rounded-xl px-4 py-3 focus:outline-none theme-focus transition-colors"
              placeholder="https://..."
            />
          </div>

          <div class="space-y-2">
            <label class="block text-sm font-semibold mb-2 theme-text-secondary">{{
              $t("admin.studios.studioLogo")
            }}</label>
            <div class="flex items-center gap-4">
              <StudioLogo
                :src="logoPreview || mediaImage(form.logo_url, { storageBucket: 'studio_logos' })"
                :alt="form.name"
                class="w-16 text-2xl"
              />
              <div v-if="canEditStudioLogo" class="flex-1 space-y-2">
                <input
                  ref="fileInput"
                  type="file"
                  accept="image/*"
                  @change="onLogoChange"
                  class="hidden"
                />
                <ImageCropperDialog
                  :file="cropSource"
                  @confirm="onLogoCropped"
                  @cancel="cropSource = null"
                />
                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    @click="triggerFileInput"
                    class="py-2 px-4 theme-surface-muted theme-hover-surface-muted theme-text text-xs font-semibold rounded-lg transition-colors"
                  >
                    {{ logoPreview ? $t("studioEdit.changeLogo") : $t("studioEdit.uploadLogo") }}
                  </button>
                  <button
                    v-if="logoPreview || form.logo_url"
                    type="button"
                    @click="clearLogo"
                    class="py-2 px-4 theme-status-danger theme-hover-surface-muted text-xs font-semibold rounded-lg transition-colors"
                  >
                    {{ $t("common.delete") }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div>
            <label class="block text-sm font-semibold mb-2 theme-text-secondary">{{
              $t("common.description")
            }}</label>
            <textarea
              v-model="form.description"
              rows="5"
              class="w-full theme-surface-raised theme-input border theme-border-subtle theme-border rounded-xl px-4 py-3 focus:outline-none theme-focus transition-colors resize-y"
              placeholder="Description ou historique du studio..."
            ></textarea>
          </div>
        </div>

        <div v-if="errorMsg" class="mt-6 p-4 theme-status-danger rounded-xl border">
          {{ errorMsg }}
        </div>

        <div class="mt-8 flex justify-end">
          <button
            type="submit"
            :disabled="isSaving || !form.name || selectedRoles.length === 0"
            class="px-6 py-3 theme-primary-bg theme-hover-primary-bg font-medium rounded-xl transition-colors disabled:opacity-50 flex items-center gap-2"
          >
            <span
              v-if="isSaving"
              class="animate-spin rounded-full h-4 w-4 border-b-2 border-white"
            ></span>
            {{ isSaving ? $t("studioEdit.saving") : $t("studioEdit.save") }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import StudioLogo from "~/components/studio/StudioLogo.vue";
import { ref, computed, onMounted } from "vue";
import imageCompression from "browser-image-compression";
import { COMPANY_ROLES, resolveMediaImage } from "@app/shared-logic";
import { useMediaImage } from "~/composables/useMediaImage";

const mediaImage = useMediaImage();
const { supabaseUrl } = useRuntimeConfig().public;

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const supabase = useSupabaseClient();
const user = useSupabaseUser();
// Logo uploads go to a bucket only admins and editors can write to, and the server rejects
// logo changes from everyone else.
const canEditStudioLogo = computed(() => {
  const role = user.value?.app_metadata?.role;
  return role === "admin" || role === "editor";
});

const studioRouteParam = route.params.studioId;
const studioId = Array.isArray(studioRouteParam) ? (studioRouteParam[0] ?? "") : studioRouteParam;
const isEditMode = computed(() => studioId && studioId !== "new");

const form = ref({
  name: "",
  country: "",
  city: "",
  website_url: "",
  logo_url: "",
  description: "",
});

const selectedRoles = ref<string[]>(["studio"]);
const logoFile = ref<File | null>(null);
const logoPreview = ref<string | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const pendingRequestId = ref<string | null>(null);

watch(
  [form, selectedRoles],
  () => {
    pendingRequestId.value = null;
  },
  { deep: true },
);

const triggerFileInput = () => {
  fileInput.value?.click();
};

const clearLogo = () => {
  pendingRequestId.value = null;
  if (fileInput.value) fileInput.value.value = "";
  logoFile.value = null;
  logoPreview.value = null;
  form.value.logo_url = "";
};

const cropSource = ref<File | null>(null);

const onLogoChange = (event: Event) => {
  if (!(event.target instanceof HTMLInputElement)) return;
  const input = event.target;
  const file = input.files?.[0];
  input.value = "";
  if (file) cropSource.value = file;
};

const onLogoCropped = (file: File) => {
  cropSource.value = null;
  {
    pendingRequestId.value = null;
    logoFile.value = file;
    const reader = new FileReader();
    reader.onload = (loadEvent) => {
      if (loadEvent.target instanceof FileReader && typeof loadEvent.target.result === "string") {
        logoPreview.value = loadEvent.target.result;
      }
    };
    reader.readAsDataURL(file);
  }
};

const loading = ref(false);
const isSaving = ref(false);
const errorMsg = ref<string | null>(null);

const { data: initialStudio } = await useAsyncData(
  `studio-edit-${studioId}`,
  async () => {
    if (!isEditMode.value) return null;
    const { data, error } = await supabase
      .from("companies")
      .select("*")
      .eq("id", Number(studioId))
      .single();
    if (error) throw error;
    return data;
  },
  { getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp) },
);

watch(
  initialStudio,
  (data) => {
    if (data) {
      form.value = {
        name: data.name || "",
        country: data.country || "",
        city: data.city || "",
        website_url: data.website_url || "",
        logo_url: data.logo_url || "",
        description: data.description || "",
      };
      selectedRoles.value = [...data.roles];
    }
  },
  { immediate: true },
);

const saveStudio = async () => {
  if (!form.value.name.trim()) return;

  isSaving.value = true;
  errorMsg.value = null;

  try {
    const requestId = pendingRequestId.value ?? crypto.randomUUID();
    pendingRequestId.value = requestId;
    let finalLogoUrl = form.value.logo_url.trim() || null;
    if (logoFile.value) {
      const options = {
        maxSizeMB: 1,
        maxWidthOrHeight: 1024,
        useWebWorker: true,
      };
      const compressedFile = await imageCompression(logoFile.value, options);
      const fileExt = logoFile.value.name.split(".").pop() || "jpg";
      const actualStudioId = isEditMode.value ? studioId : `pending_${requestId}`;
      const filePath = `${actualStudioId}/${requestId}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from("studio_logos")
        .upload(filePath, compressedFile, {
          cacheControl: "3600",
          upsert: true,
        });

      if (!uploadError) {
        finalLogoUrl = resolveMediaImage(filePath, {
          storageBucket: "studio_logos",
          storageBase: supabaseUrl ?? "",
        });
      } else {
        console.error("Logo upload error:", uploadError);
      }
    }

    const shouldUpdateLogo =
      canEditStudioLogo.value && finalLogoUrl !== (initialStudio.value?.logo_url ?? null);

    // Sent only when changed: everyone else edits the profile without touching the roles.
    const previousRoles = initialStudio.value?.roles ?? ["studio"];
    const rolesChanged =
      canEditStudioLogo.value &&
      [...selectedRoles.value].sort().join() !== [...previousRoles].sort().join();

    const payload = {
      id: isEditMode.value ? studioId : null,
      updates: {
        name: form.value.name.trim(),
        description: form.value.description.trim() || null,
        country: form.value.country.trim() || null,
        city: form.value.city.trim() || null,
        website_url: form.value.website_url.trim() || null,
        ...(shouldUpdateLogo ? { logo_url: finalLogoUrl } : {}),
        ...(rolesChanged ? { roles: selectedRoles.value } : {}),
      },
      expectedUpdatedAt: initialStudio.value?.updated_at ?? null,
      requestId,
    };

    const result = await $fetch<{ studioId: number }>("/api/save-studio", {
      method: "POST",
      body: payload,
    });

    pendingRequestId.value = null;
    router.push(localePath(`/studio/${isEditMode.value ? studioId : result.studioId}`));
  } catch (err: unknown) {
    console.error("Error saving studio:", err);
    const errorData = typeof err === "object" && err !== null && "data" in err ? err.data : null;
    const serverMessage =
      typeof errorData === "object" &&
      errorData !== null &&
      "message" in errorData &&
      typeof errorData.message === "string"
        ? errorData.message
        : null;
    errorMsg.value = serverMessage || "Une erreur s'est produite lors de la sauvegarde.";
  } finally {
    isSaving.value = false;
  }
};
</script>
