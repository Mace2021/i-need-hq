'use strict';
// Security & flow tests.  Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os'), fs = require('fs'), path = require('path'), crypto = require('crypto');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ihq-test-'));
process.env.POW_BITS = '8'; process.env.POW_MIN_AGE_MS = '0';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_123';
process.env.TRIAL_SEATS = '3';
process.env.OPERATOR_EMAIL = 'ops@example.com';
process.env.GOOGLE_CLIENT_ID = 'cid.apps.googleusercontent.com'; process.env.GOOGLE_CLIENT_SECRET = 'gsecret';
{ const md = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'ihq-media-')); require('fs').writeFileSync(require('path').join(md, 'clip.mp4'), Buffer.alloc(5000, 7)); process.env.MEDIA_DIR = md; }
const { app, store, mailer, drainMail, housekeeping } = require('../app');
const S = require('../security');

let base, srv;
test.before(() => new Promise(r => { srv = app.listen(0, () => { base = `http://127.0.0.1:${srv.address().port}`; r(); }); }));
test.after(() => srv.close());

// --- tiny client with a cookie jar + CSRF token
function client() {
  let cookie = '', csrf = '';
  const c = async (method, p, body, headers = {}) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }), ...(csrf && { 'x-csrf-token': csrf }), ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    const j = await r.json().catch(() => ({}));
    if (j.csrf) csrf = j.csrf;
    return { s: r.status, b: j, h: r.headers };
  };
  c.drop = () => { csrf = ''; }; c.setCsrf = v => { csrf = v; }; c.cookie = () => cookie;
  return c;
}
async function solved(c, scope) {
  const { b } = await c('GET', `/api/public/challenge?scope=${encodeURIComponent(scope)}`);
  let n = 0; while (S.leadingZeroBits(S.sha256(`${b.challenge}:${n}`)) < b.bits) n++;
  return { challenge: b.challenge, nonce: String(n) };
}
const lastLinkNow = (email, kind) => [...mailer.sent].reverse().find(m => m.to.includes(email) && m.devLink?.includes(kind))?.devLink.split('=')[1];
const PW = 'Correct-Horse-Battery-77';
async function lastLink(email, kind) { await drainMail(); return lastLinkNow(email, kind); }
async function newHost(tag) {
  const c = client(), email = `owner-${tag}@example.com`;
  const r = await c('POST', '/api/auth/signup', { orgName: `Host ${tag}`, name: `Owner ${tag}`, email, password: PW, ...(await solved(c, 'signup')) });
  assert.equal(r.s, 200, JSON.stringify(r.b));
  const v = await c('POST', '/api/auth/verify', { token: await lastLink(email, 'verify') }); assert.equal(v.s, 200);
  const me = await c('GET', '/api/auth/me');
  return { c, email, org: me.b.org };
}
async function ticket(slug, orgId, data) {
  const pc = client();
  return pc('POST', `/api/public/org/${slug}/tickets`, { name: 'Alex Req', email: 'req@example.com', category: 'tech', sub: 'Printer', method: 'type', description: 'Jammed', location: 'Office #22', started: 'Just now', urgency: 'high', ...data, ...(await solved(pc, 'ticket:' + orgId)) });
}

let A, B;
test('host signup needs email verification and a human check', async () => {
  const c = client();
  const noPow = await c('POST', '/api/auth/signup', { orgName: 'X', name: 'Y Person', email: 'x@example.com', password: PW });
  assert.equal(noPow.s, 400, 'signup without proof-of-work is rejected');
  const weak = await c('POST', '/api/auth/signup', { orgName: 'Weak Co', name: 'Wes', email: 'w@example.com', password: 'password123', ...(await solved(c, 'signup')) });
  assert.match(weak.b.error, /12 characters|too common/);
  A = await newHost('a'); B = await newHost('b');
  assert.equal(A.org.subscription.status, 'trialing'); assert.equal(A.org.subscription.seats, 3);
});

test('unverified accounts cannot sign in; wrong passwords lock the account', async () => {
  const c = client(), email = 'unv@example.com';
  await c('POST', '/api/auth/signup', { orgName: 'Unv Org', name: 'Una Verified', email, password: PW, ...(await solved(c, 'signup')) });
  assert.equal((await client()('POST', '/api/auth/login', { email, password: PW })).s, 403);
  const x = client();
  for (let i = 0; i < 5; i++) assert.equal((await x('POST', '/api/auth/login', { email: A.email, password: 'wrong-password-123' })).s, 401);
  assert.equal((await x('POST', '/api/auth/login', { email: A.email, password: PW })).s, 423, 'locked after 5 failures');
  const u = store.d.users.find(u => u.email === A.email); store.tx(() => { u.lockedUntil = null; });
  assert.equal((await x('POST', '/api/auth/login', { email: 'nobody@example.com', password: PW })).b.error, 'Email or password is incorrect.', 'no account enumeration');
});

test('portal, QR and team endpoints require sign-in; CSRF token required for changes', async () => {
  const anon = client();
  for (const p of ['/api/tickets', '/api/qr?loc=x', '/api/team', '/api/billing', '/api/audit']) assert.equal((await anon('GET', p)).s, 401, p);
  const r = await ticket(A.org.slug, A.org.id, {}); assert.equal(r.s, 201);
  A.c.drop();
  assert.equal((await A.c('POST', '/api/tickets/IN-1001/start', {})).s, 403, 'missing CSRF token');
  assert.equal((await A.c('POST', '/api/tickets/IN-1001/start', {}, { origin: 'https://evil.example' })).s, 403, 'cross-site origin');
  const me = await A.c('GET', '/api/auth/me'); A.c.setCsrf(me.b.csrf);
  assert.equal((await A.c('GET', '/api/qr?loc=Office%20%2322')).s, 200);
});

test('full ticket flow emails the requester when received and when done (not when started); tracking needs the secret code', async () => {
  const r = await ticket(A.org.slug, A.org.id, { sub: 'Email' }); const { id, trackCode } = r.b;
  assert.equal((await A.c('POST', `/api/tickets/${id}/complete`, {})).s, 409, 'cannot finish before starting');
  assert.equal((await A.c('POST', `/api/tickets/${id}/start`, {})).b.status, 'progress');
  assert.equal((await A.c('POST', `/api/tickets/${id}/complete`, { resolution: 'Fixed' })).b.status, 'complete');
  await drainMail();
  const steps = store.d.outbox.filter(m => m.ticket === id && m.to.includes('req@example.com')).map(m => m.event);
  assert.deepEqual(steps, ['created', 'completed']);
  const pub = client();
  assert.equal((await pub('POST', '/api/public/track', { code: 'AAAA-BBBB-CCCC' })).s, 404);
  const tr = await pub('POST', '/api/public/track', { code: trackCode });
  assert.equal(tr.b.status, 'complete'); assert.equal(tr.b.history.length, 3);
  assert.equal(tr.b.email, undefined, 'no requester PII on public tracking');
});

