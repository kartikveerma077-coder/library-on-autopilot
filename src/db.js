'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Storage adapters share one interface:
//   init()
//   createAccount(account)            -> account (throws err.code='DUPLICATE')
//   getAccountByMobile(mobile)        -> account|null
//   getAccountByEmail(email)          -> account|null
//   getAccountById(id)                -> account|null
//   listLibraries()                   -> [{id, libraryName}]
//   updatePassword(accountId, hash)
//   createSession({tokenHash, accountId, expiresAt})
//   getSession(tokenHash)             -> {accountId, expiresAt}|null
//   deleteSession(tokenHash)
//   createStudentSession({tokenHash, accountId, studentId, expiresAt})
//   getStudentSession(tokenHash)      -> {accountId, studentId, expiresAt}|null
//   deleteStudentSession(tokenHash)
//   getWorkspace(accountId)           -> {data, version, updatedAt}|null
//   saveWorkspace(accountId, data)    -> {data, version, updatedAt}
//   getAdmin()                        -> {passwordHash, createdAt, updatedAt}|null
//   createAdmin(admin)                -> admin|null (null if already set up)
//   updateAdminPassword(hash)
//   createAdminSession({tokenHash, expiresAt})
//   getAdminSession(tokenHash)        -> {expiresAt}|null
//   deleteAdminSession(tokenHash)
//   deleteAdminSessionsExcept(tokenHash)
//   listAccountsForAdmin()            -> [account + studentCount]
//   deleteAccount(accountId)          -> boolean (cascades sessions/workspace)
//
// Production uses Postgres (DATABASE_URL). Local dev without DATABASE_URL
// uses a JSON file. Tests use the in-memory adapter.

function duplicateError(field) {
  const err = new Error(field === 'email' ? 'An account with this email already exists.' : 'An account with this mobile number already exists.');
  err.code = 'DUPLICATE';
  err.field = field;
  return err;
}

