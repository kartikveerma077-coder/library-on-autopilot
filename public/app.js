'use strict';
/* VoiceBridge AI frontend.
   - Call rooms sync by polling (works on serverless hosting).
   - Speech in: browser SpeechRecognition (Chrome/Edge best).
   - Speech out: browser speechSynthesis in the receiver's language.
   - Translation: server API first; if the server provider is busy,
     the sender's phone retries MyMemory directly (its own IP quota),
     so translation keeps working on any visitor's phone. */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const FALLBACK_LANGS = [
  ['en', 'English', 'en-US'], ['hi', 'Hindi', 'hi-IN'], ['es', 'Spanish', 'es-ES'],
  ['fr', 'French', 'fr-FR'], ['de', 'German', 'de-DE'], ['zh', 'Chinese', 'zh-CN'],
  ['ja', 'Japanese', 'ja-JP'], ['ko', 'Korean', 'ko-KR'], ['ar', 'Arabic', 'ar-SA'],
  ['ru', 'Russian', 'ru-RU'], ['pt', 'Portuguese', 'pt-PT'], ['it', 'Italian', 'it-IT'],
  ['bn', 'Bengali', 'bn-IN'], ['pa', 'Punjabi', 'pa-IN'], ['ur', 'Urdu', 'ur-PK'],
  ['ta', 'Tamil', 'ta-IN'], ['te', 'Telugu', 'te-IN'], ['mr', 'Marathi', 'mr-IN'],
  ['gu', 'Gujarati', 'gu-IN'],
].map(([code, name, speech]) => ({ code, name, native: name, speech }));

let LANGUAGES = FALLBACK_LANGS;
const langByCode = (code) => LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
const AVATAR_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#059669', '#0891b2', '#4f46e5', '#be185d'];

const state = {
  user: null,
  authMode: 'login',
  signupColor: AVATAR_COLORS[0],
  call: null, // {code, memberId, memberToken, members, seq, startedAt, pollTimer, timerInt, transcript:[]}
  muted: false,
  speaker: true,
  translationOn: true,
  spokenIds: new Set(),
  installPrompt: null,
};

