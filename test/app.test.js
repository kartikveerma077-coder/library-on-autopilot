'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { MemoryAdapter } = require('../src/db');
const {
  computeFeeReminders, sanitiseWorkspace, whatsappScheduleDates, applyMonthlyFeeCycle,
  buildWhatsappQueue, normalizeWhatsappPhone,
} = require('../src/workspace');

let server;
let base;
let db;

before(async () => {
  db = new MemoryAdapter();
  server = createApp({ db, env: { NODE_ENV: 'test', ADMIN_SETUP_CODE: 'test-setup-code-123456' } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function req(pathname, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(base + pathname, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, data, cookie: setCookie.split(';')[0], setCookie };
}

const ownerA = {
  libraryName: 'Alpha Study Library', ownerName: 'Owner A',
  mobile: '+91 98765-43210', email: 'Alpha@Example.com',
  password: 'secret1', confirmPassword: 'secret1',
};
const ownerB = {
  libraryName: 'Beta Library', ownerName: 'Owner B',
  mobile: '9123456780', email: '', password: 'secret2', confirmPassword: 'secret2',
};
let cookieA; let cookieB; let accountA;

test('health endpoint', async () => {
  const r = await req('/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
});

test('signup creates a PENDING account: no session, cannot sign in until admin approves', async () => {
  const r = await req('/api/auth/signup', { method: 'POST', body: ownerA });
  assert.equal(r.status, 201);
  assert.equal(r.data.pending, true);
  assert.equal(r.data.approvalStatus, 'pending');
  assert.equal(r.data.account.approvalStatus, 'pending');
  assert.ok(!r.setCookie.includes('loa_session='), 'pending signup must not start a session');
  assert.equal(r.data.account.mobile, '9876543210'); // normalised
  // Owner email/Gmail is hidden in every non-admin response.
  assert.equal(r.data.account.email, undefined);
  assert.ok(!JSON.stringify(r.data).includes('alpha@example.com'));
  accountA = r.data.account;

  // Correct password but still pending -> 403, and library not in portal list.
  const blocked = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'secret1' } });
  assert.equal(blocked.status, 403);
  assert.match(blocked.data.error, /admin approval/i);
  const libsBefore = (await req('/api/libraries')).data.libraries;
  assert.ok(!libsBefore.some((l) => l.libraryName === 'Alpha Study Library'));

  // Admin approval (adapter-level here; admin API approval is tested below).
  await db.updateAccountApproval(accountA.id, 'approved');
  const login = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'secret1', keepSignedIn: true } });
  assert.equal(login.status, 200);
  assert.match(login.setCookie, /HttpOnly/);
  assert.equal(login.data.account.approvalStatus, 'approved');
  cookieA = login.cookie;
  const ws = await req('/api/workspace', { cookie: cookieA });
  assert.equal(ws.status, 200);
  assert.equal(ws.data.workspace.settings.totalSeats, 60);
  assert.equal(ws.data.workspace.students.length, 0); // no seeded demo students
});

test('duplicate signup rejected (same mobile, and same email)', async () => {
  const dupMobile = await req('/api/auth/signup', {
    method: 'POST',
    body: { ...ownerA, mobile: '9876543210', email: 'other@example.com' },
  });
  assert.equal(dupMobile.status, 409);
  const dupEmail = await req('/api/auth/signup', {
    method: 'POST',
    body: { ...ownerA, mobile: '9000000001', email: 'ALPHA@example.com' },
  });
  assert.equal(dupEmail.status, 409);
});

test('signup validation: mobile required, password min 6, confirm must match', async () => {
  assert.equal((await req('/api/auth/signup', { method: 'POST', body: { ...ownerB, mobile: '' } })).status, 400);
  assert.equal((await req('/api/auth/signup', { method: 'POST', body: { ...ownerB, password: '123', confirmPassword: '123' } })).status, 400);
  assert.equal((await req('/api/auth/signup', { method: 'POST', body: { ...ownerB, confirmPassword: 'nope123' } })).status, 400);
});

test('signin: wrong password rejected, mobile and email both work', async () => {
  const wrong = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'wrong-pass' } });
  assert.equal(wrong.status, 401);
  const byMobile = await req('/api/auth/signin', { method: 'POST', body: { identifier: '+91 98765 43210', password: 'secret1', keepSignedIn: true } });
  assert.equal(byMobile.status, 200);
  const byEmail = await req('/api/auth/signin', { method: 'POST', body: { identifier: 'ALPHA@example.com', password: 'secret1' } });
  assert.equal(byEmail.status, 200);
  cookieA = byEmail.cookie;
});

test('unauthenticated data access rejected', async () => {
  assert.equal((await req('/api/workspace')).status, 401);
  assert.equal((await req('/api/workspace', { method: 'PUT', body: { workspace: {} } })).status, 401);
  assert.equal((await req('/api/auth/me')).status, 401);
  assert.equal((await req('/api/student/me')).status, 401);
});

test('workspace persistence + student ID assignment + attendance', async () => {
  const ws = (await req('/api/workspace', { cookie: cookieA })).data.workspace;
  ws.students.push({
    name: 'Rahul Kumar', gender: 'boy', phone: '9812345678', email: '', seat: 5, shift: 'Morning',
    fee: 1000, paidAmount: 600, dueDate: '2020-01-01', joinedDate: '2026-12-01',
    feeCycleMonth: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7),
  });
  ws.students.push({
    name: 'Priya Singh', gender: 'girl', phone: '9812345679', email: '', seat: 6, shift: 'Full-Day',
    fee: 1500, paidAmount: 1500, dueDate: '', joinedDate: '2026-12-02',
  });
  ws.expenses.push({ title: 'Rent', category: 'Rent', amount: 20000, date: '2026-12-01' });
  const saved = await req('/api/workspace', { method: 'PUT', cookie: cookieA, body: { workspace: ws } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.workspace.students[0].studentId, 'STU-001');
  assert.equal(saved.data.workspace.students[1].studentId, 'STU-002');
  // Gender saved (boy = red, girl = blue in the UI; owner colour choice).
  assert.equal(saved.data.workspace.students[0].gender, 'boy');
  assert.equal(saved.data.workspace.students[1].gender, 'girl');

  const ws2 = saved.data.workspace;
  ws2.attendance.push({ date: '2026-12-25', studentId: 'STU-001', status: 'present' });
  ws2.attendance.push({ date: '2026-12-25', studentId: 'STU-002', status: 'absent' });
  const saved2 = await req('/api/workspace', { method: 'PUT', cookie: cookieA, body: { workspace: ws2 } });
  assert.equal(saved2.data.workspace.attendance.length, 2);
  assert.ok(saved2.data.version > saved.data.version);

  const reloaded = await req('/api/workspace', { cookie: cookieA });
  assert.equal(reloaded.data.workspace.students.length, 2);
  assert.equal(reloaded.data.workspace.expenses[0].title, 'Rent');
  // Auto fee reminders computed server-side: only Rahul (due + overdue).
  assert.equal(reloaded.data.reminders.length, 1);
  assert.equal(reloaded.data.reminders[0].studentId, 'STU-001');
  assert.equal(reloaded.data.reminders[0].gender, 'boy');
  assert.equal(reloaded.data.reminders[0].dueAmount, 400);
  assert.equal(reloaded.data.reminders[0].overdue, true);
  assert.ok(reloaded.data.reminders[0].daysOverdue > 0);
});

test('tenant isolation: owner B cannot see owner A data', async () => {
  const signupB = await req('/api/auth/signup', { method: 'POST', body: ownerB });
  assert.equal(signupB.status, 201);
  assert.equal(signupB.data.pending, true);
  assert.equal((await req('/api/auth/signin', { method: 'POST', body: { identifier: '9123456780', password: 'secret2' } })).status, 403);
  await db.updateAccountApproval(signupB.data.account.id, 'approved');
  const loginB = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9123456780', password: 'secret2' } });
  assert.equal(loginB.status, 200);
  cookieB = loginB.cookie;
  const wsB = await req('/api/workspace', { cookie: cookieB });
  assert.equal(wsB.data.workspace.students.length, 0);
  assert.equal(wsB.data.workspace.settings.libraryName, 'Beta Library');
  // Writing as B does not touch A
  const ws = wsB.data.workspace;
  ws.students.push({ name: 'B Student', gender: 'girl', phone: '9000000002', seat: 1, shift: 'Night', fee: 500, paidAmount: 0 });
  await req('/api/workspace', { method: 'PUT', cookie: cookieB, body: { workspace: ws } });
  const wsA = await req('/api/workspace', { cookie: cookieA });
  assert.equal(wsA.data.workspace.students.length, 2);
  assert.ok(!wsA.data.workspace.students.some((s) => s.name === 'B Student'));
});

test('libraries list for student portal dropdown', async () => {
  const r = await req('/api/libraries');
  assert.equal(r.status, 200);
  const names = r.data.libraries.map((l) => l.libraryName);
  assert.ok(names.includes('Alpha Study Library'));
  assert.ok(names.includes('Beta Library'));
  // No sensitive fields leak (mobile or email/Gmail)
  assert.ok(!JSON.stringify(r.data).includes('9876543210'));
  assert.ok(!JSON.stringify(r.data).includes('@'));
  assert.ok(!JSON.stringify(r.data).toLowerCase().includes('alpha@example.com'));
});

test('student portal: correct library + ID + mobile logs in, sees only own data', async () => {
  const login = await req('/api/student/signin', {
    method: 'POST',
    body: { libraryId: accountA.id, studentId: 'stu-001', mobile: '+91 98123 45678' },
  });
  assert.equal(login.status, 200);
  assert.match(login.setCookie, /HttpOnly/);
  const me = await req('/api/student/me', { cookie: login.cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.student.name, 'Rahul Kumar');
  assert.equal(me.data.student.gender, 'boy');
  assert.equal(me.data.student.seat, 5);
  assert.equal(me.data.student.dueAmount, 400);
  assert.equal(me.data.attendanceSummary.present, 1);
  assert.equal(me.data.attendanceSummary.absent, 0);
  // Isolation: Priya's data must not appear anywhere in the response
  assert.ok(!JSON.stringify(me.data).includes('Priya'));
  assert.ok(!JSON.stringify(me.data).includes('9812345679'));
});

test('student portal: wrong mobile / wrong ID / wrong library rejected', async () => {
  const wrongMobile = await req('/api/student/signin', {
    method: 'POST', body: { libraryId: accountA.id, studentId: 'STU-001', mobile: '9000000009' },
  });
  assert.equal(wrongMobile.status, 401);
  const wrongId = await req('/api/student/signin', {
    method: 'POST', body: { libraryId: accountA.id, studentId: 'STU-999', mobile: '9812345678' },
  });
  assert.equal(wrongId.status, 401);
  // Rahul's credentials against Beta Library (where he is not a student)
  const libs = (await req('/api/libraries')).data.libraries;
  const beta = libs.find((l) => l.libraryName === 'Beta Library');
  const wrongLibrary = await req('/api/student/signin', {
    method: 'POST', body: { libraryId: beta.id, studentId: 'STU-001', mobile: '9812345678' },
  });
  assert.equal(wrongLibrary.status, 401);
});

test('student session cannot access owner workspace', async () => {
  const login = await req('/api/student/signin', {
    method: 'POST', body: { libraryId: accountA.id, studentId: 'STU-002', mobile: '9812345679' },
  });
  assert.equal(login.status, 200);
  assert.equal((await req('/api/workspace', { cookie: login.cookie })).status, 401);
});

test('change password, then sign out invalidates session', async () => {
  const wrongCurrent = await req('/api/auth/change-password', {
    method: 'POST', cookie: cookieA, body: { currentPassword: 'nope', newPassword: 'newsecret' },
  });
  assert.equal(wrongCurrent.status, 401);
  const ok = await req('/api/auth/change-password', {
    method: 'POST', cookie: cookieA, body: { currentPassword: 'secret1', newPassword: 'newsecret' },
  });
  assert.equal(ok.status, 200);
  assert.equal((await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'secret1' } })).status, 401);
  assert.equal((await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'newsecret' } })).status, 200);

  await req('/api/auth/signout', { method: 'POST', cookie: cookieA });
  assert.equal((await req('/api/workspace', { cookie: cookieA })).status, 401);
});

