# I Need HQ (formerly INeed) — Feasibility, Scalability & Go-to-Market

*Prepared December 20, 2026*

## 1. Verdict

**Feasible and marketable, but only if it's positioned well.** The engineering is easy: the working MVP in this folder was built in a day. The hard part is standing out. Help desks are a crowded, mature category. Where INeed can win is the **requester side**: one tap, no login, no app download, QR-code start, voice reporting, and a ticket in under 30 seconds. Most help desks are built around the agent's screen, and requesters put up with clunky portals or just phone someone.

Pitch it as **"the front door for every request in a building"**, not as "another help desk".

| Question | Answer |
|---|---|
| Can it be built? | Yes. The MVP is done (requester flow, 3-tab portal, ticket-number moves, received + done emails, QR codes). |
| Is there a market? | Yes. Help-desk/ticketing and facility software each grow roughly 9–11% a year (see §2). |
| Standalone or integrated? | **Both. Ship standalone first, then make integrations the moat.** (§4) |
| Biggest risk | Being seen as "a form with a status page". Mitigate with QR/kiosk, voice and AI routing, SLA analytics, and integrations. |
| Best first customers | Schools, churches, small hospitals and clinics, property managers, hotels, coworking spaces, restaurants, multi-site offices with no IT/facilities system. |

## 2. Market snapshot

- **Help-desk software:** about **$14.3B in 2025**, projected **$29.3B by 2033** (~9.4% CAGR) *(SkyQuest via GII Research)*. Employee help-desk/ticketing specifically: **$7.1B in 2026 → $11.7B by 2031** (~10.5% CAGR) *(Mordor Intelligence)*.
- **Facility-management software:** **~$4.1B in 2026 → $9.6B by 2033** (~11.1% CAGR) *(Grand View Research)*. Analysts' estimates differ a lot by definition; treat these as direction, not precision.
- **QR-code requests are already a proven pattern** in facilities CMMS products (OxMaint, Fiix, Eptura, Witco, AssetWhere for schools). Vendors pitch "no login, no app download, scan and report". That confirms demand. It also means INeed must beat them on **simplicity, price and breadth** (IT + facilities + cleaning + safety + admin in one button), not on the QR idea alone.

## 3. Competition & pricing gap

| Player | Model | Gap INeed fills |
|---|---|---|
| Jira Service Mgmt | Free for 3 agents, then roughly $20+/agent/month | Complex, built for IT, heavy setup |
| Zendesk / Freshdesk / Freshservice | Per agent per month | Built for customer support or IT, not "anything in a building" |
| CMMS tools (UpKeep, Limble, Fiix, OxMaint) | Per technician, often $$ | Maintenance only; IT and admin requests live elsewhere |
| Google/Microsoft Forms + email | "Free" | No status tracking, no SLA, no portal, no history |

**INeed's angle:** priced **per location or site** (not per agent) with unlimited requesters, set up in 10 minutes, covering every request type.

### Suggested pricing (to test)
| Plan | Price | For |
|---|---|---|
| Free | $0, 1 site, 3 responders, 50 tickets/month, INeed branding | Word of mouth / SEO |
| Team | $29/month per site, unlimited tickets and responders, custom categories, SMS | Small orgs |
| Business | $99/month per site, SLA reports, integrations, SSO, multi-team routing | Schools, clinics, property managers |
| Enterprise / White-label | Custom; on-prem or private cloud, API, data residency | MSPs, facility companies, consultants (you) |

**Consulting tie-in:** INeed works well as a **lead product for an automation consulting practice**. Deploy it, then sell AI triage, routing and integration work on top.

## 4. Standalone vs integrated: do both, in this order

**Phase 1, standalone (now).** Works on its own with email only. That's what lets a school or a 20-person office adopt it in an afternoon.

**Phase 2, "fits in where people already work".** This is what makes it a must-use tool:

| Integration | Why it matters |
|---|---|
| **Slack / Microsoft Teams** | New-ticket alerts plus Start/Done buttons inside chat (webhook already stubbed: `WEBHOOK_URL`) |
| **Email-to-ticket** | Anyone can email help@company and it becomes a ticket |
| **Google / Microsoft SSO** | Responders sign in with work accounts, no PIN |
| **SMS / WhatsApp (Twilio)** | Status texts for people who don't read email (custodial, hospitality, field staff) |
| **Zapier / Make / n8n + REST API + webhooks** | Unlocks thousands of tools with no custom work |
| **Jira, ServiceNow, Zendesk, CMMS** | "INeed as the front door": escalate a ticket into the system a big IT/facilities team already uses. This is how you get into enterprises without replacing anything. |
| **Google/Outlook Calendar** | Schedule a visit for non-urgent jobs |
| **IoT / BMS sensors** | Leak, temperature or printer-toner sensors open tickets automatically |

