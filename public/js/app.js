'use strict';
// Team app — only reachable after sign-in. The server enforces every permission; the UI just hides what you can't use.
{
let ME = null, CAT = {}, DB = null, pollT = null, AUTHOPT = null;
const authOptions = async () => AUTHOPT || (AUTHOPT = await api('public/auth-options').catch(() => ({ google: false })));
const GBTN = label => `<button type="button" class="btn block gbtn" id="gGo"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg><span>${label}</span></button><div class="orline"><span>or</span></div>`;
const catLabel = k => k === '*' ? 'All categories' : (CAT[k]?.label || k);
/** Load the host's category list (built-in + custom); custom ones get a tag icon. */
function setCatalog(c) { CAT = c || {}; for (const k of Object.keys(CAT)) ICONS[k] = CAT[k].icon || ICONS[k] || '🏷️'; }
const show = id => $$('.view').forEach(v => v.classList.toggle('on', v.id === id));
const isStaff = () => ME && ['owner', 'admin'].includes(ME.user.role);
const isOwner = () => ME?.user.role === 'owner';

async function call(path, opts) {
  try { return await api(path, opts); }
  catch (e) {
    if (e.status === 401 && ME) { ME = null; authView('login', 'Your session ended. Please sign in again.'); }
    if (e.data?.mfaSetupRequired) { location.hash = '#security'; }
    throw e;
  }
}

/* ============================ AUTH ============================ */
function authView(kind, msg = '', extra = {}) {
  clearInterval(pollT); $('#nav').innerHTML = ''; $('#orgName').textContent = ''; $('#banner').innerHTML = '';
  const box = $('#authBox'); show('v-auth');
  const head = (t, s) => `<a href="/" aria-label="I Need HQ home"><img class="logo" src="/assets/logo.png" alt="I Need HQ"></a><div class="stepq">${t}</div><div class="stepsub">${s}</div>${msg ? `<div class="note" style="margin-top:12px">${esc(msg)}</div>` : ''}`;
  const tabs = on => `<div class="authtabs" role="tablist"><button type="button" role="tab" data-t="login" class="${on === 'login' ? 'on' : ''}">Sign in</button><button type="button" role="tab" data-t="signup" class="${on === 'signup' ? 'on' : ''}">Create host account</button></div>`;
  const bindTabs = () => $$('[data-t]', box).forEach(b => b.addEventListener('click', () => authView(b.dataset.t)));
  if (kind === 'signup') {
    box.innerHTML = head('Create a host account', 'For organizations that receive requests. You’ll be the owner and can invite your team after.') + tabs('signup') + `<form id="f" novalidate>
      <label class="f" for="sOrg">Organization name</label><input class="in" id="sOrg" maxlength="80" autocomplete="organization" required>
      <div id="gSlot"></div>
      <label class="f" for="sName">Your name</label><input class="in" id="sName" maxlength="80" autocomplete="name" required>
      <label class="f" for="sEmail">Work email</label><input class="in" id="sEmail" type="email" maxlength="254" autocomplete="email" required>
      <label class="f" for="sPw">Password</label><input class="in" id="sPw" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
      <div class="small muted" style="margin-top:6px">At least 12 characters. A short phrase works well.</div>
      <div class="hp" aria-hidden="true"><label>Website <input id="sHp" tabindex="-1" autocomplete="off"></label></div>
      <div class="err" id="aErr" role="alert"></div><button class="btn pri block" id="sGo" style="margin-top:14px">Create account</button></form>
      <p class="small muted" style="margin-top:12px">Free trial · one subscription per host · add team seats any time.</p>`;
    bindTabs(); Pow.start('signup'); $('#sOrg').focus();
    authOptions().then(o => { if (!o.google || !$('#gSlot')) return;
      $('#gSlot').innerHTML = `<div style="margin-top:12px">${GBTN('Continue with Google')}</div>`;
      $('#gGo').addEventListener('click', () => { const org = $('#sOrg').value.trim();
        if (org.length < 2) { $('#aErr').textContent = 'Enter your organization name first, then continue with Google.'; return $('#sOrg').focus(); }
        location.href = '/api/auth/google/start?mode=signup&org=' + encodeURIComponent(org); }); });
    $('#f').addEventListener('submit', async e => {
      e.preventDefault(); $('#aErr').textContent = '';
      const body = { orgName: $('#sOrg').value.trim(), name: $('#sName').value.trim(), email: $('#sEmail').value.trim(), password: $('#sPw').value, website: $('#sHp').value };
      if (body.orgName.length < 2 || body.name.length < 2) return ($('#aErr').textContent = 'Enter your organization and your name.');
      if (!emailOk(body.email)) return ($('#aErr').textContent = 'Enter a valid email.');
      if (body.password.length < 12) return ($('#aErr').textContent = 'Use at least 12 characters for your password.');
      const btn = $('#sGo'); btn.disabled = true; btn.textContent = 'Creating…';
      try { await api('auth/signup', { method: 'POST', body: { ...body, ...(await Pow.get()) } }); authView('checkEmail', '', { email: body.email }); }
      catch (err) { $('#aErr').textContent = err.message; btn.disabled = false; btn.textContent = 'Create account'; Pow.start('signup'); }
    });
  }
  if (kind === 'checkEmail') {
    box.innerHTML = head('Check your email', `We sent a confirmation link to <b>${esc(extra.email)}</b>. Click it to activate your host account. The link works for 48 hours.`) + `
      <div class="note" style="margin-top:14px">Didn’t get it? Check spam, or resend it.</div>
      <div class="row" style="margin-top:14px"><button class="btn" id="resend">Resend email</button><button class="btn ghost" id="toLogin">Back to sign in</button></div>`;
    $('#toLogin').addEventListener('click', () => authView('login'));
    $('#resend').addEventListener('click', async () => { try { await api('auth/resend-verify', { method: 'POST', body: { email: extra.email } }); toast('If that account is waiting for confirmation, a new link is on its way.'); } catch (e) { toast(e.message); } });
  }
  if (kind === 'login') {
    box.innerHTML = head('Response team', 'Sign in to handle requests, or create an account for your organization.') + tabs('login') + `<div id="gSlot"></div><form id="f" novalidate>
      <label class="f" for="aE">Email</label><input class="in" id="aE" type="email" autocomplete="username" maxlength="254" required>
      <label class="f" for="aP">Password</label><input class="in" id="aP" type="password" autocomplete="current-password" maxlength="200" required>
      <div class="err" id="aErr" role="alert"></div><button class="btn pri block" style="margin-top:14px">Sign in</button></form>
      <div class="row" style="justify-content:space-between;margin-top:14px"><a href="#" id="forgot">Forgot password?</a><a href="/">← Back to the I Need HQ button</a></div>`;
    bindTabs(); $('#aE').focus();
    authOptions().then(o => { if (!o.google || !$('#gSlot')) return;
      $('#gSlot').innerHTML = `<div style="margin-top:16px">${GBTN('Sign in with Google')}</div>`;
      $('#gGo').addEventListener('click', () => { location.href = '/api/auth/google/start?mode=login'; }); });
    $('#forgot').addEventListener('click', e => { e.preventDefault(); authView('forgot'); });
    $('#f').addEventListener('submit', async e => {
      e.preventDefault(); $('#aErr').textContent = '';
      try {
        const r = await api('auth/login', { method: 'POST', body: { email: $('#aE').value.trim(), password: $('#aP').value } });
        if (r.mfaRequired) return authView('mfa', '', { mfaToken: r.mfaToken });
        start();
      } catch (err) {
        $('#aErr').textContent = err.message; $('#aP').value = '';
        if (err.status === 403 && /confirm your email/i.test(err.message)) authView('checkEmail', '', { email: $('#aE').value.trim() });
      }
    });
  }
  if (kind === 'mfa') {
    box.innerHTML = head('Two-step verification', 'Enter the 6-digit code from your authenticator app.') + `<form id="f" novalidate>
      <input class="in bignum" id="aC" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required>
      <div class="err" id="aErr" role="alert"></div><button class="btn pri block" style="margin-top:14px">Verify</button></form>`;
    $('#aC').focus();
    $('#f').addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('auth/mfa/verify', { method: 'POST', body: { mfaToken: extra.mfaToken, code: $('#aC').value.trim() } }); start(); }
      catch (err) { $('#aErr').textContent = err.message; $('#aC').value = ''; }
    });
  }
  if (kind === 'forgot') {
    box.innerHTML = head('Reset your password', 'We’ll email you a link that works once and expires in 30 minutes.') + `<form id="f" novalidate>
      <label class="f" for="aE">Email</label><input class="in" id="aE" type="email" autocomplete="username" required>
      <button class="btn pri block" style="margin-top:14px">Send reset link</button></form><p><a href="#" id="back">← Back to sign in</a></p>`;
    $('#back').addEventListener('click', e => { e.preventDefault(); authView('login'); });
    $('#f').addEventListener('submit', async e => { e.preventDefault(); try { await api('auth/forgot', { method: 'POST', body: { email: $('#aE').value.trim() } }); } catch {} authView('login', 'If that email has an account, a reset link is on its way.'); });
  }
  if (kind === 'reset' || kind === 'invite') {
    const inv = kind === 'invite';
    box.innerHTML = head(inv ? `Join ${esc(extra.org || 'your team')}` : 'Choose a new password', inv ? `You were invited as ${esc(extra.email || '')}.` : 'Use at least 12 characters.') + `<form id="f" novalidate>
      ${inv ? `<label class="f" for="aN">Your name</label><input class="in" id="aN" maxlength="80" value="${esc(extra.name || '')}" autocomplete="name">` : ''}
      <input type="email" autocomplete="username" value="${esc(extra.email || '')}" hidden>
      <label class="f" for="aP">New password</label><input class="in" id="aP" type="password" autocomplete="new-password" minlength="12" maxlength="128" required>
      <label class="f" for="aP2">Confirm password</label><input class="in" id="aP2" type="password" autocomplete="new-password" required>
      <div class="err" id="aErr" role="alert"></div><button class="btn pri block" style="margin-top:14px">${inv ? 'Join team' : 'Save password'}</button></form>`;
    $('#f').addEventListener('submit', async e => {
      e.preventDefault(); $('#aErr').textContent = '';
      if ($('#aP').value !== $('#aP2').value) return ($('#aErr').textContent = 'The passwords don’t match.');
      try {
        if (inv) { await api('auth/accept-invite', { method: 'POST', body: { token: extra.token, name: $('#aN').value.trim(), password: $('#aP').value } }); start(); }
        else { await api('auth/reset', { method: 'POST', body: { token: extra.token, password: $('#aP').value } }); authView('login', 'Password updated. Please sign in.'); }
      } catch (err) { $('#aErr').textContent = err.message; }
    });
  }
}