/* ---------- Admin ---------- */
let adminCookie;

test('admin: owner/student/no session cannot call admin APIs', async () => {
  const status = await req('/api/admin/status');
  assert.equal(status.status, 200);
  assert.equal(status.data.setupRequired, true);
  assert.equal(status.data.signedIn, false);

  assert.equal((await req('/api/admin/libraries')).status, 401);
  assert.equal((await req(`/api/admin/libraries/${accountA.id}`, { method: 'DELETE' })).status, 401);

  const ownerLogin = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'newsecret' } });
  assert.equal(ownerLogin.status, 200);
  assert.ok(!JSON.stringify(ownerLogin.data).includes('alpha@example.com'));
  assert.equal((await req('/api/admin/libraries', { cookie: ownerLogin.cookie })).status, 401);
  assert.equal((await req(`/api/admin/libraries/${accountA.id}`, { method: 'DELETE', cookie: ownerLogin.cookie })).status, 401);

  const studentLogin = await req('/api/student/signin', {
    method: 'POST', body: { libraryId: accountA.id, studentId: 'STU-001', mobile: '9812345678' },
  });
  assert.equal(studentLogin.status, 200);
  assert.equal((await req('/api/admin/libraries', { cookie: studentLogin.cookie })).status, 401);
  assert.equal((await req('/api/admin/me', { cookie: studentLogin.cookie })).status, 401);
});

test('admin setup: wrong code rejected, correct code works, then setup disabled', async () => {
  const wrong = await req('/api/admin/setup', {
    method: 'POST', body: { setupCode: 'wrong-code', password: 'adminpass1', confirmPassword: 'adminpass1' },
  });
  assert.equal(wrong.status, 401);
  assert.equal((await req('/api/admin/status')).data.setupRequired, true);

  const shortPw = await req('/api/admin/setup', {
    method: 'POST', body: { setupCode: 'test-setup-code-123456', password: 'short', confirmPassword: 'short' },
  });
  assert.equal(shortPw.status, 400);

  const ok = await req('/api/admin/setup', {
    method: 'POST', body: { setupCode: 'test-setup-code-123456', password: 'adminpass1', confirmPassword: 'adminpass1' },
  });
  assert.equal(ok.status, 201);
  assert.match(ok.setCookie, /loa_admin_session=/);
  assert.match(ok.setCookie, /HttpOnly/);
  adminCookie = ok.cookie;

  const again = await req('/api/admin/setup', {
    method: 'POST', body: { setupCode: 'test-setup-code-123456', password: 'otherpass1', confirmPassword: 'otherpass1' },
  });
  assert.equal(again.status, 409);
  assert.equal((await req('/api/admin/status', { cookie: adminCookie })).data.setupRequired, false);
  assert.equal((await req('/api/admin/status', { cookie: adminCookie })).data.signedIn, true);
});

test('admin list: libraries, student counts, email masked only', async () => {
  const r = await req('/api/admin/libraries', { cookie: adminCookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.libraries.length, 2);
  const alpha = r.data.libraries.find((l) => l.libraryName === 'Alpha Study Library');
  const beta = r.data.libraries.find((l) => l.libraryName === 'Beta Library');
  assert.equal(alpha.ownerName, 'Owner A');
  assert.equal(alpha.mobile, '9876543210');
  assert.equal(alpha.studentCount, 2);
  assert.equal(beta.studentCount, 1);
  assert.ok(alpha.createdAt);
  assert.equal(alpha.approvalStatus, 'approved');
  assert.equal(beta.approvalStatus, 'approved');
  assert.equal(alpha.monthlyFee, 0);
  assert.equal(alpha.feeDue, false);
  assert.equal(r.data.pendingCount, 0);
  assert.equal(alpha.emailMasked, 'a***@example.com');
  assert.ok(!JSON.stringify(r.data).includes('alpha@example.com'));
  assert.equal(alpha.email, undefined);

  const search = await req('/api/admin/libraries?q=beta', { cookie: adminCookie });
  assert.equal(search.data.libraries.length, 1);
  assert.equal(search.data.libraries[0].libraryName, 'Beta Library');
});

test('admin signin: wrong password rejected, right password works', async () => {
  assert.equal((await req('/api/admin/signin', { method: 'POST', body: { password: 'wrong-admin' } })).status, 401);
  const ok = await req('/api/admin/signin', { method: 'POST', body: { password: 'adminpass1' } });
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /HttpOnly/);
  adminCookie = ok.cookie;
  assert.equal((await req('/api/admin/me', { cookie: adminCookie })).status, 200);
});

test('admin removes one library: owner locked out, other library unaffected', async () => {
  const list = (await req('/api/admin/libraries', { cookie: adminCookie })).data.libraries;
  const beta = list.find((l) => l.libraryName === 'Beta Library');
  const removed = await req(`/api/admin/libraries/${beta.id}`, { method: 'DELETE', cookie: adminCookie });
  assert.equal(removed.status, 200);

  // Removed owner cannot sign in, old session dead, library gone from portal list
  assert.equal((await req('/api/auth/signin', { method: 'POST', body: { identifier: '9123456780', password: 'secret2' } })).status, 401);
  assert.equal((await req('/api/workspace', { cookie: cookieB })).status, 401);
  const libs = (await req('/api/libraries')).data.libraries;
  assert.ok(!libs.some((l) => l.libraryName === 'Beta Library'));
  assert.ok(libs.some((l) => l.libraryName === 'Alpha Study Library'));
  assert.ok(!JSON.stringify(libs).includes('@'));
  const studentGone = await req('/api/student/signin', {
    method: 'POST', body: { libraryId: beta.id, studentId: 'STU-001', mobile: '9000000002' },
  });
  assert.equal(studentGone.status, 401);

  // Other library unaffected
  assert.equal((await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'newsecret' } })).status, 200);
  const after = (await req('/api/admin/libraries', { cookie: adminCookie })).data.libraries;
  assert.equal(after.length, 1);
  assert.equal(after[0].libraryName, 'Alpha Study Library');
  // Removing again is a 404
  assert.equal((await req(`/api/admin/libraries/${beta.id}`, { method: 'DELETE', cookie: adminCookie })).status, 404);
});