test('tenant isolation: host B can never see or act on host A tickets', async () => {
  const listB = await B.c('GET', '/api/tickets');
  assert.equal(listB.b.tickets.length, 0);
  assert.equal((await B.c('POST', '/api/tickets/IN-1001/start', {})).s, 404);
  assert.equal((await B.c('GET', '/api/tickets/IN-1001/attachment/photo')).s, 404);
});

test('seats + category scoping: responders only see and act on their categories', async () => {
  const inv = await A.c('POST', '/api/team', { name: 'Tess Tech', email: 'tess@example.com', role: 'responder', categories: ['tech'] });
  assert.equal(inv.s, 201);
  await A.c('POST', '/api/team', { name: 'Bo Build', email: 'bo@example.com', role: 'responder', categories: ['building'] });
  const full = await A.c('POST', '/api/team', { name: 'Extra One', email: 'extra@example.com', categories: ['tech'] });
  assert.equal(full.s, 402, 'trial has 3 seats: owner + 2');
  const t = client(); const info = await t('GET', `/api/auth/invite-info?token=${await lastLink('tess@example.com', 'invite')}`); assert.equal(info.b.org, 'Host a');
  assert.equal((await t('POST', '/api/auth/accept-invite', { token: await lastLink('tess@example.com', 'invite'), password: 'Blue-Kettle-Orbit-4491' })).s, 200);
  const building = await ticket(A.org.slug, A.org.id, { category: 'building', sub: 'Lighting', location: 'Hall' });
  const tech = await ticket(A.org.slug, A.org.id, { category: 'tech', sub: 'Phone', location: 'Desk 4' });
  const list = await t('GET', '/api/tickets');
  assert.ok(list.b.tickets.every(x => x.category === 'tech'), 'only tech tickets visible');
  assert.equal((await t('POST', `/api/tickets/${building.b.id}/start`, {})).s, 404, 'cannot start other category');
  assert.equal((await t('POST', `/api/tickets/${tech.b.id}/start`, {})).s, 200);
  assert.equal((await t('GET', '/api/team')).s, 403, 'responders cannot manage team');
  assert.equal((await t('GET', '/api/billing')).s, 403, 'responders cannot see billing');
  await drainMail();
  assert.ok(mailer.sent.some(m => m.to.includes('tess@example.com') && /New high ticket/.test(m.subject)), 'tech member alerted');
  assert.ok(!mailer.sent.some(m => m.to.includes('bo@example.com') && /Phone/.test(m.subject)), 'building member not alerted for tech');
});

test('one subscription per host; owner adds seats', async () => {
  assert.equal((await A.c('POST', '/api/billing/seats', { seats: 1 })).s, 400, 'cannot drop below members in use');
  const s = await A.c('POST', '/api/billing/seats', { seats: 5 }); assert.equal(s.b.subscription.seats, 5);
  assert.equal((await A.c('POST', '/api/team', { name: 'Extra One', email: 'extra@example.com', categories: ['tech'] })).s, 201);
});

test('Stripe webhooks must be signed', async () => {
  const body = JSON.stringify({ id: 'evt_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'active', metadata: { orgId: B.org.id }, items: { data: [{ id: 'si_1', quantity: 7 }] } } } });
  const send = sig => fetch(base + '/api/billing/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': sig }, body });
  assert.equal((await send('t=1,v1=deadbeef')).status, 400);
  const t = Math.floor(Date.now() / 1000), v1 = crypto.createHmac('sha256', 'whsec_test_123').update(`${t}.${body}`).digest('hex');
  assert.equal((await send(`t=${t},v1=${v1}`)).status, 200);
  assert.equal(store.d.orgs.find(o => o.id === B.org.id).subscription.seats, 7);
  await drainMail();
  const ops = mailer.sent.filter(m => m.to.includes('ops@example.com'));
  assert.ok(ops.some(m => m.subject === `[I Need HQ] New host: ${B.org.name}` && m.text.includes(B.email)), 'operator told about the new host when it confirmed');
  assert.ok(ops.some(m => m.subject === `[I Need HQ] New paying host: ${B.org.name}` && /7 seats/.test(m.text)), 'operator told when a host starts paying');
  assert.ok(ops.every(m => !/req@example\.com/.test(m.text)), 'no reporter data in operator emails');
});

