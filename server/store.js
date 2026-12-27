'use strict';
// Encrypted JSON store (AES-256-GCM at rest, atomic writes, owner-only file permissions).
// One process. Saves are grouped (see tx) and the activity log is an append-only file, so a busy moment costs one small write. For multiple instances, move to
// Postgres with row-level security on org_id (see docs/SECURITY.md → Scaling).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encrypt, decrypt, sha256 } = require('./security');

const EMPTY = () => ({ v: 2, orgs: [], users: [], sessions: [], tokens: [], tickets: [], outbox: [], audit: [] });

class Store {
  constructor(dir) {
    this.dir = dir; this.file = path.join(dir, 'db.enc'); this.auditFile = path.join(dir, 'audit.enc'); this.blobs = path.join(dir, 'blobs');
    fs.mkdirSync(this.blobs, { recursive: true, mode: 0o700 });
    this.auditSaved = 0; this.auditRewrite = false; this.timer = null; this.rev = 1;
    if (fs.existsSync(this.file)) {
      this.db = JSON.parse(decrypt(fs.readFileSync(this.file), 'db').toString('utf8'));
      if (Array.isArray(this.db.audit) && this.db.audit.length) this.auditRewrite = true;  // older format kept the log inside db.enc: move it out on first save
      else this.db.audit = this._readAudit();
      this.auditSaved = this.auditRewrite ? 0 : this.db.audit.length;
      if (this.auditRewrite) this.flush();
    } else { this.db = EMPTY(); this.flush(); }
    // never lose a pending save: write it out when the process ends (systemd stop/restart sends SIGTERM)
    process.once('exit', () => this.flush());
  }
  get d() { return this.db; }
  /** Change data and save. Saves that happen close together (a ticket + its log entry + its emails) are grouped into one write
   *  ~25 ms later, so a busy moment costs one write instead of dozens. Reads always see the latest data (it lives in memory). */
  // rev counts real changes, so readers can tell when nothing changed; quiet saves (e.g. a session's last-seen time) don't count.
  tx(fn, { quiet = false } = {}) { const r = fn(this.db); if (!quiet) this.rev++; if (!this.timer) this.timer = setTimeout(() => this.flush(), 25); return r; }
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const a = this.db.audit;
    // 1) activity log: append only the new entries; rewrite the whole file only after deletions or redactions (rare)
    if (this.auditRewrite || a.length < this.auditSaved) {
      const tmp = this.auditFile + '.tmp';
      fs.writeFileSync(tmp, a.length ? this._chunk(a) : '', { mode: 0o600 }); fs.renameSync(tmp, this.auditFile);
      this.auditSaved = a.length; this.auditRewrite = false;
    } else if (a.length > this.auditSaved) {
      fs.appendFileSync(this.auditFile, this._chunk(a.slice(this.auditSaved)), { mode: 0o600 }); this.auditSaved = a.length;
    }
    // 2) everything else, atomically (write a temp file, then rename over the old one)
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, encrypt(Buffer.from(JSON.stringify({ ...this.db, audit: undefined })), 'db'), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  _flush() { this.flush(); }
  _chunk(entries) { return encrypt(Buffer.from(JSON.stringify(entries)), 'audit').toString('base64') + '\n'; }
  _readAudit() {
    if (!fs.existsSync(this.auditFile)) return [];
    const out = [];
    for (const line of fs.readFileSync(this.auditFile, 'utf8').split('\n')) {
      if (!line) continue;
      try { out.push(...JSON.parse(decrypt(Buffer.from(line, 'base64'), 'audit').toString('utf8'))); }
      catch { console.error('[store] skipped an unreadable activity-log chunk (likely a write cut off by a crash)'); }
    }
    return out;
  }
  // attachments are encrypted individually; names are random and never user-controlled
  putBlob(buf) { const id = crypto.randomBytes(16).toString('hex'); fs.writeFileSync(path.join(this.blobs, id), encrypt(buf, 'blob:' + id), { mode: 0o600 }); return id; }
  getBlob(id) { if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('bad id'); return decrypt(fs.readFileSync(path.join(this.blobs, id)), 'blob:' + id); }

  // tamper-evident audit log: every entry chains the hash of the previous one
  audit(entry) {
    const prev = this.db.audit[this.db.audit.length - 1];
    const e = { at: new Date().toISOString(), ...entry, prev: prev ? prev.hash : '0' };
    e.hash = sha256(e.prev + JSON.stringify({ ...e, hash: undefined }));
    this.db.audit.push(e);
  }
  delBlob(id) { if (!/^[0-9a-f]{32}$/.test(id)) return; try { fs.unlinkSync(path.join(this.blobs, id)); } catch {} }
  /** After entries are deleted (on request, or by the retention policy), re-link the chain so verification
   *  keeps working. The deletion itself is always recorded as a new entry by the caller. */
  resealAudit() {
    this.auditRewrite = true;
    let prev = '0';
    for (const e of this.db.audit) { e.prev = prev; e.hash = undefined; e.hash = sha256(e.prev + JSON.stringify({ ...e, hash: undefined })); prev = e.hash; }
  }
  verifyAudit() {
    let prev = '0';
    for (const e of this.db.audit) { if (e.prev !== prev || e.hash !== sha256(e.prev + JSON.stringify({ ...e, hash: undefined }))) return false; prev = e.hash; }
    return true;
  }
}
module.exports = { Store };
