# VPS deployment

The VPS serves the production website with the Nitro `node-server` preset and runs the scheduled
tasks. Cloudflare Tunnel routes `dubbingbase.com` to the Node process.

## How it fits together

- CI builds the Node artifact (`website-build-node`) with mock values and `SITE_URL=https://dubbingbase.com`,
  so canonical URLs stay on production. It contains no secrets.
- The `deploy-vps` job rsyncs it to `$DEPLOY_DIR/releases/<sha>`, points `current` at it and
  restarts the `dubbingbase` systemd service. It keeps the last 3 releases. It only runs when
  the repository variable `VPS_DEPLOY_ENABLED` is `true`.
- The job posts to the admin Discord webhook
  right before the restart and again after it. The second message reports success only once
  `http://127.0.0.1:3000/api/health` answers `ok` on the server (it retries for 3 minutes, so keep
  `PORT=3000`); otherwise it reports the failure and the job fails. A notification problem never
  fails the deploy.
- A Cloudflare Tunnel (`cloudflared`) sends the production hostname to Node on `127.0.0.1:3000`.
  TLS ends at Cloudflare, so the server needs no public web port and no reverse proxy.

## Using every CPU core

The build uses the Nitro `node-cluster` preset: one primary process forks `NITRO_CLUSTER_WORKERS`
workers that share port 3000, and restarts any worker that exits. Set it to the core count minus
one in `/etc/dubbingbase.env` (3 on the 4-core VPS) so the primary, `cloudflared` and the OS keep a
core:

```
NITRO_CLUSTER_WORKERS=3
```

Each worker is a full copy of the app, so budget memory per worker (about 1.5 GB resident under
load on the current VPS, which has 7.6 GB and no swap). Watch `free -h` after enabling it and lower
the value if available memory drops under 1 GB.

