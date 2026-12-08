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

envval() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -e 's/^["'"'"']//' -e 's/["'"'"']$//'; }
token=$(envval TELEGRAM_BOT_TOKEN)
chat=$(envval TELEGRAM_ADMIN_CHAT_ID)
# Email too (Resend), so a dead Telegram bot can never silence the alert.
resend_key=$(envval RESEND_API_KEY)
mail_from=$(envval EMAIL_FROM)
mail_to=$(envval OPERATOR_EMAIL); mail_to=${mail_to:-tanmay@overlapx.com}
send_email() {
  [ -n "$resend_key" ] && [ -n "$mail_from" ] || return 0
  python3 -c 'import json,sys; print(json.dumps({"from":sys.argv[1],"to":[sys.argv[2]],"subject":sys.argv[3],"text":sys.argv[4]}))' \
    "$mail_from" "$mail_to" "$1" "$2" |
    curl -s -m 15 -o /dev/null -X POST https://api.resend.com/emails \
      -H "Authorization: Bearer $resend_key" -H "Content-Type: application/json" --data-binary @- || true
}

check() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$URL" 2>/dev/null; }
code=$(check)
# One failed probe may just be a deploy restart: confirm a minute later
# before calling it down, so restarts never page anyone.
if [ "$code" != "200" ]; then sleep 60; code=$(check); fi
if [ "$code" = "200" ]; then now=up; else now=down; fi
before=$(cat "$STATE" 2>/dev/null || echo up)
echo "$now" > "$STATE"

if [ "$now" != "$before" ]; then
  if [ "$now" = down ]; then
    msg="🚨 overlapx.com health check FAILED (HTTP $code). Check: journalctl -u overlapx -n 100"
    subject="overlapx.com is DOWN"
  else
    msg="✅ overlapx.com is healthy again."
    subject="overlapx.com is back up"
  fi
  if [ -n "$token" ] && [ -n "$chat" ]; then
    curl -s -m 10 -X POST "https://api.telegram.org/bot$token/sendMessage" \
      --data-urlencode "chat_id=$chat" --data-urlencode "text=$msg" >/dev/null || true
  fi
  send_email "$subject" "$msg"
fi
