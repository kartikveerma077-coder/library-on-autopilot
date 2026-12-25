'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { MemoryAdapter } = require('../src/db');

let server;
let base;

before(async () => {
  server = createApp({ db: new MemoryAdapter(), env: { NODE_ENV: 'test', ADMIN_SETUP_CODE: 'test-setup-code-123456' } });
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

test('signup creates a real account, sets httpOnly cookie, default seats = 60', async () => {
  const r = await req('/api/auth/signup', { method: 'POST', body: ownerA });
  assert.equal(r.status, 201);
  assert.match(r.setCookie, /HttpOnly/);
  assert.equal(r.data.account.mobile, '9876543210'); // normalised
  // Owner email/Gmail is hidden in every non-admin response.
  assert.equal(r.data.account.email, undefined);
  assert.ok(!JSON.stringify(r.data).includes('alpha@example.com'));
  cookieA = r.cookie;
  accountA = r.data.account;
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
    name: 'Rahul Kumar', phone: '9812345678', email: '', seat: 5, shift: 'Morning',
    fee: 1000, paidAmount: 600, dueDate: '2026-12-31', joinedDate: '2026-12-01',
  });
  ws.students.push({
    name: 'Priya Singh', phone: '9812345679', email: '', seat: 6, shift: 'Full-Day',
    fee: 1500, paidAmount: 1500, dueDate: '', joinedDate: '2026-12-02',
  });
  ws.expenses.push({ title: 'Rent', category: 'Rent', amount: 20000, date: '2026-12-01' });
  const saved = await req('/api/workspace', { method: 'PUT', cookie: cookieA, body: { workspace: ws } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.workspace.students[0].studentId, 'STU-001');
  assert.equal(saved.data.workspace.students[1].studentId, 'STU-002');

  const ws2 = saved.data.workspace;
  ws2.attendance.push({ date: '2026-12-25', studentId: 'STU-001', status: 'present' });
  ws2.attendance.push({ date: '2026-12-25', studentId: 'STU-002', status: 'absent' });
  const saved2 = await req('/api/workspace', { method: 'PUT', cookie: cookieA, body: { workspace: ws2 } });
  assert.equal(saved2.data.workspace.attendance.length, 2);
  assert.ok(saved2.data.version > saved.data.version);

  const reloaded = await req('/api/workspace', { cookie: cookieA });
  assert.equal(reloaded.data.workspace.students.length, 2);
  assert.equal(reloaded.data.workspace.expenses[0].title, 'Rent');
});

test('tenant isolation: owner B cannot see owner A data', async () => {
  const signupB = await req('/api/auth/signup', { method: 'POST', body: ownerB });
  assert.equal(signupB.status, 201);
  cookieB = signupB.cookie;
  const wsB = await req('/api/workspace', { cookie: cookieB });
  assert.equal(wsB.data.workspace.students.length, 0);
  assert.equal(wsB.data.workspace.settings.libraryName, 'Beta Library');
  // Writing as B does not touch A
  const ws = wsB.data.workspace;
  ws.students.push({ name: 'B Student', phone: '9000000002', seat: 1, shift: 'Night', fee: 500, paidAmount: 0 });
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
