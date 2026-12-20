#!/usr/bin/env bash
# Pull the latest code from GitHub and restart I Need HQ.   sudo bash /opt/i-need-hq/deploy/oracle/update.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
export GIT_SSH_COMMAND="ssh -i /etc/i-need-hq/deploy_key -o IdentitiesOnly=yes"
cd /opt/i-need-hq
/usr/local/bin/ihq-backup
git pull -q --ff-only
npm ci --omit=dev --ignore-scripts --silent
chmod -R go-w /opt/i-need-hq
systemctl restart i-need-hq
sleep 2
curl -fsS http://127.0.0.1:3000/healthz >/dev/null && echo "Updated and running ✅ ($(git log -1 --format='%h %s'))" || { echo "Not running — sudo journalctl -u i-need-hq -n 50"; exit 1; }
