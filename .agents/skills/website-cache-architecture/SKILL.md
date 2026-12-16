---
name: website-cache-architecture
description: Apply DubbingBase's shared expiration policy to website reads, HTTP responses, and SQLite.
---

# Website cache architecture

Read this before designing or changing website reads, cache behavior, or freshness.

## What runs in production

Nitro runs on the VPS. Cloudflare CDN caches eligible public HTTP responses, and Cloudflare Tunnel forwards requests that need the origin. SQLite on the VPS stores reusable server-side results. Supabase remains the source of truth for editorial and user data. See [VPS deployment](../../../docs/vps-deployment.md).

| Data                                               | Current cache policy                                                                                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Anonymous HTML for allow-listed pages              | Cloudflare CDN, using the listing and adaptive detail profiles in `server/utils/cache/http.ts`.                                                                                            |
| Static assets                                      | HTTP headers from Nuxt and `STATIC_HEADER_RULES` in `apps/website/nuxt.config.ts`.                                                                                                         |
| Stable provider data                               | Local SQLite HTTP cache for raw provider responses and the key-value table for reusable projections.                                                                                       |
| Public Supabase projections                        | Reuse public catalog, directory, stats and credits data through `cachePublicData`. The current actor-page JSON projection and canonical catalog/directory APIs also opt in to CDN caching. |
| Editable API views and private or user-scoped data | Use live Supabase reads where the editor or permissions contract needs them. Keep those responses out of shared caches.                                                                    |

`server/plugins/cache-headers.ts` applies the dynamic HTTP policy from `server/utils/cache/response-policy.ts`, with `no-store` as the default. Route handlers may opt in for complete public responses with an explicit cache profile. Generated previews have their own bounded cache and headers, described below.

Public SSR HTML may contain published Supabase data. The listing profile requires browser revalidation and gives Cloudflare seven days of freshness followed by a one-day stale-while-revalidate window. Public detail HTML uses a five-minute browser TTL. Its separate Cloudflare header allows 24 hours of freshness when the render confirms dubbing data or one hour when it confirms an empty result. Both detail profiles allow 30 days of stale-while-revalidate. Keep the detail headers free of directives that force synchronous revalidation. A failed detail render or an unconfirmed dubbing read stays `no-store`. Missing supplementary provider metadata does not change the detail TTL. Shared SSR output must be identical for all visitors at that URL. Use `useClientUser()` for user-dependent UI, keep theme and language suggestions on the client, and use the explicit locale in the URL. The HTML policy applies to successful anonymous GETs on the allow list in `server/utils/cache/public-pages.ts`. When requests reach Nitro with a Supabase auth cookie or `Authorization`, they bypass that policy. If a route requires a fresh authenticated SSR response, also verify that Cloudflare bypasses the shared cache before looking up the request.

Nuxt `useAsyncData` may reuse `nuxtApp.payload.data[key]` during hydration. Keep freshness policy in the HTTP layer and the existing SQLite store. Avoid adding page-level Nitro caching or reading `nuxtApp.static.data`.

## One policy for website reads

Evaluate entire families of reads together. Apply the same cache rule to equivalent listings, detail pages, and API routes, including their localized variants. Use an existing shared profile or storage path wherever it fits. A difference in caching should follow from a difference in reuse, freshness, or visibility.

Cache a result when reuse delivers a net benefit. Benefits include lower latency, fewer Supabase or provider requests, lower bandwidth, or less work during traffic spikes. Cheap reads can qualify through frequency and reuse. Factor in entry size, key cardinality, writes, rebuilds and invalidation. Prefer a single useful cached representation over copies of the same data in multiple stores.

| What can be reused                                                      | Where to cache it                                                                                                                   |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| A complete public HTTP response shared across visitors                  | Cloudflare CDN through a named response profile. This includes public Supabase-derived data when its freshness contract can be met. |
| A public result reused by multiple responses or during SSR              | SQLite on the VPS. Reuse the provider HTTP store for raw provider responses and the key-value store for reusable derived results.   |
| Data that depends on a user, permissions, or a request                  | Keep it out of shared caches. Reuse within the request where appropriate.                                                           |
| Data with little reuse or a freshness requirement the cache cannot meet | Read from the source.                                                                                                               |

For a cacheable family, define the identity of the result, its audience, and its freshness contract. Use the same key rules across the family. Include locale, projection and result-changing parameters, so equivalent requests reuse the same entry and different results have different keys. Define the TTL and account for the freshness windows of each cache layer. Verify the behavior for the family through its normal entry points.

## Freshness after edits

The editor receives the saved result and can read current data through the uncached editor endpoints. Public visitors use the TTL of each shared cache. An ordinary edit or import does not evict other pages.