test('admin approval flow: pending owner cannot login, approve allows, reject blocks', async () => {
  const ownerC = {
    libraryName: 'Gamma Library', ownerName: 'Owner C',
    mobile: '9000000011', email: '', password: 'secret3', confirmPassword: 'secret3',
  };
  const signupC = await req('/api/auth/signup', { method: 'POST', body: ownerC });
  assert.equal(signupC.status, 201);
  assert.equal(signupC.data.pending, true);
  const idC = signupC.data.account.id;
  assert.equal((await req('/api/auth/signin', { method: 'POST', body: { identifier: '9000000011', password: 'secret3' } })).status, 403);
  assert.ok(!(await req('/api/libraries')).data.libraries.some((l) => l.libraryName === 'Gamma Library'));

  const list = await req('/api/admin/libraries', { cookie: adminCookie });
  assert.equal(list.data.pendingCount, 1);
  assert.equal(list.data.libraries.find((l) => l.id === idC).approvalStatus, 'pending');

  // Owner session cannot approve; only admin can.
  const ownerLogin = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'newsecret' } });
  assert.equal((await req(`/api/admin/libraries/${idC}/approve`, { method: 'POST', cookie: ownerLogin.cookie, body: {} })).status, 401);
  assert.equal((await req(`/api/admin/libraries/${idC}/approve`, { method: 'POST', body: {} })).status, 401);

  const approved = await req(`/api/admin/libraries/${idC}/approve`, { method: 'POST', cookie: adminCookie, body: {} });
  assert.equal(approved.status, 200);
  assert.equal(approved.data.approvalStatus, 'approved');
  const loginC = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9000000011', password: 'secret3' } });
  assert.equal(loginC.status, 200);
  assert.ok((await req('/api/libraries')).data.libraries.some((l) => l.libraryName === 'Gamma Library'));

  // Reject after approval blocks login and kills the live session.
  const rejected = await req(`/api/admin/libraries/${idC}/reject`, { method: 'POST', cookie: adminCookie, body: {} });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.approvalStatus, 'rejected');
  assert.equal((await req('/api/auth/signin', { method: 'POST', body: { identifier: '9000000011', password: 'secret3' } })).status, 403);
  assert.equal((await req('/api/workspace', { cookie: loginC.cookie })).status, 401);
  assert.ok(!(await req('/api/libraries')).data.libraries.some((l) => l.libraryName === 'Gamma Library'));
  // Student portal also blocked for a rejected library.
  assert.equal((await req('/api/student/signin', {
    method: 'POST', body: { libraryId: idC, studentId: 'STU-001', mobile: '9000000011' },
  })).status, 401);

  // Clean up so later counts stay as before.
  assert.equal((await req(`/api/admin/libraries/${idC}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
});

test('admin monthly owner fee: set, due, notify owner, mark paid/unpaid', async () => {
  const ownerLogin = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9876543210', password: 'newsecret' } });
  assert.equal(ownerLogin.status, 200);
  const cookie = ownerLogin.cookie;

  // Owner cannot set own fee / notify self.
  assert.equal((await req(`/api/admin/libraries/${accountA.id}/monthly-fee`, { method: 'POST', cookie, body: { amount: 1 } })).status, 401);
  assert.equal((await req(`/api/admin/libraries/${accountA.id}/notify`, { method: 'POST', cookie, body: {} })).status, 401);

  const set = await req(`/api/admin/libraries/${accountA.id}/monthly-fee`, {
    method: 'POST', cookie: adminCookie, body: { amount: 499 },
  });
  assert.equal(set.status, 200);
  assert.equal(set.data.monthlyFee, 499);
  assert.equal(set.data.feeDue, true);
  assert.equal(set.data.feePaid, false);
  assert.match(set.data.month, /^\d{4}-\d{2}$/);

  const notify = await req(`/api/admin/libraries/${accountA.id}/notify`, {
    method: 'POST', cookie: adminCookie, body: {},
  });
  assert.equal(notify.status, 201);
  assert.match(notify.data.notification.message, /499/);
  assert.equal(notify.data.notification.month, set.data.month);

  // Owner sees the in-app notification + due banner data.
  const notices = await req('/api/owner/notices', { cookie });
  assert.equal(notices.status, 200);
  assert.equal(notices.data.monthlyFee, 499);
  assert.equal(notices.data.feeDue, true);
  assert.equal(notices.data.unreadCount, 1);
  assert.equal(notices.data.notifications.length, 1);
  assert.match(notices.data.notifications[0].message, /Alpha Study Library/);
  // Another tenant / anonymous cannot read them.
  assert.equal((await req('/api/owner/notices')).status, 401);

  await req('/api/owner/notices/read', { method: 'POST', cookie });
  assert.equal((await req('/api/owner/notices', { cookie })).data.unreadCount, 0);

  // Admin list shows fee due + last notification (read).
  let alpha = (await req('/api/admin/libraries', { cookie: adminCookie })).data.libraries
    .find((l) => l.id === accountA.id);
  assert.equal(alpha.monthlyFee, 499);
  assert.equal(alpha.feeDue, true);
  assert.ok(alpha.lastNotification);
  assert.ok(alpha.lastNotification.readAt);

  // Mark paid -> no longer due for owner or admin.
  const paid = await req(`/api/admin/libraries/${accountA.id}/fee-paid`, {
    method: 'POST', cookie: adminCookie, body: { paid: true },
  });
  assert.equal(paid.status, 200);
  assert.equal(paid.data.feePaid, true);
  assert.equal(paid.data.feeDue, false);
  const notices2 = await req('/api/owner/notices', { cookie });
  assert.equal(notices2.data.feeDue, false);
  assert.equal(notices2.data.feePaid, true);

  // Mark unpaid -> due again; then paid again to leave a clean state.
  const unpaid = await req(`/api/admin/libraries/${accountA.id}/fee-paid`, {
    method: 'POST', cookie: adminCookie, body: { paid: false },
  });
  assert.equal(unpaid.data.feeDue, true);
  await req(`/api/admin/libraries/${accountA.id}/fee-paid`, { method: 'POST', cookie: adminCookie, body: { paid: true } });
  alpha = (await req('/api/admin/libraries', { cookie: adminCookie })).data.libraries
    .find((l) => l.id === accountA.id);
  assert.equal(alpha.feePaid, true);
  assert.equal(alpha.feeDue, false);
});

test('existing/legacy owners default to approved (no lockout on migration)', async () => {
  const legacyDb = new MemoryAdapter();
  // Account inserted without approvalStatus = pre-feature production row.
  const legacy = await legacyDb.createAccount({
    id: 'legacy-1', libraryName: 'Legacy Library', ownerName: 'Old Owner',
    mobile: '9000000099', email: null, passwordHash: 'x', createdAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(legacy.approvalStatus, 'approved');
  assert.equal(legacy.monthlyFee, 0);
  const libs = await legacyDb.listLibraries();
  assert.deepEqual(libs, [{ id: 'legacy-1', libraryName: 'Legacy Library' }]);
});

test('gender sanitising + reminder ordering (overdue first)', () => {
  const account = { libraryName: 'L', ownerName: 'O' };
  const ws = sanitiseWorkspace({
    settings: {},
    students: [
      { name: 'No Gender', phone: '1', fee: 100, paidAmount: 0 },
      { name: 'Girl One', gender: 'GIRL', phone: '2', fee: 100, paidAmount: 0 },
      { name: 'Bad Gender', gender: 'other', phone: '3', fee: 100, paidAmount: 0 },
    ],
  }, account);
  assert.equal(ws.students[0].gender, 'unknown'); // legacy backfill, neutral
  assert.equal(ws.students[1].gender, 'girl');
  assert.equal(ws.students[2].gender, 'unknown');

  const reminders = computeFeeReminders([
    { studentId: 'STU-001', name: 'Future', gender: 'boy', fee: 1000, paidAmount: 0, dueDate: '2026-02-01' },
    { studentId: 'STU-002', name: 'Overdue Small', gender: 'girl', fee: 500, paidAmount: 0, dueDate: '2026-01-05' },
    { studentId: 'STU-003', name: 'Overdue Older', gender: 'boy', fee: 300, paidAmount: 0, dueDate: '2026-01-01' },
    { studentId: 'STU-004', name: 'No Date', gender: 'girl', fee: 2000, paidAmount: 0, dueDate: '' },
    { studentId: 'STU-005', name: 'Paid', gender: 'boy', fee: 1000, paidAmount: 1000, dueDate: '2026-01-01' },
  ], '2026-01-10');
  assert.deepEqual(reminders.map((r) => r.studentId), ['STU-003', 'STU-002', 'STU-001', 'STU-004']);
  assert.equal(reminders[0].overdue, true);
  assert.equal(reminders[0].daysOverdue, 9);
  assert.equal(reminders[2].overdue, false);
});

test('admin change password + sign out', async () => {
  assert.equal((await req('/api/admin/change-password', {
    method: 'POST', cookie: adminCookie, body: { currentPassword: 'nope', newPassword: 'adminpass2', confirmPassword: 'adminpass2' },
  })).status, 401);
  assert.equal((await req('/api/admin/change-password', {
    method: 'POST', cookie: adminCookie, body: { currentPassword: 'adminpass1', newPassword: 'adminpass2', confirmPassword: 'adminpass2' },
  })).status, 200);
  assert.equal((await req('/api/admin/signin', { method: 'POST', body: { password: 'adminpass1' } })).status, 401);
  const ok = await req('/api/admin/signin', { method: 'POST', body: { password: 'adminpass2' } });
  assert.equal(ok.status, 200);
  await req('/api/admin/signout', { method: 'POST', cookie: ok.cookie });
  assert.equal((await req('/api/admin/me', { cookie: ok.cookie })).status, 401);
  assert.equal((await req('/api/admin/libraries', { cookie: ok.cookie })).status, 401);
});

test('admin setup in production requires a strong ADMIN_SETUP_CODE', async () => {
  for (const env of [
    { NODE_ENV: 'production' },
    { NODE_ENV: 'production', ADMIN_SETUP_CODE: 'short' },
    { NODE_ENV: 'production', ADMIN_SETUP_CODE: 'dev-admin-setup' },
  ]) {
    const srv = createApp({ db: new MemoryAdapter(), env });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/admin/setup`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setupCode: env.ADMIN_SETUP_CODE || 'anything', password: 'adminpass1', confirmPassword: 'adminpass1' }),
      });
      assert.equal(res.status, 503);
    } finally { srv.close(); }
  }
});

/* ---------- v2 upgrade ---------- */
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FileAdapter, PgAdapter } = require('../src/db');
const {
  defaultWorkspace, computeAnalytics, computeFinance, calculateProRata, shiftsOverlap,
} = require('../src/workspace');
const { totpCode } = require('../src/security');

test('v2 legacy migration: seat layout, default shifts, boy red / girl blue, secrets dropped', () => {
  const account = { libraryName: 'Legacy', ownerName: 'Owner' };
  const ws = sanitiseWorkspace({
    settings: { totalSeats: 10, libraryName: 'Legacy' },
    students: [{
      name: 'Old Student', gender: 'male', phone: '9811111111', seat: 3, shift: 'Night',
      fee: 800, paidAmount: 800, joinedDate: '2026-01-05',
    }],
    integrationSettings: {
      whatsapp: { enabled: true, senderName: 'Lib', accessToken: 'SHOULD-NOT-STORE' },
      razorpay: { enabled: true, keySecret: 'SHOULD-NOT-STORE' },
    },
  }, account);
  assert.equal(ws.schemaVersion, 2);
  assert.equal(ws.seatLayout.seats.length, 10);
  assert.equal(ws.seatLayout.seats[2].id, 'SEAT-3');
  assert.deepEqual(ws.shifts.map((s) => s.name),
    ['Morning', 'Evening', 'Night', 'Full-Day', 'Exam Preparation', 'Custom']);
  assert.equal(ws.shifts[0].startTime, '06:00');
  assert.equal(ws.shifts[3].endTime, '23:59');
  // Owner's colour choice: boy/male RED, girl/female BLUE.
  assert.equal(ws.settings.seatColors.male, '#dc2626');
  assert.equal(ws.settings.seatColors.female, '#2563eb');
  assert.equal(ws.settings.seatColors.available, '#16a34a');
  const st = ws.students[0];
  assert.equal(st.gender, 'boy'); // 'male' normalised, value unchanged for UI
  assert.equal(st.seat, 3);
  assert.equal(st.seatId, 'SEAT-3');
  assert.equal(st.shiftId, 'night');
  assert.equal(st.admissionDate, '2026-01-05'); // alias of joinedDate
  assert.equal(st.membershipStatus, 'active');
  assert.deepEqual(st.history, []);
  assert.ok(!JSON.stringify(ws).includes('SHOULD-NOT-STORE'));
  assert.equal(ws.integrationSettings.whatsapp, undefined); // simple WhatsApp needs no integration settings

  const fresh = defaultWorkspace(account);
  assert.equal(fresh.seatLayout.seats.length, 60);
  assert.equal(fresh.students.length, 0);

  // Shift overlap: adjacent shifts share a seat, overlapping do not.
  const byName = Object.fromEntries(ws.shifts.map((s) => [s.name, s]));
  assert.equal(shiftsOverlap(byName.Morning, byName.Evening), false);
  assert.equal(shiftsOverlap(byName.Morning, byName['Full-Day']), true);
  assert.equal(shiftsOverlap(
    { startTime: '22:00', endTime: '06:00' }, { startTime: '05:00', endTime: '07:00' }), true);

  // Pro-rata: join 16 Jan, fee 3100, 31-day month -> 16 billable days.
  const proRata = calculateProRata({ fee: 3100, admissionDate: '2026-01-16' });
  assert.equal(proRata.billableDays, 16);
  assert.equal(proRata.amount, 1600);
  const withHoliday = calculateProRata({
    fee: 3100, admissionDate: '2026-01-16', holidays: ['2026-01-26'],
  });
  assert.equal(withHoliday.billableDays, 15);
  assert.equal(withHoliday.amount, 1500);
});

let cookieD; let accountD;
const todayStr = new Date().toISOString().slice(0, 10);
const thisMonth = todayStr.slice(0, 7);