function toast(message, ms = 3200) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function api(pathname, options = {}) {
  const res = await fetch(pathname, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

/* ---------------- translation (server + phone fallback) ---------------- */

async function translateViaServer(text, source, targets) {
  return api('/api/translate', { method: 'POST', body: { text, source, targets } });
}

// Direct from this phone: MyMemory quota is per IP, so a visitor's
// phone has its own fresh quota even if the server IP is exhausted.
async function translateViaPhone(text, source, target) {
  const src = source === 'auto' ? detectLocal(text) : source;
  const url = 'https://api.mymemory.translated.net/get'
    + `?q=${encodeURIComponent(text.slice(0, 480))}`
    + `&langpair=${encodeURIComponent(`${src}|${target}`)}`;
  const res = await fetch(url);
  const json = await res.json();
  const out = json && json.responseData && json.responseData.translatedText;
  if (!out || /MYMEMORY WARNING|INVALID/i.test(out)) throw new Error('phone translation busy');
  return { text: String(out).trim(), detected: src };
}

function detectLocal(text) {
  const t = String(text || '');
  if (/[\u3040-\u30FF]/.test(t)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(t)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(t)) return 'zh';
  if (/[\u0400-\u04FF]/.test(t)) return 'ru';
  if (/[\u0980-\u09FF]/.test(t)) return 'bn';
  if (/[\u0A00-\u0A7F]/.test(t)) return 'pa';
  if (/[\u0B80-\u0BFF]/.test(t)) return 'ta';
  if (/[\u0C00-\u0C7F]/.test(t)) return 'te';
  if (/[\u0A80-\u0AFF]/.test(t)) return 'gu';
  if (/[\u0600-\u06FF]/.test(t)) return /[\u0679\u0688\u0691\u06D2\u06BE]/.test(t) ? 'ur' : 'ar';
  if (/[\u0900-\u097F]/.test(t)) return 'hi';
  if (/\b(mujhe|mera|kya|hai|nahi|kaise|aap|tum|kal|jana|chahiye|theek|accha|bhai|aur|bhi)\b/i.test(t)) return 'hi';
  if (/\b(hola|gracias|buenos)\b/i.test(t)) return 'es';
  if (/\b(bonjour|merci)\b/i.test(t)) return 'fr';
  if (/\b(hallo|danke)\b/i.test(t)) return 'de';
  return 'en';
}

// Returns {detected, translations:{code:text}}; throws only if every
// route failed for every target.
async function translateText(text, source, targets) {
  const wanted = [...new Set(targets)].filter(Boolean);
  let detected = source === 'auto' ? detectLocal(text) : source;
  const translations = {};
  try {
    const r = await translateViaServer(text, source, wanted);
    Object.assign(translations, r.translations || {});
    if (r.detected) detected = r.detected;
  } catch { /* fall through to phone route */ }
  const missing = wanted.filter((t) => t !== detected && !translations[t]);
  await Promise.all(missing.map(async (target) => {
    try {
      const r = await translateViaPhone(text, source === 'auto' ? detected : source, target);
      translations[target] = r.text;
    } catch { /* leave missing */ }
  }));
  if (wanted.some((t) => t !== detected) && !Object.keys(translations).length) {
    throw new Error('Translation service is busy right now. Please try again in a moment.');
  }
  return { detected, translations };
}

/* ---------------- speech out ---------------- */

function pickVoice(langCode, gender) {
  const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  const speechTag = langByCode(langCode).speech.toLowerCase();
  const prefix = langCode.toLowerCase();
  const matches = voices.filter((v) => {
    const tag = (v.lang || '').toLowerCase().replace('_', '-');
    return tag === speechTag || tag.startsWith(`${prefix}-`) || tag === prefix;
  });
  if (!matches.length) return null;
  const femaleHints = /female|woman|zira|samantha|veena|lekha|heera|priya|kajal|swara|google.*(hindi|english india)|zira/i;
  const maleHints = /male|man|david|ravi|hemant|madhur|prabhat/i;
  const hint = gender === 'male' ? maleHints : femaleHints;
  return matches.find((v) => hint.test(v.name)) || matches[0];
}

function speak(text, langCode) {
  if (!state.speaker || !text || !('speechSynthesis' in window)) return;
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = langByCode(langCode).speech;
  const gender = $('#voiceGender') ? $('#voiceGender').value : 'female';
  const voice = pickVoice(langCode, gender);
  if (voice) utter.voice = voice;
  utter.rate = $('#voiceSpeed') ? Number($('#voiceSpeed').value || 1) : 1;
  speechSynthesis.speak(utter);
}

if ('speechSynthesis' in window) {
  speechSynthesis.getVoices();
  speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
}

/* ---------------- speech in ---------------- */

const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
let activeRecognition = null;

function listenOnce(langCode, { onInterim, onFinal, onError, onEnd } = {}) {
  if (!SpeechRecognitionCtor) {
    if (onError) onError('Microphone speech is not supported in this browser. Please type instead (Chrome/Edge work best).');
    return null;
  }
  stopListening();
  const rec = new SpeechRecognitionCtor();
  rec.lang = langByCode(langCode).speech;
  rec.interimResults = true;
  rec.continuous = false;
  let finalText = '';
  rec.onresult = (event) => {
    let interim = '';
    for (const result of event.results) {
      if (result.isFinal) finalText += result[0].transcript;
      else interim += result[0].transcript;
    }
    if (interim && onInterim) onInterim(interim);
    if (finalText && onFinal) onFinal(finalText.trim());
  };
  rec.onerror = (event) => {
    if (onError) {
      onError(event.error === 'not-allowed'
        ? 'Microphone permission denied. Allow the mic in browser settings, or type instead.'
        : 'Could not hear clearly. Please try again or type.');
    }
  };
  rec.onend = () => {
    if (activeRecognition === rec) activeRecognition = null;
    if (onEnd) onEnd(finalText.trim());
  };
  activeRecognition = rec;
  try { rec.start(); } catch { /* already started */ }
  return rec;
}

function stopListening() {
  if (activeRecognition) {
    try { activeRecognition.stop(); } catch { /* ignore */ }
    activeRecognition = null;
  }
}

/* ---------------- views ---------------- */

function showView(name) {
  for (const view of $$('.view')) view.classList.add('hidden');
  const el = $(`#view-${name}`);
  if (el) el.classList.remove('hidden');
  for (const btn of $$('.bottom-nav button')) {
    btn.classList.toggle('on', btn.dataset.nav === name);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (name === 'contacts') loadContacts();
  if (name === 'history') loadHistory();
  if (name === 'plans') loadPlans();
  if (name === 'settings') loadSettings();
}

function fillLanguageSelect(select, selected, { includeAuto = false } = {}) {
  if (!select) return;
  select.innerHTML = (includeAuto ? '<option value="auto">🌐 Auto detect</option>' : '')
    + LANGUAGES.map((l) => `<option value="${l.code}">${escapeHtml(l.name)} · ${escapeHtml(l.native)}</option>`).join('');
  if (selected) select.value = selected;
}

function myLanguage() {
  return (state.user && state.user.language)
    || localStorage.getItem('vb_lang') || 'hi';
}

function myName() {
  return (state.user && state.user.name)
    || localStorage.getItem('vb_name') || '';
}

/* ---------------- auth ---------------- */

function setAuthMode(mode) {
  state.authMode = mode;
  $('#tabLogin').classList.toggle('on', mode === 'login');
  $('#tabSignup').classList.toggle('on', mode === 'signup');
  $('#authNameField').classList.toggle('hidden', mode !== 'signup');
  $('#signupExtra').classList.toggle('hidden', mode !== 'signup');
  $('#authSubmit').textContent = mode === 'signup' ? 'Create Account' : 'Sign In';
  $('#authPassword').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  $('#authError').classList.add('hidden');
}

function refreshAuthButton() {
  $('#authBtn').textContent = state.user ? `👤 ${state.user.name.split(' ')[0]}` : 'Sign In';
  if (state.user) {
    $('#homeName').value = state.user.name;
    $('#homeLang').value = state.user.language;
  }
}

async function submitAuth(event) {
  event.preventDefault();
  const errorEl = $('#authError');
  errorEl.classList.add('hidden');
  const identifier = $('#authIdentifier').value.trim();
  const password = $('#authPassword').value;
  try {
    let data;
    if (state.authMode === 'signup') {
      data = await api('/api/auth/signup', {
        method: 'POST',
        body: {
          name: $('#authName').value.trim(),
          identifier,
          password,
          country: $('#authCountry').value.trim(),
          language: $('#authLang').value,
          color: state.signupColor,
        },
      });
    } else {
      data = await api('/api/auth/login', { method: 'POST', body: { identifier, password } });
    }
    state.user = data.user;
    localStorage.setItem('vb_name', data.user.name);
    localStorage.setItem('vb_lang', data.user.language);
    refreshAuthButton();
    $('#authModal').classList.add('hidden');
    toast(`Welcome, ${data.user.name.split(' ')[0]}! 👋`);
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.classList.remove('hidden');
  }
}

/* ---------------- call rooms ---------------- */

function inviteLink(code) {
  return `${location.origin}/?room=${code}`;
}

async function startCall() {
  const name = $('#homeName').value.trim() || myName();
  const language = $('#homeLang').value;
  if (!name && !state.user) {
    toast('Please enter your name first.');
    $('#homeName').focus();
    return;
  }
  localStorage.setItem('vb_name', name);
  localStorage.setItem('vb_lang', language);
  try {
    const data = await api('/api/rooms', { method: 'POST', body: { name, language } });
    enterCall(data, language);
    toast('Call started! Share the code with the other person 📤');
  } catch (err) {
    toast(err.message);
  }
}

async function joinCall(codeRaw) {
  const code = String(codeRaw || '').trim().toUpperCase();
  if (code.length !== 6) {
    toast('Enter the 6-letter call code.');
    return;
  }
  const name = $('#homeName').value.trim() || myName();
  const language = $('#homeLang').value;
  if (!name && !state.user) {
    toast('Please enter your name first, then join.');
    $('#homeName').focus();
    return;
  }
  localStorage.setItem('vb_name', name);
  localStorage.setItem('vb_lang', language);
  try {
    const data = await api(`/api/rooms/${code}/join`, {
      method: 'POST', body: { name, language },
    });
    enterCall(data, language);
    toast('Joined the call! 🎉');
  } catch (err) {
    toast(err.message);
  }
}

function enterCall(data, language) {
  leaveCall({ silent: true, skipHistory: true });
  state.call = {
    code: data.code,
    memberId: data.memberId,
    memberToken: data.memberToken,
    members: data.members || [data.member],
    seq: 0,
    startedAt: Date.now(),
    transcript: [],
    pollTimer: null,
    timerInt: null,
  };
  state.spokenIds = new Set();
  $('#callCode').textContent = data.code;
  $('#callTitle').textContent = (data.room && data.room.title) || 'VoiceBridge Call';
  $('#callLang').value = language;
  $('#subtitles').innerHTML = '<div class="empty-note">Waiting for the other person to join…<br>Share the code or invite link above. Then hold <b>🎙️ Speak</b> and talk in your language.</div>';
  renderMembers();
  showView('call');
  updateCallStatus();
  state.call.timerInt = setInterval(updateCallTimer, 1000);
  updateCallTimer();
  pollCall();
  state.call.pollTimer = setInterval(pollCall, 1400);
}

function updateCallTimer() {
  if (!state.call) return;
  const sec = Math.floor((Date.now() - state.call.startedAt) / 1000);
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  $('#callTimer').textContent = `${mm}:${ss}`;
}

function updateCallStatus() {
  if (!state.call) return;
  const others = state.call.members.filter((m) => m.id !== state.call.memberId);
  const onlineOthers = others.filter((m) => m.online);
  $('#callStatus').textContent = others.length === 0
    ? 'Waiting for others to join…'
    : `${state.call.members.length} people · ${onlineOthers.length + 1} online`;
  $('#callWave').classList.toggle('live', onlineOthers.length > 0);
}

function renderMembers() {
  if (!state.call) return;
  $('#members').innerHTML = state.call.members.map((m) => `
    <div class="member">
      <div class="avatar ${m.online ? 'online' : ''}" style="background:${escapeHtml(m.color || '#2563eb')}">${escapeHtml((m.name || '?').trim().charAt(0).toUpperCase())}</div>
      <div>
        <div class="m-name">${escapeHtml(m.name)}${m.id === state.call.memberId ? ' (you)' : ''}</div>
        <div class="m-lang">${escapeHtml(langByCode(m.language).name)}${m.online ? ' · online' : ' · away'}</div>
      </div>
    </div>`).join('');
  updateCallStatus();
}

async function pollCall() {
  if (!state.call) return;
  const { code, memberToken, seq } = state.call;
  try {
    const data = await api(`/api/rooms/${code}/state?since=${seq}`, {
      headers: { 'X-Member-Token': memberToken },
    });
    if (!state.call || state.call.code !== code) return;
    state.call.members = data.members;
    state.call.seq = data.seq;
    renderMembers();
    for (const message of data.messages) renderMessage(message);
  } catch {
    // Transient network/serverless hiccup: next poll retries.
  }
}

function myCallLanguage() {
  return $('#callLang').value || myLanguage();
}

function renderMessage(message) {
  if (!state.call) return;
  const mine = message.memberId === state.call.memberId;
  const myLang = myCallLanguage();
  const translated = message.translations && message.translations[myLang];
  const mainText = state.translationOn && translated ? translated : message.original;
  const showOriginal = mainText !== message.original;
  const box = $('#subtitles');
  const empty = box.querySelector('.empty-note');
  if (empty) empty.remove();
  const bubble = document.createElement('div');
  bubble.className = `bubble ${mine ? 'me' : 'them'}`;
  bubble.innerHTML = `
    <div class="b-name">${escapeHtml(message.memberName)} · ${escapeHtml(langByCode(message.sourceLang).name)}${message.kind === 'text' ? ' · typed' : ''}</div>
    <div class="b-main">${escapeHtml(mainText)}</div>
    ${showOriginal ? `<div class="b-orig">${escapeHtml(message.original)}</div>` : ''}
    <div class="b-actions">
      <button type="button" data-act="play">🔊 Play</button>
      <button type="button" data-act="up">👍</button>
      <button type="button" data-act="down">👎</button>
    </div>`;
  bubble.querySelector('[data-act="play"]').addEventListener('click', () => {
    speak(mainText, state.translationOn && translated ? myLang : message.sourceLang);
  });
  for (const rating of ['up', 'down']) {
    bubble.querySelector(`[data-act="${rating}"]`).addEventListener('click', async (e) => {
      e.currentTarget.textContent = rating === 'up' ? '👍 Thanks' : '👎 Noted';
      try {
        await api('/api/feedback', {
          method: 'POST',
          body: {
            messageId: message.id, rating, original: message.original,
            translated: translated || '', sourceLang: message.sourceLang, targetLang: myLang,
          },
        });
      } catch { /* feedback is best-effort */ }
    });
  }
  box.appendChild(bubble);
  box.scrollTop = box.scrollHeight;

  state.call.transcript.push({
    name: message.memberName,
    original: message.original,
    translated: translated || '',
    sourceLang: message.sourceLang,
    at: message.createdAt,
  });

  // Speak incoming translated speech aloud (once per message).
  if (!mine && state.translationOn && translated && !state.spokenIds.has(message.id)) {
    state.spokenIds.add(message.id);
    speak(translated, myLang);
  }
}

async function sendCallMessage(text, kind) {
  if (!state.call || !text.trim()) return;
  const sourceLang = myCallLanguage();
  const targets = [...new Set(state.call.members.map((m) => m.language))];
  let translations = {};
  try {
    const r = await translateText(text.trim(), sourceLang, targets);
    translations = r.translations;
  } catch {
    toast('Translation is busy — sending original text, they can still read it.');
  }
  try {
    const data = await api(`/api/rooms/${state.call.code}/messages`, {
      method: 'POST',
      headers: { 'X-Member-Token': state.call.memberToken },
      body: { text: text.trim(), kind, sourceLang, translations },
    });
    state.call.seq = Math.max(state.call.seq, data.message.seq);
    renderMessage(data.message);
  } catch (err) {
    toast(err.message);
  }
}

async function leaveCall({ silent = false, skipHistory = false } = {}) {
  if (!state.call) return;
  const call = state.call;
  state.call = null;
  clearInterval(call.pollTimer);
  clearInterval(call.timerInt);
  stopListening();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  try {
    await api(`/api/rooms/${call.code}/leave`, {
      method: 'POST', headers: { 'X-Member-Token': call.memberToken }, body: {},
    });
  } catch { /* room expires on its own */ }
  if (!skipHistory && state.user && call.transcript.length) {
    try {
      const r = await api('/api/history', {
        method: 'POST',
        body: {
          title: `Call ${call.code}`,
          roomCode: call.code,
          participants: call.members.map((m) => m.name),
          transcript: call.transcript,
        },
      });
      if (!silent && r.saved) toast('Call ended. Transcript saved to History 🕘');
      else if (!silent) toast('Call ended.');
    } catch {
      if (!silent) toast('Call ended.');
    }
  } else if (!silent) {
    toast('Call ended.');
  }
}

/* ---------------- face to face + quick ---------------- */

async function faceTranslate(side) {
  const fromSel = side === 'A' ? $('#faceLangA') : $('#faceLangB');
  const toSel = side === 'A' ? $('#faceLangB') : $('#faceLangA');
  const input = side === 'A' ? $('#faceInputA') : $('#faceInputB');
  const out = side === 'A' ? $('#faceOutB') : $('#faceOutA');
  const text = input.value.trim();
  if (!text) return;
  out.innerHTML = '<span class="muted">Translating…</span>';
  try {
    const r = await translateText(text, fromSel.value, [toSel.value]);
    const translated = r.translations[toSel.value] || text;
    out.innerHTML = `<div class="f-main">${escapeHtml(translated)}</div>
      <div class="f-orig">${escapeHtml(text)}</div>
      <div class="row-gap"><button class="btn btn-secondary btn-small" type="button">🔊 Play again</button></div>`;
    out.querySelector('button').addEventListener('click', () => speak(translated, toSel.value));
    speak(translated, toSel.value);
    input.value = '';
  } catch (err) {
    out.innerHTML = `<span class="muted">${escapeHtml(err.message)}</span>`;
  }
}

function faceMic(side) {
  const fromSel = side === 'A' ? $('#faceLangA') : $('#faceLangB');
  const input = side === 'A' ? $('#faceInputA') : $('#faceInputB');
  const btn = side === 'A' ? $('#faceMicA') : $('#faceMicB');
  btn.textContent = '🔴 Listening… tap to stop';
  let sent = false;
  listenOnce(fromSel.value, {
    onInterim: (t) => { input.value = t; },
    onFinal: (t) => {
      input.value = t;
      if (!sent) { sent = true; faceTranslate(side); }
    },
    onError: (msg) => toast(msg),
    onEnd: () => { btn.textContent = '🎙️ Speak'; },
  });
}

async function quickTranslate() {
  const text = $('#quickInput').value.trim();
  if (!text) { toast('Speak or type something first.'); return; }
  const from = $('#quickFrom').value;
  const to = $('#quickTo').value;
  const out = $('#quickOutput');
  out.innerHTML = '<span class="muted">Translating…</span>';
  try {
    const r = await translateText(text, from, [to]);
    const translated = r.translations[to] || text;
    out.innerHTML = `
      <div class="muted small">${escapeHtml(langByCode(r.detected).name)} → ${escapeHtml(langByCode(to).name)}</div>
      <div class="q-main">${escapeHtml(translated)}</div>
      <div class="row-gap">
        <button class="btn btn-secondary btn-small" id="quickPlayBtn" type="button">🔊 Play</button>
        <button class="btn btn-ghost btn-small" id="quickCopyBtn" type="button">📋 Copy</button>
      </div>`;
    $('#quickPlayBtn').addEventListener('click', () => speak(translated, to));
    $('#quickCopyBtn').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(translated); toast('Copied 📋'); } catch { toast(translated); }
    });
    speak(translated, to);
  } catch (err) {
    out.innerHTML = `<span class="muted">${escapeHtml(err.message)}</span>`;
  }
}