## 5. Features: what's built vs what's next

### ✅ In this MVP
- One big button → name / email / phone (remembered on the device so repeat reports skip it)
- Category tiles → sub-category chips (7 categories, 45+ issue types; easy to edit in `CATS`)
- **Type or record**: voice notes with live speech-to-text where the browser supports it
- Photo attachment (auto-compressed)
- Location, when it started, urgency (High 4h / Medium 24h / Low 72h targets)
- **QR codes per room** that pre-fill location (and optionally category); printable sheet
- **Duplicate detection**: "IN-1004 already reports Wi-Fi in Lobby. Just follow it?"
- **Kiosk mode** (`?kiosk=1`) for lobby tablets; resets after each report
- Requester tracking page with a 3-step progress bar, timeline and **1–5★ rating**
- Response portal: **New / In progress / Complete** tabs sorted automatically by urgency and age
- **Start solving / Done ask for the ticket number** (also one-click from each card), with clear errors (e.g. can't finish before starting)
- **Email when received and when done** (in progress shows on the tracking page; HTML + text, followers included), outbox view, activity log
- SLA countdowns and "past target" alerts, stats (waiting, solving, done today, avg fix time, satisfaction), category chart, internal notes, search and filters, CSV export
- Team PIN, rate limiting, attachments stored as files, Slack/Teams/Zapier webhook

### 🔜 Next (priority order)
1. **Multi-tenant SaaS**: organizations, sites, teams; route categories to teams (Tech → IT, Building → Facilities)
2. **Individual responder accounts + SSO**, roles (admin / responder / viewer)
3. **AI triage**: auto-pick category and urgency from the voice note or photo, suggest fixes, spot recurring problems (your agentic-AI consulting strength)
4. **SMS/WhatsApp notifications** and email-to-ticket
5. **Admin settings UI**: edit categories, SLA targets, branding, email templates, languages
6. **Push notifications / installable PWA** for responders on phones
7. **Asset history**: QR on a specific printer or HVAC unit shows its repair history
8. Scheduled / recurring jobs (preventive maintenance), parts and cost tracking
9. Reports: monthly PDF to managers, heat map of problem rooms
10. Multilingual requester UI (Spanish first for US facilities staff)

## 6. Scalability

| Stage | Load | Architecture |
|---|---|---|
| Pilot (this repo) | 1 site, <5k tickets | Node + JSON file. Runs on any $5 VPS, Raspberry Pi or office PC |
| Growth | 100s of orgs | Postgres (one `org_id` per row with row-level security), S3/R2 for attachments, a queue (BullMQ/SQS) for email/SMS, transactional email (Postmark/SES) |
| Scale | 10k+ orgs | Stateless API behind a load balancer, read replicas, WebSockets for live portal updates, per-region data residency, SOC 2 |

The ticket model is simple and read-heavy, so scaling is mostly routine. The real scaling work is **email deliverability, multi-tenancy, and permissions**.

## 7. Risks & mitigations
| Risk | Mitigation |
|---|---|
| Crowded market | Niche down: launch to schools + property managers, then expand |
| "It's just a form" | Lead demos with QR scan → voice report → Slack alert → 30-second loop |
| Email deliverability | Use a transactional provider with SPF/DKIM from day one |
| Privacy (names, phones, photos) | Data retention settings, no public ticket view without email match, privacy policy, GDPR/CCPA export and delete. Treat safety and HR categories as sensitive; healthcare buyers may need a HIPAA-eligible host |
| Emergencies reported as tickets | The High-urgency confirmation shows "call emergency services". Keep it, and never market INeed as an emergency system |

## 8. 90-day plan
1. **Weeks 1–2:** Deploy the MVP for 2–3 free pilots (a school, a church, a small property manager). Measure time-to-report and time-to-fix.
2. **Weeks 3–6:** Multi-tenant + team routing + Slack/Teams + SMS. Landing page with a QR demo.
3. **Weeks 7–10:** AI triage + admin settings. Turn pilots into case studies.
4. **Weeks 11–13:** Launch paid Team/Business plans. List on Product Hunt, G2 and Capterra. Offer white-label to facility service companies.
