# Deploying OverlapX

OverlapX deploys as **one service, one container**: a single process (`pnpm start`)
runs both the Next.js web server and the pg-boss worker as child processes (see
`scripts/start.mjs`). If either dies, the container exits so the platform
restarts it — there's never a half-up state.

Everything (accounts, analyses, cache, job queue) lives in **one Supabase
Postgres**. There is no separate backend, no Redis, no second database.

## Where to deploy

Any host that runs an **always-on process** works: a VPS (see *Deploying on a
VPS* below), Railway, Render, Fly.io, etc. **Not plain Vercel serverless** — the
worker needs a process that stays alive to drain the queue (a 5–7 min analysis
can't run in a serverless function).

- **Build command:** `pnpm install --frozen-lockfile && pnpm -r build`
- **Start command:** `pnpm start`
- **Node:** 20+ (uses the workspace `pnpm@9` + Node ESM).

One instance is enough. Scaling to N instances just runs N workers; pg-boss lets
multiple workers share the queue safely.

## Deploying on a VPS (systemd)

On a managed platform (Railway/Render/Fly) the platform restarts a container
that exits. **A bare VPS has nothing doing that**, and `scripts/start.mjs`
deliberately exits when either child dies. Without a supervisor, one worker
crash takes the whole app down until someone logs in. systemd is the supervisor.

### One-time host setup

```bash
# Node 20+ (Debian/Ubuntu, via NodeSource)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# pnpm 9 installed globally, so systemd can find it on PATH
sudo npm install -g pnpm@9

# a non-root user to run the app
sudo adduser --system --group --home /srv/overlapx overlapx
```

Put the checkout at `/srv/overlapx`, owned by that user, then build:

```bash
sudo -u overlapx pnpm install --frozen-lockfile
sudo -u overlapx pnpm -r build
```

### The unit file

`/etc/systemd/system/overlapx.service`:

```ini
[Unit]
Description=OverlapX (Next.js web + pg-boss worker)
After=network-online.target
Wants=network-online.target

# Don't let a crash-loop hammer the DB: give up after 5 restarts in 60s so the
# failure is visible in `systemctl status` instead of silently thrashing.
# These belong in [Unit], not [Service] - systemd moved them in v229 and
# ignores them (with an "Unknown lvalue" warning) if left under [Service].
StartLimitBurst=5
StartLimitIntervalSec=60

[Service]
Type=simple
User=overlapx
Group=overlapx
WorkingDirectory=/srv/overlapx

# systemd gives a near-empty PATH. start.mjs spawns `pnpm --filter web start`,
# so pnpm MUST be resolvable here or the web child dies instantly. This is the
# single most common reason the unit fails on a fresh box.
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
Environment=NODE_ENV=production

# Config: either keep /srv/overlapx/.env (start.mjs loads it), or use an
# EnvironmentFile below. Real env always wins - start.mjs never overrides it.
# EnvironmentFile=/etc/overlapx.env

ExecStart=/usr/bin/node scripts/start.mjs

# The whole point: start.mjs exits fail-fast, systemd brings it back.
Restart=always
RestartSec=5

StandardOutput=journal
StandardError=journal
SyslogIdentifier=overlapx

[Install]
WantedBy=multi-user.target
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now overlapx
sudo systemctl status overlapx
sudo journalctl -u overlapx -f      # live logs from both processes
```

Verify the supervision actually works before trusting it:

```bash
# kill the worker child; systemd should bring the whole unit back within ~5s
sudo pkill -f 'apps/worker/dist/index.js'
sudo systemctl status overlapx
```

### Reverse proxy + TLS

`pnpm start` serves plain HTTP on :3000. Put nginx (or Caddy) in front so
`NEXT_PUBLIC_APP_URL` can be `https://…` — Supabase Google sign-in redirects to
that origin, so it must be the real public HTTPS URL, not the IP.

```bash
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo certbot --nginx -d your-domain.com
```

nginx server block, proxying to the app:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection 'upgrade';
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_cache_bypass $http_upgrade;
    proxy_read_timeout 300s;

    # REQUIRED for Google sign-in. Supabase returns the session as several
    # large JWT Set-Cookie headers, and the /auth/callback success redirect
    # carries all of them at once. nginx's default 4k proxy header buffer
    # overflows and it answers 502 — discarding a response the app produced
    # correctly. The failure hits ONLY the success path (error redirects set no
    # cookies), so curl probes of /auth/callback look fine while every real
    # login 502s. Symptom in /var/log/nginx/error.log:
    #   "upstream sent too big header while reading response header"
    proxy_buffer_size 16k;
    proxy_buffers 8 16k;
    proxy_busy_buffers_size 32k;
}
```

**One canonical host.** `overlapx.com` is the site; `www.overlapx.com` has its
own `listen 443 ssl` server block (same certificate) that does nothing but
`return 301 https://overlapx.com$request_uri;`, and the port-80 block sends
www straight there too. Never put both names back in one `server_name` that
serves the app: Google then sees two copies of the site, and on 2026-10-26 it
had dropped the real home page in favour of www. Every page also emits a
`<link rel="canonical">` (root `layout.tsx`, `alternates.canonical`).