/* ============================ SHELL ============================ */
async function start() {
  try { ME = await api('auth/me'); } catch { ME = null; }
  if (!ME?.user) { ME = null; return authView(location.hash === '#signup' ? 'signup' : 'login'); }
  setCatalog(ME.catalog);
  $('#orgName').textContent = ME.org.name;
  const items = [['portal', 'Response portal'], ['qr', 'QR codes'], ...(isStaff() ? [['team', 'Team']] : []), ...(isOwner() ? [['billing', 'Billing']] : []), ['security', 'Security'], ...(isStaff() ? [['activity', 'Activity']] : [])];
  $('#nav').innerHTML = items.map(([k, l]) => `<a href="#${k}" data-r="${k}">${l}</a>`).join('') + `<a href="/help#host" target="_blank" rel="noopener">How to use</a><button id="signout">Sign out</button>`;
  $('#signout').addEventListener('click', async () => { try { await api('auth/logout', { method: 'POST', body: {} }); } catch {} ME = null; authView('login', 'You’re signed out.'); });
  banner();
  route();
}
function banner() {
  const o = ME.org, s = o.subscription; let h = '';
  if (ME.mfaRequired && !ME.user.mfa) h = `<div class="note warn" style="margin-bottom:14px">🔐 Your host requires two-step verification for admins. Set it up under <a href="#security">Security</a>.</div>`;
  else if (isStaff() && !ME.emailLive) h = `<div class="note warn" style="margin-bottom:14px">✉️ Email delivery isn’t switched on yet, so requesters and invited team members won’t receive emails. The server operator can turn it on with <b>sudo ihq-email</b>.</div>`;
  else if (!o.active) h = `<div class="note bad" style="margin-bottom:14px">This host’s subscription is inactive, so requests are paused. ${isOwner() ? 'Renew it under <a href="#billing">Billing</a>.' : 'Ask your host owner to renew it.'}</div>`;
  else if (s.status === 'trialing') { const d = Math.max(0, Math.ceil((new Date(s.trialEndsAt) - Date.now()) / 864e5)); h = `<div class="note" style="margin-bottom:14px">Free trial: ${d} day${d === 1 ? '' : 's'} left · ${o.seatsUsed} of ${s.seats} seats used.${isOwner() ? ' <a href="#billing">Start subscription</a>' : ''}</div>`; }
  $('#banner').innerHTML = h;
}
function route() {
  if (!ME) return;
  const r = location.hash.slice(1) || 'portal';
  const allowed = { portal: 1, qr: 1, security: 1, team: isStaff(), billing: isOwner(), activity: isStaff() };
  const k = allowed[r] ? r : 'portal';
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === k));
  clearInterval(pollT);
  show('v-' + k);
  ({ portal: Portal, qr: QR, team: Team, billing: Billing, security: Sec, activity: Activity })[k].open();
}
addEventListener('hashchange', route);

