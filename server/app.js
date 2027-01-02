'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { config, CATEGORIES, CATEGORY_GROUPS, STARTER_CATEGORIES, WHEN, SLA_HOURS } = require('./config');
const S = require('./security');
const { Store } = require('./store');
const { Mailer, ticketEmail, simpleEmail, hostAlertEmail, helpLinkEmail } = require('./mailer');
const billing = require('./billing');
const google = require('./google');
const visits = require('./visits');

const store = new Store(config.DATA_DIR);
const mailer = new Mailer();

// ---------- outgoing email queue: persisted, non-blocking, retried with backoff ----------
// One queued message per recipient: a bad address never makes the others resend, and nobody sees anyone else's address.
function queueMail(to, msg, meta = {}) {
  const recs = [...new Set([].concat(to).filter(Boolean))].map(addr => ({ id: crypto.randomUUID(), to: [addr], subject: msg.subject, text: msg.text, html: msg.html,
    ...(msg.replyTo && { replyTo: msg.replyTo }), at: new Date().toISOString(), status: 'queued', attempts: 0, nextAt: Date.now(), ...meta }));
  if (!recs.length) return null;
  store.tx(d => { d.outbox.push(...recs); if (d.outbox.length > 5000) d.outbox.splice(0, d.outbox.length - 5000); });
  setImmediate(pumpMail);
  return recs[0];
}
let pumping = false;
async function pumpMail() {
  if (pumping) return; pumping = true;
  try {
    for (;;) {
      const due = store.d.outbox.filter(m => m.status === 'queued' && m.nextAt <= Date.now()).slice(0, 20);
      if (!due.length) break;
      for (const m of due) {
        const ok = await mailer.deliver(m.to, m, m.devLink);
        store.tx(() => {
          m.attempts++;
          if (ok) { m.status = mailer.configured ? 'sent' : 'logged'; m.sentAt = new Date().toISOString(); }
          else if (m.attempts >= 6) m.status = 'failed';
          else m.nextAt = Date.now() + 2 ** m.attempts * 30e3; // 1m, 2m, 4m, 8m, 16m
          if (m.status !== 'queued') { delete m.text; delete m.html; delete m.devLink; delete m.replyTo; }
        });
      }
    }
  } finally { pumping = false; }
}
setInterval(pumpMail, 15e3).unref();
setImmediate(pumpMail);
async function drainMail() { for (let i = 0; i < 50 && store.d.outbox.some(m => m.status === 'queued' && m.nextAt <= Date.now()); i++) { await pumpMail(); await new Promise(r => setTimeout(r, 5)); } }

// ---------- short help codes hosts can print or share ("enter code K7QM2X") ----------
const HELP_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newHelpCode() { for (;;) { const c = Array.from(crypto.randomBytes(6), b => HELP_ABC[b % HELP_ABC.length]).join(''); if (!store.d.orgs.some(o => o.code === c)) return c; } }
store.tx(d => d.orgs.forEach(o => { if (!o.code) o.code = newHelpCode(); }));
const app = express();
const db = () => store.d;

app.disable('x-powered-by');
app.set('trust proxy', config.TRUST_PROXY ? (isNaN(+config.TRUST_PROXY) ? config.TRUST_PROXY : +config.TRUST_PROXY) : false);
app.use(S.securityHeaders);

// Health check for the hosting platform (no data, no auth).
const VERSION = (() => { try { return require('fs').readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim(); } catch { return 'dev'; } })();
app.get('/healthz', (req, res) => res.type('text').send('ok ' + VERSION));

// Production: one canonical address. www.ineedhq.com (or any other host name) → APP_URL, permanently.
const CANONICAL = new URL(config.APP_URL);
app.use((req, res, next) => {
  if (!config.PROD || req.hostname === CANONICAL.hostname) return next();
  res.redirect(301, CANONICAL.origin + req.originalUrl);
});

// ---------------- helpers ----------------
const now = () => new Date().toISOString();
const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const normEmail = e => clean(e, 254).toLowerCase();
const emailOk = e => /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i.test(e) && e.length <= 254;
const uid = () => crypto.randomUUID();
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newTrackCode = () => Array.from(crypto.randomBytes(12), b => CODE_ABC[b % CODE_ABC.length]).join('').replace(/(.{4})(?=.)/g, '$1-');
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const trackHash = c => S.sha256('track:' + normCode(c));
const fail = (res, code, error, extra) => res.status(code).json({ error, ...extra });
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const orgBySlug = slug => db().orgs.find(o => o.slug === String(slug || ''));
const userById = id => db().users.find(u => u.id === id);
const seatsUsed = org => db().users.filter(u => u.orgId === org.id && u.status !== 'disabled').length;
const isStaff = u => u.role === 'owner' || u.role === 'admin';
const canSee = (u, t) => t.orgId === u.orgId && (isStaff(u) || u.categories.includes('*') || u.categories.includes(t.category));
function audit(req, action, target = '', detail = '') {
  store.audit({ orgId: req.org?.id || req.auditOrg || '', actor: req.user ? `${req.user.name} <${req.user.email}>` : (req.auditActor || 'public'), action, target, detail: clean(detail, 300), ip: req.ip });
}
function cookieName() { return config.PROD ? '__Host-ihq' : 'ihq_sid'; }
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()); }
  return '';
}
function setSessionCookie(res, token, maxAgeSec) {
  res.append('Set-Cookie', `${cookieName()}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${config.PROD ? '; Secure' : ''}`);
}
function publicTicket(t) {
  return { id: t.id, status: t.status, category: t.category, sub: t.sub, location: t.location, urgency: t.urgency, createdAt: t.createdAt,
    startedAt: t.startedAt, completedAt: t.completedAt, rating: t.rating, assigneeName: t.assigneeName,
    history: t.history.map(h => ({ at: h.at, status: h.status, text: h.text })) };
}
function teamTicket(t) {
  const { trackHash: _h, trackCode: _c, attachments, orgId, ...rest } = t;
  rest.watchers = (t.watchers || []).map(w => ({ email: w.email }));
  return { ...rest, hasPhoto: !!attachments?.photo, hasAudio: !!attachments?.audio };
}
/** Built-in categories plus the host's own custom ones (e.g. "Kitchen"). */
const catalog = org => ({ ...CATEGORIES, ...(org.customCats || {}) });
const lastOther = keys => [...keys.filter(k => k !== 'other'), ...keys.filter(k => k === 'other')]; // "Something else" always comes last
const MAX_CUSTOM_CATS = 30;
function orgSummary(org) {
  const s = org.subscription;
  return { id: org.id, name: org.name, slug: org.slug, code: org.code, categories: lastOther(org.categories), custom: Object.keys(org.customCats || {}), active: billing.isActive(org),
    subscription: { status: s.status, plan: s.plan, seats: s.seats, trialEndsAt: s.trialEndsAt, currentPeriodEnd: s.currentPeriodEnd, interval: s.interval || null }, seatsUsed: seatsUsed(org) };
}
async function notifyWebhook(org, text) {
  if (!config.WEBHOOK_URL) return;
  fetch(config.WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `[${org.name}] ${text}` }) }).catch(() => {});
}

// ---------------- Stripe webhook (needs the raw body, so it goes before the JSON parser) ----------------
const seenEvents = new Set();
app.post('/api/billing/webhook', express.raw({ type: 'application/json', limit: '1mb' }), ah(async (req, res) => {
  const raw = req.body.toString('utf8');
  if (!billing.verifyWebhook(raw, req.get('stripe-signature'))) return fail(res, 400, 'Invalid signature');
  const ev = JSON.parse(raw);
  if (seenEvents.has(ev.id)) return res.json({ received: true });
  seenEvents.add(ev.id); if (seenEvents.size > 10000) seenEvents.clear();
  const o = ev.data?.object || {};
  const org = db().orgs.find(x => x.id === (o.metadata?.orgId || o.client_reference_id)) || db().orgs.find(x => x.subscription.stripeCustomerId && x.subscription.stripeCustomerId === o.customer);
  if (!org) return res.json({ received: true });
  const wasPaying = org.subscription.plan === 'paid' && org.subscription.status === 'active';
  const cur = org.subscription.stripeSubscriptionId;
  const otherSub = id => !!(cur && id && id !== cur); // late events about a replaced subscription must not touch the new one
  store.tx(() => {
    if (ev.type === 'checkout.session.completed') { if (otherSub(o.subscription)) Object.assign(org.subscription, { cancelAt: null, endedAt: null, stripeStatus: 'active' }); org.subscription.stripeCustomerId = o.customer; org.subscription.stripeSubscriptionId = o.subscription; org.subscription.status = 'active'; org.subscription.plan = 'paid'; }
    if (/^customer\.subscription\.(created|updated)$/.test(ev.type) && (!otherSub(o.id) || ['active', 'trialing'].includes(o.status))) billing.applySubscription(org, o);
    if (ev.type === 'customer.subscription.deleted' && !otherSub(o.id)) billing.applySubscription(org, { ...o, status: 'canceled' });
    if (ev.type === 'invoice.payment_failed' && org.subscription.status !== 'canceled' && !otherSub(o.subscription || o.parent?.subscription_details?.subscription)) org.subscription.status = 'past_due';
    req.auditOrg = org.id; req.auditActor = 'stripe'; audit(req, 'billing.' + ev.type, org.subscription.stripeSubscriptionId || '');
  });
  const s = org.subscription, isPaying = s.plan === 'paid' && s.status === 'active';
  if (!wasPaying && isPaying) notifyOperator(`New paying host: ${org.name}`, [`${org.name} started a paid subscription.`, `${s.seats} seat${s.seats === 1 ? '' : 's'}, billed ${s.interval === 'year' ? 'yearly' : 'monthly'}.`]);
  if (wasPaying && !isPaying) notifyOperator(`Subscription ${s.status === 'past_due' ? 'payment failed' : 'ended'}: ${org.name}`, [`${org.name}'s subscription is now ${s.status.replace('_', ' ')}.`]);
  res.json({ received: true });
}));