class MemoryAdapter {
  constructor() {
    this.accounts = new Map();
    this.sessions = new Map();
    this.studentSessions = new Map();
    this.workspaces = new Map();
    this.admin = null;
    this.adminSessions = new Map();
  }
  async init() {}
  async createAccount(a) {
    for (const existing of this.accounts.values()) {
      if (existing.mobile === a.mobile) throw duplicateError('mobile');
      if (a.email && existing.email && existing.email === a.email) throw duplicateError('email');
    }
    this.accounts.set(a.id, { ...a });
    return { ...a };
  }
  async getAccountByMobile(mobile) {
    for (const a of this.accounts.values()) if (a.mobile === mobile) return { ...a };
    return null;
  }
  async getAccountByEmail(email) {
    if (!email) return null;
    for (const a of this.accounts.values()) if (a.email === email) return { ...a };
    return null;
  }
  async getAccountById(id) {
    const a = this.accounts.get(id);
    return a ? { ...a } : null;
  }
  async listLibraries() {
    return [...this.accounts.values()]
      .map((a) => ({ id: a.id, libraryName: a.libraryName }))
      .sort((x, y) => x.libraryName.localeCompare(y.libraryName));
  }
  async updatePassword(accountId, passwordHash) {
    const a = this.accounts.get(accountId);
    if (a) a.passwordHash = passwordHash;
  }
  async createSession(s) { this.sessions.set(s.tokenHash, { accountId: s.accountId, expiresAt: s.expiresAt }); }
  async getSession(tokenHash) { const s = this.sessions.get(tokenHash); return s ? { ...s } : null; }
  async deleteSession(tokenHash) { this.sessions.delete(tokenHash); }
  async createStudentSession(s) {
    this.studentSessions.set(s.tokenHash, { accountId: s.accountId, studentId: s.studentId, expiresAt: s.expiresAt });
  }
  async getStudentSession(tokenHash) { const s = this.studentSessions.get(tokenHash); return s ? { ...s } : null; }
  async deleteStudentSession(tokenHash) { this.studentSessions.delete(tokenHash); }
  async getAdmin() { return this.admin ? { ...this.admin } : null; }
  async createAdmin(admin) {
    if (this.admin) return null;
    this.admin = { ...admin };
    return { ...this.admin };
  }
  async updateAdminPassword(passwordHash) {
    if (this.admin) this.admin = { ...this.admin, passwordHash, updatedAt: new Date().toISOString() };
  }
  async createAdminSession(s) { this.adminSessions.set(s.tokenHash, { expiresAt: s.expiresAt }); }
  async getAdminSession(tokenHash) {
    const s = this.adminSessions.get(tokenHash);
    return s ? { ...s } : null;
  }
  async deleteAdminSession(tokenHash) { this.adminSessions.delete(tokenHash); }
  async deleteAdminSessionsExcept(tokenHash) {
    for (const key of [...this.adminSessions.keys()]) if (key !== tokenHash) this.adminSessions.delete(key);
  }
  async listAccountsForAdmin() {
    return [...this.accounts.values()].map((a) => {
      const w = this.workspaces.get(a.id);
      const students = w && w.data && Array.isArray(w.data.students) ? w.data.students : [];
      return { ...a, studentCount: students.length };
    }).sort((x, y) => String(x.createdAt || '').localeCompare(String(y.createdAt || '')));
  }
  async deleteAccount(accountId) {
    if (!this.accounts.has(accountId)) return false;
    this.accounts.delete(accountId);
    this.workspaces.delete(accountId);
    for (const [k, v] of [...this.sessions]) if (v.accountId === accountId) this.sessions.delete(k);
    for (const [k, v] of [...this.studentSessions]) if (v.accountId === accountId) this.studentSessions.delete(k);
    return true;
  }
  async getWorkspace(accountId) {
    const w = this.workspaces.get(accountId);
    return w ? { data: structuredClone(w.data), version: w.version, updatedAt: w.updatedAt } : null;
  }
  async saveWorkspace(accountId, data) {
    const prev = this.workspaces.get(accountId);
    const record = { data: structuredClone(data), version: (prev ? prev.version : 0) + 1, updatedAt: new Date().toISOString() };
    this.workspaces.set(accountId, record);
    return { data: structuredClone(record.data), version: record.version, updatedAt: record.updatedAt };
  }
}

// Local-dev-only JSON file adapter (never used when DATABASE_URL is set).
class FileAdapter extends MemoryAdapter {
  constructor(file) {
    super();
    this.file = file;
  }
  async init() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.accounts = new Map(raw.accounts || []);
      this.sessions = new Map(raw.sessions || []);
      this.studentSessions = new Map(raw.studentSessions || []);
      this.workspaces = new Map(raw.workspaces || []);
      this.admin = raw.admin || null;
      this.adminSessions = new Map(raw.adminSessions || []);
    } catch { /* first run */ }
  }
  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({
      accounts: [...this.accounts], sessions: [...this.sessions],
      studentSessions: [...this.studentSessions], workspaces: [...this.workspaces],
      admin: this.admin, adminSessions: [...this.adminSessions],
    }));
    fs.renameSync(tmp, this.file);
  }
  async createAccount(a) { const r = await super.createAccount(a); this.persist(); return r; }
  async updatePassword(id, h) { await super.updatePassword(id, h); this.persist(); }
  async createSession(s) { await super.createSession(s); this.persist(); }
  async deleteSession(t) { await super.deleteSession(t); this.persist(); }
  async createStudentSession(s) { await super.createStudentSession(s); this.persist(); }
  async deleteStudentSession(t) { await super.deleteStudentSession(t); this.persist(); }
  async saveWorkspace(id, d) { const r = await super.saveWorkspace(id, d); this.persist(); return r; }
  async createAdmin(a) { const r = await super.createAdmin(a); if (r) this.persist(); return r; }
  async updateAdminPassword(h) { await super.updateAdminPassword(h); this.persist(); }
  async createAdminSession(s) { await super.createAdminSession(s); this.persist(); }
  async deleteAdminSession(t) { await super.deleteAdminSession(t); this.persist(); }
  async deleteAdminSessionsExcept(t) { await super.deleteAdminSessionsExcept(t); this.persist(); }
  async deleteAccount(id) { const r = await super.deleteAccount(id); if (r) this.persist(); return r; }
}

