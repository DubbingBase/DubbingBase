import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRefreshWhilePending } from "./useRefreshWhilePending";

function mountWith(pending: ReturnType<typeof ref<boolean>>, refresh: () => Promise<void>) {
  let waiting: ReturnType<typeof useRefreshWhilePending> | undefined;
  const wrapper = mount(
    defineComponent({
      setup() {
        waiting = useRefreshWhilePending(() => pending.value === true, refresh, {
          intervalMs: 100,
          maxAttempts: 3,
        });
        return () => h("div");
      },
    }),
  );
  if (!waiting) throw new Error("composable did not run");
  return { wrapper, waiting };
}

describe("useRefreshWhilePending", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks again until the answer is complete, then stops waiting", async () => {
    const pending = ref(true);
    const refresh = vi.fn(async () => {
      if (refresh.mock.calls.length === 2) pending.value = false;
    });
    const { waiting } = mountWith(pending, refresh);
    expect(waiting.value).toBe(true);

    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(waiting.value).toBe(false);
  });

  it("gives up after the maximum number of attempts", async () => {
    const refresh = vi.fn(async () => undefined);
    const { waiting } = mountWith(ref(true), refresh);

    await vi.advanceTimersByTimeAsync(5000);
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(waiting.value).toBe(false);
  });

  it("does nothing for a complete answer", async () => {
    const refresh = vi.fn(async () => undefined);
    const { waiting } = mountWith(ref(false), refresh);

    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).not.toHaveBeenCalled();
    expect(waiting.value).toBe(false);
  });

  it("stops asking once the page is left", async () => {
    const refresh = vi.fn(async () => undefined);
    const { wrapper } = mountWith(ref(true), refresh);

    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
