# VPS deployment

The VPS serves the production website with the Nitro `node-server` preset and runs the scheduled
tasks. Cloudflare Tunnel routes `dubbingbase.com` to the Node process.

## How it fits together

- CI builds the Node artifact (`website-build-node`) with mock values and `SITE_URL=https://dubbingbase.com`,
  so canonical URLs stay on production. It contains no secrets.
- The `deploy-vps` job rsyncs it to `$DEPLOY_DIR/releases/<sha>`, points `current` at it and
  restarts the `dubbingbase` systemd service. It keeps the last 3 releases. It only runs when
  the repository variable `VPS_DEPLOY_ENABLED` is `true`.
- The job posts to the admin Discord webhook (the same `DISCORD_WEBHOOK_URL` secret the build uses)
  right before the restart and again after it. The second message reports success only once
  `http://127.0.0.1:3000/api/health` answers `ok` on the server (it retries for 60 seconds, so keep
  `PORT=3000`); otherwise it reports the failure and the job fails. A notification problem never
  fails the deploy.
- A Cloudflare Tunnel (`cloudflared`) sends the production hostname to Node on `127.0.0.1:3000`.
  TLS ends at Cloudflare, so the server needs no public web port and no reverse proxy.

## Search cache

`CACHE_SQLITE_PATH` points to the local SQLite file shared by requests on the VPS. Successful,
nonempty TMDB, IGDB, Open Library and iTunes search results are stored for 24 hours, keyed by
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
`node-server` preset and off for the Worker build. Notes for the server:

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
2. Install Node 24 (the same major version as CI; `node:sqlite` is needed).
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

   Wikipedia extraction tries Gemini 3.1 Flash Lite, then Gemini 3.5 Flash Lite.
   Set `NUXT_GEMINI_MODELS` to a comma-separated model list to override that order.
   Set the private `NUXT_CLOUDFLARE_AI_WORKER_KEY` and `NUXT_CLOUDFLARE_ACCOUNT_ID`
   to enable Qwen 3.8 27B as a fallback. The corresponding Doppler names for local
   development are `CLOUDFLARE_AI_WORKER_KEY` and `CLOUDFLARE_ACCOUNT_ID`.
   Use a Workers Free account to keep this fallback free. The account shares a
   [10,000-neuron daily allocation](https://developers.cloudflare.com/workers-ai/platform/pricing/)
   across Workers AI requests, with a reset at 00:00 UTC. Workers Paid bills for
   use above that allocation.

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

## Scheduled tasks

The VPS runs two Nitro scheduled tasks in the `node-server` process, with no external scheduler:

| Cron        | Task                     | What it does                                              |
| :---------- | :----------------------- | :-------------------------------------------------------- |
| `* * * * *` | `dispatcher`             | Drains the ready media queues for up to about 40 seconds. |
| `0 6 * * *` | `enqueue-trending-media` | Enqueues the daily trending movies and TV shows (UTC).    |

The server clock decides when they fire, so keep it in UTC or synced (`timedatectl`). A task that is
still running when its next tick fires is shared, not started twice. A restart during a deploy drops
at most one tick; queue messages that were in flight come back after their visibility timeout.

Run exactly one deployment with the crons enabled. Any other deployment that shares the Supabase
project (staging, a second instance) must set `DISABLE_SCHEDULED_TASKS=true`.

To pause the crons, set `DISABLE_SCHEDULED_TASKS=true` in `/etc/dubbingbase.env` and run
`sudo systemctl restart dubbingbase`. Remove the line and restart to resume.

## Checks after the first deploy

- `/api/health` returns `{"status":"ok","version":...}`.
- The service log shows `[Cache] Using SQLite cache at ...`.
- Gemini answers from this server through Node, not only through curl. Run `node -e` with the service's `NODE_OPTIONS` and a `generateContent` request using the key from `/etc/dubbingbase.env`: a `400 User location is not supported` means the server is going out over an IPv6 address Google does not place in a supported region (the IPv4-first setting above prevents it).
- Within a minute of the start, `journalctl -u dubbingbase` shows `[Dispatcher]` lines when the queue has work (empty ticks log at debug level only), and no `scheduled_tasks_disabled` results.
- `/about` and `/_i18n/<hash>/en/messages.json` carry the cache headers from `public/_headers`.
- `/_ipx/...` answers 404.
- `/og/home.png` returns a 1200×630 PNG, a second request is answered from the cache with the same
  `ETag`, and the service log shows no `[OG]` errors.
