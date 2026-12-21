'use strict';
// Email: requester updates at all 3 steps, team alerts, invites, password resets, security notices.
const nodemailer = require('nodemailer');
const { config, CATEGORIES } = require('./config');

const oneLine = s => String(s ?? '').replace(/[\r\n\t]+/g, ' ').slice(0, 200);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout({ title, ticket, step, color = '#055FFC', lines, button }) {
  const bar = step ? `<table role="presentation" width="100%" style="margin:16px 0"><tr>${['Received', 'In progress', 'Complete'].map((l, i) =>
    `<td style="padding:0 4px;text-align:center;font:600 12px Arial,sans-serif;color:${i < step ? '#011C55' : '#9aa3b8'}"><div style="height:6px;border-radius:6px;background:${i < step ? color : '#e3e8f3'};margin-bottom:6px"></div>${l}</td>`).join('')}</tr></table>` : '';
  return `<div style="background:#f3f6fc;padding:24px 12px"><div style="max-width:540px;margin:auto;background:#fff;border-radius:14px;padding:26px;font:15px/1.55 Arial,Helvetica,sans-serif;color:#011C55">
<div style="font-weight:800;font-size:18px">I Need <span style="color:#055FFC">HQ</span></div>
<h2 style="margin:14px 0 4px;font-size:20px">${esc(title)}</h2>${ticket ? `<div style="font-weight:800;font-size:22px;color:${color}">${esc(ticket)}</div>` : ''}${bar}
${lines.map(l => `<p style="margin:10px 0">${esc(l)}</p>`).join('')}
${button ? `<p style="margin:22px 0 6px"><a href="${esc(button.href)}" style="background:#055FFC;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700;display:inline-block">${esc(button.label)}</a></p>` : ''}
<p style="color:#7b86a3;font-size:12px;margin-top:22px">Sent by I Need HQ. We will never ask for your password by email.</p></div></div>`;
}

function ticketEmail(t, org, ev, { trackUrl, watcher } = {}) {
  const cat = t.categoryLabel || CATEGORIES[t.category]?.label || 'Request';
  const hi = watcher ? 'Hi,' : `Hi ${t.name},`;
  const where = `${t.sub} at ${t.location}`;
  const map = {
    created: { step: 1, subject: `[${t.id}] We got your request: ${t.sub}`, title: watcher ? 'You’re following this request' : 'We got your request',
      lines: [hi, watcher ? `You’ll get updates on ${t.id} (${where}).` : `Thanks for reporting this to ${org.name}. Your ticket number is ${t.id}.`,
        `Issue: ${cat} › ${t.sub} · Location: ${t.location} · Started: ${t.started} · Urgency: ${t.urgency}`, 'We’ll email you when someone starts working on it.'] },
    started: { step: 2, color: '#F07B2D', subject: `[${t.id}] Someone is on it: ${t.sub}`, title: 'Someone is working on it',
      lines: [hi, `${t.assigneeName || 'A team member'} has started working on ${t.id} (${where}).`, 'We’ll email you again when it’s resolved.'] },
    completed: { step: 3, color: '#1E9E62', subject: `[${t.id}] Resolved: ${t.sub}`, title: 'Your request is resolved',
      lines: [hi, `${t.id} (${where}) was marked complete by ${t.assigneeName || 'the team'}.`, ...(t.resolution ? [`What was done: ${t.resolution}`] : []),
        'Not fixed? Open a new request from the same QR code or link. You can rate the help you got on the tracking page.'] },
  }[ev];
  const text = [...map.lines, trackUrl ? `Track it: ${trackUrl}` : '', '— I Need HQ'].filter(Boolean).join('\n\n');
  return { subject: oneLine(map.subject), text, html: layout({ ...map, ticket: t.id, button: trackUrl && { href: trackUrl, label: 'Track this ticket' } }) };
}

function simpleEmail(subject, lines, button) {
  return { subject: oneLine(subject), text: [...lines, button ? `${button.label}: ${button.href}` : '', '— I Need HQ'].filter(Boolean).join('\n\n'), html: layout({ title: subject, lines, button }) };
}

class Mailer {
  constructor() {
    this.configured = !!process.env.SMTP_HOST;
    this.from = process.env.MAIL_FROM || 'I Need HQ <no-reply@localhost>';
    if (this.configured) this.tx = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 587), secure: String(process.env.SMTP_PORT) === '465',
      requireTLS: String(process.env.SMTP_PORT) !== '465', tls: { minVersion: 'TLSv1.2' },
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
    this.sent = []; // dev/test inspection
  }
  /** Deliver one message. Returns true on success. Never throws. */
  async deliver(to, msg, devLink) {
    to = [].concat(to);
    if (!this.configured) {
      // No SMTP yet: print to the server log so the operator can still click invite/verify/reset links.
      console.log(`[email] → ${to.join(', ')} | ${msg.subject}${devLink ? `\n         link: ${devLink}` : ''}`);
      this.sent.push({ to, subject: msg.subject, text: msg.text, devLink, at: new Date().toISOString() });
      if (this.sent.length > 200) this.sent.shift();
      return true;
    }
    try {
      // One message per recipient: requesters never see each other's addresses.
      for (const addr of to) await this.tx.sendMail({ from: this.from, to: addr, subject: msg.subject, text: msg.text, html: msg.html });
      return true;
    } catch (e) { console.error('[email] failed:', e.code || e.message); return false; }
  }
}
module.exports = { Mailer, ticketEmail, simpleEmail };
