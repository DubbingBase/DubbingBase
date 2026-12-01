import { onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from "vue";
import { refDebounced } from "@vueuse/core";
import { isRecord, readProperty } from "@app/shared-logic";

const ENTRY_KEY = "dubbingbaseEntry";
const MAX_ENTRIES_PER_SCOPE = 20;

function entryId(): string | undefined {
  const state: unknown = window.history.state;
  const current = readProperty(state, ENTRY_KEY);
  if (typeof current === "string") return current;

  const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  try {
    // Preserve Vue Router's own history fields.
    window.history.replaceState({ ...(isRecord(state) ? state : {}), [ENTRY_KEY]: id }, "");
    return id;
  } catch {
    return undefined;
  }
}

/** Retain page state for Back and Forward within the current app session. */
export function useHistoryEntryState<T>(
  scope: string,
  capture: () => T | undefined,
  owner?: { path: string; restore: (snapshot: T) => void },
): T | undefined {
  if (import.meta.server) return;

  const route = useRoute();
  const router = useRouter();
  const path = owner?.path ?? route.path;
  const cache = useState(`history-entry:${scope}`, () =>
    shallowRef(new Map<string, { url: string; snapshot: T }>()),
  );
  const read = (id: string, url: string): T | undefined => {
    const saved = cache.value.get(id);
    return saved?.url === url ? saved.snapshot : undefined;
  };

  const entry = readProperty(window.history.state, ENTRY_KEY);
  const restored =
    !useNuxtApp().isHydrating && route.path === path && typeof entry === "string"
      ? read(entry, route.fullPath)
      : undefined;

  let removeBefore: (() => void) | undefined;
  let removeAfter: (() => void) | undefined;
  onMounted(() => {
    let id = router.currentRoute.value.path === path ? entryId() : undefined;

    removeBefore = router.beforeEach((to, from) => {
      if (!id || from.path !== path || to.fullPath === from.fullPath) return;

      cache.value.delete(id);
      const snapshot = capture();
      if (snapshot === undefined) return;

      cache.value.set(id, { url: from.fullPath, snapshot });
      const oldest = cache.value.keys().next().value;
      if (cache.value.size > MAX_ENTRIES_PER_SCOPE && oldest !== undefined) {
        cache.value.delete(oldest);
      }
    });

    // Query links can create a new entry while reusing the mounted page.
    removeAfter = router.afterEach((to, from, failure) => {
      if (failure || to.path !== path) return;
      const previous = id;
      id = entryId();
      if (owner && id && (id !== previous || from.path !== path)) {
        const snapshot = read(id, to.fullPath);
        if (snapshot !== undefined) owner.restore(snapshot);
      }
    });
  });

  onBeforeUnmount(() => {
    removeBefore?.();
    removeAfter?.();
  });
  return restored;
}

/** Restore the applied filter and draft together, without resetting the URL page. */
export function useHistoryEntryFilter(
  scope: string,
  onInputChange: () => void,
  path = useRoute().path,
): { input: Ref<string>; filter: Ref<string> } {
  const input = ref("");
  const filter = ref("");
  const restore = (value: string): void => {
    input.value = value;
    filter.value = value;
  };
  restore(useHistoryEntryState(scope, () => input.value, { path, restore }) ?? "");

  const debounced = refDebounced(input, 150);
  watch(debounced, (value) => {
    if (filter.value === value) return;
    filter.value = value;
    onInputChange();
  });
  return { input, filter };
}