/* ============================ PORTAL ============================ */
const Portal = {
  tab: 'new',
  open() {
    const myCats = ME.user.categories;
    $('#v-portal').innerHTML = `<div class="ptop"><h1>Response portal</h1><span class="muted small">Signed in as ${esc(ME.user.name)}</span></div>
      <div class="mycats">You handle: ${myCats.includes('*') || isStaff() ? '<span class="pill">All categories</span>' : myCats.map(c => `<span class="pill">${ICONS[c] || ''} ${esc(catLabel(c))}</span>`).join('')}</div>
      <div id="gs"></div>
      <div class="stats" id="stats"></div>
      <div class="card actions">
        <button class="btn go" id="startBtn">▶ Start solving</button><button class="btn ok" id="doneBtn">✓ Done</button>
        <label class="sr" for="q">Search</label><input class="in" id="q" placeholder="Search name, location, ticket #…">
        <label class="sr" for="fCat">Category</label><select class="in" id="fCat"><option value="">All my categories</option>${ME.org.categories.filter(k => isStaff() || myCats.includes('*') || myCats.includes(k)).map(k => `<option value="${esc(k)}">${esc(catLabel(k))}</option>`).join('')}</select>
        <label class="sr" for="fUrg">Urgency</label><select class="in" id="fUrg"><option value="">Any urgency</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
        <button class="btn sm" id="csv">⬇ CSV</button></div>
      <div class="tabs" id="tabs">${[['new', 'New tickets'], ['progress', 'In progress'], ['complete', 'Complete']].map(([k, l]) => `<button class="tab ${this.tab === k ? 'on' : ''}" data-s="${k}">${l} <em>0</em></button>`).join('')}</div>
      <div class="list" id="list"></div>
      <div class="lower"><div class="card panel"><h3>📧 Email updates</h3><div class="feed" id="outbox"></div></div>
        <div class="card panel"><h3>📊 By category</h3><div id="bars"></div><h3 style="margin-top:16px">🗒 Ticket activity</h3><div class="feed" id="log" style="max-height:200px"></div></div></div>`;
    $('#startBtn').addEventListener('click', () => this.ask('progress'));
    $('#doneBtn').addEventListener('click', () => this.ask('complete'));
    $('#csv').addEventListener('click', () => this.csv());
    ['#q', '#fCat', '#fUrg'].forEach(s => $(s).addEventListener('input', () => DB && this.list()));
    $$('#tabs .tab').forEach(b => b.addEventListener('click', () => { this.tab = b.dataset.s; $$('#tabs .tab').forEach(x => x.classList.toggle('on', x === b)); this.list(); }));
    this.refresh(); pollT = setInterval(() => this.refresh(), 15000);
  },
  async refresh() { try { DB = await call('tickets'); this.stats(); this.list(); this.side(); this.getStarted(); } catch {} },
  getStarted() {
    const el = $('#gs'); if (!el) return;
    if (!isStaff() || store.get('ihq.gs.hide.' + ME.org.id, false)) { el.innerHTML = ''; return; }
    const o = ME.org, pub = `${location.origin}/r/${o.slug}`, hasTickets = DB.tickets.length > 0, hasTeam = o.seatsUsed > 1;
    const step = (done, t, d) => `<li><span class="n ${done ? 'done' : ''}">${done ? '✓' : '•'}</span><div><b>${t}</b><div class="small muted">${d}</div></div></li>`;
    el.innerHTML = `<div class="card pad" style="margin-bottom:16px"><div class="row" style="justify-content:space-between"><h3>Get started</h3><button class="btn sm ghost" id="gsHide">Hide</button></div>
      <p class="small muted" style="margin:6px 0 0">Your help code is <span class="helpcode">${esc(o.code)}</span>. People can tap <b>I Need HQ</b> at ${esc(location.host)} and enter it, or scan your QR codes.</p>
      <ol class="steps" style="list-style:none;padding:0">
        ${step(false, 'Print QR codes for your rooms', '<a href="#qr">Open QR codes</a>. Each one fills in the room automatically.')}
        ${step(hasTeam, 'Invite your team and assign categories', '<a href="#team">Open Team</a>. Tech, Building, Cleaning and so on.')}
        ${step(hasTickets, 'Try it yourself', `Open <a href="${esc(pub)}" target="_blank" rel="noopener">your help page</a>, report a test issue, then start and finish it here.`)}
      </ol></div>`;
    $('#gsHide').addEventListener('click', () => { store.set('ihq.gs.hide.' + ME.org.id, true); el.innerHTML = ''; });
  },
  slaLeft: t => new Date(t.createdAt).getTime() + URG[t.urgency].sla * 3600e3 - Date.now(),
  stats() {
    const T = DB.tickets, today = new Date().toDateString(), done = T.filter(t => t.status === 'complete');
    const avg = done.length ? done.reduce((a, t) => a + (new Date(t.completedAt) - new Date(t.createdAt)), 0) / done.length : 0;
    const over = T.filter(t => t.status !== 'complete' && this.slaLeft(t) < 0).length, rated = done.filter(t => t.rating);
    $('#stats').innerHTML = [['Waiting', T.filter(t => t.status === 'new').length], ['Being solved', T.filter(t => t.status === 'progress').length],
      ['Done today', done.filter(t => new Date(t.completedAt).toDateString() === today).length], ['Avg. time to fix', avg ? dur(avg) : '—'],
      ['Past target', over, over ? 'color:var(--high)' : ''], ['Satisfaction', rated.length ? (rated.reduce((a, t) => a + t.rating, 0) / rated.length).toFixed(1) + '★' : '—']]
      .map(([k, v, st]) => `<div class="card stat"><span>${k}</span><b style="${st || ''}">${esc(v)}</b></div>`).join('');
    const n = { new: 0, progress: 0, complete: 0 }; T.forEach(t => n[t.status]++);
    $$('#tabs .tab').forEach(b => { b.querySelector('em').textContent = n[b.dataset.s]; });
  },
  filtered() {
    const q = $('#q').value.trim().toLowerCase(), c = $('#fCat').value, u = $('#fUrg').value, rank = { high: 0, medium: 1, low: 2 };
    return DB.tickets.filter(t => t.status === this.tab && (!c || t.category === c) && (!u || t.urgency === u) && (!q || [t.id, t.name, t.email, t.location, t.sub, t.description, t.assigneeName].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => this.tab === 'complete' ? new Date(b.completedAt) - new Date(a.completedAt) : (rank[a.urgency] - rank[b.urgency]) || (new Date(a.createdAt) - new Date(b.createdAt)));
  },
  list() {
    const L = this.filtered(), el = $('#list');
    if (!L.length) { el.innerHTML = `<div class="card empty"><span class="ic">${{ new: '📭', progress: '🛠', complete: '🎉' }[this.tab]}</span>${{ new: 'No new tickets in your categories.', progress: 'Nothing in progress right now.', complete: 'No completed tickets yet.' }[this.tab]}</div>`; return; }
    el.innerHTML = L.map(t => {
      let sla; if (t.status !== 'complete') { const l = this.slaLeft(t); sla = l < 0 ? `<span class="sla over">⏰ ${dur(-l)} past target</span>` : `<span class="sla ${l < URG[t.urgency].sla * 9e5 ? 'soon' : ''}">due in ${dur(l)}</span>`; }
      else sla = `<span class="sla">fixed in ${dur(new Date(t.completedAt) - new Date(t.createdAt))}${t.rating ? ' · ' + '★'.repeat(t.rating) : ''}</span>`;
      return `<div class="card tk" data-id="${esc(t.id)}" tabindex="0" role="button"><div class="id">${esc(t.id)}</div>
        <div><div class="t">${ICONS[t.category] || ''} ${esc(t.sub)} — ${esc(t.location)}</div>
        <div class="meta"><span>${esc(t.name)}</span><span>${t.method === 'record' ? '🎙 spoken' : '⌨️ typed'}${t.hasPhoto ? ' · 📷' : ''}</span><span>started ${esc(t.started.toLowerCase())}</span><span>${t.status === 'new' ? 'reported ' + ago(t.createdAt) : 'by ' + esc(t.assigneeName)}</span></div></div>
        <div class="right"><span class="pill ${esc(t.urgency)}">${URG[t.urgency].label}</span>${sla}
        ${t.status === 'new' ? `<button class="btn sm go" data-act="progress" data-id="${esc(t.id)}">Start</button>` : t.status === 'progress' ? `<button class="btn sm ok" data-act="complete" data-id="${esc(t.id)}">Done</button>` : ''}</div></div>`;
    }).join('');
    $$('.tk', el).forEach(c => { const open = e => { if (!e.target.dataset.act) this.detail(c.dataset.id); }; c.addEventListener('click', open); c.addEventListener('keydown', e => e.key === 'Enter' && open(e)); });
    $$('[data-act]', el).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); this.ask(b.dataset.act, b.dataset.id); }));
  },
  side() {
    $('#outbox').innerHTML = DB.outbox.length ? DB.outbox.slice(0, 40).map(m => `<div class="mail"><b>${esc(m.subject)}</b><span class="muted small">To ${esc(m.to.join(', '))} · ${ago(m.at)}${m.status === 'failed' ? ' · <span style="color:var(--high)">failed</span>' : m.status === 'logged' ? ' · logged (SMTP off)' : ''}</span></div>`).join('') : '<div class="muted small">No emails yet.</div>';
    $('#log').innerHTML = DB.log.length ? DB.log.slice(0, 50).map(l => `<div class="logrow"><time>${ago(l.at)}</time><span>${esc(l.text)}</span></div>`).join('') : '<div class="muted small">Nothing yet.</div>';
    const cnt = {}; DB.tickets.forEach(t => cnt[t.category] = (cnt[t.category] || 0) + 1); const max = Math.max(1, ...Object.values(cnt));
    $('#bars').innerHTML = Object.keys(cnt).map(k => `<div class="bar"><span>${ICONS[k] || ''} ${esc(catLabel(k))}</span><div class="track"><i style="width:${cnt[k] / max * 100}%"></i></div><span>${cnt[k]}</span></div>`).join('') || '<div class="muted small">No tickets yet.</div>';
  },
  ask(to, prefill = '') {
    const st = to === 'progress';
    modal(`<div class="mh"><div><h2>${st ? '▶ Start solving' : '✓ Mark as done'}</h2><div class="muted small">${st ? 'Moves the ticket to In progress. The requester sees it on their tracking page.' : 'Moves the ticket to Complete and emails the requester.'}</div></div><button class="x" data-close aria-label="Close">×</button></div>
      <div class="mb"><label class="f" for="mNum">Ticket number</label><input class="in bignum" id="mNum" placeholder="IN-1001" value="${esc(prefill)}" autocomplete="off">
      ${st ? '' : '<label class="f" for="mRes">What was done? <span class="muted">(included in the email)</span></label><textarea class="in" id="mRes" maxlength="1000" style="min-height:80px"></textarea>'}
      <div class="err" id="mErr" role="alert"></div><div id="mPrev" class="small muted" style="margin-top:6px"></div></div>
      <div class="mf"><button class="btn ghost" data-close>Cancel</button><button class="btn ${st ? 'go' : 'ok'}" id="mGo">${st ? 'Start solving' : 'Mark done'}</button></div>`);
    const inp = $('#mNum'), norm = v => { const d = v.replace(/\D/g, ''); return d ? 'IN-' + d : ''; };
    const prev = () => { const t = DB?.tickets.find(x => x.id === norm(inp.value)); $('#mPrev').innerHTML = t ? `${ICONS[t.category] || ''} <b>${esc(t.sub)}</b> — ${esc(t.location)} · ${esc(t.name)} · <span class="pill ${esc(t.status)}">${esc(t.status)}</span>` : ''; };
    inp.addEventListener('input', prev); prev(); setTimeout(() => { inp.focus(); inp.select(); }, 60);
    const go = async () => {
      const id = norm(inp.value); if (!id) return ($('#mErr').textContent = 'Enter a ticket number.');
      $('#mGo').disabled = true;
      try { await call(`tickets/${id}/${st ? 'start' : 'complete'}`, { method: 'POST', body: st ? {} : { resolution: $('#mRes').value.trim() } }); closeModal(); toast(`${id} → ${st ? 'In progress' : 'Complete'} · requester emailed`); this.tab = to; this.open(); }
      catch (e) { $('#mErr').textContent = e.message; $('#mGo').disabled = false; }
    };
    $('#mGo').addEventListener('click', go); inp.addEventListener('keydown', e => e.key === 'Enter' && go());
  },
  detail(id) {
    const t = DB.tickets.find(x => x.id === id); if (!t) return;
    const att = k => `/api/tickets/${encodeURIComponent(t.id)}/attachment/${k}`;
    modal(`<div class="mh"><div><div class="row"><h2>${esc(t.id)}</h2><span class="pill ${esc(t.status)}">${{ new: 'New', progress: 'In progress', complete: 'Complete' }[t.status]}</span><span class="pill ${esc(t.urgency)}">${URG[t.urgency].label}</span></div>
      <div class="muted">${ICONS[t.category] || ''} ${esc(t.categoryLabel || catLabel(t.category))} › ${esc(t.sub)}</div></div><button class="x" data-close aria-label="Close">×</button></div>
      <div class="mb">${t.description ? `<p style="font-size:16px">${esc(t.description)}</p>` : ''}
        ${t.hasAudio ? `<audio controls preload="none" src="${att('audio')}" style="width:100%"></audio>` : ''}
        ${t.transcript ? `<p class="small muted">Transcript: “${esc(t.transcript)}”</p>` : ''}
        ${t.hasPhoto ? `<img src="${att('photo')}" alt="Photo from the requester" style="width:100%;border-radius:12px;margin-top:8px">` : ''}
        <dl class="kv"><dt>Location</dt><dd>${esc(t.location)}</dd><dt>Started</dt><dd>${esc(t.started)}</dd>
          <dt>Requester</dt><dd>${esc(t.name)}<br>${esc(t.email)}${t.phone ? '<br>' + esc(t.phone) : ''}</dd>
          ${t.watchers.length ? `<dt>Following</dt><dd>${t.watchers.length} other${t.watchers.length > 1 ? 's' : ''}</dd>` : ''}
          ${t.assigneeName ? `<dt>Handled by</dt><dd>${esc(t.assigneeName)}</dd>` : ''}${t.resolution ? `<dt>Resolution</dt><dd>${esc(t.resolution)}</dd>` : ''}${t.rating ? `<dt>Rating</dt><dd>${'★'.repeat(t.rating)}</dd>` : ''}</dl>
        <h3 style="font-size:15px;margin-top:18px">Timeline</h3>
        <ul class="timeline">${t.history.map(h => `<li class="${h.status === 'progress' ? 'p' : h.status === 'complete' ? 'c' : ''}"><time>${fmt(h.at)}</time>${esc(h.text)}</li>`).join('')}
          ${t.notes.map(n => `<li class="n2"><time>${fmt(n.at)} · internal note</time><b>${esc(n.by)}:</b> ${esc(n.text)}</li>`).join('')}</ul>
        <div class="row"><label class="sr" for="nTxt">Internal note</label><input class="in" id="nTxt" maxlength="1000" placeholder="Add an internal note (not emailed)" style="flex:1"><button class="btn sm" id="nGo">Add</button></div></div>
      <div class="mf">${t.status === 'new' ? '<button class="btn go" id="dAct">▶ Start solving</button>' : t.status === 'progress' ? '<button class="btn ok" id="dAct">✓ Mark done</button>' : '<button class="btn" data-close>Close</button>'}</div>`);
    $('#dAct')?.addEventListener('click', () => { closeModal(); this.ask(t.status === 'new' ? 'progress' : 'complete', t.id); });
    $('#nGo').addEventListener('click', async () => { const v = $('#nTxt').value.trim(); if (!v) return; try { await call(`tickets/${t.id}/note`, { method: 'POST', body: { text: v } }); await this.refresh(); this.detail(t.id); } catch (e) { toast(e.message); } });
  },
  csv() {
    const cols = ['id', 'status', 'urgency', 'category', 'sub', 'location', 'started', 'name', 'email', 'phone', 'description', 'assigneeName', 'createdAt', 'startedAt', 'completedAt', 'resolution', 'rating'];
    const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }; // blocks spreadsheet formula injection
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([[cols.join(','), ...this.filtered().map(t => cols.map(c => cell(t[c])).join(','))].join('\n')], { type: 'text/csv' }));
    a.download = `i-need-hq-${this.tab}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
};

/* ============================ QR CODES ============================ */
const TOPIC_OK = /^[\p{L}\p{N}][\p{L}\p{N} .,'&()\/-]{1,39}$/u;   // same rule as the server
const QR = {
  share() {
    const pub = `${location.origin}/r/${ME.org.slug}`;
    modal(`<div class="mh"><div><h2>Email your users the link</h2><div class="muted small">Everyone you add gets one email with your help page link, your help code (${esc(ME.org.code)}) and a short guide, so they can report problems from their phone.</div></div><button class="x" data-close aria-label="Close">×</button></div>
      <form class="mb" id="shF">
        <label class="f" for="shE">Email addresses <span class="muted">(paste a list: one per line, or separated by commas)</span></label>
        <textarea class="in" id="shE" rows="6" placeholder="alex@school.org&#10;sam@school.org" spellcheck="false"></textarea>
        <label class="row" style="gap:8px;margin-top:10px;align-items:center"><input type="checkbox" id="shPast"> Also everyone who has already reported a problem here</label>
        <label class="f" for="shN">Add a note <span class="muted">(optional)</span></label>
        <textarea class="in" id="shN" rows="3" maxlength="500" placeholder="e.g. Use this for anything in the building that needs fixing."></textarea>
        <div class="small muted" style="margin-top:8px">They see it from <b>I Need HQ</b> on behalf of ${esc(ME.org.name)}; replies come to you (${esc(ME.user.email)}). Each person gets their own email, so nobody sees the others’ addresses. Only email people who expect to hear from your organization.</div>
        <div id="shOut" style="margin-top:12px"></div><div class="err" id="shErr" role="alert"></div></form>
      <div class="mf"><button class="btn ghost" data-close>Cancel</button><button class="btn" form="shF" id="shPrev">Review</button><button class="btn pri" id="shGo" hidden>Send</button></div>`);
    const body = confirm => ({ emails: $('#shE').value, includePast: $('#shPast').checked, note: $('#shN').value, confirm });
    for (const id of ['#shE', '#shPast', '#shN']) $(id).addEventListener('input', () => { $('#shGo').hidden = true; $('#shPrev').hidden = false; $('#shOut').innerHTML = ''; });
    $('#shF').addEventListener('submit', async e => { e.preventDefault(); $('#shErr').textContent = '';
      try { const p = (await call('org/share-link', { method: 'POST', body: body(false) })).preview;
        $('#shOut').innerHTML = `<div class="note">This will email <b>${p.recipients}</b> ${p.recipients === 1 ? 'person' : 'people'}${p.past ? ` (including ${p.past} who reported before)` : ''}. You can send ${p.leftToday} more today.<br><span class="small">Their link: <b>${esc(pub)}</b></span></div>`;
        const ok = p.recipients <= p.leftToday; $('#shGo').hidden = !ok; $('#shPrev').hidden = ok;
        if (!ok) $('#shErr').textContent = `That’s more than today’s limit (${p.leftToday} left). Remove some addresses or send the rest tomorrow.`;
        else $('#shGo').textContent = `Send to ${p.recipients} ${p.recipients === 1 ? 'person' : 'people'}`;
      } catch (err) { $('#shErr').textContent = err.message; } });
    $('#shGo').addEventListener('click', async () => { const b = $('#shGo'); b.disabled = true;
      try { const r = await call('org/share-link', { method: 'POST', body: body(true) }); closeModal(); toast(`Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}`); } catch (err) { $('#shErr').textContent = err.message; b.disabled = false; } });
  },
  open() {
    const pub = `${location.origin}/r/${ME.org.slug}`;
    $('#v-qr').innerHTML = `<div class="card pad noprint"><div class="stepq">QR codes for your rooms</div>
      <div class="stepsub">Print one for each room. Scanning it opens your help page with the location filled in.</div>
      <div class="note" style="margin-top:12px">Your help code: <span class="helpcode">${esc(ME.org.code)}</span> &nbsp;·&nbsp; Your help page: <b>${esc(pub)}</b> <button class="btn sm" id="cpPub">Copy link</button>${isStaff() ? ' <button class="btn sm pri" id="shareLink">✉️ Email the link to your users</button>' : ''}</div>
      <label class="f" for="qrLocs">Locations, one per line</label><textarea class="in" id="qrLocs" maxlength="4000">${esc(store.get('ihq.qrlocs', 'Office #22\nConference Room B\n2nd Floor Restroom\nFront Lobby'))}</textarea>
      <label class="f" for="qrCat">Pre-select a category (optional)</label><select class="in" id="qrCat"><option value="">None</option>${ME.org.categories.map(k => `<option value="${esc(k)}" ${store.get('ihq.qrcat', '') === k ? 'selected' : ''}>${esc(catLabel(k))}</option>`).join('')}</select>
      <div id="qrTopicBox" hidden><label class="f" for="qrTopic">Custom category <span class="muted">(optional)</span></label>
        <input class="in" id="qrTopic" maxlength="40" placeholder="e.g. Kitchen, Elevator, Parking lot">
        <div class="small muted">Type a name and click <b>Generate codes</b>: it’s added as a new category on your help page (and under Team, so you can assign people to it), and these QR codes open straight to it. Leave empty to use “Something else”.</div></div>
      <div class="row" style="margin-top:14px"><button class="btn pri" id="qrGo">Generate codes</button><button class="btn" id="qrPrint">🖨 Print</button><button class="btn" id="kiosk">🖥 Copy lobby-tablet (kiosk) link</button></div></div>
      <div class="qrgrid" id="qrOut"></div>`;
    $('#cpPub').addEventListener('click', () => copy(pub));
    $('#kiosk').addEventListener('click', () => copy(pub + '?kiosk=1'));
    $('#qrPrint').addEventListener('click', () => window.print());
    $('#qrGo').addEventListener('click', () => this.gen());
    $('#shareLink')?.addEventListener('click', () => this.share());
    const topicUi = () => { $('#qrTopicBox').hidden = $('#qrCat').value !== 'other'; };
    $('#qrCat').addEventListener('change', () => { topicUi(); if ($('#qrCat').value === 'other') $('#qrTopic').focus(); }); topicUi();
    this.gen();
  },
  async gen() {
    const locs = $('#qrLocs').value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 100), cat = $('#qrCat').value, out = $('#qrOut');
    const custom = cat === 'other' ? $('#qrTopic').value.replace(/\s+/g, ' ').trim() : '';
    if (locs.length) store.set('ihq.qrlocs', locs.join('\n'));
    if (custom) {   // create (or reuse) a real category, then make the codes for it
      if (!TOPIC_OK.test(custom)) return toast('Custom category: 2–40 letters, numbers, spaces and . , \' & ( ) / - only.');
      try { const r = await call('org/categories', { method: 'POST', body: { label: custom } }); ME.org = r.org; setCatalog(r.catalog); store.set('ihq.qrcat', r.key);
        toast(r.existed ? `Using your “${CAT[r.key].label}” category` : `Added “${custom}” to your help page categories`); } catch (e) { return toast(e.message); }
      return this.open();   // redraw with the new category selected, then generate
    }
    if (!locs.length) return toast('Add at least one location (one per line).');
    store.set('ihq.qrlocs', locs.join('\n')); store.set('ihq.qrcat', cat);
    out.innerHTML = '';
    const label = cat ? catLabel(cat) : '', topic = '';
    for (const l of locs) {
      try {
        const r = await call(`qr?loc=${encodeURIComponent(l)}&cat=${encodeURIComponent(cat)}&topic=${encodeURIComponent(topic)}`);
        const c = document.createElement('div'); c.className = 'card qrcard';
        // the SVG is generated by our own server from our own URL
        c.innerHTML = `<img src="/assets/logo.png" alt="I Need HQ"><div class="qr">${r.svg}</div><h4>${esc(l)}</h4><p>Need help here? Scan to report a problem${label ? ' · <b>' + esc(label) + '</b>' : ''}.</p><p>No camera? Go to <b>${esc(location.host)}</b> and enter code <b>${esc(ME.org.code)}</b></p>`;
        out.appendChild(c);
      } catch (e) { toast(e.message); break; }
    }
    if (out.children.length) { toast(`${out.children.length} QR code${out.children.length > 1 ? 's' : ''} ready${label ? ' for ' + label : ''}`); out.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  },
};
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast(text); } }

/* ============================ TEAM ============================ */
const catBoxes = (name, selected, allowAll = true) => `<div class="catpick">${allowAll ? `<label><input type="checkbox" name="${name}" value="*" ${selected.includes('*') ? 'checked' : ''}> All categories</label>` : ''}${ME.org.categories.map(k => `<label><input type="checkbox" name="${name}" value="${esc(k)}" ${selected.includes(k) ? 'checked' : ''}> ${ICONS[k] || ''} ${esc(catLabel(k))}</label>`).join('')}</div>`;
const picked = name => $$(`input[name="${name}"]:checked`).map(i => i.value);
/** The host's category picker, grouped by kind of organization (Everyday is open; other groups open when they have something on). */
function catGroups() {
  const on = new Set(ME.org.categories), custom = new Set(ME.org.custom || []);
  const box = k => `<label data-find="${esc((catLabel(k) + ' ' + (CAT[k].subs || []).join(' ')).toLowerCase())}"><input type="checkbox" name="orgcat" value="${esc(k)}" ${on.has(k) ? 'checked' : ''}> ${ICONS[k] || ''} ${esc(catLabel(k))}${custom.has(k) ? ` <button type="button" class="linkbtn" data-delcat="${esc(k)}" aria-label="Delete ${esc(catLabel(k))}">✕</button>` : ''}</label>`;
  const groups = [...(ME.groups || []), 'Your own'];
  const of = g => Object.keys(CAT).filter(k => g === 'Your own' ? custom.has(k) : !custom.has(k) && (CAT[k].group || 'Everyday') === g);
  return groups.map(g => { const ks = of(g); if (!ks.length) return '';
    const n = ks.filter(k => on.has(k)).length;
    return `<details class="catgroup" ${g === 'Everyday' || n ? 'open' : ''}><summary>${esc(g)} <span class="muted small" data-count="${ks.length}">${n ? `${n} on` : `${ks.length} available`}</span></summary><div class="catpick">${ks.map(box).join('')}</div></details>`; }).join('');
}
const Team = {
  async open() {
    let T; try { T = await call('team'); } catch (e) { $('#v-team').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; return; }
    const pct = Math.min(100, T.seatsUsed / T.seats * 100);
    $('#v-team').innerHTML = `<div class="ptop"><h1>Team</h1></div>
      <div class="split">
        <div class="card pad"><h3>Seats</h3><div class="seatbar"><i style="width:${pct}%"></i></div><b>${T.seatsUsed} of ${T.seats} seats used</b>
          <p class="small muted">Every active or invited member (including the owner) uses one seat. ${isOwner() ? '<a href="#billing">Add seats under Billing</a>.' : 'Ask the owner for more seats.'}</p>
          <h3 style="margin-top:18px">Help page categories</h3><p class="small muted">Requesters only see the categories you turn on.</p>
          <input class="in" id="catFind" type="search" placeholder="Find a category, e.g. parking, unit, printer" aria-label="Find a category" style="margin:8px 0">
          ${catGroups()}
          <button class="btn sm" id="saveCats" style="margin-top:10px">Save categories</button>
          <form class="row" id="addCatF" style="margin-top:12px;gap:8px"><label class="sr" for="addCat">New custom category</label><input class="in" id="addCat" maxlength="40" placeholder="Add a custom category, e.g. Kitchen" style="flex:1;min-width:180px"><button class="btn sm">＋ Add</button></form></div>
        <form class="card pad" id="invForm" novalidate><h3>Invite a team member</h3>
          <label class="f" for="iN">Name</label><input class="in" id="iN" maxlength="80" required>
          <label class="f" for="iE">Email</label><input class="in" id="iE" type="email" maxlength="254" required>
          <label class="f" for="iR">Role</label><select class="in" id="iR"><option value="responder">Responder: handles tickets in assigned categories</option>${isOwner() ? '<option value="admin">Admin: also manages team and settings</option>' : ''}</select>
          <label class="f">Assigned categories</label>${catBoxes('icat', [])}
          <div class="err" id="iErr" role="alert"></div>
          <button class="btn pri" style="margin-top:12px" ${T.seatsUsed >= T.seats ? 'disabled' : ''}>Send invite</button>${T.seatsUsed >= T.seats ? '<div class="small muted" style="margin-top:6px">All seats are in use.</div>' : ''}</form>
      </div>
      <div class="card" style="margin-top:16px"><div class="scroll"><table><thead><tr><th>Member</th><th>Role</th><th>Categories</th><th>Status</th><th>2-step</th><th>Last sign-in</th><th></th></tr></thead><tbody>
        ${T.members.map(m => `<tr><td><b>${esc(m.name)}</b><br><span class="small muted">${esc(m.email)}</span></td><td><span class="pill">${esc(m.role)}</span></td>
          <td>${m.categories.map(c => `<span class="pill" style="margin:2px">${ICONS[c] || ''} ${esc(catLabel(c))}</span>`).join('')}</td>
          <td><span class="pill ${esc(m.status)}">${esc(m.status)}</span></td><td>${m.mfa ? '✅' : '—'}</td><td class="small">${m.lastLoginAt ? ago(m.lastLoginAt) : '—'}</td>
          <td>${m.status === 'invited' ? `<button class="btn sm" data-resend="${esc(m.id)}">Resend</button> ` : ''}${m.role !== 'owner' && m.id !== ME.user.id ? `<button class="btn sm" data-edit="${esc(m.id)}">Edit</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
    $('#addCatF').addEventListener('submit', async e => { e.preventDefault(); const label = $('#addCat').value.replace(/\s+/g, ' ').trim();
      if (!TOPIC_OK.test(label)) return toast('Category name: 2–40 letters, numbers, spaces and . , \' & ( ) / - only.');
      try { const r = await call('org/categories', { method: 'POST', body: { label } }); ME.org = r.org; setCatalog(r.catalog); toast(r.existed ? 'That category already exists, and it’s switched on' : `Added “${label}”`); this.open(); } catch (err) { toast(err.message); } });
    $$('[data-delcat]').forEach(b => b.addEventListener('click', async e => { e.preventDefault(); const k = b.dataset.delcat;
      if (!confirm(`Delete the “${catLabel(k)}” category? It disappears from your help page and team assignments. Existing tickets keep their label.`)) return;
      try { const r = await call('org/categories/' + encodeURIComponent(k), { method: 'DELETE', body: {} }); ME.org = r.org; setCatalog({ ...r.catalog }); toast('Category deleted'); this.open(); } catch (err) { toast(err.message); } }));
    $$('.catgroup').forEach(g => g.addEventListener('change', () => { const sp = g.querySelector('[data-count]'), n = g.querySelectorAll('input[name="orgcat"]:checked').length; sp.textContent = n ? `${n} on` : `${sp.dataset.count} available`; }));
    $('#catFind')?.addEventListener('input', e => { const q = e.target.value.trim().toLowerCase();
      $$('.catgroup').forEach(g => { let any = false; g.querySelectorAll('label[data-find]').forEach(l => { const hit = !q || l.dataset.find.includes(q); l.hidden = !hit; any ||= hit; }); g.hidden = !any; if (q && any) g.open = true; }); });
    $('#saveCats').addEventListener('click', async () => { const c = picked('orgcat'); if (!c.length) return toast('Keep at least one category on.'); try { ME.org = await call('org', { method: 'PATCH', body: { categories: c } }); toast('Help page updated'); } catch (e) { toast(e.message); } });
    $('#invForm').addEventListener('submit', async e => {
      e.preventDefault(); $('#iErr').textContent = '';
      const cats = picked('icat'); if (!cats.length) return ($('#iErr').textContent = 'Assign at least one category.');
      try { await call('team', { method: 'POST', body: { name: $('#iN').value.trim(), email: $('#iE').value.trim(), role: $('#iR').value, categories: cats } }); toast('Invite sent'); ME = await api('auth/me'); banner(); this.open(); }
      catch (err) { $('#iErr').textContent = err.message; }
    });
    $$('[data-resend]').forEach(b => b.addEventListener('click', async () => { try { await call(`team/${b.dataset.resend}/resend`, { method: 'POST', body: {} }); toast('Invite sent again'); } catch (e) { toast(e.message); } }));
    $$('[data-edit]').forEach(b => b.addEventListener('click', () => this.edit(T.members.find(m => m.id === b.dataset.edit))));
  },
  edit(m) {
    modal(`<div class="mh"><div><h2>${esc(m.name)}</h2><div class="muted small">${esc(m.email)}</div></div><button class="x" data-close aria-label="Close">×</button></div>
      <div class="mb"><label class="f">Assigned categories</label>${catBoxes('ecat', m.categories)}
        ${isOwner() ? `<label class="f" for="eR">Role</label><select class="in" id="eR"><option value="responder" ${m.role === 'responder' ? 'selected' : ''}>Responder</option><option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option></select>` : ''}
        <div class="err" id="eErr" role="alert"></div></div>
      <div class="mf"><button class="btn danger" id="eDel">Remove</button><button class="btn" id="eDis">${m.status === 'disabled' ? 'Re-enable' : 'Disable access'}</button><button class="btn pri" id="eSave">Save</button></div>`);
    const run = async (fn, msg) => { try { await fn(); closeModal(); toast(msg); this.open(); } catch (e) { $('#eErr').textContent = e.message; } };
    $('#eSave').addEventListener('click', () => run(() => call(`team/${m.id}`, { method: 'PATCH', body: { categories: picked('ecat'), ...(isOwner() && { role: $('#eR').value }) } }), 'Member updated'));
    $('#eDis').addEventListener('click', () => run(() => call(`team/${m.id}`, { method: 'PATCH', body: { status: m.status === 'disabled' ? 'active' : 'disabled' } }), m.status === 'disabled' ? 'Access restored' : 'Access disabled and signed out'));
    $('#eDel').addEventListener('click', () => { if ($('#eDel').dataset.sure) run(async () => { await call(`team/${m.id}`, { method: 'DELETE', body: {} }); ME = await api('auth/me'); banner(); }, 'Member removed'); else { $('#eDel').dataset.sure = 1; $('#eDel').textContent = 'Click again to remove'; } });
  },
};

