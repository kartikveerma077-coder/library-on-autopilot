'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/server-app');
const { MemoryAdapter } = require('../src/db');
const agent = require('../src/agent');

let server; let base;
const aiAsk = async (prompt) => ({ text: `AI jawab: ${prompt}`, source: 'Mock free AI' });

before(async () => {
  const db = new MemoryAdapter(); await db.init();
  server = createApp({ db, env: { NODE_ENV: 'test' }, aiAsk });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = '';
  return async (path, opts = {}) => {
    const res = await fetch(base + path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}
async function signup(c, id = '9876543210') {
  const r = await c('/api/auth/signup', { method: 'POST', body: { name: 'Harshit', identifier: id, password: 'secret1', language: 'hinglish' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.user;
}

test('health, homepage, manifest, sw', async () => {
  const h = await (await fetch(`${base}/health`)).json();
  assert.equal(h.ok, true); assert.equal(h.service, 'nova-ai');
  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /NOVA/); assert.match(home, /Voice Assistant/); assert.match(home, /Phone Assistant/);
  const man = await (await fetch(`${base}/manifest.webmanifest`)).json();
  assert.equal(man.name, 'NOVA AI'); assert.equal(man.display, 'standalone');
  const sw = await (await fetch(`${base}/sw.js`)).text();
  assert.match(sw, /never cache data|\/api\//);
});

test('auth: signup, duplicate, wrong password, login, logout, boundary', async () => {
  const c = client();
  const user = await signup(c);
  assert.equal(user.name, 'Harshit'); assert.equal(user.mode, 'assisted');
  const dup = await client()('/api/auth/signup', { method: 'POST', body: { name: 'X', identifier: '+91 98765 43210', password: 'secret1' } });
  assert.equal(dup.status, 409);
  const bad = await client()('/api/auth/login', { method: 'POST', body: { identifier: '9876543210', password: 'wrong-pass' } });
  assert.equal(bad.status, 401);
  const anon = await client()('/api/dashboard');
  assert.equal(anon.status, 401);
  await c('/api/auth/logout', { method: 'POST', body: {} });
  const afterLogout = await c('/api/me');
  assert.equal(afterLogout.status, 401);
  const login = await c('/api/auth/login', { method: 'POST', body: { identifier: '9876543210', password: 'secret1' } });
  assert.equal(login.status, 200);
});

test('agent commands: task, reminder kal 5 baje, expense, memory, plan, complete', async () => {
  const c = client(); await signup(c, '9000000001');
  const ask = async (text) => (await c('/api/agent', { method: 'POST', body: { text } })).data;

  let r = await ask('task add karo report bhejna');
  assert.equal(r.intent, 'addTask'); assert.match(r.reply, /report bhejna/);
  r = await ask('kal 5 baje meeting ka reminder lagao');
  assert.equal(r.intent, 'addReminder');
  const rems = (await c('/api/data/reminders')).data.items;
  assert.equal(rems.length, 1);
  const due = new Date(rems[0].dueAt);
  assert.equal(due.getHours(), 17);
  assert.ok(due.getTime() > Date.now());
  r = await ask('500 kharcha add karo petrol');
  assert.equal(r.intent, 'addExpense'); assert.match(r.reply, /₹500/);
  r = await ask('2000 income add karo customer se');
  assert.equal(r.intent, 'addExpense');
  r = await ask('expense report');
  assert.match(r.reply, /Munafa: ₹1,500/);
  r = await ask('yaad rakho mera shop 9 baje khulta hai');
  assert.equal(r.intent, 'addMemory');
  r = await ask('kya yaad hai');
  assert.match(r.reply, /shop 9 baje/);
  r = await ask('kal ka plan banao');
  assert.equal(r.intent, 'dailyPlan'); assert.match(r.reply, /report bhejna/);
  r = await ask('report bhejna complete');
  assert.equal(r.intent, 'completeTask');
  const tasks = (await c('/api/data/tasks')).data.items;
  assert.equal(tasks[0].status, 'completed');
  r = await ask('YouTube par lofi music search karo');
  assert.equal(r.intent, 'openApp'); assert.match(r.actionLink.url, /youtube\.com\/results/);
  r = await ask('draft email to Rahul: payment ke baare me');
  assert.equal(r.intent, 'draft'); assert.equal(r.needsApproval, true);
  r = await ask('Bharat ki rajdhani kya hai?');
  assert.equal(r.source, 'Mock free AI');
});

test('agent honest fallback when AI unavailable', async () => {
  const db = new MemoryAdapter(); await db.init();
  const srv = createApp({ db, env: { NODE_ENV: 'test' }, aiAsk: async () => { throw new Error('busy'); } });
  await new Promise((r) => srv.listen(0, r));
  const b = `http://127.0.0.1:${srv.address().port}`;
  let cookie = '';
  const call = async (path, body) => {
    const res = await fetch(b + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return res.json();
  };
  await call('/api/auth/signup', { name: 'A', identifier: '9000000002', password: 'secret1' });
  const r = await call('/api/agent', { text: 'quantum physics samjhao' });
  assert.equal(r.aiUnavailable, true);
  assert.match(r.reply, /busy|nahi de paya/);
  srv.close();
});

test('business totals, invoice, customers isolation', async () => {
  const c1 = client(); await signup(c1, '9000000003');
  const c2 = client(); await signup(c2, '9000000004');
  await c1('/api/data/expenses', { method: 'POST', body: { kind: 'income', amount: 10000, note: 'Sales', date: new Date().toISOString() } });
  await c1('/api/data/expenses', { method: 'POST', body: { kind: 'expense', amount: 3500, note: 'Rent', date: new Date().toISOString() } });
  const dash = (await c1('/api/dashboard')).data;
  assert.equal(dash.business.monthProfit, 6500);
  const inv = await c1('/api/business/invoice', {
    method: 'POST',
    body: { customer: 'Rahul', taxPercent: 18, items: [{ name: 'Service', qty: 2, rate: 500 }, { name: 'Item', qty: 1, rate: 1000 }] },
  });
  assert.equal(inv.status, 201);
  assert.equal(inv.data.invoice.subtotal, 2000);
  assert.equal(inv.data.invoice.total, 2360);
  // isolation: c2 sees none of c1 data, cannot delete c1 record
  const c1Tasks = await c1('/api/data/tasks', { method: 'POST', body: { title: 'Secret task' } });
  assert.equal((await c2('/api/data/tasks')).data.items.length, 0);
  const del = await c2(`/api/data/tasks/${c1Tasks.data.item.id}`, { method: 'DELETE' });
  assert.equal(del.status, 404);
});

test('file analyse: summary + csv totals; memory guards', async () => {
  const c = client(); await signup(c, '9000000005');
  const long = 'Library me students padhai karte hain. Fees har mahine aati hai. '
    + 'Seats full rehti hain aur students khush hain. Fees se kharcha nikalta hai. '.repeat(3);
  const r = await c('/api/files/analyse', { method: 'POST', body: { name: 'notes.txt', text: long } });
  assert.equal(r.status, 200); assert.ok(r.data.summary.words > 20); assert.ok(r.data.summary.summary.length > 10);
  const csv = await c('/api/files/analyse', { method: 'POST', body: { name: 'sales.csv', text: 'item,amount\nPen,100\nBook,250\nBag,650' } });
  assert.equal(csv.data.csv.totals.amount, 1000);
  assert.equal(csv.data.csv.rowCount, 3);
  const badMem = await c('/api/data/memories', { method: 'POST', body: { text: 'mera password 1234 hai' } });
  assert.equal(badMem.status, 400);
  await c('/api/me', { method: 'PUT', body: { memoryPaused: true } });
  const paused = await c('/api/data/memories', { method: 'POST', body: { text: 'kuch yaad rakho' } });
  assert.equal(paused.status, 409);
  const exp = await c('/api/memory/export');
  assert.equal(exp.status, 200); assert.ok(Array.isArray(exp.data.memories));
});

test('parser units: when, amount, summarise, invoice', () => {
  const now = new Date('2027-01-01T10:00:00');
  const when = agent.parseWhen('kal shaam 5 baje', now);
  assert.equal(when.getDate(), 2); assert.equal(when.getHours(), 17);
  assert.equal(agent.parseAmount('2 hazaar kharcha'), 2000);
  assert.equal(agent.parseAmount('₹1,500'), 1500);
  assert.equal(agent.parseCommand('remind me tomorrow 9am to call Rahul').intent, 'addReminder');
  assert.equal(agent.invoiceTotals([{ name: 'A', qty: 3, rate: 100 }], 10).total, 330);
});