`cachePublicData` gives selected public Supabase projections one hour in SQLite. An edge miss can refill Cloudflare from an existing SQLite value, so allow up to one additional hour of staleness when both layers apply. Only store complete results within the entry size limit. Raw editor reads and authorization checks use their original request path.

For an urgent withdrawal, account for the SQLite entry and purge the affected Cloudflare URLs and locales if needed. See [VPS deployment](../../../docs/vps-deployment.md#cache-on-the-vps-and-at-cloudflare) for rollout and cache-bypass requirements.

## Existing SQLite stores

Choose the store that matches the representation:

1. **Provider HTTP cache** (`edgeCache(ttl)` from `server/utils/cache/edge.ts`, spread into the provider `fetch` init; `createEdgeCachingFetch` stores the answer in the `http` tables of the SQLite cache) for raw, large, per-URL provider responses such as TMDB, TVDB, OpenLibrary and Wikidata GETs. It is local to the server process host, best-effort and cannot be purged by key. Only 2xx text answers to GET requests are kept for the TTL; everything else passes through. Every provider GET with stable data uses it (TMDB, TVDB, OpenLibrary, Wikidata/Wikimedia, the iTunes podcast lookup); new provider clients must too. IGDB queries are POST, which `edgeCache()` does not cover, so they use `fetchWithEdgePostCache` (the same SQLite HTTP store under a synthetic GET key; never put credentials in the key; opt in per query with `edgeTtl`). Never use it for searches, trending lists, volatile Wikipedia content, POST requests (IGDB), or anything carrying per-user data.
2. **Key-value cache** (`getOrFetch` / `set`, below; the SQLite `kv` table) for reusable derived results such as mappings and projections. Prefer small values with equivalent callers sharing the same entry. **Write sparingly:** every row grows the SQLite file on the VPS disk. One write per logical page or mapping is the budget; never write once per item of a fan-out (per production, per cast member, per search). Commit `e7cd8744` removed per-request caching of raw TMDB responses in the key-value cache as low-reuse; do not bring it back without measured provider-cache misses and an estimate of the extra writes.

Layers fall through: a key-value miss refetches from the provider, which usually hits the provider HTTP cache. During SSR `$fetch('/api/...')` is an in-process call and never touches Cloudflare's CDN, so SSR can reuse local SQLite values when Cloudflare forwards the page request to Nitro.

Key design: cache at the unit that costs one write. The voice-actor page keeps one key-value entry per voice actor and language (`voice-actor-page-media`), written once per rebuild, holding every production fetched so far with a `fetchedAt` time. Adding a work fetches only the missing production and rewrites the entry. An entry older than seven days (it lives for thirty) is served at once while a background job refreshes it (stale-while-revalidate). Only complete productions are stored: one that failed or came back partial is absent, so it is retried instead of pinned.

The page projection of `/api/voice-actor/:id` waits at most 1.5 s for provider data. If the fan-out is not finished it answers with what is ready and `pending: true`; the job keeps running in the server process (coalesced per process like `getOrFetch`, never a value cache) and the page asks again. The partial page calls `disablePublicPageCache()`, so it never fills the shared HTML cache; a complete one keeps the normal detail profile.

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

## Persistent cache behavior

- The production server keeps reusable data in the local SQLite store (`getCacheKv()` in `server/utils/index.ts`); development and tests have no store and fetch uncached. Reuse this store for derived results with a net caching benefit. Keep shared cache layers limited to Cloudflare and SQLite, with the existing bounded in-memory cache for generated previews.
- Every raw `getOrFetch` call must use its discriminated policy: `persistent` requires an explicit `ttl`; `read-only` and `none` reject TTLs. There is no implicit TTL.
- `persistent` reads and writes the cache, `read-only` reads without writing, and `none` bypasses it. In-flight request coalescing does not make a response value cache.
- Stable metadata and mappings use the explicit `STABLE` lifetime. Provider auth tokens declare their lifetime at the call site.
- Do not persist trending data, volatile Wikipedia content, or queue state.

### Search results

- Provider matches from TMDB, IGDB, Open Library and iTunes can use the dedicated SQLite search table. Store only nonempty successful matches for 24 hours, with a 2,000-entry cap and a 128 KiB per-entry limit. Keys include the hashed query, locale, and search category. Keep TMDB's All and dedicated category searches distinct.
- Do not store mixed search responses or DubbingBase records. Search HTTP responses stay `no-store`. Keep search results out of the key-value cache and the provider HTTP cache.
- The search page may reuse fresh cached movie, show, game, audiobook and podcast results for the current term and locale. Include only existing matches while serving the requested category. A switch on a miss runs the usual scoped request. The All view ranks completed matches at the shared 750 ms deadline or when all sources finish, whichever comes first. Never cache unfinished results.

Keep the default HTTP response behavior when adding a page-specific projection.
