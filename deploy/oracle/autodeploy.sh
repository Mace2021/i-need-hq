#!/usr/bin/env bash
# I Need HQ — automatic updates. Runs every minute (ihq-autodeploy.timer) or by hand: sudo ihq-autodeploy
# When main on GitHub has a new commit: download it, run the security tests, back up, swap in, restart,
# health-check — and roll back to the previous version on its own if the new one doesn't come up.
set -euo pipefail
main() {
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
exec 9>/run/ihq-deploy.lock; flock -n 9 || exit 0

REPO="git@github.com:Mace2021/i-need-hq.git"
APP=/opt/i-need-hq; BUILD=/opt/i-need-hq.build; PREV=/opt/i-need-hq.prev
ETC=/etc/i-need-hq; DONE=$ETC/deployed; BAD=$ETC/failed
export GIT_SSH_COMMAND="ssh -i $ETC/deploy_key -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10"
export NODE_OPTIONS=--dns-result-order=ipv4first
log() { echo "$*"; [ -t 1 ] && logger -t ihq-autodeploy "$*" || true; }   # under systemd, stdout already goes to the journal

NEW=""
for try in 1 2 3; do   # GitHub's SSH occasionally drops a connection — retry quickly instead of waiting a minute
  NEW=$(git ls-remote "$REPO" refs/heads/main 2>/tmp/ihq-lsremote.err | cut -f1) || true
  [ -n "$NEW" ] && break; sleep 4
done
if [ -z "$NEW" ]; then
  n=$(( $(cat /run/ihq-gh-fail 2>/dev/null || echo 0) + 1 )); echo $n > /run/ihq-gh-fail
  [ $((n % 15)) = 0 ] && log "Can't reach GitHub for ${n} minutes: $(tail -1 /tmp/ihq-lsremote.err)"
else rm -f /run/ihq-gh-fail; fi
[ -n "$NEW" ] || { [ "${1:-}" = "-v" ] && echo "Can't reach GitHub with the deploy key (is it added?)"; exit 0; }
[ "$NEW" = "$(cat "$DONE" 2>/dev/null)" ] && { [ "${1:-}" = "-v" ] && echo "Already up to date (${NEW:0:7})"; exit 0; }
[ "$NEW" = "$(cat "$BAD" 2>/dev/null)" ] && [ "${1:-}" != "--retry" ] && exit 0   # don't retry a broken commit every minute

log "New version ${NEW:0:7} — building"
rm -rf "$BUILD"
git clone -q --depth 1 "$REPO" "$BUILD"
[ "$(git -C "$BUILD" rev-parse HEAD)" = "$NEW" ] || NEW=$(git -C "$BUILD" rev-parse HEAD)
cd "$BUILD"
npm ci --ignore-scripts --no-audit --no-fund --loglevel=error
chown -R ihq:ihq "$BUILD"
if ! timeout 300 runuser -u ihq -- env HOME=/tmp npm test >/tmp/ihq-test.log 2>&1; then
  echo "$NEW" > "$BAD"; chown -R root:root "$BUILD"
  log "Version ${NEW:0:7} FAILED its tests — not deployed. Site keeps running the current version. Details: /tmp/ihq-test.log"
  exit 1
fi
echo "${NEW:0:7}" > "$BUILD/VERSION"; rm -rf "$BUILD/.git"; chown -R root:root "$BUILD"; chmod -R go-w "$BUILD"

/usr/local/bin/ihq-backup
rm -rf "$PREV"; [ -d "$APP" ] && mv "$APP" "$PREV"
mv "$BUILD" "$APP"
systemctl restart i-need-hq
for i in $(seq 1 20); do curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break; sleep 1; done
if curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1; then
  echo "$NEW" > "$DONE"; rm -f "$BAD"
  log "Deployed ${NEW:0:7} ✅"
  install -m 755 "$APP/deploy/oracle/autodeploy.sh" /usr/local/bin/ihq-autodeploy   # keep this updater itself current
  # Server-setup files changed? (Caddy, systemd, tools) — those need: sudo bash /opt/i-need-hq/deploy/oracle/setup.sh
  if [ -d "$PREV" ] && ! cmp -s "$PREV/deploy/oracle/setup.sh" "$APP/deploy/oracle/setup.sh"; then
    log "Note: setup.sh changed in this version — re-running it to apply server settings"
    IHQ_SRC="$APP" IHQ_SHA="$NEW" bash "$APP/deploy/oracle/setup.sh" ineedhq.com >/tmp/ihq-setup.log 2>&1 || log "setup.sh re-run failed — see /tmp/ihq-setup.log"
  fi
else
  log "Version ${NEW:0:7} didn't start — rolling back"
  echo "$NEW" > "$BAD"
  rm -rf "$APP.broken"; mv "$APP" "$APP.broken"; mv "$PREV" "$APP"
  systemctl restart i-need-hq
  exit 1
fi
}
main "$@"   # whole script is read before it runs, so a deploy can safely replace this file
