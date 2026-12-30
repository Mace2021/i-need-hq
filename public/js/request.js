'use strict';
// Requester experience: one button → contact → category → issue → type/record → where/when/urgency → review → submit.
{
const params = new URLSearchParams(location.search);
let slug = (location.pathname.match(/^\/r\/([\w-]{1,80})/) || [])[1] || '';
const kiosk = params.get('kiosk') === '1';
let ORG = null, CATS = {};

function show(id) { $$('.view').forEach(v => v.classList.toggle('on', v.id === id)); window.scrollTo(0, 0); }

/* ---------------- wizard ---------------- */
const W = {
  steps: ['contact', 'category', 'sub', 'details', 'where', 'review'], step: 0, d: {},
  async start() {
    if (!ORG && !(await Org.pick())) return;
    const me = kiosk ? {} : store.get('ihq.me', {});
    this.d = { name: me.name || '', email: me.email || '', phone: me.phone || '', remember: !kiosk && me.remember !== false,
      category: CATS[params.get('cat')] ? params.get('cat') : '', sub: params.get('cat') === 'other' && topicOf(params.get('topic')) ? topicOf(params.get('topic')) : (CATS[params.get('cat')]?.subs.length === 1 ? CATS[params.get('cat')].subs[0] : ''), spoke: false, description: '', photo: '',
      location: params.get('loc') || '', started: 'Just now', urgency: 'medium' };
    this.step = this.d.name && emailOk(this.d.email) ? this.after() : 0;
    this.remembered = this.step > 0;
    Pow.start('ticket:' + ORG.id);   // anti-bot check runs quietly in the background
    show('v-wizard'); this.render();
  },
  /** First question after contact details: skip what the QR sign already answered. */
  after() { return this.d.category ? (this.d.sub ? 3 : 2) : 1; },
  render() {
    const s = this.steps[this.step], d = this.d, b = $('#wizbody');
    $('#progbar').style.width = ((this.step + 1) / this.steps.length * 100) + '%';
    $('#wnext').textContent = s === 'review' ? 'Submit ticket ✓' : 'Next →';
    $('#wnext').className = 'btn ' + (s === 'review' ? 'go' : 'pri');
    $('#wnext').hidden = s === 'category' || s === 'sub';
    let h = '';
    if (s === 'contact') h = `<div class="stepq">First, who are you?</div><div class="stepsub">So we can send you updates.</div>
      <label class="f" for="fn">Full name</label><input class="in" id="fn" autocomplete="name" maxlength="80" value="${esc(d.name)}">
      <label class="f" for="fe">Email</label><input class="in" id="fe" type="email" autocomplete="email" maxlength="254" value="${esc(d.email)}">
      <label class="f" for="fp">Phone <span class="muted">(optional)</span></label><input class="in" id="fp" type="tel" autocomplete="tel" maxlength="30" value="${esc(d.phone)}">
      ${kiosk ? '' : `<label class="row small" style="margin-top:12px;font-weight:600"><input type="checkbox" id="frem" ${d.remember ? 'checked' : ''} style="width:18px;height:18px"> Remember me on this device</label>`}
      <div class="err" id="ferr" role="alert"></div>`;
    if (s === 'category') h = `<div class="stepq">What kind of issue?</div>${this.remembered ? `<div class="stepsub">Reporting as <b>${esc(d.name)}</b> · <a href="#" id="notme">not you?</a></div>` : '<div class="stepsub">Pick the closest match.</div>'}
      <div class="grid">${Object.entries(CATS).map(([k, c]) => `<button type="button" class="tile ${d.category === k ? 'on' : ''}" data-cat="${esc(k)}"><span class="ic">${ICONS[k] || '•'}</span>${esc(c.label)}</button>`).join('')}</div>`;
    if (s === 'sub') { const c = CATS[d.category], topic = d.category === 'other' ? topicOf(params.get('topic')) : '';
      h = `<div class="stepq">${ICONS[d.category] || ''} ${esc(c.label)}: what exactly?</div><div class="chips" style="margin-top:16px">${(topic ? [topic, ...c.subs.filter(x => x !== topic)] : c.subs).map(x => `<button type="button" class="chip ${d.sub === x ? 'on' : ''}" data-sub="${esc(x)}">${esc(x)}</button>`).join('')}</div>`; }
    if (s === 'details') h = `<div class="stepq">Tell us what’s happening</div><div class="stepsub">${esc(CATS[d.category].label)} › <b>${esc(d.sub)}</b></div>
      <label class="f" for="fdesc">Describe the problem</label>
      <div class="dict"><textarea class="in" id="fdesc" maxlength="3000" placeholder="${Mic.supported() ? 'Type here, or tap 🎙 and speak. Your words appear here as text.' : 'e.g. The Wi-Fi keeps dropping every few minutes.'}">${esc(d.description)}</textarea>
      ${Mic.supported() ? `<button type="button" class="dictbtn ${Mic.on ? 'live' : ''}" id="dictb" aria-pressed="${Mic.on}" aria-label="${Mic.on ? 'Stop speaking' : 'Speak instead of typing'}">${Mic.on ? '■' : '🎙'}</button>` : ''}</div>
      <div class="muted small" id="dicts" role="status">${Mic.supported() ? (Mic.on ? 'Listening… speak now. Tap ■ when you’re done.' : 'Tap 🎙 to speak instead of typing. Only text is sent; no audio is recorded.') : 'Tip: use the 🎙 key on your phone’s keyboard to dictate.'}</div>
      <label class="f">Add a photo <span class="muted">(optional)</span></label>
      <div class="photo">${d.photo ? `<img src="${esc(d.photo)}" alt="Attached photo"><button type="button" class="btn sm" id="rmphoto">Remove</button>` : `<label class="btn sm">📷 Take or choose photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" id="photoIn" hidden></label>`}</div>
      <div class="err" id="ferr" role="alert"></div>`;
    if (s === 'where') h = `<div class="stepq">Where, when, and how urgent?</div>
      <label class="f" for="floc">Location</label><input class="in" id="floc" maxlength="120" value="${esc(d.location)}" placeholder="e.g. Office #22, 3rd floor">
      <label class="f">When did it start?</label><div class="chips">${WHEN.map(w => `<button type="button" class="chip ${d.started === w ? 'on' : ''}" data-when="${w}">${w}</button>`).join('')}</div>
      <label class="f">Urgency</label><div class="urg">${Object.entries(URG).map(([k, u]) => `<button type="button" class="${k} ${d.urgency === k ? 'on' : ''}" data-u="${k}">${u.label}<small>${u.hint}</small></button>`).join('')}</div>
      <div class="err" id="ferr" role="alert"></div><div id="dupbox"></div>`;
    if (s === 'review') { const c = CATS[d.category];
      h = `<div class="stepq">Look good?</div><div class="stepsub">Tap a line to change it.</div>
      <dl class="review">
        <dt>You</dt><dd data-go="0">${esc(d.name)} · ${esc(d.email)}${d.phone ? ' · ' + esc(d.phone) : ''}</dd>
        <dt>Issue</dt><dd data-go="1">${ICONS[d.category] || ''} ${esc(c.label)} › ${esc(d.sub)}</dd>
        <dt>Details</dt><dd data-go="3">${esc(d.description)}${d.photo ? '<br>📷 Photo attached' : ''}</dd>
        <dt>Location</dt><dd data-go="4">${esc(d.location)}</dd><dt>Started</dt><dd data-go="4">${esc(d.started)}</dd>
        <dt>Urgency</dt><dd data-go="4"><span class="pill ${d.urgency}">${URG[d.urgency].label}</span></dd></dl>
      ${d.urgency === 'high' && d.category === 'safety' ? '<p class="note bad" style="margin-top:16px">If anyone is in danger, call emergency services now. This form is not monitored around the clock.</p>' : ''}
      <div class="err" id="ferr" role="alert"></div>`; }
    b.innerHTML = h; this.bind(s);
  },
  bind(s) {
    const d = this.d, b = $('#wizbody');
    if (s === 'contact') setTimeout(() => $('#fn').focus(), 50);
    $$('[data-cat]', b).forEach(el => el.addEventListener('click', () => { if (d.category !== el.dataset.cat) d.sub = ''; d.category = el.dataset.cat;
      const subs = CATS[d.category].subs; if (subs.length === 1) { d.sub = subs[0]; this.go(2); } else this.go(1); }));   // one issue type → skip the question
    $$('[data-sub]', b).forEach(el => el.addEventListener('click', () => { d.sub = el.dataset.sub; this.go(1); }));
    $$('[data-when]', b).forEach(el => el.addEventListener('click', () => { d.location = $('#floc').value; d.started = el.dataset.when; this.render(); }));
    $$('[data-u]', b).forEach(el => el.addEventListener('click', () => { d.location = $('#floc').value; d.urgency = el.dataset.u; this.render(); }));
    $$('[data-go]', b).forEach(el => el.addEventListener('click', () => { this.step = +el.dataset.go; this.render(); }));
    $('#notme')?.addEventListener('click', e => { e.preventDefault(); store.del('ihq.me'); Object.assign(d, { name: '', email: '', phone: '' }); this.step = 0; this.remembered = false; this.render(); });
    if (s === 'details') {
      $('#fdesc').addEventListener('input', e => { d.description = e.target.value; });
      $('#dictb')?.addEventListener('click', () => Mic.toggle());
      $('#photoIn')?.addEventListener('change', e => this.loadPhoto(e.target.files[0]));
      $('#rmphoto')?.addEventListener('click', () => { this.saveDetails(); d.photo = ''; this.render(); });
    }
    if (s === 'where') { const f = $('#floc'); f.addEventListener('input', () => { d.location = f.value; }); f.addEventListener('blur', () => this.checkDup()); if (!d.location) setTimeout(() => f.focus(), 50); this.checkDup(); }
  },
  saveDetails() { const a = $('#fdesc'); if (a) this.d.description = a.value.trim(); },
  loadPhoto(file) {
    if (!file) return; this.saveDetails();
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return toast('Please choose a JPG, PNG, or WebP photo.');
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { // re-encode in the browser: strips location/EXIF data and keeps uploads small
      const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); this.d.photo = c.toDataURL('image/jpeg', 0.72); URL.revokeObjectURL(url); this.render(); };
    img.onerror = () => toast('That photo couldn’t be read.');
    img.src = url;
  },
  async checkDup() {
    const d = this.d; if (!d.location.trim()) return;
    try {
      const list = await api(`public/org/${slug}/duplicates?sub=${encodeURIComponent(d.sub)}&location=${encodeURIComponent(d.location)}`), box = $('#dupbox');
      if (!box) return;
      if (!list.length) { box.innerHTML = ''; return; }
      const t = list[0];
      box.innerHTML = `<div class="note warn" style="margin-top:16px">👀 <b>${esc(t.id)}</b> already reports <b>${esc(t.sub)}</b> at <b>${esc(t.location)}</b> (${t.status === 'progress' ? 'being worked on' : 'waiting'}, ${ago(t.createdAt)}).
        <div class="row" style="margin-top:10px"><button type="button" class="btn sm pri" id="follow">Just follow that ticket</button><span class="small">or continue to send a new one</span></div></div>`;
      $('#follow').addEventListener('click', async () => {
        try { const pow = await Pow.get(); const r = await api(`public/org/${slug}/follow`, { method: 'POST', body: { id: t.id, email: d.email, website: $('#hpField').value, ...pow } }); Done.show({ ...r, followed: true, email: d.email }); }
        catch (e) { toast(e.message); Pow.start('ticket:' + ORG.id); }
      });
    } catch {}
  },
  validate() {
    const s = this.steps[this.step], d = this.d, e = m => { $('#ferr').textContent = m; return false; };
    if (s === 'contact') {
      d.name = $('#fn').value.trim(); d.email = $('#fe').value.trim(); d.phone = $('#fp').value.trim(); d.remember = !!$('#frem')?.checked;
      if (d.name.length < 2) return e('Please enter your name.');
      if (!emailOk(d.email)) return e('Please enter a valid email so we can update you.');
      if (d.phone && d.phone.replace(/\D/g, '').length < 7) return e('That phone number looks too short.');
      if (d.remember) store.set('ihq.me', { name: d.name, email: d.email, phone: d.phone, remember: true }); else store.del('ihq.me');
    }
    if (s === 'details') { if (Mic.on) Mic.stop(); this.saveDetails();
      if (d.description.length < 3) return e(Mic.supported() ? 'Add a few words about the problem: type them, or tap 🎙 and speak.' : 'Add a few words about the problem.'); }
    if (s === 'where') { d.location = $('#floc').value.trim(); if (d.location.length < 2) return e('Where is the problem? For example, Office #22.'); }
    return true;
  },
  go(n) {
    if (n > 0 && !this.validate()) return;
    if (n < 0 && this.step === 0) { show('v-home'); return; }
    if (Mic.on) Mic.stop();
    let to = this.step + n;
    if (n > 0 && this.step === 0) to = this.after();
    if (n < 0 && this.steps[this.step] === 'details' && CATS[this.d.category]?.subs.length === 1) to = 1;   // no issue-type question to go back to
    this.step = Math.max(0, Math.min(this.steps.length - 1, to)); this.render();
  },
  async submit() {
    const d = this.d, btn = $('#wnext'); btn.disabled = true; btn.textContent = 'Sending securely…';
    try {
      const pow = await Pow.get();
      const body = { name: d.name, email: d.email, phone: d.phone, category: d.category, sub: d.sub, method: d.spoke ? 'record' : 'type', description: d.description,
        photo: d.photo, location: d.location, started: d.started, urgency: d.urgency, website: $('#hpField').value, ...pow };
      const r = await api(`public/org/${slug}/tickets`, { method: 'POST', body });
      Done.show({ ...r, email: d.email });
    } catch (e) {
      if (e.status === 402 || e.status === 404) { btn.disabled = false; btn.textContent = 'Submit ticket ✓'; Closed.show(undefined, 'Your report wasn’t sent: this organization can’t take reports right now. Please contact them another way.'); return; }
      $('#ferr').textContent = e.message; btn.disabled = false; btn.textContent = 'Submit ticket ✓';
      Pow.start('ticket:' + ORG.id); // fresh challenge for the retry
    }
  },
};
$('#wizForm').addEventListener('submit', e => { e.preventDefault(); W.steps[W.step] === 'review' ? W.submit() : W.go(1); });
$('#wback').addEventListener('click', () => W.go(-1));
$('#bigbtn').addEventListener('click', () => W.start());

/* ---------------- dictation: speech becomes text in the description box (no audio is recorded or sent) ---------------- */
const Mic = {
  on: false, sr: null, base: '', finals: '', restarts: 0,
  SR: () => window.SpeechRecognition || window.webkitSpeechRecognition,
  supported() { return !!(this.SR() && window.isSecureContext); },
  status(t) { const el = $('#dicts'); if (el) el.textContent = t; },
  paint() { const b = $('#dictb'); if (!b) return; b.classList.toggle('live', this.on); b.textContent = this.on ? '■' : '🎙';
    b.setAttribute('aria-pressed', this.on); b.setAttribute('aria-label', this.on ? 'Stop speaking' : 'Speak instead of typing');
    this.status(this.on ? 'Listening… speak now. Tap ■ when you’re done.' : 'Tap 🎙 to speak instead of typing. Only text is sent; no audio is recorded.'); },
  toggle() { this.on ? this.stop() : this.ask(); },
  /** First time on this device: say what will happen before the browser's own permission prompt. */
  ask() {
    if (store.get('ihq.micok', false)) return this.start();
    modal(`<div class="mh"><div><h2>🎙 Speak your report?</h2></div><button class="x" data-close aria-label="Close">×</button></div>
      <div class="mb"><p>Your browser will ask to use the microphone. What you say is turned into text in the description box, where you can check and edit it.</p>
      <ul class="small" style="color:var(--ink2);padding-left:18px">
        <li>No audio is recorded, saved, or sent to ${esc(ORG.name)}: only the text you see.</li>
        <li>The microphone is on only while the ■ button shows. Tap it to stop.</li>
        <li>Speech-to-text is done by your browser’s own speech service (Apple or Google).</li></ul></div>
      <div class="mf"><button class="btn ghost" data-close>I’ll type</button><button class="btn pri" id="micYes">Start speaking</button></div>`);
    $('#micYes').addEventListener('click', () => { closeModal(); store.set('ihq.micok', true); this.start(); });
  },
  start() {
    const f = $('#fdesc'); if (!f || this.on) return;
    const SR = this.SR(); this.sr = new SR();
    this.sr.continuous = true; this.sr.interimResults = true; this.sr.lang = navigator.language || 'en-US';
    this.base = f.value.trim() ? f.value.replace(/\s+$/, '') + ' ' : ''; this.finals = ''; this.restarts = 0;
    this.sr.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]; if (r.isFinal) this.finals += r[0].transcript.trim() + ' '; else interim += r[0].transcript;
      }
      const el = $('#fdesc'); if (!el) return;
      let said = this.finals + interim;
      if (!this.base.trim() || /[.!?]\s*$/.test(this.base)) said = said.replace(/^\s*\S/, ch => ch.toUpperCase());   // new sentence → capital letter
      el.value = (this.base + said).slice(0, 3000); W.d.description = el.value; W.d.spoke = true;
    };
    this.sr.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      this.on = false; this.paint();
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { store.del('ihq.micok'); this.blocked(); }
      else this.status(e.error === 'network' ? 'Speech-to-text needs an internet connection. Please type instead.' : 'Couldn’t hear that. Tap 🎙 to try again, or type.');
    };
    // Safari/Chrome stop listening after a pause: carry on until the person taps ■ (up to 2 minutes)
    this.sr.onend = () => {
      if (this.on && this.restarts++ < 20 && Date.now() - this.t0 < 120e3) { const el = $('#fdesc'); this.base = el && el.value.trim() ? el.value.replace(/\s+$/, '') + ' ' : ''; this.finals = ''; try { this.sr.start(); return; } catch {} }
      this.on = false; this.paint(); const el = $('#fdesc'); if (el) { el.value = el.value.trim(); W.d.description = el.value; }
    };
    try { this.sr.start(); } catch { return this.status('Couldn’t start speech-to-text. Please type instead.'); }
    this.on = true; this.t0 = Date.now(); this.paint();
  },
  stop() { this.on = false; try { this.sr?.stop(); } catch {} this.paint(); },
  blocked() {
    modal(`<div class="mh"><h2>Microphone is blocked</h2><button class="x" data-close aria-label="Close">×</button></div>
      <div class="mb"><p>Your browser is blocking the microphone or speech-to-text for this page. To speak your report, allow it:</p>
      <ul class="small" style="color:var(--ink2);padding-left:18px"><li><b>iPhone (Safari):</b> tap “aA” in the address bar → Website Settings → Microphone → Allow. Speech-to-text also needs Siri &amp; Dictation turned on (Settings → Siri).</li>
      <li><b>Chrome / Edge:</b> tap the icon left of the address bar → Microphone → Allow.</li></ul>
      <p class="small muted">Or just type. It works just as well.</p></div>
      <div class="mf"><button class="btn pri" data-close>Type instead</button></div>`);
  },
};

/* ---------------- done ---------------- */
const Done = {
  show({ id, trackCode, email, followed }) {
    $('#donebody').innerHTML = `<div class="check">✓</div><h2>${followed ? 'You’re following this ticket' : 'Request sent!'}</h2>
      <div class="tnum">${esc(id)}</div>
      <p class="muted" style="max-width:440px;margin:8px auto 16px">${followed ? 'We’ll email' : 'A confirmation is on its way to'} <b>${esc(email)}</b>. You’ll get emails when someone starts on it and when it’s done.</p>
      <p class="small muted" style="margin:0 0 6px">Your private tracking code</p><div class="code" id="codeBox">${esc(trackCode)}</div>
      <div class="row" style="justify-content:center;margin-top:18px"><button class="btn" id="copyCode">Copy code</button><a class="btn pri" href="/track#${esc(trackCode)}">Track this ticket</a><button class="btn" id="again">Report something else</button></div>
      ${kiosk ? '<p class="muted small" style="margin-top:18px">This screen clears in 20 seconds.</p>' : ''}`;
    $('#copyCode').addEventListener('click', async () => { try { await navigator.clipboard.writeText(trackCode); toast('Copied'); } catch { toast(trackCode); } });
    $('#again').addEventListener('click', () => W.start());
    show('v-done');
    if (kiosk) setTimeout(() => { W.d = {}; show('v-home'); }, 20000);
  },
};

/* ---------------- tracking ---------------- */
const Track = {
  async go() {
    const code = $('#trCode').value.trim(); $('#trErr').textContent = ''; $('#trOut').innerHTML = '';
    if (code.replace(/[^a-z0-9]/gi, '').length !== 12) { $('#trErr').textContent = 'Tracking codes have 12 letters and numbers.'; return; }
    try { this.render(await api('public/track', { method: 'POST', body: { code } }), code); } catch (e) { $('#trErr').textContent = e.message; }
  },
  render(t, code) {
    const st = { new: 0, progress: 1, complete: 2 }[t.status];
    $('#trOut').innerHTML = `<div style="margin-top:22px;border-top:1px solid var(--line);padding-top:18px">
      <div class="row" style="justify-content:space-between"><h3>${esc(t.id)} · ${esc(t.sub)}</h3><span class="pill ${esc(t.status)}">${{ new: 'Received', progress: 'In progress', complete: 'Complete' }[t.status]}</span></div>
      <div class="muted small">${esc(t.org)} · ${esc(t.location)}</div>
      <div class="track3"><div class="on"><i></i>Received</div><div class="${st >= 1 ? 'on' : ''}"><i></i>In progress</div><div class="${st >= 2 ? 'on' : ''}"><i></i>Complete</div></div>
      <ul class="timeline">${t.history.map(h => `<li class="${h.status === 'progress' ? 'p' : h.status === 'complete' ? 'c' : ''}"><time>${fmt(h.at)}</time>${esc(h.text)}</li>`).join('')}</ul>
      ${t.status === 'complete' && t.canRate ? `<div style="text-align:center"><b>How did we do?</b><div class="stars">${[1, 2, 3, 4, 5].map(n => `<button data-n="${n}" class="${t.rating >= n ? 'on' : ''}" aria-label="${n} star${n > 1 ? 's' : ''}">⭐</button>`).join('')}</div></div>` : ''}</div>`;
    $$('#trOut [data-n]').forEach(b => b.addEventListener('click', async () => { try { await api('public/rate', { method: 'POST', body: { code, rating: +b.dataset.n } }); this.render({ ...t, rating: +b.dataset.n }, code); toast('Thanks for the feedback!'); } catch (e) { toast(e.message); } }));
  },
};
$('#trGo').addEventListener('click', () => Track.go());
$('#trCode').addEventListener('keydown', e => { if (e.key === 'Enter') Track.go(); });
addEventListener('hashchange', () => { if (location.pathname === '/track' && location.hash.length > 1) { $('#trCode').value = decodeURIComponent(location.hash.slice(1)); history.replaceState(null, '', '/track'); Track.go(); } });

const topicOf = v => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return /^[\p{L}\p{N}][\p{L}\p{N} .,'&()\/-]{1,39}$/u.test(t) ? t : ''; };

/* ---------------- QR scan: camera fills in the help code ---------------- */
const QR_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V4a1 1 0 0 1 1-1h3M17 3h3a1 1 0 0 1 1 1v3M21 17v3a1 1 0 0 1-1 1h-3M7 21H4a1 1 0 0 1-1-1v-3"/><rect x="7" y="7" width="4" height="4" rx=".5"/><rect x="13" y="7" width="4" height="4" rx=".5"/><rect x="7" y="13" width="4" height="4" rx=".5"/><path d="M13 13h1.5M17 13v1.5M13 17h4M15.5 15.5v0"/></svg>';
const Scan = {
  stream: null, worker: null, timer: 0, busy: false, native: null,
  supported: () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext),
  msg(t, bad) { const m = $('#scanMsg'); if (m) { m.textContent = t; m.classList.toggle('bad', !!bad); } },
  async open() {
    const box = $('#scanBox'); if (!box) return;
    $('#orgErr').textContent = '';
    box.hidden = false;
    box.innerHTML = `<div class="scanview"><video id="scanVid" playsinline muted autoplay></video><div class="scanframe" aria-hidden="true"></div></div>
      <div class="scanfoot"><span id="scanMsg" role="status">Starting camera…</span><button type="button" class="btn ghost small" id="scanStop">Stop</button></div>
      <div class="muted small">The camera is only used to read the code. Nothing is recorded or uploaded.</div>`;
    $('#scanStop').addEventListener('click', () => this.stop(true));
    $('#orgScan').disabled = true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (e) {
      this.stop(true);
      $('#orgErr').textContent = e.name === 'NotAllowedError'
        ? 'Camera access is blocked. Allow the camera for this site in your browser settings (the 🔒 icon by the address), or type the code.'
        : 'No camera was found. Please type the 6-character code from the sign.';
      return;
    }
    const v = $('#scanVid'); if (!v) return this.stop();
    v.srcObject = this.stream; try { await v.play(); } catch {}
    this.msg('Point your camera at the QR code on the sign');
    try { if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')) this.native = new BarcodeDetector({ formats: ['qr_code'] }); } catch {}
    if (!this.native) { this.worker = new Worker('/js/qr-worker.js'); this.worker.onmessage = e => { this.busy = false; if (e.data) this.found(e.data); }; }
    this.cv = document.createElement('canvas'); this.ctx = this.cv.getContext('2d', { willReadFrequently: true });
    this.timer = setInterval(() => this.tick(), 180);
  },
  async tick() {
    const v = $('#scanVid'); if (!v || this.busy || v.readyState < 2 || !v.videoWidth) return;
    this.busy = true;
    try {
      if (this.native) { const r = await this.native.detect(v); this.busy = false; if (r[0]) this.found(r[0].rawValue); return; }
      const s = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * s), h = Math.round(v.videoHeight * s);
      this.cv.width = w; this.cv.height = h; this.ctx.drawImage(v, 0, 0, w, h);
      const img = this.ctx.getImageData(0, 0, w, h);
      this.worker.postMessage({ data: img.data, width: w, height: h }, [img.data.buffer]);
    } catch { this.busy = false; }
  },
  /** Accepts this site's own QR codes (…/r/<org>?loc=…), links with ?org=CODE, or a bare 6-character code. */
  parse(text) {
    text = String(text || '').trim();
    const bare = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (/^[A-Z0-9]{6}$/.test(bare) && text.length <= 8) return { code: bare };
    let u; try { u = new URL(text); } catch { return null; }
    if (u.origin !== location.origin) return { foreign: true };
    const sl = (u.pathname.match(/^\/r\/([\w-]{1,80})$/) || [])[1];
    const code = (u.searchParams.get('org') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!sl && code.length !== 6) return null;
    return { slug: sl, code: code.length === 6 ? code : '', loc: u.searchParams.get('loc') || '', cat: u.searchParams.get('cat') || '', topic: u.searchParams.get('topic') || '' };
  },
  async found(text) {
    if (this.handling) return;
    const r = this.parse(text);
    if (!r) return this.msg('That isn’t an I Need HQ code. Try the QR on the help sign.', true);
    if (r.foreign) return this.msg('That QR code goes to another website, so it was ignored.', true);
    this.handling = true; navigator.vibrate?.(60);
    this.msg('Code found ✓');
    try {
      let sl = r.slug;
      if (!sl) sl = (await api('public/code/' + r.code)).slug;
      if (!(await Org.load(sl))) throw new Error('That help sign isn’t active.');
      if (r.loc) params.set('loc', r.loc.slice(0, 120));
      if (r.cat) params.set('cat', r.cat);
      if (r.topic) params.set('topic', r.topic);
      Org.chip();
      $('#orgCode').value = ORG.code || r.code || '';
      this.stop();
      $('#orgErr').textContent = '';
      const box = $('#scanBox'); box.hidden = false;
      box.innerHTML = `<div class="scanok">✓ <b>${esc(ORG.name)}</b>${r.loc ? ` · 📍 ${esc(r.loc)}` : ''}</div>`;
      setTimeout(() => { closeModal(); if (!ORG.active) Closed.show(); }, 700);
    } catch (e) { this.handling = false; this.msg(e.message || 'Couldn’t find that organization. Try again.', true); }
  },
  stop(clear) {
    clearInterval(this.timer); this.timer = 0; this.busy = false; this.handling = false;
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    this.worker?.terminate(); this.worker = null; this.native = null;
    const b = $('#orgScan'); if (b) b.disabled = false;
    if (clear) { const box = $('#scanBox'); if (box) { box.hidden = true; box.innerHTML = ''; } }
  },
};

/* ---------------- unavailable organization: say so, forget it, back to the button in 2 seconds ---------------- */
const Closed = {
  timer: 0, tick: 0,
  show(title = 'This help page is unavailable', msg = 'Please contact your organization another way for now.') {
    $('#closedTitle').textContent = title; $('#closedMsg').textContent = msg;
    // forget this organization so the next tap asks for a help code or QR scan
    store.del('ihq.org'); ORG = null; slug = ''; CATS = {}; $('#orgName').textContent = ''; document.title = 'I Need HQ — Get help';
    for (const k of ['org', 'loc', 'cat', 'topic']) params.delete(k);
    if (location.pathname !== '/' || location.search.replace(/[?&]kiosk=1/, '')) history.replaceState(null, '', kiosk ? '/?kiosk=1' : '/');
    if (Mic.on) Mic.stop(); Scan.stop(true); closeModal();
    show('v-closed');
    let n = 2; const count = () => { $('#closedCount').textContent = n > 0 ? `Going back to the I Need HQ button in ${n}…` : ''; };
    clearInterval(this.tick); clearTimeout(this.timer); count();
    this.tick = setInterval(() => { n--; count(); }, 1000);
    this.timer = setTimeout(() => this.home(), 2000);
  },
  home() { clearInterval(this.tick); clearTimeout(this.timer); $('#closedCount').textContent = ''; Org.chip(); show('v-home'); },
};
$('#closedHome').addEventListener('click', () => Closed.home());

/* ---------------- organization: from the QR/link, a remembered choice, or a help code ---------------- */
const Org = {
  async load(sl) {
    try { ORG = await api('public/org/' + encodeURIComponent(sl)); } catch { ORG = null; return false; }
    slug = ORG.slug; CATS = Object.fromEntries(ORG.categories.map(c => [c.key, c]));
    for (const c of ORG.categories) ICONS[c.key] = c.icon || ICONS[c.key] || '🏷️';
    if (!kiosk) store.set('ihq.org', { slug: ORG.slug, name: ORG.name });
    document.title = `${ORG.name} · I Need HQ`; $('#orgName').textContent = ORG.name; this.chip();
    return true;
  },
  chip() {
    const el = $('#locpill'); const loc = params.get('loc');
    el.innerHTML = `${loc ? `<span class="locpill">📍 ${esc(loc)}</span><br>` : ''}${ORG && !location.pathname.startsWith('/r/') && !kiosk ? `<span class="orgchip">Reporting to <b>${esc(ORG.name)}</b><button type="button" id="chgOrg">change</button></span>` : ''}`;
    $('#chgOrg')?.addEventListener('click', () => { store.del('ihq.org'); ORG = null; slug = ''; $('#orgName').textContent = ''; this.chip(); this.pick(); });
  },
  /** Ask for the organization's 6-character help code (printed on its QR posters). */
  pick() {
    return new Promise(done => {
      modal(`<form id="orgForm" novalidate><div class="mh"><div><h2>Which organization?</h2><div class="muted small" style="margin-top:4px">Type the 6-character help code from the QR sign in your building${Scan.supported() ? ', or tap <b>Scan</b> and point your camera at the sign' : ''}.</div></div><button type="button" class="x" data-close aria-label="Close">×</button></div>
        <div class="mb"><label class="f" for="orgCode">Help code</label>
        <div class="coderow"><input class="in bignum" id="orgCode" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC123">
        ${Scan.supported() ? `<button type="button" class="scanbtn" id="orgScan" aria-label="Scan the QR code with your camera" title="Scan the QR code">${QR_ICON}<span>Scan</span></button>` : ''}</div>
        <div id="scanBox" hidden></div>
        <div class="err" id="orgErr" role="alert"></div></div>
        <div class="mf"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn pri" id="orgGo">Continue</button></div></form>`);
      const d = $('#dlg'), onClose = () => { Scan.stop(); d.removeEventListener('close', onClose); done(!!ORG); };
      d.addEventListener('close', onClose);
      setTimeout(() => $('#orgCode').focus(), 60);
      $('#orgScan')?.addEventListener('click', () => Scan.open());
      $('#orgForm').addEventListener('submit', async e => {
        e.preventDefault(); $('#orgErr').textContent = '';
        const code = $('#orgCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (code.length !== 6) { $('#orgErr').textContent = 'Help codes have 6 letters and numbers.'; return; }
        $('#orgGo').disabled = true;
        try { const r = await api('public/code/' + code); if (await this.load(r.slug)) { closeModal(); if (!ORG.active) { Closed.show(); return; } } }
        catch (err) { $('#orgErr').textContent = err.message; }
        finally { const b = $('#orgGo'); if (b) b.disabled = false; }
      });
    });
  },
};

/* ---------------- boot ---------------- */
(async () => {
  if (kiosk) { $('#nav').hidden = true; document.body.classList.add('kiosk'); }
  if (location.pathname === '/track') {
    $('#navTrack').classList.add('on');
    const code = decodeURIComponent(location.hash.slice(1));
    if (code) { $('#trCode').value = code; history.replaceState(null, '', '/track'); Track.go(); }
    show('v-track'); return;
  }
  // organization: /r/<slug> link or QR → ?org=<help code> → remembered on this device → asked when the button is pressed
  const fromCode = (params.get('org') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!slug && fromCode.length === 6) { try { slug = (await api('public/code/' + fromCode)).slug; } catch {} }
  if (!slug && !kiosk) slug = store.get('ihq.org', {}).slug || '';
  if (slug && !(await Org.load(slug))) {
    if (location.pathname.startsWith('/r/') || fromCode) { Closed.show('Help page not found', 'Check the link, help code or QR code and try again.'); return; }
    store.del('ihq.org'); slug = '';
  }
  if (ORG && !ORG.active) { Closed.show(); return; }
  if (!ORG) Org.chip();
  show('v-home');
})();
}
