'use strict';
// DEMO ONLY — a simulated I Need HQ server that runs in the browser (localStorage), so the real
// front end can be clicked through without a backend. The real server (server/) enforces all security.
(() => {
  const KEY = 'ihq.demo.v1';
  const CATALOG = {
    tech: { label: 'Tech', subs: ['Computer', 'Network / Wi-Fi', 'Printer', 'Email', 'Phone', 'Software / App', 'Account / Password', 'Projector / AV', 'Other tech'] },
    building: { label: 'Building', subs: ['Electrical', 'Plumbing / Leak', 'Heating / Cooling', 'Lighting', 'Doors / Locks', 'Elevator', 'Ceiling / Roof', 'Pests', 'Other building'] },
    room: { label: 'Office / Room', subs: ['Furniture', 'Supplies', 'Room temperature', 'Noise', 'Display / Whiteboard', 'Keys / Access card', 'Room setup', 'Other room'] },
    cleaning: { label: 'Cleaning', subs: ['Spill', 'Restroom', 'Trash', 'Floors', 'Windows', 'Other cleaning'] },
    safety: { label: 'Safety', subs: ['Trip / Fall hazard', 'First aid', 'Fire equipment', 'Security concern', 'Broken glass', 'Other safety'] },
    admin: { label: 'Admin / HR', subs: ['General request', 'Question', 'Payroll', 'Onboarding', 'Other admin'] },
    other: { label: 'Something else', subs: ['General'] },
  };
  const SLA = { high: 4, medium: 24, low: 72 };
  const now = () => new Date().toISOString();
  const ago = m => new Date(Date.now() - m * 60e3).toISOString();
  const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
  const code = () => rnd(12).replace(/(.{4})(?=.)/g, '$1-');
  const norm = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  function seed() {
    const org = { id: 'org-demo', slug: 'sunrise-academy-demo', name: 'Sunrise Academy', categories: Object.keys(CATALOG), seq: 1004,
      subscription: { plan: 'trial', status: 'trialing', seats: 5, trialEndsAt: new Date(Date.now() + 12 * 864e5).toISOString() } };
    const users = [
      { id: 'u-owner', email: 'owner@demo.ineedhq', name: 'Elvis (Owner)', role: 'owner', categories: ['*'], status: 'active', mfa: false, lastLoginAt: ago(30), createdAt: ago(9000) },
      { id: 'u-tess', email: 'tess@demo.ineedhq', name: 'Tess (Tech)', role: 'responder', categories: ['tech'], status: 'active', mfa: true, lastLoginAt: ago(120), createdAt: ago(8000) },
      { id: 'u-bo', email: 'bo@demo.ineedhq', name: 'Bo (Facilities)', role: 'responder', categories: ['building', 'cleaning'], status: 'active', mfa: false, lastLoginAt: ago(400), createdAt: ago(7000) },
    ];
    const T = (n, o, mins) => ({ id: 'IN-' + n, phone: '', method: 'type', transcript: '', watchers: [], notes: [], started: 'Earlier today', createdAt: ago(mins), code: code(), history: [{ at: ago(mins), status: 'new', text: 'Ticket submitted' }], status: 'new', ...o });
    const tickets = [
      T(1001, { name: 'Maria Lopez', email: 'maria@example.com', category: 'tech', sub: 'Printer', description: 'Printer says paper jam but nothing is stuck.', location: 'Office #22', urgency: 'medium' }, 190),
      T(1002, { name: 'Dev Patel', email: 'dev@example.com', category: 'building', sub: 'Plumbing / Leak', description: 'Water dripping from a ceiling tile near the kitchen.', location: '2nd Floor Kitchen', urgency: 'high', started: 'Just now' }, 55),
      T(1003, { name: 'Sam Okafor', email: 'sam@example.com', category: 'room', sub: 'Room temperature', description: 'Conference room is freezing.', location: 'Conference Room B', urgency: 'low' }, 1600),
      T(1004, { name: 'Lee Chen', email: 'lee@example.com', category: 'tech', sub: 'Network / Wi-Fi', description: 'Wi-Fi drops every few minutes.', location: 'Front Lobby', urgency: 'high', started: 'Just now' }, 9),
    ];
    Object.assign(tickets[1], { status: 'progress', assigneeId: 'u-bo', assigneeName: 'Bo (Facilities)', startedAt: ago(40) }); tickets[1].history.push({ at: ago(40), status: 'progress', text: 'Bo (Facilities) started solving' });
    Object.assign(tickets[2], { status: 'complete', assigneeId: 'u-owner', assigneeName: 'Elvis (Owner)', startedAt: ago(1500), completedAt: ago(1380), resolution: 'Reset the thermostat schedule.', rating: 5 });
    tickets[2].history.push({ at: ago(1500), status: 'progress', text: 'Elvis (Owner) started solving' }, { at: ago(1380), status: 'complete', text: 'Elvis (Owner) marked it done: Reset the thermostat schedule.' });
    const outbox = [], audit = [];
    for (const t of tickets) { outbox.push(mail(t, 'created', t.createdAt)); audit.push({ at: t.createdAt, actor: 'requester', action: 'ticket.created', target: t.id, detail: `${t.sub} @ ${t.location}`, ip: '203.0.113.7' }); }
    outbox.push(mail(tickets[1], 'started', ago(40)), mail(tickets[2], 'started', ago(1500)), mail(tickets[2], 'completed', ago(1380)));
    audit.push({ at: ago(9000), actor: 'owner@demo.ineedhq', action: 'host.created', target: org.slug, ip: '203.0.113.2' }, { at: ago(8000), actor: 'Elvis (Owner)', action: 'team.invited', target: 'tess@demo.ineedhq', detail: 'responder: tech', ip: '203.0.113.2' },
      { at: ago(40), actor: 'Bo (Facilities)', action: 'ticket.started', target: 'IN-1002', ip: '203.0.113.9' }, { at: ago(1380), actor: 'Elvis (Owner)', action: 'ticket.completed', target: 'IN-1003', detail: 'Reset the thermostat schedule.', ip: '203.0.113.2' });
    return { org, users, tickets, outbox, audit };
  }
  function mail(t, ev, at = now()) {
    const s = { created: `[${t.id}] We got your request: ${t.sub}`, started: `[${t.id}] Someone is on it: ${t.sub}`, completed: `[${t.id}] Resolved: ${t.sub}` }[ev];
    return { to: [t.email], subject: s, at, status: 'logged', ticket: t.id, event: ev };
  }
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || seed(); } catch { return seed(); } };
  const save = d => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {} };
  window.IHQ_DEMO_RESET = () => { try { localStorage.removeItem(KEY); } catch {} };

  const sessUser = d => { let id = null; try { id = sessionStorage.getItem('ihq.demo.uid'); } catch {} return d.users.find(u => u.id === id && u.status === 'active'); };
  const staff = u => u.role === 'owner' || u.role === 'admin';
  const canSee = (u, t) => staff(u) || u.categories.includes('*') || u.categories.includes(t.category);
  const seatsUsed = d => d.users.filter(u => u.status !== 'disabled').length;
  const orgSum = d => ({ ...d.org, active: true, seatsUsed: seatsUsed(d) });
  const team = t => { const { code, ...r } = t; return { ...r, hasPhoto: !!t.photoUrl, hasAudio: !!t.audioUrl }; };
  const E = (s, error) => ({ s, b: { error } });
  const log = (d, u, action, target, detail = '') => d.audit.push({ at: now(), actor: u ? u.name : 'requester', action, target, detail, ip: '203.0.113.' + (u ? 2 : 50) });

  function handle(method, path, body, q) {
    const d = load(); let m;
    const r = (b, s = 200) => { save(d); return { s, b }; };
    if (path === 'public/challenge') return r({ challenge: 'demo', bits: 0 });
    if ((m = path.match(/^public\/org\/([\w-]+)$/))) return r({ id: d.org.id, name: d.org.name, slug: d.org.slug, active: true, categories: d.org.categories.map(k => ({ key: k, ...CATALOG[k] })) });
    if ((m = path.match(/^public\/org\/[\w-]+\/duplicates$/))) return r(d.tickets.filter(t => t.status !== 'complete' && t.sub === q.get('sub') && t.location.toLowerCase() === (q.get('location') || '').toLowerCase()).slice(-1).map(t => ({ id: t.id, sub: t.sub, location: t.location, status: t.status, createdAt: t.createdAt })));
    if (path.match(/^public\/org\/[\w-]+\/tickets$/) && method === 'POST') {
      if (body.website) return E(400, 'Security check failed.');
      d.org.seq++; const c = code();
      const t = { id: 'IN-' + d.org.seq, name: body.name, email: body.email, phone: body.phone, category: body.category, sub: body.sub, method: body.method, description: body.description || body.transcript || '', transcript: body.transcript,
        location: body.location, started: body.started, urgency: body.urgency, photoUrl: body.photo || '', audioUrl: body.audio || '', code: c, status: 'new', createdAt: now(), watchers: [], notes: [], history: [{ at: now(), status: 'new', text: 'Ticket submitted' }] };
      d.tickets.push(t); d.outbox.push(mail(t, 'created')); log(d, null, 'ticket.created', t.id, `${t.sub} @ ${t.location}`);
      const alerted = d.users.filter(u => u.role === 'owner' || u.categories.includes('*') || u.categories.includes(t.category)).map(u => u.email);
      d.outbox.push({ to: alerted, subject: `[${t.id}] New ${t.urgency} ticket: ${t.sub}`, at: now(), status: 'logged', ticket: t.id, event: 'team-alert' });
      return r({ id: t.id, trackCode: c }, 201);
    }
    if (path.match(/^public\/org\/[\w-]+\/follow$/)) { const t = d.tickets.find(x => x.id === body.id); if (!t) return E(404, 'Not found'); const c = code(); t.watchers.push({ email: body.email, code: c }); return r({ ok: true, id: t.id, trackCode: c }); }
    if (path === 'public/track' || path === 'public/rate') {
      const k = norm(body.code), t = d.tickets.find(x => norm(x.code) === k || x.watchers.some(w => norm(w.code) === k));
      if (!t) return E(404, 'We couldn’t find a ticket with that tracking code.');
      if (path === 'public/rate') { t.rating = body.rating; log(d, null, 'ticket.rated', t.id, body.rating + '★'); return r({ ok: true }); }
      return r({ id: t.id, status: t.status, sub: t.sub, location: t.location, category: t.category, history: t.history, rating: t.rating, org: d.org.name, canRate: norm(t.code) === k });
    }
    // ---------- auth ----------
    if (path === 'auth/login') {
      const u = d.users.find(x => x.email === String(body.email || '').toLowerCase());
      if (!u || body.password !== 'Demo-Password-2026') return E(401, 'Email or password is incorrect.');
      try { sessionStorage.setItem('ihq.demo.uid', u.id); } catch {} u.lastLoginAt = now(); log(d, u, 'auth.login', ''); return r({ ok: true, csrf: 'demo' });
    }
    if (path === 'auth/logout' || path === 'auth/logout-all') { try { sessionStorage.removeItem('ihq.demo.uid'); } catch {} return r({ ok: true }); }
    if (path === 'auth/forgot') return r({ ok: true });
    if (path === 'auth/signup') return r({ ok: true, verify: true });
    const u = sessUser(d);
    if (path === 'auth/me') return u ? r({ user: { id: u.id, name: u.name, email: u.email, role: u.role, categories: u.categories, mfa: u.mfa }, org: orgSum(d), csrf: 'demo', catalog: CATALOG, billingMode: 'dev', mfaRequired: false }) : r({ user: null });
    if (!u) return E(401, 'Please sign in.');
    if (path === 'auth/sessions') return r([{ current: true, createdAt: u.lastLoginAt, lastSeen: now(), ip: '203.0.113.2', ua: navigator.userAgent }]);
    if (path === 'auth/password') return body.next?.length >= 12 ? r({ ok: true }) : E(400, 'Use at least 12 characters.');
    if (path.startsWith('auth/mfa')) return E(400, 'Two-step setup needs the real server. In the full product this shows a QR code for your authenticator app.');
    // ---------- tickets ----------
    if (path === 'tickets') {
      const vis = d.tickets.filter(t => canSee(u, t)), ids = new Set(vis.map(t => t.id));
      return r({ tickets: vis.map(team).reverse(), outbox: d.outbox.filter(x => ids.has(x.ticket)).slice(-60).reverse(),
        log: d.audit.filter(a => a.action.startsWith('ticket.') && ids.has(a.target)).slice(-60).reverse().map(a => ({ at: a.at, text: `${a.target} ${a.action.split('.')[1]}${a.detail ? ' — ' + a.detail : ''} (${a.actor})` })) });
    }
    if ((m = path.match(/^tickets\/IN-(\d+)\/(start|complete|note)$/))) {
      const t = d.tickets.find(x => x.id === 'IN-' + m[1]);
      if (!t || !canSee(u, t)) return E(404, `No ticket IN-${m[1]} in your categories.`);
      if (m[2] === 'note') { t.notes.push({ at: now(), by: u.name, text: body.text }); log(d, u, 'ticket.note', t.id); return r(team(t)); }
      if (m[2] === 'start') { if (t.status !== 'new') return E(409, `${t.id} is already ${t.status === 'progress' ? 'in progress' : 'complete'}.`);
        Object.assign(t, { status: 'progress', startedAt: now(), assigneeId: u.id, assigneeName: u.name }); t.history.push({ at: now(), status: 'progress', text: `${u.name} started solving` }); d.outbox.push(mail(t, 'started')); log(d, u, 'ticket.started', t.id); }
      else { if (t.status !== 'progress') return E(409, t.status === 'new' ? `${t.id} hasn’t been started yet. Use Start solving first.` : `${t.id} is already complete.`);
        Object.assign(t, { status: 'complete', completedAt: now(), resolution: body.resolution || '', assigneeId: u.id, assigneeName: u.name }); t.history.push({ at: now(), status: 'complete', text: `${u.name} marked it done${body.resolution ? ': ' + body.resolution : ''}` }); d.outbox.push(mail(t, 'completed')); log(d, u, 'ticket.completed', t.id, body.resolution); }
      return r(team(t));
    }
    if (path === 'qr') {
      const url = `${location.origin}/r/${d.org.slug}?` + new URLSearchParams({ loc: q.get('loc') || '', ...(q.get('cat') && { cat: q.get('cat') }) });
      const g = qrcode(0, 'M'); g.addData(url); g.make();
      return r({ url, svg: g.createSvgTag({ cellSize: 4, margin: 2, scalable: true }).replace(/fill="black"/g, 'fill="#011C55"') });
    }
    // ---------- owner/admin ----------
    if (!staff(u) && /^(team|org|audit|billing)/.test(path)) return E(403, 'You don’t have permission for that.');
    if (path === 'team' && method === 'GET') return r({ members: d.users, seats: d.org.subscription.seats, seatsUsed: seatsUsed(d) });
    if (path === 'team' && method === 'POST') {
      if (seatsUsed(d) >= d.org.subscription.seats) return E(402, `All ${d.org.subscription.seats} seats are in use. Add seats under Billing.`);
      if (d.users.some(x => x.email === body.email.toLowerCase())) return E(409, 'That email already has an I Need HQ account.');
      const nu = { id: 'u-' + rnd(6), email: body.email.toLowerCase(), name: body.name, role: body.role, categories: body.categories.includes('*') ? ['*'] : body.categories, status: 'invited', mfa: false, createdAt: now() };
      d.users.push(nu); log(d, u, 'team.invited', nu.email, `${nu.role}: ${nu.categories.join(', ')}`); return r(nu, 201);
    }
    if ((m = path.match(/^team\/([\w-]+)$/))) {
      const x = d.users.find(y => y.id === m[1]); if (!x || x.role === 'owner') return E(400, 'That member can’t be changed.');
      if (method === 'DELETE') { d.users = d.users.filter(y => y !== x); log(d, u, 'team.removed', x.email); return r({ ok: true }); }
      if (body.categories) x.categories = body.categories.includes('*') ? ['*'] : body.categories;
      if (body.role) x.role = body.role;
      if (body.status) x.status = body.status === 'disabled' ? 'disabled' : (x.status === 'disabled' ? 'active' : x.status);
      log(d, u, 'team.updated', x.email); return r(x);
    }
    if (path === 'org') { if (body.categories?.length) d.org.categories = body.categories; log(d, u, 'org.updated', ''); return r(orgSum(d)); }
    if (path === 'audit') return r({ intact: true, entries: d.audit.slice().sort((a, b) => a.at < b.at ? 1 : -1) });
    if (u.role !== 'owner' && path.startsWith('billing')) return E(403, 'Only the owner can manage billing.');
    if (path === 'billing') return r({ ...orgSum(d), mode: 'dev' });
    if (path === 'billing/seats') { if (body.seats < seatsUsed(d)) return E(400, `You have ${seatsUsed(d)} members. Remove members first.`); d.org.subscription.seats = body.seats; log(d, u, 'billing.seats', String(body.seats)); return r(orgSum(d)); }
    if (path === 'billing/checkout') { Object.assign(d.org.subscription, { status: 'active', plan: 'paid', currentPeriodEnd: new Date(Date.now() + 30 * 864e5).toISOString() }); return r({ ok: true, dev: true }); }
    return E(404, 'Not found');
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = String(input?.url || input);
    const i = url.indexOf('/api/');
    if (i < 0) return realFetch(input, init);
    const u = new URL(url.slice(i + 5), 'https://x/');
    let body = {}; try { body = init.body ? JSON.parse(init.body) : {}; } catch {}
    await new Promise(r => setTimeout(r, 120)); // feel like a network
    const { s, b } = handle((init.method || 'GET').toUpperCase(), decodeURIComponent(u.pathname.slice(1)), body, u.searchParams);
    return new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
  };
})();