/* ============================ BILLING (owner) ============================ */
const Billing = {
  async open() {
    let B; try { B = await call('billing'); } catch (e) { $('#v-billing').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; return; }
    const s = B.subscription, paid = s.plan === 'paid', ended = paid && s.status === 'canceled', renew = ended && !B.unpaid, choose = !paid || renew, P = B.prices, canPay = B.mode !== 'stripe' || B.stripeReady;
    let plan = store.get('ihq.plan', P.year.available ? 'year' : 'month'); if (!P[plan]?.available) plan = P.month.available ? 'month' : 'year';
    const minSeats = Math.max(B.minSeats, B.seatsUsed);
    $('#v-billing').innerHTML = `<div class="ptop"><h1>Billing</h1></div>
      <div class="split"><div class="card pad"><h3>Your subscription</h3>
        <p class="small muted">One subscription covers this host. You pay per team member who handles tickets. People reporting problems are always free.</p>
        <dl class="kv"><dt>Status</dt><dd><span class="pill ${B.active ? 'active' : 'disabled'}">${esc(s.status)}</span></dd>
          ${paid && s.interval ? `<dt>Plan</dt><dd>${s.interval === 'year' ? `Yearly · $${P.year.perSeat}/seat/month` : `Monthly · $${P.month.perSeat}/seat/month`}</dd>` : ''}
          ${s.status === 'trialing' ? `<dt>Trial ends</dt><dd>${fmt(s.trialEndsAt)}</dd>` : ''}${ended ? (B.endedAt ? `<dt>Ended</dt><dd>${fmt(B.endedAt)}</dd>` : '') : B.cancelAt ? `<dt>Ends</dt><dd>${fmt(B.cancelAt)}</dd>` : s.currentPeriodEnd ? `<dt>Renews</dt><dd>${fmt(s.currentPeriodEnd)}</dd>` : ''}
          <dt>Seats</dt><dd>${B.seatsUsed} used of ${s.seats}</dd></dl>
        ${B.cancelAt && !ended ? `<div class="note warn" style="margin-top:14px">Your subscription is set to cancel on <b>${fmt(B.cancelAt)}</b>. Keep it and it renews as normal. You won’t be charged today.</div>
          <button class="btn pri" id="bResume" style="margin-top:12px">Keep my subscription</button>` : ''}
        ${ended && B.unpaid ? '<p class="note bad" style="margin-top:14px">Your subscription stopped because an invoice wasn’t paid. Pay it below to restart.</p>' : ''}
        ${choose && canPay ? `${renew ? '<p class="note" style="margin-top:14px">Your subscription has ended. Renew it to turn your help page back on. Your tickets, team and settings are still here.</p>' : ''}<h4 style="margin:18px 0 8px">${renew ? 'Renew your subscription' : 'Choose a plan'}</h4>
          <div class="plans" role="radiogroup" aria-label="Billing period">
            ${['month', 'year'].filter(k => P[k].available).map(k => `<button type="button" class="plan ${plan === k ? 'on' : ''}" data-plan="${k}" role="radio" aria-checked="${plan === k}">
              <b>${k === 'year' ? 'Yearly' : 'Monthly'}</b><span class="amt">$${P[k].perSeat}</span><span class="small muted">per seat / month${k === 'year' ? ', billed yearly' : ''}</span>
              ${k === 'year' && P.month.available ? `<span class="save">Save ${Math.round((1 - P.year.perSeat / P.month.perSeat) * 100)}%</span>` : ''}</button>`).join('')}</div>
          <label class="f" for="pSeats">Seats <span class="muted">(minimum ${minSeats})</span></label>
          <div class="row"><button class="btn" id="pMinus" aria-label="Fewer seats">−</button><input class="in bignum" id="pSeats" type="number" min="${minSeats}" max="500" value="${Math.max(minSeats, s.seats)}" style="width:110px"><button class="btn" id="pPlus" aria-label="More seats">+</button></div>
          <p class="total" id="pTotal"></p>
          <button class="btn pri" id="bStart">${renew ? 'Renew subscription' : 'Continue to secure checkout'} →</button>
          <p class="small muted" style="margin-top:8px">Payments are handled by Stripe. We never see your card number. Cancel anytime from “Manage subscription”.</p>` : ''}
        ${renew && !canPay ? '<p class="note small">Online payment isn’t available right now. Contact support to renew.</p>' : ''}
        ${!paid && !canPay ? '<p class="note small">Online payment is coming soon. Your trial keeps working, and support can extend it if you need more time.</p>' : ''}
        ${paid && B.mode === 'stripe' ? '<div class="row" style="margin-top:16px"><button class="btn" id="bPortal">Manage subscription, payment method &amp; invoices</button></div>' : ''}
        ${B.mode === 'dev' ? '<p class="note warn small" style="margin-top:14px">Development billing mode: no payment is taken. Set the STRIPE_* keys before going live.</p>' : ''}</div>
      <div class="card pad"><h3>Team seats</h3><p class="small muted">${ended ? (renew ? 'Choose how many seats you need when you renew.' : 'You can change seats once your subscription is active again.') : paid ? `Add seats to invite more responders. You can’t go below ${minSeats} seat${minSeats === 1 ? '' : 's'}.` : `Your trial includes ${s.seats} seats. Choose how many you need when you subscribe.`}</p>
        ${paid && !ended ? `<div class="row" style="margin-top:10px"><button class="btn" id="sMinus" aria-label="Fewer seats">−</button><input class="in bignum" id="sN" type="number" min="${minSeats}" max="500" value="${s.seats}" style="width:120px"><button class="btn" id="sPlus" aria-label="More seats">+</button></div>
        <div class="err" id="sErr" role="alert"></div><button class="btn pri" id="sSave" style="margin-top:12px">Update seats</button><p class="small muted" style="margin-top:8px">Changes are prorated on your next invoice.</p>` : ''}</div></div>
      <div class="card pad danger-zone" style="margin-top:18px"><h3>Close account</h3>
        <p class="small muted">Permanently deletes ${esc(ME.org.name)}: all tickets and photos, team members, QR settings and the activity log. Your help page and QR codes stop working. Backup copies are removed automatically within 14 days. This can’t be undone.</p>
        <button class="btn danger" id="bClose">Close account and delete all data…</button></div>`;
    $('#bClose').addEventListener('click', () => {
      modal(`<div class="mh"><h2>Close ${esc(ME.org.name)}?</h2><button class="x" data-close aria-label="Close">×</button></div>
        <form class="mb" id="clF"><p>This permanently deletes every ticket, photo, team member and log record for this organization. Export your activity log first if you need a copy.</p>
        <label class="f" for="clN">Type <b>${esc(ME.org.name)}</b> to confirm</label><input class="in" id="clN" autocomplete="off" required>
        ${signFields()}
        <div class="err" id="clErr" role="alert"></div></form>
        <div class="mf"><button class="btn ghost" data-close>Keep my account</button><button class="btn danger" form="clF">Delete everything</button></div>`);
      $('#clF').addEventListener('submit', async e => { e.preventDefault();
        try { await call('org/close', { method: 'POST', body: { confirm: $('#clN').value, ...signBody() } }); closeModal(); ME = null;
          document.body.innerHTML = '<main><div class="card pad" style="max-width:520px;margin:60px auto;text-align:center"><h1>Account closed</h1><p>All of your organization’s data has been deleted. Thank you for using I Need HQ.</p><p><a class="btn pri" href="/">Home</a></p></div></main>';
        } catch (err) { $('#clErr').textContent = err.message; } });
    });
    const n = $('#sN');
    if (n) {
      $('#sMinus').addEventListener('click', () => { n.value = Math.max(minSeats, +n.value - 1); });
      $('#sPlus').addEventListener('click', () => { n.value = Math.min(500, +n.value + 1); });
      $('#sSave').addEventListener('click', async () => { try { await call('billing/seats', { method: 'POST', body: { seats: +n.value } }); toast('Seats updated'); ME = await api('auth/me'); banner(); this.open(); } catch (e) { $('#sErr').textContent = e.message; } });
    }
    const ps = $('#pSeats');
    const total = () => { if (!ps) return; const k = Math.max(minSeats, Math.min(500, Math.floor(+ps.value) || minSeats)), per = P[plan].perSeat;
      $('#pTotal').innerHTML = plan === 'year' ? `<b>$${(k * per * 12).toLocaleString()}</b> per year <span class="muted">(${k} seat${k === 1 ? '' : 's'} × $${per} × 12 months)</span>` : `<b>$${(k * per).toLocaleString()}</b> per month <span class="muted">(${k} seat${k === 1 ? '' : 's'} × $${per})</span>`; };
    if (ps) {
      $$('[data-plan]').forEach(b => b.addEventListener('click', () => { plan = b.dataset.plan; store.set('ihq.plan', plan);
        $$('[data-plan]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); total(); }));
      $('#pMinus').addEventListener('click', () => { ps.value = Math.max(minSeats, +ps.value - 1); total(); });
      $('#pPlus').addEventListener('click', () => { ps.value = Math.min(500, +ps.value + 1); total(); });
      ps.addEventListener('input', total); total();
    }
    $('#bStart')?.addEventListener('click', async () => { const b = $('#bStart'); b.disabled = true;
      try { const r = await call('billing/checkout', { method: 'POST', body: { seats: Math.max(minSeats, Math.floor(+ps.value) || minSeats), interval: plan } });
        if (r.url && r.url.startsWith('https://checkout.stripe.com/')) location.href = r.url; else { toast('Subscription active'); ME = await api('auth/me'); banner(); this.open(); } } catch (e) { toast(e.message); b.disabled = false; } });
    $('#bResume')?.addEventListener('click', async () => { const b = $('#bResume'); b.disabled = true;
      try { await call('billing/resume', { method: 'POST', body: {} }); toast('Your subscription will renew as normal'); this.open(); } catch (e) { toast(e.message); this.open(); } });
    $('#bPortal')?.addEventListener('click', async () => { try { const r = await call('billing/portal', { method: 'POST', body: {} }); if (r.url?.startsWith('https://billing.stripe.com/')) location.href = r.url; } catch (e) { toast(e.message); } });
  },
};

/* ============================ SECURITY ============================ */
const Sec = {
  async open() {
    let sessions = []; try { sessions = await call('auth/sessions'); } catch {}
    $('#v-security').innerHTML = `<div class="ptop"><h1>Security</h1></div><div class="split">
      <form class="card pad" id="pwForm" novalidate><h3>Change password</h3>
        <input type="email" autocomplete="username" value="${esc(ME.user.email)}" hidden>
        <label class="f" for="pC">Current password</label><input class="in" id="pC" type="password" autocomplete="current-password" required>
        <label class="f" for="pN">New password</label><input class="in" id="pN" type="password" autocomplete="new-password" minlength="12" maxlength="128" required>
        <div class="err" id="pErr" role="alert"></div><button class="btn pri" style="margin-top:12px">Update password</button>
        <p class="small muted">Changing your password signs out your other devices.</p></form>
      <div class="card pad"><h3>Two-step verification ${ME.user.mfa ? '<span class="pill active">On</span>' : '<span class="pill">Off</span>'}</h3>
        <p class="small muted">Adds a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy) at sign-in.${isStaff() ? ' Strongly recommended for owners and admins.' : ''}</p>
        ${ME.user.mfa ? `<label class="f" for="dP">Password</label><input class="in" id="dP" type="password" autocomplete="current-password"><label class="f" for="dC">Code</label><input class="in" id="dC" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
          <div class="err" id="mErr" role="alert"></div><button class="btn danger" id="mOff" style="margin-top:12px">Turn off</button>` : '<button class="btn pri" id="mOn">Set up two-step verification</button>'}</div></div>
      <div class="card pad" style="margin-top:16px"><div class="row" style="justify-content:space-between"><h3>Where you’re signed in</h3><button class="btn sm danger" id="outAll">Sign out everywhere</button></div>
        <div class="scroll"><table><thead><tr><th>Device</th><th>IP</th><th>Signed in</th><th>Last active</th></tr></thead><tbody>
        ${sessions.map(s => `<tr><td>${esc(s.ua.slice(0, 70))}${s.current ? ' <span class="pill active">this device</span>' : ''}</td><td>${esc(s.ip)}</td><td>${fmt(s.createdAt)}</td><td>${ago(s.lastSeen)}</td></tr>`).join('')}</tbody></table></div></div>`;
    $('#pwForm').addEventListener('submit', async e => { e.preventDefault(); try { await call('auth/password', { method: 'POST', body: { current: $('#pC').value, next: $('#pN').value } }); toast('Password updated'); this.open(); } catch (err) { $('#pErr').textContent = err.message; } });
    $('#outAll').addEventListener('click', async () => { try { await call('auth/logout-all', { method: 'POST', body: {} }); } catch {} ME = null; authView('login', 'You were signed out on all devices.'); });
    $('#mOff')?.addEventListener('click', async () => { try { await call('auth/mfa/disable', { method: 'POST', body: { password: $('#dP').value, code: $('#dC').value.trim() } }); ME.user.mfa = false; toast('Two-step verification is off'); this.open(); } catch (e) { $('#mErr').textContent = e.message; } });
    $('#mOn')?.addEventListener('click', async () => {
      try {
        const r = await call('auth/mfa/setup', { method: 'POST', body: {} });
        modal(`<div class="mh"><h2>Set up two-step verification</h2><button class="x" data-close aria-label="Close">×</button></div>
          <div class="mb"><p>1. Scan this with your authenticator app.</p><div style="display:grid;place-items:center">${r.svg}</div>
          <p class="small muted">Can’t scan? Enter this key: <code style="overflow-wrap:anywhere">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</code></p>
          <p>2. Enter the 6-digit code it shows.</p><input class="in bignum" id="eC" inputmode="numeric" maxlength="6" autocomplete="one-time-code"><div class="err" id="eErr" role="alert"></div></div>
          <div class="mf"><button class="btn ghost" data-close>Cancel</button><button class="btn pri" id="eGo">Turn on</button></div>`);
        $('#eGo').addEventListener('click', async () => { try { await call('auth/mfa/enable', { method: 'POST', body: { code: $('#eC').value.trim() } }); closeModal(); ME.user.mfa = true; toast('Two-step verification is on'); banner(); this.open(); } catch (e) { $('#eErr').textContent = e.message; } });
      } catch (e) { toast(e.message); }
    });
  },
};

/* ============================ ACTIVITY (audit log) ============================ */
const KEEP_LOG = new Set(['audit.deleted', 'data.erased', 'audit.retention', 'data.redacted', 'audit.redacted']);   // removal notes stay (no personal details)
/** "Sign for it": full name + password (+ two-step code). Used before any removal of personal data. */
const signFields = () => `<fieldset class="sign"><legend>✍️ Sign for this</legend>
  <label class="f" for="sgN">Type your full name: <b>${esc(ME.user.name)}</b></label><input class="in" id="sgN" autocomplete="off" required>
  <label class="f" for="sgP">Your password</label><input class="in" id="sgP" type="password" autocomplete="current-password" required>
  ${ME.user.mfa ? '<label class="f" for="sgC">Two-step code from your authenticator app</label><input class="in bignum" id="sgC" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>' : ''}
  <p class="small muted" style="margin:8px 0 0">Your name is recorded with this action in the activity log.</p></fieldset>`;
const signBody = () => ({ signature: $('#sgN').value, password: $('#sgP').value, code: $('#sgC')?.value || '' });
const Activity = {
  A: null, sort: { key: 'at', dir: -1 },
  COLS: [['at', 'When'], ['actor', 'Who'], ['action', 'What'], ['target', 'Target'], ['ip', 'IP']],
  async open() {
    try { this.A = await call('audit'); } catch (e) { $('#v-activity').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; return; }
    const A = this.A;
    $('#v-activity').innerHTML = `<div class="ptop"><h1>Activity log</h1><div class="row">${A.intact ? '<span class="pill active">✓ Log verified, no tampering</span>' : '<span class="pill high">⚠ Log integrity check failed</span>'}
      <button class="btn sm" id="auCsv">⬇ Export CSV</button><button class="btn sm" id="auErase">🧹 Remove a person’s details</button></div></div>
      <div class="card"><div class="scroll"><table class="sortable"><thead><tr>${this.COLS.map(([k, l]) => `<th><button type="button" class="sorth" data-k="${k}">${l}<span class="arr" aria-hidden="true"></span></button></th>`).join('')}<th><span class="sr">Remove personal details</span></th></tr></thead><tbody id="auBody"></tbody></table></div>
      <div class="small muted" style="padding:10px 14px">${A.entries.length} most recent entries shown. The CSV export includes the full log${A.total > A.entries.length ? ` (${A.total} entries)` : ''}.</div></div>`;
    $$('.sorth').forEach(b => b.addEventListener('click', () => { const k = b.dataset.k;
      this.sort = this.sort.key === k ? { key: k, dir: -this.sort.dir } : { key: k, dir: k === 'at' ? -1 : 1 }; this.rows(); }));
    $('#auCsv').addEventListener('click', () => this.csv());
    $('#auErase').addEventListener('click', () => this.erase());
    $('#auBody').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (b) this.del(this.A.entries.find(a => a.id === b.dataset.del)); });
    this.rows();
  },
  rows() {
    const { key, dir } = this.sort, cmp = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const val = a => key === 'action' ? `${a.action} ${a.detail || ''}` : String(a[key] ?? '');
    const list = [...this.A.entries].sort((x, y) => (key === 'at' ? (x.at < y.at ? -1 : x.at > y.at ? 1 : 0) : cmp.compare(val(x), val(y))) * dir || (x.at < y.at ? 1 : -1));
    $('#auBody').innerHTML = list.map(a => `<tr><td class="small">${fmt(a.at)}</td><td class="small">${esc(a.actor)}</td><td><b>${esc(a.action)}</b>${a.detail ? `<div class="small muted">${esc(a.detail)}</div>` : ''}</td><td class="small">${esc(a.target)}</td><td class="small muted">${esc(a.ip)}</td>
      <td>${KEEP_LOG.has(a.action) ? '' : a.redacted ? '<span class="pill small" title="Personal details removed">🔒 removed</span>' : `<button type="button" class="linkbtn" data-del="${esc(a.id)}" aria-label="Remove personal details from this record" title="Remove personal details (name, email, phone, IP)">🧹</button>`}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">No activity yet.</td></tr>';
    $$('.sorth').forEach(b => { const on = b.dataset.k === key; b.classList.toggle('on', on); b.querySelector('.arr').textContent = on ? (dir > 0 ? ' ▲' : ' ▼') : ' ↕';
      b.closest('th').setAttribute('aria-sort', on ? (dir > 0 ? 'ascending' : 'descending') : 'none'); });
  },
  del(a) {
    if (!a) return;
    modal(`<div class="mh"><div><h2>Remove personal details?</h2><div class="muted small">${fmt(a.at)} · ${esc(a.action)} · ${esc(a.actor)}</div></div><button class="x" data-close aria-label="Close">×</button></div>
      <form class="mb" id="dF"><p class="small">The <b>name, email, phone and IP address</b> in this record are removed. The record itself (what happened, when, which ticket) <b>stays</b> in the log until it reaches the normal 1-year limit.</p>
      <label class="f" for="dReason">Why?</label><select class="in" id="dReason"><option value="request">The person asked for their data to be deleted</option><option value="mistake">Recorded by mistake</option><option value="other">Other</option></select>
      ${signFields()}<div class="err" id="dErr" role="alert"></div></form>
      <div class="mf"><button class="btn ghost" data-close>Cancel</button><button class="btn danger" form="dF">Sign and remove details</button></div>`);
    $('#dF').addEventListener('submit', async e => { e.preventDefault();
      try { await call('audit/' + encodeURIComponent(a.id) + '/redact', { method: 'POST', body: { reason: $('#dReason').value, ...signBody() } }); closeModal(); toast('Personal details removed; record kept'); this.open(); } catch (err) { $('#dErr').textContent = err.message; } });
  },
  erase() {
    modal(`<div class="mh"><div><h2>Remove a person’s details</h2><div class="muted small">Use this when someone asks you to delete their information.</div></div><button class="x" data-close aria-label="Close">×</button></div>
      <form class="mb" id="erF"><label class="f" for="erE">Their email address</label><input class="in" id="erE" type="email" maxlength="254" required autocomplete="off">
      <div id="erOut" style="margin-top:12px"></div><div id="erSign"></div><div class="err" id="erErr" role="alert"></div></form>
      <div class="mf"><button class="btn ghost" data-close>Cancel</button><button class="btn" id="erFind" form="erF">Find their records</button><button class="btn danger" id="erGo" hidden>Sign and remove details</button></div>`);
    const email = () => $('#erE').value.trim();
    $('#erE').addEventListener('input', () => { $('#erGo').hidden = true; $('#erSign').innerHTML = ''; $('#erFind').hidden = false; });
    $('#erF').addEventListener('submit', async e => { e.preventDefault(); $('#erErr').textContent = '';
      if (!$('#erGo').hidden) return go();
      try { const r = await call('privacy/person', { method: 'POST', body: { email: email() } }), p = r.preview, total = p.tickets + p.following + p.logs + p.emails;
        $('#erOut').innerHTML = total ? `<div class="note">Found for <b>${esc(email())}</b>:<ul class="small" style="margin:6px 0 0;padding-left:18px">
          <li>${p.tickets} ticket(s) they reported</li><li>${p.following} ticket(s) they follow (they’ll stop getting updates)</li>
          <li>${p.logs} activity-log record(s) about them</li><li>${p.emails} sent-email record(s)</li></ul>
          <p class="small" style="margin:8px 0 0">Their <b>name, email, phone and IP address</b> are removed from all of these. The tickets and records themselves are <b>kept</b> (shown as “removed on request”) for their normal retention period.</p></div>`
          : `<div class="note">Nothing found for <b>${esc(email())}</b>.</div>`;
        if (total) { $('#erSign').innerHTML = signFields(); $('#erGo').hidden = false; $('#erFind').hidden = true; $('#sgN').focus(); } } catch (err) { $('#erErr').textContent = err.message; } });
    const go = async () => {
      try { const r = await call('privacy/person', { method: 'POST', body: { email: email(), confirm: true, ...signBody() } }); closeModal();
        toast(`Details removed from ${r.removed.tickets} ticket(s), ${r.removed.logs} log record(s), ${r.removed.emails} email record(s); records kept`); this.open(); } catch (err) { $('#erErr').textContent = err.message; } };
    $('#erGo').addEventListener('click', () => $('#erF').requestSubmit());
  },
  async csv() {
    let all; try { all = (await call('audit?all=1')).entries; } catch (e) { return toast(e.message); }
    // A cell starting with = + - @ (or tab/CR) could run as a formula in Excel/Sheets: neutralise it.
    const cell = v => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const lines = [['When (UTC)', 'When (local)', 'Who', 'What', 'Details', 'Target', 'IP'].join(',')]
      .concat(all.map(a => [a.at, new Date(a.at).toLocaleString(), a.actor, a.action, a.detail, a.target, a.ip].map(cell).join(',')));
    const blob = new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `activity-log-${(ME.org.name || 'host').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '')}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`Exported ${all.length} entries`);
  },
};

/* ============================ BOOT ============================ */
async function handleLink() {
  // one-time links arrive in the URL fragment (never sent to servers or logs); read then strip them
  const g = location.hash.match(/^#gerr=([^&]*)(?:&v=(login|signup))?$/), gm = location.hash.match(/^#gmfa=([\w.-]{20,400})$/);
  if (g) { history.replaceState(null, '', '/app'); let msg = 'Google sign-in didn’t finish.'; try { msg = decodeURIComponent(g[1]).slice(0, 300); } catch {} return authView(g[2] || 'login', msg); }
  if (gm) { history.replaceState(null, '', '/app'); return authView('mfa', '', { mfaToken: gm[1] }); }
  const m = location.hash.match(/^#(verify|invite|reset)=([\w-]{20,100})$/);
  if (!m) return false;
  {
    history.replaceState(null, '', '/app');
    const [, kind, token] = m;
    if (kind === 'verify') { try { await api('auth/verify', { method: 'POST', body: { token } }); toast('Email confirmed. Welcome!'); return start(); } catch (e) { return authView('login', e.message); } }
    if (kind === 'reset') return authView('reset', '', { token });
    if (kind === 'invite') { try { const i = await api('auth/invite-info?token=' + encodeURIComponent(token)); return authView('invite', '', { token, ...i }); } catch (e) { return authView('login', e.message); } }
  }
}
addEventListener('hashchange', () => { if (/^#(verify|invite|reset)=/.test(location.hash)) handleLink(); });
(async () => { if ((await handleLink()) === false) start(); })();
}