test('v2 expanded workspace + analytics from real data', async () => {
  const signup = await req('/api/auth/signup', {
    method: 'POST',
    body: {
      libraryName: 'Delta Library', ownerName: 'Owner D', mobile: '9000000022',
      email: 'delta@example.com', password: 'secret4', confirmPassword: 'secret4',
    },
  });
  assert.equal(signup.status, 201);
  accountD = signup.data.account;
  assert.equal(accountD.planId, null);
  assert.equal(accountD.subscriptionStatus, 'active');
  await db.updateAccountApproval(accountD.id, 'approved');
  const login = await req('/api/auth/signin', {
    method: 'POST', body: { identifier: '9000000022', password: 'secret4' },
  });
  assert.equal(login.status, 200);
  cookieD = login.cookie;

  const workspace = {
    settings: {
      libraryName: 'Delta Library', ownerName: 'Owner D', totalSeats: 10,
      address: 'MG Road', contactPhone: '9000000022', rules: 'Keep silent',
      timings: '6 AM - 11 PM', lateFeePerDay: 10, lateFeeGraceDays: 0,
      proRata: { holidays: [], rounding: 'nearest', billingDays: 0 },
    },
    students: [
      {
        name: 'Delta Boy', gender: 'boy', phone: '9822222222', seat: 1, shift: 'Morning',
        fee: 1000, paidAmount: 400, dueDate: '2020-01-01', admissionDate: todayStr,
        feeCycleMonth: todayStr.slice(0, 7),
        dob: '2005-05-05', address: 'Hostel A', emergencyContact: 'Parent 9833333333',
        securityDeposit: 500, whatsappConsent: true,
      },
      {
        name: 'Delta Girl', gender: 'girl', phone: '9844444444', seat: 2, shift: 'Full-Day',
        fee: 1500, paidAmount: 1500, admissionDate: todayStr,
      },
      {
        name: 'Delta Inactive', gender: 'girl', phone: '9855555555', seat: 3, shift: 'Night',
        fee: 900, paidAmount: 0, dueDate: '2020-01-01', membershipStatus: 'inactive',
      },
    ],
    payments: [
      { studentId: 'STU-001', amount: 400, method: 'UPI', date: todayStr, type: 'fee', status: 'paid' },
      { studentId: 'STU-001', amount: 500, method: 'Cash', date: todayStr, type: 'security-deposit', status: 'paid' },
    ],
    incomeEntries: [{ title: 'Locker rent', category: 'Other', amount: 200, date: todayStr }],
    expenses: [{ title: 'Electricity', category: 'Electricity', amount: 300, date: todayStr }],
    broadcasts: [{ title: 'Welcome', message: 'Welcome to Delta Library', audience: 'all', type: 'announcement' }],
  };
  const saved = await req('/api/workspace', { method: 'PUT', cookie: cookieD, body: { workspace } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.workspace.schemaVersion, 2);
  assert.equal(saved.data.workspace.students[0].emergencyContact, 'Parent 9833333333');
  assert.equal(saved.data.workspace.students[0].securityDeposit, 500);
  assert.equal(saved.data.workspace.payments[1].type, 'security-deposit');

  const analytics = saved.data.analytics;
  assert.equal(analytics.month, thisMonth);
  assert.equal(analytics.kpis.totalSeats, 10);
  assert.equal(analytics.kpis.occupiedSeats, 2); // inactive student not counted
  assert.equal(analytics.kpis.availableSeats, 8);
  assert.equal(analytics.kpis.activeStudents, 2);
  assert.equal(analytics.kpis.admissionsThisMonth, 2);
  assert.equal(analytics.kpis.dueCount, 1); // inactive excluded from reminders
  assert.equal(analytics.finance.monthRevenue, 600); // 400 fee + 200 income, deposit excluded
  assert.equal(analytics.finance.deposits, 500);
  assert.equal(analytics.finance.monthExpenses, 300);
  assert.equal(analytics.finance.netProfit, 300);
  assert.equal(analytics.series.monthly.length, 12);
  assert.ok(analytics.insights.some((i) => i.type === 'vacant-seats'));

  const finance = computeFinance(saved.data.workspace, thisMonth);
  assert.equal(finance.todayRevenue, 600);
  const reminders = saved.data.reminders;
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].status, 'overdue');
  assert.equal(reminders[0].partial, true);
  assert.ok(reminders[0].lateFee > 0);
  assert.equal(reminders[0].totalDue, reminders[0].dueAmount + reminders[0].lateFee);
});

test('v2 seat/shift conflict prevention returns 409', async () => {
  const ws = (await req('/api/workspace', { cookie: cookieD })).data.workspace;
  const conflict = structuredClone(ws);
  conflict.students.push({
    name: 'Clash Student', gender: 'boy', phone: '9866666666', seat: 1, shift: 'Full-Day',
    fee: 1000, paidAmount: 0,
  });
  const clash = await req('/api/workspace', { method: 'PUT', cookie: cookieD, body: { workspace: conflict } });
  assert.equal(clash.status, 409);
  assert.match(clash.data.error, /Seat 1 conflict/);

  // Same seat, adjacent non-overlapping shift (Morning -> Evening) is fine.
  const adjacent = structuredClone(ws);
  adjacent.students.push({
    name: 'Evening Student', gender: 'girl', phone: '9877777777', seat: 1, shift: 'Evening',
    fee: 700, paidAmount: 700,
  });
  const ok = await req('/api/workspace', { method: 'PUT', cookie: cookieD, body: { workspace: adjacent } });
  assert.equal(ok.status, 200);

  // Unavailable seat cannot be assigned to an active student.
  const unavailable = structuredClone(ok.data.workspace);
  unavailable.seatLayout.seats.find((seat) => seat.id === 'SEAT-5').status = 'unavailable';
  unavailable.students.push({
    name: 'Blocked Student', gender: 'boy', phone: '9888888888', seat: 5, shift: 'Morning',
    fee: 700, paidAmount: 0,
  });
  const blocked = await req('/api/workspace', {
    method: 'PUT', cookie: cookieD, body: { workspace: unavailable },
  });
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.error, /unavailable/);
});

