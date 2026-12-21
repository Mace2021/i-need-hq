'use strict';
// One subscription per host. Seats = Stripe subscription quantity (owner counts as a seat).
// Uses Stripe's REST API directly (no SDK) and verifies webhook signatures with HMAC-SHA256.
const crypto = require('crypto');
const { config } = require('./config');
const { safeEqual } = require('./security');

function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v && typeof v === 'object') form(v, key, out); else if (v !== undefined) out.append(key, String(v));
  }
  return out;
}
async function stripe(method, path, body) {
  const r = await fetch('https://api.stripe.com/v1/' + path, { method, headers: { Authorization: `Bearer ${config.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: body ? form(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'Billing provider error');
  return j;
}

const isActive = org => {
  const s = org.subscription;
  if (s.status === 'active') return true;
  if (s.status === 'trialing') return Date.now() < new Date(s.trialEndsAt).getTime();
  if (s.status === 'past_due') return Date.now() < new Date(s.currentPeriodEnd || 0).getTime() + 7 * 864e5; // 7-day grace
  return false;
};

const priceFor = interval => interval === 'year' ? config.STRIPE_PRICE_YEARLY : config.STRIPE_PRICE_MONTHLY;
async function checkoutUrl(org, owner, seats, interval = 'month') {
  if (org.subscription.stripeSubscriptionId && ['active', 'past_due'].includes(org.subscription.status)) throw new Error('This host already has a subscription. Use “Manage subscription”.');
  const price = priceFor(interval); if (!price) throw new Error(interval === 'year' ? 'Yearly billing isn’t available yet. Choose monthly.' : 'Monthly billing isn’t available yet.');
  const s = await stripe('POST', 'checkout/sessions', {
    mode: 'subscription', client_reference_id: org.id, customer_email: owner.email,
    line_items: { 0: { price, quantity: seats } }, allow_promotion_codes: 'true', billing_address_collection: 'auto',
    subscription_data: { metadata: { orgId: org.id } }, metadata: { orgId: org.id },
    success_url: `${config.APP_URL}/app#billing`, cancel_url: `${config.APP_URL}/app#billing`,
  });
  return s.url;
}
async function portalUrl(org) {
  if (!org.subscription.stripeCustomerId) throw new Error('No billing account yet.');
  return (await stripe('POST', 'billing_portal/sessions', { customer: org.subscription.stripeCustomerId, return_url: `${config.APP_URL}/app#billing` })).url;
}
async function setSeats(org, seats) {
  const s = org.subscription;
  if (config.BILLING_MODE === 'dev') { s.seats = seats; return; }
  if (!s.stripeSubscriptionId || !s.stripeItemId) throw new Error('Start a subscription first.');
  const sub = await stripe('POST', `subscriptions/${s.stripeSubscriptionId}`, { items: { 0: { id: s.stripeItemId, quantity: seats } }, proration_behavior: 'create_prorations' });
  applySubscription(org, sub);
}

/** Verify Stripe-Signature header: t=timestamp,v1=hex(HMAC_SHA256(secret, `${t}.${raw}`)) */
function verifyWebhook(raw, header, secret = config.STRIPE_WEBHOOK_SECRET, toleranceSec = 300) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(String(header).split(',').map(p => p.split('=')).filter(p => p.length === 2).map(([k, v]) => [k.trim(), v]));
  const sigs = String(header).split(',').filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  const t = +parts.t; if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return sigs.some(s => safeEqual(s, expected));
}

function applySubscription(org, sub) {
  const s = org.subscription, item = sub.items?.data?.[0];
  s.stripeSubscriptionId = sub.id; s.stripeCustomerId = sub.customer || s.stripeCustomerId;
  if (item) { s.stripeItemId = item.id; s.seats = Math.min(config.MAX_SEATS, Math.max(1, item.quantity || 1)); }
  s.status = { active: 'active', trialing: 'active', past_due: 'past_due', unpaid: 'canceled', canceled: 'canceled', incomplete: 'past_due', incomplete_expired: 'canceled' }[sub.status] || s.status;
  if (sub.current_period_end || item?.current_period_end) s.currentPeriodEnd = new Date((sub.current_period_end || item.current_period_end) * 1000).toISOString();
  if (item?.price?.recurring?.interval) s.interval = item.price.recurring.interval;
  s.plan = 'paid';
}

module.exports = { stripe, priceFor, isActive, checkoutUrl, portalUrl, setSeats, verifyWebhook, applySubscription };
