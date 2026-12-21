'use strict';
// Encrypted JSON store (AES-256-GCM at rest, atomic writes, owner-only file permissions).
// One process, synchronous writes: fine for a single server. For multiple instances, move to
// Postgres with row-level security on org_id (see docs/SECURITY.md → Scaling).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encrypt, decrypt, sha256 } = require('./security');

const EMPTY = () => ({ v: 2, orgs: [], users: [], sessions: [], tokens: [], tickets: [], outbox: [], audit: [] });

class Store {
  constructor(dir) {
    this.dir = dir; this.file = path.join(dir, 'db.enc'); this.blobs = path.join(dir, 'blobs');
    fs.mkdirSync(this.blobs, { recursive: true, mode: 0o700 });
    if (fs.existsSync(this.file)) this.db = JSON.parse(decrypt(fs.readFileSync(this.file), 'db').toString('utf8'));
    else { this.db = EMPTY(); this._flush(); }
  }
  get d() { return this.db; }
  tx(fn) { const r = fn(this.db); this._flush(); return r; }
  _flush() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, encrypt(Buffer.from(JSON.stringify(this.db)), 'db'), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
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