/* ---------------- contacts / history / plans / settings ---------------- */

function signInPrompt(bodyEl, what) {
  bodyEl.innerHTML = `
    <p class="muted">${what} needs a free account so your data stays yours on every phone.</p>
    <button class="btn btn-primary" type="button">Sign In / Create Account</button>`;
  bodyEl.querySelector('button').addEventListener('click', () => {
    $('#authModal').classList.remove('hidden');
  });
}

async function loadContacts() {
  const body = $('#contactsBody');
  if (!state.user) return signInPrompt(body, 'Contacts');
  body.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const { contacts } = await api('/api/contacts');
    body.innerHTML = `
      <form id="contactForm">
        <label class="field"><span>Name</span><input id="contactName" required placeholder="Contact name"></label>
        <label class="field"><span>Mobile (optional)</span><input id="contactMobile" placeholder="9876543210"></label>
        <label class="field"><span>Their language</span><select id="contactLang"></select></label>
        <button class="btn btn-primary" type="submit">➕ Add Contact</button>
      </form>
      <div id="contactList" style="margin-top:14px"></div>`;
    fillLanguageSelect($('#contactLang'), 'en');
    const list = $('#contactList');
    if (!contacts.length) {
      list.innerHTML = '<p class="empty-note">No contacts yet. Add someone you talk to often.</p>';
    } else {
      list.innerHTML = contacts.map((c) => `
        <div class="list-item">
          <div class="avatar" style="background:#2563eb">${escapeHtml(c.name.charAt(0).toUpperCase())}</div>
          <div class="grow">
            <div><b>${escapeHtml(c.name)}</b> ${c.favourite ? '⭐' : ''}</div>
            <div class="muted small">${escapeHtml(langByCode(c.language).name)}${c.mobile ? ` · ${escapeHtml(c.mobile)}` : ''}</div>
          </div>
          <button class="icon-btn" data-fav="${c.id}" title="Favourite">${c.favourite ? '⭐' : '☆'}</button>
          <button class="icon-btn" data-call="${c.id}" title="Start call">📞</button>
          <button class="icon-btn" data-del="${c.id}" title="Delete">🗑️</button>
        </div>`).join('');
      list.querySelectorAll('[data-fav]').forEach((btn) => btn.addEventListener('click', async () => {
        const c = contacts.find((x) => x.id === btn.dataset.fav);
        await api(`/api/contacts/${c.id}`, { method: 'PUT', body: { favourite: !c.favourite } });
        loadContacts();
      }));
      list.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
        await api(`/api/contacts/${btn.dataset.del}`, { method: 'DELETE' });
        loadContacts();
      }));
      list.querySelectorAll('[data-call]').forEach((btn) => btn.addEventListener('click', () => {
        showView('home');
        startCall();
      }));
    }
    $('#contactForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/contacts', {
          method: 'POST',
          body: {
            name: $('#contactName').value.trim(),
            mobile: $('#contactMobile').value.trim(),
            language: $('#contactLang').value,
          },
        });
        loadContacts();
      } catch (err) { toast(err.message); }
    });
  } catch (err) {
    body.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

async function loadHistory() {
  const body = $('#historyBody');
  if (!state.user) return signInPrompt(body, 'History');
  body.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const { history, consent } = await api('/api/history');
    body.innerHTML = `
      <div class="switch-row">
        <div><b>Save call transcripts</b><div class="muted small">Only saved with your consent. Calls are never recorded.</div></div>
        <label class="switch"><input type="checkbox" id="consentToggle" ${consent ? 'checked' : ''}><i></i></label>
      </div>
      <div id="historyList"></div>
      ${history.length ? '<button class="btn btn-danger btn-small" id="clearHistoryBtn" type="button" style="margin-top:14px">🗑️ Delete All History</button>' : ''}`;
    $('#consentToggle').addEventListener('change', async (e) => {
      const data = await api('/api/profile', {
        method: 'PUT', body: { historyConsent: e.target.checked },
      });
      state.user = data.user;
      toast(e.target.checked ? 'Transcript saving ON' : 'Transcript saving OFF — nothing will be saved');
    });
    const list = $('#historyList');
    if (!history.length) {
      list.innerHTML = '<p class="empty-note">No saved calls yet.</p>';
    } else {
      list.innerHTML = history.map((h) => `
        <div class="list-item">
          <div class="grow">
            <div><b>${escapeHtml(h.title)}</b></div>
            <div class="muted small">${escapeHtml(new Date(h.createdAt).toLocaleString())} · ${h.transcript.length} lines${h.participants.length ? ` · ${escapeHtml(h.participants.join(', '))}` : ''}</div>
            <div class="muted small">${h.transcript.slice(0, 2).map((l) => escapeHtml(l.translated || l.original)).join(' · ')}</div>
          </div>
          <button class="icon-btn" data-del-history="${h.id}" title="Delete">🗑️</button>
        </div>`).join('');
      list.querySelectorAll('[data-del-history]').forEach((btn) => btn.addEventListener('click', async () => {
        await api(`/api/history/${btn.dataset.delHistory}`, { method: 'DELETE' });
        loadHistory();
      }));
    }
    const clearBtn = $('#clearHistoryBtn');
    if (clearBtn) clearBtn.addEventListener('click', async () => {
      await api('/api/history/all', { method: 'DELETE' });
      loadHistory();
    });
  } catch (err) {
    body.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

async function loadPlans() {
  const body = $('#plansBody');
  body.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const data = await api('/api/plans');
    body.innerHTML = `
      <div class="plan-grid">
        ${data.plans.map((p) => `
          <div class="plan ${p.id === 'premium' ? 'popular' : ''}">
            <h3>${escapeHtml(p.name)}${p.id === 'free' ? ' · current' : ''}</h3>
            <div class="price">${escapeHtml(p.price)}</div>
            <ul>${p.features.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>
            ${p.id === 'free'
              ? '<button class="btn btn-secondary" type="button" disabled>Active now ✅</button>'
              : '<button class="btn btn-primary" type="button" data-upgrade>Upgrade</button>'}
          </div>`).join('')}
      </div>
      <p class="hint" style="margin-top:12px">${escapeHtml(data.note)}</p>`;
    body.querySelectorAll('[data-upgrade]').forEach((btn) => btn.addEventListener('click', () => {
      toast('Payments are not live yet — nothing is charged. Free features work now ✅');
    }));
  } catch (err) {
    body.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

async function loadSettings() {
  const body = $('#settingsBody');
  let integrationsHtml = '';
  try {
    const data = await api('/api/integrations');
    integrationsHtml = data.integrations.map((i) => `
      <div class="list-item">
        <div class="grow"><b>${escapeHtml(i.name)}</b>
          <div class="muted small">${escapeHtml(i.note)}</div></div>
        <span class="muted small">${i.live ? '✅ Live' : 'Not live yet'}</span>
      </div>`).join('');
  } catch { /* optional */ }

  if (!state.user) {
    body.innerHTML = `
      <p class="muted">You are using VoiceBridge as a guest. Calls, face-to-face and quick translate work without an account.</p>
      <button class="btn btn-primary" id="settingsSignIn" type="button">Sign In / Create Account</button>
      <h3 style="margin-top:22px">Integrations</h3>${integrationsHtml}
      <p class="hint">Privacy: calls are never recorded. Transcripts save only with consent and can be deleted anytime.</p>`;
    $('#settingsSignIn').addEventListener('click', () => $('#authModal').classList.remove('hidden'));
    return;
  }

  const u = state.user;
  body.innerHTML = `
    <div class="list-item">
      <div class="avatar online" style="background:${escapeHtml(u.color)}">${escapeHtml(u.name.charAt(0).toUpperCase())}</div>
      <div class="grow"><b>${escapeHtml(u.name)}</b>
        <div class="muted small">${escapeHtml(u.identifier)} · ${escapeHtml(langByCode(u.language).name)} · Free plan</div></div>
    </div>
    <form id="profileForm">
      <label class="field"><span>Name</span><input id="profileName" value="${escapeHtml(u.name)}"></label>
      <label class="field"><span>Country</span><input id="profileCountry" value="${escapeHtml(u.country || '')}"></label>
      <label class="field"><span>Preferred language</span><select id="profileLang"></select></label>
      <div class="field"><span>Avatar colour</span><div id="profileColors" class="color-row"></div></div>
      <button class="btn btn-primary" type="submit">Save Profile</button>
    </form>
    <div class="switch-row">
      <div><b>Save call transcripts</b><div class="muted small">Consent for history. Off = nothing saved.</div></div>
      <label class="switch"><input type="checkbox" id="settingsConsent" ${u.historyConsent !== false ? 'checked' : ''}><i></i></label>
    </div>
    <h3 style="margin-top:22px">Integrations</h3>${integrationsHtml}
    <p class="hint">Privacy: calls are never recorded. Transcripts save only with consent and can be deleted anytime.</p>
    <button class="btn btn-danger" id="logoutBtn" type="button" style="margin-top:12px">Sign Out</button>`;

  fillLanguageSelect($('#profileLang'), u.language);
  let chosenColor = u.color;
  const colorRow = $('#profileColors');
  colorRow.innerHTML = AVATAR_COLORS.map((c) =>
    `<button type="button" class="color-dot ${c === chosenColor ? 'on' : ''}" data-color="${c}" style="background:${c}" aria-label="colour"></button>`).join('');
  colorRow.querySelectorAll('[data-color]').forEach((btn) => btn.addEventListener('click', () => {
    chosenColor = btn.dataset.color;
    colorRow.querySelectorAll('.color-dot').forEach((d) => d.classList.toggle('on', d === btn));
  }));

  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/profile', {
        method: 'PUT',
        body: {
          name: $('#profileName').value.trim(),
          country: $('#profileCountry').value.trim(),
          language: $('#profileLang').value,
          color: chosenColor,
        },
      });
      state.user = data.user;
      refreshAuthButton();
      toast('Profile saved ✅');
    } catch (err) { toast(err.message); }
  });
  $('#settingsConsent').addEventListener('change', async (e) => {
    const data = await api('/api/profile', { method: 'PUT', body: { historyConsent: e.target.checked } });
    state.user = data.user;
    toast(e.target.checked ? 'Transcript saving ON' : 'Transcript saving OFF');
  });
  $('#logoutBtn').addEventListener('click', async () => {
    await leaveCall({ silent: true });
    await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    state.user = null;
    refreshAuthButton();
    showView('home');
    toast('Signed out. See you soon 👋');
  });
}

