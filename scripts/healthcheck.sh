#!/usr/bin/env bash
# On-box uptime check (installed as a systemd timer, see ops/README.md). Every
# few minutes it asks the app's /api/health directly on 127.0.0.1:3000 and DMs the operator
# on Telegram when the state CHANGES (down, then recovered), never on every
# run. It cannot report the whole VPS being down; an external monitor such as
# UptimeRobot on https://overlapx.com/api/health covers that.
set -uo pipefail

ENV_FILE=/srv/overlapx/.env
STATE=/var/lib/overlapx-health.state
URL=http://127.0.0.1:3000/api/health

token=$(grep -E '^TELEGRAM_BOT_TOKEN=' "$ENV_FILE" | cut -d= -f2- | tr -d "\"' ")
chat=$(grep -E '^TELEGRAM_ADMIN_CHAT_ID=' "$ENV_FILE" | cut -d= -f2- | tr -d "\"' ")

check() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$URL" 2>/dev/null; }
code=$(check)
# One failed probe may just be a deploy restart: confirm a minute later
# before calling it down, so restarts never page anyone.
if [ "$code" != "200" ]; then sleep 60; code=$(check); fi
if [ "$code" = "200" ]; then now=up; else now=down; fi
before=$(cat "$STATE" 2>/dev/null || echo up)
echo "$now" > "$STATE"

if [ "$now" != "$before" ] && [ -n "$token" ] && [ -n "$chat" ]; then
  if [ "$now" = down ]; then
    msg="🚨 overlapx.com health check FAILED (HTTP $code). Check: journalctl -u overlapx -n 100"
  else
    msg="✅ overlapx.com is healthy again."
  fi
  curl -s -m 10 -X POST "https://api.telegram.org/bot$token/sendMessage" \
    --data-urlencode "chat_id=$chat" --data-urlencode "text=$msg" >/dev/null || true
fi
