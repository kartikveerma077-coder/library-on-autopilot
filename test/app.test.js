'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { MemoryAdapter } = require('../src/db');

let server;
let base;

before(async () => {
  server = createApp({ db: new MemoryAdapter(), env: { NODE_ENV: 'test' } });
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
  assert.equal(r.data.account.email, 'alpha@example.com');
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
  // No sensitive fields leak
  assert.ok(!JSON.stringify(r.data).includes('9876543210'));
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