test('a canceled subscription can be kept before it ends and renewed after', async () => {
  const { config } = require('../config'), saved = { ...config }, realFetch = global.fetch, calls = [];
  const R = A, before = { ...store.d.orgs.find(o => o.id === A.org.id).subscription }, T = Math.floor(Date.now() / 1000), END = T + 20 * 86400;
  const sub = { id: 'sub_old', customer: 'cus_r', status: 'active', cancel_at_period_end: true, cancel_at: END, metadata: { orgId: R.org.id }, items: { data: [{ id: 'si_r', quantity: 5, current_period_end: END }] } };
  let n = 0;
  const hook = async (type, object) => { const body = JSON.stringify({ id: 'evt_r' + n++, type, data: { object } }), v1 = crypto.createHmac('sha256', 'whsec_test_123').update(`${T}.${body}`).digest('hex');
    assert.equal((await realFetch(base + '/api/billing/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${T},v1=${v1}` }, body })).status, 200); };
  const org = () => store.d.orgs.find(o => o.id === R.org.id).subscription;
  Object.assign(config, { BILLING_MODE: 'stripe', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test_123', STRIPE_PRICE_MONTHLY: 'price_m' });
  global.fetch = async (url, opt = {}) => {
    if (!String(url).startsWith('https://api.stripe.com/')) return realFetch(url, opt);
    const p = String(url).slice(26), body = Object.fromEntries(opt.body || []); calls.push({ m: opt.method, p, body });
    if (p === 'checkout/sessions') return Response.json({ url: 'https://checkout.stripe.com/x' });
    if (opt.method === 'POST') Object.assign(sub, { cancel_at_period_end: false, cancel_at: null });
    return Response.json(sub);
  };
  try {
    // saved before cancellation dates were tracked: picked up from Stripe when Billing opens
    store.tx(() => Object.assign(org(), { plan: 'paid', status: 'active', stripeSubscriptionId: 'sub_old', stripeCustomerId: 'cus_r' }));
    assert.equal((await R.c('GET', '/api/billing')).b.cancelAt, new Date(END * 1000).toISOString());
    assert.equal((await R.c('POST', '/api/billing/checkout', { seats: 1 })).s, 500, 'no second subscription while one is running');
    assert.equal((await R.c('POST', '/api/billing/resume', {})).s, 200);
    assert.deepEqual(calls.at(-1).body, { cancel_at_period_end: 'false' });
    assert.equal((await R.c('GET', '/api/billing')).b.cancelAt, null);
    // cancellation with only a date (Stripe's flexible billing)
    Object.assign(sub, { cancel_at: END }); await R.c('POST', '/api/billing/resume', {});
    assert.equal(calls.at(-1).body.cancel_at, ''); assert.equal(org().cancelAt, null);

    Object.assign(sub, { status: 'unpaid' }); await hook('customer.subscription.updated', sub);
    assert.equal((await R.c('GET', '/api/billing')).b.unpaid, true);
    assert.match((await R.c('POST', '/api/billing/checkout', { seats: 1 })).b.error, /unpaid invoice/);

    Object.assign(sub, { status: 'canceled', ended_at: T }); await hook('customer.subscription.deleted', sub);
    const b = (await R.c('GET', '/api/billing')).b; assert.equal(b.active, false); assert.equal(b.endedAt, new Date(T * 1000).toISOString());
    assert.match((await R.c('POST', '/api/billing/resume', {})).b.error, /already ended/);
    assert.equal((await R.c('POST', '/api/billing/checkout', { seats: 1 })).b.url, 'https://checkout.stripe.com/x');
    assert.equal(calls.at(-1).body.customer, 'cus_r', 'renewal keeps the same billing account'); assert.equal(calls.at(-1).body.customer_email, undefined);

    await hook('checkout.session.completed', { client_reference_id: R.org.id, customer: 'cus_r', subscription: 'sub_new' });
    await hook('customer.subscription.deleted', sub); await hook('invoice.payment_failed', { customer: 'cus_r', subscription: 'sub_old' });
    assert.equal(org().status, 'active', 'late events about the old subscription are ignored'); assert.equal(org().stripeSubscriptionId, 'sub_new');
  } finally { global.fetch = realFetch; Object.assign(config, saved); store.tx(() => { store.d.orgs.find(o => o.id === A.org.id).subscription = before; }); }
});

test('MFA (TOTP) with replay protection', async () => {
  const setup = await B.c('POST', '/api/auth/mfa/setup', {});
  assert.ok(setup.b.svg.startsWith('<svg'));
  const code = S.totpAt(setup.b.secret, Math.floor(Date.now() / 30000)); B.mfaSecret = setup.b.secret;
  assert.equal((await B.c('POST', '/api/auth/mfa/enable', { code })).s, 200);
  const c = client();
  const l = await c('POST', '/api/auth/login', { email: B.email, password: PW });
  assert.equal(l.b.mfaRequired, true); assert.equal(c.cookie(), '', 'no session before the 2nd factor');
  assert.equal((await c('POST', '/api/auth/mfa/verify', { mfaToken: l.b.mfaToken, code })).s, 401, 'same code cannot be reused');
  const next = S.totpAt(setup.b.secret, Math.floor(Date.now() / 30000) + 1);
  assert.equal((await c('POST', '/api/auth/mfa/verify', { mfaToken: l.b.mfaToken, code: next })).s, 200);
});

test('uploads are checked by content, not by name', async () => {
  const fake = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
  assert.match((await ticket(A.org.slug, A.org.id, { photo: fake })).b.error, /format/);
  const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]).toString('base64');
  const ok = await ticket(A.org.slug, A.org.id, { photo: png, sub: 'Computer' }); assert.equal(ok.s, 201);
  const att = await fetch(`${base}/api/tickets/${ok.b.id}/attachment/photo`, { headers: { cookie: A.c.cookie() } });
  assert.equal(att.status, 200); assert.match(att.headers.get('content-security-policy'), /sandbox/);
});

test('data is encrypted at rest and the audit log is tamper-evident', async () => {
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'db.enc'));
  assert.ok(!raw.includes(Buffer.from('req@example.com')), 'no plaintext emails on disk');
  assert.equal((await A.c('GET', '/api/audit')).b.intact, true);
  store.d.audit[1].detail = 'tampered';
  assert.equal(store.verifyAudit(), false);
});

test('security headers and session cookie flags', async () => {
  const r = await fetch(base + '/app');
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(r.headers.get('permissions-policy'), /microphone=\(self\)/);
  const c = client(); const raw = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: A.email, password: PW }) });
  assert.match(raw.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
});

test('email queue: every requester update carries the private tracking link; portal never sees email bodies', async () => {
  const r = await ticket(A.org.slug, A.org.id, { sub: 'Software / App', location: 'Lab 3' }); const { id, trackCode } = r.b;
  await A.c('POST', `/api/tickets/${id}/start`, {}); await A.c('POST', `/api/tickets/${id}/complete`, { resolution: 'Reinstalled' });
  await drainMail();
  const mine = mailer.sent.filter(m => m.to.includes('req@example.com') && m.subject.includes(id));
  assert.equal(mine.length, 2);
  assert.ok(mine.every(m => m.text.includes('/track#' + trackCode)), 'both emails link to tracking');
  const list = await A.c('GET', '/api/tickets');
  assert.ok(list.b.outbox.every(m => m.text === undefined && m.html === undefined), 'no bodies in portal');
  assert.ok(list.b.tickets.every(t => t.trackCode === undefined), 'no tracking codes in portal');
});

test('help code lookup and resend confirmation', async () => {
  const me = await A.c('GET', '/api/auth/me'); assert.match(me.b.org.code, /^[A-Z2-9]{6}$/);
  const pc = client();
  assert.equal((await pc('GET', `/api/public/code/${me.b.org.code.toLowerCase()}`)).b.slug, A.org.slug);
  assert.equal((await pc('GET', '/api/public/code/ZZZZZZ')).s, 404);
  const c = client(), email = 'unv@example.com'; // created (unconfirmed) earlier in this suite
  await drainMail(); const before = mailer.sent.filter(m => m.to.includes(email)).length;
  assert.equal((await c('POST', '/api/auth/resend-verify', { email })).s, 200);
  assert.equal((await c('POST', '/api/auth/resend-verify', { email: 'nobody@example.com' })).s, 200, 'same answer for unknown emails');
  await drainMail(); assert.equal(mailer.sent.filter(m => m.to.includes(email)).length, before + 1);
});

test('home page is the requester page; team app is separate', async () => {
  const home = await (await fetch(base + '/')).text(); assert.match(home, /id="bigbtn"/); assert.match(home, /Track/);
  const app2 = await (await fetch(base + '/app')).text(); assert.match(app2, /app\.js/);
});

