---
name: website-cache-architecture
description: Preserve DubbingBase website freshness, HTTP cache headers, and the SQLite provider-cache policy when changing data fetching or caching.
---

# Website cache architecture

Read this before changing website data freshness, dynamic response headers, or persistent provider caching.

## Freshness layers

- Nuxt `useAsyncData` may reuse `nuxtApp.payload.data[key]` only while `nuxtApp.isHydrating` is true. Do not read `nuxtApp.static.data` or configure page/Nitro stale-while-revalidate.
- `server/plugins/cache-headers.ts` is the single owner of dynamic response caching (policy in `server/utils/cache/response-policy.ts`): it defaults every Nitro response to `no-store`. Static files get their `Cache-Control` from `STATIC_HEADER_RULES` in `apps/website/nuxt.config.ts`. Cloudflare's CDN sits in front of the server and honors `Cloudflare-CDN-Cache-Control` and `s-maxage`.
- Anonymous renders of the pages allow-listed in `apps/website/server/utils/cache/public-pages.ts` are cached by Cloudflare's CDN for a few minutes by that same policy (profile `page`). Their SSR HTML must be identical for every visitor: render user-dependent UI only through `useClientUser()` (never `useSupabaseUser()` in templates), keep the theme out of server output, do not set or read cookies during SSR, and never redirect by `Accept-Language` (language comes from the URL; `LanguageBanner` only suggests). Requests with a Supabase auth cookie or `Authorization` header, non-200 responses, and unlisted routes stay `no-store`. Editors see changes on these pages after the TTL.
- Public HTTP caching is an explicit opt-in for complete provider-only responses. A response that mixes editable Supabase rows with provider data stays `no-store`, because editors would see stale data after a save until the edge TTL ends. `/api/actor/[id]` (`actor-page` projection, `detail-json`) is a known exception that accepts that staleness; do not copy it to editable surfaces such as `/api/voice-actor/[id]`. To cache the provider part of a mixed page, split it so the editable row is fetched fresh and the provider part is cached by key. Set it only after upstream data is validated and the response is ready. Missing credentials, errors, fallbacks, authenticated responses, and Supabase or mixed responses stay `no-store`.

## Choosing a layer for provider data

Pick the cheapest layer that fits the data, in this order:

1. **Provider HTTP cache** (`edgeCache(ttl)` from `server/utils/cache/edge.ts`, spread into the provider `fetch` init; `createEdgeCachingFetch` stores the answer in the `http` tables of the SQLite cache) for raw, large, per-URL provider responses such as TMDB, TVDB, OpenLibrary and Wikidata GETs. It is local to the server process host, best-effort and cannot be purged by key. Only 2xx text answers to GET requests are kept for the TTL; everything else passes through. Every provider GET with stable data uses it (TMDB, TVDB, OpenLibrary, Wikidata/Wikimedia, the iTunes podcast lookup); new provider clients must too. IGDB queries are POST, which `edgeCache()` does not cover, so they use `fetchWithEdgePostCache` (the same SQLite HTTP store under a synthetic GET key; never put credentials in the key; opt in per query with `edgeTtl`). Never use it for searches, trending lists, volatile Wikipedia content, POST requests (IGDB), or anything carrying per-user data.
2. **Key-value cache** (`getOrFetch` / `set`, below; the SQLite `kv` table) only for small derived results that are expensive to rebuild: mappings, projections, and values built from several upstream calls. **Write sparingly:** every row grows the SQLite file on the VPS disk. One write per logical page or mapping is the budget; never write once per item of a fan-out (per production, per cast member, per search). Commit `e7cd8744` removed per-request caching of raw TMDB responses in the key-value cache as low-reuse; do not bring it back without measured provider-cache misses and an estimate of the extra writes.
3. **`Cache-Control` on our own responses** (below) for complete provider-only responses.

Layers fall through: a key-value miss refetches from the provider, which usually hits the provider HTTP cache. During SSR `$fetch('/api/...')` is an in-process call and never touches Cloudflare's CDN, so SSR depends on page-HTML caching and on layers 1 and 2.

