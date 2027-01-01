#!/usr/bin/env bash
# I Need HQ — one-command server setup for an Oracle Cloud (or any Ubuntu 22.04/24.04) VM.
#   curl -fsSL <raw url>/deploy/oracle/setup.sh | sudo bash -s -- ineedhq.com
# Safe to re-run: it never regenerates existing secrets (that would make the data unreadable).
set -euo pipefail

DOMAIN="${1:-ineedhq.com}"
REPO="git@github.com:Mace2021/i-need-hq.git"
APP=/opt/i-need-hq
DATA=/var/lib/i-need-hq
ENVF=/etc/i-need-hq.env
KEYF=/etc/i-need-hq/deploy_key
say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }

say "System updates, firewall and security tools"
export DEBIAN_FRONTEND=noninteractive
# Oracle VCNs created here are IPv4-only: make apt (and curl) never try IPv6 mirrors.
echo 'Acquire::ForceIPv4 "true";' > /etc/apt/apt.conf.d/99force-ipv4
printf 'net.ipv6.conf.all.disable_ipv6=1\nnet.ipv6.conf.default.disable_ipv6=1\n' > /etc/sysctl.d/99-ipv4-only.conf && sysctl -q -p /etc/sysctl.d/99-ipv4-only.conf
export NODE_OPTIONS=--dns-result-order=ipv4first
grep -q "^precedence ::ffff:0:0/96" /etc/gai.conf 2>/dev/null || echo "precedence ::ffff:0:0/96  100" >> /etc/gai.conf
apt-get update -qq
apt-get -y -qq upgrade
apt-get -y -qq --no-install-recommends install curl git ca-certificates gnupg openssl fail2ban unattended-upgrades iptables-persistent debian-keyring debian-archive-keyring apt-transport-https >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades
systemctl enable --now fail2ban >/dev/null
# Oracle's Ubuntu images block everything except SSH in iptables; open only web ports 80/443.
for p in 80 443; do
  iptables -C INPUT -p tcp --dport $p -m state --state NEW -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport $p -m state --state NEW -j ACCEPT
done
netfilter-persistent save >/dev/null

say "Node.js 22 and Caddy (automatic HTTPS)"
if ! node -v 2>/dev/null | grep -q '^v22'; then curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null; apt-get -y -qq install nodejs >/dev/null; fi
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get -y -qq install caddy >/dev/null
fi

say "App user and folders"
id ihq >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin ihq
install -d -m 700 -o ihq -g ihq "$DATA"
install -d -m 700 /etc/i-need-hq

# Read-only GitHub deploy key: lets this server pull updates by itself (see ihq-autodeploy below).
if [ ! -f "$KEYF" ]; then ssh-keygen -q -t ed25519 -N '' -C "ihq-server-readonly" -f "$KEYF"; fi
export GIT_SSH_COMMAND="ssh -i $KEYF -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10"

if [ -n "${IHQ_SRC:-}" ] && [ -d "$IHQ_SRC" ]; then
  say "Install the app from the uploaded copy"
  if [ "$(readlink -f "$IHQ_SRC")" != "$APP" ]; then rm -rf "$APP.new" && cp -a "$IHQ_SRC" "$APP.new" && rm -rf "$APP" && mv "$APP.new" "$APP"; fi
  [ -n "${IHQ_SHA:-}" ] && echo "$IHQ_SHA" > /etc/i-need-hq/deployed
else
  if ! git ls-remote "$REPO" >/dev/null 2>&1; then
    echo; echo "Add this key to GitHub → Mace2021/i-need-hq → Settings → Deploy keys (read-only):"; echo
    cat "$KEYF.pub"; echo; echo "Then run this same command again."; exit 2
  fi
  say "Download the app"
  if [ -d "$APP/.git" ]; then git -C "$APP" pull -q --ff-only; else rm -rf "$APP"; git clone -q --depth 1 "$REPO" "$APP"; fi
fi
cd "$APP" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
chown -R root:root "$APP"; chmod -R go-w "$APP"

say "Secrets (generated here, only once)"
if [ ! -f "$ENVF" ]; then
  umask 077
  cat > "$ENVF" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