// ---------------- parsers ----------------
app.use('/api/public/org/:slug/tickets', express.json({ limit: '18mb' }));
app.use('/api', express.json({ limit: '64kb' }));

// Reject cross-site state-changing requests (CSRF defence #1: Origin check).
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.get('origin');
  if (origin && origin !== new URL(config.APP_URL).origin) return fail(res, 403, 'Cross-site request blocked.');
  if (!req.is('application/json') && req.path !== '/billing/webhook') return fail(res, 415, 'JSON required.');
  next();
});

// ---------------- sessions ----------------
function loadSession(req, res, next) {
  const tok = readCookie(req, cookieName());
  if (!tok || tok.length > 100) return next();
  const h = S.sha256(tok), s = db().sessions.find(x => x.idHash === h);
  if (!s) return next();
  const t = Date.now();
  if (t - new Date(s.lastSeen) > config.SESSION_IDLE_MIN * 60e3 || t - new Date(s.createdAt) > config.SESSION_MAX_HOURS * 3600e3) {
    store.tx(d => { d.sessions = d.sessions.filter(x => x !== s); }); return next();
  }
  const u = userById(s.userId), org = u && db().orgs.find(o => o.id === u.orgId);
  if (!u || u.status !== 'active' || !org) return next();
  if (t - new Date(s.lastSeen) > 60e3) store.tx(() => { s.lastSeen = now(); }, { quiet: true });
  req.session = s; req.user = u; req.org = org;
  next();
}
app.use('/api', loadSession);

function createSession(req, res, user) {
  const token = S.randomToken(32), csrf = S.randomToken(24);
  store.tx(d => {
    const mine = d.sessions.filter(s => s.userId === user.id).sort((a, b) => a.createdAt < b.createdAt ? -1 : 1);
    if (mine.length >= 10) d.sessions = d.sessions.filter(s => s !== mine[0]);
    d.sessions.push({ idHash: S.sha256(token), userId: user.id, orgId: user.orgId, csrf, createdAt: now(), lastSeen: now(), ip: req.ip, ua: clean(req.get('user-agent'), 140) });
    user.lastLoginAt = now(); user.failed = 0; user.lockedUntil = null;
  });
  setSessionCookie(res, token, config.SESSION_MAX_HOURS * 3600);
  return csrf;
}
const killSessions = (userId, exceptHash) => store.tx(d => { d.sessions = d.sessions.filter(s => s.userId !== userId || s.idHash === exceptHash); });

function auth(req, res, next) {
  if (!req.user) return fail(res, 401, 'Please sign in.');
  // CSRF defence #2: synchronizer token on every state-changing request.
  if (req.method !== 'GET' && !S.safeEqual(req.get('x-csrf-token') || '', req.session.csrf)) return fail(res, 403, 'Security token missing. Please reload.');
  if (config.REQUIRE_MFA_FOR_ADMINS && isStaff(req.user) && !req.user.mfa?.enabled && !req.path.startsWith('/auth/'))
    return fail(res, 403, 'Turn on two-step verification to continue.', { mfaSetupRequired: true });
  next();
}
const role = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : fail(res, 403, 'You don’t have permission for that.');
const activeSub = (req, res, next) => billing.isActive(req.org) ? next() : fail(res, 402, 'This host’s subscription is inactive. The owner can renew it under Billing.');

// ---------------- anti-bot challenge for public forms ----------------
app.get('/api/public/challenge', S.limit('chal', 240, 60e3), (req, res) => {
  const scope = String(req.query.scope || '');
  if (!/^(signup|ticket:[\w-]{1,60})$/.test(scope)) return fail(res, 400, 'Bad scope');
  res.json(S.issueChallenge(scope));
});
function humanCheck(scopeFn) {
  return (req, res, next) => {
    if (req.body?.website) return fail(res, 400, 'Security check failed.'); // honeypot field — invisible to people
    const err = S.verifyChallenge(req.body?.challenge, req.body?.nonce, scopeFn(req));
    return err ? fail(res, 400, err) : next();
  };
}

// ======================= AUTH =======================
app.get('/api/auth/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const u = req.user;
  res.json({ user: { id: u.id, name: u.name, email: u.email, role: u.role, categories: u.categories, mfa: !!u.mfa?.enabled, google: !!u.googleSub, hasPassword: !!u.passHash },
    org: orgSummary(req.org), csrf: req.session.csrf, catalog: catalog(req.org), groups: CATEGORY_GROUPS, billingMode: config.BILLING_MODE, emailLive: mailer.configured, mfaRequired: config.REQUIRE_MFA_FOR_ADMINS && isStaff(u) });
});

function newHost(orgName, owner) {
  const slugBase = orgName.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'host';
  const org = { id: uid(), code: newHelpCode(), name: orgName, slug: `${slugBase}-${S.randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`, createdAt: now(), seq: 1000,
    categories: [...STARTER_CATEGORIES],
    subscription: { plan: 'trial', status: 'trialing', seats: config.TRIAL_SEATS, trialEndsAt: new Date(Date.now() + config.TRIAL_DAYS * 864e5).toISOString() } };
  const user = { id: uid(), orgId: org.id, role: 'owner', categories: ['*'], failed: 0, createdAt: now(), ...owner };
  return { org, user };
}
app.post('/api/auth/signup', S.limit('signup', 5, 3600e3), humanCheck(() => 'signup'), ah(async (req, res) => {
  const orgName = clean(req.body.orgName, 80), name = clean(req.body.name, 80), email = normEmail(req.body.email), pw = String(req.body.password || '');
  if (orgName.length < 2 || name.length < 2) return fail(res, 400, 'Enter your organization and your name.');
  if (!emailOk(email)) return fail(res, 400, 'Enter a valid email.');
  const p = S.passwordProblem(pw, email, name, orgName); if (p) return fail(res, 400, p);
  if (db().users.some(u => u.email === email)) {
    // don't reveal that the account exists; tell the real owner instead
    queueMail(email, simpleEmail('Someone tried to sign up with your email', ['Someone tried to create an I Need HQ host account with this email address. If it was you, sign in or reset your password instead.']));
    return res.json({ ok: true, verify: true });
  }
  const { org, user } = newHost(orgName, { email, name, passHash: S.hashPassword(pw), status: 'unverified' });
  const token = S.randomToken(32);
  store.tx(d => { d.orgs.push(org); d.users.push(user); d.tokens.push({ hash: S.sha256(token), type: 'verify', userId: user.id, expiresAt: new Date(Date.now() + 48 * 3600e3).toISOString() }); });
  req.auditOrg = org.id; req.auditActor = email; store.tx(() => audit(req, 'host.created', org.slug));
  const link = `${config.APP_URL}/app#verify=${token}`;
  queueMail(email, simpleEmail('Confirm your I Need HQ host account', [`Hi ${name},`, `Confirm your email to activate ${orgName} on I Need HQ. This link expires in 48 hours.`], { href: link, label: 'Confirm email' }), { devLink: link });
  res.json({ ok: true, verify: true });
}));

// Operator alerts: a short email to the site owner about new and paying hosts (no reporter data).
function notifyOperator(subject, lines) {
  if (!config.OPERATOR_EMAIL) return;
  const total = db().orgs.length, paying = db().orgs.filter(o => o.subscription.plan === 'paid' && o.subscription.status === 'active').length;
  queueMail(config.OPERATOR_EMAIL, simpleEmail(`[I Need HQ] ${subject}`, [...lines, `Totals: ${total} host account${total === 1 ? '' : 's'}, ${paying} paying.`]), { event: 'operator' });
}
function useToken(type, token) {
  const t = db().tokens.find(x => x.type === type && x.hash === S.sha256(String(token || '')) && !x.used);
  if (!t || Date.now() > new Date(t.expiresAt)) return null;
  return t;
}
app.post('/api/auth/resend-verify', S.limit('resend', 3, 3600e3), (req, res) => {
  const u = db().users.find(x => x.email === normEmail(req.body.email) && x.status === 'unverified');
  if (u) {
    const token = S.randomToken(32), org = db().orgs.find(o => o.id === u.orgId);
    store.tx(d => { d.tokens = d.tokens.filter(t => !(t.type === 'verify' && t.userId === u.id)); d.tokens.push({ hash: S.sha256(token), type: 'verify', userId: u.id, expiresAt: new Date(Date.now() + 48 * 3600e3).toISOString() }); });
    const link = `${config.APP_URL}/app#verify=${token}`;
    queueMail(u.email, simpleEmail('Confirm your I Need HQ host account', [`Hi ${u.name},`, `Confirm your email to activate ${org.name} on I Need HQ. This link expires in 48 hours.`], { href: link, label: 'Confirm email' }), { devLink: link });
  }
  res.json({ ok: true });
});
app.post('/api/auth/verify', S.limit('verify', 20, 3600e3), (req, res) => {
  const t = useToken('verify', req.body.token); if (!t) return fail(res, 400, 'This link is invalid or expired.');
  const u = userById(t.userId);
  store.tx(() => { t.used = true; u.status = 'active'; });
  req.user = u; req.org = db().orgs.find(o => o.id === u.orgId); store.tx(() => audit(req, 'user.verified', u.email));
  if (u.role === 'owner') notifyOperator(`New host: ${req.org.name}`, [`${req.org.name} just confirmed a new host account.`, `Owner: ${u.name} (${u.email})`, `Help code: ${req.org.code} · Trial ends ${String(req.org.subscription.trialEndsAt || '').slice(0, 10)}`]);
  res.json({ ok: true, csrf: createSession(req, res, u) });
});

