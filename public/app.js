'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
let me = null;
let deferredInstall = null;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 3200);
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Error ${res.status}`);
  return data;
}
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

function setOrb(state) {
  $$('.orb').forEach((o) => { o.dataset.state = state; });
  $('#wave')?.classList.toggle('on', state === 'listening' || state === 'speaking');
  const label = {
    idle: 'Agent ready hai. Bolo ya likho — task, reminder, kharcha, plan.',
    listening: 'Sun raha hu… bolo 🎙️', thinking: 'Soch raha hu…',
    executing: 'Kaam kar raha hu…', speaking: 'Bol raha hu…',
    waiting: 'Tumhari approval ka wait kar raha hu.', completed: 'Ho gaya ✅', error: 'Kuch gadbad hui.',
  }[state];
  if ($('#agentStatus')) $('#agentStatus').textContent = label;
  if ($('#voiceState')) $('#voiceState').textContent = label;
}

/* ---------- PWA install ---------- */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredInstall = e;
  if (!sessionStorage.getItem('novaInstallDismissed')) $('#installBar').classList.remove('hidden');
});
$('#installBtn').addEventListener('click', async () => {
  if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; }
  else toast('iPhone: Safari Share → Add to Home Screen. Android: browser menu → Install app.');
  $('#installBar').classList.add('hidden');
});
$('#installClose').addEventListener('click', () => {
  sessionStorage.setItem('novaInstallDismissed', '1');
  $('#installBar').classList.add('hidden');
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

/* ---------- online ---------- */
function onlineUi() {
  const dot = $('#onlineDot');
  dot.classList.toggle('off', !navigator.onLine);
  dot.title = navigator.onLine ? 'Online' : 'Offline';
}
window.addEventListener('online', onlineUi);
window.addEventListener('offline', onlineUi);

/* ---------- auth ---------- */
let authMode = 'login';
function setAuthMode(mode) {
  authMode = mode;
  $('#tabLogin').classList.toggle('active', mode === 'login');
  $('#tabSignup').classList.toggle('active', mode === 'signup');
  $('#nameRow').classList.toggle('hidden', mode === 'login');
  $('#langRow').classList.toggle('hidden', mode === 'login');
  $('#authSubmit').textContent = mode === 'login' ? 'NOVA Mein Sign In Karo' : 'Account Banao aur Shuru Karo';
  $('#authPass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
}
$('#tabLogin').addEventListener('click', () => setAuthMode('login'));
$('#tabSignup').addEventListener('click', () => setAuthMode('signup'));
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#authError'); err.classList.add('hidden');
  try {
    const body = { identifier: $('#authId').value, password: $('#authPass').value };
    if (authMode === 'signup') { body.name = $('#authName').value; body.language = $('#authLang').value; }
    const data = await api(`/api/auth/${authMode}`, { method: 'POST', body });
    me = data.user; enterApp();
  } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
});
$('#logoutBtn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
  me = null; $('#appView').classList.add('hidden'); $('#authView').classList.remove('hidden');
});

function enterApp() {
  $('#authView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  $('#greeting').textContent = `Namaste, ${me.name} 👋`;
  $('#voiceGender').value = me.voiceGender || 'female';
  $('#voiceSpeed').value = me.voiceSpeed || 1;
  $('#setName').value = me.name; $('#setMobile').value = me.mobile || '';
  $('#setLang').value = me.language || 'hinglish'; $('#setMode').value = me.mode || 'assisted';
  paintMode();
  refreshAll();
  addBubble('nova', `Namaste ${me.name}! Main NOVA hu. Bolo ya likho — "kal 5 baje meeting ka reminder lagao", "500 kharcha add karo petrol", ya koi sawal pucho.`, 'NOVA agent');
}

/* ---------- navigation ---------- */
function showSection(name) {
  $$('.section').forEach((s) => s.classList.add('hidden'));
  $(`#sec-${name}`)?.classList.remove('hidden');
  $$('#bottomNav button').forEach((b) => b.classList.toggle('active', b.dataset.sec === name));
  $('#moreSheet').classList.add('hidden');
  window.scrollTo({ top: 0 });
  refreshSection(name);
}
$('#bottomNav').addEventListener('click', (e) => {
  const btn = e.target.closest('button'); if (!btn) return;
  if (btn.dataset.sec === 'more') { $('#moreSheet').classList.toggle('hidden'); return; }
  showSection(btn.dataset.sec);
});
$('#moreSheet').addEventListener('click', (e) => {
  const btn = e.target.closest('button'); if (btn) showSection(btn.dataset.sec);
});