/* ---------------- install ---------------- */

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
}

function showInstall() {
  if (state.installPrompt) {
    state.installPrompt.prompt();
    state.installPrompt.userChoice.then(() => { state.installPrompt = null; });
    return;
  }
  $('#installSteps').innerHTML = isIos()
    ? `<ol class="steps">
         <li>Open this page in <b>Safari</b>.</li>
         <li>Tap the <b>Share</b> button (square with arrow).</li>
         <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
       </ol><p class="hint">VoiceBridge icon ban jayega — same account, same data.</p>`
    : `<ol class="steps">
         <li>Open the browser menu (⋮).</li>
         <li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li>
         <li>Confirm <b>Install</b>.</li>
       </ol><p class="hint">VoiceBridge icon ban jayega — same account, same data.</p>`;
  $('#installModal').classList.remove('hidden');
}

/* ---------------- wiring ---------------- */

function updateNetDot() {
  $('#netDot').classList.toggle('off', !navigator.onLine);
  $('#netDot').title = navigator.onLine ? 'Online' : 'Offline';
}

async function init() {
  try {
    const data = await api('/api/languages');
    if (data.languages && data.languages.length) LANGUAGES = data.languages;
  } catch { /* fallback list */ }

  const lang = myLanguage();
  fillLanguageSelect($('#homeLang'), lang);
  fillLanguageSelect($('#callLang'), lang);
  fillLanguageSelect($('#authLang'), lang);
  fillLanguageSelect($('#faceLangA'), lang);
  fillLanguageSelect($('#faceLangB'), lang === 'en' ? 'hi' : 'en');
  fillLanguageSelect($('#quickFrom'), 'auto', { includeAuto: true });
  fillLanguageSelect($('#quickTo'), lang === 'en' ? 'hi' : 'en');
  $('#homeName').value = myName();

  const colorRow = $('#colorRow');
  colorRow.innerHTML = AVATAR_COLORS.map((c, i) =>
    `<button type="button" class="color-dot ${i === 0 ? 'on' : ''}" data-color="${c}" style="background:${c}" aria-label="colour"></button>`).join('');
  colorRow.querySelectorAll('[data-color]').forEach((btn) => btn.addEventListener('click', () => {
    state.signupColor = btn.dataset.color;
    colorRow.querySelectorAll('.color-dot').forEach((d) => d.classList.toggle('on', d === btn));
  }));

  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
  } catch { state.user = null; }
  refreshAuthButton();

  if (!SpeechRecognitionCtor) {
    $('#micHint').textContent = '🎤 Microphone speech needs Chrome/Edge. Typing works in every browser and is still spoken to the other side.';
  } else {
    $('#micHint').textContent = '🎧 Earphones recommended. Hold mic, speak in your language, release — they hear it in theirs.';
  }

  // Invite link: /?room=ABC123
  const params = new URLSearchParams(location.search);
  const roomParam = (params.get('room') || '').toUpperCase();
  if (/^[A-Z0-9]{6}$/.test(roomParam)) {
    $('#joinCode').value = roomParam;
    toast(`Call code ${roomParam} ready — enter your name and tap Join Call 📞`, 5000);
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  if (!isStandalone()) $('#installBtn').classList.remove('hidden');
  updateNetDot();
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.installPrompt = e;
  $('#installBtn').classList.remove('hidden');
});
window.addEventListener('online', updateNetDot);
window.addEventListener('offline', updateNetDot);