test('QR scan support: public org info carries its help code; decoder and worker are served from this site', async () => {
  const c = client();
  const o = await c('GET', `/api/public/org/${A.org.slug}`);
  assert.equal(o.s, 200); assert.match(o.b.code, /^[A-Z0-9]{6}$/);
  const look = await c('GET', `/api/public/code/${o.b.code}`); assert.equal(look.b.slug, A.org.slug, 'scanned code leads back to the same org');
  for (const f of ['/vendor/jsQR.min.js', '/js/qr-worker.js']) { const r = await fetch(base + f); assert.equal(r.status, 200, f); assert.match(r.headers.get('content-type'), /javascript/); }
  const pp = (await fetch(base + '/')).headers.get('permissions-policy');
  assert.match(pp, /camera=\(self\)/, 'camera only for this site');
});


test('voice input is text only: audio files are never accepted or stored', async () => {
  const fakeAudio = 'data:audio/mp4;base64,' + Buffer.from('....ftypM4A fake audio').toString('base64');
  const r = await ticket(A.org.slug, A.org.id, { method: 'record', description: 'Spoken: the projector in room 4 is dead', audio: fakeAudio });
  assert.equal(r.s, 201, JSON.stringify(r.b));
  const list = await A.c('GET', '/api/tickets');
  const t = list.b.tickets.find(x => x.id === r.b.id);
  assert.equal(t.hasAudio, false, 'no audio attachment kept');
  assert.equal(t.description, 'Spoken: the projector in room 4 is dead');
  const empty = await ticket(A.org.slug, A.org.id, { description: '', audio: fakeAudio });
  assert.equal(empty.s, 400, 'audio alone is not a report');
});

test('custom "Something else" topic on QR signs: encoded in the QR, accepted on tickets, junk rejected', async () => {
  const q = await A.c('GET', `/api/qr?loc=${encodeURIComponent('Lobby')}&cat=other&topic=${encodeURIComponent('Vending machine')}`);
  assert.equal(q.s, 200); assert.match(q.b.url, /cat=other&topic=Vending\+machine$/);
  assert.equal((await A.c('GET', `/api/qr?cat=other&topic=${encodeURIComponent('<script>x')}`)).s, 400, 'unsafe topic refused');
  assert.doesNotMatch((await A.c('GET', '/api/qr?cat=tech&topic=Elevator')).b.url, /topic/, 'topic only applies to Something else');
  const ok = await ticket(A.org.slug, A.org.id, { category: 'other', sub: 'Vending machine', description: 'Ate my dollar' });
  assert.equal(ok.s, 201, JSON.stringify(ok.b));
  const t = (await A.c('GET', '/api/tickets')).b.tickets.find(x => x.id === ok.b.id);
  assert.equal(t.sub, 'Vending machine');
  assert.equal((await ticket(A.org.slug, A.org.id, { category: 'other', sub: '<img src=x onerror=alert(1)>', description: 'xss try' })).s, 400);
  assert.equal((await ticket(A.org.slug, A.org.id, { category: 'tech', sub: 'Vending machine', description: 'wrong cat' })).s, 400, 'custom topics only under Something else');
});

test('activity log: full export (owner/admin only) includes everything and is itself logged', async () => {
  const page = await A.c('GET', '/api/audit');
  const all = await A.c('GET', '/api/audit?all=1');
  assert.equal(all.s, 200); assert.ok(all.b.entries.length >= page.b.entries.length); assert.equal(all.b.total, all.b.entries.length);
  for (const e of all.b.entries) { assert.equal(e.hash, undefined); assert.equal(e.orgId, undefined); }
  const after = await A.c('GET', '/api/audit');
  assert.equal(after.b.entries[0].action, 'audit.exported', 'exports are recorded');
});

test('privacy page and footer: contact + privacy link on every page', async () => {
  const pr = await fetch(base + '/privacy');
  assert.equal(pr.status, 200); const html = await pr.text();
  assert.match(html, /Privacy policy/); assert.match(html, /elvizbiz@gmail\.com/); assert.match(html, /never receive, record or store audio/);
  assert.match(pr.headers.get('content-security-policy'), /script-src 'self'/);
  for (const p of ['/', '/app', '/track']) { const h = await (await fetch(base + p)).text(); assert.match(h, /href="\/privacy"/, p); assert.match(h, /mailto:elvizbiz@gmail\.com/, p); }
  assert.match(await (await fetch(base + '/.well-known/security.txt')).text(), /Contact: mailto:elvizbiz@gmail\.com/);
});

test('custom categories: host adds "Kitchen", it shows on the help page, takes tickets, can be assigned and deleted', async () => {
  const add = await A.c('POST', '/api/org/categories', { label: 'Kitchen' });
  assert.equal(add.s, 201, JSON.stringify(add.b)); const key = add.b.key;
  assert.match(key, /^c_kitchen/); assert.ok(add.b.org.categories.includes(key)); assert.equal(add.b.catalog[key].label, 'Kitchen');
  assert.equal((await A.c('POST', '/api/org/categories', { label: 'kitchen' })).b.key, key, 'same name reuses the category');
  assert.equal((await A.c('POST', '/api/org/categories', { label: '<script>' })).s, 400);
  const pub = await client()('GET', `/api/public/org/${A.org.slug}`);
  assert.ok(pub.b.categories.some(c => c.key === key && c.label === 'Kitchen' && c.custom), 'visible on the help page');
  const q = await A.c('GET', `/api/qr?loc=Break+room&cat=${key}`); assert.match(q.b.url, new RegExp(`cat=${key}`));
  const t = await ticket(A.org.slug, A.org.id, { category: key, sub: 'General', description: 'Fridge is leaking' });
  assert.equal(t.s, 201, JSON.stringify(t.b));
  const inv = await A.c('POST', '/api/team', { name: 'Kim Kitchen', email: 'kim@example.com', role: 'responder', categories: [key] });
  assert.ok([201, 402, 400].includes(inv.s));
  if (inv.s === 201) assert.deepEqual((await A.c('GET', '/api/team')).b.members.find(m => m.email === 'kim@example.com').categories, [key]);
  assert.equal((await client()('POST', '/api/org/categories', { label: 'Nope' })).s, 401, 'signed-out users cannot add categories');
  assert.equal((await A.c('DELETE', '/api/org/categories/tech', {})).s, 404, 'built-in categories cannot be deleted');
  const del = await A.c('DELETE', `/api/org/categories/${key}`, {}); assert.equal(del.s, 200);
  assert.ok(!del.b.org.categories.includes(key));
  const list = (await A.c('GET', '/api/tickets')).b.tickets.find(x => x.id === t.b.id);
  assert.equal(list.categoryLabel, 'Kitchen', 'old tickets keep their label');
});

