# Server config (copies of what runs on the VPS)

These are the live files from the RackNerd VPS (`ssh racknerd`), kept here so
the server can be rebuilt from the repo if it is ever lost. They hold no
secrets: the TLS key, `/srv/overlapx/.env` and the Cloudflare token stay on the
box only (keep a copy of the last two in a password manager).

| File here | Lives on the VPS at |
|---|---|
| `nginx/overlapx.conf` | `/etc/nginx/sites-available/overlapx` (symlinked into `sites-enabled`) |
| `nginx/cloudflare-realip.conf` | `/etc/nginx/conf.d/cloudflare-realip.conf` |
| `systemd/overlapx.service` | `/etc/systemd/system/overlapx.service` |
| `systemd/overlapx-health.service`, `.timer` | `/etc/systemd/system/` (runs `scripts/healthcheck.sh` every 5 min) |
| `systemd/overlapx-backup.service`, `.timer` | `/etc/systemd/system/` (runs `scripts/backup.sh` nightly at 03:30 UTC) |
| `journald/overlapx-size.conf` | `/etc/systemd/journald.conf.d/overlapx-size.conf` |

If you change one on the server, copy it back here in the same commit.

## Rebuilding the server from scratch

1. Ubuntu 24.04, 2 GB RAM or more, with a swap file (1 GB at least: `next build` peaks near 2 GB).
2. Follow `DEPLOY.md` for Node, pnpm, the `overlapx` user, the clone into `/srv/overlapx` and the `.env` (restore it from your password manager).
3. Copy the files above into place, then `nginx -t && systemctl reload nginx`, `systemctl daemon-reload`, `systemctl enable --now overlapx overlapx-health.timer`, `systemctl restart systemd-journald`.
4. TLS: `certbot --nginx -d overlapx.com -d www.overlapx.com`.
5. Portfolio videos are gitignored: rsync `apps/web/public/work-media/` back from the Mac (or the backup) as in `DEPLOY.md`.
6. Build and start: `pnpm install --frozen-lockfile && pnpm -r build && systemctl restart overlapx && bash scripts/purge-edge-cache.sh`.
7. Point Cloudflare's DNS A record at the new IP.

## Health

- `https://overlapx.com/api/health` answers 200 when the app and the database are up, 503 otherwise. Point an external monitor (UptimeRobot) at it: that is the only thing that notices the whole VPS being down.
- `overlapx-health.timer` checks the same route from the box every 5 minutes and DMs the operator bot on Telegram when it goes down and when it recovers.

## Backups (Cloudflare R2)

`overlapx-backup.timer` runs `scripts/backup.sh` every night at 03:30 UTC:

- `db/overlapx-<date>.dump`: `pg_dump` (17, custom format) of the `public` schema, without the rebuildable `ProviderCache` rows; checked with `pg_restore --list` before upload; kept 30 days.
- `work-media/`: a mirror of the gitignored portfolio videos.

It needs `postgresql-client-17` (PGDG apt repo) and `rclone`, and `/root/.r2-overlapx.env` (mode 600) with `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`, `R2_BUCKET`. That key is a Cloudflare R2 account token named `overlapx-vps-backups`: Object Read & Write on the `overlapx-backups` bucket only, usable only from the VPS IP. A failed run DMs the operator on Telegram. The Supabase project is on the free plan, which keeps no restorable backups of its own, so these are the only copies.

### Restoring from a backup

```bash
# on any machine with rclone and pg_restore 17, using the same R2 key
rclone copyto r2:overlapx-backups/db/overlapx-YYYY-MM-DD.dump ./restore.dump
pg_restore --clean --if-exists --no-owner --no-privileges --schema=public \
  --dbname="$DIRECT_URL" ./restore.dump      # into an EMPTY or disposable DB first
rclone sync r2:overlapx-backups/work-media /srv/overlapx/apps/web/public/work-media
```

Restore into a scratch database and check it before ever pointing it at production. Sign-in identities live in Supabase's `auth` schema (not in the dump): users simply sign in with Google again and their `User` row reconnects by id.