Two more pieces keep the agency pages fast for visitors far from the box
(added 2026-10-07; a round trip from India is ~340 ms, so every extra
connection and every revalidation is visible):

```nginx
# HTTP/2, so all assets share one connection instead of queueing behind six.
listen 443 ssl http2;

# Portfolio media and logos are plain files: serve them from disk with a long
# cache instead of streaming them through Node. Next sends public/ files with
# max-age=0, so every repeat visit revalidated each one.
location ~ ^/(work-media|work/posters|clients)/ {
    root /srv/overlapx/apps/web/public;
    try_files $uri @app;
    add_header Cache-Control "public, max-age=2592000";
}

location @app {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

- nginx (`www-data`) must be able to traverse into the checkout:
  `chmod o+x /srv/overlapx`. Traverse only, so the directory still cannot be
  listed and `.env` stays `600`.
- **A replaced video, poster or logo must get a new filename.** Browsers (and
  any CDN in front) keep the old copy for 30 days otherwise.

Since 2026-10-07 the domain sits behind Cloudflare (free plan; nameservers
moved from Hostinger). Site records are Proxied, mail records are DNS only,
and the SSL mode must stay **Full (strict)**: "Flexible" loops against the
HTTP to HTTPS redirect above. Cloudflare caches the static files and media by
their `Cache-Control`, and a Cache Rule also caches the agency pages' HTML for
a day (see "Redeploying" for the list and the purge). Let's Encrypt renewal still works
through the proxy (`certbot renew --dry-run` verified).

Apply changes with `nginx -t && systemctl reload nginx` — `-t` validates the
config first, so a typo can't take the site down.

### Firewall

Only 80/443 should be public. Port 3000 must not be reachable from outside, or
the app is served over plain HTTP bypassing TLS:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

### Redeploying

```bash
sudo bash /srv/overlapx/scripts/deploy.sh
```

Since 2026-12-08 this one script pulls, installs, builds into
`apps/web/.next-new` while the live site keeps serving, carries the previous
build's `/_next/static` files (up to 14 days old) into the new build so tabs
opened before the deploy keep working, swaps the directories, restarts,
purges Cloudflare and waits for `/api/health`, rolling the web build back if
it never comes up. A failed build changes nothing live. After a schema change,
run `prisma db push` and `node scripts/enable-rls.mjs` (packages/db) before
it. The manual chain below is what it replaces; keep it only as a fallback:

```bash
cd /srv/overlapx
sudo -u overlapx git pull
sudo -u overlapx pnpm install --frozen-lockfile
sudo -u overlapx pnpm -r build && sudo systemctl restart overlapx && sudo bash scripts/purge-edge-cache.sh
```

**Always purge after a restart.** Cloudflare caches the agency pages' HTML for a
day (a Cache Rule on the zone: `/`, `/work`, `/work/*`, `/about`, `/pricing`,
`/contact`, `/deck`, `/launch-videos`, `/crypto-video-production`,
`/ai-video-production`, `/token-launch-video`, `/mainnet-launch-video`,
`/product-hunt-launch-video`, `/guides`, `/guides/*`, `/free-video-idea`; add every
new public page to it, or it is served uncached at ~0.5 s TTFB; clean URLs only, never requests carrying the `RSC` or
`Next-Router-Prefetch` header). A rebuild deletes the old `/_next/static`
chunks, so cached HTML from before the deploy would point at missing files.
`scripts/purge-edge-cache.sh` purges the whole zone (purge-by-URL reports
success but leaves these pages cached); its token lives only in
`/root/.cloudflare-overlapx-token` (root-only, Zone Read + Cache Rules Edit +
Cache Purge, overlapx.com only). Without the token file the purge fails loudly
and the deploy must not be called done.

Keep the `&&`. A failed build leaves `apps/web/.next` half written, and
restarting onto it takes the site down (2026-10-26: about 6 minutes of 502s).
If the build fails, roll back with `git checkout <last good sha>`, reinstall,
rebuild, and restart only once that build succeeds.

Seven things that have each cost a debugging session:

- **`git` as root in a repo owned by `overlapx` fails** with `detected dubious
  ownership` — and only that step fails, so the build and restart still run and
  the deploy *looks* successful while shipping the old commit. Fix once with
  `git config --global --add safe.directory /srv/overlapx`, and confirm with
  `git log --oneline -1` before building.
- **Changing a `NEXT_PUBLIC_*` value requires a rebuild, not a restart.** Those
  are compiled into the browser bundle; a restart re-serves the old one. Only
  server-side vars (`ADMIN_PASSWORD`, `DATABASE_URL`, API keys) take effect on
  restart alone.
- **Watch the build log for `[next.config] … not set at build time`.** It means
  the build could not read the root `.env`, and the client bundle will ship with
  Google sign-in dead while the server still looks correctly configured.
- **Files owned by root break the build** with `EACCES ... unlink` inside
  `packages/db/src/generated/` (`prisma generate` cannot replace them). It
  happens after any build or `git pull` run as root instead of `sudo -u
  overlapx`. Fix: `chown -R overlapx:overlapx /srv/overlapx`, then rebuild.
  Hit on the 2026-10-01 deploy; the live site was unaffected because the
  failed build never reached the restart.
- **Wait ~5s after `systemctl restart` before testing.** nginx has no upstream
  until Node finishes booting and returns 502 in the meantime — which looks
  exactly like a crash but isn't. `journalctl -u overlapx -n 30` distinguishes
  them: a real crash shows a non-zero `NRestarts`.
- **The per-IP analysis cap needs nginx to pass the real client IP.** The app
  reads `X-Real-IP`, which nginx sets from `$remote_addr` after its realip
  module swaps in `CF-Connecting-IP` for connections from Cloudflare's ranges
  (`/etc/nginx/conf.d/cloudflare-realip.conf`, generated from
  https://www.cloudflare.com/ips-v4 and ips-v6, plus
  `proxy_set_header X-Real-IP $remote_addr;` in both proxy locations). If
  Cloudflare publishes new ranges, regenerate that file; until then requests
  from the new ranges are counted under Cloudflare's IP rather than the user's.
- **`Could not find the Next.js package (next/package.json)`** with
  `Filesystem root used for resolution: /srv/overlapx/apps/web`. Next 16.4 stops
  its monorepo-root search at `$HOME`, and the `overlapx` user's home is
  `/srv/overlapx` itself. `next.config.mjs` pins `turbopack.root` to the repo
  root for this reason; do not remove it. The same build passes in any other
  directory, so it only shows up on the VPS.

## Required environment variables

Set these in the platform's env settings (not a committed file). See
`.env.example` for the full list and inline notes; the deploy-critical ones:

| Var | Notes |
|-----|-------|
| `DATABASE_URL` | Supabase **pooled** connection (port 6543) — app queries |
| `DIRECT_URL` | Supabase **direct** connection (port 5432) — migrations + pg-boss |
| `NEXT_PUBLIC_SUPABASE_URL` | enables Google sign-in (public) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | enables Google sign-in (public) |
| `NEXT_PUBLIC_APP_URL` | the deployed origin, e.g. `https://overlapx.com` |
| `TWITTER_PROVIDER=twitterapi` + `TWITTERAPI_IO_KEY` | live X data |
| `LLM_PROVIDER=openai` + `OPENAI_API_KEY` | live analysis |
| `ADMIN_PASSWORD` | optional; leave empty to keep the admin panel disabled |
| `APP_SECRET` | server-only random hex; signs admin sessions and keys the client-IP hashes |
| `MAX_DAILY_SPEND_USD`, `MAX_ANALYSES_PER_*` | cost/abuse caps |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_ADMIN_CHAT_ID` | **private** bot that DMs *you* when a lead lands; never shown to users |
| `NEXT_PUBLIC_CONTACT_TELEGRAM`, `NEXT_PUBLIC_CONTACT_X` | your handles, shown on finished reports |

### Agency video files (Unit 54)

Portfolio videos live in `apps/web/public/work-media/`, which is **gitignored**
(too large for git), so `git pull` does not bring them. Sync them from the Mac
**before** `pnpm -r build` on the server (Next only serves `public/` files that
exist at build time):

```bash
rsync -av apps/web/public/work-media/ racknerd:/srv/overlapx/apps/web/public/work-media/
ssh racknerd chown -R overlapx:overlapx /srv/overlapx/apps/web/public/work-media
```

Moving them to a video host later needs no code change: upload the same
filenames and set `NEXT_PUBLIC_WORK_MEDIA_BASE` to its URL, then rebuild.

## Post-deploy checklist

0. **Google OAuth consent screen (once, after Unit 54 ships):** set the
   application home page to `https://overlapx.com/creator-fit`. The root is the
   agency site now and no longer describes the sign-in app, which Google's
   brand verification checks. Privacy/terms URLs and the Supabase redirect
   allowlist are unchanged.

1. **Supabase → Auth → URL Configuration:** add `NEXT_PUBLIC_APP_URL` as a Site
   URL and add `<app-url>/auth/callback` to the redirect allowlist. Google
   sign-in fails without this.
2. **Google provider** must be enabled in the Supabase dashboard (Google Cloud
   OAuth client configured).
3. **Schema:** this project has **no migration history** — `packages/db/prisma/`
   contains only `schema.prisma`, and every schema change so far was applied
   with `prisma db push`. `prisma migrate deploy` would be a no-op, so use:

   ```bash
   pnpm --filter @kol-fit/db exec prisma db push
   ```

   against `DIRECT_URL` when the schema changed. (The `db:deploy` script in
   `packages/db/package.json` exists but is unused until a baseline migration
   is generated.)

   **Then, every time a push adds a table, turn on row-level security:**

   ```bash
   cd packages/db && node scripts/enable-rls.mjs     # --check to report only
   ```

   Supabase serves the `public` schema over its REST API, and the anon key in
   every browser is granted SELECT on new tables there. Until 2026-11-21 no
   table had RLS, so that key could read `User`, `Lead` and the rest. RLS with
   no policies blocks those roles; the app is unaffected because Prisma
   connects as the table owner (`postgres`, BYPASSRLS) and no code reads
   tables through supabase-js.
4. **Fresh production data:** done at go-live (2026-07); the database now holds
   real users, analyses and leads. Never purge it.

## Local development

Deployment is one process; local dev stays two terminals:

```
pnpm dev:web      # Next.js on :3000
pnpm dev:worker   # pg-boss worker
```

`pnpm start` (the production command) also works locally for smoke-testing the
one-container setup — it loads `.env` and runs both processes together.
