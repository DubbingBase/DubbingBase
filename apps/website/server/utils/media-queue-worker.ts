import type { MediaQueueName } from "./media-queue-readiness";

export interface QueueLaneResult {
  /** Messages the lane handled. Zero means nothing was actually poppable. */
  processed: number;
  ok: boolean;
}

export interface MediaQueueWorkerTuning {
  /** Pause after each handled message, so a backlog never becomes a burst of requests. */
  paceMs: number;
  /** How long to wait before looking again when no queue has work. A wake cuts it short. */
  idleMs: number;
  /**
   * Longest idle wait. The wait doubles from `idleMs` while the queues stay empty: every check is
   * a logged Supabase request, so an idle server should ask rarely.
   */
  idleMaxMs: number;
  /** How long a queue that failed, or reported ready but popped nothing, is left alone. */
  parkMs: number;
  /** First and last wait after a failed or slow readiness check; doubles in between. */
  backoffMinMs: number;
  backoffMaxMs: number;
  /** A readiness check slower than this means the database is struggling. */
  slowCheckMs: number;
  /** The lease is renewed this often while a message is being processed. */
  heartbeatMs: number;
}

export const defaultMediaQueueWorkerTuning: MediaQueueWorkerTuning = {
  paceMs: 300,
  idleMs: 15_000,
  idleMaxMs: 60_000,
  parkMs: 30_000,
  backoffMinMs: 5_000,
  backoffMaxMs: 60_000,
  slowCheckMs: 2_000,
  heartbeatMs: 10_000,
};

export interface MediaQueueWorkerDependencies {
  /** Takes or renews the cross-process lease; false while another process runs the loop. */
  holdLease(): boolean;
  releaseLease(): void;
  /** True while the database circuit breaker is open and calls would only add load. */
  circuitOpen(): boolean;
  /**
   * Milliseconds `queue` must wait because a provider it depends on is rate limiting us, 0 when
   * it can run. Messages read while a provider refuses calls would only fail and use up attempts.
   */
  blockedForMs?(queue: MediaQueueName): number;
  /** Queues with a message that can be popped now. Rejects when the check fails. */
  getReady(): Promise<MediaQueueName[]>;
  /** Pops and processes exactly one message of `queue`. Never rejects. */
  runOne(queue: MediaQueueName): Promise<QueueLaneResult>;
  /** Opens a notification digest for the message about to be processed. */
  beginDigest(): void;
  /** Posts the open digest: one Discord message per media item. */
  flushDigest(): Promise<void>;
  now(): number;
}

export interface MediaQueueWorker {
  start(): void;
  /** Wakes an idle loop now; ignored while it is busy or backing off. */
  wake(): void;
  /** Lets the message in flight finish, then hands the lease over. */
  stop(): Promise<void>;
}

/** Queues in the order they are served: extract work waits on a scan, so it goes first. */
const SERVE_ORDER: readonly MediaQueueName[] = ["wiki_extract", "wiki_scan"];

/**
 * A single sequential consumer of the media queues, in place of a once-a-minute cron that fanned
 * out parallel lanes. It handles one message at a time, pauses between messages, and slows down
 * (never speeds up) when the database is slow or failing, so the load it adds follows what the
 * database can take. One process runs it at a time, guarded by a lease that survives crashes: a
 * process that stops renewing loses the lease after its TTL and another one takes over. Messages
 * in flight at a crash come back after their visibility timeout.
 */
