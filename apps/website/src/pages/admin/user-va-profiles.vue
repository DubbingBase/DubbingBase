<template>
  <div class="max-w-2xl mx-auto space-y-6">
    <!-- Intro Card -->
    <div class="theme-surface-overlay p-6 rounded-2xl border theme-border">
      <h3 class="text-lg font-bold theme-text">
        {{ $t("admin.userVaProfiles.title") }}
      </h3>
      <p class="text-sm theme-text-muted mt-1">
        {{ $t("admin.userVaProfiles.description") }}
      </p>
    </div>

    <!-- Form Panel -->
    <div class="theme-surface-overlay border theme-border rounded-2xl p-6 space-y-6 shadow-xl">
      <!-- User Autocomplete -->
      <div class="space-y-2 relative">
        <label class="text-xs font-bold theme-text-muted uppercase tracking-wider block">{{
          $t("admin.userVaProfiles.selectUserAccount")
        }}</label>
        <div class="flex items-center space-x-2">
          <div class="relative flex-1">
            <input
              type="text"
              v-model="userQuery"
              placeholder="Search user email..."
              @focus="isUserDropdownOpen = true"
              @input="handleUserInput"
              class="w-full px-4 py-3 theme-input border theme-border rounded-xl theme-text theme-placeholder focus:outline-none focus:ring-2 focus:ring-[var(--app-color-focus)] text-sm"
            />
            <span class="absolute right-3.5 top-3.5 theme-text-muted">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
            </span>
          </div>
          <!-- Clear Button -->
          <button
            v-if="selectedUser"
            @click="clearUserSelection"
            class="p-3 theme-input border theme-border theme-text-muted theme-hover-text rounded-xl theme-hover-surface-muted transition-colors"
          >
            <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        <!-- User Dropdown Panel -->
        <div
          v-if="isUserDropdownOpen && filteredUsers.length > 0"
          class="absolute z-40 left-0 right-0 mt-1.5 max-h-60 overflow-y-auto theme-surface-overlay border theme-border rounded-xl shadow-2xl divide-y theme-divide"
        >
          <PaginatedResponsiveGrid
            :items="filteredUsers"
            :pagination-label="$t('admin.userVaProfiles.selectUserAccount')"
            :page="userSearchPage"
            :page-size="8"
            :item-key="(u) => u.id"
            grid-class="divide-y theme-divide"
            @update:page="userSearchPage = $event"
          >
            <template #default="{ item: u }">
              <div
                :key="u.id"
                @click="selectUser(u)"
                class="px-4 py-3 theme-hover-surface-muted cursor-pointer flex flex-col transition-colors"
              >
                <span class="text-sm font-semibold theme-text">{{ u.email }}</span>
                <span class="text-xs theme-text-muted font-mono mt-0.5">{{ u.id }}</span>
              </div>
            </template>
          </PaginatedResponsiveGrid>
        </div>
        <!-- Loader / Empty feedback in dropdown -->
        <div
          v-else-if="isUserDropdownOpen && userQuery.trim() && userLoading"
          class="absolute z-40 left-0 right-0 mt-1.5 p-4 theme-surface-overlay border theme-border rounded-xl text-center theme-text-muted text-xs"
        >
          {{ $t("admin.userVaProfiles.loadingUsersList") }}
        </div>
        <div
          v-else-if="isUserDropdownOpen && userQuery.trim() && filteredUsers.length === 0"
          class="absolute z-40 left-0 right-0 mt-1.5 p-4 theme-surface-overlay border theme-border rounded-xl text-center theme-text-muted text-xs"
        >
          {{ $t("admin.userVaProfiles.noMatchingUser") }}
        </div>
      </div>

      <!-- Voice Actor Autocomplete -->
      <div class="space-y-2 relative">
        <label class="text-xs font-bold theme-text-muted uppercase tracking-wider block">{{
          $t("admin.userVaProfiles.selectVoiceActorProfile")
        }}</label>
        <div class="flex items-center space-x-2">
          <div class="relative flex-1">
            <input
              type="text"
              v-model="voiceActorQuery"
              placeholder="Search voice actor name..."
              @focus="isVoiceActorDropdownOpen = true"
              @input="handleVoiceActorInput"
              class="w-full px-4 py-3 theme-input border theme-border rounded-xl theme-text theme-placeholder focus:outline-none focus:ring-2 focus:ring-[var(--app-color-focus)] text-sm"
            />
            <span class="absolute right-3.5 top-3.5 theme-text-muted">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
            </span>
          </div>
          <!-- Clear Button -->
          <button
            v-if="selectedVoiceActor"
            @click="clearVoiceActorSelection"
            class="p-3 theme-input border theme-border theme-text-muted theme-hover-text rounded-xl theme-hover-surface-muted transition-colors"
          >
            <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        <!-- Voice Actor Dropdown Panel -->
        <div
          v-if="isVoiceActorDropdownOpen && voiceActorResults.length > 0"
          class="absolute z-40 left-0 right-0 mt-1.5 max-h-60 overflow-y-auto theme-surface-overlay border theme-border rounded-xl shadow-2xl divide-y theme-divide"
        >
          <div
            v-for="va in voiceActorResults"
            :key="va.id"
            @click="selectVoiceActor(va)"
            class="px-4 py-3 theme-hover-surface-muted cursor-pointer flex items-center space-x-3 transition-colors"
          >
            <div
              class="h-8 w-8 rounded-full overflow-hidden border theme-border theme-input shrink-0 flex items-center justify-center theme-text-muted"
            >
              <NuxtImg
                format="webp"
                v-if="va.profile_picture"
                :src="getProfilePictureUrl(va.profile_picture) || undefined"
                class="h-full w-full object-cover"
              />
              <svg v-else class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                />
              </svg>
            </div>
            <span class="text-sm font-semibold theme-text"
              >{{ va.firstname }} {{ va.lastname }}</span
            >
          </div>
        </div>
        <!-- Loader / Empty feedback in dropdown -->
        <div
          v-else-if="isVoiceActorDropdownOpen && voiceActorQuery.trim() && voiceActorSearching"
          class="absolute z-40 left-0 right-0 mt-1.5 p-4 theme-surface-overlay border theme-border rounded-xl text-center theme-text-muted text-xs"
        >
          {{ $t("admin.userVaProfiles.searchingVoiceActors") }}
        </div>
        <div
          v-else-if="
            isVoiceActorDropdownOpen && voiceActorQuery.trim() && voiceActorResults.length === 0
          "
          class="absolute z-40 left-0 right-0 mt-1.5 p-4 theme-surface-overlay border theme-border rounded-xl text-center theme-text-muted text-xs"
        >
          {{ $t("admin.userVaProfiles.noVoiceActorsMatching") }}
        </div>
      </div>

      <!-- Selected State cards -->
      <div
        v-if="selectedUser || selectedVoiceActor"
        class="p-4 theme-input border theme-border rounded-xl space-y-2.5"
      >
        <div v-if="selectedUser" class="flex justify-between items-center text-xs">
          <span class="theme-text-muted font-bold uppercase tracking-wider">{{
            $t("admin.userVaProfiles.targetUser")
          }}</span>
          <span class="font-semibold theme-status-info-text font-mono">{{
            selectedUser.email
          }}</span>
        </div>
        <div v-if="selectedVoiceActor" class="flex justify-between items-center text-xs">
          <span class="theme-text-muted font-bold uppercase tracking-wider">{{
            $t("admin.userVaProfiles.voiceActorProfile")
          }}</span>
          <span class="font-semibold theme-status-info-text font-mono"
            >{{ selectedVoiceActor.firstname }} {{ selectedVoiceActor.lastname }}</span
          >
        </div>
      </div>

      <!-- Action Button -->
      <button
        @click="linkUserVoiceActor"
        :disabled="!selectedUser || !selectedVoiceActor || linking"
        class="w-full py-3.5 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-semibold rounded-xl shadow-lg transition-all duration-200 hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 flex justify-center items-center text-sm"
      >
        <span
          v-if="linking"
          class="animate-spin rounded-full h-5 w-5 border-b-2 border-white mr-2"
        ></span>
        <span>{{ $t("admin.userVaProfiles.linkProfileAccount") }}</span>
      </button>
    </div>

    <!-- Existing Links Panel -->
    <div class="theme-surface-overlay border theme-border rounded-2xl p-6 space-y-6 shadow-xl mt-8">
      <div class="flex items-center justify-between">
        <h3 class="text-lg font-bold theme-text">
          {{ $t("admin.userVaProfiles.existingLinks") }}
        </h3>
        <button
          @click="() => fetchExistingLinks()"
          class="p-2 theme-input border theme-border theme-text-muted theme-hover-text rounded-xl theme-hover-surface-muted transition-colors"
          title="Refresh List"
        >
          <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
            />
          </svg>
        </button>
      </div>
      <div v-if="linksLoading" class="theme-text-muted text-sm py-4 text-center">
        {{ $t("admin.userVaProfiles.loadingLinks") }}
      </div>
      <div v-else-if="existingLinks.length === 0" class="theme-text-muted text-sm py-4 text-center">
        {{ $t("admin.userVaProfiles.noProfilesLinked") }}
      </div>
      <PaginatedResponsiveGrid
        v-else
        :items="existingLinks"
        :pagination-label="$t('admin.userVaProfiles.existingLinks')"
        :item-key="(link) => link.id"
        grid-class="space-y-3"
      >
        <template #default="{ item: link }">
          <div
            :key="link.id"
            class="flex items-center justify-between p-4 theme-input border theme-border rounded-xl"
          >
            <div class="flex flex-col gap-1">
              <span class="text-sm font-bold theme-text">{{ link.userEmail }}</span>
              <span class="text-xs theme-text-muted font-mono">{{ link.user_id }}</span>
            </div>
            <svg
              class="h-4 w-4 theme-text-secondary mx-4 shrink-0"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M14 5l7 7m0 0l-7 7m7-7H3"
              />
            </svg>
            <div class="flex items-center space-x-3 text-right">
              <span class="text-sm font-bold theme-status-info-text">{{
                link.voiceActorName
              }}</span>
              <div
                class="h-8 w-8 rounded-full overflow-hidden border theme-border theme-input shrink-0 flex items-center justify-center theme-text-muted"
              >
                <NuxtImg
                  format="webp"
                  v-if="link.voiceActorImage"
                  :src="getProfilePictureUrl(link.voiceActorImage) || undefined"
                  class="h-full w-full object-cover"
                />
                <svg v-else class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                  />
                </svg>
              </div>
              <button
                type="button"
                :disabled="unlinkingId === link.id"
                class="ml-2 px-3 py-1.5 text-xs font-semibold rounded-lg border theme-status-danger theme-status-danger-text disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                @click="unlinkUserVoiceActor(link)"
              >
                {{ $t("admin.userVaProfiles.unlink") }}
              </button>
            </div>
          </div>
        </template>
      </PaginatedResponsiveGrid>
    </div>

    <!-- Toast Notifications -->
    <div
      v-if="toast.show"
      class="fixed bottom-6 right-6 z-50 p-4 rounded-xl border shadow-2xl text-sm max-w-sm flex items-center space-x-3"
      :class="
        toast.type === 'success'
          ? 'theme-status-success border-[var(--app-color-success-border)] theme-status-success-text'
          : toast.type === 'error'
            ? 'theme-status-danger border-[var(--app-color-danger-border)] theme-status-danger-text'
            : 'theme-surface-overlay theme-border theme-text'
      "
    >
      <span>{{ toast.message }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
});

