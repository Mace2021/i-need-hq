'use strict';
// Private visit counter: daily totals only. Nothing about a visitor is stored: no cookie, no IP address, no ID or hash,
// no browser details, no full referring address, no host/ticket in the page name. It therefore counts visits, not unique people.
// The privacy policy (§2 "Automatically", §8) describes exactly this. Change both together.
const { config } = require('./config');

const KEEP_DAYS = 730;
// Other sites are stored only as one of these names; anything else is "Another website" (a private address could identify an organization).
const SITES = [['Google', /(^|\.)google\.[a-z.]{2,6}$/], ['Bing', /(^|\.)bing\.com$/], ['DuckDuckGo', /(^|\.)duckduckgo\.com$/], ['Yahoo', /(^|\.)yahoo\.com$/],
  ['Threads', /(^|\.)threads\.(com|net)$/], ['Instagram', /(^|\.)instagram\.com$/], ['Facebook', /(^|\.)facebook\.com$/], ['X / Twitter', /^(t\.co|(.*\.)?(x|twitter)\.com)$/],
  ['LinkedIn', /(^|\.)(linkedin\.com|lnkd\.in)$/], ['Reddit', /(^|\.)reddit\.com$/], ['YouTube', /(^|\.)youtube\.com$/], ['TikTok', /(^|\.)tiktok\.com$/], ['GitHub', /(^|\.)github\.com$/]];
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|monitor/i;

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: config.VISITS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = t => dayFmt.format(new Date(t));
const shift = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

function source(ref) {
  if (!ref) return 'Direct, QR code or unknown';
  let host; try { host = new URL(ref).hostname.toLowerCase(); } catch { return 'Direct, QR code or unknown'; }
  return (SITES.find(([, re]) => re.test(host)) || ['Another website'])[0];
}

/** Count one page view in memory. The store's next save writes it out. */
function count(d, req, name, t = Date.now()) {
  if (req.method !== 'GET' || req.get('dnt') === '1' || req.get('sec-gpc') === '1') return; // asked not to be counted
  // Real browsers mark opening a page this way; most bots and scripts don't.
  if (req.get('sec-fetch-mode') !== 'navigate' || /prefetch/.test(req.get('sec-purpose') || req.get('purpose') || '')) return;
  const ua = req.get('user-agent') || ''; if (!ua || BOT.test(ua)) return;
  d.visits ||= {};
  const day = d.visits[dayOf(t)] ||= { views: 0, visits: 0, pages: {}, from: {}, device: {} };
  day.views++; bump(day.pages, name);
  if (req.get('sec-fetch-site') === 'same-origin') return; // moving between our own pages: same visit
  day.visits++; bump(day.from, source(req.get('referer'))); bump(day.device, /Mobi|Android|iPhone|iPad/.test(ua) ? 'Phone or tablet' : 'Computer');
}

function prune(d, t = Date.now()) {
  const cut = shift(dayOf(t), -KEEP_DAYS);
  for (const k of Object.keys(d.visits || {})) if (k < cut) delete d.visits[k];
}

/** Totals for `days` days ending on `end` (inclusive), as plain text lines. */
function report(d, days, end = dayOf(Date.now())) {
  const all = d.visits || {}, start = shift(end, 1 - days), sum = { views: 0, visits: 0, pages: {}, from: {}, device: {} }, lines = [];
  const prev = Object.keys(all).filter(k => k >= shift(start, -days) && k < start).reduce((n, k) => n + all[k].visits, 0);
  const keys = Object.keys(all).filter(k => k >= start && k <= end).sort();
  for (const k of keys) { sum.views += all[k].views; sum.visits += all[k].visits; for (const g of ['pages', 'from', 'device']) for (const [n, c] of Object.entries(all[k][g])) sum[g][n] = (sum[g][n] || 0) + c; }
  const list = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ') || 'none';
  lines.push(`${start} to ${end}: ${sum.visits} visits, ${sum.views} page views (previous ${days} days: ${prev} visits).`);
  lines.push(`By day: ${keys.map(k => `${k.slice(5)} ${all[k].visits}`).join(', ') || 'none'}`);
  lines.push(`Pages viewed: ${list(sum.pages)}`, `Came from: ${list(sum.from)}`, `Device: ${list(sum.device)}`);
  return lines;
}

/** Once a week (from Monday), the lines for last week's summary email; otherwise null. */
function weekly(d, t = Date.now()) {
  const today = dayOf(t), monday = shift(today, -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7));
  if (d.visitsMailed === monday) return null;
  d.visitsMailed = monday;
  return Object.keys(d.visits || {}).some(k => k < monday) ? report(d, 7, shift(monday, -1)) : null;
}
module.exports = { count, prune, report, weekly };