// Limits per network address are sized for a whole office sharing one address; per-account limits stop password guessing.
const loginLimiterIp = S.limit('login-ip', 150, 15 * 60e3);
const loginLimiterAcct = S.limit('login-acct', 10, 15 * 60e3, req => normEmail(req.body?.email));
function mfaTicket(userId) { const body = Buffer.from(JSON.stringify({ u: userId, e: Date.now() + 5 * 60e3 })).toString('base64url'); return `${body}.${S.hmac('mfa.' + body)}`; }
function readMfaTicket(tk) { const [b, m] = String(tk || '').split('.'); if (!b || !m || !S.safeEqual(m, S.hmac('mfa.' + b))) return null; const j = JSON.parse(Buffer.from(b, 'base64url')); return Date.now() < j.e ? j.u : null; }

app.post('/api/auth/login', loginLimiterIp, loginLimiterAcct, ah(async (req, res) => {
  const email = normEmail(req.body.email), pw = String(req.body.password || '').slice(0, 200);
  const u = db().users.find(x => x.email === email);
  const ok = await S.verifyPasswordAsync(pw, u?.passHash); // always runs scrypt, so timing doesn't reveal whether the email exists
  const generic = 'Email or password is incorrect.';
  if (!u) return fail(res, 401, generic);
  if (u.lockedUntil && Date.now() < new Date(u.lockedUntil)) return fail(res, 423, 'Too many failed attempts. Try again in 15 minutes or reset your password.');
  if (!ok) {
    store.tx(() => { u.failed = (u.failed || 0) + 1; if (u.failed >= 5) { u.lockedUntil = new Date(Date.now() + 15 * 60e3).toISOString(); u.failed = 0; } });
    req.auditOrg = u.orgId; req.auditActor = email; store.tx(() => audit(req, 'auth.login_failed', email));
    return fail(res, 401, generic);
  }
  if (u.status === 'unverified') return fail(res, 403, 'Please confirm your email first. Check your inbox for the link.');
  if (u.status !== 'active') return fail(res, 401, generic);
  if (u.mfa?.enabled) return res.json({ mfaRequired: true, mfaToken: mfaTicket(u.id) });
  req.user = u; req.org = db().orgs.find(o => o.id === u.orgId); store.tx(() => audit(req, 'auth.login'));
  res.json({ ok: true, csrf: createSession(req, res, u) });
}));

app.post('/api/auth/mfa/verify', S.limit('mfa', 10, 15 * 60e3), (req, res) => {
  const u = userById(readMfaTicket(req.body.mfaToken));
  if (!u || u.status !== 'active' || !u.mfa?.enabled) return fail(res, 401, 'Sign-in expired. Please start again.');
  const step = S.verifyTotp(S.decrypt(Buffer.from(u.mfa.secret, 'base64'), 'mfa:' + u.id).toString(), clean(req.body.code, 6), u.mfa.lastStep ?? -1);
  if (step < 0) { store.tx(() => { u.failed = (u.failed || 0) + 1; if (u.failed >= 5) { u.lockedUntil = new Date(Date.now() + 15 * 60e3).toISOString(); u.failed = 0; } }); return fail(res, 401, 'That code didn’t work.'); }
  store.tx(() => { u.mfa.lastStep = step; });
  req.user = u; req.org = db().orgs.find(o => o.id === u.orgId); store.tx(() => audit(req, 'auth.login', '', 'with 2-step code'));
  res.json({ ok: true, csrf: createSession(req, res, u) });
});

// ---- Continue with Google ----
app.get('/api/public/auth-options', (req, res) => res.json({ google: google.ready() }));
app.get('/api/auth/google/start', S.limit('google', 150, 3600e3), (req, res) => {
  if (!google.ready()) return res.redirect(302, '/app#gerr=' + encodeURIComponent('Google sign-in isn’t available yet.'));
  const mode = req.query.mode === 'signup' ? 'signup' : 'login', orgName = clean(req.query.org, 80);
  if (mode === 'signup' && orgName.length < 2) return res.redirect(302, '/app#signup');
  google.start(res, { mode, orgName });
});
app.get('/api/auth/google/callback', S.limit('google-cb', 150, 3600e3), ah(async (req, res) => {
  const back = (msg, view = 'login') => res.redirect(302, `/app#gerr=${encodeURIComponent(msg)}&v=${view}`);
  let g; try { g = await google.finish(req, res); } catch (e) { return back(e.message); }
  const { profile: p, mode, orgName } = g;
  let u = db().users.find(x => x.email === p.email);
  if (!u) {
    if (mode !== 'signup' || orgName.length < 2) return back(`There’s no I Need HQ account for ${p.email}. Create a host account, or ask your team’s owner to invite this email.`, 'signup');
    const made = newHost(orgName, { email: p.email, name: p.name || p.email.split('@')[0], passHash: null, status: 'active', googleSub: p.sub });
    store.tx(d => { d.orgs.push(made.org); d.users.push(made.user); });
    u = made.user; req.auditOrg = u.orgId; req.auditActor = u.email; store.tx(() => audit(req, 'host.created', made.org.slug, 'with Google'));
    notifyOperator(`New host: ${made.org.name}`, [`${made.org.name} just created a host account with Google.`, `Owner: ${u.name} (${u.email})`, `Help code: ${made.org.code} · Trial ends ${String(made.org.subscription.trialEndsAt).slice(0, 10)}`]);
  } else {
    if (u.googleSub && u.googleSub !== p.sub) return back('This email is linked to a different Google account. Sign in with your password instead.');
    if (u.lockedUntil && Date.now() < new Date(u.lockedUntil)) return back('Too many failed attempts. Try again in 15 minutes.');
    if (!['active', 'unverified', 'invited'].includes(u.status)) return back('This account can’t sign in. Contact your team’s owner.');
    const linked = !u.googleSub;
    store.tx(d => {
      if (u.status !== 'active') { if (u.status === 'invited' && p.name && !u.name) u.name = p.name; u.status = 'active'; d.tokens = d.tokens.filter(t => !(t.userId === u.id && (t.type === 'verify' || t.type === 'invite'))); }
      u.googleSub = p.sub;
    });
    req.auditOrg = u.orgId; req.auditActor = u.email; if (linked) store.tx(() => audit(req, 'auth.google_linked', u.email));
    if (u.mfa?.enabled) return res.redirect(302, `/app#gmfa=${mfaTicket(u.id)}`);
  }
  req.user = u; req.org = db().orgs.find(o => o.id === u.orgId); store.tx(() => audit(req, 'auth.login', '', 'with Google'));
  createSession(req, res, u);
  res.redirect(302, '/app');
}));

app.post('/api/auth/logout', (req, res) => {
  if (req.session) store.tx(d => { d.sessions = d.sessions.filter(s => s !== req.session); });
  setSessionCookie(res, '', 0); res.json({ ok: true });
});
app.post('/api/auth/logout-all', auth, (req, res) => { killSessions(req.user.id); audit(req, 'auth.logout_all'); store.tx(() => {}); setSessionCookie(res, '', 0); res.json({ ok: true }); });

app.post('/api/auth/forgot', S.limit('forgot', 5, 3600e3), ah(async (req, res) => {
  const email = normEmail(req.body.email), u = db().users.find(x => x.email === email && x.status === 'active');
  if (u) {
    const token = S.randomToken(32);
    store.tx(d => { d.tokens = d.tokens.filter(t => !(t.type === 'reset' && t.userId === u.id)); d.tokens.push({ hash: S.sha256(token), type: 'reset', userId: u.id, expiresAt: new Date(Date.now() + 30 * 60e3).toISOString() }); });
    const link = `${config.APP_URL}/app#reset=${token}`;
    queueMail(email, simpleEmail('Reset your I Need HQ password', ['Use the button below to choose a new password. The link works once and expires in 30 minutes.', 'If you didn’t ask for this, you can ignore this email.'], { href: link, label: 'Reset password' }), { devLink: link });
  }
  res.json({ ok: true }); // same answer either way
}));
app.post('/api/auth/reset', S.limit('reset', 10, 3600e3), ah(async (req, res) => {
  const t = useToken('reset', req.body.token); if (!t) return fail(res, 400, 'This link is invalid or expired.');
  const u = userById(t.userId), org = db().orgs.find(o => o.id === u.orgId);
  const p = S.passwordProblem(req.body.password, u.email, u.name, org.name); if (p) return fail(res, 400, p);
  store.tx(() => { t.used = true; u.passHash = S.hashPassword(String(req.body.password)); u.failed = 0; u.lockedUntil = null; });
  killSessions(u.id); req.user = u; req.org = org; store.tx(() => audit(req, 'auth.password_reset'));
  queueMail(u.email, simpleEmail('Your password was changed', ['Your I Need HQ password was just reset and all other sessions were signed out. If this wasn’t you, contact your host owner immediately.']));
  res.json({ ok: true });
}));
app.post('/api/auth/accept-invite', S.limit('invite', 10, 3600e3), (req, res) => {
  const t = useToken('invite', req.body.token); if (!t) return fail(res, 400, 'This invite is invalid or expired. Ask your host to resend it.');
  const u = userById(t.userId), org = db().orgs.find(o => o.id === u.orgId);
  const name = clean(req.body.name, 80) || u.name;
  const p = S.passwordProblem(req.body.password, u.email, name, org.name); if (p) return fail(res, 400, p);
  store.tx(() => { t.used = true; u.name = name; u.passHash = S.hashPassword(String(req.body.password)); u.status = 'active'; });
  req.user = u; req.org = org; store.tx(() => audit(req, 'team.invite_accepted', u.email));
  res.json({ ok: true, csrf: createSession(req, res, u) });
});
app.get('/api/auth/invite-info', S.limit('invite-info', 20, 3600e3), (req, res) => {
  const t = useToken('invite', req.query.token); if (!t) return fail(res, 400, 'This invite is invalid or expired.');
  const u = userById(t.userId), org = db().orgs.find(o => o.id === u.orgId);
  res.json({ email: u.email, name: u.name, org: org.name });
});