import { ref, computed, onMounted, onUnmounted } from "vue";
import { refDebounced } from "@vueuse/core";
import type { Tables } from "@app/supabase/types";
import { readErrorMessage } from "~/utils/error-message";
import { useMediaImage } from "~/composables/useMediaImage";

const mediaImage = useMediaImage();
const supabase = useSupabaseClient();
const { t } = useI18n();

const getProfilePictureUrl = (path: string | null) =>
  mediaImage(path, { storageBucket: "voice_actor_profile_pictures" });

interface User {
  id: string;
  email: string;
}

type VoiceActor = Pick<Tables<"voice_actors">, "id" | "firstname" | "lastname" | "profile_picture">;

// Selections
const selectedUser = ref<User | null>(null);
const selectedVoiceActor = ref<VoiceActor | null>(null);

// Search Query Inputs
const userQuery = ref("");
const voiceActorQuery = ref("");

// Dropdowns visibility
const isUserDropdownOpen = ref(false);
const isVoiceActorDropdownOpen = ref(false);

// Query States
const allUsers = ref<User[]>([]);
const userLoading = ref(false);
const usersFetched = ref(false);

const voiceActorResults = ref<VoiceActor[]>([]);
const voiceActorSearching = ref(false);
const linking = ref(false);
const pendingLinkRequest = ref<{
  requestId: string;
  userId: string;
  voiceActorId: number;
} | null>(null);