Key design: cache at the unit that costs one write. The voice-actor page keeps one key-value blob per voice actor (`voice-actor-page-media`); when its key changes (a work was added) the rebuild re-reads each production from the provider HTTP cache instead of writing per-production entries. Cache only complete values, so a partial failure is retried instead of pinned.

## Generated preview images

`/og/<type>/<id>.png` (`server/handlers/og-image.ts`) renders share-preview cards with satori and `@resvg/resvg-js`. Its caching is the one exception to "no Redis, no in-memory value caches", because the value is a rendered PNG that is expensive to rebuild and is not a provider value:

- `server/og/cache.ts` keeps images in a size-bounded LRU in memory, in the `blob_cache` table of the SQLite cache (survives restarts and deploys, capped at 2000 rows), and coalesces concurrent renders of one key. Unknown records are remembered for 5 minutes; failures are never cached.
- The lifetime is per card, from `server/og/subjects.ts` and `policy.ts`: productions 6 h, people 1 h (their rows are editable), home 7 d, and 60 s for a card flagged `complete: false` because an image or provider lookup failed, so a partial card is never pinned.
- HTTP: `Cache-Control: public, max-age=min(300, left), s-maxage=left` and `Cloudflare-CDN-Cache-Control: max-age=left`, where `left` is the time remaining in our cache. No layer may outlive the server copy. An `ETag` gives `304`s; a failed render redirects to the static icon with `max-age=300`.
- The key holds the template version, so bump `OG_TEMPLATE_VERSION` (`shared/og-image.ts`) with a design change; pages append the same version to the URL so social platforms refetch.
- Rendering is limited to two at a time with a bounded queue (503 `Retry-After` beyond it). PNGs are palette-quantized with `sharp` because some crawlers drop previews over a few hundred KB. Provider calls reuse the TMDB/IGDB clients and their provider caches; do not add per-request key-value writes for images.

## Outbound provider requests

- Stale-while-error: on a cache miss `TMDBClient` stores the last good payload for 7 days with `rememberStale` (the SQLite HTTP store) and serves it through `recallStale` when TMDB answers 408/425/429/5xx or times out after the retry. Never mask a 404.

- Keep fan-out concurrency at most 6: more mostly queues and invites provider 429s.
- `TMDBClient.get` retries once on 429/5xx/timeout (delay capped at 1 s, `Retry-After` honored). Keep total retries under the 12 s `withMediaServiceTimeout`.
- In-flight coalescing is per process; it only merges identical concurrent calls inside one server process.

## Persistent provider values

- The production server keeps stable provider values in the local SQLite store (`getCacheKv()` in `server/utils/index.ts`); development and tests have no store and fetch uncached. Do not add Redis, server-side in-memory value caches, other Nitro caches, or purge-after-write logic.
- Every raw `getOrFetch` call must use its discriminated policy: `persistent` requires an explicit `ttl`; `read-only` and `none` reject TTLs. There is no implicit TTL.
- `persistent` reads and writes the cache, `read-only` reads without writing, and `none` bypasses it. In-flight request coalescing does not make a response value cache.
- Stable metadata and mappings use the explicit `STABLE` lifetime. Provider auth tokens declare their lifetime at the call site.
- Do not persist trending data, volatile Wikipedia content, or queue state.

### Search results

- Provider matches from TMDB, IGDB, Open Library and iTunes can use the dedicated SQLite search table. Store only nonempty successful matches for 24 hours, with a 2,000-entry cap and a 128 KiB per-entry limit. Keys include the hashed query, locale, and search category. Keep TMDB's All and dedicated category searches distinct.
- Do not store mixed search responses or DubbingBase records. Search HTTP responses stay `no-store`. Keep search results out of the key-value cache and the provider HTTP cache.
- The search page may reuse fresh cached movie, show, game, audiobook and podcast results for the current term and locale. Include only existing matches while serving the requested category. A switch on a miss runs the usual scoped request. The All view ranks completed matches at the shared 750 ms deadline or when all sources finish, whichever comes first. Never cache unfinished results.

Keep provider-only caching separate from Supabase or authenticated data paths, and preserve the default response when adding a page-specific projection.