APP_URL=https://$DOMAIN
DATA_DIR=$DATA
TRUST_PROXY=1
DATA_KEY=$(openssl rand -hex 32)
APP_SECRET=$(openssl rand -hex 32)
BILLING_MODE=stripe
TRIAL_SEATS=5
REQUIRE_MFA_FOR_ADMINS=0
# Email (fill in, then: sudo systemctl restart i-need-hq)
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
MAIL_FROM="I Need HQ <help@$DOMAIN>"
STRIPE_SECRET_KEY=
STRIPE_PRICE_ID=
STRIPE_WEBHOOK_SECRET=
EOF
  chown root:ihq "$ENVF"; chmod 640 "$ENVF"
  FIRST_RUN=1
fi

say "Service (auto-start, auto-restart, locked down)"
cat > /etc/systemd/system/i-need-hq.service <<EOF
[Unit]
Description=I Need HQ
After=network-online.target
Wants=network-online.target
[Service]
User=ihq
Group=ihq
WorkingDirectory=$APP
EnvironmentFile=$ENVF
ExecStart=/usr/bin/node server/server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
ReadWritePaths=$DATA
CapabilityBoundingSet=
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable i-need-hq >/dev/null
systemctl restart i-need-hq

say "HTTPS proxy for $DOMAIN"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN, www.$DOMAIN {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
	log {
		output file /var/log/caddy/access.log {
			roll_size 10MiB
			roll_keep 5
		}
	}
}
EOF
install -d -o caddy -g caddy /var/log/caddy
systemctl reload caddy || systemctl restart caddy

say "Nightly backups (data is already encrypted)"
cat > /usr/local/bin/ihq-backup <<'EOF'
#!/usr/bin/env bash
set -e
d=/var/backups/i-need-hq; install -d -m 700 "$d"
tar -C /var/lib -czf "$d/ihq-$(date +%F).tgz" i-need-hq
find "$d" -name 'ihq-*.tgz' -mtime +14 -delete
EOF
chmod 755 /usr/local/bin/ihq-backup
cat > /etc/systemd/system/ihq-backup.service <<'EOF'
[Unit]
Description=I Need HQ backup
[Service]
Type=oneshot
ExecStart=/usr/local/bin/ihq-backup
EOF
cat > /etc/systemd/system/ihq-backup.timer <<'EOF'
[Unit]
Description=Nightly I Need HQ backup
[Timer]
OnCalendar=*-*-* 03:17:00
Persistent=true
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload && systemctl enable --now ihq-backup.timer >/dev/null

say "Automatic updates from GitHub (checks every minute)"
install -m 755 "$APP/deploy/oracle/autodeploy.sh" /usr/local/bin/ihq-autodeploy
cat > /etc/systemd/system/ihq-autodeploy.service <<'EOF'
[Unit]
Description=I Need HQ automatic update
After=network-online.target
[Service]
Type=oneshot
SyslogIdentifier=ihq-autodeploy
ExecStart=/usr/local/bin/ihq-autodeploy
TimeoutStartSec=900
EOF
cat > /etc/systemd/system/ihq-autodeploy.timer <<'EOF'
[Unit]
Description=Check GitHub for I Need HQ updates every minute
[Timer]
OnBootSec=2min
OnUnitInactiveSec=60s
AccuracySec=5s
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload && systemctl enable --now ihq-autodeploy.timer >/dev/null

say "Operator tools: ihq-email, ihq-stripe, ihq-google, ihq-admin"
cat > /usr/local/bin/ihq-admin <<'EOF2'
#!/usr/bin/env bash
# Pause the app while host data changes, so nothing is overwritten.
set -e
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
run() { runuser -u ihq -- node --env-file=/etc/i-need-hq.env /opt/i-need-hq/server/admin.js "$@"; }
case "${1:-}" in
  test-email|hosts|visits) run "$@" ;;
  extend-trial|seats|activate) systemctl stop i-need-hq; trap 'systemctl start i-need-hq' EXIT; run "$@" ;;
  *) run help ;;
