'use strict';
// Shared helpers. Everything user- or server-provided goes through esc() before it becomes HTML.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICONS = { tech: '💻', building: '🏢', room: '🚪', cleaning: '🧽', safety: '⚠️', admin: '🗂', other: '✨' };
const URG = { high: { label: 'High', hint: 'Stops work / unsafe', sla: 4 }, medium: { label: 'Medium', hint: 'Slows me down', sla: 24 }, low: { label: 'Low', hint: 'When you can', sla: 72 } };
const WHEN = ['Just now', 'Earlier today', 'Yesterday', 'This week', 'Longer ago'];
function ago(iso) { if (!iso) return ''; const s = (Date.now() - new Date(iso)) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago'; }
function dur(ms) { const m = Math.round(ms / 60000); if (m < 1) return '<1m'; if (m < 60) return m + 'm'; const h = m / 60; if (h < 48) return Math.round(h * 10) / 10 + 'h'; return Math.round(h / 24) + 'd'; }
const fmt = iso => iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2800); }
const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

let CSRF = '';
async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api/' + path, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(method !== 'GET' && CSRF && { 'x-csrf-token': CSRF }) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (j.csrf) CSRF = j.csrf;
  if (!r.ok) { const e = new Error(j.error || 'Something went wrong.'); e.status = r.status; e.data = j; throw e; }
  return j;
}

// Modal (native <dialog>) with delegated close buttons
function modal(html) { const d = $('#dlg'); $('#dlgIn').innerHTML = html; $$('[data-close]', d).forEach(b => b.addEventListener('click', closeModal)); if (!d.open) d.showModal(); return d; }
function closeModal() { const d = $('#dlg'); if (d.open) d.close(); }
document.addEventListener('DOMContentLoaded', () => { const d = $('#dlg'); d && d.addEventListener('click', e => { if (e.target === d) closeModal(); }); });

// Anti-bot proof-of-work, solved in a background worker while the person fills the form
const Pow = {
  async start(scope) {
    this.p = (async () => {
      const c = await api('public/challenge?scope=' + encodeURIComponent(scope));
      const nonce = await new Promise((res, rej) => { const w = new Worker('/js/pow-worker.js'); w.onmessage = e => { res(e.data); w.terminate(); }; w.onerror = rej; w.postMessage(c); });
      return { challenge: c.challenge, nonce: String(nonce) };
    })();
    this.p.catch(() => {});
    return this.p;
  },
  get() { return this.p; },
};
