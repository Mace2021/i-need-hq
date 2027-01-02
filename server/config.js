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
  MIN_SEATS: +env.MIN_SEATS || 1,
  // You (the site operator) get an email when a new host confirms their account, and when a host starts paying or cancels. Set to "off" to stop.
  OPERATOR_EMAIL: env.OPERATOR_EMAIL === 'off' ? '' : (env.OPERATOR_EMAIL || 'elvizbiz@gmail.com'),
  VISITS_TZ: env.VISITS_TZ || 'America/Phoenix',   // time zone for the visit counter's days (server/visits.js)
  // "Continue with Google": OAuth client from Google Cloud Console (redirect URI: APP_URL/api/auth/google/callback). Button shows only when both are set.
  GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET || '',
  SHARE_LINK_DAILY_MAX: +env.SHARE_LINK_DAILY_MAX || 100,   // "email your users the link": recipients per host per day (Resend free plan: 100/day)
  TRIAL_DAYS: +env.TRIAL_DAYS || 14,
  TRIAL_SEATS: +env.TRIAL_SEATS || 3,
  MAX_SEATS: +env.MAX_SEATS || 500,
};

// Built-in categories. "group" organizes the host's picker; "starter" ones are on for a new organization (hosts switch on more
// under Team → Help page categories). Keys never change once used: tickets, QR codes and team assignments refer to them.
const CATEGORY_GROUPS = ['Everyday', 'Offices & IT', 'Property & landlords', 'Facilities & grounds', 'Utilities & public works',
  'Healthcare', 'Hotels & retail', 'Schools', 'Industrial & warehouse', 'Restaurants & food service'];