test('activity log: removing personal details from a record needs a signature; the record stays and the log still verifies', async () => {
  const me = (await A.c('GET', '/api/auth/me')).b.user;
  const r1 = await ticket(A.org.slug, A.org.id, { email: 'rec.one@example.com', description: 'call me on 602 555 0199' });
  const before = await A.c('GET', '/api/audit');
  const rec = before.b.entries.find(e => e.action === 'ticket.created' && e.target === r1.b.id);
  assert.ok(rec.ip, 'has an IP before');
  const url = `/api/audit/${rec.id}/redact`;
  assert.equal((await B.c('POST', url, { signature: 'x', password: PW })).s, 404, 'another host can’t touch it');
  assert.match((await A.c('POST', url, { reason: 'request' })).b.error, /Sign by typing your full name/);
  assert.match((await A.c('POST', url, { reason: 'request', signature: me.name, password: 'wrong-password-123' })).b.error, /Password is incorrect/);
  const ok = await A.c('POST', url, { reason: 'request', signature: '  ' + me.name.toUpperCase() + ' ', password: PW });
  assert.equal(ok.s, 200, JSON.stringify(ok.b));
  const after = await A.c('GET', '/api/audit');
  assert.equal(after.b.intact, true, 'log still verifies');
  const kept = after.b.entries.find(e => e.action === 'ticket.created' && e.target === r1.b.id);
  assert.ok(kept, 'the record is kept'); assert.equal(kept.ip, ''); assert.ok(kept.redacted);
  const note = after.b.entries[0]; assert.equal(note.action, 'audit.redacted');
  assert.match(note.detail, new RegExp(`signed: ${me.name}`)); assert.match(note.detail, /reason: request/);
  assert.equal((await A.c('POST', `/api/audit/${kept.id}/redact`, { signature: me.name, password: PW })).s, 400, 'already removed');
  assert.equal((await A.c('POST', `/api/audit/${note.id}/redact`, { signature: me.name, password: PW })).s, 400, 'removal notes are kept as the trail');
  assert.equal(store.verifyAudit(), true);
});

test('remove a person’s details on request: signed; name/email/phone/IP go, tickets and log records stay', async () => {
  const me = (await A.c('GET', '/api/auth/me')).b.user, who = 'erase.me@example.com';
  const t1 = await ticket(A.org.slug, A.org.id, { name: 'Erin Erase', email: who, phone: '602-555-0142', description: 'Fridge leaking. Email me at erase.me@example.com or 602-555-0142' });
  assert.equal(t1.s, 201); await drainMail();
  assert.equal((await A.c('POST', '/api/privacy/person', { email: 'pat.owner' })).s, 400);
  const pv = await A.c('POST', '/api/privacy/person', { email: who });
  assert.equal(pv.s, 200); assert.ok(pv.b.preview.tickets >= 1 && pv.b.preview.logs >= 1 && pv.b.preview.emails >= 1, JSON.stringify(pv.b));
  assert.match((await A.c('POST', '/api/privacy/person', { email: who, confirm: true })).b.error, /Sign by typing/, 'must sign');
  const go = await A.c('POST', '/api/privacy/person', { email: who, confirm: true, signature: me.name, password: PW });
  assert.equal(go.s, 200, JSON.stringify(go.b));
  const t = (await A.c('GET', '/api/tickets')).b.tickets.find(x => x.id === t1.b.id);
  assert.ok(t, 'ticket is kept'); assert.equal(t.name, '[removed on request]'); assert.equal(t.email, ''); assert.equal(t.phone, '');
  assert.equal(t.description, 'Fridge leaking. Email me at [removed on request] or [removed on request]');
  const log = await A.c('GET', '/api/audit'); assert.equal(log.b.intact, true);
  assert.equal(log.b.entries[0].action, 'data.redacted'); assert.match(log.b.entries[0].detail, new RegExp(`signed: ${me.name}`));
  assert.ok(log.b.entries.some(e => e.target === t1.b.id && e.action === 'ticket.created' && e.ip === ''), 'log record kept, IP removed');
  const all = JSON.stringify(log.b.entries) + JSON.stringify(store.d.outbox) + JSON.stringify(store.d.tickets);
  assert.ok(!all.includes(who) && !all.includes('602-555-0142') && !all.includes('Erin Erase'), 'no trace of their details');
  const done = (await A.c('POST', '/api/privacy/person', { email: who })).b.preview; assert.equal(done.tickets + done.logs + done.emails, 0);
  // the ticket still works for the team: moving it along sends no email to nobody
  assert.equal((await A.c('POST', `/api/tickets/${t1.b.id}/start`, {})).s, 200);
  const owner = me.email;
  assert.equal((await A.c('POST', '/api/privacy/person', { email: owner })).s, 400, 'team members are removed under Team first');
  assert.equal((await client()('POST', '/api/privacy/person', { email: who })).s, 401);
});

test('retention clean-up: expired sessions/links, 90-day email records and 1-year log records are removed automatically', async () => {
  const old = new Date(Date.now() - 400 * 864e5).toISOString();
  store.tx(d => {
    d.sessions.push({ idHash: 'x'.repeat(64), userId: 'nobody', orgId: 'none', csrf: 'x', createdAt: old, lastSeen: old, ip: '1.2.3.4', ua: 'old' });
    d.tokens.push({ hash: 'y'.repeat(64), type: 'reset', userId: 'nobody', expiresAt: old });
    d.outbox.push({ id: 'old-mail', to: ['a@example.com'], subject: 'old', at: old, status: 'sent' });
    d.audit.unshift({ at: old, orgId: 'none', actor: 'old', action: 'old.thing', target: '', detail: '', ip: '' }); store.resealAudit();
  });
  const r = housekeeping();
  assert.ok(r.sessions >= 1 && r.tokens >= 1 && r.emails >= 1 && r.logs >= 1, JSON.stringify(r));
  assert.ok(!store.d.audit.some(a => a.action === 'old.thing')); assert.equal(store.verifyAudit(), true);
  assert.equal(store.d.audit.at(-1).action, 'audit.retention');
});

test('billing: monthly and yearly plans from 1 seat, never below members in use; owner only', async () => {
  const b = await A.c('GET', '/api/billing');
  assert.equal(b.s, 200); assert.equal(b.b.prices.month.perSeat, 15); assert.equal(b.b.prices.year.perSeat, 12); assert.equal(b.b.minSeats, 1);
  const r = await A.c('POST', '/api/billing/checkout', { seats: 1, interval: 'year' });
  assert.equal(r.s, 200);
  const sub = store.d.orgs.find(o => o.id === A.org.id).subscription;
  assert.equal(sub.interval, 'year'); assert.equal(sub.seats, b.b.seatsUsed, 'never fewer seats than members'); assert.ok(sub.seats > 1);
  assert.equal((await A.c('POST', '/api/billing/seats', { seats: 1 })).s, 400, 'can’t go below members in use');
  assert.equal((await A.c('GET', '/api/auth/me')).b.org.subscription.interval, 'year');
  const solo = B;   // host B has only its owner
  assert.equal((await solo.c('GET', '/api/billing')).b.seatsUsed, 1);
  assert.equal((await solo.c('POST', '/api/billing/checkout', { seats: 1, interval: 'month' })).s, 200);
  assert.equal((await solo.c('GET', '/api/billing')).b.subscription.seats, 1, 'an owner on their own can buy one seat');
  assert.equal((await solo.c('POST', '/api/billing/seats', { seats: 2 })).b.subscription.seats, 2);
  assert.equal((await solo.c('POST', '/api/billing/seats', { seats: 1 })).b.subscription.seats, 1, 'and go back down to one');
  assert.equal((await solo.c('POST', '/api/billing/seats', { seats: 0 })).s, 400, 'but not zero');
});

