# I Need HQ — Security

This document covers how I Need HQ is protected, which standards it maps to, and what you still need to do before claiming compliance. No software can *guarantee* it will pass every audit. Certifications such as SOC 2 and ISO 27001 also judge your company's processes. What this codebase does is put the technical controls those audits look for in place from day one, with automated tests that prove them (`npm test`).

---

## 1. Threat model (who we defend against)

| Threat | Examples | Main defences |
|---|---|---|
| Account takeover | Password guessing, credential stuffing, phishing | scrypt hashing, 12+ char policy with common-password block, lockout after 5 failures, per-IP and per-account rate limits, TOTP two-step verification, security emails on every change |
| Cross-tenant data leak | Host B reading Host A's tickets | Every query scoped to the signed-in user's `orgId`; responders further scoped to assigned categories; tested |
| Privilege escalation | Responder opening Team/Billing, admin creating admins | Role checks on the server for every route (owner / admin / responder); UI hiding is cosmetic only; tested |
| Session hijack / CSRF | Stolen cookie, cross-site form posts | 256-bit random session IDs stored only as SHA-256 hashes, `HttpOnly` + `SameSite=Strict` + `Secure` + `__Host-` cookie, idle (30 min) and absolute (12 h) timeouts, CSRF token on every change, Origin check, session list + "sign out everywhere" |
| XSS / injection | Malicious ticket text, filenames, SVG | Strict CSP (`script-src 'self'`, no inline scripts), all output HTML-escaped, server-side validation and length limits, no SQL, CSV formula-injection guard |
| Malicious uploads | Script disguised as a photo | Type checked by magic bytes (not filename), size caps, random names, encrypted at rest, served only to authorised team members with `nosniff` + `sandbox` CSP; photos re-encoded in the browser (strips GPS/EXIF) |
| Bots & AI agents | Spam tickets, mass sign-ups, scripted abuse | Proof-of-work challenge solved in the browser, single-use and expiring, scoped per host; minimum human fill time; hidden honeypot field; per-IP and per-host rate limits |
| Enumeration | Guessing ticket numbers or emails | Tracking needs a 12-character secret code (~59 bits), not ticket number + email; login and reset give identical answers whether or not an account exists; duplicate sign-ups email the real owner instead |
| Data theft from disk / backups | Stolen server disk or backup | AES-256-GCM encryption of the whole database and every attachment, key held outside the data folder (`DATA_KEY`) |
| Insider / repudiation | "I didn't change that" | Tamper-evident audit log (each entry hash-chains the previous one); integrity check shown in the Activity tab |
| Billing fraud | Fake "paid" webhooks | Stripe signature verification (HMAC-SHA256, 5-minute replay window, event de-duplication); one subscription per host enforced |
| Supply chain | Vulnerable packages | Only 3 runtime dependencies (express, nodemailer, qrcode); `npm audit` = 0 vulnerabilities at build time; no third-party scripts or CDNs in the browser |
| Future AI features | Prompt injection via ticket text | Treat all ticket content as untrusted data: never let it call tools or change routing/permissions without validation (see §6) |

## 2. Access model

| Role | Response portal | QR codes | Team | Billing | Security (own) | Activity log |
|---|---|---|---|---|---|---|
| **Owner** (1 per host, holds the subscription) | All categories | ✅ | ✅ add/remove anyone, set roles | ✅ | ✅ | ✅ |
| **Admin** | All categories | ✅ | ✅ responders only | — | ✅ | ✅ |
| **Responder** | **Only assigned categories** (e.g. Tech) | ✅ | — | — | ✅ | — |
| Requester (public) | — | — | — | — | — | — |

- **One subscription per host.** Seats = team members (owner included). Invites are blocked when seats are full; seats can't drop below members in use.
- A responder can't see, start, finish, or download attachments from tickets outside their categories. The server returns "not found".
- New-ticket alerts go only to members assigned to that category.
- Disabling or removing a member signs them out everywhere immediately.

## 3. Standards mapping