app.post('/api/auth/password', auth, ah(async (req, res) => {
  const u = req.user;
  if (!u.passHash) return fail(res, 400, 'Your account signs in with Google and has no password yet. To set one, sign out and use “Forgot password?” with your email.');
  if (!S.verifyPassword(req.body.current, u.passHash)) return fail(res, 400, 'Current password is incorrect.');
  const p = S.passwordProblem(req.body.next, u.email, u.name, req.org.name); if (p) return fail(res, 400, p);
  store.tx(() => { u.passHash = S.hashPassword(String(req.body.next)); }); killSessions(u.id, req.session.idHash); audit(req, 'auth.password_changed'); store.tx(() => {});
  queueMail(u.email, simpleEmail('Your password was changed', ['Your I Need HQ password was changed and your other sessions were signed out. If this wasn’t you, reset your password now.']));
  res.json({ ok: true });
}));
app.post('/api/auth/mfa/setup', auth, ah(async (req, res) => {
  const secret = S.newTotpSecret(), u = req.user;
  store.tx(() => { u.mfaPending = S.encrypt(Buffer.from(secret), 'mfa:' + u.id).toString('base64'); });
  const uri = `otpauth://totp/${encodeURIComponent('I Need HQ:' + u.email)}?secret=${secret}&issuer=${encodeURIComponent('I Need HQ')}&digits=6&period=30`;
  res.json({ secret, svg: await QRCode.toString(uri, { type: 'svg', margin: 1, width: 200, color: { dark: '#011C55', light: '#ffffff' } }) });
}));
app.post('/api/auth/mfa/enable', auth, ah(async (req, res) => {
  const u = req.user; if (!u.mfaPending) return fail(res, 400, 'Start setup first.');
  const secret = S.decrypt(Buffer.from(u.mfaPending, 'base64'), 'mfa:' + u.id).toString();
  const step = S.verifyTotp(secret, clean(req.body.code, 6)); if (step < 0) return fail(res, 400, 'That code didn’t match. Check your phone’s clock and try again.');
  store.tx(() => { u.mfa = { enabled: true, secret: u.mfaPending, lastStep: step }; delete u.mfaPending; });
  audit(req, 'auth.mfa_enabled'); store.tx(() => {});
  queueMail(u.email, simpleEmail('Two-step verification is on', ['Two-step verification was turned on for your I Need HQ account.']));
  res.json({ ok: true });
}));
app.post('/api/auth/mfa/disable', auth, ah(async (req, res) => {
  const u = req.user;
  if (!u.mfa?.enabled) return res.json({ ok: true });
  if (config.REQUIRE_MFA_FOR_ADMINS && isStaff(u)) return fail(res, 403, 'Your host requires two-step verification for admins.');
  if (!S.verifyPassword(req.body.password, u.passHash)) return fail(res, 400, 'Password is incorrect.');
  if (S.verifyTotp(S.decrypt(Buffer.from(u.mfa.secret, 'base64'), 'mfa:' + u.id).toString(), clean(req.body.code, 6), u.mfa.lastStep) < 0) return fail(res, 400, 'That code didn’t work.');
  store.tx(() => { u.mfa = { enabled: false }; }); audit(req, 'auth.mfa_disabled'); store.tx(() => {});
  queueMail(u.email, simpleEmail('Two-step verification was turned off', ['Two-step verification was turned off for your I Need HQ account. If this wasn’t you, reset your password now.']));
  res.json({ ok: true });
}));
app.get('/api/auth/sessions', auth, (req, res) => {
  res.json(db().sessions.filter(s => s.userId === req.user.id).map(s => ({ current: s === req.session, createdAt: s.createdAt, lastSeen: s.lastSeen, ip: s.ip, ua: s.ua })));
});

