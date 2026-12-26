'use strict';
// "Continue with Google" (OpenID Connect, authorization-code flow with PKCE, state and nonce).
// Only basic scopes (openid email profile). The ID token comes straight from Google's token endpoint over TLS,
// so per OpenID Connect Core §3.1.3.7 its claims are checked (iss, aud, exp, nonce, verified email) without a JWKS fetch.
const crypto = require('crypto');
const { config } = require('./config');
const S = require('./security');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const COOKIE = () => (config.PROD ? '__Host-' : '') + 'ihq_g';
const ready = () => !!(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET);
const redirectUri = () => `${config.APP_URL}/api/auth/google/callback`;
const b64u = b => Buffer.from(b).toString('base64url');
const used = new Map(); // state → expiry: each sign-in attempt can finish only once

/** Start: remember state/nonce/PKCE verifier (+ signup details) in a short, signed, HttpOnly cookie, then send the browser to Google. */
function start(res, { mode, orgName }) {
  const state = S.randomToken(24), nonce = S.randomToken(24), verifier = S.randomToken(48);
  const body = b64u(JSON.stringify({ s: state, n: nonce, v: verifier, m: mode === 'signup' ? 'signup' : 'login', o: orgName || '', e: Date.now() + 10 * 60e3 }));
  res.append('Set-Cookie', `${COOKIE()}=${body}.${S.hmac('google.' + body)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${config.PROD ? '; Secure' : ''}`);
  const q = new URLSearchParams({ client_id: config.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'code', scope: 'openid email profile',
    state, nonce, code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', prompt: 'select_account' });
  res.redirect(302, `${AUTH_URL}?${q}`);
}

function readCookie(req) {
  const raw = (req.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(COOKIE() + '='));
  if (!raw) return null;
  const [body, mac] = raw.slice(COOKIE().length + 1).split('.');
  if (!body || !mac || !S.safeEqual(mac, S.hmac('google.' + body))) return null;
  try { const j = JSON.parse(Buffer.from(body, 'base64url')); return Date.now() < j.e ? j : null; } catch { return null; }
}
const clearCookie = res => res.append('Set-Cookie', `${COOKIE()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.PROD ? '; Secure' : ''}`);

/** Callback: check state, swap the code for tokens, check the ID token. Returns { profile, mode, orgName } or throws a friendly Error. */
async function finish(req, res, fetchImpl = fetch) {
  const st = readCookie(req); clearCookie(res);
  if (req.query.error) throw new Error(req.query.error === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in didn’t finish. Please try again.');
  if (!st || !req.query.state || !S.safeEqual(String(req.query.state), st.s) || used.has(st.s)) throw new Error('Google sign-in expired or was started in another window. Please try again.');
  for (const [k, e] of used) if (e < Date.now()) used.delete(k);
  if (used.size < 50000) used.set(st.s, st.e);
  const r = await fetchImpl(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ code: String(req.query.code || ''), client_id: config.GOOGLE_CLIENT_ID, client_secret: config.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri(), grant_type: 'authorization_code', code_verifier: st.v }) });
  const tok = await r.json().catch(() => ({}));
  if (!r.ok || !tok.id_token) throw new Error('Google sign-in didn’t finish. Please try again.');
  let c; try { c = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url')); } catch { throw new Error('Google sign-in didn’t finish. Please try again.'); }
  const aud = [].concat(c.aud);
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(c.iss) || !aud.includes(config.GOOGLE_CLIENT_ID) || (aud.length > 1 && c.azp !== config.GOOGLE_CLIENT_ID)
    || !(c.exp * 1000 > Date.now()) || !c.nonce || !S.safeEqual(String(c.nonce), st.n) || !c.sub) throw new Error('Google sign-in couldn’t be verified. Please try again.');
  if (c.email_verified !== true || !c.email) throw new Error('Your Google account’s email isn’t verified, so it can’t be used here.');
  return { profile: { sub: String(c.sub), email: String(c.email).toLowerCase(), name: String(c.name || c.given_name || '').slice(0, 80) }, mode: st.m, orgName: st.o };
}

module.exports = { ready, start, finish, redirectUri };