esac
EOF2
chmod 755 /usr/local/bin/ihq-admin
cat > /usr/local/bin/ihq-email <<'EOF2'
#!/usr/bin/env bash
# Set the SMTP account I Need HQ sends email with. The password is typed hidden and stored only in /etc/i-need-hq.env.
set -e
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
echo "Email setup. Examples:  Resend: smtp.resend.com / user 'resend' / password = API key"
echo "                        Gmail:  smtp.gmail.com  / your Gmail / password = a Google App Password"
read -rp "SMTP host: " H; read -rp "SMTP port [587]: " P; P=${P:-587}
read -rp "SMTP username: " U; read -rsp "SMTP password or API key (hidden): " S; echo
read -rp "From [I Need HQ <help@ineedhq.com>]: " F; F=${F:-I Need HQ <help@ineedhq.com>}
python3 - "$H" "$P" "$U" "$S" "$F" <<'PY'
import sys, re
H, P, U, S, F = sys.argv[1:]
q = lambda v: '"' + v.replace('\\', '\\\\').replace('"', '\\"') + '"'
path = '/etc/i-need-hq.env'; lines = open(path).read().splitlines()
vals = {'SMTP_HOST': q(H), 'SMTP_PORT': q(P), 'SMTP_USER': q(U), 'SMTP_PASS': q(S), 'MAIL_FROM': q(F)}
out = [l for l in lines if l.split('=', 1)[0] not in vals] + [f'{k}={v}' for k, v in vals.items()]
open(path, 'w').write('\n'.join(out) + '\n')
PY
chmod 640 /etc/i-need-hq.env; chown root:ihq /etc/i-need-hq.env
systemctl restart i-need-hq
read -rp "Send a test email to: " T
[ -n "$T" ] && runuser -u ihq -- node --env-file=/etc/i-need-hq.env /opt/i-need-hq/server/admin.js test-email "$T"
EOF2
chmod 755 /usr/local/bin/ihq-email
cat > /usr/local/bin/ihq-stripe <<'EOF3'
#!/usr/bin/env bash
# Connect Stripe payments. Keys are typed hidden, checked with Stripe, and stored only in /etc/i-need-hq.env.
set -e
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
echo "Stripe setup. Copy these from your Stripe dashboard (Developers > API keys / Webhooks; Product catalog > I Need HQ Team)."
read -rsp "Secret key (sk_live_..., rk_live_..., or test key; hidden): " K; echo
read -rsp "Webhook signing secret (whsec_..., hidden): " W; echo
read -rp  "Monthly price ID (price_...): " PM
read -rp  "Yearly price ID (price_..., Enter to skip): " PYR
trim() { printf '%s' "$1" | tr -d '[:space:]'; }   # pasted values often carry spaces or line breaks
K=$(trim "$K"); W=$(trim "$W"); PM=$(trim "$PM"); PYR=$(trim "$PYR")
case "$K" in sk_live_*|sk_test_*|rk_live_*|rk_test_*) ;; *) echo "That isn't a Stripe secret key: it starts with \"${K:0:3}\" (${#K} characters). Copy the key that starts with sk_live_ or rk_live_."; exit 1;; esac
case "$W" in whsec_*) ;; *) echo "The webhook signing secret should start with whsec_ (yours starts with \"${W:0:3}\")."; exit 1;; esac
# Ask Stripe about each price and show its own reason if it says no (the reply never contains the key).
chk() {
  local out code; out=$(curl -sS -4 -w '\n%{http_code}' -u "$K:" "https://api.stripe.com/v1/prices/$1" 2>&1); code=${out##*$'\n'}; out=${out%$'\n'*}
  [ "$code" = 200 ] && { echo "  ok: $1 ($(printf '%s' "$out" | python3 -c 'import sys,json; p=json.load(sys.stdin); r=p.get("recurring") or {}; print("%.2f %s per %s%s" % (p["unit_amount"]/100, p["currency"].upper(), r.get("interval","?"), "" if p.get("livemode") else ", TEST mode"))' 2>/dev/null))"; return 0; }
  echo "  Stripe said ($code) about $1: $(printf '%s' "$out" | python3 -c 'import sys,json; print(json.load(sys.stdin)["error"]["message"])' 2>/dev/null || printf '%s' "$out" | head -c 300)"; return 1
}
echo "Checking with Stripe..."
chk "$PM" || exit 1
[ -z "$PYR" ] || chk "$PYR" || exit 1
IHQ_K="$K" IHQ_W="$W" IHQ_PM="$PM" IHQ_PY="$PYR" python3 -c '
import os
q = lambda v: "\"" + v.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
path = "/etc/i-need-hq.env"; lines = open(path).read().splitlines()
vals = {"BILLING_MODE": q("stripe"), "STRIPE_SECRET_KEY": q(os.environ["IHQ_K"]), "STRIPE_WEBHOOK_SECRET": q(os.environ["IHQ_W"]),
        "STRIPE_PRICE_MONTHLY": q(os.environ["IHQ_PM"]), "STRIPE_PRICE_YEARLY": q(os.environ["IHQ_PY"])}
out = [l for l in lines if l.split("=", 1)[0] not in vals and not l.startswith("STRIPE_PRICE_ID=")] + [k + "=" + v for k, v in vals.items()]
open(path, "w").write("\n".join(out) + "\n")
'
chmod 640 /etc/i-need-hq.env; chown root:ihq /etc/i-need-hq.env
systemctl restart i-need-hq
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break; sleep 1; done
if curl -fsS http://127.0.0.1:3000/healthz >/dev/null; then echo "Stripe connected (${K:0:8}...). Owners can now subscribe under Billing."; else echo "App didn't restart. See: sudo journalctl -u i-need-hq -n 30"; fi
EOF3
chmod 755 /usr/local/bin/ihq-stripe

cat > /usr/local/bin/ihq-google <<'EOF4'
#!/usr/bin/env bash
# Connect "Continue with Google". The client secret is typed hidden and stored only in /etc/i-need-hq.env.
set -e
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
URL=$(grep -E '^APP_URL=' /etc/i-need-hq.env | cut -d= -f2- | tr -d '"' || true); URL=${URL:-https://ineedhq.com}
echo "Google sign-in setup. In Google Cloud Console > APIs & Services > Credentials, create an OAuth client ID (Web application)"
echo "with this Authorized redirect URI:  $URL/api/auth/google/callback"
read -rp  "Client ID (ends with .apps.googleusercontent.com): " CID
read -rsp "Client secret (hidden; Enter alone to turn Google sign-in off): " SEC; echo
trim() { printf '%s' "$1" | tr -d '[:space:]'; }
CID=$(trim "$CID"); SEC=$(trim "$SEC")
if [ -n "$SEC" ]; then case "$CID" in *.apps.googleusercontent.com) ;; *) echo "That doesn't look like a client ID (it should end with .apps.googleusercontent.com)."; exit 1;; esac; else CID=""; fi
IHQ_C="$CID" IHQ_S="$SEC" python3 -c '
import os
q = lambda v: "\"" + v.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
path = "/etc/i-need-hq.env"; lines = open(path).read().splitlines()
vals = {"GOOGLE_CLIENT_ID": q(os.environ["IHQ_C"]), "GOOGLE_CLIENT_SECRET": q(os.environ["IHQ_S"])}
open(path, "w").write("\n".join([l for l in lines if l.split("=", 1)[0] not in vals] + [k + "=" + v for k, v in vals.items()]) + "\n")
'
chmod 640 /etc/i-need-hq.env; chown root:ihq /etc/i-need-hq.env
systemctl restart i-need-hq
# give the app up to 30 seconds to come back before checking
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break; sleep 1; done
if [ -z "$SEC" ]; then echo "Google sign-in turned off."
elif curl -fsS http://127.0.0.1:3000/api/public/auth-options | grep -q '"google":true'; then echo "Google sign-in is on. The button now shows on the sign-in and Create host account pages."
else echo "App didn't come back as expected. See: sudo journalctl -u i-need-hq -n 30"; fi
EOF4
chmod 755 /usr/local/bin/ihq-google