type ExistingLink = Pick<Tables<"user_voice_actor_links">, "id" | "user_id" | "voice_actor_id"> & {
  userEmail: string;
  voiceActorName: string;
  voiceActorImage: string | null;
};

const existingLinks = ref<ExistingLink[]>([]);
const linksLoading = ref(false);

// Debouncing helpers
let vaSearchTimer: ReturnType<typeof setTimeout> | null = null;

const toast = ref({
  show: false,
  message: "",
  type: "info",
});

const showToast = (message: string, type: "success" | "error" | "info" = "info") => {
  toast.value = { show: true, message, type };
  setTimeout(() => {
    toast.value.show = false;
  }, 3000);
};

const {
  data: initialData,
  pending,
  refresh: fetchExistingLinks,
} = await useAsyncData(
  "admin-user-va-links",
  async () => {
    // Fetch users
    const userData = await $fetch<{ users: User[] }>("/api/list_users?projection=admin-list");
    const users = userData?.users || [];

    // Fetch existing links
    const { data: linksData, error: linksError } = await supabase
      .from("user_voice_actor_links")
      .select("id, user_id, voice_actor_id, voice_actors(id, firstname, lastname, profile_picture)")
      .order("created_at", { ascending: false });
    if (linksError) throw linksError;

    return {
      users,
      links: linksData || [],
    };
  },
  { getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp) },
);