/* ---------- data helpers ---------- */
const list = async (c) => (await api(`/api/data/${c}`)).items;
const create = (c, body) => api(`/api/data/${c}`, { method: 'POST', body });
const update = (c, id, body) => api(`/api/data/${c}/${id}`, { method: 'PUT', body });
const remove = (c, id) => api(`/api/data/${c}/${id}`, { method: 'DELETE' });

function itemHtml(main, sub, actions) {
  return `<div class="item"><div><div>${main}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="actions">${actions || ''}</div></div>`;
}

async function refreshAll() { await refreshSection('home'); }
async function refreshSection(name) {
  if (!me) return;
  try {
    if (name === 'home') await loadDashboard();
    else if (name === 'tasks') await loadTasks();
    else if (name === 'automations') await loadAutomations();
    else if (name === 'phone') await loadPhone();
    else if (name === 'files') await loadDocs();
    else if (name === 'business') await loadBusiness();
    else if (name === 'memory') await loadMemory();
    else if (name === 'connected') loadConnected();
    else if (name === 'settings') await loadActivity();
  } catch (ex) { toast(ex.message); }
}

async function loadDashboard() {
  const d = await api('/api/dashboard');
  const cards = [
    ['🤖 Agent Status', me.mode], ['🎙️ Voice', 'Ready'],
    ['✅ Active Tasks', d.activeTasks], ['🏆 Completed', d.completedTasks],
    ['⏰ Reminders', d.upcomingReminders.length], ['⚡ Automations', d.automations],
    ['💼 Is Mahine Munafa', money(d.business.monthProfit)], ['📈 Aaj Activity', d.todayActivity],
    ['🔗 Connected Apps', 'Link mode'],
    ['💡 Insight', d.activeTasks ? `${d.activeTasks} task pending hai` : 'Sab clear hai'],
  ];
  $('#dashCards').innerHTML = cards.map(([l, v]) =>
    `<div class="stat"><div class="num">${esc(v)}</div><div class="lbl">${esc(l)}</div></div>`).join('');
  const due = $('#dueBox');
  if (d.dueReminders.length) {
    due.classList.remove('hidden');
    due.innerHTML = `<b>⏰ Reminder due hai:</b><br>${d.dueReminders.map((r) => esc(r.title)).join('<br>')}`;
    notifyDue(d.dueReminders);
  } else due.classList.add('hidden');
  $('#recentActivity').innerHTML = d.recentActivity.length
    ? d.recentActivity.map((a) => itemHtml(esc(a.text), fmtDate(a.createdAt))).join('')
    : 'Abhi koi activity nahi.';
}
function notifyDue(rems) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const seen = JSON.parse(sessionStorage.getItem('novaNotified') || '[]');
  for (const r of rems) {
    if (!seen.includes(r.id)) { new Notification('NOVA AI Reminder', { body: r.title }); seen.push(r.id); }
  }
  sessionStorage.setItem('novaNotified', JSON.stringify(seen));
}

/* ---------- chat + agent ---------- */
function addBubble(role, text, source, extra = {}) {
  const box = $('#chatBox');
  const div = document.createElement('div');
  div.className = `bubble ${role}`;
  div.textContent = text;
  if (extra.plan) {
    const p = document.createElement('span'); p.className = 'plan';
    p.textContent = `Plan: ${extra.plan.join(' → ')}`; div.appendChild(p);
  }
  if (extra.actionLink) {
    const a = document.createElement('a');
    a.className = 'action'; a.href = extra.actionLink.url;
    a.textContent = extra.actionLink.label;
    if (!extra.actionLink.url.startsWith('tel:')) { a.target = '_blank'; a.rel = 'noopener'; }
    div.appendChild(document.createElement('br')); div.appendChild(a);
  }
  if (source) {
    const s = document.createElement('span'); s.className = 'src'; s.textContent = source; div.appendChild(s);
  }
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
  return div;
}

