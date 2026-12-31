'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { MemoryAdapter } = require('../src/db');
const { createTranslator, detectLanguage, LANGUAGES } = require('../src/translate');

// Deterministic fake translation provider: no network in tests.
const DICTIONARY = {
  'mujhe kal subah airport jana hai': { en: 'I have to go to the airport tomorrow morning', ur: 'مجھے کل صبح ہوائی اڈے جانا ہے', es: 'Tengo que ir al aeropuerto mañana por la mañana' },
  'hello how are you': { hi: 'नमस्ते, आप कैसे हैं', es: 'Hola, ¿cómo estás?', ur: 'ہیلو، آپ کیسے ہیں' },
};
function fakeProvider(text, source, target) {
  const key = text.trim().toLowerCase();
  const entry = DICTIONARY[key];
  if (entry && entry[target]) {
    return Promise.resolve({ text: entry[target], detected: source === 'auto' ? detectLanguage(text) : source });
  }
  return Promise.resolve({ text: `[${target}] ${text}`, detected: source === 'auto' ? detectLanguage(text) : source });
}

let server;
let base;

before(async () => {
  const db = new MemoryAdapter();
  await db.init();
  const translator = createTranslator({ db, provider: fakeProvider });
  server = createApp({ db, env: { NODE_ENV: 'test' }, translator });
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function req(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  let json = null;
  try { json = await res.json(); } catch { /* non-json */ }
  return { status: res.status, json, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

test('health and languages', async () => {
  const health = await req('/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.service, 'voicebridge-ai');
  const langs = await req('/api/languages');
  assert.equal(langs.json.languages.length, 19);
  assert.equal(LANGUAGES.length, 19);
});

test('language detection by script and Hinglish', () => {
  assert.equal(detectLanguage('नमस्ते आप कैसे हैं'), 'hi');
  assert.equal(detectLanguage('Mujhe kal subah airport jana hai'), 'hi');
  assert.equal(detectLanguage('こんにちは'), 'ja');
  assert.equal(detectLanguage('안녕하세요'), 'ko');
  assert.equal(detectLanguage('你好'), 'zh');
  assert.equal(detectLanguage('Привет'), 'ru');
  assert.equal(detectLanguage('Hello my friend'), 'en');
});

test('signup, duplicate, login, me, profile', async () => {
  const signup = await req('/api/auth/signup', {
    method: 'POST',
    body: { name: 'Harshit', identifier: '+91 98765-43210', password: 'secret1', country: 'India', language: 'hi' },
  });
  assert.equal(signup.status, 201);
  assert.equal(signup.json.user.name, 'Harshit');
  assert.equal(signup.json.user.identifier, '9876543210');
  assert.ok(signup.cookie.includes('vb_session='));

  const duplicate = await req('/api/auth/signup', {
    method: 'POST',
    body: { name: 'Other', identifier: '9876543210', password: 'secret2' },
  });
  assert.equal(duplicate.status, 409);

  const wrong = await req('/api/auth/login', {
    method: 'POST', body: { identifier: '9876543210', password: 'wrong-pass' },
  });
  assert.equal(wrong.status, 401);

  const login = await req('/api/auth/login', {
    method: 'POST', body: { identifier: '9876543210', password: 'secret1' },
  });
  assert.equal(login.status, 200);

  const me = await req('/api/auth/me', { cookie: login.cookie });
  assert.equal(me.json.user.name, 'Harshit');

  const anon = await req('/api/auth/me');
  assert.equal(anon.json.user, null);

  const profile = await req('/api/profile', {
    method: 'PUT', cookie: login.cookie, body: { language: 'pa', country: 'India' },
  });
  assert.equal(profile.json.user.language, 'pa');

  const noAuth = await req('/api/profile', { method: 'PUT', body: { name: 'X' } });
  assert.equal(noAuth.status, 401);
});

test('translate endpoint with auto-detect and multiple targets', async () => {
  const r = await req('/api/translate', {
    method: 'POST',
    body: { text: 'Mujhe kal subah airport jana hai', source: 'auto', targets: ['en', 'ur', 'es'] },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.detected, 'hi');
  assert.equal(r.json.translations.en, 'I have to go to the airport tomorrow morning');
  assert.ok(r.json.translations.ur.includes('ہوائی'));
  assert.ok(r.json.translations.es.includes('aeropuerto'));

  const same = await req('/api/translate', {
    method: 'POST', body: { text: 'Hello', source: 'en', targets: ['en'] },
  });
  assert.equal(same.json.translations.en, 'Hello');
});

test('room create, guest join, translated message pipeline, presence', async () => {
  const created = await req('/api/rooms', {
    method: 'POST', body: { name: 'Harshit', language: 'hi' },
  });
  assert.equal(created.status, 201);
  assert.match(created.json.code, /^[A-Z0-9]{6}$/);
  const code = created.json.code;

  const joined = await req(`/api/rooms/${code}/join`, {
    method: 'POST', body: { name: 'Maria', language: 'es' },
  });
  assert.equal(joined.status, 200);
  assert.equal(joined.json.members.length, 2);

  // Hindi speaker sends; server translates into Spanish for Maria.
  const sent = await req(`/api/rooms/${code}/messages`, {
    method: 'POST',
    headers: { 'X-Member-Token': created.json.memberToken },
    body: { text: 'Mujhe kal subah airport jana hai', kind: 'voice', sourceLang: 'hi' },
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.json.message.translations.hi, 'Mujhe kal subah airport jana hai');
  assert.ok(sent.json.message.translations.es.includes('aeropuerto'));

  // Maria polls and sees the message + both members online.
  const stateRes = await req(`/api/rooms/${code}/state?since=0`, {
    headers: { 'X-Member-Token': joined.json.memberToken },
  });
  assert.equal(stateRes.status, 200);
  assert.equal(stateRes.json.messages.length, 1);
  assert.equal(stateRes.json.members.filter((m) => m.online).length, 2);

  // Client-supplied translations are kept (phone fallback path).
  const sent2 = await req(`/api/rooms/${code}/messages`, {
    method: 'POST',
    headers: { 'X-Member-Token': joined.json.memberToken },
    body: {
      text: 'Hola', kind: 'text', sourceLang: 'es',
      translations: { hi: 'नमस्ते' },
    },
  });
  assert.equal(sent2.json.message.translations.hi, 'नमस्ते');

  // Auth boundaries: no token / wrong token cannot read or post.
  const noToken = await req(`/api/rooms/${code}/state?since=0`);
  assert.equal(noToken.status, 401);
  const badToken = await req(`/api/rooms/${code}/messages`, {
    method: 'POST',
    headers: { 'X-Member-Token': 'not-a-real-token' },
    body: { text: 'hi', sourceLang: 'en' },
  });
  assert.equal(badToken.status, 401);

  const missing = await req('/api/rooms/ZZZZZZ/join', {
    method: 'POST', body: { name: 'X', language: 'en' },
  });
  assert.equal(missing.status, 404);

  const leave = await req(`/api/rooms/${code}/leave`, {
    method: 'POST', headers: { 'X-Member-Token': joined.json.memberToken }, body: {},
  });
  assert.equal(leave.status, 200);
});

test('group room: third participant hears own language', async () => {
  const created = await req('/api/rooms', {
    method: 'POST', body: { name: 'A', language: 'hi' },
  });
  const code = created.json.code;
  await req(`/api/rooms/${code}/join`, { method: 'POST', body: { name: 'B', language: 'en' } });
  await req(`/api/rooms/${code}/join`, { method: 'POST', body: { name: 'C', language: 'ur' } });
  const sent = await req(`/api/rooms/${code}/messages`, {
    method: 'POST',
    headers: { 'X-Member-Token': created.json.memberToken },
    body: { text: 'Mujhe kal subah airport jana hai', kind: 'voice', sourceLang: 'hi' },
  });
  assert.ok(sent.json.message.translations.en.includes('airport'));
  assert.ok(sent.json.message.translations.ur.includes('ہوائی'));
});

test('contacts are per-user with favourites', async () => {
  const a = await req('/api/auth/signup', {
    method: 'POST', body: { name: 'User A', identifier: 'a@example.com', password: 'secret1', language: 'hi' },
  });
  const b = await req('/api/auth/signup', {
    method: 'POST', body: { name: 'User B', identifier: 'b@example.com', password: 'secret1', language: 'en' },
  });
  const added = await req('/api/contacts', {
    method: 'POST', cookie: a.cookie,
    body: { name: 'Maria', mobile: '1234567890', language: 'es', favourite: true },
  });
  assert.equal(added.status, 201);

  const listA = await req('/api/contacts', { cookie: a.cookie });
  assert.equal(listA.json.contacts.length, 1);
  const listB = await req('/api/contacts', { cookie: b.cookie });
  assert.equal(listB.json.contacts.length, 0);

  const crossDelete = await req(`/api/contacts/${added.json.contact.id}`, {
    method: 'DELETE', cookie: b.cookie,
  });
  assert.equal(crossDelete.status, 404);

  const anon = await req('/api/contacts');
  assert.equal(anon.status, 401);
});

test('history consent gate and delete', async () => {
  const u = await req('/api/auth/signup', {
    method: 'POST', body: { name: 'Hist User', identifier: 'hist@example.com', password: 'secret1' },
  });
  const saved = await req('/api/history', {
    method: 'POST', cookie: u.cookie,
    body: {
      title: 'Call ABC123', roomCode: 'ABC123', participants: ['Hist User', 'Maria'],
      transcript: [{ name: 'Hist User', original: 'Namaste', translated: 'Hola', sourceLang: 'hi' }],
    },
  });
  assert.equal(saved.status, 201);
  assert.equal(saved.json.saved, true);

  await req('/api/profile', { method: 'PUT', cookie: u.cookie, body: { historyConsent: false } });
  const blocked = await req('/api/history', {
    method: 'POST', cookie: u.cookie,
    body: { title: 'Should not save', transcript: [] },
  });
  assert.equal(blocked.json.saved, false);

  const list = await req('/api/history', { cookie: u.cookie });
  assert.equal(list.json.history.length, 1);
  assert.equal(list.json.consent, false);

  const del = await req(`/api/history/${saved.json.entry.id}`, {
    method: 'DELETE', cookie: u.cookie,
  });
  assert.equal(del.status, 200);
  const afterDel = await req('/api/history', { cookie: u.cookie });
  assert.equal(afterDel.json.history.length, 0);
});

test('feedback, plans and integrations are honest', async () => {
  const fb = await req('/api/feedback', {
    method: 'POST', body: { rating: 'up', original: 'Namaste', translated: 'Hola' },
  });
  assert.equal(fb.status, 201);
  const badFb = await req('/api/feedback', { method: 'POST', body: { rating: 'meh' } });
  assert.equal(badFb.status, 400);

  const plans = await req('/api/plans');
  assert.equal(plans.json.paymentsLive, false);
  assert.equal(plans.json.plans.length, 3);

  const integrations = await req('/api/integrations');
  const otp = integrations.json.integrations.find((i) => i.id === 'otp');
  assert.equal(otp.live, false);
});

test('static shell, manifest and service worker', async () => {
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.ok(html.includes('VoiceBridge'));
  assert.ok(html.includes('manifest.webmanifest'));

  const manifest = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(manifest.status, 200);
  const manifestJson = await manifest.json();
  assert.equal(manifestJson.name, 'VoiceBridge AI');
  assert.equal(manifestJson.display, 'standalone');

  const sw = await fetch(`${base}/sw.js`);
  assert.equal(sw.status, 200);
  const swText = await sw.text();
  assert.ok(swText.includes("/api/"));
});
