/**
 * A bounded `fetch` for the server's Supabase clients.
 *
 * When Supabase is throttled (for example an exhausted Disk IO budget) its REST and Auth requests
 * hang until a gateway timeout. Without a bound, every in-flight server render keeps waiting, the
 * workers accumulate pending requests and the process runs out of memory. Each request therefore
 * gets a timeout, and a circuit breaker fails fast while the project is unreachable so callers can
 * fall back to cached data instead of queueing behind it.
 */

/** Gateway statuses that mean the project could not be reached, as opposed to a query error. */
const UNREACHABLE_STATUSES: ReadonlySet<number> = new Set([
  502, 503, 504, 520, 521, 522, 523, 524, 530, 544,
]);

/** Only data-plane calls are bounded: uploads and functions legitimately run longer. */
const BOUNDED_PATHS = ["/rest/v1/", "/auth/v1/"];

export class SupabaseUnavailableError extends Error {
  constructor() {
    super("Supabase is temporarily unavailable (circuit open)");
    this.name = "SupabaseUnavailableError";
  }
}

export interface CircuitBreakerOptions {
  /** Consecutive unreachable results that open the circuit. */
  failureThreshold: number;
  /** How long the circuit rejects requests before letting one probe through. */
  openMs: number;
  now?: () => number;
}

export class CircuitBreaker {
  private consecutiveFailures = 0;
  private openUntil = 0;
  private probing = false;
  private readonly now: () => number;

  constructor(private readonly options: CircuitBreakerOptions) {
    this.now = options.now ?? Date.now;
  }

  /** True while requests are being rejected, without consuming the half-open probe. */
  isOpen(): boolean {
    return this.openUntil !== 0 && (this.now() < this.openUntil || this.probing);
  }

  /** Whether a request may go out now. After the open period one probe is let through. */
  allow(): boolean {
    if (this.openUntil === 0) return true;
    if (this.now() < this.openUntil) return false;
    if (this.probing) return false;
    this.probing = true;
    return true;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openUntil = 0;
    this.probing = false;
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.probing || this.consecutiveFailures >= this.options.failureThreshold) {
      this.openUntil = this.now() + this.options.openMs;
    }
    this.probing = false;
  }
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface ResilientFetchOptions {
  timeoutMs: number;
  breaker: CircuitBreaker;
  fetchImpl?: typeof fetch;
}

export function createResilientFetch(options: ResilientFetchOptions): typeof fetch {
  const { timeoutMs, breaker } = options;
  return async (input, init) => {
    const upstream = options.fetchImpl ?? fetch;
    if (!BOUNDED_PATHS.some((path) => requestUrl(input).includes(path))) {
      return upstream(input, init);
    }
    if (!breaker.allow()) throw new SupabaseUnavailableError();

    const callerSignals: AbortSignal[] = [];
    if (init?.signal) callerSignals.push(init.signal);
    if (input instanceof Request) callerSignals.push(input.signal);
    const signal = AbortSignal.any([...callerSignals, AbortSignal.timeout(timeoutMs)]);

    try {
      const response = await upstream(input, { ...init, signal });
      if (UNREACHABLE_STATUSES.has(response.status)) breaker.recordFailure();
      else breaker.recordSuccess();
      return response;
    } catch (error) {
      // A caller that cancelled its own request says nothing about Supabase's health.
      if (callerSignals.some((callerSignal) => callerSignal.aborted)) {
        breaker.recordSuccess();
      } else {
        breaker.recordFailure();
      }
      throw error;
    }
  };
}

/** One breaker per server process: each cluster worker reaches the same project independently. */
export const supabaseBreaker = new CircuitBreaker({
  failureThreshold: positiveInteger(process.env.SUPABASE_BREAKER_THRESHOLD, 5),
  openMs: positiveInteger(process.env.SUPABASE_BREAKER_OPEN_MS, 20_000),
});

export const resilientSupabaseFetch = createResilientFetch({
  timeoutMs: positiveInteger(process.env.SUPABASE_FETCH_TIMEOUT_MS, 15_000),
  breaker: supabaseBreaker,
});

/**
 * For optional reads that a caller can do without. Their slowness or failure must not open the shared
 * circuit, which would reject sign-in checks and queue work, so they count against their own.
 */
export const optionalSupabaseFetch = createResilientFetch({
  timeoutMs: positiveInteger(process.env.SUPABASE_FETCH_TIMEOUT_MS, 15_000),
  breaker: new CircuitBreaker({ failureThreshold: 1, openMs: 5 * 60 * 1000 }),
});

/** Whether Supabase is currently considered unreachable; scheduled work should skip its tick. */
export function supabaseCircuitOpen(): boolean {
  return supabaseBreaker.isOpen();
}