$('#installBtn').addEventListener('click', showInstall);
$('#installClose').addEventListener('click', () => $('#installModal').classList.add('hidden'));
$('#authBtn').addEventListener('click', () => {
  if (state.user) showView('settings');
  else $('#authModal').classList.remove('hidden');
});
$('#authClose').addEventListener('click', () => $('#authModal').classList.add('hidden'));
$('#tabLogin').addEventListener('click', () => setAuthMode('login'));
$('#tabSignup').addEventListener('click', () => setAuthMode('signup'));
$('#authForm').addEventListener('submit', submitAuth);

$$('.bottom-nav button').forEach((btn) => btn.addEventListener('click', () => showView(btn.dataset.nav)));
$$('[data-back]').forEach((btn) => btn.addEventListener('click', () => showView('home')));
$('#goFaceBtn').addEventListener('click', () => showView('face'));
$('#goQuickBtn').addEventListener('click', () => showView('quick'));
$('#goContactsBtn').addEventListener('click', () => showView('contacts'));
$('#goHistoryBtn').addEventListener('click', () => showView('history'));

$('#startCallBtn').addEventListener('click', startCall);
$('#joinCallBtn').addEventListener('click', () => joinCall($('#joinCode').value));
$('#joinCode').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinCall($('#joinCode').value);
});
$('#homeLang').addEventListener('change', (e) => localStorage.setItem('vb_lang', e.target.value));

