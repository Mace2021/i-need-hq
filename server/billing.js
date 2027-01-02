'use strict';
// One subscription per host. Seats = Stripe subscription quantity (owner counts as a seat).
// Uses Stripe's REST API directly (no SDK) and verifies webhook signatures with HMAC-SHA256.
const crypto = require('crypto');
const { config } = require('./config');
const { safeEqual } = require('./security');

const ENDED = ['canceled', 'incomplete_expired']; // final in Stripe: these can't be reactivated, only replaced

function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v && typeof v === 'object') form(v, key, out); else if (v !== undefined) out.append(key, String(v));
  }
  return out;
}
async function stripe(method, path, body, timeoutMs = 20000) {
  const r = await fetch('https://api.stripe.com/v1/' + path, { method, headers: { Authorization: `Bearer ${config.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: body ? form(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error?.message || 'Billing provider error'), { stripeCode: j.error?.code });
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
/** Latest state of the host's subscription straight from Stripe (null if Stripe no longer has it). */
async function refresh(store, org, timeoutMs) {
  const id = org.subscription.stripeSubscriptionId; if (!id) return null;
  try { const sub = await stripe('GET', `subscriptions/${id}`, undefined, timeoutMs); store.tx(() => applySubscription(org, sub)); return sub; }
  catch (e) { if (e.stripeCode === 'resource_missing') return null; throw e; }
}
/** Undo a scheduled cancellation. Stripe can only do this before the subscription has actually ended. */
async function resume(store, org) {
  const s = org.subscription;
  if (config.BILLING_MODE === 'dev') { store.tx(() => { s.cancelAt = null; }); return; }
  const sub = await refresh(store, org);
  if (!sub || ENDED.includes(sub.status)) throw new Error('This subscription has already ended. Choose a plan under Billing to renew it.');
  if (!sub.cancel_at_period_end && !sub.cancel_at) return; // already going to renew
  const next = await stripe('POST', `subscriptions/${sub.id}`, sub.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: '', proration_behavior: 'none' });
  store.tx(() => applySubscription(org, next));
}
async function checkoutUrl(store, org, owner, seats, interval = 'month') {
  if (org.subscription.stripeSubscriptionId && ['active', 'past_due'].includes(org.subscription.status)) throw new Error('This host already has a subscription. Use “Manage subscription”.');
  // Renewing: a new subscription is only safe once the old one has really ended, otherwise the host would pay twice.
  let customer;
  if (org.subscription.stripeSubscriptionId) {
    const old = await refresh(store, org);
    if (old && !ENDED.includes(old.status)) throw new Error(old.status === 'unpaid' ? 'Your subscription has an unpaid invoice. Pay it under “Manage subscription” to restart it.' : 'This host already has a subscription. Use “Manage subscription”.');
    if (old) customer = old.customer; // same billing account, so past invoices stay together
  }
  const price = priceFor(interval); if (!price) throw new Error(interval === 'year' ? 'Yearly billing isn’t available yet. Choose monthly.' : 'Monthly billing isn’t available yet.');
  const s = await stripe('POST', 'checkout/sessions', {
    mode: 'subscription', client_reference_id: org.id, ...(customer ? { customer } : { customer_email: owner.email }),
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
  s.stripeStatus = sub.status;
  const cancelAt = ENDED.includes(sub.status) ? null : sub.cancel_at || (sub.cancel_at_period_end && (sub.current_period_end || item?.current_period_end)) || null;
  s.cancelAt = cancelAt ? new Date(cancelAt * 1000).toISOString() : null;
  s.endedAt = sub.ended_at ? new Date(sub.ended_at * 1000).toISOString() : null;
  s.plan = 'paid';
}

module.exports = { stripe, refresh, resume, priceFor, isActive, checkoutUrl, portalUrl, setSeats, verifyWebhook, applySubscription };
