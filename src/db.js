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
//   updateAccountApproval(id, status) -> account|null ('pending'|'approved'|'rejected';
//                                        non-approved also kills owner sessions)
//   updateMonthlyFee(id, amount)      -> account|null (admin-set platform fee)
//   getFeePayment(id, month)          -> {month, amount, paidAt}|null ('YYYY-MM')
//   setFeePayment(id, month, amount, paid)
//   createNotification(n)             -> n (admin -> owner; n.type/n.title)
//   listNotifications(accountId)      -> [n] newest first
//   markNotificationsRead(accountId)
//   updateAccountPlan(id, {planId, subscriptionStatus, monthlyFee?})
//   listFeePayments(accountId?)       -> [{accountId, month, amount, paidAt}]
//   getPlatformSettings() / setPlatformSettings(settings)
//   createAudit(entry) / listAudit(limit)
//   createLoginEvent(event) / listLoginEvents(limit)
//   createPasswordReset(r) / getPasswordReset(tokenHash) / usePasswordReset(tokenHash)
//   updateAdminMfa({mfaSecret, mfaEnabled, recoveryCodeHashes})
//   deleteAccountSessions(accountId)  (owner sessions; used after reset)
// Approval statuses: 'pending' | 'approved' | 'rejected' | 'suspended'.
// Non-approved kills owner AND student sessions.
//
// Approval: accounts created before this feature (or inserted without an
// approvalStatus) default to 'approved' so existing owners are never locked
// out. Only new signups pass approvalStatus:'pending' explicitly.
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
    this.feePayments = new Map(); // `${accountId}|${month}` -> {accountId, month, amount, paidAt}
    this.notifications = new Map(); // id -> notification
    this.platformSettings = null;
    this.auditLog = [];
    this.loginEvents = [];
    this.passwordResets = new Map(); // tokenHash -> {accountId, expiresAt, usedAt, createdAt}
  }
  async init() {}
  async createAccount(a) {
    for (const existing of this.accounts.values()) {
      if (existing.mobile === a.mobile) throw duplicateError('mobile');
      if (a.email && existing.email && existing.email === a.email) throw duplicateError('email');
    }
    const account = {
      approvalStatus: 'approved', // legacy/default: existing owners stay approved
      monthlyFee: 0,
      planId: null,
      subscriptionStatus: 'active', // legacy owners are never locked out
      ...a,
    };
    this.accounts.set(account.id, { ...account });
    return { ...account };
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
    // Student Portal only lists admin-approved libraries.
    return [...this.accounts.values()]
      .filter((a) => (a.approvalStatus || 'approved') === 'approved')
      .map((a) => ({ id: a.id, libraryName: a.libraryName }))
      .sort((x, y) => x.libraryName.localeCompare(y.libraryName));
  }
  async updateAccountApproval(accountId, status) {
    const a = this.accounts.get(accountId);
    if (!a) return null;
    a.approvalStatus = status;
    a.approvalUpdatedAt = new Date().toISOString();
    if (status !== 'approved') {
      for (const [k, v] of [...this.sessions]) if (v.accountId === accountId) this.sessions.delete(k);
      for (const [k, v] of [...this.studentSessions]) if (v.accountId === accountId) this.studentSessions.delete(k);
    }
    return { ...a };
  }
  async updateAccountPlan(accountId, { planId, subscriptionStatus, monthlyFee } = {}) {
    const a = this.accounts.get(accountId);
    if (!a) return null;
    if (planId !== undefined) a.planId = planId;
    if (subscriptionStatus !== undefined) a.subscriptionStatus = subscriptionStatus;
    if (monthlyFee !== undefined && monthlyFee !== null) a.monthlyFee = monthlyFee;
    return { ...a };
  }
  async listFeePayments(accountId) {
    return [...this.feePayments.values()]
      .filter((f) => !accountId || f.accountId === accountId)
      .sort((x, y) => String(x.month).localeCompare(String(y.month)))
      .map((f) => ({ ...f }));
  }
  async getPlatformSettings() {
    return this.platformSettings ? structuredClone(this.platformSettings) : null;
  }
  async setPlatformSettings(settings) {
    this.platformSettings = structuredClone(settings);
    return structuredClone(this.platformSettings);
  }
  async createAudit(entry) {
    const record = { id: entry.id, createdAt: new Date().toISOString(), ...entry };
    this.auditLog.push(record);
    if (this.auditLog.length > 5000) this.auditLog = this.auditLog.slice(-5000);
    return { ...record };
  }
  async listAudit(limit = 100) {
    return this.auditLog.slice(-Math.min(1000, Math.max(1, limit))).reverse()
      .map((a) => structuredClone(a));
  }
  async createLoginEvent(event) {
    const record = { id: event.id, createdAt: new Date().toISOString(), ...event };
    this.loginEvents.push(record);
    if (this.loginEvents.length > 5000) this.loginEvents = this.loginEvents.slice(-5000);
    return { ...record };
  }
  async listLoginEvents(limit = 100) {
    return this.loginEvents.slice(-Math.min(1000, Math.max(1, limit))).reverse()
      .map((e) => ({ ...e }));
  }
  async createPasswordReset(record) {
    this.passwordResets.set(record.tokenHash, { usedAt: null, ...record });
    return { ...this.passwordResets.get(record.tokenHash) };
  }
  async getPasswordReset(tokenHash) {
    const r = this.passwordResets.get(tokenHash);
    return r ? { ...r } : null;
  }
  async usePasswordReset(tokenHash) {
    const r = this.passwordResets.get(tokenHash);
    if (!r || r.usedAt) return null;
    r.usedAt = new Date().toISOString();
    return { ...r };
  }
  async deleteAccountSessions(accountId) {
    for (const [k, v] of [...this.sessions]) if (v.accountId === accountId) this.sessions.delete(k);
  }
  async updateMonthlyFee(accountId, amount) {
    const a = this.accounts.get(accountId);
    if (!a) return null;
    a.monthlyFee = amount;
    return { ...a };
  }
  async getFeePayment(accountId, month) {
    const p = this.feePayments.get(`${accountId}|${month}`);
    return p ? { month: p.month, amount: p.amount, paidAt: p.paidAt } : null;
  }
  async setFeePayment(accountId, month, amount, paid) {
    const key = `${accountId}|${month}`;
    if (!paid) { this.feePayments.delete(key); return null; }
    const record = { accountId, month, amount, paidAt: new Date().toISOString() };
    this.feePayments.set(key, record);
    return { month, amount, paidAt: record.paidAt };
  }
  async createNotification(n) {
    const record = { readAt: null, type: 'admin', title: '', ...n };
    this.notifications.set(record.id, record);
    return { ...record };
  }
  async listNotifications(accountId) {
    return [...this.notifications.values()]
      .filter((n) => n.accountId === accountId)
      .sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)))
      .map((n) => ({ ...n }));
  }
  async markNotificationsRead(accountId) {
    const now = new Date().toISOString();
    for (const n of this.notifications.values()) {
      if (n.accountId === accountId && !n.readAt) n.readAt = now;
    }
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
  async getAdmin() {
    return this.admin
      ? { mfaSecret: null, mfaEnabled: false, recoveryCodeHashes: [], ...this.admin }
      : null;
  }
  async createAdmin(admin) {
    if (this.admin) return null;
    this.admin = { mfaSecret: null, mfaEnabled: false, recoveryCodeHashes: [], ...admin };
    return { ...this.admin };
  }
  async updateAdminMfa({ mfaSecret, mfaEnabled, recoveryCodeHashes } = {}) {
    if (!this.admin) return null;
    if (mfaSecret !== undefined) this.admin.mfaSecret = mfaSecret;
    if (mfaEnabled !== undefined) this.admin.mfaEnabled = Boolean(mfaEnabled);
    if (recoveryCodeHashes !== undefined) this.admin.recoveryCodeHashes = [...recoveryCodeHashes];
    this.admin.updatedAt = new Date().toISOString();
    return this.getAdmin();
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
      const seats = w && w.data && w.data.seatLayout && Array.isArray(w.data.seatLayout.seats)
        ? w.data.seatLayout.seats.length
        : (w && w.data && w.data.settings ? Number(w.data.settings.totalSeats) || 0 : 0);
      return {
        planId: null, subscriptionStatus: 'active', ...a,
        studentCount: students.length,
        activeStudentCount: students.filter((st) => (st.membershipStatus || 'active') === 'active').length,
        seatCount: seats,
      };
    }).sort((x, y) => String(x.createdAt || '').localeCompare(String(y.createdAt || '')));
  }
  async deleteAccount(accountId) {
    if (!this.accounts.has(accountId)) return false;
    this.accounts.delete(accountId);
    this.workspaces.delete(accountId);
    for (const [k, v] of [...this.sessions]) if (v.accountId === accountId) this.sessions.delete(k);
    for (const [k, v] of [...this.studentSessions]) if (v.accountId === accountId) this.studentSessions.delete(k);
    for (const [k, v] of [...this.feePayments]) if (v.accountId === accountId) this.feePayments.delete(k);
    for (const [k, v] of [...this.notifications]) if (v.accountId === accountId) this.notifications.delete(k);
    for (const [k, v] of [...this.passwordResets]) if (v.accountId === accountId) this.passwordResets.delete(k);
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
      this.feePayments = new Map(raw.feePayments || []);
      this.notifications = new Map(raw.notifications || []);
      this.platformSettings = raw.platformSettings || null;
      this.auditLog = raw.auditLog || [];
      this.loginEvents = raw.loginEvents || [];
      this.passwordResets = new Map(raw.passwordResets || []);
    } catch { /* first run */ }
  }
  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({
      accounts: [...this.accounts], sessions: [...this.sessions],
      studentSessions: [...this.studentSessions], workspaces: [...this.workspaces],
      admin: this.admin, adminSessions: [...this.adminSessions],
      feePayments: [...this.feePayments], notifications: [...this.notifications],
      platformSettings: this.platformSettings, auditLog: this.auditLog,
      loginEvents: this.loginEvents, passwordResets: [...this.passwordResets],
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
  async updateAccountApproval(id, s) { const r = await super.updateAccountApproval(id, s); if (r) this.persist(); return r; }
  async updateMonthlyFee(id, amt) { const r = await super.updateMonthlyFee(id, amt); if (r) this.persist(); return r; }
  async setFeePayment(id, m, amt, paid) { const r = await super.setFeePayment(id, m, amt, paid); this.persist(); return r; }
  async createNotification(n) { const r = await super.createNotification(n); this.persist(); return r; }
  async markNotificationsRead(id) { await super.markNotificationsRead(id); this.persist(); }
  async updateAccountPlan(id, plan) { const r = await super.updateAccountPlan(id, plan); if (r) this.persist(); return r; }
  async setPlatformSettings(s) { const r = await super.setPlatformSettings(s); this.persist(); return r; }
  async createAudit(e) { const r = await super.createAudit(e); this.persist(); return r; }
  async createLoginEvent(e) { const r = await super.createLoginEvent(e); this.persist(); return r; }
  async createPasswordReset(r0) { const r = await super.createPasswordReset(r0); this.persist(); return r; }
  async usePasswordReset(t) { const r = await super.usePasswordReset(t); if (r) this.persist(); return r; }
  async deleteAccountSessions(id) { await super.deleteAccountSessions(id); this.persist(); }
  async updateAdminMfa(m) { const r = await super.updateAdminMfa(m); if (r) this.persist(); return r; }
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
        approval_status TEXT NOT NULL DEFAULT 'approved',
        monthly_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
        approval_updated_at TIMESTAMPTZ,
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
      -- Backward-compatible migration for databases created before admin
      -- approval / monthly owner fees existed. Existing rows get
      -- approval_status='approved' from the column default, so owners who
      -- registered before this feature are NOT locked out.
      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved';
      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS monthly_fee NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS approval_updated_at TIMESTAMPTZ;
      CREATE TABLE IF NOT EXISTS owner_fee_payments (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (account_id, month)
      );
      CREATE TABLE IF NOT EXISTS owner_notifications (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        message TEXT NOT NULL,
        month TEXT,
        amount NUMERIC(12,2),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        read_at TIMESTAMPTZ
      );
      -- v2 upgrade migrations (idempotent; safe on every boot / Neon).
      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS plan_id TEXT;
      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'active';
      ALTER TABLE admin_account ADD COLUMN IF NOT EXISTS mfa_secret TEXT;
      ALTER TABLE admin_account ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE admin_account ADD COLUMN IF NOT EXISTS recovery_code_hashes JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE owner_notifications ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'admin';
      ALTER TABLE owner_notifications ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS platform_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        actor_type TEXT NOT NULL DEFAULT '',
        actor_id TEXT,
        action TEXT NOT NULL,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS login_events (
        id TEXT PRIMARY KEY,
        actor_type TEXT NOT NULL DEFAULT '',
        account_id TEXT,
        identifier_masked TEXT NOT NULL DEFAULT '',
        success BOOLEAN NOT NULL DEFAULT false,
        reason TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS password_resets (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
  }
  rowToAccount(row) {
    if (!row) return null;
    return {
      id: row.id, libraryName: row.library_name, ownerName: row.owner_name,
      mobile: row.mobile, email: row.email, passwordHash: row.password_hash,
      approvalStatus: row.approval_status || 'approved',
      monthlyFee: Number(row.monthly_fee) || 0,
      planId: row.plan_id || null,
      subscriptionStatus: row.subscription_status || 'active',
      approvalUpdatedAt: row.approval_updated_at || null,
      createdAt: row.created_at,
    };
  }
  async createAccount(a) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO accounts (id, library_name, owner_name, mobile, email, password_hash, approval_status, monthly_fee, plan_id, subscription_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [a.id, a.libraryName, a.ownerName, a.mobile, a.email || null, a.passwordHash,
          a.approvalStatus || 'approved', Number(a.monthlyFee) || 0,
          a.planId || null, a.subscriptionStatus || 'active'],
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
    // Student Portal only lists admin-approved libraries.
    const { rows } = await this.pool.query(
      "SELECT id, library_name FROM accounts WHERE approval_status = 'approved' ORDER BY library_name ASC");
    return rows.map((r) => ({ id: r.id, libraryName: r.library_name }));
  }
  async updateAccountApproval(accountId, status) {
    const { rows } = await this.pool.query(
      'UPDATE accounts SET approval_status = $1, approval_updated_at = now() WHERE id = $2 RETURNING *',
      [status, accountId]);
    if (!rows[0]) return null;
    if (status !== 'approved') {
      await this.pool.query('DELETE FROM sessions WHERE account_id = $1', [accountId]);
      await this.pool.query('DELETE FROM student_sessions WHERE account_id = $1', [accountId]);
    }
    return this.rowToAccount(rows[0]);
  }
  async updateAccountPlan(accountId, { planId, subscriptionStatus, monthlyFee } = {}) {
    const { rows } = await this.pool.query(
      `UPDATE accounts SET
         plan_id = CASE WHEN $2::boolean THEN $3 ELSE plan_id END,
         subscription_status = CASE WHEN $4::boolean THEN $5 ELSE subscription_status END,
         monthly_fee = CASE WHEN $6::boolean THEN $7 ELSE monthly_fee END
       WHERE id = $1 RETURNING *`,
      [accountId,
        planId !== undefined, planId || null,
        subscriptionStatus !== undefined, subscriptionStatus || 'active',
        monthlyFee !== undefined && monthlyFee !== null, Number(monthlyFee) || 0]);
    return rows[0] ? this.rowToAccount(rows[0]) : null;
  }
  async listFeePayments(accountId) {
    const { rows } = accountId
      ? await this.pool.query(
        'SELECT account_id, month, amount, paid_at FROM owner_fee_payments WHERE account_id = $1 ORDER BY month ASC', [accountId])
      : await this.pool.query(
        'SELECT account_id, month, amount, paid_at FROM owner_fee_payments ORDER BY month ASC');
    return rows.map((r) => ({
      accountId: r.account_id, month: r.month, amount: Number(r.amount) || 0, paidAt: r.paid_at,
    }));
  }
  async getPlatformSettings() {
    const { rows } = await this.pool.query('SELECT data FROM platform_settings WHERE id = 1');
    return rows[0] ? rows[0].data : null;
  }
  async setPlatformSettings(settings) {
    const { rows } = await this.pool.query(
      `INSERT INTO platform_settings (id, data, updated_at) VALUES (1, $1::jsonb, now())
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()
       RETURNING data`,
      [JSON.stringify(settings)]);
    return rows[0].data;
  }
  async createAudit(entry) {
    const { rows } = await this.pool.query(
      `INSERT INTO audit_log (id, actor_type, actor_id, action, details)
       VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING *`,
      [entry.id, entry.actorType || '', entry.actorId || null, entry.action,
        JSON.stringify(entry.details || {})]);
    const r = rows[0];
    return { id: r.id, actorType: r.actor_type, actorId: r.actor_id, action: r.action, details: r.details, createdAt: r.created_at };
  }
  async listAudit(limit = 100) {
    const { rows } = await this.pool.query(
      'SELECT * FROM audit_log ORDER BY created_at DESC LIMIT $1',
      [Math.min(1000, Math.max(1, limit))]);
    return rows.map((r) => ({
      id: r.id, actorType: r.actor_type, actorId: r.actor_id, action: r.action,
      details: r.details, createdAt: r.created_at,
    }));
  }
  async createLoginEvent(event) {
    const { rows } = await this.pool.query(
      `INSERT INTO login_events (id, actor_type, account_id, identifier_masked, success, reason)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [event.id, event.actorType || '', event.accountId || null,
        event.identifierMasked || '', Boolean(event.success), event.reason || '']);
    const r = rows[0];
    return {
      id: r.id, actorType: r.actor_type, accountId: r.account_id,
      identifierMasked: r.identifier_masked, success: r.success, reason: r.reason, createdAt: r.created_at,
    };
  }
  async listLoginEvents(limit = 100) {
    const { rows } = await this.pool.query(
      'SELECT * FROM login_events ORDER BY created_at DESC LIMIT $1',
      [Math.min(1000, Math.max(1, limit))]);
    return rows.map((r) => ({
      id: r.id, actorType: r.actor_type, accountId: r.account_id,
      identifierMasked: r.identifier_masked, success: r.success, reason: r.reason, createdAt: r.created_at,
    }));
  }
  async createPasswordReset(record) {
    await this.pool.query(
      'INSERT INTO password_resets (token_hash, account_id, expires_at) VALUES ($1,$2,$3)',
      [record.tokenHash, record.accountId, record.expiresAt]);
    return { ...record, usedAt: null };
  }
  async getPasswordReset(tokenHash) {
    const { rows } = await this.pool.query(
      'SELECT token_hash, account_id, expires_at, used_at, created_at FROM password_resets WHERE token_hash = $1',
      [tokenHash]);
    return rows[0] ? {
      tokenHash: rows[0].token_hash, accountId: rows[0].account_id,
      expiresAt: rows[0].expires_at, usedAt: rows[0].used_at, createdAt: rows[0].created_at,
    } : null;
  }
  async usePasswordReset(tokenHash) {
    const { rows } = await this.pool.query(
      `UPDATE password_resets SET used_at = now()
       WHERE token_hash = $1 AND used_at IS NULL
       RETURNING token_hash, account_id, expires_at, used_at, created_at`,
      [tokenHash]);
    return rows[0] ? {
      tokenHash: rows[0].token_hash, accountId: rows[0].account_id,
      expiresAt: rows[0].expires_at, usedAt: rows[0].used_at, createdAt: rows[0].created_at,
    } : null;
  }
  async deleteAccountSessions(accountId) {
    await this.pool.query('DELETE FROM sessions WHERE account_id = $1', [accountId]);
  }
  async updateMonthlyFee(accountId, amount) {
    const { rows } = await this.pool.query(
      'UPDATE accounts SET monthly_fee = $1 WHERE id = $2 RETURNING *', [amount, accountId]);
    return rows[0] ? this.rowToAccount(rows[0]) : null;
  }
  async getFeePayment(accountId, month) {
    const { rows } = await this.pool.query(
      'SELECT month, amount, paid_at FROM owner_fee_payments WHERE account_id = $1 AND month = $2',
      [accountId, month]);
    return rows[0] ? { month: rows[0].month, amount: Number(rows[0].amount) || 0, paidAt: rows[0].paid_at } : null;
  }
  async setFeePayment(accountId, month, amount, paid) {
    if (!paid) {
      await this.pool.query('DELETE FROM owner_fee_payments WHERE account_id = $1 AND month = $2', [accountId, month]);
      return null;
    }
    const { rows } = await this.pool.query(
      `INSERT INTO owner_fee_payments (account_id, month, amount, paid_at) VALUES ($1,$2,$3,now())
       ON CONFLICT (account_id, month) DO UPDATE SET amount = EXCLUDED.amount, paid_at = now()
       RETURNING month, amount, paid_at`,
      [accountId, month, amount]);
    return { month: rows[0].month, amount: Number(rows[0].amount) || 0, paidAt: rows[0].paid_at };
  }
  rowToNotification(r) {
    return {
      id: r.id, accountId: r.account_id, message: r.message, month: r.month,
      type: r.type || 'admin', title: r.title || '',
      amount: r.amount == null ? null : Number(r.amount), createdAt: r.created_at, readAt: r.read_at,
    };
  }
  async createNotification(n) {
    const { rows } = await this.pool.query(
      `INSERT INTO owner_notifications (id, account_id, message, month, amount, type, title)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [n.id, n.accountId, n.message, n.month || null, n.amount == null ? null : n.amount,
        n.type || 'admin', n.title || '']);
    return this.rowToNotification(rows[0]);
  }
  async listNotifications(accountId) {
    const { rows } = await this.pool.query(
      'SELECT * FROM owner_notifications WHERE account_id = $1 ORDER BY created_at DESC LIMIT 50', [accountId]);
    return rows.map((r) => this.rowToNotification(r));
  }
  async markNotificationsRead(accountId) {
    await this.pool.query(
      'UPDATE owner_notifications SET read_at = now() WHERE account_id = $1 AND read_at IS NULL', [accountId]);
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
  rowToAdmin(r) {
    return r ? {
      passwordHash: r.password_hash, createdAt: r.created_at, updatedAt: r.updated_at,
      mfaSecret: r.mfa_secret || null, mfaEnabled: Boolean(r.mfa_enabled),
      recoveryCodeHashes: Array.isArray(r.recovery_code_hashes) ? r.recovery_code_hashes : [],
    } : null;
  }
  async getAdmin() {
    const { rows } = await this.pool.query('SELECT * FROM admin_account WHERE id = 1');
    return this.rowToAdmin(rows[0]);
  }
  async createAdmin(admin) {
    const { rows } = await this.pool.query(
      `INSERT INTO admin_account (id, password_hash) VALUES (1, $1)
       ON CONFLICT (id) DO NOTHING RETURNING *`,
      [admin.passwordHash],
    );
    return this.rowToAdmin(rows[0]);
  }
  async updateAdminMfa({ mfaSecret, mfaEnabled, recoveryCodeHashes } = {}) {
    const { rows } = await this.pool.query(
      `UPDATE admin_account SET
         mfa_secret = CASE WHEN $1::boolean THEN $2 ELSE mfa_secret END,
         mfa_enabled = CASE WHEN $3::boolean THEN $4 ELSE mfa_enabled END,
         recovery_code_hashes = CASE WHEN $5::boolean THEN $6::jsonb ELSE recovery_code_hashes END,
         updated_at = now()
       WHERE id = 1 RETURNING *`,
      [mfaSecret !== undefined, mfaSecret || null,
        mfaEnabled !== undefined, Boolean(mfaEnabled),
        recoveryCodeHashes !== undefined, JSON.stringify(recoveryCodeHashes || [])]);
    return this.rowToAdmin(rows[0]);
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
             THEN jsonb_array_length(w.data -> 'students') ELSE 0 END AS student_count,
        CASE WHEN jsonb_typeof(w.data -> 'seatLayout' -> 'seats') = 'array'
             THEN jsonb_array_length(w.data -> 'seatLayout' -> 'seats')
             WHEN (w.data -> 'settings' ->> 'totalSeats') ~ '^[0-9]+$'
             THEN (w.data -> 'settings' ->> 'totalSeats')::int
             ELSE 0 END AS seat_count
      FROM accounts a LEFT JOIN workspaces w ON w.account_id = a.id
      ORDER BY a.created_at ASC`);
    return rows.map((r) => ({
      ...this.rowToAccount(r),
      studentCount: Number(r.student_count) || 0,
      seatCount: Number(r.seat_count) || 0,
    }));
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