// Phone-side free-AI fallback: each visitor's network has its own quota.
async function phoneSideAI(prompt) {
  const res = await fetch('https://text.pollinations.ai/openai', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai',
      messages: [
        { role: 'system', content: 'You are NOVA AI, helpful personal assistant. Reply in user language (Hindi/English/Hinglish), short and clear.' },
        { role: 'user', content: prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('empty');
  return text;
}

async function sendCommand(text, { speak = false } = {}) {
  addBubble('user', text);
  setOrb('thinking');
  try {
    const result = await api('/api/agent', { method: 'POST', body: { text } });
    let reply = result.reply; let source = result.source;
    if (result.aiUnavailable) {
      try {
        reply = await phoneSideAI(text);
        source = 'Pollinations free AI (tumhare phone se)';
      } catch { /* keep honest server reply */ }
    }
    setOrb(result.needsApproval ? 'waiting' : 'completed');
    addBubble('nova', reply, source, result);
    if (speak) speakText(reply);
    setTimeout(() => setOrb('idle'), 1600);
    refreshSection('home');
    return reply;
  } catch (ex) {
    setOrb('error');
    addBubble('nova', `Gadbad ho gayi: ${ex.message}`, 'NOVA');
    setTimeout(() => setOrb('idle'), 1600);
    return null;
  }
}
$('#chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#chatInput').value.trim(); if (!v) return;
  $('#chatInput').value = '';
  sendCommand(v);
});
$$('.chip[data-cmd]').forEach((c) => c.addEventListener('click', () => {
  showSection('chat'); sendCommand(c.dataset.cmd);
}));

/* ---------- voice ---------- */
function speakText(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(String(text).replace(/[✅📊🗓️⏰]/g, '').slice(0, 600));
  u.lang = me && me.language === 'english' ? 'en-IN' : 'hi-IN';
  u.rate = Number($('#voiceSpeed').value) || 1;
  const voices = speechSynthesis.getVoices();
  const wantFemale = $('#voiceGender').value === 'female';
  const pick = voices.find((v) => v.lang.startsWith(u.lang.slice(0, 2))
    && (wantFemale ? /female|zira|veena|lekha|priya/i.test(v.name) : /male|ravi|hemant|david/i.test(v.name)))
    || voices.find((v) => v.lang.startsWith(u.lang.slice(0, 2)));
  if (pick) u.voice = pick;
  u.onstart = () => setOrb('speaking');
  u.onend = () => setOrb('idle');
  speechSynthesis.speak(u);
}
function listen(onText) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Is browser me voice recognition nahi hai. Chrome try karo, ya type karo.'); return; }
  const rec = new SR();
  rec.lang = me && me.language === 'english' ? 'en-IN' : 'hi-IN';
  rec.interimResults = true;
  setOrb('listening');
  rec.onresult = (e) => {
    const text = [...e.results].map((r) => r[0].transcript).join('');
    $('#voiceTranscript').textContent = text;
    if (e.results[e.results.length - 1].isFinal && text.trim()) onText(text.trim());
  };
  rec.onerror = () => { setOrb('error'); toast('Mic se sun nahi paya. Permission check karo.'); setTimeout(() => setOrb('idle'), 1400); };
  rec.onend = () => { if ($('.orb').dataset.state === 'listening') setOrb('idle'); };
  rec.start();
}
$('#voiceBtn').addEventListener('click', () => listen(async (text) => {
  const reply = await sendCommand(text, { speak: true });
  if (reply) $('#voiceReply').textContent = reply;
}));
$('#chatMic').addEventListener('click', () => listen((text) => { $('#chatInput').value = text; sendCommand(text); }));
async function saveVoiceSettings() {
  if (!me) return;
  const data = await api('/api/me', {
    method: 'PUT',
    body: { voiceGender: $('#voiceGender').value, voiceSpeed: Number($('#voiceSpeed').value) },
  }).catch(() => null);
  if (data) me = data.user;
}
$('#voiceGender').addEventListener('change', saveVoiceSettings);
$('#voiceSpeed').addEventListener('change', saveVoiceSettings);