test('close account: owner only, needs exact name + password, deletes everything and the help page stops', async () => {
  const c = B.c, org = (await c('GET', '/api/auth/me')).b.org, name = org.name;
  await ticket(org.slug, org.id, { description: 'something' });
  const sig = (await c('GET', '/api/auth/me')).b.user.name;
  assert.equal((await c('POST', '/api/org/close', { confirm: name.toLowerCase() + 'x', signature: sig, password: PW })).s, 400, 'name must match exactly');
  assert.match((await c('POST', '/api/org/close', { confirm: name, password: PW })).b.error ?? '', /Sign by typing|Cancel your paid/, 'must sign');
  assert.equal((await c('POST', '/api/org/close', { confirm: name, signature: sig, password: 'wrong-password-123' })).s, 400);
  assert.equal((await A.c('POST', '/api/org/close', { confirm: name, signature: sig, password: PW })).s, 400, 'another host’s owner can’t close it');
  store.tx(d => { const o = d.orgs.find(x => x.id === org.id); o.subscription.stripeSubscriptionId = 'sub_test'; o.subscription.status = 'active'; });
  assert.match((await c('POST', '/api/org/close', { confirm: name, signature: sig, password: PW })).b.error, /Cancel your paid subscription/, 'won’t delete while still being billed');
  store.tx(d => { d.orgs.find(x => x.id === org.id).subscription.status = 'canceled'; });
  assert.match((await c('POST', '/api/org/close', { confirm: name, signature: sig, password: PW })).b.error, /two-step code/, 'two-step users must give their code');
  store.tx(d => { d.users.find(u => u.email === B.email).mfa.lastStep = -1; });   // (the MFA test used up this time window's codes)
  const cl = await c('POST', '/api/org/close', { confirm: name, signature: sig, password: PW, code: S.totpAt(B.mfaSecret, Math.floor(Date.now() / 30000)) }); assert.equal(cl.s, 200, JSON.stringify(cl.b));
  assert.equal((await client()('GET', `/api/public/org/${org.slug}`)).s, 404, 'help page gone');
  assert.ok(!store.d.users.some(u => u.orgId === org.id));
  assert.ok(!store.d.tickets.some(t => t.orgId === org.id) && !store.d.audit.some(a => a.orgId === org.id));
  assert.equal(store.verifyAudit(), true);
  assert.ok(!(await c('GET', '/api/auth/me')).b.user, 'signed out');
  assert.equal((await A.c('GET', '/api/audit')).b.intact, true, 'other hosts unaffected');
});

test('new ticket emails the host: owner and every admin (any categories) get full details, reply goes to the reporter', async () => {
  const team = (await A.c('GET', '/api/team')).b.members || (await A.c('GET', '/api/team')).b.users;
  const tess = team.find(m => m.email === 'tess@example.com');
  assert.equal((await A.c('PATCH', `/api/team/${tess.id}`, { role: 'admin', categories: ['building'] })).s, 200);
  await drainMail(); const before = mailer.sent.length;
  const r = await ticket(A.org.slug, A.org.id, { name: 'Rita Reporter', email: 'rita@example.com', phone: '555-0101', category: 'tech', sub: 'Printer', location: 'Room 9', description: 'Paper jam in tray 2' });
  assert.equal(r.s, 201);
  await drainMail();
  const alerts = mailer.sent.slice(before).filter(m => m.subject.includes(r.b.id) && /New high ticket/.test(m.subject));
  const to = alerts.flatMap(m => m.to);
  assert.ok(to.includes(A.email), 'owner alerted'); assert.ok(to.includes('tess@example.com'), 'admin alerted even outside her categories');
  assert.ok(!to.includes('bo@example.com'), 'unaccepted invitee not alerted');
  assert.ok(alerts.every(m => m.to.length === 1), 'one email per person');
  const own = alerts.find(m => m.to[0] === A.email);
  for (const s of ['Room 9', 'Paper jam in tray 2', 'Rita Reporter', 'rita@example.com', '555-0101', 'Printer']) assert.ok(own.text.includes(s), s);
  assert.equal(own.replyTo, 'rita@example.com');
  await A.c('PATCH', `/api/team/${tess.id}`, { role: 'responder', categories: ['tech'] });
});

test('host emails users the help link: owner/admin only, preview first, deduped, one email each, daily limit, logged', async () => {
  const t = client();
  await t('POST', '/api/auth/login', { email: 'tess@example.com', password: 'Blue-Kettle-Orbit-4491' });
  assert.equal((await t('POST', '/api/org/share-link', { emails: 'x@example.com' })).s, 403, 'responder refused');
  assert.equal((await A.c('POST', '/api/org/share-link', { emails: 'ok@example.com, not-an-email' })).s, 400, 'bad address rejected');
  const prev = await A.c('POST', '/api/org/share-link', { emails: 'Pat@Example.com\npat@example.com; lee@example.com', includePast: true });
  assert.equal(prev.s, 200); assert.ok(prev.b.preview.recipients >= 3, 'typed (deduped) + past reporters'); assert.ok(prev.b.preview.past >= 1);
  await drainMail(); const before = mailer.sent.length;
  assert.ok(!store.d.outbox.some(m => m.event === 'share-link'), 'preview sends nothing');
  const go = await A.c('POST', '/api/org/share-link', { emails: 'Pat@Example.com\npat@example.com; lee@example.com', note: 'Use this for anything broken.', confirm: true });
  assert.equal(go.s, 200); assert.equal(go.b.sent, 2);
  await drainMail();
  const sent = mailer.sent.slice(before).filter(m => /How to report a problem/.test(m.subject));
  assert.deepEqual(sent.map(m => m.to).sort(), [['lee@example.com'], ['pat@example.com']]);
  assert.ok(sent.every(m => m.text.includes(`/r/${A.org.slug}`) && m.text.includes(A.org.code) && m.text.includes('/help') && m.text.includes('Use this for anything broken.')));
  assert.ok(sent.every(m => m.replyTo === A.email));
  const log = await A.c('GET', '/api/audit?all=1');
  assert.ok(log.b.entries.some(e => e.action === 'org.link_shared' && /2 people/.test(e.detail)));
  const many = Array.from({ length: 101 }, (_, i) => `p${i}@example.com`).join('\n');
  const over = await A.c('POST', '/api/org/share-link', { emails: many, confirm: true });
  assert.equal(over.s, 400); assert.match(over.b.error, /more .*today|limit/);
});