| Standard | How I Need HQ lines up |
|---|---|
| **OWASP Top 10** | A01 access control (server-side role, tenant and category checks) · A02 crypto (scrypt, AES-256-GCM, TLS-only in production) · A03 injection (escaping, CSP, validation) · A04 insecure design (threat model, least privilege) · A05 misconfiguration (hardened headers, refuses to start in production with weak config) · A06 components (minimal deps, audit) · A07 auth failures (lockout, MFA, session rules) · A08 integrity (signed webhooks, hash-chained log) · A09 logging (audit log of security events) · A10 SSRF (no user-supplied URLs fetched) |
| **OWASP ASVS 4.0 (Level 2 target)** | V2 authentication, V3 sessions, V4 access control, V5 validation/encoding, V6 cryptography, V7 logging, V8 data protection, V12 files, V13 API, V14 configuration: controls implemented as described above |
| **NIST SP 800-63B** (passwords) | 12-char minimum, no forced composition rules, block common/contextual passwords, rate-limit guessing, offer TOTP |
| **PCI DSS** | Card data never touches your servers (Stripe Checkout + Customer Portal) → typically the lightest questionnaire (SAQ A) |
| **GDPR / CCPA** | Data minimisation, encryption, purpose-limited mic use with consent prompt, "remember me" opt-in, no tracking scripts (visits are counted on our own server as daily totals with no personal data, `server/visits.js`). **You still need:** privacy policy, data-processing agreement, retention and deletion procedures |
| **SOC 2 / ISO 27001** | The technical controls are here. Certification also requires policies, access reviews, vendor management, incident response, backups and a third-party auditor |

## 4. Production checklist (do all before launch)

- [ ] `NODE_ENV=production`. The server **refuses to start** without a strong `DATA_KEY`, `APP_SECRET`, an `https://` `APP_URL` and Stripe billing.
- [ ] Generate secrets: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` for `DATA_KEY` and again for `APP_SECRET`. Store them in your host's secret manager, **never** in git. Back up `DATA_KEY` separately: without it, the data can't be recovered.
- [ ] HTTPS only (Render/Fly/Railway do this, or Caddy/nginx with Let's Encrypt). Set `TRUST_PROXY=1` behind a proxy so rate limits see real IPs.
- [ ] Put a WAF/CDN in front (Cloudflare free plan works) for DDoS protection and bot scoring.
- [ ] Transactional email with **SPF, DKIM and DMARC** set up, so your emails can't be spoofed.
- [ ] `REQUIRE_MFA_FOR_ADMINS=1` to force two-step verification for owners and admins.
- [ ] Encrypted, off-site daily backups of the `data/` folder; test a restore.
- [ ] Turn on Dependabot (or `npm audit` in CI) and patch monthly.
- [ ] Get an **independent penetration test** before selling to schools, healthcare or government.
- [ ] Publish a privacy policy, terms, and a `security.txt` contact for responsible disclosure.

## 5. Scaling securely

The encrypted JSON store is for single-server deployments (one host up to many small hosts). When you outgrow it:
1. Move to **PostgreSQL with row-level security** on `org_id`, so the database itself blocks cross-tenant reads even if app code has a bug.
2. Move sessions and rate limits to **Redis** so multiple app servers share them.
3. Store attachments in S3/R2 with server-side encryption and short-lived signed URLs.
4. Add SSO (Google / Microsoft) for teams that require it.

## 6. Rules for future AI features (voice → category, auto-triage)

- Ticket text, transcripts and photos are **untrusted input**. Never let model output change permissions, routing rules, or billing. It may only *suggest* a category or urgency that a person or validated code applies.
- Send the minimum data to any AI provider, under a data-processing agreement, and tell requesters on the form.
- Log every AI-made change in the audit log.

## 7. Known limits (honest list)

- Proof-of-work raises the cost of automated abuse; it doesn't make it impossible. For high-traffic public pages, add Cloudflare Turnstile or similar in front.
- Rate limits are per server process (in memory) until you move to Redis.
- Live transcription uses the browser's own speech service (in Chrome that's Google). The mic prompt discloses this; turn it off if a customer forbids it.
- Security is a process: re-test after every major change.