test('v2 student chat isolation + owner reply/resolve + admin complaints', async () => {
  const studentLogin = await req('/api/student/signin', {
    method: 'POST', body: { libraryId: accountD.id, studentId: 'STU-001', mobile: '9822222222' },
  });
  assert.equal(studentLogin.status, 200);
  const me = await req('/api/student/me', { cookie: studentLogin.cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.branding.address, 'MG Road');
  assert.equal(me.data.student.securityDeposit, 500);
  assert.equal(me.data.paymentStatus.status, 'overdue');
  assert.ok(me.data.broadcasts.some((b) => b.message.includes('Welcome to Delta')));
  assert.ok(!JSON.stringify(me.data).includes('Delta Girl'));

  const sent = await req('/api/student/messages', {
    method: 'POST', cookie: studentLogin.cookie,
    body: { subject: 'Fan not working', category: 'complaint', message: 'Fan near seat 1 is not working.' },
  });
  assert.equal(sent.status, 201);
  const conversationId = sent.data.conversation.id;

  // Another student sees nothing and cannot append to this conversation.
  const otherLogin = await req('/api/student/signin', {
    method: 'POST', body: { libraryId: accountD.id, studentId: 'STU-002', mobile: '9844444444' },
  });
  assert.equal(otherLogin.status, 200);
  const otherMessages = await req('/api/student/messages', { cookie: otherLogin.cookie });
  assert.equal(otherMessages.data.conversations.length, 0);
  assert.equal((await req('/api/student/messages', {
    method: 'POST', cookie: otherLogin.cookie,
    body: { conversationId, message: 'Trying to intrude' },
  })).status, 404);

  // Owner sees, replies, resolves.
  const ownerList = await req('/api/owner/conversations', { cookie: cookieD });
  assert.equal(ownerList.status, 200);
  assert.equal(ownerList.data.openCount, 1);
  const reply = await req(`/api/owner/conversations/${conversationId}/reply`, {
    method: 'POST', cookie: cookieD, body: { message: 'Electrician will come tomorrow.' },
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.data.conversation.messages.at(-1).sender, 'owner');
  const resolved = await req(`/api/owner/conversations/${conversationId}/resolve`, {
    method: 'POST', cookie: cookieD, body: {},
  });
  assert.equal(resolved.data.conversation.status, 'resolved');

  const studentView = await req('/api/student/messages', { cookie: studentLogin.cookie });
  assert.equal(studentView.data.conversations[0].status, 'resolved');
  assert.ok(JSON.stringify(studentView.data).includes('Electrician'));

  // Admin complaints aggregate across libraries.
  const adminLogin = await req('/api/admin/signin', { method: 'POST', body: { password: 'adminpass2' } });
  assert.equal(adminLogin.status, 200);
  adminCookie = adminLogin.cookie;
  const complaints = await req('/api/admin/complaints?category=complaint', { cookie: adminCookie });
  assert.equal(complaints.status, 200);
  assert.ok(complaints.data.complaints.some(
    (c) => c.id === conversationId && c.libraryName === 'Delta Library'));
  assert.equal((await req('/api/admin/complaints')).status, 401);
});

test('v2 admin plans, settings, announcement, overview, audit', async () => {
  const plan = await req('/api/admin/plans', {
    method: 'POST', cookie: adminCookie,
    body: { name: 'Pro', monthlyFee: 999, maxSeats: 200, features: ['Analytics', 'WhatsApp'] },
  });
  assert.equal(plan.status, 201);
  assert.equal(plan.data.plan.id, 'pro');

  const assigned = await req(`/api/admin/libraries/${accountD.id}/plan`, {
    method: 'POST', cookie: adminCookie, body: { planId: 'pro', subscriptionStatus: 'active' },
  });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.data.planId, 'pro');
  assert.equal(assigned.data.monthlyFee, 999); // taken from the plan

  const libraries = await req('/api/admin/libraries', { cookie: adminCookie });
  const delta = libraries.data.libraries.find((l) => l.id === accountD.id);
  assert.equal(delta.planId, 'pro');
  assert.equal(delta.subscriptionStatus, 'active');
  assert.equal(delta.seatCount, 10);
  assert.equal(delta.activeStudentCount, 3);

  const settingsPut = await req('/api/admin/settings', {
    method: 'PUT', cookie: adminCookie,
    body: {
      settings: {
        branding: { platformName: 'HML Library', supportEmail: 'help@example.com' },
        integrations: { razorpay: { enabled: true, accessToken: 'SHOULD-NOT-STORE' } },
      },
    },
  });
  assert.equal(settingsPut.status, 200);
  assert.ok(!JSON.stringify(settingsPut.data).includes('SHOULD-NOT-STORE'));
  assert.equal(settingsPut.data.settings.plans.length, 1); // plans preserved

  const announcement = await req('/api/admin/announcements', {
    method: 'POST', cookie: adminCookie,
    body: { title: 'Holiday notice', message: 'Platform maintenance on Sunday.' },
  });
  assert.equal(announcement.status, 201);
  assert.ok(announcement.data.recipients >= 2); // Alpha + Delta approved

  const centre = await req('/api/owner/notifications', { cookie: cookieD });
  assert.equal(centre.status, 200);
  assert.ok(centre.data.notifications.some(
    (n) => n.type === 'announcement' && n.message.includes('maintenance')));
  assert.ok(centre.data.notifications.some((n) => n.type === 'fee-due')); // derived
  assert.ok(centre.data.unreadCount >= 1);
  await req('/api/owner/notifications/read', { method: 'POST', cookie: cookieD });

  const overview = await req('/api/admin/overview', { cookie: adminCookie });
  assert.equal(overview.status, 200);
  assert.ok(overview.data.libraries.approved >= 2);
  assert.ok(overview.data.students.total >= 5);
  assert.ok(overview.data.revenue.expectedThisMonth >= 999);
  assert.equal(overview.data.planDistribution.pro, 1);
  assert.equal(overview.data.integrations.whatsapp, undefined);

  const audit = await req('/api/admin/audit?limit=100', { cookie: adminCookie });
  assert.equal(audit.status, 200);
  const actions = audit.data.audit.map((a) => a.action);
  assert.ok(actions.includes('admin.plan.upsert'));
  assert.ok(actions.includes('admin.announcement'));
  assert.ok(actions.includes('admin.library.plan'));
  assert.ok(audit.data.loginEvents.length > 0);
  // Identifiers masked in login events; no full mobile/email, no passwords.
  const auditJson = JSON.stringify(audit.data);
  assert.ok(!auditJson.includes('9000000022'));
  assert.ok(!auditJson.includes('delta@example.com'));
  assert.ok(!auditJson.includes('secret4'));
});

test('v2 suspend blocks owner + student, reactivate restores', async () => {
  const suspended = await req(`/api/admin/libraries/${accountD.id}/suspend`, {
    method: 'POST', cookie: adminCookie, body: {},
  });
  assert.equal(suspended.status, 200);
  assert.equal(suspended.data.approvalStatus, 'suspended');
  assert.equal((await req('/api/workspace', { cookie: cookieD })).status, 401); // session killed
  const blocked = await req('/api/auth/signin', {
    method: 'POST', body: { identifier: '9000000022', password: 'secret4' },
  });
  assert.equal(blocked.status, 403);
  assert.match(blocked.data.error, /suspended/i);
  assert.equal((await req('/api/student/signin', {
    method: 'POST', body: { libraryId: accountD.id, studentId: 'STU-001', mobile: '9822222222' },
  })).status, 401);
  assert.ok(!(await req('/api/libraries')).data.libraries.some((l) => l.id === accountD.id));

  const reactivated = await req(`/api/admin/libraries/${accountD.id}/reactivate`, {
    method: 'POST', cookie: adminCookie, body: {},
  });
  assert.equal(reactivated.data.approvalStatus, 'approved');
  const login = await req('/api/auth/signin', {
    method: 'POST', body: { identifier: '9000000022', password: 'secret4' },
  });
  assert.equal(login.status, 200);
  cookieD = login.cookie;
});

test('v2 integrations: honest 503 when not configured, nothing simulated', async () => {
  const status = await req('/api/integrations/status', { cookie: cookieD });
  assert.equal(status.status, 200);
  assert.equal(status.data.integrations.whatsapp, undefined); // simple WhatsApp: no setup/status
  for (const key of ['razorpay', 'email', 'customDomain']) {
    assert.equal(status.data.integrations[key].configured, false);
    assert.equal(status.data.integrations[key].live, false);
    assert.equal(status.data.integrations[key].status, 'not-configured');
    assert.ok(status.data.integrations[key].requiredEnv.length > 0);
  }
  // Removed server-sending endpoints stay removed (simple WhatsApp only).
  for (const [method, pathName] of [
    ['POST', '/api/owner/whatsapp/send'],
    ['POST', '/api/owner/whatsapp/reminders'],
    ['POST', '/api/owner/whatsapp/test'],
    ['GET', '/api/cron/whatsapp-reminders'],
    ['POST', '/api/cron/whatsapp-reminders'],
  ]) {
    const gone = await req(pathName, { method, cookie: cookieD, body: method === 'GET' ? undefined : {} });
    assert.equal(gone.status, 404, `${method} ${pathName} should be removed`);
  }

  const rz = await req('/api/owner/payments/razorpay/order', {
    method: 'POST', cookie: cookieD, body: { amount: 1000 },
  });
  assert.equal(rz.status, 503);
  assert.deepEqual(rz.data.requiredEnv, ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET']);

  const reset = await req('/api/auth/password-reset/request', {
    method: 'POST', body: { email: 'delta@example.com' },
  });
  assert.equal(reset.status, 503);
  assert.deepEqual(reset.data.requiredEnv, ['RESEND_API_KEY', 'EMAIL_FROM']);
});

test('v2 password reset confirm: hashed one-time token, sessions killed', async () => {
  const token = 'test-reset-token-value';
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await db.createPasswordReset({
    tokenHash, accountId: accountD.id,
    expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    createdAt: new Date().toISOString(),
  });
  assert.equal((await req('/api/auth/password-reset/confirm', {
    method: 'POST', body: { token: 'wrong-token', newPassword: 'newsecret4' },
  })).status, 400);
  const ok = await req('/api/auth/password-reset/confirm', {
    method: 'POST', body: { token, newPassword: 'newsecret4' },
  });
  assert.equal(ok.status, 200);
  // Token is one-time.
  assert.equal((await req('/api/auth/password-reset/confirm', {
    method: 'POST', body: { token, newPassword: 'another123' },
  })).status, 400);
  assert.equal((await req('/api/workspace', { cookie: cookieD })).status, 401);
  const login = await req('/api/auth/signin', {
    method: 'POST', body: { identifier: '9000000022', password: 'newsecret4' },
  });
  assert.equal(login.status, 200);
  cookieD = login.cookie;
});

test('v2 file adapter persists new state; pg adapter has method parity', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loa-test-'));
  const file = path.join(dir, 'data.json');
  const fileDb = new FileAdapter(file);
  await fileDb.init();
  await fileDb.createAccount({
    id: 'file-1', libraryName: 'File Library', ownerName: 'F',
    mobile: '9000000033', email: null, passwordHash: 'x',
    planId: 'pro', subscriptionStatus: 'trial', createdAt: new Date().toISOString(),
  });
  await fileDb.setPlatformSettings({ branding: { platformName: 'X' }, plans: [] });
  await fileDb.createAudit({ id: 'a1', action: 'test', actorType: 'admin', actorId: null, details: {} });
  await fileDb.createPasswordReset({
    tokenHash: 'hash1', accountId: 'file-1',
    expiresAt: new Date(Date.now() + 60000).toISOString(), createdAt: new Date().toISOString(),
  });
  await fileDb.createAdmin({ passwordHash: 'x', createdAt: new Date().toISOString() });
  await fileDb.updateAdminMfa({ mfaSecret: 'SECRET', mfaEnabled: true, recoveryCodeHashes: ['h1'] });
  await fileDb.createNotification({
    id: 'n1', accountId: 'file-1', message: 'hi', type: 'announcement', title: 'T',
    createdAt: new Date().toISOString(),
  });

  const reloaded = new FileAdapter(file);
  await reloaded.init();
  const account = await reloaded.getAccountById('file-1');
  assert.equal(account.planId, 'pro');
  assert.equal(account.subscriptionStatus, 'trial');
  assert.equal((await reloaded.getPlatformSettings()).branding.platformName, 'X');
  assert.equal((await reloaded.listAudit(10))[0].action, 'test');
  assert.equal((await reloaded.getPasswordReset('hash1')).accountId, 'file-1');
  const admin = await reloaded.getAdmin();
  assert.equal(admin.mfaEnabled, true);
  assert.deepEqual(admin.recoveryCodeHashes, ['h1']);
  assert.equal((await reloaded.listNotifications('file-1'))[0].type, 'announcement');
  assert.equal(await reloaded.deleteAccount('file-1'), true);
  assert.equal(await reloaded.getPasswordReset('hash1'), null); // cascade clean
  fs.rmSync(dir, { recursive: true, force: true });

  // Every Memory/File adapter method exists on the Postgres adapter.
  const memoryMethods = Object.getOwnPropertyNames(MemoryAdapter.prototype)
    .filter((name) => name !== 'constructor');
  for (const name of memoryMethods) {
    assert.equal(typeof PgAdapter.prototype[name], 'function', `PgAdapter missing ${name}`);
  }
});

test('v2 admin MFA: setup, verify, signin requires code, recovery one-time, disable', async () => {
  const setup = await req('/api/admin/mfa/setup', { method: 'POST', cookie: adminCookie, body: {} });
  assert.equal(setup.status, 200);
  assert.ok(setup.data.secret);
  assert.match(setup.data.otpauthUri, /^otpauth:\/\/totp\//);
  assert.equal((await req('/api/admin/mfa/verify', {
    method: 'POST', cookie: adminCookie, body: { totp: '000000' },
  })).status, 401);
  const verify = await req('/api/admin/mfa/verify', {
    method: 'POST', cookie: adminCookie, body: { totp: totpCode(setup.data.secret) },
  });
  assert.equal(verify.status, 200);
  assert.equal(verify.data.mfaEnabled, true);
  assert.equal(verify.data.recoveryCodes.length, 8);
  const recoveryCode = verify.data.recoveryCodes[0];

  await req('/api/admin/signout', { method: 'POST', cookie: adminCookie });
  const noCode = await req('/api/admin/signin', { method: 'POST', body: { password: 'adminpass2' } });
  assert.equal(noCode.status, 401);
  assert.equal(noCode.data.mfaRequired, true);
  const withCode = await req('/api/admin/signin', {
    method: 'POST', body: { password: 'adminpass2', totp: totpCode(setup.data.secret) },
  });
  assert.equal(withCode.status, 200);
  adminCookie = withCode.cookie;

  await req('/api/admin/signout', { method: 'POST', cookie: adminCookie });
  const withRecovery = await req('/api/admin/signin', {
    method: 'POST', body: { password: 'adminpass2', recoveryCode },
  });
  assert.equal(withRecovery.status, 200);
  adminCookie = withRecovery.cookie;
  await req('/api/admin/signout', { method: 'POST', cookie: adminCookie });
  // Recovery code cannot be reused.
  const reuse = await req('/api/admin/signin', {
    method: 'POST', body: { password: 'adminpass2', recoveryCode },
  });
  assert.equal(reuse.status, 401);
  assert.equal(reuse.data.mfaRequired, true);

  const backIn = await req('/api/admin/signin', {
    method: 'POST', body: { password: 'adminpass2', totp: totpCode(setup.data.secret) },
  });
  assert.equal(backIn.status, 200);
  adminCookie = backIn.cookie;
  const disabled = await req('/api/admin/mfa/disable', {
    method: 'POST', cookie: adminCookie, body: { password: 'adminpass2' },
  });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.data.mfaEnabled, false);
  await req('/api/admin/signout', { method: 'POST', cookie: adminCookie });
  const plain = await req('/api/admin/signin', { method: 'POST', body: { password: 'adminpass2' } });
  assert.equal(plain.status, 200);
  adminCookie = plain.cookie;
});

/* ---------------- WhatsApp automatic fee reminders ---------------- */
function waDateOffset(days) {
  return new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 10);
}
async function makeWaServer(env) {
  const waDb = new MemoryAdapter();
  const waServer = createApp({ db: waDb, env: { NODE_ENV: 'test', ...env } });
  await new Promise((resolve) => waServer.listen(0, '127.0.0.1', resolve));
  const waBase = `http://127.0.0.1:${waServer.address().port}`;
  async function waReq(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
    const res = await fetch(waBase + pathname, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
  }
  async function waOwner(mobile, students) {
    const signup = await waReq('/api/auth/signup', {
      method: 'POST',
      body: {
        libraryName: `Lib ${mobile}`, ownerName: 'Owner', mobile,
        email: '', password: 'secret1', confirmPassword: 'secret1',
      },
    });
    assert.equal(signup.status, 201);
    await waDb.updateAccountApproval(signup.data.account.id, 'approved');
    const login = await waReq('/api/auth/signin', {
      method: 'POST', body: { identifier: mobile, password: 'secret1' },
    });
    assert.equal(login.status, 200);
    const cookie = login.cookie;
    if (students && students.length) {
      const ws = (await waReq('/api/workspace', { cookie })).data.workspace;
      ws.students.push(...students);
      const put = await waReq('/api/workspace', { method: 'PUT', cookie, body: { workspace: ws } });
      assert.equal(put.status, 200);
    }
    return { cookie, account: signup.data.account };
  }
  return { db: waDb, server: waServer, req: waReq, owner: waOwner };
}

test('whatsapp schedule dates: daysBefore + due date + overdue, 09:00 IST = 03:30 UTC', () => {
  const dates = whatsappScheduleDates(
    { enabled: true, sendTime: '09:00', timezone: 'Asia/Kolkata', daysBefore: [3, 1], onDueDate: true, overdueRepeatDays: 3, maxReminders: 5 },
    '2026-01-10');
  assert.deepEqual(dates.map((d) => d.date),
    ['2026-01-07', '2026-01-09', '2026-01-10', '2026-01-13', '2026-01-16']);
  assert.deepEqual(dates.map((d) => d.kind), ['before', 'before', 'due', 'overdue', 'overdue']);
  assert.equal(dates[0].scheduledFor, '2026-01-07T03:30:00.000Z');
  // Defaults + backward compatibility with a pre-schedule workspace.
  const ws = sanitiseWorkspace(
    { whatsapp: { templates: [{ name: 'fee' }], deliveryLog: [] } }, {}, { validateConflicts: false });
  assert.deepEqual(ws.whatsapp.schedule, {
    enabled: false, sendTime: '09:00', timezone: 'Asia/Kolkata', daysBefore: [3, 1],
    onDueDate: true, overdueRepeatDays: 3, maxReminders: 5, messageTemplate: '',
  });
  // Legacy automatic-send data is ignored, never breaks the simple list:
  // sent/failed items + delivery log dropped, queued becomes a list item.
  const legacy = sanitiseWorkspace({
    whatsapp: {
      schedule: { enabled: true, templateName: 'fee_reminder', templateLanguage: 'en' },
      queue: [
        { id: 'old-sent', studentId: 'STU-001', scheduledFor: '2026-01-01T03:30:00.000Z', status: 'sent', providerMessageId: 'wamid.old' },
        { id: 'old-failed', studentId: 'STU-002', scheduledFor: '2026-01-01T03:30:00.000Z', status: 'failed', error: 'old error' },
        { id: 'old-queued', studentId: 'STU-003', scheduledFor: '2026-01-02T03:30:00.000Z', status: 'queued' },
      ],
      deliveryLog: [{ studentId: 'STU-001', status: 'sent', providerMessageId: 'wamid.old' }],
    },
  }, {}, { validateConflicts: false });
  assert.deepEqual(legacy.whatsapp.queue.map((q) => [q.id, q.status]), [['old-queued', 'scheduled']]);
  assert.deepEqual(legacy.whatsapp.deliveryLog, []);
  assert.ok(!JSON.stringify(legacy.whatsapp).includes('wamid.old'));
  assert.ok(!JSON.stringify(legacy.whatsapp).includes('fee_reminder'));
  assert.deepEqual(ws.whatsapp.queue, []);
  assert.equal(ws.whatsapp.templates[0].name, 'fee');
  assert.equal(normalizeWhatsappPhone('098765 43210'), '919876543210');
  assert.equal(normalizeWhatsappPhone('+91 98765-43210'), '919876543210');
  assert.equal(normalizeWhatsappPhone('9876543210'), '919876543210');
  assert.equal(normalizeWhatsappPhone('12345'), '');
});

test('whatsapp queue builder: past-due catch-up (no flood), maxReminders, skips, dedupe', () => {
  const ws = sanitiseWorkspace({
    students: [
      { name: 'Overdue', phone: '9876543210', fee: 1000, paidAmount: 0, dueDate: '2026-01-01', whatsappConsent: true },
      { name: 'NoConsent', phone: '9876543211', fee: 500, dueDate: '2026-01-25', whatsappConsent: false },
      { name: 'BadPhone', phone: '123', fee: 500, dueDate: '2026-01-25', whatsappConsent: true },
      { name: 'Paid', phone: '9876543212', fee: 500, paidAmount: 500, dueDate: '2026-01-25', whatsappConsent: true },
      { name: 'Inactive', phone: '9876543213', fee: 500, dueDate: '2026-01-25', whatsappConsent: true, membershipStatus: 'inactive' },
    ],
    whatsapp: { schedule: { enabled: true, sendTime: '09:00' } },
  }, {}, { validateConflicts: false });
  const now = new Date('2026-01-20T00:00:00Z'); // 05:30 IST
  const queue = buildWhatsappQueue(ws, now);
  const overdue = queue.filter((q) => q.studentName === 'Overdue');
  assert.equal(overdue.length, 5); // maxReminders cap
  assert.equal(overdue[0].kind, 'catchup');
  assert.equal(overdue[0].scheduledFor, '2026-01-20T03:30:00.000Z'); // today 09:00 IST
  assert.ok(overdue.every((q) => Date.parse(q.scheduledFor) > now.getTime()),
    'no flood of past items');
  assert.equal(queue.find((q) => q.studentName === 'NoConsent').reason, 'no_consent');
  assert.equal(queue.find((q) => q.studentName === 'NoConsent').status, 'skipped');
  assert.equal(queue.find((q) => q.studentName === 'BadPhone').reason, 'invalid_phone');
  assert.ok(!queue.some((q) => q.studentName === 'Paid'), 'paid-up student excluded');
  assert.ok(!queue.some((q) => q.studentName === 'Inactive'), 'inactive student excluded');
  // Dedupe: rebuilding with the queue in place changes nothing.
  ws.whatsapp.queue = queue;
  const again = buildWhatsappQueue(ws, now);
  assert.deepEqual(again.map((q) => q.id), queue.map((q) => q.id));
  assert.equal(new Set(again.map((q) => q.reminderKey)).size, again.length);
  // Disabling the schedule cancels pending items, keeps history.
  ws.whatsapp.schedule.enabled = false;
  const disabled = buildWhatsappQueue(ws, now);
  assert.ok(disabled.filter((q) => q.studentName === 'Overdue')
    .every((q) => q.status === 'cancelled' && q.reason === 'schedule_disabled'));
});

test('simple whatsapp reminders API: date/time list, cancel, tenant isolation, no server sending', async () => {
  const ctx = await makeWaServer({ ADMIN_SETUP_CODE: 'test-setup-code-123456' });
  try {
    const a = await ctx.owner('9000000101', [
      { name: 'Due Student', gender: 'boy', phone: '9811111111', fee: 1000, paidAmount: 0, dueDate: waDateOffset(-1), whatsappConsent: true },
      { name: 'No Consent', gender: 'girl', phone: '9822222222', fee: 800, paidAmount: 0, dueDate: waDateOffset(5), whatsappConsent: false },
      { name: 'Bad Phone', gender: 'boy', phone: '123', fee: 800, paidAmount: 0, dueDate: waDateOffset(5), whatsappConsent: true },
      { name: 'Paid Up', gender: 'girl', phone: '9833333333', fee: 800, paidAmount: 800, dueDate: waDateOffset(5), whatsappConsent: true },
    ]);
    const b = await ctx.owner('9000000102', []);

    const before = await ctx.req('/api/owner/whatsapp/reminders', { cookie: a.cookie });
    assert.equal(before.status, 200);
    assert.equal(before.data.ok, true);
    assert.equal(before.data.configured, undefined);
    assert.equal(before.data.integration, undefined);
    assert.equal(before.data.schedule.enabled, false);
    assert.equal(before.data.schedule.sendTime, '09:00');
    assert.deepEqual(before.data.queue, []);

    const saved = await ctx.req('/api/owner/whatsapp/schedule', {
      method: 'POST', cookie: a.cookie,
      body: { schedule: { enabled: true, sendTime: '00:00', daysBefore: [1], onDueDate: true, overdueRepeatDays: 3, maxReminders: 5 } },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.schedule.enabled, true);
    const dueItems = saved.data.queue.filter((q) => q.studentName === 'Due Student');
    assert.ok(dueItems.length >= 2 && dueItems.length <= 5);
    assert.ok(dueItems.some((q) => Date.parse(q.scheduledFor) <= Date.now()), 'catch-up due now');
    assert.equal(saved.data.queue.find((q) => q.studentName === 'No Consent').reason, 'no_consent');
    assert.equal(saved.data.queue.find((q) => q.studentName === 'Bad Phone').reason, 'invalid_phone');
    assert.ok(!saved.data.queue.some((q) => q.studentName === 'Paid Up'));
    assert.ok(saved.data.stats.skipped >= 2);
    assert.ok(saved.data.next.length >= 1);
    // Flat-field schedule body is also accepted.
    const flat = await ctx.req('/api/owner/whatsapp/schedule', {
      method: 'POST', cookie: a.cookie, body: { sendTime: '00:00' },
    });
    assert.equal(flat.status, 200);
    assert.equal(flat.data.schedule.enabled, true);

    // Refresh dedupe: same ids, same count.
    const r1 = await ctx.req('/api/owner/whatsapp/queue/refresh', { method: 'POST', cookie: a.cookie, body: {} });
    const r2 = await ctx.req('/api/owner/whatsapp/queue/refresh', { method: 'POST', cookie: a.cookie, body: {} });
    assert.deepEqual(r2.data.queue.map((q) => q.id), r1.data.queue.map((q) => q.id));

    // Tenant isolation: owner B sees an empty queue and cannot act on A's items.
    const bView = await ctx.req('/api/owner/whatsapp/reminders', { cookie: b.cookie });
    assert.deepEqual(bView.data.queue, []);
    const aItem = dueItems[0];
    assert.equal((await ctx.req(`/api/owner/whatsapp/queue/${aItem.id}/cancel`,
      { method: 'POST', cookie: b.cookie, body: {} })).status, 404);
    assert.equal((await ctx.req(`/api/owner/whatsapp/queue/${aItem.id}/retry`,
      { method: 'POST', cookie: b.cookie, body: {} })).status, 404); // retry/send removed
    assert.equal((await ctx.req('/api/owner/whatsapp/reminders')).status, 401);

    // No server sending exists: retry/send/test/cron are all gone, and
    // nothing in the list is ever marked sent/failed.
    for (const [method, pathName] of [
      ['POST', `/api/owner/whatsapp/queue/${aItem.id}/retry`],
      ['POST', '/api/owner/whatsapp/send'],
      ['POST', '/api/owner/whatsapp/reminders'],
      ['POST', '/api/owner/whatsapp/test'],
      ['GET', '/api/cron/whatsapp-reminders'],
    ]) {
      assert.equal((await ctx.req(pathName,
        { method, cookie: a.cookie, body: method === 'GET' ? undefined : {} })).status, 404, `${method} ${pathName}`);
    }
    assert.ok(saved.data.today.length >= 1, 'aaj reminder bhejna hai list');
    assert.ok(!saved.data.queue.some((q) => ['sent', 'failed', 'queued'].includes(q.status)));

    // Cancel a future item ("is baar nahi"); refresh must not recreate it.
    const futureItem = r1.data.queue.find((q) => q.studentName === 'Due Student'
      && Date.parse(q.scheduledFor) > Date.now() && q.id !== aItem.id);
    const cancelled = await ctx.req(`/api/owner/whatsapp/queue/${futureItem.id}/cancel`,
      { method: 'POST', cookie: a.cookie, body: {} });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.item.status, 'cancelled');
    const r3 = await ctx.req('/api/owner/whatsapp/queue/refresh', { method: 'POST', cookie: a.cookie, body: {} });
    assert.equal(r3.data.queue.find((q) => q.id === futureItem.id).status, 'cancelled');

    // Admin overview exposes simple reminder-list totals (no student data).
    await ctx.req('/api/admin/setup', {
      method: 'POST',
      body: { setupCode: 'test-setup-code-123456', password: 'adminpass1', confirmPassword: 'adminpass1' },
    });
    const adminLogin = await ctx.req('/api/admin/signin', { method: 'POST', body: { password: 'adminpass1' } });
    const overview = await ctx.req('/api/admin/overview', { cookie: adminLogin.cookie });
    assert.equal(overview.status, 200);
    assert.equal(overview.data.whatsapp.integration, undefined);
    assert.equal(overview.data.whatsapp.librariesWithReminderListEnabled, 1);
    assert.ok(overview.data.whatsapp.queue.skipped >= 2);
    assert.ok(!JSON.stringify(overview.data.whatsapp).includes('9811111111'));
  } finally {
    ctx.server.close();
  }
});

/* ---------------- Phone QA: save/persistence regressions ---------------- */
test('stale owner tab PUT never erases student chat or notifications', async () => {
  const ctx = await makeWaServer({ ADMIN_SETUP_CODE: 'test-setup-code-123456' });
  try {
    const a = await ctx.owner('9000000201', [
      { name: 'Chat Student', gender: 'girl', phone: '9844444444', fee: 1000, paidAmount: 0, whatsappConsent: true },
    ]);
    // Owner tab loads workspace (stale snapshot).
    const stale = (await ctx.req('/api/workspace', { cookie: a.cookie })).data;
    // Student signs in and sends a message after the owner tab loaded.
    const libs = (await ctx.req('/api/libraries')).data.libraries;
    const stuLogin = await ctx.req('/api/student/signin', {
      method: 'POST',
      body: { libraryId: libs[0].id, studentId: 'STU-001', mobile: '9844444444' },
    });
    assert.equal(stuLogin.status, 200);
    const sent = await ctx.req('/api/student/messages', {
      method: 'POST', cookie: stuLogin.cookie,
      body: { message: 'Seat change chahiye', subject: 'Seat', category: 'seat' },
    });
    assert.equal(sent.status, 201);
    // Stale owner tab saves an unrelated change (attendance).
    stale.workspace.attendance.push({ date: '2026-01-05', studentId: 'STU-001', status: 'present' });
    const put = await ctx.req('/api/workspace', {
      method: 'PUT', cookie: a.cookie,
      body: { workspace: stale.workspace, version: stale.version },
    });
    assert.equal(put.status, 200);
    const conv = put.data.workspace.conversations.find((c) => c.studentId === 'STU-001');
    assert.ok(conv, 'student conversation preserved');
    assert.ok(conv.messages.some((m) => m.body === 'Seat change chahiye'), 'student message preserved');
    assert.equal(put.data.workspace.attendance.length, 1, 'owner change also saved');
  } finally { ctx.server.close(); }
});

test('chat/notification read state persists (read flag -> readAt)', () => {
  const ws = sanitiseWorkspace({
    conversations: [{
      id: 'conv-1', studentId: 'STU-001', studentName: 'A', subject: 'Hi', status: 'open',
      messages: [{ id: 'm1', sender: 'student', body: 'hello', createdAt: '2026-01-01T00:00:00.000Z', read: true }],
    }],
    notifications: [{ id: 'n1', title: 'T', message: 'M', read: true, createdAt: '2026-01-01T00:00:00.000Z' }],
    broadcasts: [
      { id: 'b1', message: 'boys only', audience: 'boy' },
      { id: 'b2', message: 'girls only', audience: 'girl' },
      { id: 'b3', message: 'morning only', audience: 'shift:Morning' },
    ],
  }, {}, { validateConflicts: false });
  assert.ok(ws.conversations[0].messages[0].readAt, 'message readAt set from read flag');
  assert.ok(ws.notifications[0].readAt, 'notification readAt set from read flag');
  assert.deepEqual(ws.broadcasts.map((b) => b.audience), ['boy', 'girl', 'shift:Morning']);
});

test('student history text/date saves; plan price and platform settings save', async () => {
  const ws = sanitiseWorkspace({
    students: [{
      name: 'Hist', gender: 'boy', phone: '9855555555', fee: 500,
      history: [{ date: '2026-01-02T10:00:00.000Z', text: 'Student added' }],
    }],
  }, {}, { validateConflicts: false });
  assert.equal(ws.students[0].history.length, 1);
  assert.equal(ws.students[0].history[0].text, 'Student added');
  assert.equal(ws.students[0].history[0].date, '2026-01-02');

  const ctx = await makeWaServer({ ADMIN_SETUP_CODE: 'test-setup-code-123456' });
  try {
    await ctx.req('/api/admin/setup', {
      method: 'POST',
      body: { setupCode: 'test-setup-code-123456', password: 'adminpass1', confirmPassword: 'adminpass1' },
    });
    const admin = await ctx.req('/api/admin/signin', { method: 'POST', body: { password: 'adminpass1' } });
    const plan = await ctx.req('/api/admin/plans', {
      method: 'POST', cookie: admin.cookie,
      body: { name: 'Pro', price: 499, durationDays: 30, maxSeats: 100, maxStudents: 200, features: ['Seats'] },
    });
    assert.ok([200, 201].includes(plan.status));
    const plans = await ctx.req('/api/admin/plans', { cookie: admin.cookie });
    const pro = (plans.data.plans || []).find((x) => x.name === 'Pro');
    assert.ok(pro, 'plan listed');
    assert.equal(pro.monthlyFee, 499);
    assert.equal(pro.price, 499);
    assert.equal(pro.durationDays, 30);

    const saved = await ctx.req('/api/admin/settings', {
      method: 'PUT', cookie: admin.cookie,
      body: {
        platformName: 'Meri Library', supportEmail: 'help@example.com', supportPhone: '9876543210',
        defaultMonthlyFee: 299, trialDays: 14, banner: 'Welcome', signupsOpen: true, maintenanceMode: false,
      },
    });
    assert.equal(saved.status, 200);
    const read = await ctx.req('/api/admin/settings', { cookie: admin.cookie });
    const s = read.data.settings || read.data;
    assert.equal(s.platformName, 'Meri Library');
    assert.equal(s.supportEmail, 'help@example.com');
    assert.equal(s.defaultMonthlyFee, 299);
    assert.equal(s.trialDays, 14);
    assert.equal(s.banner, 'Welcome');
  } finally { ctx.server.close(); }
});

/* ---------------- seat tiles + simple WhatsApp link audit (frontend) ---------------- */
test('frontend: clean seat tiles, no arrows, wa.me links normalised + khola tracking', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  // Seat tiles: icon + clear seat number + full student name/status; no arrows/buttons.
  assert.ok(!src.includes('◀') && !src.includes('▶'), 'no seat move arrows');
  assert.ok(!src.includes('data-seat-move') && !src.includes('seat-assign-btn'), 'no clutter buttons on seat tile');
  assert.match(src, /seat seat-tile/);
  assert.match(src, /seat-tile-no"><small>Seat<\/small>/);
  assert.match(src, /const tileName = s \? String\(s\.name \|\| ''\)\.trim\(\)/);
  assert.match(src, /'Reserved'/);
  assert.match(src, /'Band Hai'/);
  assert.match(src, /'Khaali'/);
  assert.match(src, /seat-tile-name">\$\{esc\(tileName\)\}/);
  assert.match(src, /seat-outside-label/, 'seat number + name label below/outside the seat box');
  assert.match(src, /const outsideLabel = `Seat \$\{seat\.label\} • \$\{tileName\}`/);
  assert.match(src, /seat-detail-sheet/, 'whole-tile tap opens seat detail sheet');
  // WhatsApp: wa.me only for a valid Indian mobile, big green buttons,
  // tappable fix actions instead of dead muted text, khola timestamp saved.
  assert.match(src, /https:\/\/wa\.me\/\$\{waPhone\(phone\)\}/);
  assert.match(src, /waPhoneValid = \(phone\) => \/\^91\[6-9\]\\d\{9\}\$\//);
  assert.match(src, /wa-btn wa-big/);
  assert.match(src, /data-wa-enable-consent/);
  assert.match(src, /data-wa-fix/);
  assert.match(src, /lastWhatsappOpenedAt/);
  assert.match(src, /WhatsApp khola/);
  assert.ok(!src.includes('No WhatsApp consent/number'), 'no dead muted WhatsApp text');
});

test('whatsapp-opened history entry survives workspace sanitise round-trip', () => {
  const ws = sanitiseWorkspace({
    settings: { totalSeats: 10, libraryName: 'Khola Library' },
    students: [{
      name: 'Khola Student', gender: 'boy', phone: '9876543210', fee: 1000, paidAmount: 0,
      whatsappConsent: true,
      history: [{
        id: 'hist-wa-1', type: 'whatsapp-opened', date: '2026-01-02',
        createdAt: '2026-01-02T04:30:00.000Z',
        text: 'WhatsApp khola (message ready tha, Send dabana owner ka kaam hai) — fees due ₹1000',
      }],
    }],
  }, {}, { validateConflicts: false });
  const entry = ws.students[0].history.find((h) => h.type === 'whatsapp-opened');
  assert.ok(entry, 'whatsapp-opened entry kept');
  assert.equal(entry.createdAt, '2026-01-02T04:30:00.000Z');
  assert.match(entry.text, /WhatsApp khola/);
});

test('pwa: manifest, service worker, icons and install UI', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const pub = path.join(__dirname, '..', 'public');

  const manifestRes = await fetch(base + '/manifest.webmanifest');
  assert.equal(manifestRes.status, 200);
  assert.match(manifestRes.headers.get('content-type'), /application\/manifest\+json/);
  const manifest = await manifestRes.json();
  assert.equal(manifest.name, 'HML Library');
  assert.equal(manifest.short_name, 'HML');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.start_url);
  assert.ok(manifest.theme_color && manifest.background_color);
  const sizes = manifest.icons.map((i) => i.sizes + ':' + i.purpose + ':' + i.type);
  assert.ok(sizes.includes('any:any:image/svg+xml'));
  assert.ok(sizes.includes('any:maskable:image/svg+xml'));

  for (const icon of ['icon.svg', 'maskable.svg']) {
    const r = await fetch(base + '/icons/' + icon);
    assert.equal(r.status, 200, icon);
    assert.match(r.headers.get('content-type'), /image\/svg\+xml/);
    const svg = await r.text();
    assert.match(svg, /<svg[\s>]/, icon + ' is a real SVG');
    assert.match(svg, /#ef4444/, icon + ' boy red seat dot');
    assert.match(svg, /#3b82f6/, icon + ' girl blue seat dot');
    assert.match(svg, /#22c55e/, icon + ' available green seat dot');
  }

  const swRes = await fetch(base + '/sw.js');
  assert.equal(swRes.status, 200);
  assert.equal(swRes.headers.get('service-worker-allowed'), '/');
  assert.match(swRes.headers.get('cache-control'), /no-cache/);
  const sw = await swRes.text();
  assert.match(sw, /startsWith\('\/api\/'\)/, 'API kabhi cache nahi');
  assert.match(sw, /mode === 'navigate'/, 'navigation network-first');
  assert.match(sw, /stale-while-revalidate|SHELL\.includes/, 'static stale-while-revalidate');

  const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /apple-mobile-web-app-capable/);
  assert.match(html, /apple-touch-icon" href="\/icons\/icon\.svg"/);
  assert.match(html, /App Install Karo/);
  const js = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
  assert.match(js, /beforeinstallprompt/);
  assert.match(js, /Add to Home Screen/);
  assert.match(js, /display-mode: standalone/);
  assert.match(js, /serviceWorker\.register\('\/sw\.js'\)/);
  assert.match(js, /appinstalled/);

  const home = await fetch(base + '/');
  assert.match(home.headers.get('content-security-policy'), /manifest-src 'self'/);
  assert.match(home.headers.get('content-security-policy'), /worker-src 'self'/);
});

test('frontend: phone graphs tap-detail + seat search/sticky easy', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const pub = path.join(__dirname, '..', 'public');
  const js = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(pub, 'styles.css'), 'utf8');
  // Graphs: bade readable, bar tap detail, Hinglish labels, munafa graph
  assert.match(js, /data-chart-detail/, 'bar tap detail');
  assert.match(js, /chart-detail/, 'detail panel chart ke neeche');
  assert.match(js, /Bar par tap karo/);
  assert.match(js, /Aamdani.*Kharcha|Munafa \(Profit\)/);
  assert.match(js, /compactMoney/, 'chhota paisa label phone par');
  assert.match(js, /viewBox="0 0 \$\{W\} \$\{H\}"/);
  assert.match(css, /\.chart-detail\.show/);
  assert.match(css, /\.chart-point/);
  // Seats: search + sticky legend/filter + bade tiles, naam/number same
  assert.match(js, /id="seatSearch"/, 'seat/student search');
  assert.match(js, /Seat ya student dhundo/);
  assert.match(js, /seat-sticky/, 'sticky legend/filter card');
  assert.match(js, /seat-outside-label/, 'bahar naam+number same');
  assert.match(css, /\.seat-sticky\{position:sticky/);
  assert.match(css, /\.seat-search input\{[^}]*min-height:54px/);
  assert.match(css, /@media\(max-width:860px\)[\s\S]*\.seat-grid\{grid-template-columns:repeat\(3/);
});

test('monthly fee cycle: 1st rollover, purani pending + advance, no duplicate', () => {
  const ws = sanitiseWorkspace({
    settings: { feeCycle: { enabled: true, dueDay: 1 } },
    students: [
      { name: 'Partial', gender: 'boy', phone: '9811111111', fee: 500, paidAmount: 200, feeCycleMonth: '2026-12', dueDate: '2026-12-01', whatsappConsent: true, history: [{ text: 'Payment 200' }] },
      { name: 'Advance', gender: 'girl', phone: '9822222222', fee: 500, paidAmount: 700, feeCycleMonth: '2026-12', dueDate: '2026-12-01', whatsappConsent: true },
      { name: 'Paid', gender: 'boy', phone: '9833333333', fee: 600, paidAmount: 600, feeCycleMonth: '2026-12', dueDate: '2026-12-01', whatsappConsent: true },
      { name: 'Inactive', gender: 'girl', phone: '9844444444', fee: 500, paidAmount: 0, feeCycleMonth: '2026-12', dueDate: '2026-12-01', membershipStatus: 'inactive' },
    ],
    payments: [{ studentId: 'STU-001', amount: 200, method: 'Cash', date: '2026-12-05', type: 'fee' }],
  }, {});
  // Due date se pehle (dueDay 5 rakho to) rollover nahi; yahan dueDay 1 hai.
  const r = applyMonthlyFeeCycle(ws, '2027-01-01');
  assert.equal(r.count, 3);
  const [partial, advance, paid, inactive] = ws.students;
  assert.equal(partial.pendingDue, 300); // purani pending
  assert.equal(partial.paidAmount, 0);
  assert.equal(partial.feeCycleMonth, '2027-01');
  assert.equal(partial.dueDate, '2027-01-01');
  assert.ok(partial.history.some((h) => /Payment 200/.test(h.text)), 'history preserved');
  assert.ok(partial.history.some((h) => /purani pending 300/.test(h.text)));
  assert.equal(advance.pendingDue, 0);
  assert.equal(advance.paidAmount, 200); // advance adjust, due 300 bacha
  assert.equal(paid.pendingDue, 0);
  assert.equal(paid.paidAmount, 0);
  assert.equal(inactive.pendingDue, 0); // band student par nayi fees nahi
  assert.equal(ws.payments.length, 1); // payment history safe
  const reminders = computeFeeReminders(ws, '2027-01-01');
  assert.equal(reminders.find((x) => x.name === 'Partial').dueAmount, 800); // 500+300
  assert.equal(reminders.find((x) => x.name === 'Advance').dueAmount, 300);
  assert.equal(reminders.find((x) => x.name === 'Paid').dueAmount, 600);
  // Dobara chalane par duplicate nahi.
  const again = applyMonthlyFeeCycle(ws, '2027-01-15');
  assert.equal(again.count, 0);
  assert.equal(ws.students[0].pendingDue, 300);
  // Due day configurable: 5 tarikh set ho to 3 tarikh ko rollover nahi.
  const ws2 = sanitiseWorkspace({
    settings: { feeCycle: { enabled: true, dueDay: 5 } },
    students: [{ name: 'Late', fee: 500, paidAmount: 500, feeCycleMonth: '2026-12', dueDate: '2026-12-05' }],
  }, {});
  assert.equal(applyMonthlyFeeCycle(ws2, '2027-01-03').count, 0);
  assert.equal(applyMonthlyFeeCycle(ws2, '2027-01-03', { force: true }).count, 1); // bulk button
  assert.equal(ws2.students[0].dueDate, '2027-01-05');
});

test('frontend: bulk pending button + sabko whatsapp sequential queue honest', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(require('node:path').join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(js, /Is Mahine Ki Fees Pending Karo/);
  assert.match(js, /openBulkPendingModal/);
  assert.match(js, /Sabko WhatsApp Bhejo/);
  assert.match(js, /ek tap se sabko automatic nahi jata/);
  assert.match(js, /waQueueSkip/);
  assert.match(js, /hml-wa-send-queue/); // resume progress
  assert.doesNotMatch(js, /WhatsApp Business/);
});

test('HML Library: branches, lockers, enquiries, focus timer, biometric config', async () => {
  const fs = require('node:fs'); const path = require('node:path');
  const pub = path.join(__dirname, '..', 'public');
  const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
  assert.match(html, /HML Library/);
  assert.match(html, /Branches &amp; Lockers/);
  assert.match(js, /renderBranches/); assert.match(js, /renderEnquiries/); assert.match(js, /renderFocus/);
  assert.match(js, /Student Banao/); assert.match(js, /data-focus-minutes/);
  assert.match(js, /Biometric \/ Access Configuration/);
  assert.match(js, /Configuration only — live/);
  assert.ok(!html.includes('Library On Autopilot'));

  const signup = await req('/api/auth/signup', { method: 'POST', body: {
    libraryName: 'HML Test Library', ownerName: 'HML Owner', mobile: '9000000099',
    email: '', password: 'secret9', confirmPassword: 'secret9',
  } });
  assert.equal(signup.status, 201);
  await db.updateAccountApproval(signup.data.account.id, 'approved');
  const login = await req('/api/auth/signin', { method: 'POST', body: { identifier: '9000000099', password: 'secret9' } });
  assert.equal(login.status, 200);
  const wsRes = await req('/api/workspace', { cookie: login.cookie });
  const ws = wsRes.data.workspace;
  ws.branches = [{ id: 'branch-main', name: 'Main Branch', address: 'Test Road', phone: '9000000099' }];
  ws.students = [{
    name: 'Focus Student', gender: 'girl', phone: '9876501234', branch: 'Main Branch',
    shift: 'Morning', fee: 1000, paidAmount: 1000, whatsappConsent: true,
  }];
  ws.lockers = [
    { id: 'locker-1', label: 'L-01', branch: 'Main Branch', status: 'assigned', studentId: 'STU-001', assignedDate: '2026-12-27' },
    { id: 'locker-2', label: 'L-02', branch: 'Main Branch', status: 'available' },
    { id: 'locker-3', label: 'L-03', branch: 'Main Branch', status: 'assigned', studentId: 'STU-999' },
  ];
  ws.enquiries = [{
    id: 'enq-1', name: 'New Enquiry', mobile: '9876509999', source: 'WhatsApp',
    interestedShift: 'Evening', branch: 'Main Branch', followUpDate: '2026-12-28', status: 'new',
  }];
  ws.focusSessions = [{ id: 'focus-1', studentId: 'STU-001', plannedMinutes: 25, minutes: 25, date: '2026-12-27', completed: true }];
  ws.integrationSettings.biometric = { enabled: true, provider: 'Test Vendor', deviceName: 'Gate Device', branch: 'Main Branch' };
  const saved = await req('/api/workspace', { method: 'PUT', cookie: login.cookie, body: { workspace: ws } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.workspace.students[0].branch, 'Main Branch');
  assert.equal(saved.data.workspace.lockers[0].status, 'assigned');
  assert.equal(saved.data.workspace.lockers[2].status, 'available', 'invalid locker assignment released');
  assert.equal(saved.data.workspace.enquiries[0].source, 'WhatsApp');
  assert.equal(saved.data.workspace.focusSessions[0].minutes, 25);
  assert.equal(saved.data.workspace.integrationSettings.biometric.provider, 'Test Vendor');

  const studentLogin = await req('/api/student/signin', { method: 'POST', body: {
    libraryId: signup.data.account.id, studentId: 'STU-001', mobile: '9876501234',
  } });
  assert.equal(studentLogin.status, 200);
  const me = await req('/api/student/me', { cookie: studentLogin.cookie });
  assert.equal(me.data.student.branch, 'Main Branch');
  assert.equal(me.data.locker.label, 'L-01');
  assert.equal(me.data.focusSessions.length, 1);
  const focus = await req('/api/student/focus-session', {
    method: 'POST', cookie: studentLogin.cookie,
    body: { plannedMinutes: 50, minutes: 50, completed: true },
  });
  assert.equal(focus.status, 201);
  assert.equal(focus.data.focusSessions.length, 2);
});
