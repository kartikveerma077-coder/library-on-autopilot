'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  normaliseIdentifier, isValidIdentifier, hashPassword, verifyPassword,
  newSessionToken, hashToken, newId, safeEqualString, maskEmail, maskIdentifier,
  generateTotpSecret, verifyTotp, otpauthUri, generateRecoveryCodes,
  hashRecoveryCode, findRecoveryCodeIndex,
} = require('./security');
const {
  defaultWorkspace, sanitiseWorkspace, computeFeeReminders, computeAnalytics,
  sanitiseWhatsappSchedule, normalizeWhatsappPhone, buildWhatsappQueue,
  whatsappQueueStats,
} = require('./workspace');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
};
const OWNER_COOKIE = 'loa_session';
const STUDENT_COOKIE = 'loa_student_session';
const ADMIN_COOKIE = 'loa_admin_session';
const DEV_ADMIN_SETUP_CODE = 'dev-admin-setup'; // local dev only, never in production
const MAX_BODY = 2 * 1024 * 1024;

function createApp({ db, env = process.env } = {}) {
  if (!db) throw new Error('createApp requires a db adapter');
  const authAttempts = new Map(); // ip+identifier -> {count, resetAt}

  function securityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; connect-src 'self'; base-uri 'self'; form-action 'self'");
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
  }

  function sendJson(res, status, body, extraHeaders = {}) {
    securityHeaders(res);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders });
    res.end(JSON.stringify(body));
  }
  function fail(res, status, message) { sendJson(res, status, { error: message }); }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) { reject(Object.assign(new Error('Request body too large.'), { status: 413 })); req.destroy(); return; }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  function parseCookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
    return out;
  }

  function cookieHeader(req, name, value, maxAgeSeconds) {
    const secure = env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https';
    const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
    if (secure) parts.push('Secure');
    return parts.join('; ');
  }

  function rateLimited(req, key) {
    const now = Date.now();
    const id = `${req.socket.remoteAddress || 'unknown'}|${key}`;
    const entry = authAttempts.get(id);
    if (!entry || entry.resetAt < now) {
      authAttempts.set(id, { count: 1, resetAt: now + 15 * 60 * 1000 });
      return false;
    }
    entry.count += 1;
    return entry.count > 30; // 30 auth attempts per 15 minutes per IP+identifier
  }

  async function requireOwner(req, res) {
    const token = parseCookies(req)[OWNER_COOKIE];
    if (!token) { fail(res, 401, 'Sign in required.'); return null; }
    const session = await db.getSession(hashToken(token));
    if (!session || new Date(session.expiresAt).getTime() < Date.now()) {
      fail(res, 401, 'Session expired. Please sign in again.');
      return null;
    }
    const account = await db.getAccountById(session.accountId);
    if (!account) { fail(res, 401, 'Session expired. Please sign in again.'); return null; }
    if (!isApproved(account)) {
      fail(res, 403, approvalMessage(account));
      return null;
    }
    return account;
  }

  // Accounts registered before admin approval existed have no status and
  // count as approved, so existing owners are never locked out.
  function approvalStatusOf(a) {
    return ['pending', 'approved', 'rejected', 'suspended'].includes(a && a.approvalStatus)
      ? a.approvalStatus : 'approved';
  }
  function isApproved(a) { return approvalStatusOf(a) === 'approved'; }
  function approvalMessage(a) {
    const status = approvalStatusOf(a);
    if (status === 'rejected') return 'Your account was not approved by the admin. Please contact the admin.';
    if (status === 'suspended') return 'Your library account is suspended by the admin. Please contact the admin.';
    return 'Your account is waiting for admin approval. You can sign in after the admin approves your library.';
  }

  /* Audit + login events: identifiers are masked, secrets never logged.
     Logging must never break the request it describes. */
  async function audit(action, actorType, actorId, details = {}) {
    try {
      if (db.createAudit) {
        await db.createAudit({ id: newId(), action, actorType, actorId: actorId || null, details });
      }
    } catch { /* audit is best-effort */ }
  }
  async function loginEvent(actorType, identifier, success, reason = '', accountId = null) {
    try {
      if (db.createLoginEvent) {
        await db.createLoginEvent({
          id: newId(), actorType, accountId,
          identifierMasked: maskIdentifier(identifier), success, reason,
        });
      }
    } catch { /* best-effort */ }
  }

  /* Platform settings (admin-managed): branding, plans, non-secret
     integration config/templates. Secret-looking keys are stripped. */
  function defaultPlatformSettings() {
    return {
      branding: {
        platformName: 'Library On Autopilot', logoUrl: '',
        primaryColor: '#4f46e5', secondaryColor: '#0ea5e9',
        supportEmail: '', supportPhone: '',
      },
      plans: [],
      integrations: {
        whatsapp: { enabled: false, senderName: '', defaultTemplate: '' },
        razorpay: { enabled: false, displayName: '' },
        email: { enabled: false, fromName: '' },
        customDomain: '',
      },
      templates: { whatsapp: [], email: [] },
    };
  }
  const SECRET_KEY = /(secret|token|password|passwd|api[-_]?key|access[-_]?key|private|credential|authorization)/i;
  function stripSecrets(value, depth = 0) {
    if (depth > 4 || value === null || typeof value !== 'object') {
      return typeof value === 'string' ? value.slice(0, 2000) : value;
    }
    if (Array.isArray(value)) return value.slice(0, 100).map((v) => stripSecrets(v, depth + 1));
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 50)) {
      if (SECRET_KEY.test(k)) continue;
      out[k.slice(0, 60)] = stripSecrets(v, depth + 1);
    }
    return out;
  }
  function sanitisePlan(raw) {
    const plan = (raw && typeof raw === 'object') ? raw : {};
    const name = typeof plan.name === 'string' ? plan.name.trim().slice(0, 80) : '';
    if (!name) return null;
    const monthlyFee = Number(plan.monthlyFee);
    const id = (typeof plan.id === 'string' && plan.id.trim()
      ? plan.id.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-')
      : name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')) || newId();
    return {
      id,
      name,
      monthlyFee: Number.isFinite(monthlyFee) ? Math.max(0, Math.round(monthlyFee * 100) / 100) : 0,
      maxSeats: Number.isFinite(Number(plan.maxSeats)) && Number(plan.maxSeats) > 0
        ? Math.round(Number(plan.maxSeats)) : null,
      maxStudents: Number.isFinite(Number(plan.maxStudents)) && Number(plan.maxStudents) > 0
        ? Math.round(Number(plan.maxStudents)) : null,
      features: Array.isArray(plan.features)
        ? plan.features.slice(0, 30).map((f) => String(f).slice(0, 200)) : [],
      active: plan.active !== false,
    };
  }
  function sanitisePlatformSettings(input, existing) {
    const base = existing || defaultPlatformSettings();
    const src = stripSecrets((input && typeof input === 'object') ? input : {});
    const branding = { ...base.branding, ...((src.branding && typeof src.branding === 'object') ? src.branding : {}) };
    for (const key of Object.keys(branding)) {
      branding[key] = typeof branding[key] === 'string' ? branding[key].slice(0, 500) : '';
    }
    const integrations = {
      whatsapp: { ...base.integrations.whatsapp, ...((src.integrations || {}).whatsapp || {}) },
      razorpay: { ...base.integrations.razorpay, ...((src.integrations || {}).razorpay || {}) },
      email: { ...base.integrations.email, ...((src.integrations || {}).email || {}) },
      customDomain: typeof (src.integrations || {}).customDomain === 'string'
        ? src.integrations.customDomain.slice(0, 253) : base.integrations.customDomain,
    };
    const templates = {
      whatsapp: Array.isArray((src.templates || {}).whatsapp)
        ? src.templates.whatsapp.slice(0, 50) : base.templates.whatsapp,
      email: Array.isArray((src.templates || {}).email)
        ? src.templates.email.slice(0, 50) : base.templates.email,
    };
    const plans = Array.isArray(src.plans)
      ? src.plans.map(sanitisePlan).filter(Boolean).slice(0, 50) : base.plans;
    return { branding, plans, integrations, templates };
  }
  async function getPlatformSettings() {
    const stored = db.getPlatformSettings ? await db.getPlatformSettings() : null;
    return sanitisePlatformSettings(stored || {}, defaultPlatformSettings());
  }

  /* Integration status: env presence only, values never exposed. A
     configured integration is 'configured-unverified', never claimed live
     until a real provider call succeeds. */
  function integrationStatus() {
    const has = (name) => Boolean(typeof env[name] === 'string' && env[name].trim());
    const entry = (configured, requiredEnv) => ({
      configured,
      live: false,
      status: configured ? 'configured-unverified' : 'not-configured',
      requiredEnv,
    });
    return {
      whatsapp: {
        ...entry(has('WHATSAPP_ACCESS_TOKEN') && has('WHATSAPP_PHONE_NUMBER_ID'),
          ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']),
        // Automatic reminders additionally need the cron secret; values
        // themselves are never exposed, only presence.
        cronConfigured: has('CRON_SECRET'),
        templateConfigured: has('WHATSAPP_TEMPLATE_NAME'),
      },
      razorpay: entry(has('RAZORPAY_KEY_ID') && has('RAZORPAY_KEY_SECRET'),
        ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET']),
      email: entry(has('RESEND_API_KEY') && has('EMAIL_FROM'),
        ['RESEND_API_KEY', 'EMAIL_FROM']),
      customDomain: entry(has('CUSTOM_DOMAIN'), ['CUSTOM_DOMAIN']),
    };
  }
  function integrationNotConfigured(res, name, status) {
    return sendJson(res, 503, {
      error: `${name} is not configured on the server yet. Add ${status.requiredEnv.join(' and ')} in the server environment. Nothing was sent or simulated.`,
      code: 'INTEGRATION_NOT_CONFIGURED',
      integration: name.toLowerCase(),
      configured: false,
      requiredEnv: status.requiredEnv,
    });
  }

  // Load a tenant workspace migrated to schema v2. Legacy data is migrated
  // (and persisted once) without conflict validation so old data always
  // loads; the owner's next PUT re-validates conflicts.
  async function loadWorkspace(account) {
    let workspace = await db.getWorkspace(account.id);
    if (!workspace) {
      workspace = await db.saveWorkspace(account.id, defaultWorkspace(account));
      return workspace;
    }
    const wa = workspace.data && workspace.data.whatsapp;
    if (!workspace.data || workspace.data.schemaVersion !== 2
      || !wa || !wa.schedule || !Array.isArray(wa.queue)) {
      // Legacy workspace, or one stored before WhatsApp schedule/queue
      // existed: migrate once so defaults are present everywhere.
      const migrated = sanitiseWorkspace(workspace.data || {}, account, { validateConflicts: false });
      workspace = await db.saveWorkspace(account.id, migrated);
    }
    return workspace;
  }
  async function requireStudent(req, res) {
    const token = parseCookies(req)[STUDENT_COOKIE];
    if (!token) { fail(res, 401, 'Student sign in required.'); return null; }
    const session = await db.getStudentSession(hashToken(token));
    if (!session || new Date(session.expiresAt).getTime() < Date.now()) {
      fail(res, 401, 'Session expired. Please sign in again.');
      return null;
    }
    const account = await db.getAccountById(session.accountId);
    if (!account || !isApproved(account)) {
      fail(res, 403, account ? approvalMessage(account) : 'Student record not found. Please contact your library.');
      return null;
    }
    const workspace = await loadWorkspace(account);
    const student = (workspace.data.students || []).find(
      (st) => String(st.studentId).toUpperCase() === String(session.studentId).toUpperCase());
    if (!student) { fail(res, 401, 'Student record not found. Please contact your library.'); return null; }
    if ((student.membershipStatus || 'active') !== 'active') {
      fail(res, 403, 'Your membership is not active. Please contact your library.');
      return null;
    }
    return { account, workspace, student };
  }
  function currentMonth() { return new Date().toISOString().slice(0, 7); } // 'YYYY-MM'
  function validMonth(v) {
    return typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : null;
  }
  async function ownerFeeStatus(account, month) {
    const monthlyFee = Number(account.monthlyFee) || 0;
    const payment = await db.getFeePayment(account.id, month);
    return {
      monthlyFee,
      month,
      feePaid: Boolean(payment),
      feeDue: monthlyFee > 0 && !payment,
      feePaidAt: payment ? payment.paidAt : null,
      feePaidAmount: payment ? payment.amount : null,
    };
  }

  // Owner email/Gmail is never included in any non-admin response.
  function publicAccount(a) {
    return {
      id: a.id, libraryName: a.libraryName, ownerName: a.ownerName, mobile: a.mobile,
      approvalStatus: approvalStatusOf(a),
      planId: a.planId || null,
      subscriptionStatus: a.subscriptionStatus || 'active',
      monthlyFee: Number(a.monthlyFee) || 0,
    };
  }

  async function startOwnerSession(req, res, account, keepSignedIn) {
    const token = newSessionToken();
    const days = keepSignedIn ? 30 : 7;
    await db.createSession({
      tokenHash: hashToken(token), accountId: account.id,
      expiresAt: new Date(Date.now() + days * 24 * 3600 * 1000).toISOString(),
    });
    return cookieHeader(req, OWNER_COOKIE, token, days * 24 * 3600);
  }

  /* ---------------- Admin ----------------
     One admin password for the whole site, set up once with a one-time
     setup code from ADMIN_SETUP_CODE. In production the code must be set
     and strong (>= 16 chars) before setup is allowed at all; the dev-only
     default works only outside production. */
  function adminSetupCode() {
    const configured = typeof env.ADMIN_SETUP_CODE === 'string' ? env.ADMIN_SETUP_CODE.trim() : '';
    if (env.NODE_ENV === 'production') {
      if (!configured || configured.length < 16 || configured === DEV_ADMIN_SETUP_CODE) return null;
      return configured;
    }
    return configured || DEV_ADMIN_SETUP_CODE;
  }

  async function startAdminSession(req, accountDays = 7) {
    const token = newSessionToken();
    await db.createAdminSession({
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + accountDays * 24 * 3600 * 1000).toISOString(),
    });
    return cookieHeader(req, ADMIN_COOKIE, token, accountDays * 24 * 3600);
  }

  async function requireAdmin(req, res) {
    const token = parseCookies(req)[ADMIN_COOKIE];
    if (!token) { fail(res, 401, 'Admin sign in required.'); return null; }
    const session = await db.getAdminSession(hashToken(token));
    if (!session || new Date(session.expiresAt).getTime() < Date.now()) {
      fail(res, 401, 'Admin session expired. Please sign in again.');
      return null;
    }
    return { tokenHash: hashToken(token) };
  }

  async function handleAdminSetup(req, res) {
    const body = await readBody(req);
    if (rateLimited(req, 'admin-setup')) return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    if (await db.getAdmin()) return fail(res, 409, 'Admin is already set up. Use Admin Login.');
    const expected = adminSetupCode();
    if (!expected) {
      return fail(res, 503, 'Admin setup is not enabled. Set a strong ADMIN_SETUP_CODE (16+ characters) in the server environment first.');
    }
    const setupCode = typeof body.setupCode === 'string' ? body.setupCode.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirm = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    if (!safeEqualString(setupCode, expected)) return fail(res, 401, 'Setup code is incorrect.');
    if (password.length < 8) return fail(res, 400, 'Admin password must be at least 8 characters.');
    if (confirm && confirm !== password) return fail(res, 400, 'Passwords do not match.');
    const created = await db.createAdmin({
      passwordHash: await hashPassword(password),
      createdAt: new Date().toISOString(),
    });
    if (!created) return fail(res, 409, 'Admin is already set up. Use Admin Login.');
    await audit('admin.setup', 'admin', null, {});
    await loginEvent('admin', 'admin', true, 'setup');
    const cookie = await startAdminSession(req);
    return sendJson(res, 201, { ok: true, admin: true }, { 'Set-Cookie': cookie });
  }

  async function handleAdminSignin(req, res) {
    const body = await readBody(req);
    if (rateLimited(req, 'admin-signin')) return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    const password = typeof body.password === 'string' ? body.password : '';
    const admin = await db.getAdmin();
    if (!admin) return fail(res, 409, 'Admin is not set up yet. Complete Admin Setup first.');
    if (!password || !(await verifyPassword(password, admin.passwordHash))) {
      await loginEvent('admin', 'admin', false, 'bad-password');
      return fail(res, 401, 'Admin password is incorrect.');
    }
    if (admin.mfaEnabled) {
      const code = typeof body.totp === 'string' ? body.totp
        : (typeof body.code === 'string' ? body.code : '');
      const recovery = typeof body.recoveryCode === 'string' ? body.recoveryCode : '';
      let mfaOk = false;
      if (code && admin.mfaSecret && verifyTotp(admin.mfaSecret, code)) {
        mfaOk = true;
      } else if (recovery) {
        const idx = findRecoveryCodeIndex(recovery, admin.recoveryCodeHashes || []);
        if (idx >= 0) {
          const remaining = [...(admin.recoveryCodeHashes || [])];
          remaining.splice(idx, 1); // one-time use
          await db.updateAdminMfa({ recoveryCodeHashes: remaining });
          mfaOk = true;
        }
      }
      if (!mfaOk) {
        await loginEvent('admin', 'admin', false, code || recovery ? 'bad-mfa-code' : 'mfa-required');
        return sendJson(res, 401, {
          error: code || recovery
            ? 'The authenticator / recovery code is incorrect.'
            : 'Enter the 6-digit code from your authenticator app.',
          mfaRequired: true,
        });
      }
    }
    await loginEvent('admin', 'admin', true, '');
    await audit('admin.signin', 'admin', null, {});
    const cookie = await startAdminSession(req);
    return sendJson(res, 200, { ok: true, admin: true, mfaEnabled: Boolean(admin.mfaEnabled) }, { 'Set-Cookie': cookie });
  }

  async function handleAdminLibraries(req, res, url) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    let rows = await db.listAccountsForAdmin();
    if (q) {
      rows = rows.filter((a) => [a.libraryName, a.ownerName, a.mobile]
        .some((v) => String(v || '').toLowerCase().includes(q)));
    }
    const month = currentMonth();
    const libraries = [];
    for (const a of rows) {
      const fee = await ownerFeeStatus(a, month);
      const notifications = await db.listNotifications(a.id);
      const last = notifications[0] || null;
      let seatCount = a.seatCount || 0;
      let activeStudentCount = a.activeStudentCount;
      if (!seatCount || activeStudentCount === undefined) {
        const ws = await db.getWorkspace(a.id);
        const data = ws && ws.data ? ws.data : {};
        seatCount = (data.seatLayout && Array.isArray(data.seatLayout.seats))
          ? data.seatLayout.seats.length
          : (Number(data.settings && data.settings.totalSeats) || 0);
        const students = Array.isArray(data.students) ? data.students : [];
        activeStudentCount = students.filter(
          (st) => (st.membershipStatus || 'active') === 'active').length;
      }
      libraries.push({
        id: a.id,
        libraryName: a.libraryName,
        ownerName: a.ownerName,
        mobile: a.mobile,
        emailMasked: maskEmail(a.email),
        studentCount: a.studentCount || 0,
        activeStudentCount: activeStudentCount || 0,
        seatCount,
        planId: a.planId || null,
        subscriptionStatus: a.subscriptionStatus || 'active',
        createdAt: a.createdAt || null,
        approvalStatus: approvalStatusOf(a),
        monthlyFee: fee.monthlyFee,
        currentMonth: month,
        feeDue: fee.feeDue,
        feePaid: fee.feePaid,
        feePaidAt: fee.feePaidAt,
        lastNotification: last
          ? { message: last.message, month: last.month, amount: last.amount, createdAt: last.createdAt, readAt: last.readAt }
          : null,
        notificationCount: notifications.length,
      });
    }
    return sendJson(res, 200, {
      libraries,
      currentMonth: month,
      pendingCount: libraries.filter((l) => l.approvalStatus === 'pending').length,
      suspendedCount: libraries.filter((l) => l.approvalStatus === 'suspended').length,
    });
  }

  async function handleAdminLibraryAction(req, res, accountId, action) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const account = await db.getAccountById(accountId);
    if (!account) return fail(res, 404, 'Library not found.');
    const body = await readBody(req);

    if (action === 'suspend' || action === 'reactivate') {
      const status = action === 'suspend' ? 'suspended' : 'approved';
      const updated = await db.updateAccountApproval(accountId, status);
      await audit(`admin.library.${action}`, 'admin', accountId, { libraryName: account.libraryName });
      return sendJson(res, 200, { ok: true, approvalStatus: approvalStatusOf(updated) });
    }
    if (action === 'plan') {
      const settings = await getPlatformSettings();
      const planId = typeof body.planId === 'string' ? body.planId : null;
      const plan = planId ? settings.plans.find((pl) => pl.id === planId) : null;
      if (planId && !plan) return fail(res, 404, 'Plan not found. Create the plan first.');
      const subscriptionStatus = ['trial', 'active', 'past_due', 'suspended', 'cancelled', 'none']
        .includes(body.subscriptionStatus) ? body.subscriptionStatus : 'active';
      const monthlyFee = body.monthlyFee !== undefined && Number.isFinite(Number(body.monthlyFee))
        ? Math.max(0, Number(body.monthlyFee))
        : (plan ? plan.monthlyFee : undefined);
      const updated = await db.updateAccountPlan(accountId, { planId, subscriptionStatus, monthlyFee });
      await audit('admin.library.plan', 'admin', accountId,
        { planId, subscriptionStatus, monthlyFee: monthlyFee ?? null });
      return sendJson(res, 200, {
        ok: true, planId: updated.planId || null,
        subscriptionStatus: updated.subscriptionStatus || 'active',
        monthlyFee: Number(updated.monthlyFee) || 0,
      });
    }
    if (action === 'approve' || action === 'reject') {
      // Reject keeps the account record (status 'rejected') instead of
      // deleting it: login is blocked, sessions are killed by the adapter,
      // the library leaves the Student Portal list, and the admin can still
      // Approve later or Remove permanently.
      const status = action === 'approve' ? 'approved' : 'rejected';
      const updated = await db.updateAccountApproval(accountId, status);
      await audit(`admin.library.${action}`, 'admin', accountId, { libraryName: account.libraryName });
      return sendJson(res, 200, { ok: true, approvalStatus: approvalStatusOf(updated) });
    }
    if (action === 'monthly-fee') {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) {
        return fail(res, 400, 'Enter a valid monthly fee amount (0 or more).');
      }
      const updated = await db.updateMonthlyFee(accountId, Math.round(amount * 100) / 100);
      await audit('admin.library.monthly-fee', 'admin', accountId, { amount: updated.monthlyFee });
      const fee = await ownerFeeStatus(updated, currentMonth());
      return sendJson(res, 200, { ok: true, ...fee });
    }
    if (action === 'fee-paid') {
      const month = validMonth(body.month) || currentMonth();
      const paid = body.paid !== false;
      const amount = Number.isFinite(Number(body.amount)) && body.amount !== undefined
        ? Number(body.amount) : (Number(account.monthlyFee) || 0);
      await db.setFeePayment(accountId, month, amount, paid);
      await audit('admin.library.fee-paid', 'admin', accountId, { month, amount, paid });
      const fee = await ownerFeeStatus(account, month);
      return sendJson(res, 200, { ok: true, ...fee });
    }
    if (action === 'notify') {
      const month = validMonth(body.month) || currentMonth();
      const fee = await ownerFeeStatus(account, month);
      const amount = fee.monthlyFee;
      const custom = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : '';
      const message = custom || (amount > 0
        ? `Namaste ${account.ownerName}, aapki library "${account.libraryName}" ki monthly fee ₹${amount} (${month}) due hai. Kripya jald jama kar dein. — Admin, Library On Autopilot`
        : `Namaste ${account.ownerName}, aapki library "${account.libraryName}" ke baare mein admin ka message hai. — Admin, Library On Autopilot`);
      const notification = await db.createNotification({
        id: newId(), accountId, message, month, amount: amount || null,
        type: 'fee-reminder', title: 'Monthly fee reminder',
        createdAt: new Date().toISOString(),
      });
      await audit('admin.library.notify', 'admin', accountId, { month, amount });
      return sendJson(res, 201, {
        ok: true,
        notification: {
          id: notification.id, message: notification.message, month: notification.month,
          amount: notification.amount, createdAt: notification.createdAt,
        },
        ...fee,
      });
    }
    return fail(res, 404, 'Not found.');
  }

  async function handleSignup(req, res) {
    const body = await readBody(req);
    const libraryName = typeof body.libraryName === 'string' ? body.libraryName.trim().slice(0, 120) : '';
    const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim().slice(0, 120) : '';
    const mobile = normaliseIdentifier(body.mobile || '');
    const emailRaw = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirm = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (rateLimited(req, mobile || emailRaw)) return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    if (!libraryName) return fail(res, 400, 'Library Name is required.');
    if (!ownerName) return fail(res, 400, 'Owner Name is required.');
    if (!/^\d{10,15}$/.test(mobile)) return fail(res, 400, 'Enter a valid Mobile Number.');
    if (emailRaw && !isValidIdentifier(emailRaw)) return fail(res, 400, 'Enter a valid Email, or leave it blank.');
    if (password.length < 6) return fail(res, 400, 'Password must be at least 6 characters.');
    if (confirm && confirm !== password) return fail(res, 400, 'Passwords do not match.');

    const account = {
      id: newId(), libraryName, ownerName, mobile,
      email: emailRaw || null,
      passwordHash: await hashPassword(password),
      // New owners cannot log in until the admin approves them. Owners who
      // registered before this feature default to 'approved' in storage.
      approvalStatus: 'pending',
      monthlyFee: 0,
      createdAt: new Date().toISOString(),
    };
    let created;
    try {
      created = await db.createAccount(account);
    } catch (err) {
      if (err.code === 'DUPLICATE') return fail(res, 409, err.message);
      throw err;
    }
    await db.saveWorkspace(created.id, defaultWorkspace(created));
    await audit('owner.signup', 'owner', created.id, { libraryName });
    await loginEvent('owner', mobile, false, 'signup-pending-approval', created.id);
    // No session is started: the owner must wait for admin approval.
    return sendJson(res, 201, {
      pending: true,
      approvalStatus: 'pending',
      message: 'Account created. Admin approval ke baad aap sign in kar sakenge. (You can sign in after the admin approves your library.)',
      account: publicAccount(created),
    });
  }

  async function handleSignin(req, res) {
    const body = await readBody(req);
    const identifier = normaliseIdentifier(body.identifier || '');
    const password = typeof body.password === 'string' ? body.password : '';
    if (rateLimited(req, identifier)) return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    if (!isValidIdentifier(identifier) || !password) return fail(res, 400, 'Enter your Mobile Number or Email and Password.');

    const account = identifier.includes('@')
      ? await db.getAccountByEmail(identifier)
      : await db.getAccountByMobile(identifier);
    // Same message either way so accounts cannot be enumerated.
    if (!account || !(await verifyPassword(password, account.passwordHash))) {
      await loginEvent('owner', identifier, false, 'bad-credentials', account ? account.id : null);
      return fail(res, 401, 'Mobile/Email or Password is incorrect.');
    }
    // Approval status is only revealed after the correct password.
    if (!isApproved(account)) {
      await loginEvent('owner', identifier, false, `blocked-${approvalStatusOf(account)}`, account.id);
      return fail(res, 403, approvalMessage(account));
    }
    await loginEvent('owner', identifier, true, '', account.id);
    const cookie = await startOwnerSession(req, res, account, Boolean(body.keepSignedIn));
    return sendJson(res, 200, { account: publicAccount(account) }, { 'Set-Cookie': cookie });
  }

  async function handleStudentSignin(req, res) {
    const body = await readBody(req);
    const libraryId = typeof body.libraryId === 'string' ? body.libraryId.trim() : '';
    const studentId = typeof body.studentId === 'string' ? body.studentId.trim().toUpperCase() : '';
    const mobile = normaliseIdentifier(body.mobile || '');
    if (rateLimited(req, `student|${libraryId}|${studentId}`)) {
      return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    }
    if (!libraryId || !studentId || !mobile) {
      return fail(res, 400, 'Select your Library and enter your Student ID and Registered Mobile Number.');
    }
    const account = await db.getAccountById(libraryId);
    const workspace = account && isApproved(account) ? await loadWorkspace(account) : null;
    const student = workspace
      ? (workspace.data.students || []).find(
          (s) => String(s.studentId).toUpperCase() === studentId
            && normaliseIdentifier(s.phone || '') === mobile
            && (s.membershipStatus || 'active') === 'active')
      : null;
    if (!account || !isApproved(account) || !student) {
      await loginEvent('student', mobile, false, 'bad-credentials', account ? account.id : null);
      return fail(res, 401, 'Library, Student ID or Mobile Number does not match our records.');
    }
    await loginEvent('student', mobile, true, '', account.id);
    const token = newSessionToken();
    const days = 7;
    await db.createStudentSession({
      tokenHash: hashToken(token), accountId: account.id, studentId: student.studentId,
      expiresAt: new Date(Date.now() + days * 24 * 3600 * 1000).toISOString(),
    });
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(req, STUDENT_COOKIE, token, days * 24 * 3600) });
  }

  async function handleStudentMe(req, res) {
    const ctx = await requireStudent(req, res);
    if (!ctx) return;
    const { account, workspace, student } = ctx;
    const data = workspace.data;
    const settings = data.settings || {};
    const attendance = (data.attendance || [])
      .filter((a) => a.studentId === student.studentId)
      .sort((a, b) => b.date.localeCompare(a.date));
    const payments = (data.payments || [])
      .filter((pay) => pay.studentId === student.studentId)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const reminder = computeFeeReminders(data)
      .find((r) => r.studentId === student.studentId) || null;
    const dueAmount = Math.max(0, (student.fee || 0) - (student.paidAmount || 0));
    const broadcasts = (data.broadcasts || []).filter((b) => {
      if (b.status && b.status !== 'sent') return false;
      if (b.audience === 'custom') return (b.recipientIds || []).includes(student.studentId);
      if (b.audience === 'due') return dueAmount > 0;
      if (b.audience === 'paid') return dueAmount <= 0;
      if (b.audience === 'inactive') return false;
      return true; // all / active
    }).map((b) => ({
      id: b.id, title: b.title || '', message: b.message, type: b.type || 'announcement',
      createdAt: b.createdAt || b.date || null,
    }));
    const notifications = (data.notifications || [])
      .filter((n) => !n.studentId || n.studentId === student.studentId)
      .map((n) => ({
        id: n.id, type: n.type, title: n.title, message: n.message,
        createdAt: n.createdAt, readAt: n.readAt,
      }));
    const conversations = (data.conversations || [])
      .filter((c) => c.studentId === student.studentId);
    // Only this student's own data leaves the server.
    return sendJson(res, 200, {
      libraryName: settings.libraryName || account.libraryName,
      currency: settings.currency || '₹',
      branding: {
        libraryName: settings.libraryName || account.libraryName,
        logoUrl: settings.logoUrl || '', coverUrl: settings.coverUrl || '',
        address: settings.address || '', contact: settings.contact || '',
        contactPhone: settings.contactPhone || '',
        primaryColor: settings.primaryColor || '', secondaryColor: settings.secondaryColor || '',
        rules: settings.rules || '', timings: settings.timings || '',
        seatColors: settings.seatColors || null,
      },
      student: {
        studentId: student.studentId, name: student.name,
        gender: ['boy', 'girl'].includes(student.gender) ? student.gender : 'unknown',
        phone: student.phone || '', email: student.email || '',
        dob: student.dob || '', address: student.address || '',
        seat: student.seat, seatId: student.seatId || null,
        shift: student.shift, shiftId: student.shiftId || null,
        fee: student.fee, paidAmount: student.paidAmount,
        securityDeposit: student.securityDeposit || 0,
        dueAmount,
        lateFee: reminder ? reminder.lateFee : 0,
        totalDue: reminder ? reminder.totalDue : dueAmount,
        dueDate: student.dueDate, joinedDate: student.joinedDate,
        admissionDate: student.admissionDate || student.joinedDate,
        membershipStatus: student.membershipStatus || 'active',
      },
      paymentStatus: {
        status: dueAmount <= 0 ? 'paid' : (reminder ? reminder.status : 'due'),
        dueAmount,
        lateFee: reminder ? reminder.lateFee : 0,
        totalDue: reminder ? reminder.totalDue : dueAmount,
        dueDate: student.dueDate || '',
        overdue: reminder ? reminder.overdue : false,
        daysOverdue: reminder ? reminder.daysOverdue : 0,
      },
      attendance,
      attendanceSummary: {
        present: attendance.filter((a) => a.status === 'present').length,
        absent: attendance.filter((a) => a.status === 'absent').length,
      },
      payments,
      broadcasts,
      notifications,
      conversations,
    });
  }

  async function handleStudentMessages(req, res) {
    const ctx = await requireStudent(req, res);
    if (!ctx) return;
    const { account, workspace, student } = ctx;
    if (req.method === 'GET') {
      const conversations = (workspace.data.conversations || [])
        .filter((c) => c.studentId === student.studentId)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      return sendJson(res, 200, { conversations });
    }
    const body = await readBody(req);
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 4000)
      : (typeof body.body === 'string' ? body.body.trim().slice(0, 4000) : '');
    if (!message) return fail(res, 400, 'Write a message first.');
    const data = sanitiseWorkspace(workspace.data, account, { validateConflicts: false });
    const now = new Date().toISOString();
    let conversation = body.conversationId
      ? data.conversations.find((c) => c.id === body.conversationId && c.studentId === student.studentId)
      : null;
    if (body.conversationId && !conversation) return fail(res, 404, 'Conversation not found.');
    if (!conversation) {
      conversation = {
        id: newId(), studentId: student.studentId, studentName: student.name,
        subject: typeof body.subject === 'string' && body.subject.trim()
          ? body.subject.trim().slice(0, 200) : 'Message to library',
        category: typeof body.category === 'string' && body.category.trim()
          ? body.category.trim().slice(0, 60) : 'query',
        status: 'open', createdAt: now, updatedAt: now, messages: [],
      };
      data.conversations.push(conversation);
    }
    conversation.messages.push({ id: newId(), sender: 'student', body: message, createdAt: now, readAt: null });
    conversation.status = conversation.status === 'resolved' || conversation.status === 'closed'
      ? 'open' : conversation.status;
    conversation.updatedAt = now;
    const saved = await db.saveWorkspace(account.id, data);
    const savedConversation = saved.data.conversations.find((c) => c.id === conversation.id);
    return sendJson(res, 201, { ok: true, conversation: savedConversation });
  }

  /* ---------------- Admin: overview / settings / plans / MFA ---------------- */
  async function handleAdminOverview(req, res) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const accounts = await db.listAccountsForAdmin();
    const month = currentMonth();
    const feePayments = db.listFeePayments ? await db.listFeePayments() : [];
    const byStatus = { pending: 0, approved: 0, rejected: 0, suspended: 0 };
    let totalStudents = 0; let totalSeats = 0; let activeStudents = 0;
    const planDistribution = {};
    // WhatsApp reminder visibility for the admin: integration status plus
    // queue totals across libraries (no student phones/names exposed).
    const whatsappQueueTotals = { scheduled: 0, queued: 0, sent: 0, failed: 0, skipped: 0, cancelled: 0 };
    let whatsappLibrariesEnabled = 0; let whatsappPendingDue = 0;
    for (const a of accounts) {
      byStatus[approvalStatusOf(a)] = (byStatus[approvalStatusOf(a)] || 0) + 1;
      totalStudents += a.studentCount || 0;
      totalSeats += a.seatCount || 0;
      activeStudents += a.activeStudentCount || 0;
      const planKey = a.planId || 'none';
      planDistribution[planKey] = (planDistribution[planKey] || 0) + 1;
      {
        const ws = await db.getWorkspace(a.id);
        const data = ws && ws.data ? ws.data : {};
        const wa = data.whatsapp || {};
        if (wa.schedule && wa.schedule.enabled) whatsappLibrariesEnabled += 1;
        const queue = Array.isArray(wa.queue) ? wa.queue : [];
        const stats = whatsappQueueStats(queue);
        for (const key of Object.keys(whatsappQueueTotals)) whatsappQueueTotals[key] += stats[key] || 0;
        whatsappPendingDue += queue.filter((q) => (q.status === 'scheduled' || q.status === 'queued')
          && Date.parse(q.scheduledFor) <= Date.now()).length;
        if (!a.seatCount) {
          totalSeats += (data.seatLayout && Array.isArray(data.seatLayout.seats))
            ? data.seatLayout.seats.length
            : (Number(data.settings && data.settings.totalSeats) || 0);
        }
        if (a.activeStudentCount === undefined) {
          const students = Array.isArray(data.students) ? data.students : [];
          activeStudents += students.filter(
            (st) => (st.membershipStatus || 'active') === 'active').length;
        }
      }
    }
    const revenueTotal = Math.round(feePayments.reduce((t, f) => t + (Number(f.amount) || 0), 0) * 100) / 100;
    const revenueThisMonth = Math.round(feePayments
      .filter((f) => f.month === month)
      .reduce((t, f) => t + (Number(f.amount) || 0), 0) * 100) / 100;
    const paidThisMonthIds = new Set(feePayments.filter((f) => f.month === month).map((f) => f.accountId));
    const approved = accounts.filter((a) => approvalStatusOf(a) === 'approved');
    const expectedThisMonth = Math.round(approved
      .reduce((t, a) => t + (Number(a.monthlyFee) || 0), 0) * 100) / 100;
    const dueThisMonth = Math.round(approved
      .filter((a) => !paidThisMonthIds.has(a.id))
      .reduce((t, a) => t + (Number(a.monthlyFee) || 0), 0) * 100) / 100;
    const monthlyRevenue = {};
    for (const f of feePayments) {
      monthlyRevenue[f.month] = Math.round(((monthlyRevenue[f.month] || 0) + (Number(f.amount) || 0)) * 100) / 100;
    }
    const settings = await getPlatformSettings();
    const adminRecord = await db.getAdmin();
    return sendJson(res, 200, {
      month,
      libraries: {
        total: accounts.length, ...byStatus,
        approved: byStatus.approved || 0,
      },
      students: { total: totalStudents, active: activeStudents },
      seats: { total: totalSeats },
      revenue: {
        total: revenueTotal, thisMonth: revenueThisMonth,
        expectedThisMonth, dueThisMonth,
        paidLibrariesThisMonth: paidThisMonthIds.size,
        monthly: Object.entries(monthlyRevenue).sort().map(([m, amount]) => ({ month: m, amount })),
      },
      plans: settings.plans,
      planDistribution,
      mfaEnabled: Boolean(adminRecord && adminRecord.mfaEnabled),
      integrations: integrationStatus(),
      whatsapp: {
        integration: integrationStatus().whatsapp,
        librariesWithScheduleEnabled: whatsappLibrariesEnabled,
        queue: whatsappQueueTotals,
        pendingDue: whatsappPendingDue,
      },
    });
  }

  async function handleAdminSettings(req, res) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    if (req.method === 'GET') {
      return sendJson(res, 200, { settings: await getPlatformSettings(), integrations: integrationStatus() });
    }
    const body = await readBody(req);
    const existing = await getPlatformSettings();
    const settings = sanitisePlatformSettings(body.settings || body, existing);
    await db.setPlatformSettings(settings);
    await audit('admin.settings.update', 'admin', null, { plans: settings.plans.length });
    return sendJson(res, 200, { ok: true, settings });
  }

  async function handleAdminCreatePlan(req, res) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const body = await readBody(req);
    const plan = sanitisePlan(body.plan || body);
    if (!plan) return fail(res, 400, 'Plan name is required.');
    const settings = await getPlatformSettings();
    const idx = settings.plans.findIndex((pl) => pl.id === plan.id);
    if (idx >= 0) settings.plans[idx] = plan; else settings.plans.push(plan);
    await db.setPlatformSettings(settings);
    await audit('admin.plan.upsert', 'admin', null, { planId: plan.id, monthlyFee: plan.monthlyFee });
    return sendJson(res, idx >= 0 ? 200 : 201, { ok: true, plan, plans: settings.plans });
  }

  async function handleAdminAnnouncement(req, res) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const body = await readBody(req);
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : 'Announcement';
    if (!message) return fail(res, 400, 'Announcement message is required.');
    const accounts = await db.listAccountsForAdmin();
    const recipients = accounts.filter((a) => approvalStatusOf(a) === 'approved');
    for (const a of recipients) {
      await db.createNotification({
        id: newId(), accountId: a.id, message, title,
        type: 'announcement', month: null, amount: null,
        createdAt: new Date().toISOString(),
      });
    }
    await audit('admin.announcement', 'admin', null, { recipients: recipients.length, title });
    return sendJson(res, 201, { ok: true, recipients: recipients.length });
  }

  async function handleAdminAudit(req, res, url) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100));
    const [auditLog, loginEvents] = await Promise.all([
      db.listAudit ? db.listAudit(limit) : [],
      db.listLoginEvents ? db.listLoginEvents(limit) : [],
    ]);
    return sendJson(res, 200, { audit: auditLog, loginEvents });
  }

  async function handleAdminComplaints(req, res, url) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const category = String(url.searchParams.get('category') || '').trim().toLowerCase();
    const status = String(url.searchParams.get('status') || '').trim().toLowerCase();
    const accounts = await db.listAccountsForAdmin();
    const complaints = [];
    for (const a of accounts) {
      const ws = await db.getWorkspace(a.id);
      const conversations = ws && ws.data && Array.isArray(ws.data.conversations)
        ? ws.data.conversations : [];
      for (const c of conversations) {
        if (category && String(c.category || '').toLowerCase() !== category) continue;
        if (status && String(c.status || '').toLowerCase() !== status) continue;
        complaints.push({
          ...c,
          accountId: a.id, libraryName: a.libraryName, ownerName: a.ownerName,
        });
      }
    }
    complaints.sort((x, y) => String(y.updatedAt).localeCompare(String(x.updatedAt)));
    return sendJson(res, 200, { complaints, total: complaints.length });
  }

  async function handleAdminMfa(req, res, action) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const record = await db.getAdmin();
    if (!record) return fail(res, 409, 'Admin is not set up yet.');
    const body = await readBody(req);
    if (action === 'setup') {
      if (record.mfaEnabled) return fail(res, 409, 'MFA is already enabled. Disable it first to set up a new authenticator.');
      const secret = generateTotpSecret();
      await db.updateAdminMfa({ mfaSecret: secret, mfaEnabled: false, recoveryCodeHashes: [] });
      await audit('admin.mfa.setup-started', 'admin', null, {});
      // Secret is returned once, only to the signed-in admin, for enrolment.
      return sendJson(res, 200, {
        ok: true, secret,
        otpauthUri: otpauthUri({ secret, account: 'admin' }),
        issuer: 'Library On Autopilot',
      });
    }
    if (action === 'verify') {
      if (!record.mfaSecret) return fail(res, 409, 'Start MFA setup first.');
      const code = typeof body.totp === 'string' ? body.totp
        : (typeof body.code === 'string' ? body.code : '');
      if (!verifyTotp(record.mfaSecret, code)) {
        return fail(res, 401, 'The authenticator code is incorrect. Check the time on your phone and try again.');
      }
      const recoveryCodes = generateRecoveryCodes(8);
      await db.updateAdminMfa({
        mfaEnabled: true,
        recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode),
      });
      await audit('admin.mfa.enabled', 'admin', null, {});
      return sendJson(res, 200, { ok: true, mfaEnabled: true, recoveryCodes });
    }
    if (action === 'disable') {
      const password = typeof body.password === 'string' ? body.password : '';
      const code = typeof body.totp === 'string' ? body.totp
        : (typeof body.code === 'string' ? body.code : '');
      const passwordOk = password && await verifyPassword(password, record.passwordHash);
      const codeOk = code && record.mfaSecret && verifyTotp(record.mfaSecret, code);
      if (!passwordOk && !codeOk) {
        return fail(res, 401, 'Enter your admin password or a valid authenticator code to disable MFA.');
      }
      await db.updateAdminMfa({ mfaSecret: null, mfaEnabled: false, recoveryCodeHashes: [] });
      await audit('admin.mfa.disabled', 'admin', null, {});
      return sendJson(res, 200, { ok: true, mfaEnabled: false });
    }
    return fail(res, 404, 'Not found.');
  }

  /* ---------------- Owner: conversations + notifications centre ---------------- */
  async function handleOwnerConversations(req, res) {
    const account = await requireOwner(req, res);
    if (!account) return;
    const workspace = await loadWorkspace(account);
    const conversations = [...(workspace.data.conversations || [])]
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return sendJson(res, 200, {
      conversations,
      openCount: conversations.filter((c) => c.status === 'open' || c.status === 'pending').length,
    });
  }

  async function handleOwnerConversationAction(req, res, conversationId, action) {
    const account = await requireOwner(req, res);
    if (!account) return;
    const body = await readBody(req);
    const workspace = await loadWorkspace(account);
    const data = sanitiseWorkspace(workspace.data, account, { validateConflicts: false });
    const conversation = data.conversations.find((c) => c.id === conversationId);
    if (!conversation) return fail(res, 404, 'Conversation not found.');
    const now = new Date().toISOString();
    if (action === 'reply') {
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 4000)
        : (typeof body.body === 'string' ? body.body.trim().slice(0, 4000) : '');
      if (!message) return fail(res, 400, 'Write a reply first.');
      conversation.messages.push({ id: newId(), sender: 'owner', body: message, createdAt: now, readAt: null });
      conversation.status = 'pending';
    } else if (action === 'resolve') {
      conversation.status = 'resolved';
    } else if (action === 'status') {
      if (!['open', 'pending', 'resolved', 'closed'].includes(body.status)) {
        return fail(res, 400, 'Status must be open, pending, resolved or closed.');
      }
      conversation.status = body.status;
    }
    conversation.updatedAt = now;
    const saved = await db.saveWorkspace(account.id, data);
    return sendJson(res, 200, {
      ok: true,
      conversation: saved.data.conversations.find((c) => c.id === conversationId),
    });
  }

  async function handleOwnerNotifications(req, res) {
    const account = await requireOwner(req, res);
    if (!account) return;
    if (req.method === 'POST') { // mark read
      await db.markNotificationsRead(account.id);
      const workspace = await loadWorkspace(account);
      const data = sanitiseWorkspace(workspace.data, account, { validateConflicts: false });
      let changed = false;
      for (const n of data.notifications) {
        if (!n.readAt) { n.readAt = new Date().toISOString(); changed = true; }
      }
      if (changed) await db.saveWorkspace(account.id, data);
      return sendJson(res, 200, { ok: true });
    }
    const workspace = await loadWorkspace(account);
    const fee = await ownerFeeStatus(account, currentMonth());
    const adminNotices = await db.listNotifications(account.id);
    const notifications = adminNotices.map((n) => ({
      id: n.id, source: 'admin', type: n.type || 'admin', title: n.title || 'Admin notice',
      message: n.message, month: n.month, amount: n.amount,
      createdAt: n.createdAt, readAt: n.readAt,
    }));
    for (const n of workspace.data.notifications || []) {
      notifications.push({
        id: n.id, source: 'workspace', type: n.type, title: n.title,
        message: n.message, studentId: n.studentId,
        createdAt: n.createdAt, readAt: n.readAt,
      });
    }
    // Derived, computed live from real data (not stored).
    const reminders = computeFeeReminders(workspace.data);
    if (reminders.length) {
      const totalDue = Math.round(reminders.reduce((t, r) => t + r.totalDue, 0) * 100) / 100;
      notifications.push({
        id: 'derived-fee-due', source: 'derived', type: 'fee-due',
        title: 'Student fees due',
        message: `${reminders.length} student(s) have fees due totalling ${totalDue}.`,
        createdAt: new Date().toISOString(), readAt: null,
      });
    }
    if (fee.feeDue) {
      notifications.push({
        id: 'derived-subscription-due', source: 'derived', type: 'subscription-due',
        title: 'Monthly platform fee due',
        message: `Your monthly fee of ${fee.monthlyFee} for ${fee.month} is due.`,
        month: fee.month, amount: fee.monthlyFee,
        createdAt: new Date().toISOString(), readAt: null,
      });
    }
    notifications.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return sendJson(res, 200, {
      notifications,
      unreadCount: notifications.filter((n) => !n.readAt).length,
      ...fee, currentMonth: fee.month,
    });
  }

  /* ---------------- Integrations (real calls only when configured) ---------------- */
  async function requireOwnerOrAdmin(req, res) {
    const adminToken = parseCookies(req)[ADMIN_COOKIE];
    if (adminToken) {
      const session = await db.getAdminSession(hashToken(adminToken));
      if (session && new Date(session.expiresAt).getTime() >= Date.now()) return { admin: true };
    }
    const account = await requireOwner(req, res);
    return account ? { account } : null;
  }

  /* ---- WhatsApp fee reminders: schedule, queue, cron sender ----
     Real sending only: an item becomes 'sent' solely after Meta's
     WhatsApp Business Cloud API confirms with a message id. Without
     WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID nothing is sent
     or marked sent; the queue simply stays pending. */
  function whatsappConfigured() {
    return integrationStatus().whatsapp.configured;
  }
  // Shared provider call (single-send endpoint, retry, cron). Uses the
  // global fetch at call time so tests can stub globalThis.fetch.
  async function sendWhatsappMessage({ to, templateName, language, parameters, message }) {
    const payload = templateName
      ? {
        messaging_product: 'whatsapp', to, type: 'template',
        template: {
          name: templateName,
          language: { code: language || 'en' },
          ...(Array.isArray(parameters) && parameters.length
            ? {
              components: [{
                type: 'body',
                parameters: parameters.slice(0, 20)
                  .map((value) => ({ type: 'text', text: String(value).slice(0, 500) })),
              }],
            } : {}),
        },
      }
      : { messaging_product: 'whatsapp', to, type: 'text', text: { body: message } };
    try {
      const response = await globalThis.fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID.trim())}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN.trim()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.messages && result.messages[0]) {
        return { ok: true, providerMessageId: String(result.messages[0].id || ''), error: '' };
      }
      return {
        ok: false, providerMessageId: '',
        error: (result.error && result.error.message)
          ? String(result.error.message).slice(0, 500)
          : `WhatsApp API returned ${response.status}.`,
      };
    } catch (err) {
      return {
        ok: false, providerMessageId: '',
        error: `Could not reach WhatsApp API: ${String(err.message || err).slice(0, 300)}`,
      };
    }
  }
  function effectiveWhatsappTemplate(schedule) {
    // Per-library template wins; WHATSAPP_TEMPLATE_NAME is the server-wide
    // fallback. Template body parameters are sent in this order:
    // {{1}} student name, {{2}} amount due, {{3}} due date, {{4}} library.
    return {
      templateName: schedule.templateName
        || (typeof env.WHATSAPP_TEMPLATE_NAME === 'string' ? env.WHATSAPP_TEMPLATE_NAME.trim() : ''),
      templateLanguage: schedule.templateName ? schedule.templateLanguage
        : (typeof env.WHATSAPP_TEMPLATE_LANGUAGE === 'string' && env.WHATSAPP_TEMPLATE_LANGUAGE.trim()
          ? env.WHATSAPP_TEMPLATE_LANGUAGE.trim() : schedule.templateLanguage),
    };
  }
  function renderWhatsappMessage(schedule, vars) {
    const template = schedule.messageTemplate
      || 'Namaste {name}, aapki library fee ₹{amount} due hai. Due date: {dueDate}. Kripya jald jama kar dein. — {library}';
    return template
      .replaceAll('{name}', vars.studentName || '')
      .replaceAll('{amount}', String(vars.amount ?? ''))
      .replaceAll('{dueDate}', vars.dueDate || '')
      .replaceAll('{library}', vars.libraryName || '')
      .replaceAll('{studentId}', vars.studentId || '')
      .slice(0, 4000);
  }
  function whatsappRemindersPayload(data) {
    const queue = [...data.whatsapp.queue]
      .sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor));
    const integration = integrationStatus().whatsapp;
    return {
      ok: true,
      configured: integration.configured,
      integration,
      schedule: data.whatsapp.schedule,
      queue,
      next: queue.filter((q) => q.status === 'scheduled' || q.status === 'queued').slice(0, 50),
      stats: whatsappQueueStats(queue),
    };
  }
  // Regenerate the queue from current fee data; persist only on change.
  async function refreshWhatsappQueue(account, data, now = new Date()) {
    const before = JSON.stringify(data.whatsapp.queue);
    data.whatsapp.queue = buildWhatsappQueue(data, now);
    if (JSON.stringify(data.whatsapp.queue) !== before) {
      await db.saveWorkspace(account.id, data);
    }
    return data;
  }
  async function loadOwnerData(account) {
    const workspace = await loadWorkspace(account);
    return sanitiseWorkspace(workspace.data, account, { validateConflicts: false });
  }
  // Attempt one queue item now. Caller must have checked configuration.
  // Re-validates consent/phone/due at send time; never marks sent
  // without provider success. Mutates item + deliveryLog; caller saves.
  async function attemptWhatsappQueueSend(account, data, item) {
    const student = data.students.find((st) => st.studentId === item.studentId);
    const reminder = computeFeeReminders(data).find((r) => r.studentId === item.studentId);
    let reason = '';
    if (!student) reason = 'student_removed';
    else if ((student.membershipStatus || 'active') !== 'active') reason = 'inactive';
    else if (!reminder || reminder.dueAmount <= 0) reason = 'no_due';
    else if (!student.whatsappConsent) reason = 'no_consent';
    else if (!normalizeWhatsappPhone(student.phone)) reason = 'invalid_phone';
    const nowIso = new Date().toISOString();
    if (reason) {
      item.status = 'skipped'; item.reason = reason; item.updatedAt = nowIso;
      return { ok: false, skipped: true, reason };
    }
    item.phone = normalizeWhatsappPhone(student.phone);
    item.amount = reminder.totalDue;
    item.attempts += 1;
    const schedule = data.whatsapp.schedule;
    const { templateName, templateLanguage } = effectiveWhatsappTemplate(schedule);
    const libraryName = (data.settings && data.settings.libraryName) || account.libraryName || '';
    const result = await sendWhatsappMessage({
      to: item.phone,
      templateName,
      language: templateLanguage,
      parameters: [student.name || item.studentName, String(item.amount), item.dueDate, libraryName],
      message: renderWhatsappMessage(schedule, {
        studentName: student.name || item.studentName, amount: item.amount,
        dueDate: item.dueDate, libraryName, studentId: item.studentId,
      }),
    });
    item.updatedAt = new Date().toISOString();
    if (result.ok) {
      item.status = 'sent';
      item.providerMessageId = result.providerMessageId;
      item.error = '';
      item.reason = '';
    } else {
      item.status = 'failed';
      item.error = result.error;
    }
    data.whatsapp.deliveryLog.push({
      id: newId(), studentId: item.studentId, to: item.phone,
      templateName, status: result.ok ? 'sent' : 'failed',
      providerMessageId: result.providerMessageId, error: result.error,
      createdAt: item.updatedAt,
    });
    data.whatsapp.deliveryLog = data.whatsapp.deliveryLog.slice(-1000);
    return result;
  }

  async function handleWhatsappRemindersGet(req, res) {
    const account = await requireOwner(req, res);
    if (!account) return;
    const data = await loadOwnerData(account);
    await refreshWhatsappQueue(account, data);
    return sendJson(res, 200, whatsappRemindersPayload(data));
  }
  async function handleWhatsappSchedule(req, res) {
    const account = await requireOwner(req, res);
    if (!account) return;
    const body = await readBody(req);
    const incoming = (body && typeof body.schedule === 'object' && body.schedule)
      ? body.schedule : (body || {});
    const data = await loadOwnerData(account);
    const merged = { ...data.whatsapp.schedule, ...incoming };
    if (typeof merged.sendTime === 'string') {
      const m = /^(\d{1,2}):(\d{2})$/.exec(merged.sendTime.trim());
      if (m) merged.sendTime = `${m[1].padStart(2, '0')}:${m[2]}`;
    }
    data.whatsapp.schedule = sanitiseWhatsappSchedule(merged);
    data.whatsapp.queue = buildWhatsappQueue(data, new Date());
    await db.saveWorkspace(account.id, data);
    await audit('owner.whatsapp.schedule', 'owner', account.id,
      { enabled: data.whatsapp.schedule.enabled, sendTime: data.whatsapp.schedule.sendTime });
    return sendJson(res, 200, whatsappRemindersPayload(data));
  }
  async function handleWhatsappQueueRefresh(req, res) {
    const account = await requireOwner(req, res);
    if (!account) return;
    const data = await loadOwnerData(account);
    data.whatsapp.queue = buildWhatsappQueue(data, new Date());
    await db.saveWorkspace(account.id, data);
    return sendJson(res, 200, whatsappRemindersPayload(data));
  }
  async function handleWhatsappQueueAction(req, res, itemId, action) {
    const account = await requireOwner(req, res);
    if (!account) return;
    const data = await loadOwnerData(account);
    // Tenant isolation: only this library's own queue is searched.
    const item = data.whatsapp.queue.find((q) => q.id === itemId);
    if (!item) return fail(res, 404, 'Reminder not found.');
    if (action === 'cancel') {
      if (item.status === 'sent') {
        return sendJson(res, 409, {
          ...whatsappRemindersPayload(data), ok: false, item,
          error: 'This reminder was already sent and cannot be cancelled.',
        });
      }
      item.status = 'cancelled';
      item.reason = 'owner_cancelled';
      item.updatedAt = new Date().toISOString();
      await db.saveWorkspace(account.id, data);
      return sendJson(res, 200, { ...whatsappRemindersPayload(data), item });
    }
    // retry
    if (item.status === 'sent') {
      return sendJson(res, 409, {
        ...whatsappRemindersPayload(data), ok: false, item,
        error: 'This reminder was already sent.',
      });
    }
    if (!whatsappConfigured()) {
      // Honest not-configured: queue it due-now for the cron once the
      // WhatsApp credentials exist; do not pretend it was sent.
      item.status = 'queued';
      item.scheduledFor = new Date().toISOString();
      item.reason = '';
      item.updatedAt = item.scheduledFor;
      await db.saveWorkspace(account.id, data);
      const status = integrationStatus().whatsapp;
      return sendJson(res, 503, {
        ...whatsappRemindersPayload(data), ok: false, item,
        error: 'WhatsApp is not configured on the server yet. The reminder is queued and will be sent by the automatic sender once WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set. Nothing was sent.',
        code: 'INTEGRATION_NOT_CONFIGURED',
        requiredEnv: status.requiredEnv,
      });
    }
    const result = await attemptWhatsappQueueSend(account, data, item);
    await db.saveWorkspace(account.id, data);
    await audit('owner.whatsapp.retry', 'owner', account.id,
      { status: item.status, studentId: item.studentId });
    if (result.skipped) {
      return sendJson(res, 422, {
        ...whatsappRemindersPayload(data), ok: false, item,
        error: `Reminder skipped: ${result.reason}.`, code: 'REMINDER_SKIPPED',
      });
    }
    if (!result.ok) {
      return sendJson(res, 502, {
        ...whatsappRemindersPayload(data), ok: false, item,
        error: result.error || 'WhatsApp send failed.',
      });
    }
    return sendJson(res, 200, { ...whatsappRemindersPayload(data), item });
  }

  // Cron sender (Vercel Cron / any scheduler): GET or POST with
  // Authorization: Bearer <CRON_SECRET> or x-cron-secret header.
  // Processes every approved library. Without WhatsApp credentials it
  // regenerates queues, sends nothing, marks nothing sent, and returns
  // 503 INTEGRATION_NOT_CONFIGURED with the pending count.
  async function handleCronWhatsappReminders(req, res) {
    const secret = typeof env.CRON_SECRET === 'string' ? env.CRON_SECRET.trim() : '';
    if (!secret) {
      return sendJson(res, 503, {
        ok: false, code: 'CRON_NOT_CONFIGURED',
        error: 'CRON_SECRET is not set on the server. Automatic WhatsApp reminders are disabled until it is configured.',
      });
    }
    const auth = String(req.headers.authorization || '');
    const presented = auth.toLowerCase().startsWith('bearer ')
      ? auth.slice(7).trim() : String(req.headers['x-cron-secret'] || '').trim();
    if (!presented || !safeEqualString(presented, secret)) {
      return sendJson(res, 401, { ok: false, code: 'CRON_UNAUTHORIZED', error: 'Invalid cron secret.' });
    }
    const now = new Date();
    const configured = whatsappConfigured();
    const accounts = (await db.listAccountsForAdmin())
      .filter((a) => approvalStatusOf(a) === 'approved');
    let sent = 0; let failed = 0; let skipped = 0; let pending = 0; let attempted = 0;
    const MAX_SENDS_PER_RUN = 200;
    const libraries = [];
    for (const account of accounts) {
      const workspace = await loadWorkspace(account);
      const data = sanitiseWorkspace(workspace.data, account, { validateConflicts: false });
      const before = JSON.stringify(data.whatsapp);
      data.whatsapp.queue = buildWhatsappQueue(data, now);
      let libSent = 0; let libFailed = 0; let libSkipped = 0;
      if (configured && data.whatsapp.schedule.enabled) {
        const due = data.whatsapp.queue
          .filter((q) => (q.status === 'scheduled' || q.status === 'queued')
            && Date.parse(q.scheduledFor) <= now.getTime())
          .sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor));
        for (const item of due) {
          if (attempted >= MAX_SENDS_PER_RUN) break;
          attempted += 1;
          const result = await attemptWhatsappQueueSend(account, data, item);
          if (result.ok) { sent += 1; libSent += 1; }
          else if (result.skipped) { skipped += 1; libSkipped += 1; }
          else { failed += 1; libFailed += 1; }
        }
      }
      const libPending = data.whatsapp.queue.filter(
        (q) => (q.status === 'scheduled' || q.status === 'queued')
          && Date.parse(q.scheduledFor) <= now.getTime()).length;
      pending += libPending;
      if (JSON.stringify(data.whatsapp) !== before) {
        await db.saveWorkspace(account.id, data);
      }
      libraries.push({
        libraryId: account.id, libraryName: account.libraryName,
        scheduleEnabled: data.whatsapp.schedule.enabled,
        sent: libSent, failed: libFailed, skipped: libSkipped, pending: libPending,
        stats: whatsappQueueStats(data.whatsapp.queue),
      });
    }
    await audit('cron.whatsapp-reminders', 'cron', null,
      { configured, sent, failed, skipped, pending, libraries: libraries.length });
    if (!configured) {
      return sendJson(res, 503, {
        ok: false, code: 'INTEGRATION_NOT_CONFIGURED',
        error: 'WhatsApp Business API is not configured (WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID). Queues were regenerated; nothing was sent or marked sent.',
        processed: 0, sent: 0, failed: 0, skipped: 0,
        pending, libraries,
      });
    }
    return sendJson(res, 200, {
      ok: true, processed: sent + failed + skipped,
      sent, failed, skipped, pending, libraries,
    });
  }

  // Existing single-send endpoint (POST /api/owner/whatsapp/send and,
  // for backward compatibility, POST /api/owner/whatsapp/reminders).
  async function handleWhatsappSend(req, res) {
    const account = await requireOwner(req, res);
    if (!account) return;
    const status = integrationStatus().whatsapp;
    if (!status.configured) return integrationNotConfigured(res, 'WhatsApp', status);
    const body = await readBody(req);
    const data = await loadOwnerData(account);
    let student = null;
    if (body.studentId) {
      student = data.students.find(
        (st) => st.studentId === String(body.studentId).toUpperCase()) || null;
      if (!student) return fail(res, 404, 'Student not found.');
      if (!student.whatsappConsent) {
        return fail(res, 403, 'This student has not given WhatsApp consent. Enable whatsappConsent for the student first.');
      }
    }
    const toRaw = typeof body.to === 'string' && body.to.trim()
      ? body.to : (student ? student.phone : '');
    const toIntl = normalizeWhatsappPhone(toRaw || '');
    if (!toIntl) return fail(res, 400, 'Enter a valid WhatsApp number.');
    const templateName = typeof body.templateName === 'string' ? body.templateName.trim().slice(0, 120) : '';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
    if (!templateName && !message) return fail(res, 400, 'Provide a templateName (recommended) or a message.');
    const result = await sendWhatsappMessage({
      to: toIntl,
      templateName,
      language: typeof body.language === 'string' ? body.language.slice(0, 20) : 'en',
      parameters: Array.isArray(body.parameters) ? body.parameters : [],
      message,
    });
    const providerStatus = result.ok ? 'sent' : 'failed';
    data.whatsapp.deliveryLog.push({
      id: newId(), studentId: student ? student.studentId : null, to: toIntl,
      templateName, status: providerStatus, providerMessageId: result.providerMessageId,
      error: result.error, createdAt: new Date().toISOString(),
    });
    data.whatsapp.deliveryLog = data.whatsapp.deliveryLog.slice(-1000);
    await db.saveWorkspace(account.id, data);
    await audit('owner.whatsapp.send', 'owner', account.id,
      { status: providerStatus, templateName, studentId: student ? student.studentId : null });
    if (!result.ok) {
      return sendJson(res, 502, { error: result.error || 'WhatsApp send failed.', status: 'failed' });
    }
    return sendJson(res, 200, { ok: true, status: 'sent', providerMessageId: result.providerMessageId });
  }

  async function handleRazorpayOrder(req, res, studentCtx = null) {
    let account;
    if (studentCtx) account = studentCtx.account;
    else { account = await requireOwner(req, res); if (!account) return; }
    const status = integrationStatus().razorpay;
    if (!status.configured) return integrationNotConfigured(res, 'Razorpay', status);
    const body = await readBody(req);
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
      return fail(res, 400, 'Enter a valid amount.');
    }
    const receipt = typeof body.receipt === 'string' && body.receipt.trim()
      ? body.receipt.trim().slice(0, 40) : `loa-${Date.now()}`;
    try {
      const auth = Buffer.from(`${env.RAZORPAY_KEY_ID.trim()}:${env.RAZORPAY_KEY_SECRET.trim()}`)
        .toString('base64');
      const response = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Math.round(amount * 100), currency: 'INR', receipt,
          notes: {
            libraryId: account.id,
            studentId: studentCtx ? studentCtx.student.studentId : (typeof body.studentId === 'string' ? body.studentId.slice(0, 32) : ''),
          },
        }),
      });
      const order = await response.json().catch(() => ({}));
      if (!response.ok || !order.id) {
        const message = (order.error && order.error.description)
          ? String(order.error.description).slice(0, 500)
          : `Razorpay API returned ${response.status}.`;
        await audit('owner.razorpay.order', 'owner', account.id, { status: 'failed', amount });
        return sendJson(res, 502, { error: message, status: 'failed' });
      }
      await audit('owner.razorpay.order', 'owner', account.id,
        { status: 'created', amount, orderId: order.id });
      // keyId is the public Razorpay key id (safe for checkout.js); the
      // secret never leaves the server.
      return sendJson(res, 201, {
        ok: true, orderId: order.id, amount: order.amount,
        currency: order.currency, receipt: order.receipt,
        keyId: env.RAZORPAY_KEY_ID.trim(),
      });
    } catch (err) {
      return sendJson(res, 502, {
        error: `Could not reach Razorpay API: ${String(err.message || err).slice(0, 300)}`,
        status: 'failed',
      });
    }
  }


  async function handleIntegrationTest(req, res, name) {
    const account = await requireOwner(req, res);
    if (!account) return;
    const status = integrationStatus()[name];
    if (!status.configured) return integrationNotConfigured(res, name === 'whatsapp' ? 'WhatsApp' : 'Razorpay', status);
    return sendJson(res, 200, {
      ok: true, configured: true, live: false, status: 'configured-unverified',
      message: `${name === 'whatsapp' ? 'WhatsApp Business API' : 'Razorpay'} credentials are present on the server, but not yet verified with a real provider call. Send a real reminder/order to verify.`,
    });
  }

  async function handleAdminComplaintAction(req, res, conversationId, action) {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const body = await readBody(req);
    const accounts = await db.listAccountsForAdmin();
    for (const a of accounts) {
      const ws = await db.getWorkspace(a.id);
      const conversations = ws && ws.data && Array.isArray(ws.data.conversations) ? ws.data.conversations : [];
      const conv = conversations.find((c) => String(c.id) === String(conversationId));
      if (!conv) continue;
      const data = sanitiseWorkspace(ws.data, a, { validateConflicts: false });
      const target = data.conversations.find((c) => String(c.id) === String(conversationId));
      if (action === 'reply') {
        const text = typeof body.body === 'string' ? body.body.trim().slice(0, 4000)
          : (typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '');
        if (!text) return fail(res, 400, 'Reply message is required.');
        target.messages.push({ id: newId(), sender: 'admin', body: text, createdAt: new Date().toISOString() });
        target.status = target.status === 'resolved' ? 'open' : (target.status || 'open');
      } else {
        target.status = 'resolved';
      }
      target.updatedAt = new Date().toISOString();
      await db.saveWorkspace(a.id, data);
      await audit(`admin.complaint.${action}`, 'admin', a.id, { conversationId });
      return sendJson(res, 200, { ok: true, complaint: { ...target, accountId: a.id, libraryName: a.libraryName } });
    }
    return fail(res, 404, 'Complaint not found.');
  }

  /* ---------------- Password reset (Resend; honest 503 when unconfigured) ---------------- */
  async function handlePasswordResetRequest(req, res) {
    const status = integrationStatus().email;
    if (!status.configured) return integrationNotConfigured(res, 'Email', status);
    const body = await readBody(req);
    if (rateLimited(req, 'password-reset')) {
      return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    }
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase()
      : (typeof body.identifier === 'string' && body.identifier.includes('@')
        ? body.identifier.trim().toLowerCase() : '');
    // Generic response either way: never reveal whether an account exists.
    const generic = {
      ok: true,
      message: 'If an account with this email exists, a password reset link has been sent.',
    };
    if (!email || !isValidIdentifier(email)) return sendJson(res, 200, generic);
    const account = await db.getAccountByEmail(email);
    if (!account) return sendJson(res, 200, generic);
    const token = newSessionToken();
    await db.createPasswordReset({
      tokenHash: hashToken(token), accountId: account.id,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      createdAt: new Date().toISOString(),
    });
    const baseUrl = (typeof env.APP_BASE_URL === 'string' && env.APP_BASE_URL.trim())
      ? env.APP_BASE_URL.trim().replace(/\/$/, '')
      : `https://${req.headers.host || 'localhost'}`;
    const resetUrl = `${baseUrl}/?resetToken=${encodeURIComponent(token)}`;
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: env.EMAIL_FROM.trim(),
          to: [email],
          subject: 'Reset your Library On Autopilot password',
          text: `Namaste ${account.ownerName},\n\nReset your password for "${account.libraryName}" using this link (valid for 1 hour):\n${resetUrl}\n\nIf you did not request this, ignore this email.`,
        }),
      });
      if (!response.ok) {
        await audit('auth.password-reset.email-failed', 'owner', account.id, { status: response.status });
      } else {
        await audit('auth.password-reset.requested', 'owner', account.id, {});
      }
    } catch {
      await audit('auth.password-reset.email-failed', 'owner', account.id, {});
    }
    return sendJson(res, 200, generic);
  }

  async function handlePasswordResetConfirm(req, res) {
    const body = await readBody(req);
    if (rateLimited(req, 'password-reset-confirm')) {
      return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    }
    const token = typeof body.token === 'string' ? body.token : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword
      : (typeof body.password === 'string' ? body.password : '');
    if (!token) return fail(res, 400, 'Reset token is required.');
    if (newPassword.length < 6) return fail(res, 400, 'New Password must be at least 6 characters.');
    const record = await db.getPasswordReset(hashToken(token));
    if (!record || record.usedAt || new Date(record.expiresAt).getTime() < Date.now()) {
      return fail(res, 400, 'This reset link is invalid or has expired. Request a new one.');
    }
    const used = await db.usePasswordReset(hashToken(token));
    if (!used) return fail(res, 400, 'This reset link is invalid or has expired. Request a new one.');
    await db.updatePassword(record.accountId, await hashPassword(newPassword));
    if (db.deleteAccountSessions) await db.deleteAccountSessions(record.accountId);
    await audit('auth.password-reset.completed', 'owner', record.accountId, {});
    await loginEvent('owner', '', true, 'password-reset', record.accountId);
    return sendJson(res, 200, { ok: true, message: 'Password updated. Please sign in with your new password.' });
  }

  async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;

      if (pathname === '/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, service: 'library-on-autopilot', time: new Date().toISOString() });
      }

      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/admin/status' && req.method === 'GET') {
          const admin = await db.getAdmin();
          let signedIn = false;
          const token = parseCookies(req)[ADMIN_COOKIE];
          if (token) {
            const session = await db.getAdminSession(hashToken(token));
            signedIn = Boolean(session && new Date(session.expiresAt).getTime() >= Date.now());
          }
          return sendJson(res, 200, { setupRequired: !admin, signedIn });
        }
        if (pathname === '/api/admin/setup' && req.method === 'POST') return await handleAdminSetup(req, res);
        if (pathname === '/api/admin/signin' && req.method === 'POST') return await handleAdminSignin(req, res);
        if (pathname === '/api/admin/signout' && req.method === 'POST') {
          const token = parseCookies(req)[ADMIN_COOKIE];
          if (token) await db.deleteAdminSession(hashToken(token));
          return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(req, ADMIN_COOKIE, '', 0) });
        }
        if (pathname === '/api/admin/me' && req.method === 'GET') {
          const admin = await requireAdmin(req, res);
          if (!admin) return;
          const record = await db.getAdmin();
          return sendJson(res, 200, { admin: true, mfaEnabled: Boolean(record && record.mfaEnabled) });
        }
        if (pathname === '/api/admin/overview' && req.method === 'GET') return await handleAdminOverview(req, res);
        if (pathname === '/api/admin/settings' && (req.method === 'GET' || req.method === 'PUT')) {
          return await handleAdminSettings(req, res);
        }
        if (pathname === '/api/admin/plans' && req.method === 'GET') {
          const admin = await requireAdmin(req, res); if (!admin) return;
          const settings = await getPlatformSettings();
          return sendJson(res, 200, { plans: settings.plans });
        }
        if (pathname === '/api/admin/plans' && req.method === 'POST') return await handleAdminCreatePlan(req, res);
        if (pathname === '/api/admin/announcements' && req.method === 'POST') return await handleAdminAnnouncement(req, res);
        if (pathname === '/api/admin/audit' && req.method === 'GET') return await handleAdminAudit(req, res, url);
        if (pathname === '/api/admin/complaints' && req.method === 'GET') return await handleAdminComplaints(req, res, url);
        const adminComplaintMatch = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/(reply|resolve)$/);
        if (adminComplaintMatch && req.method === 'POST') {
          return await handleAdminComplaintAction(req, res, decodeURIComponent(adminComplaintMatch[1]), adminComplaintMatch[2]);
        }
        const adminMfaMatch = pathname.match(/^\/api\/admin\/mfa\/(setup|verify|disable)$/);
        if (adminMfaMatch && req.method === 'POST') return await handleAdminMfa(req, res, adminMfaMatch[1]);
        if (pathname === '/api/admin/change-password' && req.method === 'POST') {
          const adminSession = await requireAdmin(req, res);
          if (!adminSession) return;
          const body = await readBody(req);
          const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
          const next = typeof body.newPassword === 'string' ? body.newPassword : '';
          const confirm = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
          const admin = await db.getAdmin();
          if (!admin || !(await verifyPassword(current, admin.passwordHash))) {
            return fail(res, 401, 'Current admin password is incorrect.');
          }
          if (next.length < 8) return fail(res, 400, 'New admin password must be at least 8 characters.');
          if (confirm && confirm !== next) return fail(res, 400, 'Passwords do not match.');
          await db.updateAdminPassword(await hashPassword(next));
          await db.deleteAdminSessionsExcept(adminSession.tokenHash);
          return sendJson(res, 200, { ok: true });
        }
        if (pathname === '/api/admin/libraries' && req.method === 'GET') return await handleAdminLibraries(req, res, url);
        const adminActionMatch = pathname.match(/^\/api\/admin\/libraries\/([^/]+)\/(approve|reject|suspend|reactivate|monthly-fee|fee-paid|notify|plan)$/);
        if (adminActionMatch && req.method === 'POST') {
          return await handleAdminLibraryAction(
            req, res, decodeURIComponent(adminActionMatch[1]), adminActionMatch[2]);
        }
        const adminDeleteMatch = pathname.match(/^\/api\/admin\/libraries\/([^/]+)$/);
        if (adminDeleteMatch && req.method === 'DELETE') {
          const admin = await requireAdmin(req, res);
          if (!admin) return;
          const removed = await db.deleteAccount(decodeURIComponent(adminDeleteMatch[1]));
          if (!removed) return fail(res, 404, 'Library not found.');
          await audit('admin.library.delete', 'admin', decodeURIComponent(adminDeleteMatch[1]), {});
          return sendJson(res, 200, { ok: true, removed: true });
        }
        if (pathname === '/api/libraries' && req.method === 'GET') {
          return sendJson(res, 200, { libraries: await db.listLibraries() });
        }
        if (pathname === '/api/auth/signup' && req.method === 'POST') return await handleSignup(req, res);
        if (pathname === '/api/auth/signin' && req.method === 'POST') return await handleSignin(req, res);
        if (pathname === '/api/auth/password-reset/request' && req.method === 'POST') {
          return await handlePasswordResetRequest(req, res);
        }
        if (pathname === '/api/auth/password-reset/confirm' && req.method === 'POST') {
          return await handlePasswordResetConfirm(req, res);
        }
        if (pathname === '/api/student/messages' && (req.method === 'GET' || req.method === 'POST')) {
          return await handleStudentMessages(req, res);
        }
        if (pathname === '/api/student/signin' && req.method === 'POST') return await handleStudentSignin(req, res);
        if (pathname === '/api/student/me' && req.method === 'GET') return await handleStudentMe(req, res);
        if (pathname === '/api/student/signout' && req.method === 'POST') {
          const token = parseCookies(req)[STUDENT_COOKIE];
          if (token) await db.deleteStudentSession(hashToken(token));
          return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(req, STUDENT_COOKIE, '', 0) });
        }
        if (pathname === '/api/auth/signout' && req.method === 'POST') {
          const token = parseCookies(req)[OWNER_COOKIE];
          if (token) await db.deleteSession(hashToken(token));
          return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(req, OWNER_COOKIE, '', 0) });
        }
        if (pathname === '/api/auth/me' && req.method === 'GET') {
          const account = await requireOwner(req, res);
          if (!account) return;
          return sendJson(res, 200, { account: publicAccount(account) });
        }
        if (pathname === '/api/auth/change-password' && req.method === 'POST') {
          const account = await requireOwner(req, res);
          if (!account) return;
          const body = await readBody(req);
          const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
          const next = typeof body.newPassword === 'string' ? body.newPassword : '';
          if (!(await verifyPassword(current, account.passwordHash))) return fail(res, 401, 'Current Password is incorrect.');
          if (next.length < 6) return fail(res, 400, 'New Password must be at least 6 characters.');
          await db.updatePassword(account.id, await hashPassword(next));
          return sendJson(res, 200, { ok: true });
        }
        if (pathname === '/api/owner/notices' && req.method === 'GET') {
          const account = await requireOwner(req, res);
          if (!account) return;
          const fee = await ownerFeeStatus(account, currentMonth());
          const notifications = await db.listNotifications(account.id);
          return sendJson(res, 200, {
            ...fee,
            currentMonth: fee.month,
            unreadCount: notifications.filter((n) => !n.readAt).length,
            notifications: notifications.slice(0, 20).map((n) => ({
              id: n.id, message: n.message, month: n.month, amount: n.amount,
              type: n.type || 'admin', title: n.title || '',
              createdAt: n.createdAt, readAt: n.readAt,
            })),
          });
        }
        if (pathname === '/api/owner/notices/read' && req.method === 'POST') {
          const account = await requireOwner(req, res);
          if (!account) return;
          await db.markNotificationsRead(account.id);
          return sendJson(res, 200, { ok: true });
        }
        if (pathname === '/api/owner/notifications' && req.method === 'GET') {
          return await handleOwnerNotifications(req, res);
        }
        if (pathname === '/api/owner/notifications/read' && req.method === 'POST') {
          return await handleOwnerNotifications(req, res);
        }
        if (pathname === '/api/owner/conversations' && req.method === 'GET') {
          return await handleOwnerConversations(req, res);
        }
        const ownerConvMatch = pathname.match(/^\/api\/owner\/conversations\/([^/]+)\/(reply|resolve|status)$/);
        if (ownerConvMatch && req.method === 'POST') {
          return await handleOwnerConversationAction(
            req, res, decodeURIComponent(ownerConvMatch[1]), ownerConvMatch[2]);
        }
        if (pathname === '/api/integrations/status' && req.method === 'GET') {
          const who = await requireOwnerOrAdmin(req, res);
          if (!who) return;
          return sendJson(res, 200, { integrations: integrationStatus() });
        }
        if (pathname === '/api/cron/whatsapp-reminders' && (req.method === 'GET' || req.method === 'POST')) {
          return await handleCronWhatsappReminders(req, res);
        }
        if (pathname === '/api/owner/whatsapp/reminders' && req.method === 'GET') {
          return await handleWhatsappRemindersGet(req, res);
        }
        if (pathname === '/api/owner/whatsapp/schedule' && req.method === 'POST') {
          return await handleWhatsappSchedule(req, res);
        }
        if (pathname === '/api/owner/whatsapp/queue/refresh' && req.method === 'POST') {
          return await handleWhatsappQueueRefresh(req, res);
        }
        const waQueueMatch = pathname.match(/^\/api\/owner\/whatsapp\/queue\/([^/]+)\/(retry|cancel)$/);
        if (waQueueMatch && req.method === 'POST') {
          return await handleWhatsappQueueAction(
            req, res, decodeURIComponent(waQueueMatch[1]), waQueueMatch[2]);
        }
        if ((pathname === '/api/owner/whatsapp/send' || pathname === '/api/owner/whatsapp/reminders') && req.method === 'POST') {
          return await handleWhatsappSend(req, res);
        }
        if (pathname === '/api/owner/payments/razorpay/order' && req.method === 'POST') {
          return await handleRazorpayOrder(req, res);
        }
        if (pathname === '/api/owner/whatsapp/test' && req.method === 'POST') return await handleIntegrationTest(req, res, 'whatsapp');
        if (pathname === '/api/owner/razorpay/test' && req.method === 'POST') return await handleIntegrationTest(req, res, 'razorpay');
        if (pathname === '/api/student/razorpay/order' && req.method === 'POST') {
          const ctx = await requireStudent(req, res);
          if (!ctx) return;
          return await handleRazorpayOrder(req, res, ctx);
        }
        if (pathname === '/api/workspace' && req.method === 'GET') {
          const account = await requireOwner(req, res);
          if (!account) return;
          const workspace = await loadWorkspace(account);
          const month = validMonth(url.searchParams.get('month')) || undefined;
          return sendJson(res, 200, {
            workspace: workspace.data, version: workspace.version, updatedAt: workspace.updatedAt,
            account: publicAccount(account),
            // Auto fee reminders + analytics, computed server-side from
            // real workspace data (nothing fabricated).
            reminders: computeFeeReminders(workspace.data),
            analytics: computeAnalytics(workspace.data, month),
            integrations: integrationStatus(),
          });
        }
        if (pathname === '/api/workspace' && req.method === 'PUT') {
          const account = await requireOwner(req, res);
          if (!account) return;
          const body = await readBody(req);
          // sanitiseWorkspace throws 409 on seat/shift conflicts and on
          // assigning an unavailable seat.
          const clean = sanitiseWorkspace(body.workspace, account);
          // WhatsApp schedule/queue/deliveryLog are server-owned (changed
          // via /api/owner/whatsapp/* and the cron sender). Preserving the
          // stored copies stops a stale browser tab from resurrecting an
          // already-sent reminder or wiping the delivery history.
          const existingWs = await loadWorkspace(account);
          const existingWa = sanitiseWorkspace(
            existingWs.data, account, { validateConflicts: false }).whatsapp;
          clean.whatsapp.schedule = existingWa.schedule;
          clean.whatsapp.queue = existingWa.queue;
          clean.whatsapp.deliveryLog = existingWa.deliveryLog;
          const saved = await db.saveWorkspace(account.id, clean);
          return sendJson(res, 200, {
            workspace: saved.data, version: saved.version, updatedAt: saved.updatedAt,
            reminders: computeFeeReminders(saved.data),
            analytics: computeAnalytics(saved.data),
          });
        }
        return fail(res, 404, 'Not found.');
      }

      if (req.method === 'GET' && STATIC[pathname]) {
        const [file, type] = STATIC[pathname];
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        return res.end(fs.readFileSync(path.join(PUBLIC_DIR, file)));
      }
      return fail(res, 404, 'Not found.');
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error(err);
      if (!res.headersSent) return fail(res, status, status >= 500 ? 'Something went wrong. Please try again.' : err.message);
      return res.end();
    }
  }

  return http.createServer(handler);
}

module.exports = { createApp };