/* ---------- tasks & reminders ---------- */
async function loadTasks() {
  const [tasks, rems] = await Promise.all([list('tasks'), list('reminders')]);
  $('#taskList').innerHTML = tasks.length ? tasks.map((t) => itemHtml(
    `<span class="${t.status === 'completed' ? 'done-text' : ''}">${esc(t.title)}</span>`,
    t.dueAt ? `Due: ${fmtDate(t.dueAt)}` : t.status,
    `${t.status === 'active' ? `<button class="icon-btn" data-task-done="${t.id}">✅ Done</button>` : ''}
     <button class="icon-btn" data-task-del="${t.id}">🗑️</button>`)).join('')
    : '<p class="muted">Koi task nahi. Upar add karo ya chat me bolo.</p>';
  $('#remList').innerHTML = rems.length ? rems
    .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)))
    .map((r) => itemHtml(
      `<span class="${r.done ? 'done-text' : ''}">${esc(r.title)}</span>`, fmtDate(r.dueAt),
      `${r.done ? '' : `<button class="icon-btn" data-rem-done="${r.id}">✅</button>`}
       <button class="icon-btn" data-rem-del="${r.id}">🗑️</button>`)).join('')
    : '<p class="muted">Koi reminder nahi.</p>';
}
$('#taskForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await create('tasks', { title: $('#taskTitle').value }); $('#taskTitle').value = '';
  loadTasks(); toast('Task add ho gaya ✅');
});
$('#remForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await create('reminders', { title: $('#remTitle').value, dueAt: new Date($('#remWhen').value).toISOString(), done: false });
  $('#remTitle').value = ''; loadTasks(); toast('Reminder lag gaya ⏰');
});
$('#notifBtn').addEventListener('click', async () => {
  if (!('Notification' in window)) return toast('Is browser me notification nahi hai.');
  const p = await Notification.requestPermission();
  toast(p === 'granted' ? 'Notification ON 🔔 Due reminder par alert milega (app khula ho tab).' : 'Notification allow nahi hua.');
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const map = [
    ['taskDone', async (id) => { await update('tasks', id, { status: 'completed' }); loadTasks(); }],
    ['taskDel', async (id) => { if (confirm('Task delete karu?')) { await remove('tasks', id); loadTasks(); } }],
    ['remDone', async (id) => { await update('reminders', id, { done: true }); loadTasks(); }],
    ['remDel', async (id) => { if (confirm('Reminder delete karu?')) { await remove('reminders', id); loadTasks(); } }],
    ['autoDel', async (id) => { if (confirm('Automation delete karu?')) { await remove('automations', id); loadAutomations(); } }],
    ['contactDel', async (id) => { if (confirm('Contact delete karu?')) { await remove('contacts', id); loadPhone(); } }],
    ['expDel', async (id) => { if (confirm('Entry delete karu?')) { await remove('expenses', id); loadBusiness(); } }],
    ['custDel', async (id) => { if (confirm('Customer delete karu?')) { await remove('customers', id); loadBusiness(); } }],
    ['memDel', async (id) => { if (confirm('Memory delete karu?')) { await remove('memories', id); loadMemory(); } }],
    ['docDel', async (id) => { if (confirm('Document delete karu?')) { await remove('docs', id); loadDocs(); } }],
  ];
  for (const [key, fn] of map) if (b.dataset[key]) { await fn(b.dataset[key]); return; }
});

/* ---------- automations ---------- */
function paintMode() {
  $$('#modeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === (me.mode || 'assisted')));
}
$('#modeSeg').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const data = await api('/api/me', { method: 'PUT', body: { mode: b.dataset.mode } });
  me = data.user; paintMode(); toast(`Mode: ${me.mode}`);
});
async function loadAutomations() {
  paintMode();
  const autos = await list('automations');
  $('#autoList').innerHTML = autos.length ? autos.map((a) => itemHtml(
    `⚡ ${esc(a.name)}`, (a.steps || []).join(' → '),
    `<button class="icon-btn" data-auto-run="${esc(a.name)}">▶️ Chalao</button>
     <button class="icon-btn" data-auto-del="${a.id}">🗑️</button>`)).join('')
    : '<p class="muted">Koi automation nahi. Upar banao, jaise "Subah ka plan".</p>';
  $$('#autoList [data-auto-run]').forEach((btn) => btn.addEventListener('click', () => {
    showSection('chat'); sendCommand('Kal ka plan banao');
  }));
}
$('#autoForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await create('automations', {
    name: $('#autoName').value, enabled: true,
    steps: ['Trigger check', 'Plan banao', me.mode === 'autopilot' ? 'Low-risk step khud karo' : 'Approval lo', 'Result batao'],
  });
  $('#autoName').value = ''; loadAutomations(); toast('Automation ban gayi ⚡');
});