Every worker starts its own cron timers and its own queue worker. `enqueue-trending-media` takes a
lease in the shared SQLite file first (`SqliteCache.acquireLease`), so one worker runs each tick,
and so does the cache sweep. The queue worker takes a renewable lease (see "Scheduled tasks and the
queue worker"). In-flight request sharing and the in-memory preview cache are
per worker, so a request can reach a provider up to once per worker. The SQLite connection waits up
to 5 seconds for a competing write instead of failing with `SQLITE_BUSY`.

## Cache on the VPS and at Cloudflare

Cloudflare caches eligible public HTML and assets. Nitro supplies their HTTP cache headers and
serves cache misses through the tunnel. Public detail HTML uses a five-minute browser TTL and
Cloudflare freshness of 24 hours with dubbing data or one hour with confirmed empty dubbing data.
Both detail profiles use a 30-day stale-while-revalidate window. Keep the Cloudflare Cache Rule
set to use the origin's cache headers and bypass caching when they are absent. Browser Cache TTL
should respect the origin.
Supabase serves authoritative editable data to the app. See the [cache policy](../.agents/skills/website-cache-architecture/SKILL.md).

Detail pages pass their loaded data through `setPublicDetailData`. The shared
`server/utils/cache/response-policy.ts` determines whether that data qualifies for caching and
`server/utils/cache/http.ts` defines the TTLs and headers.

Apply the same cache policy across equivalent routes. Use Cloudflare for complete public responses
and SQLite for reusable data loaded by Nitro. Reuse, latency, request volume, and freshness determine
whether a read benefits from caching.

`CACHE_SQLITE_PATH` points to the shared cache file on the VPS. It holds provider HTTP responses,
derived key-value entries, search results and generated preview images. Every 10 minutes the server
keeps the newest 250,000 provider responses and 500,000 key-value rows, trimming in batches.
SQLite reuses freed pages inside the file. Monitor the file and WAL size with
`ls -lh /var/lib/dubbingbase/cache.sqlite*` alongside available disk space and memory.
During authorized maintenance, a SQLite `VACUUM` with the service stopped can reclaim disk space.
The cache can also be rebuilt on demand from its sources.

Selected public Supabase projections are reusable in SQLite for an hour. An editorial edit or
import leaves existing public cache entries in place until they expire. On a CDN miss, Nitro may
reuse an eligible SQLite value. The SQLite lifetime can therefore add up to an hour to the
public freshness window. The editor uses the save response and uncached edit endpoints.

Before deploying, verify that Cloudflare bypasses cache lookup for `Authorization` and the Supabase
session cookie, including chunked cookie names. Preserve query parameters that change the response.
For an urgent withdrawal, purge the affected URLs and locale variants in Cloudflare. If the
representation also draws from the SQLite cache, wait for that entry to expire or remove it before
allowing the CDN to refill.

## Search cache

Successful, nonempty TMDB, IGDB, Open Library and iTunes search results are stored for 24 hours, keyed by
a hash of the trimmed query, locale and search category. The search table holds up to 2,000 entries
of up to 128 KiB each. A cache miss or unavailable SQLite store falls back to the provider.

The search page receives fresh cached movie, show, game, audiobook and podcast matches for the
same query and locale. These categories can open immediately. Switching to an uncached category
sends its normal scoped request. Voice actors, characters, advertisements and toys read their
editable records from Supabase. Search API responses use `Cache-Control: no-store`.

All searches expose per-source and total durations in the `Server-Timing` response header. The
Node service also logs a 5% sample as `search_all_timing`, with durations in milliseconds and no
search text. Sources run concurrently, so compare durations rather than adding them. Search
fetches only the first TMDB page for both All and dedicated categories.

All has a shared 750 ms search budget. It returns one ranked list with the matches that finished
within that budget and tells users when to try a specific category. Its browser input debounce is
125 ms. Scoped searches keep their provider timeouts. Open Library requests only the fields used
by the audiobook mapper. The sampled log includes the source names that hit the deadline.

## Preview images (Open Graph)

The Node build renders the share-preview cards itself (`GET /og/<type>/<id>.png`, see
`apps/website/server/og`). Nothing needs configuring: they are on by default for the
`node-server` preset. Notes for the server:

- Rendering uses `@resvg/resvg-js` and `sharp`, native modules. CI builds on `linux-x64` (glibc), so the VPS
  must be the same platform; on another CPU the route would fail and answer with a redirect to the
  site icon. Bundled Inter fonts cover Latin, Cyrillic and Greek, and a bundled Noto Sans JP subset
  (`server/og-fonts`, SIL OFL) covers kana and every JIS X 0208 character, so Japanese cards need no
  network for fonts. Korean, Chinese, Arabic, other scripts and rare Japanese characters fetch a
  small Noto subset from `fonts.googleapis.com` on the first render that needs it, so the server
  needs outbound HTTPS to Google Fonts, TMDB, IGDB and Supabase storage. A plugin renders the home
  card once in the background at start-up, to parse the fonts before the first request.
- Rendered images are cached in memory and in the SQLite cache (`CACHE_SQLITE_PATH`, at most 2000
  images), so they survive restarts and deploys: 6 hours for productions, 1 hour for people, 7 days
  for the home card, 60 seconds for a card built while an image failed to download. After a design change, bump
  `OG_TEMPLATE_VERSION` in `apps/website/shared/og-image.ts`.
- `NUXT_PUBLIC_OG_IMAGES_ENABLED=false` in `/etc/dubbingbase.env` switches the cards off and makes
  pages advertise their own poster again.
- `Cache-Control` is `public, max-age=<at most 300>, s-maxage=<time left in our cache>`, so a
  Cloudflare Cache Rule ("respect origin headers") serves the images from the edge without ever
  holding one longer than the server does.
- A response that rendered the card (not one served from a cache) carries a `Server-Timing` header,
  e.g. `load;dur=112, queue;dur=0, layout;dur=13, raster;dur=248`: `load` is the database and
  provider lookups plus image downloads, `queue` the wait for a render slot, `layout` satori, and
  `raster` resvg plus the palette quantizer. A cold render should stay under one second; check a
  title nobody has opened with `curl -sD- -o /dev/null https://<host>/og/movie/<id>.png`.

## GitHub settings

| Kind     | Name                                                         | Value                                  |
| :------- | :----------------------------------------------------------- | :------------------------------------- |
| Variable | `VPS_DEPLOY_ENABLED`                                         | `true` once the server is ready        |
| Variable | `VPS_DEPLOY_DIR` (optional)                                  | defaults to `/srv/dubbingbase`         |
| Secret   | `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_SSH_KNOWN_HOSTS` | SSH access for a dedicated deploy user |

The deploy user needs to run `sudo systemctl restart dubbingbase` without a password, and the
runners must be able to reach its SSH port.

## One-time server setup

1. Create a non-root service user (for example `dubbingbase`), a `deploy` user for CI with
   `/srv/dubbingbase/releases` and an authorized key, and `/var/lib/dubbingbase` writable by the
   service user (SQLite cache). Install `rsync`. Limit the deploy user's `sudo` to
   `systemctl restart dubbingbase` in `/etc/sudoers.d/`.
2. Install the patched Node 26 LTS version pinned in `mise.toml` (26.15.1 for this rollout); the service needs `node:sqlite`. See the rollout checklist below.
3. Write `/etc/dubbingbase.env`, owned by root, mode `0600`, outside the release directory:

   ```
   NODE_ENV=production
   HOST=127.0.0.1
   PORT=3000
   CACHE_SQLITE_PATH=/var/lib/dubbingbase/cache.sqlite
   NUXT_PUBLIC_SUPABASE_URL=...
   NUXT_PUBLIC_SUPABASE_COOKIE_PREFIX=sb-<project ref>-auth-token
   NUXT_PUBLIC_SUPABASE_KEY=...
   NUXT_SUPABASE_URL=...
   NUXT_SUPABASE_SECRET_KEY=...
   NUXT_TMDB_API_KEY=...
   NUXT_TVDB_API_KEY=...
   NUXT_IGDB_CLIENT_ID=...
   NUXT_IGDB_CLIENT_SECRET=...
   NUXT_GOOGLE_AI_KEY=...
   NUXT_DISCORD_WEBHOOK_DISCOVERY_URL=...
   NUXT_DISCORD_WEBHOOK_CHECK_URL=...
   NUXT_DISCORD_WEBHOOK_EXTRACT_URL=...
   NUXT_DISCORD_WEBHOOK_URL=...
   ```

   `NUXT_PUBLIC_SUPABASE_COOKIE_PREFIX` is required: the build derives the cookie prefix from the
   Supabase URL it sees, which is a mock URL in CI, and the server uses it to recognise signed-in
   requests. Without it logins would look anonymous.

   Private runtime config keys map to `NUXT_<KEY>` variables. The build does not contain these
   values. Do not set `DISABLE_SCHEDULED_TASKS`: the Node server runs the crons in process
   (see "Scheduled tasks").

4. Install the service, `/etc/systemd/system/dubbingbase.service`:

   ```
   [Unit]
   Description=DubbingBase website (Node)
   After=network-online.target

   [Service]
   User=dubbingbase
   WorkingDirectory=/srv/dubbingbase/current
   EnvironmentFile=/etc/dubbingbase.env
   ExecStart=/usr/bin/node /srv/dubbingbase/current/server/index.mjs
   Restart=on-failure
   # Google rejects the OVH IPv6 address for the Gemini API ("400 User location is not
   # supported"), while IPv4 works, so resolve IPv4 first.
   Environment=NODE_OPTIONS=--dns-result-order=ipv4first
   # Nitro waits up to 30 seconds on shutdown.
   TimeoutStopSec=40

   [Install]
   WantedBy=multi-user.target
   ```

5. Install `cloudflared` as a service and create a tunnel. For a token-managed tunnel, add the
   public hostname in Zero Trust (Networks, Tunnels, the tunnel, Public Hostname) and route it
   to `http://localhost:3000`. Keep the web ports closed.
6. For a separate staging hostname, add a Transform Rule that sets `X-Robots-Tag: noindex`.
   An optional Cache Rule ("eligible for cache, respect origin headers") lets Cloudflare cache
   eligible public pages.
7. Point an uptime check at `https://dubbingbase.com/api/health`.

## Scheduled tasks and the queue worker

The VPS runs the background work in the `node-cluster` server processes, with no external scheduler:

| What                     | When              | What it does                                                                                                                                    |
| :----------------------- | :---------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- |
| Media queue worker       | Always (a loop)   | Handles the ready media queues one message at a time, `wiki_extract` before `wiki_scan`, with a pause between messages. Idle checks every 15 s. |
| `enqueue-trending-media` | `0 6 * * *` (UTC) | Enqueues the daily trending movies and TV shows.                                                                                                |

The worker is a Nitro plugin (`server/plugins/media-queue-worker.ts`). Every cluster worker starts
it, and a SQLite lease (`owned_lease`, renewed every 10 s, 45 s TTL) lets exactly one run the loop;
the others stand by and take over within the TTL if the holder dies. A graceful stop releases the
lease at once. It starts 20 s after the process so a fresh server serves its first requests first.
Adding a message through `/api/media-queue` wakes the worker if it runs in the same process;
otherwise it is found by the next idle check.

The worker never adds load faster than the database answers: it waits 300 ms after each message,
backs off from 5 s to 60 s when the readiness check fails or takes longer than 2 s, and does nothing
while the Supabase circuit breaker is open. A queue that fails or reports ready but pops nothing
(for example an exhausted LLM quota) is left alone for 30 s. Messages in flight at a crash come
back after their visibility timeout. Discord notifications go out as one digest per message, so one per media item.

Rate-limited providers share one pause (`server/utils/provider-backoff.ts`, installed below the HTTP
cache in `server/plugins/node-edge-fetch.ts`). The first 429, or 503 with `Retry-After`, from TMDB,
TVDB, Wikidata, Wikipedia or IGDB pauses every call to that provider in the process: for its
`Retry-After` (at most 120 s), else 2 s doubling to 30 s. During the pause calls are answered with a
synthetic 429 and never reach the network; cached answers are still served. When it ends one call
probes before the others resume. The journal shows `[Provider] <name> is rate limiting us; pausing`
and, when it answers again, how many calls were held back. The queue worker leaves `wiki_scan`
alone while TMDB, Wikidata or Wikipedia is paused. Each cluster worker keeps its own pause.

The server clock decides when the cron fires, so keep it in UTC or synced (`timedatectl`). A restart
during a deploy drops at most one cron tick.

Run exactly one deployment with the worker and cron enabled. Any other deployment that shares the
Supabase project (staging, a second instance) must set `DISABLE_SCHEDULED_TASKS=true`.

To pause both, set `DISABLE_SCHEDULED_TASKS=true` in `/etc/dubbingbase.env` and run
`sudo systemctl restart dubbingbase`. Remove the line and restart to resume.

## Checks after the first deploy

- `/api/health` returns `{"status":"ok","version":...}`.
- The service log shows `[Cache] Using SQLite cache at ...`.
- Gemini answers from this server through Node, not only through curl. Run `node -e` with the service's `NODE_OPTIONS` and a `generateContent` request using the key from `/etc/dubbingbase.env`: a `400 User location is not supported` means the server is going out over an IPv6 address Google does not place in a supported region (the IPv4-first setting above prevents it).
- About 20 seconds after the start, `journalctl -u dubbingbase` shows `[MediaQueueWorker]` lines when the queues have work (an idle worker logs nothing), and no `scheduled_tasks_disabled` results.
- `/about` and `/_i18n/<hash>/en/messages.json` carry the cache headers from `public/_headers`.
- `/_ipx/...` answers 404.
- `/og/home.png` returns a 1200×630 PNG, a second request is answered from the cache with the same
  `ETag`, and the service log shows no `[OG]` errors.

## Rolling the VPS from Node 24 to Node 26

- First pass the PR's Node 26 build and local HTTP smoke check. CI builds the artifact, **not** the systemd Node binary. Merging this change does not install Node on the VPS.
- Before a Node 26 artifact goes live, record the current release target (`readlink -f /srv/dubbingbase/current`), service executable (`systemctl show dubbingbase -p ExecStart`) and known-good Node 24 package/snapshot. Schedule the runtime update separately with the VPS operator. Node 24 is not affected by [the Node 26 advisory](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability).
- Check `/usr/bin/node --version` and `/usr/bin/node -e 'require("node:sqlite")'` on the prepared host. Use the CI-tested patch or a subsequently tested patched 26.x, never a 26.x below 26.15.1. A shell version manager does not change the service's executable.
- After the normal CI deployment/restart, check the loopback health endpoint above and the service journal. If the upgrade fails, restore **both** the recorded Node 24 runtime and the matching previous release using the approved maintenance/release process; restart and verify the same health endpoint. Do not roll back to an older 26.x below the security floor.
