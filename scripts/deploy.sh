#!/usr/bin/env bash
# Production deploy, run as root on the VPS:  bash /srv/overlapx/scripts/deploy.sh
#
# Why not build in place: `next build` rewrites apps/web/.next under the
# running server, so for the length of the build pages can point at chunks
# that no longer exist, and a visitor with a tab open from before the deploy
# gets a ChunkLoadError on their next click (it broke a Google sign-in on
# 2026-12-08). Instead:
#   1. build into apps/web/.next-new (next.config.mjs reads NEXT_DIST_DIR);
#      the live server keeps serving the old build untouched meanwhile;
#   2. carry the previous build's /_next/static files into the new one (those
#      younger than 14 days), so tabs opened before the deploy keep working;
#   3. swap the directories, restart, purge Cloudflare, and wait for
#      /api/health; if it never comes up, swap the old build back.
set -euo pipefail
cd /srv/overlapx
WEB=apps/web

echo "== pull"
sudo -u overlapx git pull -q
echo "== install"
sudo -u overlapx pnpm install --frozen-lockfile >/tmp/deploy-install.log 2>&1
echo "== build (into .next-new, live site untouched)"
rm -rf "$WEB/.next-new"
if ! sudo -u overlapx env NEXT_DIST_DIR=.next-new pnpm -r build >/tmp/deploy-build.log 2>&1; then
  echo "BUILD FAILED: nothing was changed on the live site. See /tmp/deploy-build.log"; tail -20 /tmp/deploy-build.log; exit 1
fi
[ -f "$WEB/.next-new/BUILD_ID" ] || { echo "BUILD FAILED: no BUILD_ID in .next-new"; exit 1; }

echo "== carry recent static files from the previous build"
if [ -d "$WEB/.next/static" ]; then
  find "$WEB/.next/static" -type f -mtime +14 -delete
  sudo -u overlapx rsync -a --ignore-existing "$WEB/.next/static/" "$WEB/.next-new/static/"
fi

echo "== swap and restart"
rm -rf "$WEB/.next-old"
[ -d "$WEB/.next" ] && mv "$WEB/.next" "$WEB/.next-old"
mv "$WEB/.next-new" "$WEB/.next"
systemctl restart overlapx
bash scripts/purge-edge-cache.sh

for _ in $(seq 1 45); do
  if curl -sf -o /dev/null -m 5 http://127.0.0.1:3000/api/health; then
    echo "DEPLOYED $(git rev-parse --short HEAD)"; exit 0
  fi
  sleep 2
done

echo "HEALTH CHECK FAILED after restart: rolling the web build back"
if [ -d "$WEB/.next-old" ]; then
  rm -rf "$WEB/.next-failed"; mv "$WEB/.next" "$WEB/.next-failed"; mv "$WEB/.next-old" "$WEB/.next"
  systemctl restart overlapx; bash scripts/purge-edge-cache.sh
fi
exit 1