/* ---------- phone ---------- */
async function loadPhone() {
  const [contacts, logs] = await Promise.all([list('contacts'), list('callLog')]);
  $('#contactList').innerHTML = contacts.length ? contacts.map((c) => {
    const digits = String(c.mobile).replace(/\D/g, '');
    const wa = `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}?text=${encodeURIComponent(`Namaste ${c.name}, `)}`;
    return itemHtml(`👤 ${esc(c.name)}`, esc(c.mobile),
      `<a class="icon-btn" href="tel:${esc(c.mobile)}" style="text-decoration:none">📞 Call</a>
       <a class="icon-btn" href="${wa}" target="_blank" rel="noopener" style="text-decoration:none">💬 WhatsApp</a>
       <button class="icon-btn" data-contact-del="${c.id}">🗑️</button>`);
  }).join('') : '<p class="muted">Koi contact nahi. Upar add karo.</p>';
  $('#callLogList').innerHTML = logs.length ? logs.map((l) =>
    itemHtml(esc(l.name), `${esc(l.note || '')} · ${fmtDate(l.createdAt)}`)).join('')
    : '<p class="muted">Call log khali hai.</p>';
}
$('#contactForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await create('contacts', { name: $('#contactName').value, mobile: $('#contactMobile').value });
  e.target.reset(); loadPhone(); toast('Contact add ho gaya 👤');
});
$('#callLogForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await create('callLog', { name: $('#callLogName').value, note: $('#callLogNote').value });
  e.target.reset(); loadPhone();
});

/* ---------- app control ---------- */
$('#launchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const app = $('#launchApp').value; const q = encodeURIComponent($('#launchQuery').value.trim());
  const urls = {
    youtube: q ? `https://www.youtube.com/results?search_query=${q}` : 'https://www.youtube.com',
    google: q ? `https://www.google.com/search?q=${q}` : 'https://www.google.com',
    maps: q ? `https://www.google.com/maps/search/${q}` : 'https://www.google.com/maps',
    gmail: 'https://mail.google.com/mail/u/0/#inbox?compose=new',
    calendar: 'https://calendar.google.com/calendar/u/0/r/eventedit',
  };
  $('#launchResult').innerHTML = `<div class="card">Link ready hai — kholna tumhare tap se hoga:<br><br>
    <a class="btn gold" style="text-decoration:none" href="${urls[app]}" target="_blank" rel="noopener">${esc(app)} kholo ↗</a></div>`;
});

/* ---------- files ---------- */
let fileText = ''; let fileName = '';
$('#fileInput').addEventListener('change', (e) => {
  const f = e.target.files[0]; if (!f) return;
  fileName = f.name;
  f.text().then((t) => { fileText = t; toast(`${f.name} padh liya, ab Analyse dabao.`); });
});
$('#analyseBtn').addEventListener('click', async () => {
  const text = $('#pasteText').value.trim() || fileText;
  if (!text) return toast('Pehle file chuno ya text paste karo.');
  setOrb('executing');
  try {
    const d = await api('/api/files/analyse', { method: 'POST', body: { name: fileName || 'Pasted text', text } });
    let html = `<div class="card"><b>Summary</b> (${d.summary.words} words)<p>${esc(d.summary.summary)}</p>`;
    if (d.csv) {
      html += `<p><b>CSV:</b> ${d.csv.rowCount} rows. Totals: ${Object.entries(d.csv.totals).map(([k, v]) => `${esc(k)} = ${money(v)}`).join(' · ') || 'numeric column nahi mila'}</p>`;
      html += `<div style="overflow-x:auto"><table><tr>${d.csv.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${
        d.csv.rows.slice(0, 8).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
    }
    html += '</div>';
    $('#fileResult').innerHTML = html;
    setOrb('completed'); loadDocs();
  } catch (ex) { setOrb('error'); toast(ex.message); }
  setTimeout(() => setOrb('idle'), 1400);
});
async function loadDocs() {
  const docs = await list('docs');
  $('#docList').innerHTML = docs.length ? docs.map((d) => itemHtml(
    `📄 ${esc(d.name)}`, esc((d.summary || '').slice(0, 120)),
    `<button class="icon-btn" data-doc-del="${d.id}">🗑️</button>`)).join('')
    : '<p class="muted">Koi saved document nahi.</p>';
}
function download(name, content, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
$('#reportBtn').addEventListener('click', async () => {
  const [expenses, dash] = await Promise.all([list('expenses'), api('/api/dashboard')]);
  const lines = [`NOVA AI Business Report — ${new Date().toLocaleDateString('en-IN')}`,
    `Is mahine: Aamdani ${money(dash.business.monthIncome)} | Kharcha ${money(dash.business.monthExpense)} | Munafa ${money(dash.business.monthProfit)}`,
    `Total: Aamdani ${money(dash.business.income)} | Kharcha ${money(dash.business.expense)} | Munafa ${money(dash.business.profit)}`, '',
    ...expenses.map((e) => `${fmtDate(e.date || e.createdAt)} — ${e.kind} — ${money(e.amount)} — ${e.note}`)];
  download('nova-business-report.txt', lines.join('\n'));
});
$('#reportCsvBtn').addEventListener('click', async () => {
  const expenses = await list('expenses');
  const rows = ['date,kind,amount,note', ...expenses.map((e) =>
    `${(e.date || e.createdAt).slice(0, 10)},${e.kind},${e.amount},"${String(e.note || '').replace(/"/g, '""')}"`)];
  download('nova-business-report.csv', rows.join('\n'), 'text/csv');
});