const CATEGORIES = {
  // Everyday (the starter set)
  tech:      { label: 'Tech', icon: '💻', group: 'Everyday', starter: true, subs: ['Computer', 'Network / Wi-Fi', 'Printer', 'Email', 'Phone', 'Software / App', 'Account / Password', 'Projector / AV', 'Monitor / Keyboard / Mouse', 'Other tech'] },
  building:  { label: 'Building', icon: '🏢', group: 'Everyday', starter: true, subs: ['Electrical', 'Plumbing / Leak', 'Heating / Cooling', 'Lighting', 'Doors / Locks', 'Elevator', 'Ceiling / Roof', 'Walls / Paint', 'Windows', 'Pests', 'Other building'] },
  room:      { label: 'Office / Room', icon: '🚪', group: 'Everyday', starter: true, subs: ['Furniture', 'Supplies', 'Room temperature', 'Noise', 'Display / Whiteboard', 'Keys / Access card', 'Room setup', 'Other room'] },
  cleaning:  { label: 'Cleaning', icon: '🧽', group: 'Everyday', starter: true, subs: ['Spill', 'Restroom', 'Trash / Recycling', 'Floors / Carpet', 'Windows', 'Odor', 'Deep clean request', 'Other cleaning'] },
  safety:    { label: 'Safety', icon: '⚠️', group: 'Everyday', starter: true, subs: ['Trip / Fall hazard', 'First aid', 'Fire equipment', 'Security concern', 'Broken glass', 'Blocked exit', 'Chemical spill', 'Other safety'] },
  admin:     { label: 'Admin / HR', icon: '🗂', group: 'Everyday', starter: true, subs: ['General request', 'Question', 'Payroll', 'Benefits', 'Onboarding', 'Time off', 'Other admin'] },

  // Offices & IT
  access:    { label: 'Accounts & Security', icon: '🔐', group: 'Offices & IT', subs: ['Password reset', 'New account', 'Access request', 'Two-step / Authenticator', 'Phishing email', 'Suspicious activity', 'Lost / Stolen device', 'Offboarding', 'Other security'] },
  av:        { label: 'Meetings & AV', icon: '🎥', group: 'Offices & IT', subs: ['Video call (Zoom / Teams / Meet)', 'Projector', 'TV / Display', 'Microphone / Speakers', 'Camera', 'Conference room booking', 'Event AV', 'Other AV'] },
  hardware:  { label: 'Devices & Equipment', icon: '🖥️', group: 'Offices & IT', subs: ['New laptop / computer', 'Mobile phone', 'Tablet', 'Docking station', 'Headset', 'Printer / Scanner', 'Equipment loan', 'Repair', 'Other device'] },
  supplies:  { label: 'Supplies & Orders', icon: '📦', group: 'Offices & IT', subs: ['Office supplies', 'Printer toner / Paper', 'Cleaning supplies', 'Safety gear (PPE)', 'Equipment request', 'Order status', 'Other supplies'] },
  mail:      { label: 'Mail & Deliveries', icon: '📬', group: 'Offices & IT', subs: ['Package missing', 'Package pickup', 'Outgoing shipment', 'Courier', 'Mailroom', 'Other mail'] },
  finance:   { label: 'Finance & Purchasing', icon: '💳', group: 'Offices & IT', subs: ['Purchase request', 'Invoice', 'Expense / Reimbursement', 'Vendor setup', 'Company card', 'Budget question', 'Other finance'] },
  kitchen:   { label: 'Kitchen & Break Room', icon: '☕', group: 'Offices & IT', subs: ['Refrigerator', 'Microwave', 'Coffee machine', 'Dishwasher', 'Water cooler / Fountain', 'Vending machine', 'Supplies', 'Other kitchen'] },
  moves:     { label: 'Moves & Event Setup', icon: '🪑', group: 'Offices & IT', subs: ['Desk move', 'Furniture move', 'New hire desk setup', 'Event setup', 'Signage', 'Storage', 'Other move'] },

  // Property & landlords
  unit:      { label: 'Apartment / Unit', icon: '🏠', group: 'Property & landlords', subs: ['Appliance', 'Plumbing / Leak', 'Toilet / Drain clog', 'Water heater / No hot water', 'Heating / Cooling', 'Electrical / Outlets', 'Doors / Windows / Locks', 'Smoke / CO detector', 'Mold / Moisture', 'Pests', 'Flooring', 'Other unit'] },
  tenant:    { label: 'Tenants & Leasing', icon: '📝', group: 'Property & landlords', subs: ['Lease question', 'Rent / Payment question', 'Move-in', 'Move-out', 'Lockout / Keys', 'Noise complaint', 'Neighbor issue', 'Packages', 'Other tenant'] },
  amenities: { label: 'Shared Areas & Amenities', icon: '🏊', group: 'Property & landlords', subs: ['Pool / Spa', 'Gym', 'Laundry room', 'Hallway / Stairwell', 'Lobby', 'Elevator', 'Trash / Dumpster area', 'Mailboxes', 'Other amenity'] },

  // Facilities & grounds
  grounds:   { label: 'Grounds & Outdoors', icon: '🌳', group: 'Facilities & grounds', subs: ['Landscaping / Lawn', 'Trees', 'Irrigation / Sprinklers', 'Outdoor lighting', 'Sidewalk / Walkway', 'Snow / Ice', 'Fence / Gate', 'Playground', 'Graffiti', 'Other outdoors'] },
  parking:   { label: 'Parking & Vehicles', icon: '🚗', group: 'Facilities & grounds', subs: ['Parking space', 'Gate / Barrier arm', 'Parking permit', 'Abandoned vehicle', 'Towing request', 'EV charger', 'Fleet vehicle problem', 'Parking lot lighting', 'Other parking'] },
  secure:    { label: 'Security & Access Control', icon: '🛡️', group: 'Facilities & grounds', subs: ['Badge / Access card', 'Door won’t lock', 'Door propped open', 'Camera / CCTV', 'Alarm', 'Visitor access', 'Lost & found', 'Suspicious person (call 911 if danger)', 'Other security'] },
  accessible:{ label: 'Accessibility', icon: '♿', group: 'Facilities & grounds', subs: ['Ramp / Entrance', 'Automatic door', 'Elevator access', 'Accessible restroom', 'Accessible parking', 'Signage / Braille', 'Hearing loop / Assistive listening', 'Other accessibility'] },
  environment:{ label: 'Air, Water & Environment', icon: '🌿', group: 'Facilities & grounds', subs: ['Air quality / Odor', 'Mold', 'Drinking water quality', 'Asbestos / Lead concern', 'Hazardous material', 'Recycling / Composting', 'Noise', 'Other environment'] },

  // Utilities & public works
  utilities: { label: 'Utilities', icon: '⚡', group: 'Utilities & public works', subs: ['Power outage', 'Water outage', 'Low water pressure', 'Gas smell (leave, then call your gas company)', 'Sewer backup', 'Meter / Reading', 'Internet / Cable outage', 'Billing question', 'Other utility'] },
  streets:   { label: 'Streets & Public Works', icon: '🚧', group: 'Utilities & public works', subs: ['Pothole', 'Streetlight out', 'Traffic signal', 'Sidewalk damage', 'Storm drain / Flooding', 'Fallen tree / Debris', 'Illegal dumping', 'Missed trash pickup', 'Graffiti', 'Other street'] },

  // Healthcare
  medequip:  { label: 'Medical Equipment', icon: '🩺', group: 'Healthcare', subs: ['Monitor / Device', 'Bed / Stretcher', 'Wheelchair', 'Infusion pump', 'Supplies restock', 'Sterilization', 'Other equipment'] },
  patient:   { label: 'Patient Room', icon: '🛏️', group: 'Healthcare', subs: ['Call button', 'Bed controls', 'TV / Phone', 'Room temperature', 'Cleaning needed', 'Lighting', 'Other patient room'] },

  // Hotels & retail
  guest:     { label: 'Guest Room', icon: '🛎️', group: 'Hotels & retail', subs: ['Housekeeping', 'Towels / Linens', 'Toiletries / Amenities', 'TV / Wi-Fi', 'Heating / Cooling', 'Noise', 'Key card', 'Minibar', 'Other guest request'] },
  store:     { label: 'Store & Checkout', icon: '🛒', group: 'Hotels & retail', subs: ['Register / POS', 'Card reader', 'Barcode scanner', 'Price / Label', 'Shelving / Display', 'Stock / Restock', 'Fitting room', 'Other store'] },

  // Schools
  classroom: { label: 'Classroom', icon: '🎓', group: 'Schools', subs: ['Smartboard / Projector', 'Student devices', 'Desks / Chairs', 'Room temperature', 'Supplies', 'Lockers', 'Bell / PA system', 'Other classroom'] },

  // Industrial & warehouse
  machines:  { label: 'Machines & Production', icon: '⚙️', group: 'Industrial & warehouse', subs: ['Machine down', 'Machine fault / Error', 'Tools', 'Calibration', 'Preventive maintenance', 'Compressed air', 'Quality issue', 'Other machine'] },
  warehouse: { label: 'Warehouse & Shipping', icon: '🏭', group: 'Industrial & warehouse', subs: ['Forklift / Pallet jack', 'Conveyor', 'Racking / Shelving', 'Dock door', 'Damaged goods', 'Shipping label / Scanner', 'Inventory count', 'Other warehouse'] },

  // Restaurants & food service
  foodservice:{ label: 'Commercial Kitchen', icon: '🍳', group: 'Restaurants & food service', subs: ['Walk-in cooler / Freezer', 'Oven / Range', 'Fryer', 'Hood / Ventilation', 'Ice machine', 'Dish machine', 'Grease trap', 'Food safety concern', 'Other kitchen equipment'] },

  other:     { label: 'Something else', icon: '✨', group: 'Everyday', starter: true, subs: ['General'] },
};
const STARTER_CATEGORIES = Object.keys(CATEGORIES).filter(k => CATEGORIES[k].starter);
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

module.exports = { config, CATEGORIES, CATEGORY_GROUPS, STARTER_CATEGORIES, WHEN, SLA_HOURS, ROLES, assertProductionConfig };
