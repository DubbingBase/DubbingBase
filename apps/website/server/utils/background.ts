import type { H3Event } from "h3";

type BackgroundTask = () => Promise<void>;

/**
 * Run non-critical work without extending the response time of a request. The task starts
 * immediately and the response does not wait for it; a failure is logged, never thrown.
 */
export function scheduleBackgroundTask(_event: H3Event, task: BackgroundTask, label: string): void {
  void task().catch((error: unknown) => {
    console.error(`[Background:${label}]`, error);
  });
}
