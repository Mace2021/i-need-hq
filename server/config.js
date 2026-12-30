'use strict';
// All configuration comes from environment variables. See .env.example.
const path = require('path');

const env = process.env;
const PROD = env.NODE_ENV === 'production';

const config = {
  PROD,
  PORT: +env.PORT || 3000,
  APP_URL: (env.APP_URL || `http://localhost:${+env.PORT || 3000}`).replace(/\/$/, ''),
  DATA_DIR: env.DATA_DIR || path.join(__dirname, '..', 'data'),
  // tutorial videos (media/ in the repository)
  MEDIA_DIR: env.MEDIA_DIR || path.join(__dirname, '..', 'media'),
  DATA_KEY: env.DATA_KEY || '',            // 32-byte key (hex or base64). Required in production.
  SECRET: env.APP_SECRET || '',            // HMAC secret for challenges. Required in production.
  TRUST_PROXY: env.TRUST_PROXY || '',      // e.g. "1" behind one reverse proxy / load balancer
  POW_BITS: +env.POW_BITS || 16,           // anti-bot proof-of-work difficulty for public forms
  POW_MIN_AGE_MS: env.POW_MIN_AGE_MS !== undefined ? +env.POW_MIN_AGE_MS : 2500, // humans can't fill a form faster than this
  // Retention (privacy policy §8)
  AUDIT_RETENTION_DAYS: +env.AUDIT_RETENTION_DAYS || 365,
  OUTBOX_RETENTION_DAYS: +env.OUTBOX_RETENTION_DAYS || 90,
  SESSION_IDLE_MIN: +env.SESSION_IDLE_MIN || 30,
  SESSION_MAX_HOURS: +env.SESSION_MAX_HOURS || 12,
  REQUIRE_MFA_FOR_ADMINS: env.REQUIRE_MFA_FOR_ADMINS === '1',
  WEBHOOK_URL: env.WEBHOOK_URL || '',
  // Billing: "stripe" in production, "dev" lets an owner change seats without payment (local testing only).
  BILLING_MODE: env.BILLING_MODE || (env.STRIPE_SECRET_KEY ? 'stripe' : 'dev'),
  STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY || '',
  STRIPE_WEBHOOK_SECRET: env.STRIPE_WEBHOOK_SECRET || '',
  STRIPE_PRICE_ID: env.STRIPE_PRICE_ID || '',   // (older single price; used as the monthly price if STRIPE_PRICE_MONTHLY is unset)
  STRIPE_PRICE_MONTHLY: env.STRIPE_PRICE_MONTHLY || env.STRIPE_PRICE_ID || '',   // per-seat, billed monthly; quantity = seats
  STRIPE_PRICE_YEARLY: env.STRIPE_PRICE_YEARLY || '',                            // per-seat, billed yearly
  PRICE_MONTHLY_USD: +env.PRICE_MONTHLY_USD || 15,   // shown on the Billing page (Stripe charges the price above)
  PRICE_YEARLY_USD: +env.PRICE_YEARLY_USD || 12,     // per seat per month, billed yearly
  MIN_SEATS: +env.MIN_SEATS || 2,
  // You (the site operator) get an email when a new host confirms their account, and when a host starts paying or cancels. Set to "off" to stop.
  OPERATOR_EMAIL: env.OPERATOR_EMAIL === 'off' ? '' : (env.OPERATOR_EMAIL || 'elvizbiz@gmail.com'),
  // "Continue with Google": OAuth client from Google Cloud Console (redirect URI: APP_URL/api/auth/google/callback). Button shows only when both are set.
  GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET || '',
  SHARE_LINK_DAILY_MAX: +env.SHARE_LINK_DAILY_MAX || 100,   // "email your users the link": recipients per host per day (Resend free plan: 100/day)
  TRIAL_DAYS: +env.TRIAL_DAYS || 14,
  TRIAL_SEATS: +env.TRIAL_SEATS || 3,
  MAX_SEATS: +env.MAX_SEATS || 500,
};

const CATEGORIES = {
  tech:     { label: 'Tech', subs: ['Computer', 'Network / Wi-Fi', 'Printer', 'Email', 'Phone', 'Software / App', 'Account / Password', 'Projector / AV', 'Other tech'] },
  building: { label: 'Building', subs: ['Electrical', 'Plumbing / Leak', 'Heating / Cooling', 'Lighting', 'Doors / Locks', 'Elevator', 'Ceiling / Roof', 'Pests', 'Other building'] },
  room:     { label: 'Office / Room', subs: ['Furniture', 'Supplies', 'Room temperature', 'Noise', 'Display / Whiteboard', 'Keys / Access card', 'Room setup', 'Other room'] },
  cleaning: { label: 'Cleaning', subs: ['Spill', 'Restroom', 'Trash', 'Floors', 'Windows', 'Other cleaning'] },
  safety:   { label: 'Safety', subs: ['Trip / Fall hazard', 'First aid', 'Fire equipment', 'Security concern', 'Broken glass', 'Other safety'] },
  admin:    { label: 'Admin / HR', subs: ['General request', 'Question', 'Payroll', 'Onboarding', 'Other admin'] },
  other:    { label: 'Something else', subs: ['General'] },
};
const WHEN = ['Just now', 'Earlier today', 'Yesterday', 'This week', 'Longer ago'];
const SLA_HOURS = { high: 4, medium: 24, low: 72 };
const ROLES = ['owner', 'admin', 'responder'];

function assertProductionConfig() {
  if (!PROD) return;
  const missing = [];
  if (config.DATA_KEY.length < 32 || new Set(config.DATA_KEY).size < 10) missing.push('DATA_KEY (a random secret of 32+ characters)');
  if (config.SECRET.length < 32) missing.push('APP_SECRET (32+ random chars)');
  if (!config.APP_URL.startsWith('https://')) missing.push('APP_URL must be https://');
  if (config.BILLING_MODE !== 'stripe') missing.push('BILLING_MODE=stripe with STRIPE_* keys');
  if (missing.length) { console.error('Refusing to start in production. Fix:\n  - ' + missing.join('\n  - ')); process.exit(1); }
}

module.exports = { config, CATEGORIES, WHEN, SLA_HOURS, ROLES, assertProductionConfig };