watch(
  initialData,
  (data) => {
    if (data) {
      allUsers.value = data.users;
      usersFetched.value = true;

      const userEmails = new Map(data.users.map((user) => [user.id, user.email]));
      existingLinks.value = data.links.map((link) => ({
        id: link.id,
        user_id: link.user_id,
        voice_actor_id: link.voice_actor_id,
        userEmail: userEmails.get(link.user_id) || "Unknown User",
        voiceActorName: link.voice_actors
          ? `${link.voice_actors.firstname} ${link.voice_actors.lastname}`
          : "Unknown Actor",
        voiceActorImage: link.voice_actors?.profile_picture || null,
      }));
    }
  },
  { immediate: true },
);

watch(
  pending,
  (val) => {
    userLoading.value = val;
    linksLoading.value = val;
  },
  { immediate: true },
);

const handleUserInput = () => {
  isUserDropdownOpen.value = true;
};

// Filter users list based on input
const debouncedUserQuery = refDebounced(userQuery, 150);
const userSearchPage = ref(1);
watch(debouncedUserQuery, () => {
  userSearchPage.value = 1;
});
const filteredUsers = computed(() => {
  if (!debouncedUserQuery.value.trim()) return allUsers.value;
  const q = debouncedUserQuery.value.toLowerCase().trim();
  return allUsers.value.filter((u) => u.email?.toLowerCase().includes(q));
});

const selectUser = (u: User) => {
  selectedUser.value = u;
  userQuery.value = u.email;
  isUserDropdownOpen.value = false;
};

const clearUserSelection = () => {
  selectedUser.value = null;
  userQuery.value = "";
  isUserDropdownOpen.value = false;
};

const handleVoiceActorInput = () => {
  isVoiceActorDropdownOpen.value = true;
  if (vaSearchTimer) clearTimeout(vaSearchTimer);
  vaSearchTimer = setTimeout(() => {
    searchVoiceActors();
  }, 300);
};

