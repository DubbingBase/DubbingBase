import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMediaQueueWorker,
  defaultMediaQueueWorkerTuning,
  type MediaQueueWorkerDependencies,
  type MediaQueueWorkerTuning,
} from "../media-queue-worker";
import {
  getReadyMediaQueueNames,
  mediaQueueNames,
  type MediaQueueName,
} from "../media-queue-readiness";

const tuning: MediaQueueWorkerTuning = {
  ...defaultMediaQueueWorkerTuning,
  paceMs: 100,
  idleMs: 1_000,
  idleMaxMs: 1_000,
  parkMs: 5_000,
  backoffMinMs: 2_000,
  backoffMaxMs: 8_000,
  slowCheckMs: 500,
  heartbeatMs: 1_000,
};

interface Harness {
  deps: MediaQueueWorkerDependencies;
  ran: MediaQueueName[];
  /** Queued messages per queue; `runOne` takes one. */
  backlog: Record<MediaQueueName, number>;
  calls: { getReady: number; beginDigest: number; flushDigest: number; releaseLease: number };
}

function createHarness(overrides: Partial<MediaQueueWorkerDependencies> = {}): Harness {
  const backlog: Record<MediaQueueName, number> = { wiki_scan: 0, wiki_extract: 0 };
  const ran: MediaQueueName[] = [];
  const calls = { getReady: 0, beginDigest: 0, flushDigest: 0, releaseLease: 0 };
  const deps: MediaQueueWorkerDependencies = {
    holdLease: () => true,
    releaseLease: () => {
      calls.releaseLease++;
    },
    circuitOpen: () => false,
    getReady: async () => {
      calls.getReady++;
      return getReadyMediaQueueNames(mediaQueueNames.filter((queue) => backlog[queue] > 0));
    },
    runOne: async (queue) => {
      ran.push(queue);
      backlog[queue]--;
      return { processed: 1, ok: true };
    },
    beginDigest: () => {
      calls.beginDigest++;
    },
    flushDigest: async () => {
      calls.flushDigest++;
    },
    now: () => Date.now(),
    ...overrides,
  };
  return { deps, ran, backlog, calls };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createMediaQueueWorker", () => {
  it("checks readiness once per idle period while the queues are empty", async () => {
    const h = createHarness();
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(3_500);

    expect(h.calls.getReady).toBe(4);
    expect(h.ran).toEqual([]);
    expect(h.calls.beginDigest).toBe(0);
    await worker.stop();
  });

  it("asks less and less often while idle, and starts over after a wake", async () => {
    const h = createHarness();
    const renewals = vi.fn(() => true);
    h.deps.holdLease = renewals;
    const worker = createMediaQueueWorker(h.deps, { ...tuning, idleMaxMs: 4_000 });
    worker.start();

    // Checks at 0, 1, 3, 7, 11 and 15 s.
    await vi.advanceTimersByTimeAsync(15_500);
    expect(h.calls.getReady).toBe(6);
    // The lease is renewed during the long waits, not only once per check.
    expect(renewals.mock.calls.length).toBeGreaterThan(14);

    worker.wake();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(h.calls.getReady).toBe(8);
    await worker.stop();
  });

  it("handles one message at a time, extract before scan, pausing between messages", async () => {
    const h = createHarness();
    h.backlog.wiki_scan = 2;
    h.backlog.wiki_extract = 1;
    let active = 0;
    let maxActive = 0;
    const startedAt: number[] = [];
    const inner = h.deps.runOne;
    h.deps.runOne = async (queue) => {
      active++;
      maxActive = Math.max(maxActive, active);
      startedAt.push(Date.now());
      await new Promise((resolve) => setTimeout(resolve, 50));
      active--;
      return inner(queue);
    };
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(2_000);

    expect(h.ran).toEqual(["wiki_extract", "wiki_scan", "wiki_scan"]);
    expect(maxActive).toBe(1);
    // 50 ms of work plus the 100 ms pause separate two messages.
    expect((startedAt[1] ?? 0) - (startedAt[0] ?? 0)).toBeGreaterThanOrEqual(150);
    await worker.stop();
  });

  it("posts one digest per message, so each media item gets its own notification", async () => {
    const h = createHarness();
    h.backlog.wiki_scan = 3;
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(2_000);

    expect(h.ran).toHaveLength(3);
    expect(h.calls.beginDigest).toBe(3);
    expect(h.calls.flushDigest).toBe(3);
    await worker.stop();
  });

  it("opens no digest while the queues are empty", async () => {
    const h = createHarness();
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(3_000);

    expect(h.calls.beginDigest).toBe(0);
    expect(h.calls.flushDigest).toBe(0);
    await worker.stop();
  });

  it("wakes an idle loop when a message is added", async () => {
    const h = createHarness();
    const worker = createMediaQueueWorker(h.deps, { ...tuning, idleMs: 60_000 });
    worker.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(h.ran).toEqual([]);

    h.backlog.wiki_scan = 1;
    worker.wake();
    await vi.advanceTimersByTimeAsync(10);

    expect(h.ran).toEqual(["wiki_scan"]);
    await worker.stop();
  });

  it("leaves a queue alone for a while after it fails or pops nothing", async () => {
    const h = createHarness();
    h.backlog.wiki_extract = 5;
    h.backlog.wiki_scan = 2;
    h.deps.runOne = async (queue) => {
      h.ran.push(queue);
      if (queue === "wiki_extract") return { processed: 0, ok: true };
      h.backlog.wiki_scan--;
      return { processed: 1, ok: true };
    };
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(2_000);
    // Extract was tried once, parked, and scan went on.
    expect(h.ran.filter((queue) => queue === "wiki_extract")).toHaveLength(1);
    expect(h.ran.filter((queue) => queue === "wiki_scan")).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.ran.filter((queue) => queue === "wiki_extract")).toHaveLength(2);
    await worker.stop();
  });

  it("parks a queue whose result reports ok: false", async () => {
    const h = createHarness();
    h.backlog.wiki_extract = 5;
    h.deps.runOne = async (queue) => {
      h.ran.push(queue);
      return { processed: 1, ok: false };
    };
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(4_000);

    expect(h.ran).toEqual(["wiki_extract"]);
    await worker.stop();
  });

  it("backs off exponentially while readiness fails, and recovers", async () => {
    const h = createHarness();
    h.backlog.wiki_scan = 1;
    let failing = true;
    const inner = h.deps.getReady;
    h.deps.getReady = async () => {
      h.calls.getReady++;
      if (failing) throw new Error("database unavailable");
      return inner();
    };
    h.calls.getReady = 0;
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    // Checks at 0 s, then waits of 2 s, 4 s, 8 s: attempts at 0, 2, 6 and 14 s.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(h.calls.getReady).toBe(4);
    expect(h.ran).toEqual([]);

    failing = false;
    await vi.advanceTimersByTimeAsync(9_000);
    expect(h.ran).toEqual(["wiki_scan"]);
    await worker.stop();
  });

  it("does not ask the database anything while the circuit breaker is open", async () => {
    const h = createHarness();
    h.backlog.wiki_scan = 3;
    let open = true;
    h.deps.circuitOpen = () => open;
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.calls.getReady).toBe(0);
    expect(h.ran).toEqual([]);

    open = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.ran).toHaveLength(3);
    await worker.stop();
  });

  it("slows down after a slow readiness check", async () => {
    const h = createHarness();
    h.backlog.wiki_scan = 10;
    let slow = true;
    const inner = h.deps.getReady;
    h.deps.getReady = async () => {
      if (slow) await new Promise((resolve) => setTimeout(resolve, 600));
      return inner();
    };
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    // Each message then costs 600 ms of check plus a 2 s back-off, not a 100 ms pause.
    await vi.advanceTimersByTimeAsync(6_000);
    const whileSlow = h.ran.length;
    expect(whileSlow).toBeLessThanOrEqual(3);

    slow = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.ran.length).toBeGreaterThan(whileSlow + 3);
    await worker.stop();
  });

  it("waits for a rate-limited provider instead of reading messages that would fail", async () => {
    const h = createHarness();
    h.backlog.wiki_scan = 2;
    h.backlog.wiki_extract = 1;
    let scanPausedUntil = Date.now() + 3_000;
    h.deps.blockedForMs = (queue) =>
      queue === "wiki_scan" ? Math.max(0, scanPausedUntil - Date.now()) : 0;
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(2_500);
    // Extract does not depend on the paused provider; scan waits.
    expect(h.ran).toEqual(["wiki_extract"]);

    scanPausedUntil = 0;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(h.ran).toEqual(["wiki_extract", "wiki_scan", "wiki_scan"]);
    await worker.stop();
  });

  it("stands by while another process holds the lease and takes over after", async () => {
    const h = createHarness();
    h.backlog.wiki_scan = 2;
    let held = false;
    h.deps.holdLease = () => held;
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.calls.getReady).toBe(0);
    expect(h.ran).toEqual([]);

    held = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(h.ran).toHaveLength(2);
    await worker.stop();
  });

  it("renews the lease while a long message is processed", async () => {
    const h = createHarness();
    h.backlog.wiki_extract = 1;
    const renewals = vi.fn(() => true);
    h.deps.holdLease = renewals;
    h.deps.runOne = async (queue) => {
      await new Promise((resolve) => setTimeout(resolve, 5_500));
      h.backlog[queue]--;
      h.ran.push(queue);
      return { processed: 1, ok: true };
    };
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();

    await vi.advanceTimersByTimeAsync(0);
    const before = renewals.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);

    expect(renewals.mock.calls.length - before).toBeGreaterThanOrEqual(4);
    const stopped = worker.stop();
    await vi.advanceTimersByTimeAsync(2_000);
    await stopped;
  });

  it("finishes the message in flight on stop, posts the digest and releases the lease", async () => {
    const h = createHarness();
    h.backlog.wiki_extract = 3;
    h.deps.runOne = async (queue) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      h.backlog[queue]--;
      h.ran.push(queue);
      return { processed: 1, ok: true };
    };
    const worker = createMediaQueueWorker(h.deps, tuning);
    worker.start();
    await vi.advanceTimersByTimeAsync(100);

    const stopped = worker.stop();
    await vi.advanceTimersByTimeAsync(1_000);
    await stopped;

    expect(h.ran).toEqual(["wiki_extract"]);
    expect(h.calls.flushDigest).toBe(1);
    expect(h.calls.releaseLease).toBe(1);
  });
});

describe("getReadyMediaQueueNames", () => {
  it("returns only supported ready queues in stable order", () => {
    expect(getReadyMediaQueueNames(["wiki_extract", "unknown", "wiki_scan"])).toEqual([
      "wiki_scan",
      "wiki_extract",
    ]);
  });

  it("treats invalid RPC data as no ready queues", () => {
    expect(getReadyMediaQueueNames(null)).toEqual([]);
    expect(getReadyMediaQueueNames([1, null])).toEqual([]);
  });
});
