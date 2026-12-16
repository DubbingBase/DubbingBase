import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

/**
 * Asks again, a moment later, while a page answer says part of its data is still loading on the
 * server (`isPending`). Runs in the browser only, stops once the answer is complete, after
 * `maxAttempts`, or when the component unmounts. Returns whether it is still waiting.
 */
export function useRefreshWhilePending(
  isPending: () => boolean,
  refresh: () => Promise<void>,
  options: { intervalMs?: number; maxAttempts?: number } = {},
): Ref<boolean> {
  const { intervalMs = 500, maxAttempts = 8 } = options;
  // Starts from the server's answer so the first client render matches the server HTML.
  const waiting = ref(isPending());
  let stopped = false;
  onBeforeUnmount(() => {
    stopped = true;
  });
  onMounted(async () => {
    for (let attempt = 0; attempt < maxAttempts && isPending() && !stopped; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      if (stopped) return;
      await refresh();
    }
    waiting.value = false;
  });
  return waiting;
}