const searchVoiceActors = async () => {
  const query = voiceActorQuery.value.trim();
  if (!query) {
    voiceActorResults.value = [];
    return;
  }

  voiceActorSearching.value = true;
  try {
    const data = await $fetch<VoiceActor[]>("/api/search-voice-actors", {
      query: { query, limit: 10, projection: "admin-search" },
    });

    voiceActorResults.value = data || [];
  } catch (err: unknown) {
    console.error("Error searching voice actors:", err);
    showToast("Failed to search voice actors", "error");
  } finally {
    voiceActorSearching.value = false;
  }
};

const selectVoiceActor = (va: VoiceActor) => {
  selectedVoiceActor.value = va;
  voiceActorQuery.value = `${va.firstname} ${va.lastname}`;
  isVoiceActorDropdownOpen.value = false;
};

const clearVoiceActorSelection = () => {
  selectedVoiceActor.value = null;
  voiceActorQuery.value = "";
  voiceActorResults.value = [];
  isVoiceActorDropdownOpen.value = false;
};

const linkUserVoiceActor = async () => {
  if (!selectedUser.value || !selectedVoiceActor.value) return;

  const userId = selectedUser.value.id;
  const voiceActorId = selectedVoiceActor.value.id;
  let request = pendingLinkRequest.value;
  if (!request || request.userId !== userId || request.voiceActorId !== voiceActorId) {
    request = {
      requestId: crypto.randomUUID(),
      userId,
      voiceActorId,
    };
    pendingLinkRequest.value = request;
  }

  linking.value = true;
  try {
    await $fetch("/api/link-user-voice-actor", {
      method: "POST",
      body: {
        request_id: request.requestId,
        user_id: userId,
        voice_actor_id: voiceActorId,
      },
    });
    pendingLinkRequest.value = null;

    showToast("User account successfully linked to voice actor profile", "success");

    // Reset inputs
    clearUserSelection();
    clearVoiceActorSelection();
    fetchExistingLinks();
  } catch (err: unknown) {
    console.error("Error linking user to voice actor:", err);
    showToast(readErrorMessage(err) || "Failed to link profile", "error");
  } finally {
    linking.value = false;
  }
};

// One request id per link and attempt, so a retry after a network failure replays the same
// unlink instead of being treated as a new one.
const pendingUnlinkRequests = new Map<string, string>();
const unlinkingId = ref<string | null>(null);

const unlinkUserVoiceActor = async (link: ExistingLink) => {
  if (
    !window.confirm(
      t("admin.userVaProfiles.unlinkConfirm", {
        user: link.userEmail,
        actor: link.voiceActorName,
      }),
    )
  ) {
    return;
  }
  const requestId = pendingUnlinkRequests.get(link.id) ?? crypto.randomUUID();
  pendingUnlinkRequests.set(link.id, requestId);

  unlinkingId.value = link.id;
  try {
    await $fetch("/api/unlink-user-voice-actor", {
      method: "POST",
      body: {
        request_id: requestId,
        user_id: link.user_id,
        voice_actor_id: link.voice_actor_id,
        link_id: link.id,
      },
    });
    pendingUnlinkRequests.delete(link.id);
    showToast(t("admin.userVaProfiles.unlinkSuccess"), "success");
    fetchExistingLinks();
  } catch (err: unknown) {
    console.error("Error unlinking user from voice actor:", err);
    showToast(readErrorMessage(err) || t("admin.userVaProfiles.unlinkFailed"), "error");
  } finally {
    unlinkingId.value = null;
  }
};

// Global click handler to close dropdowns
const closeDropdowns = (event: MouseEvent): void => {
  if (!(event.target instanceof Element)) return;
  if (!event.target.closest(".relative")) {
    isUserDropdownOpen.value = false;
    isVoiceActorDropdownOpen.value = false;
  }
};
onMounted(() => document.addEventListener("click", closeDropdowns));
onUnmounted(() => document.removeEventListener("click", closeDropdowns));
</script>
