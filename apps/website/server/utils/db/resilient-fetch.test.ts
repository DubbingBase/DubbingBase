import { describe, expect, it, vi } from "vitest";
import {
  CircuitBreaker,
  SupabaseUnavailableError,
  createResilientFetch,
  optionalSupabaseFetch,
  supabaseCircuitOpen,
} from "./resilient-fetch";

function setup(upstream: typeof fetch, timeoutMs = 50) {
  let now = 1_000;
  const breaker = new CircuitBreaker({ failureThreshold: 2, openMs: 1_000, now: () => now });
  const resilient = createResilientFetch({ timeoutMs, breaker, fetchImpl: upstream });
  return { breaker, resilient, advance: (ms: number) => (now += ms) };
}

const REST = "https://project.supabase.co/rest/v1/movies";

describe("resilient Supabase fetch", () => {
  it("opens the circuit after consecutive gateway failures and fails fast", async () => {
    const upstream = vi.fn<typeof fetch>(async () => new Response("", { status: 522 }));
    const { resilient, breaker } = setup(upstream);

    await resilient(REST);
    await resilient(REST);
    expect(breaker.isOpen()).toBe(true);
    await expect(resilient(REST)).rejects.toBeInstanceOf(SupabaseUnavailableError);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("does not count query errors or client errors as an outage", async () => {
    const upstream = vi.fn<typeof fetch>(async () => new Response("", { status: 500 }));
    const { resilient, breaker } = setup(upstream);
    for (let i = 0; i < 5; i++) await resilient(REST);
    expect(breaker.isOpen()).toBe(false);
  });

  it("lets one probe through after the open period and closes on success", async () => {
    const upstream = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 504 }))
      .mockResolvedValueOnce(new Response("", { status: 504 }))
      .mockResolvedValue(new Response("[]", { status: 200 }));
    const { resilient, breaker, advance } = setup(upstream);

    await resilient(REST);
    await resilient(REST);
    advance(1_001);
    const probe = resilient(REST);
    // A second request during the probe is still rejected.
    await expect(resilient(REST)).rejects.toBeInstanceOf(SupabaseUnavailableError);
    await probe;
    expect(breaker.isOpen()).toBe(false);
    await expect(resilient(REST)).resolves.toBeInstanceOf(Response);
  });

  it("reopens the circuit when the probe fails", async () => {
    const upstream = vi.fn<typeof fetch>(async () => new Response("", { status: 522 }));
    const { resilient, breaker, advance } = setup(upstream);
    await resilient(REST);
    await resilient(REST);
    advance(1_001);
    await resilient(REST);
    expect(breaker.isOpen()).toBe(true);
    await expect(resilient(REST)).rejects.toBeInstanceOf(SupabaseUnavailableError);
  });

  it("aborts a request that outlives the timeout and counts it as a failure", async () => {
    const upstream = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const { resilient, breaker } = setup(upstream, 10);
    await expect(resilient(REST)).rejects.toThrow("aborted");
    await expect(resilient(REST)).rejects.toThrow("aborted");
    expect(breaker.isOpen()).toBe(true);
  });

  it("does not count a request the caller cancelled", async () => {
    const upstream = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("cancelled")));
        }),
    );
    const { resilient, breaker } = setup(upstream, 5_000);
    for (let i = 0; i < 3; i++) {
      const controller = new AbortController();
      const pending = resilient(REST, { signal: controller.signal });
      controller.abort();
      await expect(pending).rejects.toThrow("cancelled");
    }
    expect(breaker.isOpen()).toBe(false);
  });

  it("leaves uploads and other services unbounded", async () => {
    const upstream = vi.fn<typeof fetch>(async () => new Response("", { status: 522 }));
    const { resilient, breaker } = setup(upstream);
    for (let i = 0; i < 4; i++) await resilient("https://project.supabase.co/storage/v1/object/x");
    expect(breaker.isOpen()).toBe(false);
    expect(upstream.mock.calls[0]?.[1]).toBeUndefined();
  });
});

describe("optionalSupabaseFetch", () => {
  it("never opens the shared circuit, whatever its own reads do", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(null, { status: 504 })));
    try {
      await optionalSupabaseFetch("https://project.example/rest/v1/rpc/optional");
      await expect(
        optionalSupabaseFetch("https://project.example/rest/v1/rpc/optional"),
      ).rejects.toBeInstanceOf(SupabaseUnavailableError);
      expect(supabaseCircuitOpen()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
