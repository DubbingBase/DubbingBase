<template>
  <div class="space-y-6">
    <!-- Top toolbar -->
    <div
      class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 theme-surface-overlay p-5 rounded-2xl border theme-border"
    >
      <div>
        <h3 class="text-lg font-bold theme-text">
          {{ $t("admin.users.title") }}
        </h3>
        <p class="text-sm theme-text-muted">
          {{ $t("admin.users.description") }}
        </p>
      </div>
      <NuxtLink v-if="linkedUserId" :to="localePath('/admin/users')" class="theme-text underline">
        {{ $t("admin.users.allUsers") }}
      </NuxtLink>
      <div v-else class="w-full sm:w-80 relative">
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Search by email..."
          class="w-full pl-10 pr-4 py-2.5 theme-input border theme-border rounded-xl theme-text theme-placeholder focus:outline-none focus:ring-2 focus:ring-[var(--app-color-focus)] transition-all text-sm"
        />
        <span class="absolute left-3.5 top-3 theme-text-muted">
          <svg class="h-4.5 w-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
        </span>
      </div>
    </div>

    <!-- Error Alert -->
    <div
      v-if="error"
      class="p-4 theme-status-danger border border-[var(--app-color-danger-border)] rounded-xl flex items-center space-x-3 theme-status-danger-text text-sm"
    >
      <svg
        class="h-5 w-5 theme-status-danger-text shrink-0"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
        />
      </svg>
      <span role="alert">{{ error }}</span>
      <button type="button" class="underline" @click="fetchUsers()">
        {{ $t("common.retry") }}
      </button>
    </div>

    <!-- Users Table Card -->
    <div
      id="admin-users-results"
      class="theme-surface-overlay border theme-border rounded-2xl overflow-hidden scroll-mt-36 lg:scroll-mt-20"
    >
      <!-- Loading indicator -->
      <div v-if="loading" class="flex flex-col items-center justify-center py-20 space-y-3">
        <div class="animate-spin rounded-full h-9 w-9 border-b-2 border-blue-500"></div>
        <p class="theme-text-muted text-sm">
          {{ $t("admin.users.fetchingList") }}
        </p>
      </div>

      <!-- Empty state -->
      <div v-else-if="!error && users.length === 0" class="text-center py-16 space-y-2">
        <p class="theme-text-muted font-medium">
          {{ $t("admin.users.noUsersFound") }}
        </p>
        <p class="text-xs theme-text-muted">
          {{ $t("admin.users.tryAdjustingSearch") }}
        </p>
      </div>

      <!-- Table -->
      <div v-else-if="!error" class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr
              class="border-b theme-border text-xs font-semibold theme-text-muted uppercase tracking-wider theme-surface-overlay"
            >
              <th class="py-4 px-6">{{ $t("admin.users.userDetails") }}</th>
              <th class="py-4 px-6">{{ $t("common.userId") }}</th>
              <th class="py-4 px-6">{{ $t("admin.users.role") }}</th>
              <th class="py-4 px-6">{{ $t("admin.users.blocked") }}</th>
              <th class="py-4 px-6">{{ $t("admin.users.trusted") }}</th>
              <th class="py-4 px-6 text-right">{{ $t("common.actions") }}</th>
            </tr>
          </thead>
          <tbody class="divide-y theme-divide">
            <tr
              v-for="user in users"
              :key="user.id"
              class="theme-hover-surface-muted transition-colors"
            >
              <td class="py-4 px-6">
                <div class="font-semibold theme-text">
                  {{ user.email || $t("admin.users.anonymousUser") }}
                </div>
                <div class="text-xs theme-text-muted">
                  {{ $t("admin.users.registered", { date: formatDate(user.created_at) }) }}
                </div>
              </td>
              <td class="py-4 px-6 font-mono text-xs theme-text-muted">
                {{ user.id }}
              </td>
              <td class="py-4 px-6">
                <select
                  v-model="userRole[user.id]"
                  @change="updateRole(user)"
                  :disabled="updatingRole[user.id]"
                  class="theme-input border theme-border rounded-xl px-3 py-1.5 text-xs font-semibold theme-text focus:outline-none focus:ring-2 focus:ring-[var(--app-color-focus)] disabled:opacity-50"
                >
                  <option value="user">{{ $t("admin.users.roleUser") }}</option>
                  <option value="admin">
                    {{ $t("admin.users.roleAdmin") }}
                  </option>
                </select>
              </td>
              <td class="py-4 px-6">
                <input
                  type="checkbox"
                  :checked="user.app_metadata.blocked"
                  :disabled="updatingFlag[user.id]"
                  :aria-label="$t('admin.users.blocked')"
                  class="h-4 w-4 disabled:opacity-50"
                  @change="updateFlag(user, 'blocked', !user.app_metadata.blocked)"
                />
              </td>
              <td class="py-4 px-6">
                <input
                  type="checkbox"
                  :checked="user.app_metadata.trusted"
                  :disabled="updatingFlag[user.id]"
                  :aria-label="$t('admin.users.trusted')"
                  class="h-4 w-4 disabled:opacity-50"
                  @change="updateFlag(user, 'trusted', !user.app_metadata.trusted)"
                />
              </td>
              <td class="py-4 px-6 text-right">
                <button
                  @click="confirmDelete(user)"
                  class="px-3 py-1.5 theme-status-danger hover:bg-[var(--app-color-danger-bg)] theme-status-danger-text hover:text-[var(--app-color-danger-text)] border border-[var(--app-color-danger-border)] hover:border-red-900/50 rounded-xl text-xs font-semibold transition-all"
                >
                  {{ $t("common.delete") }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div
        v-if="!linkedUserId && (page > 1 || hasMore)"
        class="flex items-center justify-center gap-4 p-4"
      >
        <button
          type="button"
          class="theme-text disabled:opacity-40"
          :disabled="loading || page === 1"
          data-testid="user-page-prev"
          @click="page--"
        >
          {{ $t("admin.spreadsheet.previous") }}
        </button>
        <span>{{ page }}</span>
        <button
          type="button"
          class="theme-text disabled:opacity-40"
          :disabled="loading || !!error || !hasMore || page === 10_000"
          data-testid="user-page-next"
          @click="page++"
        >
          {{ $t("admin.spreadsheet.next") }}
        </button>
      </div>
    </div>

    <!-- Confirm Delete Dialog (Modal) -->
    <div
      v-if="showConfirm"
      class="fixed inset-0 z-50 flex items-center justify-center p-4 theme-input backdrop-blur-md"
    >
      <div
        class="theme-surface-overlay border theme-border rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
      >
        <div class="flex items-center space-x-3 theme-status-danger-text">
          <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
          <h4 class="text-lg font-bold">
            {{ $t("admin.users.confirmDelete") }}
          </h4>
        </div>
        <p class="text-sm theme-text-secondary">
          {{ $t("admin.users.confirmDeletePrompt")
          }}<strong class="theme-text">{{ userToDelete?.email }}</strong
          >{{ $t("admin.users.irreversibleAction") }}
        </p>
        <div class="flex justify-end space-x-3 pt-2">
          <button
            @click="showConfirm = false"
            class="px-4 py-2 theme-surface-muted theme-hover-surface-muted theme-text-secondary rounded-xl text-sm font-semibold border theme-border transition-colors"
          >
            {{ $t("common.cancelButton") }}
          </button>
          <button
            @click="deleteUser"
            :disabled="deleting"
            class="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-xl text-sm font-semibold shadow-lg shadow-red-900/20 transition-all flex items-center space-x-2"
          >
            <span
              v-if="deleting"
              class="animate-spin rounded-full h-4 w-4 border-b-2 border-white"
            ></span>
            <span>{{ $t("common.delete") }}</span>
          </button>
        </div>
      </div>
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

import { ref, onMounted, computed } from "vue";
import { refDebounced } from "@vueuse/core";
import { readErrorMessage } from "~/utils/error-message";

interface User {
  id: string;
  email: string;
  created_at: string;
  app_metadata: {
    role?: string;
    blocked: boolean;
    trusted: boolean;
  };
}

const route = useRoute();
const localePath = useLocalePath();
const linkedUserId = computed(() =>
  typeof route.query.user === "string" ? route.query.user : undefined,
);

const users = ref<User[]>([]);
const userRole = ref<Record<string, string>>({});
const searchQuery = ref("");
const loading = ref(true);
const error = ref<string | null>(null);

// Pending UI action states
const updatingRole = ref<Record<string, boolean>>({});
const updatingFlag = ref<Record<string, boolean>>({});
const showConfirm = ref(false);
const userToDelete = ref<User | null>(null);
const deleting = ref(false);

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

const debouncedSearchQuery = refDebounced(searchQuery, 200);
const page = ref(1);
watch(
  debouncedSearchQuery,
  () => {
    page.value = 1;
  },
  { flush: "sync" },
);
watch(
  linkedUserId,
  () => {
    page.value = 1;
  },
  { flush: "sync" },
);

const {
  data: initialUsers,
  status: usersStatus,
  error: fetchError,
  refresh: fetchUsers,
} = useAsyncData(
  "admin-users",
  (_nuxtApp, { signal }) =>
    $fetch<{ users: User[]; hasMore?: boolean }>("/api/list_users", {
      query: linkedUserId.value
        ? { projection: "admin-users-page", user: linkedUserId.value }
        : {
            projection: "admin-users-page",
            page: page.value,
            search: debouncedSearchQuery.value.trim().slice(0, 254),
          },
      signal,
      timeout: 10_000,
      retry: 0,
    }),
  { server: false, lazy: true, watch: [linkedUserId, page, debouncedSearchQuery] },
);
const hasMore = computed(() => initialUsers.value?.hasMore === true);
watch(
  initialUsers,
  (result) => {
    users.value = result?.users ?? [];
    userRole.value = Object.fromEntries(
      users.value.map((u) => [u.id, u.app_metadata?.role || "user"]),
    );
  },
  { immediate: true },
);

watch(
  usersStatus,
  (status) => {
    loading.value = status === "idle" || status === "pending";
  },
  { immediate: true },
);

watch(
  fetchError,
  (err) => {
    error.value = err?.message ?? null;
  },
  { immediate: true },
);

const updateRole = async (userObj: User) => {
  const role = userRole.value[userObj.id];
  updatingRole.value[userObj.id] = true;

  try {
    await $fetch("/api/update_user_role", {
      method: "POST",
      body: { userId: userObj.id, role },
    });
    showToast(`Rôle mis à jour pour ${userObj.email} (${role})`, "success");
    await fetchUsers();
  } catch (err: unknown) {
    console.error("Error updating user role:", err);
    showToast(readErrorMessage(err) || "Failed to update role", "error");
  } finally {
    updatingRole.value[userObj.id] = false;
  }
};

const updateFlag = async (userObj: User, flag: "blocked" | "trusted", value: boolean) => {
  updatingFlag.value[userObj.id] = true;

  try {
    await $fetch("/api/update_user_role", {
      method: "POST",
      body: { userId: userObj.id, [flag]: value },
    });
    userObj.app_metadata[flag] = value;
    showToast(`${userObj.email}: ${flag} = ${value}`, "success");
  } catch (err: unknown) {
    console.error(`Error updating user ${flag} flag:`, err);
    showToast(readErrorMessage(err) || `Failed to update ${flag}`, "error");
  } finally {
    updatingFlag.value[userObj.id] = false;
  }
};

const confirmDelete = (userObj: User) => {
  userToDelete.value = userObj;
  showConfirm.value = true;
};

const deleteUser = async () => {
  if (!userToDelete.value) return;
  deleting.value = true;

  try {
    await $fetch("/api/delete_user", {
      method: "POST",
      body: { userId: userToDelete.value.id },
    });

    showToast(`Utilisateur ${userToDelete.value.email} supprimé avec succès`, "success");
    showConfirm.value = false;
    userToDelete.value = null;
    if (!linkedUserId.value && page.value > 1 && users.value.length === 1) page.value--;
    else await fetchUsers();
  } catch (err: unknown) {
    console.error("Error deleting user:", err);
    showToast(readErrorMessage(err) || "Failed to delete user", "error");
  } finally {
    deleting.value = false;
  }
};

const formatDate = (dateStr: string) => {
  try {
    return new Date(dateStr).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return dateStr;
  }
};
</script>