$('#copyLinkBtn').addEventListener('click', async () => {
  if (!state.call) return;
  const link = inviteLink(state.call.code);
  try {
    await navigator.clipboard.writeText(link);
    toast('Invite link copied 🔗');
  } catch {
    toast(link, 6000);
  }
});
$('#shareLinkBtn').addEventListener('click', async () => {
  if (!state.call) return;
  const link = inviteLink(state.call.code);
  const text = `Join my VoiceBridge AI translated call. Code: ${state.call.code}\n${link}`;
  if (navigator.share) {
    try { await navigator.share({ title: 'VoiceBridge AI Call', text, url: link }); } catch { /* cancelled */ }
  } else {
    try { await navigator.clipboard.writeText(text); toast('Invite copied — paste it anywhere 📤'); }
    catch { toast(link, 6000); }
  }
});

$('#muteBtn').addEventListener('click', () => {
  state.muted = !state.muted;
  $('#muteBtn').classList.toggle('off', state.muted);
  $('#muteBtn').firstChild.textContent = state.muted ? '🔇' : '🎤';
  if (state.muted) stopListening();
  toast(state.muted ? 'Microphone muted 🔇' : 'Microphone on 🎤');
});
$('#speakerBtn').addEventListener('click', () => {
  state.speaker = !state.speaker;
  $('#speakerBtn').classList.toggle('on', state.speaker);
  $('#speakerBtn').classList.toggle('off', !state.speaker);
  $('#speakerBtn').firstChild.textContent = state.speaker ? '🔊' : '🔈';
  if (!state.speaker && 'speechSynthesis' in window) speechSynthesis.cancel();
});
$('#translateToggleBtn').addEventListener('click', () => {
  state.translationOn = !state.translationOn;
  $('#translateToggleBtn').classList.toggle('on', state.translationOn);
  $('#translateToggleBtn').classList.toggle('off', !state.translationOn);
  toast(state.translationOn ? 'Translation ON 🌐' : 'Translation OFF — original text only');
});
$('#endCallBtn').addEventListener('click', async () => {
  await leaveCall();
  showView('home');
});
$('#callLang').addEventListener('change', async (e) => {
  localStorage.setItem('vb_lang', e.target.value);
  if (state.call) {
    try {
      await api(`/api/rooms/${state.call.code}/heartbeat`, {
        method: 'POST',
        headers: { 'X-Member-Token': state.call.memberToken },
        body: { language: e.target.value },
      });
      pollCall();
    } catch { /* next poll syncs */ }
  }
});