export function createMediaQueueWorker(
  deps: MediaQueueWorkerDependencies,
  tuning: MediaQueueWorkerTuning = defaultMediaQueueWorkerTuning,
): MediaQueueWorker {
  let stopped = false;
  let loop: Promise<void> | undefined;
  let cancelSleep: (() => void) | undefined;
  let sleepingIdle = false;
  const parkedUntil = new Map<MediaQueueName, number>();

  /** `idle` sleeps may be cut short by `wake()`; every sleep ends at once on `stop()`. */
  const sleep = (ms: number, idle: boolean) =>
    new Promise<void>((resolve) => {
      if (stopped) return resolve();
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        if (cancelSleep === done) {
          cancelSleep = undefined;
          sleepingIdle = false;
        }
        resolve();
      }
      cancelSleep = done;
      sleepingIdle = idle;
    });

  /** Consecutive readiness checks that found nothing to do. */
  let idleStreak = 0;
  const idleDelayMs = () =>
    Math.min(tuning.idleMaxMs, tuning.idleMs * 2 ** Math.min(idleStreak, 10));

  let failureStreak = 0;
  const backoffMs = () =>
    Math.min(tuning.backoffMaxMs, tuning.backoffMinMs * 2 ** Math.min(failureStreak - 1, 10));

  const flushDigest = () =>
    deps.flushDigest().catch((error: unknown) => {
      console.error("[MediaQueueWorker] Digest flush failed.", error);
    });

  const withHeartbeat = async <T>(work: () => Promise<T>) => {
    const heartbeat = setInterval(() => deps.holdLease(), tuning.heartbeatMs);
    try {
      return await work();
    } finally {
      clearInterval(heartbeat);
    }
  };

  async function iterate(): Promise<void> {
    if (!deps.holdLease()) {
      await sleep(tuning.idleMs, true);
      return;
    }

    // While Supabase is unreachable every call would fail or add load to a struggling project.
    if (deps.circuitOpen()) {
      failureStreak++;
      await sleep(backoffMs(), false);
      return;
    }

    const checkStartedAt = deps.now();
    let ready: MediaQueueName[];
    try {
      ready = await deps.getReady();
    } catch (error) {
      failureStreak++;
      console.error("[MediaQueueWorker] Queue readiness check failed; backing off.", error);
      await sleep(backoffMs(), false);
      return;
    }
    const slow = deps.now() - checkStartedAt > tuning.slowCheckMs;
    if (slow) {
      failureStreak++;
      console.warn("[MediaQueueWorker] Queue readiness check was slow; backing off.");
    } else {
      failureStreak = 0;
    }

    const now = deps.now();
    const blockedMs = (queue: MediaQueueName) => deps.blockedForMs?.(queue) ?? 0;
    const due = SERVE_ORDER.filter(
      (queue) => ready.includes(queue) && (parkedUntil.get(queue) ?? 0) <= now,
    );
    const next = due.find((queue) => blockedMs(queue) <= 0);
    if (next === undefined) {
      // Work is waiting only on a rate-limited provider: look again when its pause ends.
      const waits = due.map(blockedMs).filter((ms) => ms > 0);
      const idle = idleDelayMs();
      const wait = waits.length > 0 ? Math.max(1_000, Math.min(...waits)) : idle;
      idleStreak++;
      // A long idle wait can outlast the lease, so keep renewing it while asleep.
      await withHeartbeat(() => sleep(slow ? backoffMs() : Math.min(wait, idle), !slow));
      return;
    }
    idleStreak = 0;

    // One digest per message, so each media item gets its own Discord notification.
    deps.beginDigest();
    const result = await withHeartbeat(() => deps.runOne(next));
    await flushDigest();
    if (!result.ok || result.processed === 0) {
      // Ready but nothing poppable (an exhausted LLM quota, a message another process holds),
      // or a failure: leave this queue alone so the loop cannot spin on it.
      parkedUntil.set(next, deps.now() + tuning.parkMs);
    }
    await sleep(slow ? backoffMs() : tuning.paceMs, false);
  }

  async function run(): Promise<void> {
    while (!stopped) {
      try {
        await iterate();
      } catch (error) {
        // Nothing in an iteration should throw; if it does, back off instead of ending the loop.
        failureStreak++;
        console.error("[MediaQueueWorker] Unexpected error; backing off.", error);
        await sleep(backoffMs(), false);
      }
    }
    deps.releaseLease();
  }

  return {
    start() {
      loop ??= run();
    },
    wake() {
      idleStreak = 0;
      if (sleepingIdle) cancelSleep?.();
    },
    async stop() {
      stopped = true;
      cancelSleep?.();
      await loop;
    },
  };
}

let activeWorker: MediaQueueWorker | undefined;

/** Registers the worker of this process so request handlers can wake it after an enqueue. */
export function registerMediaQueueWorker(worker: MediaQueueWorker | undefined): void {
  activeWorker = worker;
}

/**
 * Starts draining now instead of at the next idle check. Only the process that runs the worker
 * reacts; the others rely on its idle check, which is at most `idleMs` away.
 */
export function wakeMediaQueueWorker(): void {
  activeWorker?.wake();
}