/* ---------- business ---------- */
async function loadBusiness() {
  const [expenses, customers, dash] = await Promise.all([list('expenses'), list('customers'), api('/api/dashboard')]);
  $('#bizCards').innerHTML = [
    ['💰 Aamdani (mahina)', money(dash.business.monthIncome)],
    ['🧾 Kharcha (mahina)', money(dash.business.monthExpense)],
    ['📈 Munafa (mahina)', money(dash.business.monthProfit)],
    ['🏦 Total Munafa', money(dash.business.profit)],
  ].map(([l, v]) => `<div class="stat"><div class="num">${esc(v)}</div><div class="lbl">${esc(l)}</div></div>`).join('');
  $('#expList').innerHTML = expenses.length ? expenses.slice(0, 30).map((e) => itemHtml(
    `${e.kind === 'income' ? '🟢' : '🔴'} ${money(e.amount)} — ${esc(e.note)}`, fmtDate(e.date || e.createdAt),
    `<button class="icon-btn" data-exp-del="${e.id}">🗑️</button>`)).join('')
    : '<p class="muted">Koi entry nahi. Upar add karo ya chat me bolo "500 kharcha add karo".</p>';
  $('#custList').innerHTML = customers.length ? customers.map((c) => itemHtml(
    `👤 ${esc(c.name)}`, esc(c.mobile || ''),
    `<button class="icon-btn" data-cust-del="${c.id}">🗑️</button>`)).join('')
    : '<p class="muted">Koi customer nahi.</p>';
}
$('#expForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await create('expenses', {
    kind: $('#expKind').value, amount: Number($('#expAmount').value),
    note: $('#expNote').value, date: new Date().toISOString(),
  });
  e.target.reset(); loadBusiness(); toast('Entry add ho gayi 💼');
});
$('#custForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await create('customers', { name: $('#custName').value, mobile: $('#custMobile').value });
  e.target.reset(); loadBusiness();
});
function invRow() {
  const div = document.createElement('div'); div.className = 'inv-row';
  div.innerHTML = '<input placeholder="Item naam" class="inv-name"><input placeholder="Qty" type="number" min="0" value="1" class="inv-qty" style="max-width:80px"><input placeholder="Rate ₹" type="number" min="0" class="inv-rate" style="max-width:110px">';
  $('#invItems').appendChild(div);
}
invRow();
$('#invAddItem').addEventListener('click', invRow);
$('#invMake').addEventListener('click', async () => {
  const items = $$('#invItems .inv-row').map((r) => ({
    name: r.querySelector('.inv-name').value,
    qty: Number(r.querySelector('.inv-qty').value),
    rate: Number(r.querySelector('.inv-rate').value),
  })).filter((i) => i.name);
  try {
    const d = await api('/api/business/invoice', {
      method: 'POST',
      body: { customer: $('#invCustomer').value, items, taxPercent: Number($('#invTax').value) },
    });
    const inv = d.invoice;
    const text = [`INVOICE — ${inv.customer || 'Customer'}`, new Date(inv.date).toLocaleDateString('en-IN'), '',
      ...inv.lines.map((l) => `${l.name} × ${l.qty} @ ${money(l.rate)} = ${money(l.amount)}`),
      '', `Subtotal: ${money(inv.subtotal)}`, `Tax ${inv.taxPercent}%: ${money(inv.tax)}`, `TOTAL: ${money(inv.total)}`].join('\n');
    $('#invResult').innerHTML = `<div class="card"><pre style="white-space:pre-wrap">${esc(text)}</pre>
      <button class="btn gold small" id="invDownload">⬇️ Invoice Download</button>
      <button class="btn ghost small" onclick="window.print()">🖨️ Print</button></div>`;
    $('#invDownload').addEventListener('click', () => download('nova-invoice.txt', text));
    toast('Invoice ban gaya 🧾');
  } catch (ex) { toast(ex.message); }
});