// Hold-to-speak mic button (tap also works: press, speak, release).
const micBtn = $('#micBtn');
let micHeld = false;
function micDown(e) {
  e.preventDefault();
  if (!state.call) return;
  if (state.muted) { toast('Microphone is muted. Tap Mute to unmute 🎤'); return; }
  if (micHeld) return;
  micHeld = true;
  micBtn.classList.add('listening');
  micBtn.textContent = '🔴 Listening… release to send';
  let sent = false;
  listenOnce(myCallLanguage(), {
    onInterim: (t) => { $('#chatInput').value = t; },
    onFinal: (t) => {
      $('#chatInput').value = '';
      if (t && !sent) { sent = true; sendCallMessage(t, 'voice'); }
    },
    onError: (msg) => toast(msg),
    onEnd: () => {
      micBtn.classList.remove('listening');
      micBtn.textContent = '🎙️ Hold & Speak';
    },
  });
}
function micUp() {
  if (!micHeld) return;
  micHeld = false;
  // Give recognition a moment to finalise before stopping.
  setTimeout(stopListening, 350);
}
micBtn.addEventListener('pointerdown', micDown);
micBtn.addEventListener('pointerup', micUp);
micBtn.addEventListener('pointerleave', micUp);
micBtn.addEventListener('pointercancel', micUp);

