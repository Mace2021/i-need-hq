'use strict';
// Security primitives — no third-party crypto, Node's built-in `crypto` only.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { config } = require('./config');

const b64u = buf => Buffer.from(buf).toString('base64url');
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = (bytes = 32) => b64u(crypto.randomBytes(bytes));
function safeEqual(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

// ---------- keys ----------
function loadKey() {
  if (config.DATA_KEY) {
    // Accept 64 hex chars or base64 of 32 bytes directly; any other random secret of 32+ characters
    // (e.g. a hosting dashboard's "Generate" value) is stretched to a 256-bit key with HKDF-SHA256.
    if (/^[0-9a-f]{64}$/i.test(config.DATA_KEY)) return Buffer.from(config.DATA_KEY, 'hex');
    const b = Buffer.from(config.DATA_KEY, 'base64');
    if (b.length === 32 && /^[A-Za-z0-9+/_-]{43}=?$/.test(config.DATA_KEY)) return b;
    if (config.DATA_KEY.length < 32) throw new Error('DATA_KEY must be at least 32 random characters');
    return Buffer.from(crypto.hkdfSync('sha256', config.DATA_KEY, 'i-need-hq', 'data-key-v1', 32));
  }
  // development: generate once, store with owner-only permissions
  const f = path.join(config.DATA_DIR, '.dev-key');
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  if (!fs.existsSync(f)) { fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 }); console.warn('[security] DEV ONLY: generated data/.dev-key — set DATA_KEY in production'); }
  return Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
}
const KEY = loadKey();
const ENC_KEY = crypto.createHmac('sha256', KEY).update('ihq-enc-v1').digest();
const MAC_KEY = config.SECRET ? Buffer.from(config.SECRET) : crypto.createHmac('sha256', KEY).update('ihq-mac-v1').digest();

// ---------- encryption at rest: AES-256-GCM ----------
function encrypt(buf, aad = 'ihq') {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv); c.setAAD(Buffer.from(aad));
  const data = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([Buffer.from('IHQ1'), iv, c.getAuthTag(), data]);
}
function decrypt(buf, aad = 'ihq') {
  if (buf.subarray(0, 4).toString() !== 'IHQ1') throw new Error('Not an encrypted INeed file');
  const iv = buf.subarray(4, 16), tag = buf.subarray(16, 32), data = buf.subarray(32);
  const d = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, iv); d.setAAD(Buffer.from(aad)); d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}
const hmac = s => crypto.createHmac('sha256', MAC_KEY).update(s).digest('base64url');