sleep 2
say "Done"
curl -fsS http://127.0.0.1:3000/healthz >/dev/null && echo "App: running ✅" || { echo "App: NOT running — see: sudo journalctl -u i-need-hq -n 50"; exit 1; }
IP=$(curl -fsS -4 https://ifconfig.me 2>/dev/null || echo "<this server's public IP>")
echo "Point GoDaddy DNS:  A  @  →  $IP     and   A  www  →  $IP"
echo "HTTPS turns on automatically a few minutes after DNS points here."
[ "${FIRST_RUN:-0}" = 1 ] && echo "IMPORTANT: back up your encryption key now:  sudo grep DATA_KEY $ENVF   (store it in a password manager)"
echo "Set up email:      sudo ihq-email"
echo "Set up payments:   sudo ihq-stripe"
echo "Google sign-in:    sudo ihq-google"
echo "Manage hosts:      sudo ihq-admin hosts"
if git ls-remote "$REPO" >/dev/null 2>&1; then echo "Auto-update:       ON ✅ (pushes to main go live within ~2 minutes)"
else echo "Auto-update:       needs this read-only key added to GitHub → Mace2021/i-need-hq → Settings → Deploy keys:"; echo "AUTODEPLOY_KEY: $(cat "$KEYF.pub")"; fi