test('"How to use I Need HQ" page: user and host sections, linked from every page', async () => {
  const r = await fetch(base + '/help'); assert.equal(r.status, 200); const h = await r.text();
  assert.match(h, /How to use I Need HQ/); assert.match(h, /id="user"/); assert.match(h, /id="host"/);
  for (const s of ['Submit ticket', 'Start solving', 'Mark as done', 'Email the link to your users', 'Remove a person’s details', 'Export CSV']) assert.ok(h.includes(s), s);
  assert.equal((await fetch(base + '/js/help.js')).status, 200);
  for (const p of ['/', '/app', '/track', '/privacy']) assert.match(await (await fetch(base + p)).text(), /href="\/help"/, p);
});

test('Continue with Google: PKCE + state + nonce checked; creates a host, links existing accounts, refuses tampering', async () => {
  assert.deepEqual((await (await fetch(base + '/api/public/auth-options')).json()), { google: true });
  const realFetch = globalThis.fetch; let claims = {}, tokenCalls = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url) !== 'https://oauth2.googleapis.com/token') return realFetch(url, opts);
    tokenCalls.push(Object.fromEntries(new URLSearchParams(opts.body)));
    const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    return new Response(JSON.stringify({ id_token: `${enc({ alg: 'RS256' })}.${enc(claims)}.sig` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const begin = async q => { const r = await realFetch(base + '/api/auth/google/start?' + q, { redirect: 'manual' });
      const loc = new URL(r.headers.get('location')), ck = r.headers.get('set-cookie').split(';')[0];
      return { loc, ck, state: loc.searchParams.get('state'), nonce: loc.searchParams.get('nonce') }; };
    const back = async (b, state = b.state, ck = b.ck) => { const r = await realFetch(`${base}/api/auth/google/callback?code=c0de&state=${state}`, { redirect: 'manual', headers: { cookie: ck } });
      return { s: r.status, loc: r.headers.get('location'), session: (r.headers.get('set-cookie') || '').split(/,(?=\s*\w+=)/).map(c => c.trim().split(';')[0]).find(c => /^ihq_s(id)?=|sess/i.test(c) && !/=$/.test(c)) }; };
    const good = (b, extra = {}) => ({ iss: 'https://accounts.google.com', aud: 'cid.apps.googleusercontent.com', exp: Math.floor(Date.now() / 1000) + 300, nonce: b.nonce, sub: 'g-111', email: 'gina@example.com', email_verified: true, name: 'Gina Google', ...extra });

    // start sends the browser to Google with PKCE (S256), basic scopes and our callback
    const b1 = await begin('mode=signup&org=' + encodeURIComponent('Gina Clinic'));
    assert.equal(b1.loc.origin + b1.loc.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(b1.loc.searchParams.get('code_challenge_method'), 'S256'); assert.equal(b1.loc.searchParams.get('scope'), 'openid email profile');
    assert.match(b1.loc.searchParams.get('redirect_uri'), /\/api\/auth\/google\/callback$/); assert.match(b1.ck, /^ihq_g=/);
    // wrong state is refused before Google is even asked
    assert.match((await back(b1, 'forged')).loc, /^\/app#gerr=/); assert.equal(tokenCalls.length, 0);
    // a nonce that doesn't match, a token for another app, or an unverified email are refused
    for (const bad of [{ nonce: 'other' }, { aud: 'someone-else' }, { email_verified: false }, { exp: 1 }, { iss: 'https://evil.example' }]) {
      const b = await begin('mode=signup&org=Gina%20Clinic'); claims = good(b, bad);
      const r = await back(b); assert.match(r.loc, /^\/app#gerr=/, JSON.stringify(bad)); assert.ok(!r.session);
    }
    assert.ok(!store.d.users.some(u => u.email === 'gina@example.com'));
    // the real thing: creates the host (active, no password), signs in, PKCE verifier was sent
    const b2 = await begin('mode=signup&org=Gina%20Clinic'); claims = good(b2);
    const ok = await back(b2); assert.equal(ok.loc, '/app'); assert.ok(ok.session, 'session cookie set');
    assert.equal(tokenCalls.at(-1).grant_type, 'authorization_code'); assert.ok(tokenCalls.at(-1).code_verifier.length >= 43);
    const me = await (await realFetch(base + '/api/auth/me', { headers: { cookie: ok.session } })).json();
    assert.equal(me.user.email, 'gina@example.com'); assert.equal(me.user.role, 'owner'); assert.equal(me.org.name, 'Gina Clinic'); assert.equal(me.user.google, true);
    const gina = store.d.users.find(u => u.email === 'gina@example.com'); assert.equal(gina.passHash, null); assert.equal(gina.status, 'active');
    // the state cookie is single-use: replaying the same callback fails
    assert.match((await back(b2)).loc, /^\/app#gerr=/);
    // password sign-in can't be used on a Google-only account; password change explains how to set one
    assert.equal((await client()('POST', '/api/auth/login', { email: 'gina@example.com', password: 'Any-Password-Guess-1' })).s, 401);
    const pw = await realFetch(base + '/api/auth/password', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ok.session, 'x-csrf-token': me.csrf }, body: JSON.stringify({ current: 'x', next: 'Another-Long-Phrase-88' }) });
    const pwb = await pw.json(); assert.equal(pw.status, 400, JSON.stringify(pwb)); assert.match(pwb.error, /Google/);
    // sign in (not sign up) with an unknown Google email → sent to create an account
    const b3 = await begin('mode=login'); claims = good(b3, { sub: 'g-222', email: 'nobody@example.com' });
    assert.match((await back(b3)).loc, /^\/app#gerr=.*&v=signup$/);
    // an existing password account (A's owner) links to Google on first use…
    const b4 = await begin('mode=login'); claims = good(b4, { sub: 'g-owner-a', email: A.email });
    const linked = await back(b4); assert.ok(linked.loc === '/app' || /^\/app#gmfa=/.test(linked.loc));
    assert.equal(store.d.users.find(u => u.email === A.email).googleSub, 'g-owner-a');
    // …and a different Google account with the same email is refused afterwards
    const b5 = await begin('mode=login'); claims = good(b5, { sub: 'g-impostor', email: A.email });
    const imp = await back(b5); assert.match(imp.loc, /^\/app#gerr=/); assert.ok(!imp.session);
  } finally { globalThis.fetch = realFetch; }
});

test('storage: grouped saves, append-only activity log, survives restart, converts the old format', () => {
  const { Store } = require('../store');
  const { encrypt } = require('../security');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ihq-store-'));
  const s1 = new Store(dir);
  for (let i = 0; i < 50; i++) s1.tx(d => { d.tickets.push({ id: 'T' + i }); s1.audit({ action: 'ticket.created', target: 'T' + i }); });
  s1.flush();
  assert.ok(!fs.readFileSync(path.join(dir, 'audit.enc'), 'utf8').includes('ticket.created'), 'log is encrypted');
  const s2 = new Store(dir);
  assert.equal(s2.d.tickets.length, 50); assert.equal(s2.d.audit.length, 50); assert.ok(s2.verifyAudit(), 'hash chain intact after reload');
  s2.tx(d => { d.audit = d.audit.filter(a => a.target !== 'T3'); s2.resealAudit(); }); s2.flush();
  const s3 = new Store(dir); assert.equal(s3.d.audit.length, 49); assert.ok(s3.verifyAudit());
  // old format: log stored inside db.enc
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'ihq-old-'));
  const tmp = new Store(old); tmp.audit({ action: 'auth.login' }); tmp.audit({ action: 'ticket.created' });
  fs.writeFileSync(path.join(old, 'db.enc'), encrypt(Buffer.from(JSON.stringify(tmp.d)), 'db')); fs.rmSync(path.join(old, 'audit.enc'), { force: true });
  const s4 = new Store(old); assert.equal(s4.d.audit.length, 2); assert.ok(s4.verifyAudit());
  const s5 = new Store(old); assert.equal(s5.d.audit.length, 2, 'converted log is now in audit.enc');
});

test('tutorial videos: served from the media folder with seeking (range requests); nothing else reachable', async () => {
  const full = await fetch(base + '/media/clip.mp4'); assert.equal(full.status, 200); assert.equal((await full.arrayBuffer()).byteLength, 5000);
  assert.match(full.headers.get('cache-control'), /max-age=604800/);
  const part = await fetch(base + '/media/clip.mp4', { headers: { Range: 'bytes=1000-1999' } });
  assert.equal(part.status, 206); assert.equal((await part.arrayBuffer()).byteLength, 1000);
  for (const p of ['/media/missing.mp4', '/media/..%2fdb.enc', '/media/.hidden']) assert.ok([403, 404].includes((await fetch(base + p)).status), p);
});

test('categories: industry library, starter set for new hosts, hosts switch more on, "Something else" stays last', async () => {
  const { CATEGORIES, CATEGORY_GROUPS, STARTER_CATEGORIES } = require('../config');
  assert.ok(Object.keys(CATEGORIES).length >= 30); assert.ok(CATEGORY_GROUPS.length >= 8);
  for (const [k, c] of Object.entries(CATEGORIES)) { assert.ok(c.label && c.icon && c.subs.length >= 1 && CATEGORY_GROUPS.includes(c.group), k); assert.equal(new Set(c.subs).size, c.subs.length, k + ' has duplicate issues'); }
  assert.deepEqual(STARTER_CATEGORIES, ['tech', 'building', 'room', 'cleaning', 'safety', 'admin', 'other']);
  const me = await A.c('GET', '/api/auth/me'); assert.ok(me.b.groups.includes('Property & landlords')); assert.equal(me.b.catalog.unit.label, 'Apartment / Unit');
  // switch on Apartment / Unit and Utilities (sent with "Something else" in the middle)
  const before = me.b.org.categories;
  const r = await A.c('PATCH', '/api/org', { categories: [...before.filter(k => k !== 'other'), 'other', 'unit', 'utilities'] });
  assert.equal(r.s, 200); assert.equal(r.b.categories.at(-1), 'other');
  const pub = await (await fetch(`${base}/api/public/org/${A.org.slug}`)).json();
  const unit = pub.categories.find(c => c.key === 'unit');
  assert.equal(unit.icon, '🏠'); assert.ok(unit.subs.includes('Water heater / No hot water')); assert.equal(pub.categories.at(-1).key, 'other');
  const t = await ticket(A.org.slug, A.org.id, { category: 'unit', sub: 'Smoke / CO detector', location: 'Unit 4B' });
  assert.equal(t.s, 201);
  await A.c('PATCH', '/api/org', { categories: before });
});

test('visit counter: daily totals only, nothing that identifies a visitor, opt-out signals respected', async () => {
  const http = require('http'), visits = require('../visits');
  store.tx(d => { d.visits = {}; });
  const UA = 'Mozilla/5.0 (iPhone) Mobile Safari/604.1';
  const open = (p, h = {}) => new Promise((ok, no) => http.get(base + p, { headers: { 'user-agent': UA, 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'none', ...h } }, r => { r.resume(); r.on('end', () => ok(r)); }).on('error', no));
  const first = await open('/?secret=abc', { 'sec-fetch-site': 'cross-site', referer: 'https://www.threads.com/@someone/post' });
  assert.equal(first.statusCode, 200); assert.equal(first.headers['set-cookie'], undefined, 'no cookie');
  await open('/help', { 'sec-fetch-site': 'same-origin' });                                    // same visit, second page
  await open(`/r/${A.org.slug}`, { 'sec-fetch-site': 'cross-site', referer: 'https://intranet.private-school.example/x' });
  await open('/', { dnt: '1' }); await open('/', { 'sec-gpc': '1' });                          // opted out
  await open('/', { 'user-agent': 'Googlebot/2.1' }); await open('/', { 'sec-fetch-mode': '' }); await open('/', { 'sec-purpose': 'prefetch' });
  const days = Object.values(store.d.visits), sum = f => days.reduce((n, x) => n + f(x), 0);
  assert.equal(sum(x => x.views), 3); assert.equal(sum(x => x.visits), 2);
  assert.equal(sum(x => x.from.Threads || 0), 1); assert.equal(sum(x => x.from['Another website'] || 0), 1);
  const saved = JSON.stringify(store.d.visits);
  for (const s of ['127.0.0.1', 'Mozilla', 'secret', 'someone', 'private-school', A.org.slug]) assert.ok(!saved.includes(s), s + ' must not be stored');
  // weekly summary goes out once, covering Monday–Sunday; old totals are deleted
  const day = n => ({ views: n, visits: n, pages: { Home: n }, from: {}, device: {} });
  const d = { visits: { '2024-01-01': day(9), '2026-12-28': day(2), '2027-01-03': day(3), '2027-01-04': day(50) } }, t = Date.parse('2027-01-04T20:00:00Z');
  assert.match(visits.weekly(d, t)[0], /^2026-12-28 to 2027-01-03: 5 visits/); assert.equal(visits.weekly(d, t), null);
  visits.prune(d, t); assert.equal(d.visits['2024-01-01'], undefined); assert.ok(d.visits['2026-12-28']);
});