$('#chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('#chatInput').value.trim();
  if (!text) return;
  $('#chatInput').value = '';
  sendCallMessage(text, 'text');
});

$('#faceFormA').addEventListener('submit', (e) => { e.preventDefault(); faceTranslate('A'); });
$('#faceFormB').addEventListener('submit', (e) => { e.preventDefault(); faceTranslate('B'); });
$('#faceMicA').addEventListener('click', () => faceMic('A'));
$('#faceMicB').addEventListener('click', () => faceMic('B'));
$('#faceSwapBtn').addEventListener('click', () => {
  const a = $('#faceLangA').value;
  $('#faceLangA').value = $('#faceLangB').value;
  $('#faceLangB').value = a;
});

$('#quickTranslateBtn').addEventListener('click', quickTranslate);
$('#quickSwapBtn').addEventListener('click', () => {
  const from = $('#quickFrom').value;
  const to = $('#quickTo').value;
  if (from !== 'auto') $('#quickTo').value = from;
  $('#quickFrom').value = to;
});
$('#quickMicBtn').addEventListener('click', () => {
  const from = $('#quickFrom').value;
  const lang = from === 'auto' ? myLanguage() : from;
  $('#quickMicBtn').textContent = '🔴 Listening…';
  listenOnce(lang, {
    onInterim: (t) => { $('#quickInput').value = t; },
    onFinal: (t) => { $('#quickInput').value = t; quickTranslate(); },
    onError: (msg) => toast(msg),
    onEnd: () => { $('#quickMicBtn').textContent = '🎙️ Speak'; },
  });
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.call) pollCall();
});

init();