/* ---------- memory ---------- */
async function loadMemory() {
  const mems = await list('memories');
  $('#memPause').textContent = me.memoryPaused ? '▶️ Memory Resume Karo' : '⏸️ Memory Pause Karo';
  $('#memList').innerHTML = mems.length ? mems.map((m) => itemHtml(
    `🧠 ${esc(m.text)}`, fmtDate(m.createdAt),
    `<button class="icon-btn" data-mem-del="${m.id}">🗑️</button>`)).join('')
    : '<p class="muted">Memory khali hai.</p>';
}
$('#memForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await create('memories', { text: $('#memText').value });
    $('#memText').value = ''; loadMemory(); toast('Yaad rakh liya 🧠');
  } catch (ex) { toast(ex.message); }
});
$('#memPause').addEventListener('click', async () => {
  const data = await api('/api/me', { method: 'PUT', body: { memoryPaused: !me.memoryPaused } });
  me = data.user; loadMemory();
  toast(me.memoryPaused ? 'Memory pause ho gayi ⏸️' : 'Memory resume ho gayi ▶️');
});
$('#memExport').addEventListener('click', async () => {
  const data = await api('/api/memory/export');
  download('nova-memory-export.json', JSON.stringify(data, null, 2), 'application/json');
});

/* ---------- connected ---------- */
function loadConnected() {
  const apps = [
    ['📧 Gmail', 'Link mode: compose kholo. Real OAuth setup baad me.', 'https://mail.google.com/mail/u/0/#inbox?compose=new'],
    ['🗓️ Google Calendar', 'Link mode: event banao. Real OAuth setup baad me.', 'https://calendar.google.com/calendar/u/0/r/eventedit'],
    ['💬 WhatsApp', 'Ready-message link mode. Bhejna tumhare Send tap se.', 'https://wa.me/'],
    ['▶️ YouTube', 'Search link mode.', 'https://www.youtube.com'],
    ['🗺️ Maps', 'Search link mode.', 'https://www.google.com/maps'],
  ];
  $('#connectedList').innerHTML = apps.map(([name, sub, url]) => itemHtml(
    esc(name), esc(sub),
    `<a class="icon-btn" style="text-decoration:none" href="${url}" target="_blank" rel="noopener">Kholo ↗</a>`)).join('');
}

/* ---------- settings ---------- */
$('#settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = await api('/api/me', {
    method: 'PUT',
    body: {
      name: $('#setName').value, mobile: $('#setMobile').value,
      language: $('#setLang').value, mode: $('#setMode').value,
    },
  });
  me = data.user; paintMode();
  $('#settingsMsg').textContent = 'Save ho gaya ✅';
  $('#greeting').textContent = `Namaste, ${me.name} 👋`;
});
async function loadActivity() {
  const acts = await list('activity');
  $('#activityList').innerHTML = acts.length ? acts.slice(0, 30).map((a) =>
    itemHtml(esc(a.text), fmtDate(a.createdAt))).join('') : 'Abhi koi activity nahi.';
}

/* ---------- boot ---------- */
onlineUi();
api('/api/me').then((d) => { me = d.user; enterApp(); }).catch(() => { /* auth view */ });
