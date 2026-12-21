/**
 * A shared pause for rate-limited providers.
 *
 * Every page, API route and queue message calls TMDB, TVDB, Wikidata, Wikipedia or IGDB on its
 * own. When one of them answers 429, each caller used to retry on its own after a second, so the
 * rate-limited provider kept receiving full traffic and the limit lasted. Here the first 429
 * (or 503 with `Retry-After`) pauses that provider for the whole process: calls during the pause
 * are answered with a synthetic 429 and never reach the network, so callers fall back to their
 * stale copy or fail at once. When the pause ends one call goes through as a probe; the others
 * keep waiting until it answers.
 *
 * It wraps the network `fetch`, below the HTTP cache: an answer served from the cache never
 * reaches it, so a pause does not hide cached data.
 */

/** Longest pause taken from a `Retry-After` header: a wrong value must not silence a provider. */
const MAX_RETRY_AFTER_MS = 120_000;
/** First pause when the provider gives no `Retry-After`, doubled on each consecutive 429. */
const MIN_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 30_000;

export const PROVIDER_BACKOFF_HEADER = "x-provider-backoff";

/** The provider behind a host, or undefined for hosts that are not rate-limit gated. */
export function providerForHost(hostname: string): string | undefined {
  const host = hostname.toLowerCase();
  if (host === "api.themoviedb.org") return "tmdb";
  if (host === "api4.thetvdb.com") return "tvdb";
  if (host === "www.wikidata.org") return "wikidata";
  if (host.endsWith(".wikipedia.org")) return "wikipedia";
  if (host === "api.igdb.com") return "igdb";
  return undefined;
}

/** `Retry-After` as milliseconds: delta-seconds or an HTTP date. Undefined when absent or invalid. */
export function parseRetryAfterMs(value: string | null, now: number): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000);
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

export class ProviderGate {
  private blockedUntil = 0;
  private streak = 0;
  private probing = false;
  private suppressed = 0;

  constructor(
    readonly name: string,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Milliseconds left in the pause, 0 when calls may go through. */
  blockedForMs(): number {
    return Math.max(0, this.blockedUntil - this.clock());
  }

  /**
   * Whether a call may reach the network now. During a pause no. After it, exactly one probe call
   * does; the others wait for its answer.
   */
  tryAcquire(): boolean {
    if (this.blockedForMs() > 0) {
      this.suppressed++;
      return false;
    }
    if (this.streak > 0) {
      if (this.probing) {
        this.suppressed++;
        return false;
      }
      this.probing = true;
    }
    return true;
  }

  recordSuccess(): void {
    if (this.streak > 0) {
      console.info(
        `[Provider] ${this.name} answered again; ${this.suppressed} call(s) were held back during the pause.`,
      );
    }
    this.streak = 0;
    this.probing = false;
    this.suppressed = 0;
  }

  /** A 429 (or 503 with `Retry-After`): pause the provider for the header's delay or a back-off. */
  recordLimited(retryAfterMs: number | undefined): void {
    this.probing = false;
    this.streak++;
    const backoff = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** Math.min(this.streak - 1, 10));
    const pause = Math.min(MAX_RETRY_AFTER_MS, retryAfterMs ?? backoff);
    const until = this.clock() + Math.max(pause, MIN_BACKOFF_MS / 2);
    if (until > this.blockedUntil) {
      this.blockedUntil = until;
      console.warn(
        `[Provider] ${this.name} is rate limiting us; pausing its calls for ${Math.round(Math.max(pause, MIN_BACKOFF_MS / 2))} ms` +
          `${retryAfterMs === undefined ? "" : " (Retry-After)"}.`,
      );
    }
  }

  /** The call failed for another reason: let the next one probe again. */
  releaseProbe(): void {
    this.probing = false;
  }
}

const gates = new Map<string, ProviderGate>();

export function getProviderGate(name: string): ProviderGate {
  let gate = gates.get(name);
  if (!gate) {
    gate = new ProviderGate(name);
    gates.set(name, gate);
  }
  return gate;
}

/** Milliseconds the provider is paused for, 0 when it is not. */
export function providerBlockedForMs(name: string): number {
  return gates.get(name)?.blockedForMs() ?? 0;
}

/** For tests: forgets every pause. */
export function resetProviderGates(): void {
  gates.clear();
}

function requestHost(input: Parameters<typeof fetch>[0]): string | undefined {
  try {
    if (input instanceof Request) return new URL(input.url).hostname;
    return new URL(String(input)).hostname;
  } catch {
    return undefined;
  }
}

export interface ProviderBackoffOptions {
  gateFor?: (name: string) => ProviderGate;
  providerFor?: (hostname: string) => string | undefined;
  now?: () => number;
}

/** Wraps `fetch` so rate-limited providers are paused for the whole process. */
export function createProviderBackoffFetch(
  baseFetch: typeof fetch,
  options: ProviderBackoffOptions = {},
): typeof fetch {
  const gateFor = options.gateFor ?? getProviderGate;
  const providerFor = options.providerFor ?? providerForHost;
  const now = options.now ?? Date.now;

  return async (input, init) => {
    const host = requestHost(input);
    const provider = host === undefined ? undefined : providerFor(host);
    if (provider === undefined) return baseFetch(input, init);

    const gate = gateFor(provider);
    if (!gate.tryAcquire()) {
      const seconds = Math.max(1, Math.ceil(gate.blockedForMs() / 1000));
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": String(seconds), [PROVIDER_BACKOFF_HEADER]: provider },
      });
    }

    let response: Response;
    try {
      response = await baseFetch(input, init);
    } catch (error) {
      gate.releaseProbe();
      throw error;
    }

    if (
      response.status === 429 ||
      (response.status === 503 && response.headers.has("retry-after"))
    ) {
      gate.recordLimited(parseRetryAfterMs(response.headers.get("retry-after"), now()));
    } else if (response.ok) {
      gate.recordSuccess();
    } else {
      gate.releaseProbe();
    }
    return response;
  };
}