class PgAdapter {
  constructor(connectionString) {
    this.connectionString = connectionString;
    this.pool = null;
  }
  async init() {
    const { Pool } = require('pg');
    const isLocal = /localhost|127\.0\.0\.1/.test(this.connectionString);
    this.pool = new Pool({
      connectionString: this.connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        library_name TEXT NOT NULL,
        owner_name TEXT NOT NULL,
        mobile TEXT NOT NULL UNIQUE,
        email TEXT UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS student_sessions (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS admin_account (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token_hash TEXT PRIMARY KEY,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS workspaces (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        data JSONB NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
  }
  rowToAccount(row) {
    if (!row) return null;
    return {
      id: row.id, libraryName: row.library_name, ownerName: row.owner_name,
      mobile: row.mobile, email: row.email, passwordHash: row.password_hash,
      createdAt: row.created_at,
    };
  }
  async createAccount(a) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO accounts (id, library_name, owner_name, mobile, email, password_hash)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [a.id, a.libraryName, a.ownerName, a.mobile, a.email || null, a.passwordHash],
      );
      return this.rowToAccount(rows[0]);
    } catch (err) {
      if (err.code === '23505') throw duplicateError(String(err.constraint || '').includes('email') ? 'email' : 'mobile');
      throw err;
    }
  }
  async getAccountByMobile(mobile) {
    const { rows } = await this.pool.query('SELECT * FROM accounts WHERE mobile = $1', [mobile]);
    return this.rowToAccount(rows[0]);
  }
  async getAccountByEmail(email) {
    if (!email) return null;
    const { rows } = await this.pool.query('SELECT * FROM accounts WHERE email = $1', [email]);
    return this.rowToAccount(rows[0]);
  }
  async getAccountById(id) {
    const { rows } = await this.pool.query('SELECT * FROM accounts WHERE id = $1', [id]);
    return this.rowToAccount(rows[0]);
  }
  async listLibraries() {
    const { rows } = await this.pool.query('SELECT id, library_name FROM accounts ORDER BY library_name ASC');
    return rows.map((r) => ({ id: r.id, libraryName: r.library_name }));
  }
  async updatePassword(accountId, passwordHash) {
    await this.pool.query('UPDATE accounts SET password_hash = $1 WHERE id = $2', [passwordHash, accountId]);
  }
  async createSession(s) {
    await this.pool.query('INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($1,$2,$3)',
      [s.tokenHash, s.accountId, s.expiresAt]);
  }
  async getSession(tokenHash) {
    const { rows } = await this.pool.query('SELECT account_id, expires_at FROM sessions WHERE token_hash = $1', [tokenHash]);
    return rows[0] ? { accountId: rows[0].account_id, expiresAt: rows[0].expires_at } : null;
  }
  async deleteSession(tokenHash) {
    await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  }
  async createStudentSession(s) {
    await this.pool.query('INSERT INTO student_sessions (token_hash, account_id, student_id, expires_at) VALUES ($1,$2,$3,$4)',
      [s.tokenHash, s.accountId, s.studentId, s.expiresAt]);
  }
  async getStudentSession(tokenHash) {
    const { rows } = await this.pool.query(
      'SELECT account_id, student_id, expires_at FROM student_sessions WHERE token_hash = $1', [tokenHash]);
    return rows[0] ? { accountId: rows[0].account_id, studentId: rows[0].student_id, expiresAt: rows[0].expires_at } : null;
  }
  async deleteStudentSession(tokenHash) {
    await this.pool.query('DELETE FROM student_sessions WHERE token_hash = $1', [tokenHash]);
  }
  async getAdmin() {
    const { rows } = await this.pool.query('SELECT password_hash, created_at, updated_at FROM admin_account WHERE id = 1');
    return rows[0] ? { passwordHash: rows[0].password_hash, createdAt: rows[0].created_at, updatedAt: rows[0].updated_at } : null;
  }
  async createAdmin(admin) {
    const { rows } = await this.pool.query(
      `INSERT INTO admin_account (id, password_hash) VALUES (1, $1)
       ON CONFLICT (id) DO NOTHING RETURNING password_hash, created_at, updated_at`,
      [admin.passwordHash],
    );
    return rows[0] ? { passwordHash: rows[0].password_hash, createdAt: rows[0].created_at, updatedAt: rows[0].updated_at } : null;
  }
  async updateAdminPassword(passwordHash) {
    await this.pool.query('UPDATE admin_account SET password_hash = $1, updated_at = now() WHERE id = 1', [passwordHash]);
  }
  async createAdminSession(s) {
    await this.pool.query('INSERT INTO admin_sessions (token_hash, expires_at) VALUES ($1,$2)', [s.tokenHash, s.expiresAt]);
  }
  async getAdminSession(tokenHash) {
    const { rows } = await this.pool.query('SELECT expires_at FROM admin_sessions WHERE token_hash = $1', [tokenHash]);
    return rows[0] ? { expiresAt: rows[0].expires_at } : null;
  }
  async deleteAdminSession(tokenHash) {
    await this.pool.query('DELETE FROM admin_sessions WHERE token_hash = $1', [tokenHash]);
  }
  async deleteAdminSessionsExcept(tokenHash) {
    await this.pool.query('DELETE FROM admin_sessions WHERE token_hash <> $1', [tokenHash]);
  }
  async listAccountsForAdmin() {
    const { rows } = await this.pool.query(`
      SELECT a.*,
        CASE WHEN jsonb_typeof(w.data -> 'students') = 'array'
             THEN jsonb_array_length(w.data -> 'students') ELSE 0 END AS student_count
      FROM accounts a LEFT JOIN workspaces w ON w.account_id = a.id
      ORDER BY a.created_at ASC`);
    return rows.map((r) => ({ ...this.rowToAccount(r), studentCount: Number(r.student_count) || 0 }));
  }
  async deleteAccount(accountId) {
    // sessions, student_sessions and workspaces cascade via ON DELETE CASCADE.
    const { rowCount } = await this.pool.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    return rowCount > 0;
  }
  async getWorkspace(accountId) {
    const { rows } = await this.pool.query('SELECT data, version, updated_at FROM workspaces WHERE account_id = $1', [accountId]);
    return rows[0] ? { data: rows[0].data, version: rows[0].version, updatedAt: rows[0].updated_at } : null;
  }
  async saveWorkspace(accountId, data) {
    const { rows } = await this.pool.query(
      `INSERT INTO workspaces (account_id, data, version, updated_at) VALUES ($1,$2::jsonb,1,now())
       ON CONFLICT (account_id) DO UPDATE
         SET data = EXCLUDED.data, version = workspaces.version + 1, updated_at = now()
       RETURNING data, version, updated_at`,
      [accountId, JSON.stringify(data)],
    );
    return { data: rows[0].data, version: rows[0].version, updatedAt: rows[0].updated_at };
  }
}

function createAdapterFromEnv(env = process.env) {
  if (env.DATABASE_URL) return new PgAdapter(env.DATABASE_URL);
  if (env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is required in production. Refusing to start with local file storage.');
  }
  return new FileAdapter(env.LOCAL_DATA_FILE || path.join(__dirname, '..', 'data', 'local.json'));
}

module.exports = { MemoryAdapter, FileAdapter, PgAdapter, createAdapterFromEnv };
