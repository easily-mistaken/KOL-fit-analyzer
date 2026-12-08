#!/usr/bin/env bash
# Nightly off-box backup to Cloudflare R2 (bucket overlapx-backups), run as
# root by overlapx-backup.timer (see ops/README.md).
#
#   db/overlapx-<UTC date>.dump   pg_dump of the app's `public` schema, custom
#                                 format; ProviderCache rows are skipped (a
#                                 rebuildable cache). Kept 30 days.
#   work-media/                   mirror of the gitignored portfolio videos.
#
# Credentials: /root/.r2-overlapx.env (R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
# R2_ENDPOINT, R2_BUCKET), a token limited to this one bucket and to the VPS IP.
# The database URL comes from /srv/overlapx/.env. On any failure the operator
# gets a Telegram message.
#
# Restore: see ops/README.md ("Restoring from a backup").
set -euo pipefail

APP_ENV=/srv/overlapx/.env
R2_ENV=/root/.r2-overlapx.env
PG_DUMP=/usr/lib/postgresql/17/bin/pg_dump
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

envval() { grep -E "^$1=" "$APP_ENV" | tail -1 | cut -d= -f2- | sed -e 's/^["'"'"']//' -e 's/["'"'"']$//'; }

notify_fail() {
  local token chat key from to msg
  msg="⚠️ overlapx.com nightly backup FAILED at step: $1. Check: journalctl -u overlapx-backup -n 50"
  token=$(envval TELEGRAM_BOT_TOKEN || true)
  chat=$(envval TELEGRAM_ADMIN_CHAT_ID || true)
  if [ -n "$token" ] && [ -n "$chat" ]; then
    curl -s -m 10 -X POST "https://api.telegram.org/bot$token/sendMessage" \
      --data-urlencode "chat_id=$chat" --data-urlencode "text=$msg" >/dev/null || true
  fi
  # Email too (Resend), so a dead Telegram bot cannot hide a failed backup.
  key=$(envval RESEND_API_KEY || true)
  from=$(envval EMAIL_FROM || true)
  to=$(envval OPERATOR_EMAIL || true); to=${to:-tanmay@overlapx.com}
  if [ -n "$key" ] && [ -n "$from" ]; then
    python3 -c 'import json,sys; print(json.dumps({"from":sys.argv[1],"to":[sys.argv[2]],"subject":"overlapx.com backup FAILED","text":sys.argv[3]}))' "$from" "$to" "$msg" |
      curl -s -m 15 -o /dev/null -X POST https://api.resend.com/emails \
        -H "Authorization: Bearer $key" -H "Content-Type: application/json" --data-binary @- || true
  fi
}
step=setup
trap 'notify_fail "$step"' ERR

# shellcheck disable=SC1090
source "$R2_ENV"
export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT"
export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
# R2 has no object versions: rclone 1.60's post-upload HEAD ?versionId=...
# gets a 501, which fails every first attempt. Skip that HEAD.
export RCLONE_CONFIG_R2_NO_HEAD=true

DB_URL=$(envval DIRECT_URL)
[ -n "$DB_URL" ] || DB_URL=$(envval DATABASE_URL)

step=pg_dump
stamp=$(date -u +%F)
dump="$WORK/overlapx-$stamp.dump"
"$PG_DUMP" --format=custom --no-owner --no-privileges --schema=public \
  --exclude-table-data='public."ProviderCache"' \
  --dbname="$DB_URL" --file="$dump"
[ -s "$dump" ]

step=verify-dump
# A dump that pg_restore cannot read is no backup: check its table of contents.
/usr/lib/postgresql/17/bin/pg_restore --list "$dump" | grep -Eq 'TABLE DATA public "?AnalysisRequest'

step=upload-db
rclone copyto "$dump" "r2:$R2_BUCKET/db/overlapx-$stamp.dump" --s3-no-check-bucket

step=upload-media
rclone sync /srv/overlapx/apps/web/public/work-media "r2:$R2_BUCKET/work-media" --s3-no-check-bucket

step=prune
rclone delete "r2:$R2_BUCKET/db" --min-age 30d --s3-no-check-bucket

echo "backup ok: db $(du -h "$dump" | cut -f1), work-media synced, $stamp"
