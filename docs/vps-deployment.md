# VPS deployment (side by side with the Cloudflare Worker)

The VPS runs the same website with the Nitro `node-server` preset on a separate, noindexed
hostname, next to the Worker, against the same Supabase project. The Worker keeps production
traffic and the scheduled tasks.

## How it fits together

- CI builds the Node artifact (`website-build-node`) with mock values and `SITE_URL=https://dubbingbase.com`,
  so canonical URLs stay on production. It contains no secrets.
- The `deploy-vps` job rsyncs it to `$DEPLOY_DIR/releases/<sha>`, points `current` at it and
  restarts the `dubbingbase` systemd service. It keeps the last 3 releases. It only runs when
  the repository variable `VPS_DEPLOY_ENABLED` is `true`.
- A Cloudflare Tunnel (`cloudflared`) sends the test hostname to Node on `127.0.0.1:3000`.
  TLS ends at Cloudflare, so the server needs no public web port and no reverse proxy.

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
   DISABLE_SCHEDULED_TASKS=true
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
   values; keep `DISABLE_SCHEDULED_TASKS=true` while the Worker owns the crons.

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
   # Nitro waits up to 30 seconds on shutdown.
   TimeoutStopSec=40

   [Install]
   WantedBy=multi-user.target
   ```

5. Install `cloudflared` as a service and create a tunnel. For a token-managed tunnel, add the
   route in Zero Trust (Networks, Tunnels, the tunnel, Public Hostname): the test hostname to
   `http://localhost:3000`, which also creates the DNS record. Keep the web ports closed.
6. In Cloudflare, add a Transform Rule that sets `X-Robots-Tag: noindex` on the test hostname.
   Remove it at cutover. An optional Cache Rule ("eligible for cache, respect origin headers")
   lets Cloudflare cache the public pages like the Worker does.
7. Point an uptime check at `https://<test hostname>/api/health`.

## Checks after the first deploy

- `/api/health` returns `{"status":"ok","version":...}`.
- The service log shows `[Cache] Using SQLite cache at ...` and no `[Dispatcher]` lines.
- `/about` and `/_i18n/<hash>/en/messages.json` carry the cache headers from `public/_headers`.
- `/_ipx/...` answers 404.
