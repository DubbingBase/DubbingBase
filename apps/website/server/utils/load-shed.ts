import { IncomingMessage } from "node:http";
import type { H3Event } from "h3";

/**
 * A cap on concurrent public requests per Node worker.
 *
 * When a dependency stalls, renders pile up: every pending request holds its memory, and a
 * worker reached ~2 GB within minutes of starting. Past the cap the server answers 503 at once,
 * so clients and Cloudflare back off and the process stays inside its memory limit.
 */
export class InFlightLimiter {
  private inFlight = 0;

  constructor(private readonly max: number) {}

  /** Returns the function that releases the slot, or null when the worker is full. */
  tryAcquire(): (() => void) | null {
    if (this.inFlight >= this.max) return null;
    this.inFlight += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inFlight -= 1;
    };
  }

  get current(): number {
    return this.inFlight;
  }
}

const ASSET_PATH = /^\/(?:_nuxt|_i18n)\/|\.[a-z0-9]{2,5}$/i;

/**
 * Only requests that arrived over the network count: Nitro's in-process `$fetch` and `localFetch`
 * calls use a mock request, and shedding those would fail a render that is already admitted.
 */
export function isLimitedRequest(event: H3Event, pathname: string): boolean {
  return event.node.req instanceof IncomingMessage && !ASSET_PATH.test(pathname);
}

export function maxInFlightFromEnv(env: Record<string, string | undefined>): number {
  const parsed = Number.parseInt(env.MAX_INFLIGHT_REQUESTS ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 96;
}
