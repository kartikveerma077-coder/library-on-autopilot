'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  normaliseIdentifier, isValidIdentifier, hashPassword, verifyPassword,
  newSessionToken, hashToken, newId, safeEqualString, maskEmail,
} = require('./security');
const { defaultWorkspace, sanitiseWorkspace } = require('./workspace');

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
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'");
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
    return account;
  }

  // Owner email/Gmail is never included in any non-admin response.
  function publicAccount(a) {
    return { id: a.id, libraryName: a.libraryName, ownerName: a.ownerName, mobile: a.mobile };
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
      return fail(res, 401, 'Admin password is incorrect.');
    }
    const cookie = await startAdminSession(req);
    return sendJson(res, 200, { ok: true, admin: true }, { 'Set-Cookie': cookie });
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
    return sendJson(res, 200, {
      libraries: rows.map((a) => ({
        id: a.id,
        libraryName: a.libraryName,
        ownerName: a.ownerName,
        mobile: a.mobile,
        emailMasked: maskEmail(a.email),
        studentCount: a.studentCount || 0,
        createdAt: a.createdAt || null,
      })),
    });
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
    const cookie = await startOwnerSession(req, res, created, true);
    return sendJson(res, 201, { account: publicAccount(created) }, { 'Set-Cookie': cookie });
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
      return fail(res, 401, 'Mobile/Email or Password is incorrect.');
    }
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
    const workspace = account ? await db.getWorkspace(account.id) : null;
    const student = workspace
      ? (workspace.data.students || []).find(
          (s) => String(s.studentId).toUpperCase() === studentId && normaliseIdentifier(s.phone || '') === mobile)
      : null;
    if (!account || !student) {
      return fail(res, 401, 'Library, Student ID or Mobile Number does not match our records.');
    }
    const token = newSessionToken();
    const days = 7;
    await db.createStudentSession({
      tokenHash: hashToken(token), accountId: account.id, studentId: student.studentId,
      expiresAt: new Date(Date.now() + days * 24 * 3600 * 1000).toISOString(),
    });
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(req, STUDENT_COOKIE, token, days * 24 * 3600) });
  }

  async function handleStudentMe(req, res) {
    const token = parseCookies(req)[STUDENT_COOKIE];
    if (!token) return fail(res, 401, 'Student sign in required.');
    const session = await db.getStudentSession(hashToken(token));
    if (!session || new Date(session.expiresAt).getTime() < Date.now()) {
      return fail(res, 401, 'Session expired. Please sign in again.');
    }
    const account = await db.getAccountById(session.accountId);
    const workspace = account ? await db.getWorkspace(account.id) : null;
    const student = workspace
      ? (workspace.data.students || []).find((s) => String(s.studentId).toUpperCase() === String(session.studentId).toUpperCase())
      : null;
    if (!account || !student) return fail(res, 401, 'Student record not found. Please contact your library.');
    const attendance = (workspace.data.attendance || [])
      .filter((a) => a.studentId === student.studentId)
      .sort((a, b) => b.date.localeCompare(a.date));
    const payments = (workspace.data.payments || []).filter((p) => p.studentId === student.studentId);
    // Only this student's own data leaves the server.
    return sendJson(res, 200, {
      libraryName: (workspace.data.settings && workspace.data.settings.libraryName) || account.libraryName,
      currency: (workspace.data.settings && workspace.data.settings.currency) || '₹',
      student: {
        studentId: student.studentId, name: student.name, seat: student.seat, shift: student.shift,
        fee: student.fee, paidAmount: student.paidAmount,
        dueAmount: Math.max(0, (student.fee || 0) - (student.paidAmount || 0)),
        dueDate: student.dueDate, joinedDate: student.joinedDate,
      },
      attendance,
      attendanceSummary: {
        present: attendance.filter((a) => a.status === 'present').length,
        absent: attendance.filter((a) => a.status === 'absent').length,
      },
      payments,
    });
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
          return sendJson(res, 200, { admin: true });
        }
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
        const adminDeleteMatch = pathname.match(/^\/api\/admin\/libraries\/([^/]+)$/);
        if (adminDeleteMatch && req.method === 'DELETE') {
          const admin = await requireAdmin(req, res);
          if (!admin) return;
          const removed = await db.deleteAccount(decodeURIComponent(adminDeleteMatch[1]));
          if (!removed) return fail(res, 404, 'Library not found.');
          return sendJson(res, 200, { ok: true, removed: true });
        }
        if (pathname === '/api/libraries' && req.method === 'GET') {
          return sendJson(res, 200, { libraries: await db.listLibraries() });
        }
        if (pathname === '/api/auth/signup' && req.method === 'POST') return await handleSignup(req, res);
        if (pathname === '/api/auth/signin' && req.method === 'POST') return await handleSignin(req, res);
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
        if (pathname === '/api/workspace' && req.method === 'GET') {
          const account = await requireOwner(req, res);
          if (!account) return;
          let workspace = await db.getWorkspace(account.id);
          if (!workspace) workspace = await db.saveWorkspace(account.id, defaultWorkspace(account));
          return sendJson(res, 200, { workspace: workspace.data, version: workspace.version, updatedAt: workspace.updatedAt });
        }
        if (pathname === '/api/workspace' && req.method === 'PUT') {
          const account = await requireOwner(req, res);
          if (!account) return;
          const body = await readBody(req);
          const clean = sanitiseWorkspace(body.workspace, account);
          const saved = await db.saveWorkspace(account.id, clean);
          return sendJson(res, 200, { workspace: saved.data, version: saved.version, updatedAt: saved.updatedAt });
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
