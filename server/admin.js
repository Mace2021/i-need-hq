'use strict';
// Operator CLI (run on the server through the `ihq-admin` wrapper, which pauses the app while data changes).
//   ihq-admin hosts                       list hosts, help codes, plans, seats
//   ihq-admin extend-trial <code> <days>  give a host more trial time
//   ihq-admin seats <code> <n>            set a host's seat count
//   ihq-admin activate <code> [days]      mark a host as paid (e.g. paid by invoice)
//   ihq-admin visits [days]              website visit totals (default 30 days)
//   ihq-admin test-email <address>        send a test email with the current SMTP settings
const { config } = require('./config');

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'test-email') {
    const { Mailer, simpleEmail } = require('./mailer');
    const m = new Mailer();
    if (!m.configured) { console.log('SMTP is not configured yet. Run: sudo ihq-email'); process.exit(1); }
    const ok = await m.deliver(a, simpleEmail('I Need HQ test email', ['If you can read this, I Need HQ email is working.', `Sent from ${config.APP_URL}`]));
    console.log(ok ? `✅ Test email sent to ${a}` : '❌ Sending failed. Check the settings with: sudo ihq-email');
    process.exit(ok ? 0 : 1);
  }
  const { Store } = require('./store');
  const store = new Store(config.DATA_DIR);
  const find = c => store.d.orgs.find(o => o.code === String(c || '').toUpperCase() || o.slug === c);
  const day = 864e5;
  if (cmd === 'hosts') {
    const rows = [...store.d.orgs].sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))).map(o => ({ created: String(o.createdAt || '').slice(0, 10), code: o.code, name: o.name,
      owner: (store.d.users.find(u => u.orgId === o.id && u.role === 'owner') || {}).email || '', confirmed: store.d.users.some(u => u.orgId === o.id && u.role === 'owner' && u.status === 'active') ? 'yes' : 'no', status: o.subscription.status, seats: o.subscription.seats,
      members: store.d.users.filter(u => u.orgId === o.id && u.status !== 'disabled').length,
      tickets: store.d.tickets.filter(t => t.orgId === o.id).length, trialEnds: (o.subscription.trialEndsAt || '').slice(0, 10) }));
    console.table(rows); return;
  }
  if (cmd === 'visits') { console.log(require('./visits').report(store.d, Math.min(730, Math.max(1, Math.floor(+a) || 30))).join('\n')); return; }
  const org = find(a);
  if (!org) { console.log('Usage: ihq-admin hosts | visits [days] | extend-trial <code> <days> | seats <code> <n> | activate <code> [days] | test-email <address>'); process.exit(1); }
  const s = org.subscription;
  if (cmd === 'extend-trial') { const base = Math.max(Date.now(), new Date(s.trialEndsAt || 0).getTime()); s.status = 'trialing'; s.trialEndsAt = new Date(base + (+b || 14) * day).toISOString(); }
  else if (cmd === 'seats') { const n = Math.floor(+b); if (!(n >= 1 && n <= config.MAX_SEATS)) throw new Error('Seats must be 1–' + config.MAX_SEATS); s.seats = n; }
  else if (cmd === 'activate') { s.status = 'active'; s.plan = 'paid'; s.currentPeriodEnd = new Date(Date.now() + (+b || 30) * day).toISOString(); }
  else { console.log('Unknown command'); process.exit(1); }
  store.tx(() => store.audit({ orgId: org.id, actor: 'operator', action: 'operator.' + cmd, target: org.code, detail: String(b || ''), ip: 'console' }));
  console.log(`✅ ${org.name} (${org.code}): status=${s.status} seats=${s.seats} trialEnds=${(s.trialEndsAt || '').slice(0, 10)} periodEnd=${(s.currentPeriodEnd || '').slice(0, 10)}`);
}
main().catch(e => { console.error('Error:', e.message); process.exit(1); });
