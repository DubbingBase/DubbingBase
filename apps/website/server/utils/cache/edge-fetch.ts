import type { HttpCacheStore } from "./sqlite-store";

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * The answer's text, read in chunks so an oversized body is dropped as soon as it passes the byte
 * limit instead of being read whole. Returns null when the limit is exceeded.
 */
async function readTextUpTo(response: Response, maxBytes: number): Promise<string | null> {
  const reader = response.clone().body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      // Not awaited: cancelling one branch of a cloned stream only settles once the caller's
      // branch is read or cancelled too.
      void reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** The lifetime `edgeCache()` asks for on a 2xx answer, or 0 when the request opted out. */
function readTtl(init: RequestInit | undefined): number {
  const cf: unknown = Reflect.get(init ?? {}, "cf");
  const byStatus: unknown =
    typeof cf === "object" && cf !== null ? Reflect.get(cf, "cacheTtlByStatus") : null;
  const ttl: unknown =
    typeof byStatus === "object" && byStatus !== null ? Reflect.get(byStatus, "200-299") : 0;
  return typeof ttl === "number" ? ttl : 0;
}

/**
 * On a Node server there is no Cloudflare edge, so the `cf` fetch option that `edgeCache()` adds
 * does nothing. This wraps `fetch` and keeps the 2xx text answers of those GET requests in the
 * SQLite store for the lifetime asked for, so provider calls behave as they do on the Worker.
 * Requests without the option, other methods and non-text answers pass straight through.
 */
export function createEdgeCachingFetch(
  baseFetch: typeof fetch,
  store: HttpCacheStore,
): typeof fetch {
  return async (input, init) => {
    const ttl = readTtl(init);
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    if (ttl <= 0 || method !== "GET") return baseFetch(input, init);

    const url = input instanceof Request ? input.url : String(input);
    // As in Fetch, headers passed in init replace those of a Request input.
    const language =
      new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get(
        "Accept-Language",
      ) ?? "";
    const key = new Request(
      `https://edge-cache.invalid/get/${encodeURIComponent(url)}?lang=${encodeURIComponent(language)}`,
    );

    const hit = await store.match(key).catch(() => undefined);
    if (hit) {
      hit.headers.set("cf-cache-status", "HIT");
      return hit;
    }

    const response = await baseFetch(input, init);
    const contentType = response.headers.get("Content-Type") ?? "";
    if (!response.ok || !/json|text/.test(contentType)) return response;

    const body = await readTextUpTo(response, MAX_BODY_BYTES);
    if (body !== null) {
      await store
        .put(
          key,
          new Response(body, {
            headers: { "Content-Type": contentType, "Cache-Control": `max-age=${ttl}` },
          }),
        )
        .catch(() => undefined);
    }
    return response;
  };
}