// ---------- passwords: scrypt (memory-hard) ----------
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw.normalize('NFKC'), salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${b64u(salt)}$${b64u(h)}`;
}
const DUMMY_HASH = hashPassword(randomToken());
function verifyPassword(pw, stored) {
  const [alg, N, r, p, salt, h] = String(stored || DUMMY_HASH).split('$');
  if (alg !== 'scrypt') return false;
  const calc = crypto.scryptSync(String(pw).normalize('NFKC'), Buffer.from(salt, 'base64url'), 32, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'base64url')) && !!stored;
}
/** Same check without freezing the server: scrypt runs on a background thread. */
async function verifyPasswordAsync(pw, stored) {
  const [alg, N, r, p, salt, h] = String(stored || DUMMY_HASH).split('$');
  if (alg !== 'scrypt') return false;
  const calc = await new Promise((ok, no) => crypto.scrypt(String(pw).normalize('NFKC'), Buffer.from(salt, 'base64url'), 32, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem }, (e, k) => e ? no(e) : ok(k)));
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'base64url')) && !!stored;
}
const COMMON = new Set(['password', 'password1', 'password123', '123456789012', 'qwertyuiop', 'letmein', 'welcome', 'iloveyou', 'admin', 'changeme', 'ineed', 'ineedhq', 'passw0rd', 'qwerty123456', 'abc123456789', '111111111111']);
function passwordProblem(pw, ...personal) {
  pw = String(pw || '');
  if (pw.length < 12) return 'Use at least 12 characters.';
  if (pw.length > 128) return 'Use 128 characters or fewer.';
  const low = pw.toLowerCase();
  if (COMMON.has(low) || COMMON.has(low.replace(/[^a-z0-9]/g, ''))) return 'That password is too common.';
  if (/^(.)\1+$/.test(pw)) return 'That password is too easy to guess.';
  for (const p of personal) { const s = String(p || '').toLowerCase().split('@')[0]; if (s.length >= 4 && low.includes(s)) return 'Don’t include your name, email or organization.'; }
  if (new Set(pw).size < 6) return 'Use more variety of characters.';
  return '';
}

// ---------- TOTP (RFC 6238) for MFA ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)]; return out; }
function unbase32(s) { let bits = ''; for (const c of s.replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(c); if (v < 0) continue; bits += v.toString(2).padStart(5, '0'); } const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); }
function totpAt(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const newTotpSecret = () => base32(crypto.randomBytes(20));
/** returns the matched time-step (to block replays) or -1 */
function verifyTotp(secret, code, lastStep = -1, now = Date.now()) {
  if (!/^\d{6}$/.test(String(code || ''))) return -1;
  const step = Math.floor(now / 30000);
  for (const s of [step - 1, step, step + 1]) if (s > lastStep && safeEqual(totpAt(secret, s), code)) return s;
  return -1;
}

// ---------- proof-of-work challenge for public forms (anti-bot / anti-AI-agent spam) ----------
const usedChallenges = new Map();
function issueChallenge(scope) {
  const body = b64u(JSON.stringify({ s: scope, t: Date.now(), e: Date.now() + 10 * 60e3, n: randomToken(9), d: config.POW_BITS }));
  return { challenge: `${body}.${hmac('pow.' + body)}`, bits: config.POW_BITS };
}
function leadingZeroBits(hex) { let n = 0; for (const ch of hex) { const v = parseInt(ch, 16); if (v === 0) { n += 4; continue; } n += Math.clz32(v) - 28; break; } return n; }
function verifyChallenge(challenge, nonce, scope, minAgeMs = config.POW_MIN_AGE_MS) {
  const [body, mac] = String(challenge || '').split('.');
  if (!body || !mac || !safeEqual(mac, hmac('pow.' + body))) return 'Security check failed. Please reload the page.';
  let c; try { c = JSON.parse(Buffer.from(body, 'base64url')); } catch { return 'Security check failed.'; }
  const t = Date.now();
  if (c.s !== scope) return 'Security check failed.';
  if (t > c.e) return 'This form expired. Please reload the page.';
  if (t - c.t < minAgeMs) return 'That was a little too fast. Please try again.';
  if (usedChallenges.has(c.n)) return 'This form was already submitted.';
  if (leadingZeroBits(sha256(`${challenge}:${nonce}`)) < c.d) return 'Security check failed.';
  usedChallenges.set(c.n, c.e);
  if (usedChallenges.size > 5000) for (const [k, e] of usedChallenges) if (e < t) usedChallenges.delete(k);
  return '';
}

// ---------- rate limiting (sliding window, in-memory; use Redis when running multiple instances) ----------
const buckets = new Map();
function hit(key, max, windowMs) {
  const t = Date.now(), arr = (buckets.get(key) || []).filter(x => t - x < windowMs);
  arr.push(t); buckets.set(key, arr);
  if (buckets.size > 50000) for (const [k, v] of buckets) if (!v.length || t - v[v.length - 1] > 3600e3) buckets.delete(k);
  return arr.length <= max;
}
const limit = (name, max, windowMs, keyFn = req => req.ip) => (req, res, next) =>
  hit(`${name}:${keyFn(req)}`, max, windowMs) ? next() : res.status(429).set('Retry-After', Math.ceil(windowMs / 1000)).json({ error: 'Too many attempts. Please wait and try again.' });

// ---------- HTTP security headers ----------
function securityHeaders(req, res, next) {
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'", "script-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'",
      "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self'", "connect-src 'self'",
      "worker-src 'self' blob:", "frame-src https://www.loom.com", // tutorial videos on /help, loaded only when someone presses play
      "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
      ...(config.PROD ? ['upgrade-insecure-requests'] : []),
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'microphone=(self), camera=(self), geolocation=(), payment=(), usb=(), interest-cohort=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-DNS-Prefetch-Control': 'off',
  });
  if (config.PROD) res.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
}

// ---------- upload validation (magic bytes, not file names) ----------
const SIG = [
  { kind: 'photo', mime: 'image/jpeg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { kind: 'photo', mime: 'image/png', test: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { kind: 'photo', mime: 'image/webp', test: b => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
  { kind: 'audio', mime: 'audio/webm', test: b => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 },
  { kind: 'audio', mime: 'audio/ogg', test: b => b.subarray(0, 4).toString() === 'OggS' },
  { kind: 'audio', mime: 'audio/mp4', test: b => b.subarray(4, 8).toString() === 'ftyp' },
];
const MAX_BYTES = { photo: 5 * 1024 * 1024, audio: 8 * 1024 * 1024 };
/** data: URL → {buf, mime} or {error} */
function parseUpload(dataUrl, kind) {
  if (!dataUrl) return null;
  const m = /^data:[\w/+.-]+(?:;[\w=-]+)*;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) return { error: `Invalid ${kind} attachment.` };
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > MAX_BYTES[kind]) return { error: `${kind === 'photo' ? 'Photo' : 'Recording'} is too large.` };
  const s = SIG.find(x => x.kind === kind && x.test(buf));
  if (!s) return { error: `That ${kind === 'photo' ? 'image' : 'audio'} format isn’t allowed.` };
  return { buf, mime: s.mime };
}

module.exports = { verifyPasswordAsync, randomToken, sha256, safeEqual, encrypt, decrypt, hmac, hashPassword, verifyPassword, passwordProblem,
  newTotpSecret, verifyTotp, totpAt, issueChallenge, verifyChallenge, leadingZeroBits, hit, limit, securityHeaders, parseUpload };
