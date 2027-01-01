# I Need HQ

[![Security tests](https://github.com/Mace2021/i-need-hq/actions/workflows/security.yml/badge.svg)](https://github.com/Mace2021/i-need-hq/actions/workflows/security.yml)

**One button to get help, for any team in any industry.**
Hosts (organizations) subscribe once, add team members as seats, and assign each member categories (Tech, Building…). Requesters scan a QR code, tap one button, type or speak the problem (speech becomes text), and get an email when it’s **Received** and when it’s **Complete** (**In progress** shows on their tracking page).

```
INeed/
├── public/
│   ├── index.html          landing page + host sign-up
│   ├── request.html        requester page (/r/<host>) and ticket tracking (/track)
│   ├── app.html            team app: portal, QR codes, team, billing, security, activity
│   ├── js/                 all scripts are separate files (strict Content-Security-Policy)
│   ├── css/app.css
│   └── assets/             logo, icon
├── server/
│   ├── app.js              API: auth, tickets, team, QR, billing, audit
│   ├── security.js         scrypt, AES-256-GCM, TOTP, proof-of-work, rate limits, headers, upload checks
│   ├── store.js            encrypted data store + tamper-evident audit log
│   ├── billing.js          Stripe: one subscription per host, seats = quantity, signed webhooks
│   ├── mailer.js           all emails (requester updates, team alerts, invites, resets)
│   ├── config.js           settings + production safety checks
│   └── test/security.test.js
├── docs/SECURITY.md        threat model, standards mapping, launch checklist
└── docs/FEASIBILITY.md     market research, pricing, roadmap
```

## Run it locally

```bash
cd INeed
npm install
npm test          # 12 security + flow tests
npm start         # → http://localhost:3000
```

1. Open **http://localhost:3000/app** → **Create host account**. (The home page `/` is the requester's big **I Need** button with **Track your ticket** below it.)
2. Without email set up, the **confirmation link prints in the terminal**. Open it to activate.
3. You land in the **Response portal**. Visit **Team** to invite members and assign categories (invite links also print in the terminal), and **QR codes** to print room codes.
4. Your public help page is `http://localhost:3000/r/<your-host-link>` (shown on the QR codes tab).

## Automatic checks
Every push and pull request runs `.github/workflows/security.yml`:
- the 12 security & flow tests on Node 22 and 24
- `npm audit` (fails on moderate+ vulnerabilities) and npm package-signature verification
- a scan that blocks committed secrets (`.env`, keys, data files)

It also re-runs every Monday to catch newly published vulnerabilities. Dependabot opens weekly update PRs.

## Who can see what

| | Portal | QR codes | Team | Billing | Activity |
|---|---|---|---|---|---|
| Owner | all categories | ✅ | ✅ | ✅ | ✅ |
| Admin | all categories | ✅ | ✅ | — | ✅ |
| Responder | **assigned categories only** | ✅ | — | — | — |
| Public | — | — | — | — | — |

Requesters never need an account. They track tickets with a private 12-character code.

## How people reach a host
- **QR code / link:** `/r/<host>?loc=Room 12` opens that host's button with the room filled in, and remembers the host on that phone.
- **Help code:** on the home page, tapping **I Need** asks once for the host's 6-character code (shown in the Team app and printed on every QR poster).
- **Custom categories:** add your own (e.g. *Kitchen*) under **Team → Help page categories → ＋ Add**, or on the QR page by choosing **Something else** and typing a name before **Generate codes**. A custom category appears on the help page, can be assigned to team members, and QR codes can open straight to it (scanners skip to describing the problem). Delete with ✕; old tickets keep their label. Up to 30 per host; names are 2–40 letters, numbers, spaces and . , ' & ( ) / -.
- **Scan instead of typing:** the help-code box has a **Scan** button. It opens the camera (after the browser asks permission), reads the QR sign and fills in the code, plus the room and category printed on that sign. QR codes that point to other websites are ignored. Decoding happens on the phone (built-in reader where available, otherwise the bundled open-source jsQR, Apache-2.0, `public/vendor/`); nothing is recorded or uploaded.

## Activity log
Owners and admins see a tamper-evident log (each entry is chained by hash; the page shows whether the chain verifies). Click any column (When, Who, What, Target, IP) to sort; click again to reverse. **⬇ Export CSV** downloads the full log (not just the latest 300 rows) as a spreadsheet-safe CSV, and the export itself is recorded in the log.

**Removing personal details (privacy policy §8–9).** Records are never deleted on request. Owners/admins can strip the name, email, phone and IP from one log record (🧹) or use **🧹 Remove a person’s details** (enter an email → preview → remove) across that person’s tickets, follows, sent-email records and log records. The tickets and records stay, marked “[removed on request]”, until normal retention removes them. **Every removal must be signed**: full name, password, and two-step code if enabled; the signer is written into a note in the log (no personal details), notes can’t be removed, and the chain is re-sealed so it still verifies. Owners can **close the account** under Billing (org name + signature; paid Stripe subscriptions must be cancelled first), which deletes everything for that host immediately.

**Automatic retention** (every 6 hours): expired sessions and one-time links are removed; sent-email records after 90 days (`OUTBOX_RETENTION_DAYS`); activity-log records after 1 year (`AUDIT_RETENTION_DAYS`). Server backups are deleted after 14 days.

## Operator tools (on the Oracle server)
- `sudo ihq-email`: set the SMTP account (password typed hidden) and send a test email.
- `sudo ihq-admin hosts | extend-trial <code> <days> | seats <code> <n> | activate <code> [days] | test-email <address>`
- `sudo ihq-admin visits [days]`: website visit totals (default 30 days). Last week's totals are also emailed to `OPERATOR_EMAIL` each Monday. Daily totals only: no cookies, IP addresses or visitor IDs are stored (`server/visits.js`), so it counts visits, not unique people. Days use `VISITS_TZ` (default America/Phoenix).
- Google sign-in: `sudo ihq-google` (OAuth client from Google Cloud Console; redirect URI `https://ineedhq.com/api/auth/google/callback`). The button stays hidden until it is set.
- New-host alerts: you get an email when a host confirms an account, starts paying, or stops paying. Address: `OPERATOR_EMAIL` in `/etc/i-need-hq.env` (default elvizbiz@gmail.com; set `OPERATOR_EMAIL=off` to stop).

## Configuration

Copy `.env.example` to `.env`, then run `node --env-file=.env server/server.js`. The key settings:

| Setting | Why |
|---|---|
| `NODE_ENV=production` | Turns on Secure cookies, HSTS, and refuses to start with weak settings |
| `DATA_KEY`, `APP_SECRET` | Encryption and signing keys (generate random 32-byte values) |
| `APP_URL` | Your https:// address (used in email links and QR codes) |
| `SMTP_*`, `MAIL_FROM` | Real email delivery |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY` | Payments. On the server just run **`sudo ihq-stripe`** (hidden input, checks the keys with Stripe). Product “I Need HQ Team”: per-seat recurring prices $15/month and $12/month billed yearly ($144/yr). Webhook → `https://ineedhq.com/api/billing/webhook` with `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.payment_failed`. Minimum 2 seats (`MIN_SEATS`); display prices `PRICE_MONTHLY_USD`/`PRICE_YEARLY_USD` |
| `REQUIRE_MFA_FOR_ADMINS=1` | Forces two-step verification for owners and admins |
| `TRIAL_DAYS`, `TRIAL_SEATS` | Free trial length and seats |

See **docs/SECURITY.md** for the full launch checklist.

## Production: Oracle Cloud (Always Free) — live at https://ineedhq.com
- **Updates are automatic:** the server checks GitHub every minute. A new commit on `main` is downloaded, must pass the security tests on the server, is backed up, swapped in and health-checked — and rolled back by itself if it doesn't start. Pushes go live in about 1–2 minutes; `https://ineedhq.com/healthz` shows which commit is live. History: `sudo journalctl -t ihq-autodeploy`. Update right now / retry a failed version: `sudo ihq-autodeploy --retry`.
- **Fresh server / rebuild:** in OCI Cloud Shell → `cd ~/i-need-hq && git pull && bash deploy/oracle/provision-oci.sh` (reuses the server, keeps its secrets).
- **Pages always fresh:** HTML, scripts and styles are sent with `Cache-Control: no-cache`, so browsers pick up a new version on the next page load.
- **Server:** Ubuntu 24.04, Caddy (automatic HTTPS) → Node on 127.0.0.1:3000, systemd-hardened service, iptables + fail2ban, unattended security updates, nightly backups in `/var/backups/i-need-hq` (14 days).
- **Secrets** live only on the server in `/etc/i-need-hq.env` (generated there). Back up `DATA_KEY` in a password manager: without it the data can't be decrypted.
- **Logs:** `ssh -i ~/.ssh/ihq ubuntu@<server-ip> sudo journalctl -u i-need-hq -n 100`

## Microphone & camera
Voice input is **dictation only**: the 🎙 button in the description box turns speech into text, using the browser's own speech-to-text (Safari/Chrome/Edge), and the text lands in the box where the requester can edit it. **No audio is recorded, stored or uploaded**; the server doesn't accept audio files at all. The first tap explains this, then the browser asks for the microphone. If it's blocked, the page shows how to allow it (iPhone also needs Siri & Dictation on), and typing always works. The mic is on only while the ■ button shows. Browsers without speech-to-text (e.g. Firefox) don't show the button and suggest the phone keyboard's 🎙 key instead.