// ======================= PUBLIC (requesters) =======================
app.get('/api/public/code/:code', S.limit('code', 100, 10 * 60e3), (req, res) => {
  const c = String(req.params.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const org = c.length === 6 && db().orgs.find(o => o.code === c);
  if (!org) return fail(res, 404, 'We couldn’t find that help code. Check it and try again.');
  res.json({ slug: org.slug, name: org.name });
});
app.get('/api/public/org/:slug', S.limit('org', 600, 60e3), (req, res) => {
  const org = orgBySlug(req.params.slug); if (!org) return fail(res, 404, 'This help page doesn’t exist.');
  res.json({ id: org.id, name: org.name, slug: org.slug, code: org.code, active: billing.isActive(org),
    categories: lastOther(org.categories.filter(k => catalog(org)[k])).map(k => ({ key: k, label: catalog(org)[k].label, icon: catalog(org)[k].icon || '🏷️', subs: catalog(org)[k].subs, custom: !CATEGORIES[k] })) });
});

app.post('/api/public/org/:slug/tickets', S.limit('ticket-ip', 100, 10 * 60e3), S.limit('ticket-org', 300, 3600e3, req => req.params.slug),
  (req, res, next) => { const org = orgBySlug(req.params.slug); if (!org) return fail(res, 404, 'Not found'); if (!billing.isActive(org)) return fail(res, 402, 'This help page is temporarily unavailable.'); req.org = org; next(); },
  humanCheck(req => 'ticket:' + req.org.id), ah(async (req, res) => {
  const b = req.body, org = req.org;
  const CAT = catalog(org), category = org.categories.includes(b.category) && CAT[b.category] ? b.category : null;
  if (!category) return fail(res, 400, 'Pick a category.');
  // "Something else" also takes a custom topic printed on the host's QR sign (e.g. "Elevator")
  const sub = CAT[category].subs.includes(b.sub) ? b.sub : (category === 'other' ? customTopic(b.sub) : null); if (!sub) return fail(res, 400, 'Pick an issue type.');
  const t = { name: clean(b.name, 80), email: normEmail(b.email), phone: clean(b.phone, 30).replace(/[^\d+()\-.\s]/g, ''),
    category, categoryLabel: CAT[category].label, sub, method: b.method === 'record' ? 'record' : 'type', description: clean(b.description, 3000), transcript: clean(b.transcript, 3000),
    location: clean(b.location, 120), started: WHEN.includes(b.started) ? b.started : 'Just now', urgency: SLA_HOURS[b.urgency] ? b.urgency : 'medium' };
  if (t.name.length < 2) return fail(res, 400, 'Enter your name.');
  if (!emailOk(t.email)) return fail(res, 400, 'Enter a valid email.');
  if (t.location.length < 2) return fail(res, 400, 'Enter a location.');
  // Voice input is speech-to-text in the browser: only text arrives. Audio files are not accepted.
  const photo = S.parseUpload(b.photo, 'photo');
  if (photo?.error) return fail(res, 400, photo.error);
  if (!t.description && !t.transcript) return fail(res, 400, 'Describe the issue in a few words.');
  const attachments = {};
  if (photo) attachments.photo = { id: store.putBlob(photo.buf), mime: photo.mime };
  const code = newTrackCode();
  let ticket;
  store.tx(d => {
    org.seq += 1;
    ticket = { ...t, orgId: org.id, id: 'IN-' + org.seq, status: 'new', createdAt: now(), dueAt: new Date(Date.now() + SLA_HOURS[t.urgency] * 3600e3).toISOString(),
      attachments, trackHash: trackHash(code), trackCode: code, watchers: [], notes: [], history: [{ at: now(), status: 'new', by: 'requester', text: 'Ticket submitted' }] };
    d.tickets.push(ticket);
    store.audit({ orgId: org.id, actor: 'requester', action: 'ticket.created', target: ticket.id, detail: `${sub} @ ${t.location}`, ip: req.ip });
  });
  const trackUrl = `${config.APP_URL}/track#${code}`;
  queueMail(t.email, ticketEmail(ticket, org, 'created', { trackUrl }), { orgId: org.id, ticket: ticket.id, event: 'created' });
  // Alert the host (owner and admins, always) and the team members assigned to this category, with every detail.
  const team = db().users.filter(u => u.orgId === org.id && u.status === 'active' && (isStaff(u) || u.categories.includes('*') || u.categories.includes(category)));
  queueMail(team.map(u => u.email), hostAlertEmail(ticket, org, { portalUrl: `${config.APP_URL}/app#portal` }), { orgId: org.id, ticket: ticket.id, event: 'team-alert' });
  notifyWebhook(org, `🆕 ${ticket.id} ${sub} @ ${t.location} [${t.urgency}]`);
  res.status(201).json({ id: ticket.id, trackCode: code });
}));

app.get('/api/public/org/:slug/duplicates', S.limit('dup', 120, 60e3), (req, res) => {
  const org = orgBySlug(req.params.slug); if (!org) return res.json([]);
  const sub = clean(req.query.sub, 60), loc = clean(req.query.location, 120).toLowerCase();
  res.json(db().tickets.filter(t => t.orgId === org.id && t.status !== 'complete' && t.sub === sub && t.location.toLowerCase() === loc)
    .slice(-3).map(t => ({ id: t.id, sub: t.sub, location: t.location, status: t.status, createdAt: t.createdAt })));
});
app.post('/api/public/org/:slug/follow', S.limit('follow', 5, 10 * 60e3),
  (req, res, next) => { req.org = orgBySlug(req.params.slug); return req.org ? next() : fail(res, 404, 'Not found'); },
  humanCheck(req => 'ticket:' + req.org.id), ah(async (req, res) => {
  const email = normEmail(req.body.email), t = db().tickets.find(x => x.orgId === req.org.id && x.id === clean(req.body.id, 20));
  if (!emailOk(email)) return fail(res, 400, 'Enter a valid email.');
  if (!t || t.status === 'complete') return fail(res, 404, 'That ticket is closed or doesn’t exist.');
  const code = newTrackCode();
  store.tx(() => { if (email !== t.email && !t.watchers.some(w => w.email === email)) t.watchers.push({ email, trackHash: trackHash(code), trackCode: code }); });
  queueMail(email, ticketEmail(t, req.org, 'created', { watcher: true, trackUrl: `${config.APP_URL}/track#${code}` }), { orgId: req.org.id, ticket: t.id, event: 'follow' });
  res.json({ ok: true, id: t.id, trackCode: code });
}));
function findByCode(code) {
  if (normCode(code).length !== 12) return null;
  const h = trackHash(code);
  return db().tickets.find(t => S.safeEqual(t.trackHash, h) || t.watchers.some(w => S.safeEqual(w.trackHash, h)));
}
app.post('/api/public/track', S.limit('track', 100, 15 * 60e3), (req, res) => {
  const t = findByCode(req.body.code); if (!t) return fail(res, 404, 'We couldn’t find a ticket with that tracking code.');
  res.json({ ...publicTicket(t), org: db().orgs.find(o => o.id === t.orgId)?.name, canRate: S.safeEqual(t.trackHash, trackHash(req.body.code)) });
});
app.post('/api/public/rate', S.limit('rate', 10, 15 * 60e3), (req, res) => {
  const t = findByCode(req.body.code), r = Math.round(+req.body.rating);
  if (!t || !S.safeEqual(t.trackHash, trackHash(req.body.code)) || t.status !== 'complete' || !(r >= 1 && r <= 5)) return fail(res, 400, 'Rating not accepted.');
  store.tx(() => { t.rating = r; store.audit({ orgId: t.orgId, actor: 'requester', action: 'ticket.rated', target: t.id, detail: `${r}★`, ip: req.ip }); });
  res.json({ ok: true, rating: r });
});

// ======================= TEAM: tickets =======================
// The portal asks every 15 seconds. When nothing has changed since this person's last copy, answer "not modified"
// straight away instead of rebuilding the list (that's most refreshes).
const ticketsSeen = new Map(); // userId → { rev, etag }
app.get('/api/tickets', auth, (req, res, next) => {
  const seen = ticketsSeen.get(req.user.id), inm = req.get('if-none-match');
  if (seen && seen.rev === store.rev && inm && inm === seen.etag) { res.set('ETag', seen.etag); res.set('Cache-Control', 'private, no-cache'); return res.status(304).end(); }
  const rev = store.rev, json = res.json.bind(res);
  res.json = body => { const s = JSON.stringify(body), etag = 'W/"' + S.sha256(s).slice(0, 24) + '"';
    if (ticketsSeen.size > 5000) ticketsSeen.clear();
    ticketsSeen.set(req.user.id, { rev, etag }); res.set('ETag', etag); res.set('Cache-Control', 'private, no-cache');
    if (inm === etag) return res.status(304).end();
    return res.type('json').send(s); };
  next();
});
app.get('/api/tickets', auth, (req, res) => {
  const visible = db().tickets.filter(t => canSee(req.user, t)), ids = new Set(visible.map(t => t.id));
  res.json({
    tickets: visible.map(teamTicket).reverse(),
    outbox: db().outbox.filter(m => m.orgId === req.org.id && ids.has(m.ticket)).slice(-80).reverse().map(m => ({ to: m.to, subject: m.subject, at: m.at, status: m.status, event: m.event, ticket: m.ticket })),
    log: db().audit.filter(a => a.orgId === req.org.id && a.action.startsWith('ticket.') && ids.has(a.target)).slice(-80).reverse().map(a => ({ at: a.at, text: `${a.target} ${a.action.split('.')[1]}${a.detail ? ' — ' + a.detail : ''} (${a.actor.replace(/ <.*>/, '')})` })),
  });
});
const ticketFor = (req, res) => {
  const t = db().tickets.find(x => x.orgId === req.org.id && x.id === 'IN-' + String(req.params.id).replace(/\D/g, ''));
  if (!t || !canSee(req.user, t)) { fail(res, 404, `No ticket ${String(req.params.id).slice(0, 20)} in your categories.`); return null; }
  return t;
};
function move(to) {
  return ah(async (req, res) => {
    const t = ticketFor(req, res); if (!t) return;
    if (to === 'progress' && t.status !== 'new') return fail(res, 409, `${t.id} is already ${t.status === 'progress' ? 'in progress' : 'complete'}.`);
    if (to === 'complete' && t.status !== 'progress') return fail(res, 409, t.status === 'new' ? `${t.id} hasn’t been started yet. Use Start solving first.` : `${t.id} is already complete.`);
    const by = req.user.name, resolution = clean(req.body.resolution, 1000);
    store.tx(() => {
      t.status = to; t.assigneeId = req.user.id; t.assigneeName = by;
      if (to === 'progress') { t.startedAt = now(); t.history.push({ at: now(), status: 'progress', by, text: `${by} started solving` }); }
      else { t.completedAt = now(); t.resolution = resolution; t.history.push({ at: now(), status: 'complete', by, text: `${by} marked it done${resolution ? ': ' + resolution : ''}` }); }
      audit(req, to === 'progress' ? 'ticket.started' : 'ticket.completed', t.id, resolution);
    });
    const ev = to === 'progress' ? 'started' : 'completed';
    // Requesters (and followers) are emailed when it's received and when it's done; "in progress" shows on the tracking page only, to save email volume.
    // Every update email carries the requester's own private tracking link.
    if (ev === 'completed' && t.email) queueMail(t.email, ticketEmail(t, req.org, ev, { trackUrl: t.trackCode ? `${config.APP_URL}/track#${t.trackCode}` : `${config.APP_URL}/track` }), { orgId: req.org.id, ticket: t.id, event: ev });
    if (ev === 'completed') for (const w of t.watchers) queueMail(w.email, ticketEmail(t, req.org, ev, { watcher: true, trackUrl: w.trackCode ? `${config.APP_URL}/track#${w.trackCode}` : undefined }), { orgId: req.org.id, ticket: t.id, event: ev });
    notifyWebhook(req.org, `${to === 'progress' ? '🛠' : '✅'} ${t.id} ${ev} by ${by}`);
    res.json(teamTicket(t));
  });
}
app.post('/api/tickets/:id/start', auth, activeSub, move('progress'));
app.post('/api/tickets/:id/complete', auth, activeSub, move('complete'));
app.post('/api/tickets/:id/note', auth, activeSub, (req, res) => {
  const t = ticketFor(req, res); if (!t) return;
  const text = clean(req.body.text, 1000); if (!text) return fail(res, 400, 'Empty note.');
  store.tx(() => { t.notes.push({ at: now(), by: req.user.name, text }); audit(req, 'ticket.note', t.id); });
  res.json(teamTicket(t));
});
app.get('/api/tickets/:id/attachment/:kind', auth, (req, res) => {
  const t = ticketFor(req, res); if (!t) return;
  const a = t.attachments?.[req.params.kind]; if (!a) return fail(res, 404, 'No attachment');
  res.set({ 'Content-Type': a.mime, 'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store' });
  res.send(store.getBlob(a.id));
});

// ======================= TEAM: QR codes =======================
app.get('/api/qr', auth, S.limit('qr', 300, 60e3), ah(async (req, res) => {
  const loc = clean(req.query.loc, 120), cat = req.org.categories.includes(req.query.cat) ? req.query.cat : '';
  const topic = cat === 'other' ? customTopic(req.query.topic) : '';
  if (cat === 'other' && req.query.topic && !topic) return fail(res, 400, 'Custom category: 2–40 letters, numbers, spaces and . , \' & ( ) / - only.');
  const url = `${config.APP_URL}/r/${req.org.slug}` + (loc || cat ? '?' + new URLSearchParams({ ...(loc && { loc }), ...(cat && { cat }), ...(topic && { topic }) }) : '');
  res.json({ url, svg: await QRCode.toString(url, { type: 'svg', margin: 1, width: 180, errorCorrectionLevel: 'M', color: { dark: '#011C55', light: '#ffffff' } }) });
}));

// ======================= TEAM: members (owner/admin) =======================
const memberView = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, categories: u.categories, status: u.status, mfa: !!u.mfa?.enabled, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt });
const customTopic = v => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return /^[\p{L}\p{N}][\p{L}\p{N} .,'&()\/-]{1,39}$/u.test(t) ? t : ''; };
const validCats = (org, cats) => { const c = [].concat(cats || []).filter(x => x === '*' || org.categories.includes(x)); return c.includes('*') ? ['*'] : [...new Set(c)]; };
app.get('/api/team', auth, role('owner', 'admin'), (req, res) => res.json({ members: db().users.filter(u => u.orgId === req.org.id).map(memberView), seats: req.org.subscription.seats, seatsUsed: seatsUsed(req.org) }));
app.post('/api/team', auth, role('owner', 'admin'), activeSub, S.limit('invite-send', 30, 3600e3), ah(async (req, res) => {
  const email = normEmail(req.body.email), name = clean(req.body.name, 80), r = req.body.role === 'admin' ? 'admin' : 'responder';
  if (r === 'admin' && req.user.role !== 'owner') return fail(res, 403, 'Only the owner can add admins.');
  if (!emailOk(email) || name.length < 2) return fail(res, 400, 'Enter a name and a valid email.');
  const categories = validCats(req.org, req.body.categories); if (!categories.length) return fail(res, 400, 'Assign at least one category.');
  if (seatsUsed(req.org) >= req.org.subscription.seats) return fail(res, 402, `All ${req.org.subscription.seats} seats are in use. Add seats under Billing.`, { seatsFull: true });
  if (db().users.some(u => u.email === email)) return fail(res, 409, 'That email already has an I Need HQ account.');
  const u = { id: uid(), orgId: req.org.id, email, name, role: r, categories, status: 'invited', failed: 0, createdAt: now(), passHash: null };
  const token = S.randomToken(32);
  store.tx(d => { d.users.push(u); d.tokens.push({ hash: S.sha256(token), type: 'invite', userId: u.id, expiresAt: new Date(Date.now() + 72 * 3600e3).toISOString() }); audit(req, 'team.invited', email, `${r}: ${categories.join(', ')}`); });
  const link = `${config.APP_URL}/app#invite=${token}`;
  queueMail(email, simpleEmail(`${req.user.name} invited you to ${req.org.name} on I Need HQ`, [`Hi ${name},`, `You’ve been added to the ${req.org.name} response team. Set your password to start handling requests. This invite expires in 72 hours.`], { href: link, label: 'Accept invite' }), { devLink: link });
  res.status(201).json(memberView(u));
}));
app.post('/api/team/:id/resend', auth, role('owner', 'admin'), S.limit('invite-resend', 10, 3600e3), (req, res) => {
  const u = db().users.find(x => x.id === req.params.id && x.orgId === req.org.id && x.status === 'invited');
  if (!u) return fail(res, 400, 'Only pending invites can be resent.');
  const token = S.randomToken(32);
  store.tx(d => { d.tokens = d.tokens.filter(t => !(t.type === 'invite' && t.userId === u.id)); d.tokens.push({ hash: S.sha256(token), type: 'invite', userId: u.id, expiresAt: new Date(Date.now() + 72 * 3600e3).toISOString() }); audit(req, 'team.invite_resent', u.email); });
  const link = `${config.APP_URL}/app#invite=${token}`;
  queueMail(u.email, simpleEmail(`${req.user.name} invited you to ${req.org.name} on I Need HQ`, [`Hi ${u.name},`, `You’ve been added to the ${req.org.name} response team. Set your password to start handling requests. This invite expires in 72 hours.`], { href: link, label: 'Accept invite' }), { devLink: link });
  res.json({ ok: true });
});
app.patch('/api/team/:id', auth, role('owner', 'admin'), (req, res) => {
  const u = db().users.find(x => x.id === req.params.id && x.orgId === req.org.id); if (!u) return fail(res, 404, 'Member not found.');
  if (u.role === 'owner' && req.user.role !== 'owner') return fail(res, 403, 'You can’t change the owner.');
  const changes = [];
  if (req.body.categories) { const c = validCats(req.org, req.body.categories); if (!c.length) return fail(res, 400, 'Assign at least one category.'); u.categories = u.role === 'owner' ? ['*'] : c; changes.push('categories=' + u.categories.join(',')); }
  if (req.body.role && u.role !== 'owner') { if (req.user.role !== 'owner') return fail(res, 403, 'Only the owner can change roles.'); u.role = req.body.role === 'admin' ? 'admin' : 'responder'; changes.push('role=' + u.role); }
  if (req.body.status && u.role !== 'owner' && u.id !== req.user.id) {
    if (req.body.status === 'disabled') { u.status = 'disabled'; killSessions(u.id); changes.push('disabled'); }
    if (req.body.status === 'active' && u.status === 'disabled') { if (seatsUsed(req.org) >= req.org.subscription.seats) return fail(res, 402, 'No free seats.'); u.status = u.passHash ? 'active' : 'invited'; changes.push('enabled'); }
  }
  store.tx(() => audit(req, 'team.updated', u.email, changes.join('; ')));
  res.json(memberView(u));
});
app.delete('/api/team/:id', auth, role('owner', 'admin'), (req, res) => {
  const u = db().users.find(x => x.id === req.params.id && x.orgId === req.org.id);
  if (!u || u.role === 'owner' || u.id === req.user.id) return fail(res, 400, 'That member can’t be removed.');
  if (u.role === 'admin' && req.user.role !== 'owner') return fail(res, 403, 'Only the owner can remove admins.');
  store.tx(d => { d.users = d.users.filter(x => x !== u); d.sessions = d.sessions.filter(s => s.userId !== u.id); d.tokens = d.tokens.filter(t => t.userId !== u.id); audit(req, 'team.removed', u.email); });
  res.json({ ok: true });
});
app.patch('/api/org', auth, role('owner', 'admin'), (req, res) => {
  const name = clean(req.body.name, 80), cats = [...new Set([].concat(req.body.categories || []).filter(k => catalog(req.org)[k]))];
  store.tx(() => { if (name.length >= 2) req.org.name = name; if (cats.length) req.org.categories = lastOther(cats); audit(req, 'org.updated', '', `name=${req.org.name}; categories=${req.org.categories.join(',')}`); });
  res.json(orgSummary(req.org));
});
// Custom categories: hosts can add their own (e.g. "Kitchen"), shown on the help page and assignable to team members.
app.post('/api/org/categories', auth, role('owner', 'admin'), (req, res) => {
  const label = customTopic(req.body.label);
  if (!label) return fail(res, 400, 'Category name: 2–40 letters, numbers, spaces and . , \' & ( ) / - only.');
  const all = catalog(req.org), same = Object.keys(all).find(k => all[k].label.toLowerCase() === label.toLowerCase());
  if (same) { if (!req.org.categories.includes(same)) store.tx(() => { req.org.categories.push(same); audit(req, 'category.enabled', same, all[same].label); });
    return res.json({ key: same, org: orgSummary(req.org), catalog: catalog(req.org), existed: true }); }
  if (Object.keys(req.org.customCats || {}).length >= MAX_CUSTOM_CATS) return fail(res, 400, `You can have up to ${MAX_CUSTOM_CATS} custom categories.`);
  const base = 'c_' + (label.toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'cat');
  let key = base; for (let i = 2; all[key]; i++) key = `${base}_${i}`;
  store.tx(() => { req.org.customCats = { ...(req.org.customCats || {}), [key]: { label, subs: ['General'] } }; req.org.categories.push(key); audit(req, 'category.added', key, label); });
  res.status(201).json({ key, org: orgSummary(req.org), catalog: catalog(req.org) });
});
app.delete('/api/org/categories/:key', auth, role('owner', 'admin'), (req, res) => {
  const key = String(req.params.key), c = (req.org.customCats || {})[key];
  if (!c) return fail(res, 404, 'Only custom categories can be deleted. Built-in ones can be switched off instead.');
  if (req.org.categories.filter(k => k !== key).length === 0) return fail(res, 400, 'Keep at least one category on.');
  store.tx(d => {
    const { [key]: _, ...rest } = req.org.customCats; req.org.customCats = rest;
    req.org.categories = req.org.categories.filter(k => k !== key);
    for (const u of d.users) if (u.orgId === req.org.id && u.categories.includes(key)) { u.categories = u.categories.filter(k => k !== key); }
    audit(req, 'category.deleted', key, c.label);
  });
  res.json({ org: orgSummary(req.org), catalog: catalog(req.org) });
});
// Email the people who use the building their help link + help code (owner/admin). One message each, capped per day.
app.post('/api/org/share-link', auth, role('owner', 'admin'), S.limit('share', 20, 3600e3), (req, res) => {
  const org = req.org, b = req.body || {};
  const typed = String(b.emails || '').split(/[\s,;]+/).map(normEmail).filter(Boolean);
  const bad = typed.filter(e => !emailOk(e));
  if (bad.length) return fail(res, 400, `These don’t look like email addresses: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '…' : ''}`);
  const past = b.includePast ? db().tickets.filter(t => t.orgId === org.id).flatMap(t => [t.email, ...(t.watchers || []).map(w => w.email)]).map(normEmail).filter(emailOk) : [];
  const list = [...new Set([...typed, ...past])];
  if (!list.length) return fail(res, 400, 'Add at least one email address.');
  const today = new Date().toISOString().slice(0, 10), sent = (org.shareLog?.day === today ? org.shareLog.count : 0), left = Math.max(0, config.SHARE_LINK_DAILY_MAX - sent);
  const note = clean(b.note, 500);
  if (!b.confirm) return res.json({ preview: { recipients: list.length, typed: typed.length, past: past.length ? new Set(past).size : 0, leftToday: left } });
  if (list.length > left) return fail(res, 400, left ? `You can email ${left} more ${left === 1 ? 'person' : 'people'} today (limit ${config.SHARE_LINK_DAILY_MAX} a day). Remove some addresses or send the rest tomorrow.` : `You’ve reached today’s limit of ${config.SHARE_LINK_DAILY_MAX} emails. Try again tomorrow.`);
  const msg = helpLinkEmail(org, { link: `${config.APP_URL}/r/${org.slug}`, code: org.code, note, helpUrl: `${config.APP_URL}/help`, sender: req.user.name });
  store.tx(() => { org.shareLog = { day: today, count: sent + list.length }; audit(req, 'org.link_shared', '', `Help link emailed to ${list.length} ${list.length === 1 ? 'person' : 'people'}`); });
  queueMail(list, { ...msg, replyTo: req.user.email }, { orgId: org.id, event: 'share-link' });
  res.json({ ok: true, sent: list.length, leftToday: left - list.length });
});
app.get('/api/audit', auth, role('owner', 'admin'), (req, res) => {
  const mine = db().audit.filter(a => a.orgId === req.org.id);
  if (req.query.all === '1') audit(req, 'audit.exported', '', `${mine.length} entries`);
  res.json({ intact: store.verifyAudit(), total: mine.length,
    entries: (req.query.all === '1' ? mine : mine.slice(-300)).reverse().map(({ prev, hash, orgId, ...a }) => ({ id: hash, ...a })) });
});

// ======================= PRIVACY: removing personal details (privacy policy §8–9) =======================
// Records are never deleted on request: the person's name, email, phone and IP address are removed, and the record
// itself stays for its normal retention period. Whoever does it must sign: their full name, password, and
// two-step code (if they use one). The signature is stored on a note in the log.
const KEEP = new Set(['audit.deleted', 'data.erased', 'audit.retention', 'data.redacted', 'audit.redacted']);
const REMOVED = '[removed on request]';
const GENERIC_ACTORS = new Set(['requester', 'public', 'system', 'stripe']);
const EMAIL_RX = /[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}/gi, PHONE_RX = /\+?\d[\d\s().-]{6,}\d/g;
function signOff(req) {
  const u = req.user, b = req.body || {};
  const sig = clean(b.signature, 80).replace(/\s+/g, ' ').toLowerCase();
  if (!sig || sig !== u.name.replace(/\s+/g, ' ').trim().toLowerCase()) return `Sign by typing your full name exactly as it appears on your account (${u.name}).`;
  if (!u.passHash) return 'Your account signs in with Google and has no password yet. To set one, sign out and use “Forgot password?” with your email.'.replace('To set one', 'To sign, set one first');
  if (!S.verifyPassword(String(b.password || '').slice(0, 200), u.passHash)) return 'Password is incorrect.';
  if (u.mfa?.enabled) {
    const step = S.verifyTotp(S.decrypt(Buffer.from(u.mfa.secret, 'base64'), 'mfa:' + u.id).toString(), clean(b.code, 6), u.mfa.lastStep ?? -1);
    if (step < 0) return 'That two-step code didn’t match. Use the current code from your authenticator app.';
    store.tx(() => { u.mfa.lastStep = step; });
  }
  return null;
}
/** Strip personal details from one log record; the record itself stays. `who` = specific emails to scrub (optional). */
function redactEntry(e, who = []) {
  const scrub = v => { let t = String(v ?? ''); for (const w of who) t = t.split(w).join(REMOVED); return t.replace(EMAIL_RX, REMOVED).replace(PHONE_RX, REMOVED); };
  if (!GENERIC_ACTORS.has(e.actor)) e.actor = REMOVED;
  e.target = EMAIL_RX.test(String(e.target)) ? REMOVED : e.target; EMAIL_RX.lastIndex = 0;
  e.detail = scrub(e.detail); e.ip = ''; e.redacted = now();
}
// Remove personal details from one activity-log record.
app.post('/api/audit/:id/redact', auth, role('owner', 'admin'), S.limit('sign', 10, 15 * 60e3), (req, res) => {
  const e = db().audit.find(a => a.hash === req.params.id && a.orgId === req.org.id);
  if (!e) return fail(res, 404, 'That record no longer exists. Reload the log.');
  if (KEEP.has(e.action)) return fail(res, 400, 'This is a record of a removal. It has no personal details and is kept as the trail.');
  if (e.redacted) return fail(res, 400, 'Personal details were already removed from this record.');
  const bad = signOff(req); if (bad) return fail(res, 400, bad);
  const reason = ['request', 'mistake', 'other'].includes(req.body.reason) ? req.body.reason : 'other';
  store.tx(() => { redactEntry(e); store.resealAudit();
    audit(req, 'audit.redacted', '', `Personal details removed from 1 record (${e.action}, ${e.at.slice(0, 16).replace('T', ' ')} UTC) · reason: ${reason} · signed: ${req.user.name}`); });
  res.json({ ok: true });
});
// Everything about one person (by email): their tickets, follows, emails sent to them, log records about them.
function personData(org, email) {
  const d = db(), mineT = d.tickets.filter(t => t.orgId === org.id && (t.email === email || (t.watchers || []).some(w => w.email === email)));
  const own = new Set(mineT.filter(t => t.email === email).map(t => t.id)), followed = mineT.filter(t => !own.has(t.id)).map(t => t.id);
  const logs = d.audit.filter(a => a.orgId === org.id && !KEEP.has(a.action) && (a.actor.toLowerCase().includes(email) || String(a.target).toLowerCase() === email || String(a.detail).toLowerCase().includes(email) || (own.has(a.target) && a.action === 'ticket.created')));
  const mail = d.outbox.filter(m => m.orgId === org.id && [].concat(m.to).some(x => String(x).toLowerCase() === email));
  return { own, followed, logs, mail };
}
app.post('/api/privacy/person', auth, role('owner', 'admin'), S.limit('erase', 60, 3600e3), (req, res) => {
  const email = normEmail(req.body.email); if (!emailOk(email)) return fail(res, 400, 'Enter a valid email address.');
  if (db().users.some(u => u.orgId === req.org.id && u.email === email)) return fail(res, 400, 'That’s a member of your team. Remove them under Team first, then remove their details here.');
  const p = personData(req.org, email), counts = { tickets: p.own.size, following: p.followed.length, logs: p.logs.length, emails: p.mail.length };
  if (!req.body.confirm) return res.json({ preview: counts });
  const bad = signOff(req); if (bad) return fail(res, 400, bad);
  store.tx(d => {
    for (const t of d.tickets) {
      if (p.own.has(t.id)) { const ph = t.phone; t.name = REMOVED; t.email = ''; t.phone = ''; t.redacted = now();
        for (const f of ['description', 'transcript']) { let v = String(t[f] || '').split(email).join(REMOVED); if (ph && ph.length >= 7) v = v.split(ph).join(REMOVED); t[f] = v; } }
      if (p.followed.includes(t.id)) t.watchers = (t.watchers || []).filter(w => w.email !== email);
    }
    for (const e of p.logs) redactEntry(e, [email]);
    for (const m of p.mail) m.to = [].concat(m.to).map(x => String(x).toLowerCase() === email ? REMOVED : x);
    store.resealAudit();
    audit(req, 'data.redacted', '', `A person’s name, email, phone and IP were removed on request from ${counts.tickets} ticket(s), ${counts.following} follow(s), ${counts.logs} log record(s), ${counts.emails} email record(s); the records are kept · signed: ${req.user.name}`);
  });
  res.json({ ok: true, removed: counts });
});
function eraseTickets(d, ids) {
  for (const t of d.tickets) if (ids.has(t.id)) for (const a of Object.values(t.attachments || {})) store.delBlob(a.id);
  d.tickets = d.tickets.filter(t => !ids.has(t.id));
}
// Close a host account: deletes the organization and everything in it, immediately (backups age out within 14 days).
app.post('/api/org/close', auth, role('owner'), S.limit('close', 10, 3600e3), (req, res) => {
  const org = req.org, s = org.subscription;
  if (String(req.body.confirm || '').trim() !== org.name) return fail(res, 400, `Type your organization’s name (“${org.name}”) exactly to confirm.`);
  if (s.stripeSubscriptionId && ['active', 'trialing', 'past_due'].includes(s.status)) return fail(res, 400, 'Cancel your paid subscription first (Billing → Manage subscription), then close the account.');
  const bad = signOff(req); if (bad) return fail(res, 400, bad);
  store.tx(d => {
    const users = new Set(d.users.filter(u => u.orgId === org.id).map(u => u.id));
    eraseTickets(d, new Set(d.tickets.filter(t => t.orgId === org.id).map(t => t.id)));
    d.users = d.users.filter(u => !users.has(u.id)); d.sessions = d.sessions.filter(x => !users.has(x.userId)); d.tokens = d.tokens.filter(t => !users.has(t.userId));
    d.outbox = d.outbox.filter(m => m.orgId !== org.id); d.audit = d.audit.filter(a => a.orgId !== org.id); d.orgs = d.orgs.filter(o => o !== org);
    store.resealAudit();
    store.audit({ orgId: '', actor: 'system', action: 'org.deleted', target: org.id, detail: `Host closed its account; all its data was deleted · signed by its owner`, ip: '' });
  });
  setSessionCookie(res, '', 0); res.json({ ok: true });
});

// ======================= RETENTION: automatic clean-up (privacy policy §8) =======================
function housekeeping() {
  const t = Date.now(), auditCut = new Date(t - config.AUDIT_RETENTION_DAYS * 864e5).toISOString(), mailCut = new Date(t - config.OUTBOX_RETENTION_DAYS * 864e5).toISOString();
  const d = db(), before = { s: d.sessions.length, k: d.tokens.length, m: d.outbox.length, a: d.audit.length };
  const live = x => t - new Date(x.lastSeen) <= config.SESSION_IDLE_MIN * 60e3 && t - new Date(x.createdAt) <= config.SESSION_MAX_HOURS * 3600e3;
  const old = d.audit.filter(a => a.at < auditCut && a.action !== 'audit.retention').length;
  if (d.sessions.some(x => !live(x)) || d.tokens.some(k => t > new Date(k.expiresAt)) || d.outbox.some(m => m.status !== 'queued' && m.at < mailCut) || old) store.tx(d => {
    d.sessions = d.sessions.filter(live);
    d.tokens = d.tokens.filter(k => t <= new Date(k.expiresAt));
    d.outbox = d.outbox.filter(m => m.status === 'queued' || m.at >= mailCut);
    if (old) { d.audit = d.audit.filter(a => a.at >= auditCut || a.action === 'audit.retention'); store.resealAudit();
      store.audit({ orgId: '', actor: 'system', action: 'audit.retention', target: '', detail: `${old} record(s) older than ${config.AUDIT_RETENTION_DAYS} days deleted`, ip: '' }); }
  });
  return { sessions: before.s - db().sessions.length, tokens: before.k - db().tokens.length, emails: before.m - db().outbox.length, logs: old };
}
housekeeping(); setInterval(housekeeping, 6 * 3600e3).unref();

// Visit counter (daily totals only, see visits.js): counted in memory, saved at most once a minute and on shutdown.
let visitsDirty = false;
function visitUpkeep() {
  const mailed = db().visitsMailed, lines = visits.weekly(db());
  if (!visitsDirty && mailed === db().visitsMailed) return;
  visitsDirty = false;
  store.tx(d => visits.prune(d), { quiet: true });
  if (lines) notifyOperator('Visits last week', lines);
}
visitUpkeep(); setInterval(visitUpkeep, 60e3).unref();

// ======================= BILLING (owner only) — one subscription per host =======================
const stripeReady = () => !!(config.STRIPE_SECRET_KEY && (config.STRIPE_PRICE_MONTHLY || config.STRIPE_PRICE_YEARLY) && config.STRIPE_WEBHOOK_SECRET);
app.get('/api/billing', auth, role('owner'), ah(async (req, res) => {
  const s = req.org.subscription;
  // Subscriptions saved before cancellation dates were tracked: look them up once. If Stripe is slow, show what we have.
  if (config.BILLING_MODE === 'stripe' && s.stripeSubscriptionId && !s.stripeStatus) await billing.refresh(store, req.org, 4000).catch(e => console.error('[billing] refresh', e.message));
  res.json({ ...orgSummary(req.org), cancelAt: s.cancelAt || null, endedAt: s.endedAt || null, unpaid: s.stripeStatus === 'unpaid', mode: config.BILLING_MODE, stripeReady: stripeReady(), minSeats: config.MIN_SEATS,
  interval: req.org.subscription.interval || null,
  prices: { month: { perSeat: config.PRICE_MONTHLY_USD, available: config.BILLING_MODE !== 'stripe' || !!config.STRIPE_PRICE_MONTHLY },
            year: { perSeat: config.PRICE_YEARLY_USD, available: config.BILLING_MODE !== 'stripe' || !!config.STRIPE_PRICE_YEARLY } } });
}));
app.post('/api/billing/seats', auth, role('owner'), ah(async (req, res) => {
  const seats = Math.floor(+req.body.seats), min = req.org.subscription.plan === 'paid' ? config.MIN_SEATS : 1;
  if (!(seats >= min && seats <= config.MAX_SEATS)) return fail(res, 400, `Choose between ${min} and ${config.MAX_SEATS} seats.`);
  if (seats < seatsUsed(req.org)) return fail(res, 400, `You have ${seatsUsed(req.org)} members. Remove or disable members before going below that.`);
  if (config.BILLING_MODE !== 'dev' && req.org.subscription.status === 'trialing') return fail(res, 400, 'Start your subscription first; trials include ' + config.TRIAL_SEATS + ' seats.');
  await billing.setSeats(req.org, seats);
  store.tx(() => audit(req, 'billing.seats', String(seats)));
  res.json(orgSummary(req.org));
}));
app.post('/api/billing/checkout', auth, role('owner'), ah(async (req, res) => {
  if (config.BILLING_MODE !== 'stripe') {
    // local/dev: simulate a paid subscription so the whole product can be tested end to end
    store.tx(() => { Object.assign(req.org.subscription, { status: 'active', plan: 'paid', cancelAt: null, endedAt: null, interval: req.body.interval === 'year' ? 'year' : 'month', seats: Math.max(config.MIN_SEATS, Math.floor(+req.body.seats) || 0, seatsUsed(req.org)), currentPeriodEnd: new Date(Date.now() + 30 * 864e5).toISOString() }); audit(req, 'billing.dev_activate'); });
    return res.json({ ok: true, dev: true });
  }
  if (!stripeReady()) return fail(res, 503, 'Online payment isn’t switched on yet. Your trial keeps working; contact I Need HQ support to extend it.');
  const interval = req.body.interval === 'year' ? 'year' : 'month';
  const seats = Math.min(config.MAX_SEATS, Math.max(config.MIN_SEATS, seatsUsed(req.org), Math.floor(+req.body.seats) || 1));
  store.tx(() => audit(req, 'billing.checkout_started', '', `${seats} seat${seats === 1 ? '' : 's'}, billed ${interval}ly`));
  res.json({ url: await billing.checkoutUrl(store, req.org, req.user, seats, interval) });
}));
app.post('/api/billing/resume', auth, role('owner'), ah(async (req, res) => {
  await billing.resume(store, req.org);
  store.tx(() => audit(req, 'billing.resumed', '', 'Scheduled cancellation stopped'));
  res.json(orgSummary(req.org));
}));
app.post('/api/billing/portal', auth, role('owner'), ah(async (req, res) => res.json({ url: await billing.portalUrl(req.org) })));

// ======================= PAGES & STATIC =======================
const pub = path.join(__dirname, '..', 'public');
// Responsible-disclosure contact (RFC 9116). Served explicitly because dot-folders are blocked below.
app.get('/.well-known/security.txt', (req, res) => res.type('text').send(
  `Contact: mailto:elvizbiz@gmail.com\nExpires: ${new Date(Date.now() + 365 * 864e5).toISOString()}\nPreferred-Languages: en\nCanonical: ${config.APP_URL}/.well-known/security.txt\n`));
const page = (f, name) => (req, res) => { visits.count(db(), req, name); visitsDirty = true; res.set('Cache-Control', 'no-cache').sendFile(path.join(pub, f)); };
app.get('/', page('request.html', 'Home'));
app.get('/app', page('app.html', 'Team app'));
app.get('/track', page('request.html', 'Track a ticket'));
app.get('/privacy', page('privacy.html', 'Privacy'));
app.get('/help', page('help.html', 'How to use'));
app.get('/r/:slug', page('request.html', 'Host help page'));   // which host is not recorded
// Pages, scripts and styles are always revalidated (ETag → fast 304), so an update can never pair a new page
// with an old cached script. Images can be cached for a day.
// Tutorial videos: plain files with range requests (seeking), cached for a week. Names are fixed in media.json.
app.use('/media', express.static(config.MEDIA_DIR, { index: false, dotfiles: 'deny', maxAge: '7d', acceptRanges: true }), (req, res) => res.status(404).end());
app.use(express.static(pub, { index: false, dotfiles: 'deny', etag: true, lastModified: true,
  setHeaders: (res, file) => res.set('Cache-Control', /\.(png|jpe?g|webp|svg|ico)$/i.test(file) ? 'public, max-age=86400' : 'no-cache') }));
app.use('/api', (req, res) => fail(res, 404, 'Not found'));
app.use((req, res) => res.status(404).sendFile(path.join(pub, 'request.html')));

// never leak stack traces
app.use((err, req, res, _next) => {
  if (err.type === 'entity.too.large') return fail(res, 413, 'That upload is too large.');
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'Malformed request.');
  console.error('[error]', err.message);
  fail(res, 500, err.expose ? err.message : (/billing|subscription|seats/i.test(err.message) ? err.message : 'Something went wrong. Please try again.'));
});

module.exports = { housekeeping, app, store, mailer, drainMail };
