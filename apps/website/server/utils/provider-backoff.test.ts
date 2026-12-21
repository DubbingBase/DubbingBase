import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROVIDER_BACKOFF_HEADER,
  ProviderGate,
  createProviderBackoffFetch,
  parseRetryAfterMs,
  providerForHost,
} from "./provider-backoff";

let clock = 0;
const now = () => clock;

beforeEach(() => {
  clock = 1_000_000;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function setup(responses: Array<() => Response | Promise<Response>>) {
  const base = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();
    if (!next) throw new Error("unexpected network call");
    return next();
  });
  const gates = new Map<string, ProviderGate>();
  const wrapped = createProviderBackoffFetch(base, {
    now,
    providerFor: (host) => (host === "api.example.test" ? "example" : undefined),
    gateFor: (name) => {
      let gate = gates.get(name);
      if (!gate) gates.set(name, (gate = new ProviderGate(name, now)));
      return gate;
    },
  });
  return { base, wrapped, gates };
}
const limited = (retryAfter?: string) => () =>
  new Response("slow down", {
    status: 429,
    ...(retryAfter ? { headers: { "Retry-After": retryAfter } } : {}),
  });
const ok = () => new Response("{}", { status: 200 });
const URL_OK = "https://api.example.test/x";

describe("parseRetryAfterMs", () => {
  it("reads seconds and HTTP dates, and ignores the rest", () => {
    expect(parseRetryAfterMs("5", 0)).toBe(5000);
    expect(parseRetryAfterMs("0.5", 0)).toBe(500);
    expect(parseRetryAfterMs(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(parseRetryAfterMs(new Date(1_000).toUTCString(), 4_000)).toBe(0);
    expect(parseRetryAfterMs("soon", 0)).toBeUndefined();
    expect(parseRetryAfterMs(null, 0)).toBeUndefined();
  });
});

describe("providerForHost", () => {
  it("names the rate-limited providers and nothing else", () => {
    expect(providerForHost("api.themoviedb.org")).toBe("tmdb");
    expect(providerForHost("api4.thetvdb.com")).toBe("tvdb");
    expect(providerForHost("www.wikidata.org")).toBe("wikidata");
    expect(providerForHost("fr.wikipedia.org")).toBe("wikipedia");
    expect(providerForHost("api.igdb.com")).toBe("igdb");
    expect(providerForHost("generativelanguage.googleapis.com")).toBeUndefined();
    expect(providerForHost("example.com")).toBeUndefined();
  });
});

describe("createProviderBackoffFetch", () => {
  it("passes other hosts straight through", async () => {
    const { base, wrapped } = setup([ok]);
    await wrapped("https://elsewhere.test/y");
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("pauses the provider for Retry-After and answers held calls without the network", async () => {
    const { base, wrapped } = setup([limited("5")]);

    expect((await wrapped(URL_OK)).status).toBe(429);
    expect(base).toHaveBeenCalledTimes(1);

    clock += 2_000;
    const held = await wrapped(URL_OK);
    expect(held.status).toBe(429);
    expect(held.headers.get(PROVIDER_BACKOFF_HEADER)).toBe("example");
    expect(held.headers.get("Retry-After")).toBe("3");
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("lets one probe through when the pause ends and holds the others until it answers", async () => {
    let finishProbe: (response: Response) => void = () => undefined;
    const { base, wrapped } = setup([
      limited("5"),
      () => new Promise<Response>((resolve) => (finishProbe = resolve)),
      ok,
    ]);
    await wrapped(URL_OK);
    clock += 5_001;

    const probe = wrapped(URL_OK);
    const second = await wrapped(URL_OK);
    const third = await wrapped(URL_OK);
    expect(second.headers.get(PROVIDER_BACKOFF_HEADER)).toBe("example");
    expect(third.headers.get(PROVIDER_BACKOFF_HEADER)).toBe("example");
    expect(base).toHaveBeenCalledTimes(2);

    finishProbe(ok());
    expect((await probe).status).toBe(200);
    expect((await wrapped(URL_OK)).status).toBe(200);
    expect(base).toHaveBeenCalledTimes(3);
  });

  it("doubles the pause when the probe is limited again", async () => {
    const { wrapped, gates } = setup([limited(), limited(), limited()]);
    await wrapped(URL_OK);
    expect(gates.get("example")?.blockedForMs()).toBe(2_000);
    clock += 2_001;
    await wrapped(URL_OK);
    expect(gates.get("example")?.blockedForMs()).toBe(4_000);
    clock += 4_001;
    await wrapped(URL_OK);
    expect(gates.get("example")?.blockedForMs()).toBe(8_000);
  });

  it("caps a Retry-After that is far too long", async () => {
    const { wrapped, gates } = setup([limited("86400")]);
    await wrapped(URL_OK);
    expect(gates.get("example")?.blockedForMs()).toBe(120_000);
  });

  it("pauses on 503 with Retry-After but not on a plain 500", async () => {
    const { wrapped, gates } = setup([
      () => new Response("", { status: 500 }),
      () => new Response("", { status: 503, headers: { "Retry-After": "7" } }),
    ]);
    await wrapped(URL_OK);
    expect(gates.get("example")?.blockedForMs() ?? 0).toBe(0);
    await wrapped(URL_OK);
    expect(gates.get("example")?.blockedForMs()).toBe(7_000);
  });

  it("does not mix providers, and a network error releases the probe", async () => {
    const base = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(limited("2")())
      .mockResolvedValueOnce(ok())
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValue(ok());
    const gates = new Map<string, ProviderGate>();
    const wrapped = createProviderBackoffFetch(base, {
      now,
      providerFor: (host) =>
        host.startsWith("a.") ? "a" : host.startsWith("b.") ? "b" : undefined,
      gateFor: (name) => {
        let gate = gates.get(name);
        if (!gate) gates.set(name, (gate = new ProviderGate(name, now)));
        return gate;
      },
    });
    await wrapped("https://a.test/");
    // Provider b is not paused by a's 429.
    expect((await wrapped("https://b.test/")).status).toBe(200);
    expect(base).toHaveBeenCalledTimes(2);
    clock += 2_001;
    await expect(wrapped("https://a.test/")).rejects.toThrow("fetch failed");
    expect((await wrapped("https://a.test/")).status).toBe(200);
  });
});

describe("with a real HTTP server", () => {
  let server: Server;
  let hits = 0;
  let mode: "limited" | "ok" = "limited";
  let url = "";
  beforeEach(async () => {
    hits = 0;
    mode = "limited";
    server = createServer((_req, res) => {
      hits++;
      if (mode === "limited") {
        res.writeHead(429, { "Retry-After": "1", "Content-Type": "application/json" });
        res.end('{"status_code":25}');
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ok":true}');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no server address");
    url = `http://127.0.0.1:${address.port}/`;
  });
  afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("stops sending calls after a 429 and resumes once the pause ends", async () => {
    const wrapped = createProviderBackoffFetch(fetch, { providerFor: () => "local" });
    // Fifty callers arrive together: the first reaches the server, the rest are held back.
    const first = await wrapped(url);
    expect(first.status).toBe(429);
    const held = await Promise.all(Array.from({ length: 49 }, () => wrapped(url)));
    expect(held.every((response) => response.headers.has(PROVIDER_BACKOFF_HEADER))).toBe(true);
    expect(hits).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 1_100));
    mode = "ok";
    const probe = await wrapped(url);
    expect(probe.status).toBe(200);
    expect(await probe.json()).toEqual({ ok: true });
    expect((await wrapped(url)).status).toBe(200);
    expect(hits).toBe(3);
  });
});
