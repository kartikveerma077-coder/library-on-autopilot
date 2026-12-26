'use strict';
/* Library On Autopilot frontend (vanilla, no CDN — CSP self only).
   Accounts/tenant data live on the server. localStorage: language + theme ONLY.
   Seat colours (user choice): boy/male = RED, girl/female = BLUE,
   available = green, reserved = yellow, unavailable = grey.
   Colours are configurable via workspace.settings.seatColors and are always
   paired with text labels/icons, never colour alone. */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const today = () => new Date().toISOString().slice(0, 10);
const monthOf = (d) => String(d || '').slice(0, 7);
const thisMonth = () => today().slice(0, 7);
const uid = (p) => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const DEFAULT_SHIFTS = [
  { id: 'shift-full-day', name: 'Full-Day', start: '06:00', end: '22:00', fee: 0 },
  { id: 'shift-morning', name: 'Morning', start: '06:00', end: '12:00', fee: 0 },
  { id: 'shift-evening', name: 'Evening', start: '12:00', end: '18:00', fee: 0 },
  { id: 'shift-night', name: 'Night', start: '18:00', end: '22:00', fee: 0 },
];
const DEFAULT_SEAT_COLORS = { male: '#dc2626', female: '#2563eb', available: '#16a34a', reserved: '#eab308', unavailable: '#94a3b8' };
const EXPENSE_CATS = ['Rent', 'Electricity', 'Wifi/Internet', 'Staff Salary', 'Cleaning', 'Furniture', 'Books/Material', 'Marketing', 'Maintenance', 'Other'];
const INCOME_CATS = ['Student Fees', 'Admission Fee', 'Security Deposit', 'Late Fee', 'Print/Photocopy', 'Other Income'];

const I18N = {
  en: { tabSignIn: 'Sign In', tabSignUp: 'Create Account', tabStudent: 'Student Portal', identifier: 'Mobile Number or Email', password: 'Password', keepSignedIn: 'Keep me signed in on this device', signInBtn: 'Sign In to Library', libraryName: 'Library Name', ownerName: 'Owner Name', mobile: 'Mobile Number', emailOptional: 'Email (Optional)', createPassword: 'Create Password (min 6)', confirmPassword: 'Confirm Password', signUpBtn: 'Create Account & Start', selectLibrary: 'Select Library', studentId: 'Student ID / Roll No', registeredMobile: 'Registered Mobile Number', studentBtn: 'Open Student Portal', studentHint: 'Your Student ID is given by your library owner (e.g. STU-001).' },
  hi: { tabSignIn: 'साइन इन', tabSignUp: 'नया अकाउंट बनाएं', tabStudent: 'स्टूडेंट पोर्टल', identifier: 'मोबाइल नंबर या ईमेल', password: 'पासवर्ड', keepSignedIn: 'इस डिवाइस पर साइन इन रखें', signInBtn: 'लाइब्रेरी में साइन इन करें', libraryName: 'लाइब्रेरी का नाम', ownerName: 'मालिक का नाम', mobile: 'मोबाइल नंबर', emailOptional: 'ईमेल (वैकल्पिक)', createPassword: 'पासवर्ड बनाएं (कम से कम 6)', confirmPassword: 'पासवर्ड की पुष्टि करें', signUpBtn: 'अकाउंट बनाएं और शुरू करें', selectLibrary: 'लाइब्रेरी चुनें', studentId: 'स्टूडेंट ID / रोल नंबर', registeredMobile: 'रजिस्टर्ड मोबाइल नंबर', studentBtn: 'स्टूडेंट पोर्टल खोलें', studentHint: 'आपकी स्टूडेंट ID लाइब्रेरी मालिक द्वारा दी जाती है (जैसे STU-001)।' },
  hinglish: { tabSignIn: 'Sign In', tabSignUp: 'Naya Account Banao', tabStudent: 'Student Portal', identifier: 'Mobile Number ya Email', password: 'Password', keepSignedIn: 'Is device par signed in rakho', signInBtn: 'Library Mein Sign In Karo', libraryName: 'Library Name', ownerName: 'Owner Name', mobile: 'Mobile Number', emailOptional: 'Email (Optional)', createPassword: 'Password Banao (min 6)', confirmPassword: 'Password Confirm Karo', signUpBtn: 'Account Banao aur Shuru Karo', selectLibrary: 'Library Select Karo', studentId: 'Student ID / Roll No', registeredMobile: 'Registered Mobile Number', studentBtn: 'Student Portal Kholo', studentHint: 'Tumhari Student ID library owner deta hai (jaise STU-001).' },
};

let lang = localStorage.getItem('loa-lang') || 'hinglish';
let theme = localStorage.getItem('loa-theme') || 'light';
let account = null;
let workspace = null;
let workspaceVersion = null;
let serverReminders = null;
let serverAnalytics = null;
let ownerNotices = null;
let ownerNotifications = [];
let integrationsStatus = null;
let whatsappState = null; // {available, configured, schedule, queue, next, stats}
let whatsappLoading = false;
let seatStatusFilter = '';
let section = 'overview';
let seatShift = 'Full-Day';
let seatFloorFilter = '';
let seatSectionFilter = '';
let studentSearch = '';
let studentStatusFilter = '';
let studentShiftFilter = '';
let attendanceDate = today();
let financeMonth = thisMonth();
let selectedConversationId = null;
let adminSection = 'overview';
let adminLibraries = [];
let adminOverview = null;
let adminSettings = null;
let adminPlans = [];
let adminAudit = [];
let adminComplaints = [];
let adminSearchQ = '';

/* ---------- theme / language ---------- */
function applyTheme() {
  document.documentElement.setAttribute('data-theme', theme);
  $$('.theme-toggle').forEach((b) => { b.textContent = theme === 'dark' ? '☀️ Light' : '🌙 Dark'; });
}
$$('.theme-toggle').forEach((b) => b.addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('loa-theme', theme);
  applyTheme();
}));
function applyLang() {
  $$('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (I18N[lang] && I18N[lang][key]) el.textContent = I18N[lang][key];
  });
  $$('.lang-btn').forEach((b) => b.classList.toggle('active', b.dataset.lang === lang));
}
$$('.lang-btn').forEach((b) => b.addEventListener('click', () => {
  lang = b.dataset.lang;
  localStorage.setItem('loa-lang', lang);
  applyLang();
}));

/* ---------- api / toast ---------- */
async function api(pathname, options = {}) {
  const res = await fetch(pathname, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || data.message || 'Something went wrong. Please try again.');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
let toastTimer = null;
function toast(msg, kind) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast' + (kind ? ' ' + kind + '-toast' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 4200);
}
const toastOk = (m) => toast(m, 'ok');
const toastErr = (m) => toast(m, 'error');
function showAuthError(msg) { const el = $('#authError'); el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
function showAuthOk(msg) { const el = $('#authOk'); el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
function showView(name) {
  $('#authView').classList.toggle('hidden', name !== 'auth');
  $('#studentView').classList.toggle('hidden', name !== 'student');
  $('#dashboardView').classList.toggle('hidden', name !== 'dashboard');
  $('#adminView').classList.toggle('hidden', name !== 'admin');
}
function download(filename, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: type || 'text/plain' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function printHtml(html) {
  const area = $('#printArea');
  area.innerHTML = html;
  area.classList.remove('hidden');
  window.print();
  setTimeout(() => { area.classList.add('hidden'); area.innerHTML = ''; }, 600);
}

/* ---------- gender / seat colour helpers: boy RED, girl BLUE ---------- */
const genderOf = (s) => {
  const g = String((s && s.gender) || '').toLowerCase();
  if (g === 'boy' || g === 'male' || g === 'm') return 'boy';
  if (g === 'girl' || g === 'female' || g === 'f') return 'girl';
  return 'unknown';
};
const genderBadge = (s) => {
  const g = genderOf(s);
  if (g === 'boy') return ' <span class="badge boy" title="Boy — red seat">♂ Boy · Red</span>';
  if (g === 'girl') return ' <span class="badge girl" title="Girl — blue seat">♀ Girl · Blue</span>';
  return ' <span class="badge unknown">? Gender not set</span>';
};
const nameHtml = (s) => `<span class="gender-${genderOf(s)}">${esc(s && s.name)}</span>${genderBadge(s || {})}`;
const seatColors = () => ({ ...DEFAULT_SEAT_COLORS, ...((workspace && workspace.settings && workspace.settings.seatColors) || {}) });
function applyBranding() {
  if (!workspace) return;
  const s = workspace.settings || {};
  const root = document.documentElement.style;
  if (s.primaryColor) root.setProperty('--primary', s.primaryColor);
  if (s.secondaryColor) root.setProperty('--secondary', s.secondaryColor);
  const c = seatColors();
  root.setProperty('--seat-male', c.male); root.setProperty('--boy', c.male);
  root.setProperty('--seat-female', c.female); root.setProperty('--girl', c.female);
  root.setProperty('--seat-available', c.available);
  root.setProperty('--seat-reserved', c.reserved);
  root.setProperty('--seat-unavailable', c.unavailable);
}
const legendHtml = () => {
  const c = seatColors();
  const item = (key, icon, label) =>
    `<span class="badge legend-${key}"><span aria-hidden="true">${icon}</span> ${label}</span>`;
  void c;
  return `<span class="seat-legend" aria-label="Seat legend">
    ${item('boy', '♂', 'Boy · Red')}${item('girl', '♀', 'Girl · Blue')}
    ${item('available', '✓', 'Available · Green')}${item('reserved', '◐', 'Reserved · Yellow')}
    ${item('unavailable', '✕', 'Unavailable · Grey')}</span>`;
};

/* ---------- WhatsApp schedule/queue (defensive vs backend contract) ---------- */
const WA_DEFAULT_TEMPLATE = 'Namaste {name}, aapki {library} ki fees ₹{amount} due hai (due date: {dueDate}). Kripya jald jama kar dein. Dhanyavaad!';
function normalizeWaSchedule(s) {
  const src = (s && typeof s === 'object') ? s : {};
  const days = Array.isArray(src.daysBefore) ? src.daysBefore.map(Number).filter((d) => [7, 3, 1].includes(d)) : [3, 1];
  return {
    enabled: src.enabled === true,
    sendTime: /^\d{2}:\d{2}$/.test(src.sendTime || '') ? src.sendTime : '09:00',
    timezone: src.timezone || 'Asia/Kolkata',
    daysBefore: days,
    onDueDate: src.onDueDate !== false,
    overdueRepeatDays: Math.min(30, Math.max(1, num(src.overdueRepeatDays) || 3)),
    maxReminders: Math.min(20, Math.max(1, num(src.maxReminders) || 5)),
    templateName: src.templateName || '',
    templateLanguage: src.templateLanguage || 'en',
    messageTemplate: src.messageTemplate || WA_DEFAULT_TEMPLATE,
  };
}
function normalizeWaQueueItem(q) {
  const src = (q && typeof q === 'object') ? q : {};
  return {
    id: src.id || '', studentId: src.studentId || '', studentName: src.studentName || src.name || '',
    phone: src.phone || '', dueDate: src.dueDate || '', amount: num(src.amount),
    scheduledFor: src.scheduledFor || src.scheduledAt || '',
    status: ['scheduled', 'queued', 'sent', 'failed', 'skipped', 'cancelled'].includes(src.status) ? src.status : 'scheduled',
    reason: src.reason || '', attempts: num(src.attempts),
    providerMessageId: src.providerMessageId || '', error: src.error || '',
  };
}

/* ---------- workspace normalisation (defensive vs backend contract) ---------- */
function normalizeWorkspace(ws) {
  const w = (ws && typeof ws === 'object') ? ws : {};
  w.settings = {
    libraryName: 'My Library', ownerName: '', totalSeats: 60, currency: '₹', nextStudentSeq: 1,
    logoUrl: '', coverUrl: '', address: '', contact: '', primaryColor: '#1d4ed8',
    secondaryColor: '#06b6d4', rules: '', timings: '', receiptText: '',
    ...(w.settings || {}),
  };
  w.settings.seatColors = { ...DEFAULT_SEAT_COLORS, ...(w.settings.seatColors || {}) };
  w.settings.proRata = { holidays: [], rounding: 'nearest', billingDays: 30, ...(w.settings.proRata || {}) };
  if (!Array.isArray(w.settings.proRata.holidays)) w.settings.proRata.holidays = [];
  w.settings.totalSeats = Math.min(1000, Math.max(1, num(w.settings.totalSeats) || 60));

  if (!Array.isArray(w.shifts) || !w.shifts.length) w.shifts = DEFAULT_SHIFTS.map((s) => ({ ...s }));
  w.shifts = w.shifts.map((s, i) => (typeof s === 'string'
    ? { id: 'shift-' + i, name: s, start: '', end: '', fee: 0 }
    : { id: s.id || 'shift-' + i, name: s.name || 'Shift ' + (i + 1), start: s.start || s.startTime || '', end: s.end || s.endTime || '', startTime: s.startTime || s.start || '', endTime: s.endTime || s.end || '', fee: num(s.fee) }));

  w.seatLayout = (w.seatLayout && typeof w.seatLayout === 'object') ? w.seatLayout : {};
  w.seatLayout.floors = Array.isArray(w.seatLayout.floors) ? w.seatLayout.floors : [];
  w.seatLayout.sections = Array.isArray(w.seatLayout.sections) ? w.seatLayout.sections : [];
  w.seatLayout.rows = Array.isArray(w.seatLayout.rows) ? w.seatLayout.rows : [];
  if (!Array.isArray(w.seatLayout.seats) || !w.seatLayout.seats.length) {
    w.seatLayout.seats = Array.from({ length: w.settings.totalSeats }, (_, i) => ({
      id: 'seat-' + (i + 1), label: String(i + 1), floor: '', section: '', row: '',
      status: 'available', order: i,
    }));
  }
  w.seatLayout.seats = w.seatLayout.seats.map((s, i) => ({
    id: s.id || 'seat-' + (i + 1), label: String(s.label ?? s.number ?? (i + 1)),
    floor: s.floor || '', section: s.section || '', row: s.row || '',
    status: ['available', 'reserved', 'unavailable'].includes(s.status) ? s.status : 'available',
    order: Number.isFinite(Number(s.order)) ? Number(s.order) : i,
  })).sort((a, b) => a.order - b.order);

  const seatByLabel = new Map(w.seatLayout.seats.map((s) => [String(s.label), s]));
  w.students = (Array.isArray(w.students) ? w.students : []).map((s) => {
    const seatLabel = (s.seat === null || s.seat === undefined || s.seat === '') ? null : String(s.seat);
    const matched = s.seatId ? w.seatLayout.seats.find((x) => x.id === s.seatId)
      : (seatLabel ? seatByLabel.get(seatLabel) : null);
    return {
      id: s.id || uid('stu'), studentId: s.studentId || '', name: s.name || '', gender: genderOf(s),
      phone: s.phone || '', email: s.email || '', dob: s.dob || '', address: s.address || '',
      emergencyContact: s.emergencyContact || '', seat: seatLabel ? (Number(seatLabel) || seatLabel) : null,
      seatId: matched ? matched.id : (s.seatId || null), shift: s.shift || 'Full-Day',
      fee: num(s.fee), paidAmount: num(s.paidAmount), securityDeposit: num(s.securityDeposit),
      dueDate: s.dueDate || '', joinedDate: s.joinedDate || '', membershipStatus: s.membershipStatus || 'active',
      whatsappConsent: s.whatsappConsent !== false, notes: s.notes || '',
      history: Array.isArray(s.history) ? s.history : [],
    };
  });
  w.attendance = Array.isArray(w.attendance) ? w.attendance : [];
  w.payments = (Array.isArray(w.payments) ? w.payments : []).map((p) => ({
    id: p.id || uid('pay'), studentId: p.studentId || '', studentName: p.studentName || '',
    amount: num(p.amount), method: p.method || 'Cash', date: p.date || '', receiptNo: p.receiptNo || '',
    type: p.type === 'security-deposit' ? 'security-deposit' : (p.type || 'fee'), status: p.status || 'completed', note: p.note || '',
  }));
  w.expenses = (Array.isArray(w.expenses) ? w.expenses : []).map((e) => ({
    id: e.id || uid('exp'), title: e.title || '', category: e.category || 'Other',
    amount: num(e.amount), date: e.date || '', note: e.note || '',
  }));
  w.incomeEntries = (Array.isArray(w.incomeEntries) ? w.incomeEntries : []).map((e) => ({
    id: e.id || uid('inc'), title: e.title || '', category: e.category || 'Other Income',
    amount: num(e.amount), date: e.date || '', note: e.note || '',
  }));
  w.broadcasts = (Array.isArray(w.broadcasts) ? w.broadcasts : []).map((b) => ({
    id: b.id || uid('bc'), message: b.message || '', audience: b.audience || 'all',
    type: b.type || 'announcement', date: b.date || '', recipientIds: Array.isArray(b.recipientIds) ? b.recipientIds : [],
  }));
  w.conversations = (Array.isArray(w.conversations) ? w.conversations : []).map((c) => ({
    id: c.id || uid('conv'), studentId: c.studentId || '', studentName: c.studentName || '',
    subject: c.subject || 'Message', category: c.category || 'general', status: c.status || 'open',
    messages: (Array.isArray(c.messages) ? c.messages : []).map((m) => ({
      sender: m.sender || 'student', body: m.body || m.message || '',
      createdAt: m.createdAt || m.date || '', read: Boolean(m.read),
    })),
  }));
  w.notifications = (Array.isArray(w.notifications) ? w.notifications : []).map((n) => ({
    id: n.id || uid('notif'), title: n.title || '', message: n.message || '',
    date: n.date || n.createdAt || '', read: Boolean(n.read || n.readAt), type: n.type || 'info',
  }));
  w.whatsapp = (w.whatsapp && typeof w.whatsapp === 'object') ? w.whatsapp : {};
  w.whatsapp.templates = Array.isArray(w.whatsapp.templates) ? w.whatsapp.templates : [];
  w.whatsapp.deliveryLog = Array.isArray(w.whatsapp.deliveryLog) ? w.whatsapp.deliveryLog : [];
  w.whatsapp.schedule = normalizeWaSchedule(w.whatsapp.schedule);
  w.whatsapp.queue = (Array.isArray(w.whatsapp.queue) ? w.whatsapp.queue : []).map(normalizeWaQueueItem);
  return w;
}

async function loadWorkspace() {
  const data = await api('/api/workspace');
  workspace = normalizeWorkspace(data.workspace);
  workspaceVersion = data.version ?? null;
  serverReminders = Array.isArray(data.reminders) ? data.reminders : null;
  serverAnalytics = data.analytics || null;
  applyBranding();
}
let saveTimer = null;
async function saveWorkspace(successMsg) {
  const statusEl = $('#saveStatus');
  if (statusEl) statusEl.textContent = 'Saving…';
  try {
    const data = await api('/api/workspace', { method: 'PUT', body: { workspace, version: workspaceVersion } });
    if (data.workspace) workspace = normalizeWorkspace(data.workspace);
    if (data.version !== undefined) workspaceVersion = data.version;
    if (Array.isArray(data.reminders)) serverReminders = data.reminders;
    if (data.analytics) serverAnalytics = data.analytics;
    applyBranding();
    if (statusEl) statusEl.textContent = 'Saved ✓';
    if (successMsg) toastOk(successMsg);
    return true;
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Save failed: ' + err.message;
    toastErr('Save failed: ' + err.message);
    return false;
  } finally {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3500);
  }
}
const cur = () => (workspace && workspace.settings.currency) || '₹';
const money = (v) => cur() + Math.round(num(v)).toLocaleString('en-IN');
const dueOf = (s) => Math.max(0, num(s.fee) - num(s.paidAmount));
const advanceOf = (s) => Math.max(0, num(s.paidAmount) - num(s.fee));
const activeStudents = () => workspace.students.filter((s) => s.membershipStatus !== 'inactive' && s.membershipStatus !== 'deactivated');
const waPhone = (phone) => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1); // 09876543210
  if (digits.length === 10) digits = '91' + digits; // Indian mobile without country code
  return digits;
};
const waLink = (phone, text) => `https://wa.me/${waPhone(phone)}?text=${encodeURIComponent(text)}`;
/* target="_top": opens WhatsApp reliably even inside an embedded frame;
   target="_blank" popups get blocked there. Message stays pre-filled. */
const waAnchor = (phone, text, label, cls) =>
  `<a class="${cls || 'small-btn wa-btn'}" target="_top" rel="noopener" href="${waLink(phone, text)}" aria-label="${esc(label.replace(/<[^>]*>/g, ''))} on WhatsApp (message ready, one tap to send)">${label}</a>`;
const fillWaTemplate = (tpl, vals) => String(tpl || '')
  .replaceAll('{name}', vals.name || '').replaceAll('{amount}', String(vals.amount ?? ''))
  .replaceAll('{library}', vals.library || '').replaceAll('{dueDate}', vals.dueDate || '');
const reminderText = (s) => {
  const schedTpl = workspace.whatsapp.schedule && workspace.whatsapp.schedule.messageTemplate;
  if (schedTpl) return fillWaTemplate(schedTpl, { name: s.name, amount: dueOf(s), library: workspace.settings.libraryName, dueDate: s.dueDate || '' });
  const tpl = (workspace.whatsapp.templates || []).find((t) => (t.type || t.name || '').toLowerCase().includes('fee'));
  if (tpl && tpl.body) return tpl.body.replaceAll('{name}', s.name).replaceAll('{amount}', String(dueOf(s)))
    .replaceAll('{library}', workspace.settings.libraryName).replaceAll('{dueDate}', s.dueDate || '');
  return `Namaste ${s.name}, aapki ${workspace.settings.libraryName} ki fees ${cur()}${dueOf(s)} due hai${s.dueDate ? ' (due date: ' + s.dueDate + ')' : ''}. Kripya jald jama kar dein. Dhanyavaad!`;
};
const reminderWaLink = (s) => waLink(s.phone, reminderText(s));

function feeStatusOf(s) {
  const due = dueOf(s);
  const overdue = due > 0 && s.dueDate && s.dueDate < today();
  if (advanceOf(s) > 0) return { key: 'advance', label: 'Advance ' + money(advanceOf(s)) };
  if (due === 0) return { key: 'paid', label: '✓ Paid' };
  if (overdue) return { key: 'overdue', label: '⚠ Overdue · Due ' + money(due) };
  if (num(s.paidAmount) > 0) return { key: 'partial', label: '◐ Partial · Due ' + money(due) };
  return { key: 'due', label: 'Due ' + money(due) };
}
function feeReminders() {
  const t = today();
  const local = activeStudents().map((s) => {
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(s.dueDate || '') ? s.dueDate : '';
    const days = dueDate ? Math.round((Date.parse(t) - Date.parse(dueDate)) / 86400000) : 0;
    return { ...s, dueAmount: dueOf(s), overdue: Boolean(dueDate && days > 0), daysOverdue: Math.max(0, days), dueSoon: Boolean(dueDate && days <= 0 && days >= -3) };
  }).filter((s) => s.dueAmount > 0)
    .sort((a, b) => (b.overdue - a.overdue) || String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')) || b.dueAmount - a.dueAmount);
  return local;
}
function addHistory(student, text) {
  student.history = Array.isArray(student.history) ? student.history : [];
  student.history.push({ date: new Date().toISOString(), text });
}

/* ---------- inline SVG charts ---------- */
function barChart(series, opts = {}) {
  const data = (series || []).filter((d) => d && d.label !== undefined);
  if (!data.length) return '<p class="muted">No data yet for this chart.</p>';
  const W = 720; const H = 240; const padL = 46; const padB = 34; const padT = 14;
  const max = Math.max(1, ...data.map((d) => Math.abs(num(d.value))));
  const bw = (W - padL - 10) / data.length;
  const bars = data.map((d, i) => {
    const v = num(d.value);
    const h = Math.max(2, (Math.abs(v) / max) * (H - padB - padT));
    const x = padL + i * bw + bw * 0.18;
    const y = H - padB - h;
    return `<rect class="chart-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${esc(d.color || '#2563eb')}"><title>${esc(d.label)}: ${esc(opts.money ? money(v) : v)}</title></rect>
      <text x="${(x + bw * 0.32).toFixed(1)}" y="${H - padB + 16}" text-anchor="middle">${esc(String(d.label).slice(0, 10))}</text>
      <text x="${(x + bw * 0.32).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${esc(opts.money ? money(v) : v)}</text>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title || 'Bar chart')}">
    <line class="axis" x1="${padL}" y1="${H - padB}" x2="${W - 6}" y2="${H - padB}"/>${bars}</svg>`;
}
function groupedBarChart(labels, seriesA, seriesB, nameA, nameB) {
  const data = labels.map((label, i) => ({ label, a: num(seriesA[i]), b: num(seriesB[i]) }));
  if (!data.length) return '<p class="muted">No data yet for this chart.</p>';
  const W = 720; const H = 250; const padL = 46; const padB = 40; const padT = 26;
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b]));
  const bw = (W - padL - 10) / data.length;
  const bars = data.map((d, i) => {
    const x = padL + i * bw;
    const ha = Math.max(2, (d.a / max) * (H - padB - padT));
    const hb = Math.max(2, (d.b / max) * (H - padB - padT));
    return `<rect class="chart-bar" x="${(x + bw * 0.12).toFixed(1)}" y="${(H - padB - ha).toFixed(1)}" width="${(bw * 0.34).toFixed(1)}" height="${ha.toFixed(1)}" rx="3" fill="#16a34a"><title>${esc(d.label)} ${esc(nameA)}: ${money(d.a)}</title></rect>
      <rect class="chart-bar" x="${(x + bw * 0.52).toFixed(1)}" y="${(H - padB - hb).toFixed(1)}" width="${(bw * 0.34).toFixed(1)}" height="${hb.toFixed(1)}" rx="3" fill="#dc2626"><title>${esc(d.label)} ${esc(nameB)}: ${money(d.b)}</title></rect>
      <text x="${(x + bw / 2).toFixed(1)}" y="${H - padB + 16}" text-anchor="middle">${esc(String(d.label).slice(0, 9))}</text>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(nameA)} versus ${esc(nameB)} chart">
    <rect x="${padL}" y="4" width="12" height="12" fill="#16a34a"/><text x="${padL + 17}" y="15">${esc(nameA)}</text>
    <rect x="${padL + 150}" y="4" width="12" height="12" fill="#dc2626"/><text x="${padL + 167}" y="15">${esc(nameB)}</text>
    <line class="axis" x1="${padL}" y1="${H - padB}" x2="${W - 6}" y2="${H - padB}"/>${bars}</svg>`;
}
function monthKeys(count) {
  const out = [];
  const d = new Date();
  d.setDate(1);
  for (let i = count - 1; i >= 0; i--) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(m.toISOString().slice(0, 7));
  }
  return out;
}
function monthlyFinance(count = 12) {
  if (serverAnalytics && Array.isArray(serverAnalytics.monthly) && serverAnalytics.monthly.length) {
    return serverAnalytics.monthly.map((m) => ({
      month: m.month || m.label || '', income: num(m.income ?? m.collected ?? m.revenue),
      expense: num(m.expense ?? m.expenses), profit: num(m.profit ?? (num(m.income ?? m.collected) - num(m.expense ?? m.expenses))),
    }));
  }
  return monthKeys(count).map((month) => {
    const income = workspace.payments.filter((p) => monthOf(p.date) === month && p.type !== 'security-deposit')
      .reduce((s, p) => s + p.amount, 0)
      + workspace.incomeEntries.filter((e) => monthOf(e.date) === month).reduce((s, e) => s + e.amount, 0);
    const expense = workspace.expenses.filter((e) => monthOf(e.date) === month).reduce((s, e) => s + e.amount, 0);
    return { month, income, expense, profit: income - expense };
  });
}
function computeKpis() {
  const a = (serverAnalytics && (serverAnalytics.kpis || serverAnalytics)) || {};
  const students = workspace.students;
  const active = activeStudents();
  const occupiedSeatIds = new Set(active.filter((s) => s.seatId || s.seat).map((s) => s.seatId || String(s.seat)));
  const capacity = workspace.seatLayout.seats.length || workspace.settings.totalSeats;
  const collected = workspace.payments.length
    ? workspace.payments.filter((p) => p.type !== 'security-deposit').reduce((s, p) => s + p.amount, 0)
    : students.reduce((s, x) => s + Math.min(num(x.paidAmount), num(x.fee)), 0);
  const due = active.reduce((s, x) => s + dueOf(x), 0);
  const expenses = workspace.expenses.reduce((s, e) => s + e.amount, 0);
  const income = workspace.incomeEntries.reduce((s, e) => s + e.amount, 0);
  return {
    students: num(a.students ?? a.totalStudents) || students.length,
    activeStudents: active.length,
    collected: num(a.collected ?? a.revenue ?? a.totalCollected) || collected,
    due: num(a.due ?? a.totalDue) || due,
    expenses: num(a.expenses ?? a.totalExpenses) || expenses,
    income, profit: collected + income - expenses,
    occupied: occupiedSeatIds.size, capacity,
    occupancyPct: capacity ? Math.round((occupiedSeatIds.size / capacity) * 100) : 0,
    boys: active.filter((s) => genderOf(s) === 'boy').length,
    girls: active.filter((s) => genderOf(s) === 'girl').length,
    deposits: active.reduce((s, x) => s + num(x.securityDeposit), 0),
    advance: active.reduce((s, x) => s + advanceOf(x), 0),
  };
}
const kpiCard = (label, value, sub) =>
  `<div class="kpi"><div class="label">${esc(label)}</div><div class="value"><span class="count-up" data-count="${esc(String(value))}">${value}</span></div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
/* Count the first number in a KPI up to its real value (₹, /capacity etc. preserved). */
function animateCounters(root) {
  const els = [...(root || document).querySelectorAll('.count-up')];
  if (!els.length) return;
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  els.forEach((el) => {
    const raw = el.dataset.count || el.textContent;
    const m = String(raw).match(/-?[\d,]+(?:\.\d+)?/);
    if (!m || reduced) { el.textContent = raw; return; }
    const target = Number(m[0].replace(/,/g, ''));
    if (!Number.isFinite(target) || target === 0) { el.textContent = raw; return; }
    const prefix = raw.slice(0, m.index); const suffix = raw.slice(m.index + m[0].length);
    const start = performance.now(); const dur = 700;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = prefix + Math.round(target * eased).toLocaleString('en-IN') + suffix;
      if (p < 1) requestAnimationFrame(tick); else el.textContent = raw;
    };
    requestAnimationFrame(tick);
  });
}
const tableWrap = (inner) => `<div class="table-wrap">${inner}</div>`;

/* ---------- modal ---------- */
let modalSubmit = null;
function openModal(title, bodyHtml, onSubmit, submitLabel) {
  $('#modalTitle').textContent = title;
  $('#modalForm').innerHTML = bodyHtml + `
    <p id="modalError" class="error hidden" role="alert"></p>
    <div class="modal-actions">
      <button type="button" class="ghost" id="modalCancel">Cancel</button>
      <button type="submit" class="primary">${esc(submitLabel || 'Save')}</button>
    </div>`;
  modalSubmit = onSubmit;
  $('#modalBackdrop').classList.remove('hidden');
  $('#modalCancel').addEventListener('click', closeModal);
  const first = $('#modalForm').querySelector('input,select,textarea');
  if (first) first.focus();
}
function modalError(msg) {
  const el = $('#modalError');
  if (el) { el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
  if (msg) toastErr(msg);
}
function closeModal() { $('#modalBackdrop').classList.add('hidden'); modalSubmit = null; }
$('#modalClose').addEventListener('click', closeModal);
$('#modalForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!modalSubmit) { closeModal(); return; }
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const result = await modalSubmit(new FormData(e.target), e.target);
    if (result !== false) closeModal();
  } catch (err) { modalError(err.message); } finally { btn.disabled = false; }
});
$('#modalBackdrop').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

/* ---------- auth tabs ---------- */
function showAuthForm(which) {
  ['signinForm', 'signupForm', 'studentForm', 'adminForm', 'forgotForm'].forEach((id) =>
    $('#' + id).classList.toggle('hidden', id !== which));
  $$('.tab').forEach((t) => t.classList.toggle('active',
    (which === 'signinForm' && t.dataset.tab === 'signin') ||
    (which === 'signupForm' && t.dataset.tab === 'signup') ||
    (which === 'studentForm' && t.dataset.tab === 'student')));
}
$$('.tab').forEach((tab) => tab.addEventListener('click', () => {
  showAuthError(''); showAuthOk('');
  showAuthForm(tab.dataset.tab === 'signup' ? 'signupForm' : tab.dataset.tab === 'student' ? 'studentForm' : 'signinForm');
  if (tab.dataset.tab === 'student') loadLibraries();
}));
async function loadLibraries() {
  try {
    const { libraries } = await api('/api/libraries');
    const select = $('#librarySelect');
    select.innerHTML = '<option value="">— Select Library —</option>' +
      (libraries || []).map((l) => `<option value="${esc(l.id)}">${esc(l.libraryName)}</option>`).join('');
    if (!libraries || !libraries.length) select.innerHTML = '<option value="">No libraries registered yet</option>';
  } catch (err) { showAuthError(err.message); }
}
$('#forgotBtn').addEventListener('click', () => { showAuthError(''); showAuthOk(''); showAuthForm('forgotForm'); });
$('#forgotBackBtn').addEventListener('click', () => showAuthForm('signinForm'));
$('#forgotForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; showAuthError(''); showAuthOk('');
  try {
    const data = await api('/api/auth/password-reset/request', {
      method: 'POST',
      body: { identifier: fd.get('identifier'), email: fd.get('identifier'), mobile: fd.get('identifier') },
    });
    // Only claim what the server actually said — no fake success.
    if (data.message) showAuthOk(data.message);
    else if (data.configured === false || data.credentialsNeeded) showAuthError('Password reset email/SMS is not configured on this server yet. Please contact the admin.');
    else showAuthOk('Reset request accepted by the server. Check your email/SMS if it is configured for your account.');
  } catch (err) {
    const needsConfig = err.status === 503 || /config|credential|not configured|email|sms|provider/i.test(err.message);
    showAuthError(needsConfig
      ? 'Password reset cannot be sent yet: email/SMS credentials are not configured on the server. Please contact the admin to reset your password. (' + err.message + ')'
      : err.message);
  } finally { btn.disabled = false; }
});

async function enterOwnerDashboard() {
  await loadWorkspace();
  await Promise.allSettled([loadOwnerNotices(), loadIntegrations(), loadWhatsAppCentre()]);
  showView('dashboard');
  renderDashboard();
}
$('#signinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; showAuthError(''); showAuthOk('');
  try {
    const data = await api('/api/auth/signin', {
      method: 'POST',
      body: { identifier: fd.get('identifier'), password: fd.get('password'), keepSignedIn: fd.get('keepSignedIn') === 'on' },
    });
    account = data.account;
    await enterOwnerDashboard();
  } catch (err) { showAuthError(err.message); } finally { btn.disabled = false; }
});
$('#signupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  if (fd.get('password') !== fd.get('confirmPassword')) { showAuthError('Passwords do not match.'); return; }
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; showAuthError('');
  try {
    const data = await api('/api/auth/signup', {
      method: 'POST',
      body: {
        libraryName: fd.get('libraryName'), ownerName: fd.get('ownerName'), mobile: fd.get('mobile'),
        email: fd.get('email'), password: fd.get('password'), confirmPassword: fd.get('confirmPassword'),
      },
    });
    if (data.pending) {
      e.target.reset();
      showAuthForm('signinForm');
      showAuthOk(data.message || 'Account created. You can sign in after the admin approves your library.');
      return;
    }
    account = data.account;
    await enterOwnerDashboard();
  } catch (err) { showAuthError(err.message); } finally { btn.disabled = false; }
});
$('#signOutBtn').addEventListener('click', async () => {
  await api('/api/auth/signout', { method: 'POST' }).catch(() => {});
  account = null; workspace = null; ownerNotices = null; ownerNotifications = []; whatsappState = null;
  $('#ownerNotice').innerHTML = '';
  showView('auth'); showAuthForm('signinForm');
});

/* ---------- owner notices / notifications / integrations ---------- */
async function loadOwnerNotices() {
  try { ownerNotices = await api('/api/owner/notices'); } catch { ownerNotices = null; }
  try {
    const data = await api('/api/owner/notifications');
    ownerNotifications = data.notifications || data.items || (Array.isArray(data) ? data : []);
  } catch { ownerNotifications = []; }
  renderOwnerNotice();
}
function renderOwnerNotice() {
  const el = $('#ownerNotice');
  if (!el) return;
  const wsUnread = workspace ? workspace.notifications.filter((n) => !n.read).length : 0;
  const apiUnread = ownerNotifications.filter((n) => !(n.read || n.readAt)).length;
  const notifBtn = $('#notifNavBtn');
  if (notifBtn) notifBtn.textContent = `🔔 Notifications${wsUnread + apiUnread ? ` (${wsUnread + apiUnread})` : ''}`;
  if (!ownerNotices || (!ownerNotices.feeDue && !(ownerNotices.notifications || []).length)) { el.innerHTML = ''; return; }
  const n = ownerNotices;
  const latest = (n.notifications || [])[0];
  const dueLine = n.feeDue
    ? `<p><span class="badge due">Monthly Fee Due</span> <strong>₹${esc(n.monthlyFee)}</strong> for ${esc(n.currentMonth)} — please pay the admin.</p>`
    : (n.monthlyFee > 0 ? `<p><span class="badge paid">✓ Monthly Fee Paid</span> ₹${esc(n.monthlyFee)} for ${esc(n.currentMonth)}</p>` : '');
  el.innerHTML = `<div class="owner-notice ${n.feeDue ? '' : 'paid'}">
      <h3>🔔 Admin Notification ${n.unreadCount ? `<span class="badge due">${esc(n.unreadCount)} new</span>` : ''}</h3>
      ${dueLine}
      ${latest ? `<p>${esc(latest.message)}</p><p class="muted">${esc(String(latest.createdAt || '').slice(0, 10))}${latest.month ? ' · ' + esc(latest.month) : ''}</p>` : ''}
      <div class="actions">
        ${n.unreadCount ? '<button type="button" class="small-btn" id="noticeReadBtn">Mark as Read</button>' : ''}
        <button type="button" class="small-btn" id="noticeOpenBtn">Open Notifications Centre</button>
      </div></div>`;
  const readBtn = $('#noticeReadBtn');
  if (readBtn) readBtn.addEventListener('click', async () => {
    await api('/api/owner/notices/read', { method: 'POST' }).catch(() => {});
    await loadOwnerNotices(); toastOk('Marked as read ✓');
  });
  $('#noticeOpenBtn').addEventListener('click', () => { section = 'notifications'; renderDashboard(); });
}
async function loadIntegrations() {
  try { integrationsStatus = await api('/api/integrations/status'); }
  catch { integrationsStatus = null; }
  return integrationsStatus;
}
function integrationState(key) {
  const s = integrationsStatus || {};
  const v = s[key] ?? (s.integrations && s.integrations[key]) ?? null;
  if (v === null || v === undefined) return { known: false, configured: false, label: 'Status unavailable — credentials may be needed' };
  if (typeof v === 'boolean') return { known: true, configured: v, label: v ? '✓ Configured' : '⚠ Credentials needed' };
  const configured = Boolean(v.configured ?? v.enabled ?? v.connected ?? v.ready);
  return { known: true, configured, label: configured ? '✓ Configured' : '⚠ Credentials needed', detail: v.message || v.note || '' };
}
function integrationsHtml() {
  const rows = [
    ['whatsapp', '💬 WhatsApp Business API', 'Automatic bulk sending needs WhatsApp Business API credentials (phone number ID + access token). Until then, wa.me one-tap links work.'],
    ['razorpay', '💳 Razorpay Payments', 'Online fee collection needs Razorpay key ID + secret. Until then, collect Cash/UPI manually and record it here.'],
    ['email', '✉️ Email / Password Reset', 'Password-reset and email receipts need an email provider (SMTP/API key).'],
    ['sms', '📱 SMS', 'SMS reminders/reset codes need an SMS provider account.'],
    ['domain', '🌐 Custom Domain', 'A custom domain needs DNS setup with your hosting provider.'],
  ];
  return `<div class="grid2">${rows.map(([key, title, hint]) => {
    const st = integrationState(key);
    return `<div class="card flush"><h3>${title}</h3>
      <p><span class="badge ${st.configured ? 'paid' : 'pending'}">${esc(st.label)}</span></p>
      ${st.detail ? `<p>${esc(st.detail)}</p>` : ''}
      <p class="muted">${esc(hint)}</p></div>`;
  }).join('')}</div>
  <div class="toolbar"><button type="button" class="small-btn" id="refreshIntegrations">↻ Re-check Integration Status</button>
  <span class="muted">Nothing here is faked: unconfigured services stay clearly marked “credentials needed”.</span></div>`;
}
function wireIntegrations(after) {
  const btn = $('#refreshIntegrations');
  if (btn) btn.addEventListener('click', async () => {
    btn.disabled = true;
    await loadIntegrations();
    toast(integrationsStatus ? 'Integration status refreshed.' : 'Integration status endpoint unavailable — showing credentials-needed state.');
    if (after) after();
  });
}

/* ---------- student portal ---------- */
$('#studentForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; showAuthError('');
  try {
    await api('/api/student/signin', {
      method: 'POST',
      body: { libraryId: fd.get('libraryId'), studentId: fd.get('studentId'), mobile: fd.get('mobile') },
    });
    await loadStudentPortal();
  } catch (err) { showAuthError(err.message); } finally { btn.disabled = false; }
});
$('#studentSignOut').addEventListener('click', async () => {
  await api('/api/student/signout', { method: 'POST' }).catch(() => {});
  showView('auth'); showAuthForm('studentForm');
});
async function loadStudentPortal() {
  const data = await api('/api/student/me');
  const s = data.student || {};
  const branding = data.branding || data.settings || {};
  const currency = data.currency || branding.currency || '₹';
  const m = (v) => currency + Math.round(num(v)).toLocaleString('en-IN');
  const libraryName = data.libraryName || branding.libraryName || 'Library';
  $('#studentLibraryName').textContent = libraryName;
  if (branding.primaryColor) document.documentElement.style.setProperty('--primary', branding.primaryColor);
  if (branding.secondaryColor) document.documentElement.style.setProperty('--secondary', branding.secondaryColor);
  const attendance = data.attendance || [];
  const payments = data.payments || [];
  const summary = data.attendanceSummary || {
    present: attendance.filter((a) => a.status === 'present').length,
    absent: attendance.filter((a) => a.status === 'absent').length,
  };
  const dueAmount = s.dueAmount !== undefined ? num(s.dueAmount) : Math.max(0, num(s.fee) - num(s.paidAmount));
  const notifications = data.notifications || [];
  const broadcasts = data.broadcasts || [];
  let conversations = data.conversations || data.messages || [];
  try {
    const msgData = await api('/api/student/messages');
    const list = msgData.conversations || msgData.messages || (Array.isArray(msgData) ? msgData : []);
    if (list.length) conversations = list;
  } catch { /* messages endpoint may not be live yet; form below reports honestly */ }
  const threadHtml = (c) => `<div class="card flush-y">
      <h4>${esc(c.subject || 'Message')} <span class="badge ${c.status === 'resolved' ? 'resolved' : 'open'}">${esc(c.status || 'open')}</span>
      <span class="muted">${esc(c.category || '')}</span></h4>
      <div class="thread">${(c.messages || []).map((msg) => {
        const mine = ['student', 'me', 'self'].includes(String(msg.sender || '').toLowerCase());
        return `<div class="bubble ${mine ? 'mine' : ''}">${esc(msg.body || msg.message || '')}
          <div class="meta">${esc(msg.sender || '')} · ${esc(String(msg.createdAt || msg.date || '').slice(0, 16).replace('T', ' '))}</div></div>`;
      }).join('') || '<p class="muted">No messages in this thread yet.</p>'}</div></div>`;

  $('#studentContent').innerHTML = `
    ${branding.coverUrl ? `<img class="cover-img" src="${esc(branding.coverUrl)}" alt="Library cover photo">` : ''}
    <div class="card">
      ${branding.logoUrl ? `<img class="logo-img" src="${esc(branding.logoUrl)}" alt="${esc(libraryName)} logo">` : ''}
      <h2>${esc(libraryName)}</h2>
      ${branding.address ? `<p class="muted">📍 ${esc(branding.address)}</p>` : ''}
      ${branding.contact ? `<p class="muted">📞 ${esc(branding.contact)}</p>` : ''}
      ${branding.timings ? `<p class="muted">🕐 ${esc(branding.timings)}</p>` : ''}
      <h3>${nameHtml(s)} <span class="muted">(${esc(s.studentId)})</span></h3>
      <div class="kv">
        <div><span>Seat</span>${s.seat || s.seatId ? 'Seat ' + esc(s.seat ?? s.seatId) : 'Not assigned'}</div>
        <div><span>Shift</span>${esc(s.shift || '—')}</div>
        <div><span>Membership</span><span class="badge ${esc(s.membershipStatus || 'active')}">${esc(s.membershipStatus || 'active')}</span></div>
        <div><span>Joined</span>${esc(s.joinedDate || '—')}</div>
        <div><span>Monthly Fee</span>${m(s.fee)}</div>
        <div><span>Paid</span>${m(s.paidAmount)}</div>
        <div><span>Security Deposit</span>${m(s.securityDeposit)}</div>
        <div><span>Fee Status</span>${dueAmount > 0
          ? `<span class="badge due">Due ${m(dueAmount)}</span>` : '<span class="badge paid">✓ Fees Paid</span>'}</div>
        <div><span>Due Date</span>${esc(s.dueDate || '—')}</div>
      </div>
      ${dueAmount > 0 ? `<div class="toolbar">
        <button type="button" class="small-btn" id="studentPayOnline">💳 Pay Online (Razorpay)</button>
        <span class="muted" id="studentPayMsg">Online payment works only if the library has Razorpay credentials configured.</span>
      </div>` : ''}
      ${branding.rules ? `<h4>Library Rules</h4><p>${esc(branding.rules)}</p>` : ''}
    </div>
    <div class="kpis">
      ${kpiCard('Days Present', summary.present)}
      ${kpiCard('Days Absent', summary.absent)}
      ${kpiCard('Attendance %', (summary.present + summary.absent) ? Math.round(summary.present / (summary.present + summary.absent) * 100) + '%' : '—')}
      ${kpiCard('Payments Made', payments.length)}
    </div>
    ${(notifications.length || broadcasts.length) ? `<div class="card"><h3>🔔 Notifications &amp; Announcements</h3>
      ${notifications.map((n) => `<div class="notif-item ${n.read || n.readAt ? '' : 'unread'}">
        <strong>${esc(n.title || 'Notification')}</strong><p>${esc(n.message || '')}</p>
        <span class="muted">${esc(String(n.date || n.createdAt || '').slice(0, 10))}</span></div>`).join('')}
      ${broadcasts.map((b) => `<div class="notif-item"><span class="badge pending">📣 ${esc(b.type || 'announcement')}</span>
        <p>${esc(b.message || '')}</p><span class="muted">${esc(String(b.date || '').slice(0, 10))}</span></div>`).join('')}
    </div>` : ''}
    <div class="card"><h3>💬 Message / Complaint to Library</h3>
      <form id="studentMessageForm">
        <div class="grid2">
          <label><span>Subject</span><input name="subject" required maxlength="160" placeholder="e.g. Seat change request"></label>
          <label><span>Category</span><select name="category">
            <option value="general">General</option><option value="complaint">Complaint</option>
            <option value="fee">Fee</option><option value="seat">Seat</option>
            <option value="attendance">Attendance</option><option value="other">Other</option></select></label>
        </div>
        <label><span>Message</span><textarea name="message" rows="3" required placeholder="Apna message likho…"></textarea></label>
        <button class="primary" type="submit">Send Message</button>
        <p id="studentMessageMsg" role="status"></p>
      </form>
      <h4>My Message History</h4>
      <div id="studentThreads">${conversations.length ? conversations.map(threadHtml).join('') : '<p class="muted">No messages yet.</p>'}</div>
    </div>
    <div class="card"><h3>🧮 Pro-Rata Fee Calculator</h3>
      <div class="grid3">
        <label><span>Monthly Fee (${esc(currency)})</span><input id="stuCalcFee" type="number" min="0" value="${num(s.fee) || 1000}"></label>
        <label><span>From Date</span><input id="stuCalcFrom" type="date" value="${today()}"></label>
        <label><span>To Date</span><input id="stuCalcTo" type="date" value="${today()}"></label>
      </div>
      <h4 id="stuCalcResult"></h4>
    </div>
    <div class="card"><h3>My Attendance</h3>
      ${attendance.length ? tableWrap(`<table><tr><th>Date</th><th>Status</th></tr>${attendance.map((a) =>
        `<tr><td>${esc(a.date)}</td><td><span class="badge ${a.status === 'present' ? 'paid' : 'due'}">${a.status === 'present' ? '✓ Present' : '✕ Absent'}</span></td></tr>`).join('')}</table>`)
        : '<p class="muted">No attendance marked yet.</p>'}
    </div>
    <div class="card"><h3>My Payments &amp; Receipts</h3>
      ${payments.length ? tableWrap(`<table><tr><th>Date</th><th>Amount</th><th>Type</th><th>Method</th><th>Receipt</th><th></th></tr>${payments.map((p, i) =>
        `<tr><td>${esc(p.date)}</td><td>${m(p.amount)}</td><td>${esc(p.type || 'fee')}</td><td>${esc(p.method)}</td><td>${esc(p.receiptNo)}</td>
         <td><button type="button" class="small-btn" data-student-receipt="${i}">Print Receipt</button></td></tr>`).join('')}</table>`)
        : '<p class="muted">No payments recorded yet.</p>'}
    </div>`;
  showView('student');

  const payBtn = $('#studentPayOnline');
  if (payBtn) payBtn.addEventListener('click', async () => {
    payBtn.disabled = true;
    try {
      const order = await api('/api/student/razorpay/order', { method: 'POST', body: { amount: dueAmount } });
      $('#studentPayMsg').textContent = order.message || 'Payment order created by the server — complete it in the Razorpay checkout.';
      toastOk('Payment order created.');
    } catch (err) {
      $('#studentPayMsg').textContent = 'Online payment is not available yet: Razorpay credentials are needed on the server. Please pay at the library counter. (' + err.message + ')';
      toastErr('Razorpay credentials needed — online payment unavailable.');
    } finally { payBtn.disabled = false; }
  });
  $('#studentMessageForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await api('/api/student/messages', {
        method: 'POST',
        body: { subject: fd.get('subject'), category: fd.get('category'), message: fd.get('message'), body: fd.get('message') },
      });
      $('#studentMessageMsg').textContent = 'Message sent ✓ The library owner will see it in Chat / Complaints.';
      toastOk('Message sent ✓');
      await loadStudentPortal();
    } catch (err) {
      $('#studentMessageMsg').textContent = 'Could not send: ' + err.message;
      toastErr(err.message);
    } finally { btn.disabled = false; }
  });
  $$('[data-student-receipt]').forEach((b) => b.addEventListener('click', () => {
    const p = payments[Number(b.dataset.studentReceipt)];
    printHtml(`<div class="receipt"><h2>${esc(libraryName)}</h2>
      <p>Fee Receipt · ${esc(p.receiptNo)}</p>
      <p>Received from: <strong>${esc(s.name)}</strong> (${esc(s.studentId)})</p>
      <p>Amount: <strong>${m(p.amount)}</strong> (${esc(p.type || 'fee')}) via ${esc(p.method)}</p>
      <p>Date: ${esc(p.date)}</p>${branding.receiptText ? `<p>${esc(branding.receiptText)}</p>` : ''}</div>`);
  }));
  const calc = () => {
    const fee = num($('#stuCalcFee').value);
    const from = $('#stuCalcFrom').value; const to = $('#stuCalcTo').value;
    if (!from || !to || to < from) { $('#stuCalcResult').textContent = 'Select a valid date range.'; return; }
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
    const dim = new Date(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0).getDate();
    $('#stuCalcResult').textContent = `Pro-rata amount: ${m(Math.round(fee / dim * days))} (${days} days × ${currency}${(fee / dim).toFixed(2)}/day, month = ${dim} days)`;
  };
  ['stuCalcFee', 'stuCalcFrom', 'stuCalcTo'].forEach((id) => $('#' + id).addEventListener('input', calc));
  calc();
}

/* ---------- owner dashboard ---------- */
$$('#sidenav button').forEach((b) => b.addEventListener('click', () => goSection(b.dataset.section)));
$$('#mobileNav [data-mobile-section]').forEach((b) => b.addEventListener('click', () => goSection(b.dataset.mobileSection)));
const mobileMoreBtn = $('#mobileMoreBtn');
if (mobileMoreBtn) mobileMoreBtn.addEventListener('click', () => {
  const open = document.body.classList.toggle('mobile-menu-open');
  mobileMoreBtn.setAttribute('aria-expanded', String(open));
});
const quickSearchBtn = $('#quickSearchBtn');
if (quickSearchBtn) quickSearchBtn.addEventListener('click', () => {
  goSection('students');
  const input = $('#studentSearch');
  if (input) { input.focus(); input.scrollIntoView({ block: 'center' }); }
});
const quickWaBtn = $('#quickWaBtn');
if (quickWaBtn) quickWaBtn.addEventListener('click', () => goSection('whatsapp'));
const quickAddBtn = $('#quickAddBtn');
if (quickAddBtn) quickAddBtn.addEventListener('click', () => { if (workspace) openStudentModal(null, {}); });
function unreadChatCount() {
  if (!workspace) return 0;
  return workspace.conversations.filter((c) => c.status !== 'resolved' &&
    c.messages.some((msg) => msg.sender === 'student' && !msg.read)).length;
}
function renderDashboard() {
  if (!workspace) return;
  $('#dashLibraryName').textContent = workspace.settings.libraryName;
  $('#dashOwnerName').textContent = '· ' + workspace.settings.ownerName;
  $('#sideLibraryName').textContent = workspace.settings.libraryName;
  $('#sideOwnerName').textContent = workspace.settings.ownerName;
  $$('#sidenav button').forEach((b) => b.classList.toggle('active', b.dataset.section === section));
  const reminderCount = feeReminders().length;
  $('#feesNavBtn').textContent = reminderCount ? `💰 Fees & Reminders (${reminderCount})` : '💰 Fees & Reminders';
  const unread = unreadChatCount();
  $('#chatNavBtn').textContent = unread ? `💬 Chat / Complaints (${unread} unread)` : '💬 Chat / Complaints';
  const waToday = waQueueTodayCount();
  const waNav = $('#whatsappNavBtn');
  if (waNav) waNav.textContent = waToday ? `💬 WhatsApp Reminder Centre (${waToday} today)` : '💬 WhatsApp Reminder Centre';
  $$('#mobileNav [data-mobile-section]').forEach((b) => b.classList.toggle('active', b.dataset.mobileSection === section));
  renderOwnerNotice();
  const renderers = {
    overview: renderOverview, seats: renderSeats, students: renderStudents, shifts: renderShifts,
    attendance: renderAttendance, fees: renderFees, whatsapp: renderWhatsApp, finance: renderFinance, calculator: renderCalculator,
    broadcast: renderBroadcast, chat: renderChat, insights: renderInsights,
    notifications: renderNotifications, receipts: renderReceipts, settings: renderSettings,
  };
  (renderers[section] || renderOverview)();
  animateCounters($('#dashboardContent'));
}
const goSection = (name) => {
  section = name;
  document.body.classList.remove('mobile-menu-open');
  const more = $('#mobileMoreBtn');
  if (more) more.setAttribute('aria-expanded', 'false');
  renderDashboard();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

function renderOverview() {
  const k = computeKpis();
  const reminders = feeReminders();
  const overdue = reminders.filter((s) => s.overdue);
  const monthly = monthlyFinance(6);
  const todayAtt = workspace.attendance.filter((a) => a.date === today());
  const presentToday = todayAtt.filter((a) => a.status === 'present').length;
  const seatCounts = {
    boy: activeStudents().filter((s) => (s.seatId || s.seat) && genderOf(s) === 'boy').length,
    girl: activeStudents().filter((s) => (s.seatId || s.seat) && genderOf(s) === 'girl').length,
    reserved: workspace.seatLayout.seats.filter((s) => s.status === 'reserved').length,
    unavailable: workspace.seatLayout.seats.filter((s) => s.status === 'unavailable').length,
  };
  seatCounts.available = Math.max(0, k.capacity - k.occupied - seatCounts.reserved - seatCounts.unavailable);
  const c = seatColors();
  const dueTotal = reminders.reduce((sum, s) => sum + s.dueAmount, 0);
  const pendingChats = workspace.conversations.filter((x) => x.status !== 'resolved').length;
  const waConfigured = whatsappConfigured();
  const waToday = waQueueTodayCount();
  const dueTodayCount = reminders.filter((s) => s.dueDate === today()).length;
  const setupSteps = [
    { done: workspace.seatLayout.seats.length > 0, label: `Seats set karo (${workspace.seatLayout.seats.length} seats ready)`, go: 'seats', btn: '🪑 Seat Map' },
    { done: workspace.students.length > 0, label: `Students add karo (${workspace.students.length} added)`, go: 'students', btn: '🎓 Add Student' },
    { done: workspace.shifts.length > 0, label: `Shifts check karo (${workspace.shifts.map((s) => s.name).join(', ')})`, go: 'shifts', btn: '🕐 Shifts' },
    { done: waConfigured, label: waConfigured ? 'WhatsApp auto-reminder connected ✅' : 'WhatsApp auto-reminder setup (API connect karna baki hai)', go: 'whatsapp', btn: '💬 WhatsApp Centre' },
  ];
  const setupDone = setupSteps.filter((s) => s.done).length;
  const setupPct = Math.round((setupDone / setupSteps.length) * 100);
  $('#dashboardContent').innerHTML = `
    <h2>📊 Overview — ${esc(workspace.settings.libraryName)}</h2>
    <div class="card today-card"><h3>👋 Aaj kya karna hai?</h3>
      <div class="action-grid">
        <button type="button" class="action-tile ${reminders.length ? 'urgent' : ''}" data-go="fees">
          <span class="action-icon" aria-hidden="true">💰</span>
          <strong>${reminders.length} student${reminders.length === 1 ? '' : 's'} ki fees due</strong>
          <span>${reminders.length ? money(dueTotal) + ' total' + (overdue.length ? ` · ${overdue.length} overdue ⚠️` : '') : 'Sab paid hai 🎉'}</span>
          <span class="action-cta">Fees dekho →</span></button>
        <button type="button" class="action-tile" data-go="whatsapp">
          <span class="action-icon" aria-hidden="true">💬</span>
          <strong>WhatsApp reminders</strong>
          <span>${waConfigured ? `${waToday} reminder aaj scheduled` : 'Auto-send setup baki hai · one-tap reminder ready hai'}${dueTodayCount ? ` · ${dueTodayCount} ki due date aaj hai` : ''}</span>
          <span class="action-cta">Reminder Centre →</span></button>
        <button type="button" class="action-tile" data-go="seats">
          <span class="action-icon" aria-hidden="true">🪑</span>
          <strong>${seatCounts.available} seats khaali hain</strong>
          <span>${k.occupied}/${k.capacity} seats bhari hain (${k.occupancyPct}%)</span>
          <span class="action-cta">Seat Map →</span></button>
        <button type="button" class="action-tile ${pendingChats ? 'urgent' : ''}" data-go="chat">
          <span class="action-icon" aria-hidden="true">🗨️</span>
          <strong>${pendingChats} pending chat/complaint${pendingChats === 1 ? '' : 's'}</strong>
          <span>${unreadChatCount() ? unreadChatCount() + ' unread message' : 'Koi unread message nahi'}</span>
          <span class="action-cta">Chat kholo →</span></button>
      </div>
    </div>
    <div class="card setup-card"><h3>✅ Library Setup Checklist <span class="muted">(${setupDone}/${setupSteps.length} done)</span></h3>
      <div class="progress" role="progressbar" aria-valuenow="${setupPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Setup progress">
        <div id="setupProgressBar"></div></div>
      <ul class="setup-list">${setupSteps.map((s) => `<li class="${s.done ? 'done' : ''}">
        <span aria-hidden="true">${s.done ? '✅' : '⬜'}</span> <span>${esc(s.label)}</span>
        ${s.done ? '' : `<button type="button" class="small-btn" data-go="${s.go}">${s.btn}</button>`}</li>`).join('')}
      </ul>
    </div>
    ${workspace.settings.coverUrl ? `<img class="cover-img" src="${esc(workspace.settings.coverUrl)}" alt="Library cover photo">` : ''}
    <div class="kpis">
      ${kpiCard('Active Students', k.activeStudents, `${k.boys} ♂ boys (red) · ${k.girls} ♀ girls (blue)`)}
      ${kpiCard('Occupancy', `${k.occupied}/${k.capacity}`, `${k.occupancyPct}% seats filled`)}
      ${kpiCard('Fees Collected', money(k.collected))}
      ${kpiCard('Fees Due', money(k.due), overdue.length ? `${overdue.length} overdue` : 'none overdue')}
      ${kpiCard('Advance Held', money(k.advance))}
      ${kpiCard('Security Deposits', money(k.deposits))}
      ${kpiCard('Expenses (all time)', money(k.expenses))}
      ${kpiCard('Cash Flow / Profit', money(k.profit), 'collected + other income − expenses')}
      ${kpiCard('Present Today', `${presentToday}/${k.activeStudents}`)}
      ${kpiCard('Unread Chat', unreadChatCount())}
    </div>
    <div class="card"><h3>Occupancy</h3>
      <div class="progress" role="progressbar" aria-valuenow="${k.occupancyPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Seat occupancy">
        <div id="occupancyBar"></div></div>
      <p>${legendHtml()}</p>
      ${barChart([
        { label: '♂ Boy (Red)', value: seatCounts.boy, color: c.male },
        { label: '♀ Girl (Blue)', value: seatCounts.girl, color: c.female },
        { label: '✓ Available', value: seatCounts.available, color: c.available },
        { label: '◐ Reserved', value: seatCounts.reserved, color: c.reserved },
        { label: '✕ Unavailable', value: seatCounts.unavailable, color: c.unavailable },
      ], { title: 'Seat status chart' })}
      <div class="toolbar">
        <button type="button" class="small-btn" data-go="seats">🪑 Open Seat Map</button>
        <button type="button" class="small-btn" data-go="students">🎓 Students</button>
        <button type="button" class="small-btn" data-go="fees">💰 Collect Fees</button>
        <button type="button" class="small-btn" data-go="finance">📈 Finance</button>
      </div>
    </div>
    <div class="card"><h3>Last 6 Months — Income vs Expenses</h3>
      ${groupedBarChart(monthly.map((m) => m.month), monthly.map((m) => m.income), monthly.map((m) => m.expense), 'Income', 'Expenses')}
    </div>
    ${reminders.length ? `<div class="card"><h3>🔔 Fee Reminders (${reminders.length}${overdue.length ? ` · ${overdue.length} overdue` : ''})</h3>
      ${tableWrap(`<table><tr><th>Student</th><th>Due</th><th>Due Date</th><th>Action</th></tr>
      ${reminders.slice(0, 10).map((s) => `<tr class="${s.overdue ? 'overdue-row' : s.dueSoon ? 'duesoon-row' : ''}">
        <td>${nameHtml(s)} <span class="muted">(${esc(s.studentId)})</span></td>
        <td><span class="badge ${s.overdue ? 'overdue' : 'due'}">${s.overdue ? `⚠ Overdue ${s.daysOverdue}d · ` : ''}${money(s.dueAmount)}</span></td>
        <td>${esc(s.dueDate || '—')}</td>
        <td>${s.whatsappConsent && s.phone ? waAnchor(s.phone, reminderText(s), '💬 WhatsApp Reminder') : '<span class="muted">No WhatsApp consent/number</span>'}</td></tr>`).join('')}
      </table>`)}
      <p class="hint">Reminders auto-update from fee/due-date data. WhatsApp opens a ready-to-send wa.me chat (one tap per student); automatic bulk sending needs WhatsApp Business API credentials.</p>
    </div>` : `<div class="card empty-state"><h3>🎉 No fees due</h3><p class="muted">Sab paid hai. Add students, assign seats (boy = red ♂, girl = blue ♀), and mark attendance daily.</p>
        <div class="toolbar"><button type="button" class="small-btn" data-go="students">🎓 Add Student</button>
        <button type="button" class="small-btn" data-go="attendance">✅ Attendance</button></div></div>`}`;
  const bar = $('#occupancyBar');
  if (bar) bar.style.width = k.occupancyPct + '%'; // CSSOM, not an inline style attribute (CSP)
  const setupBar = $('#setupProgressBar');
  if (setupBar) requestAnimationFrame(() => { setupBar.style.width = setupPct + '%'; });
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => goSection(b.dataset.go)));
}

/* ---------- seat map editor ---------- */
function shiftsOverlap(a, b) {
  if (!a || !b || a === b) return true;
  if (a === 'Full-Day' || b === 'Full-Day') return true;
  const sa = workspace.shifts.find((s) => s.name === a);
  const sb = workspace.shifts.find((s) => s.name === b);
  if (sa && sb && sa.start && sa.end && sb.start && sb.end) return sa.start < sb.end && sb.start < sa.end;
  return false;
}
function occupantOfSeat(seat, shiftName) {
  return activeStudents().find((s) =>
    ((s.seatId && s.seatId === seat.id) || (!s.seatId && String(s.seat) === String(seat.label))) &&
    shiftsOverlap(s.shift, shiftName || seatShift));
}
function seatState(seat, shiftName) {
  const occupant = occupantOfSeat(seat, shiftName);
  if (occupant) return { occupant, key: genderOf(occupant), icon: genderOf(occupant) === 'boy' ? '♂' : genderOf(occupant) === 'girl' ? '♀' : '?',
    label: genderOf(occupant) === 'boy' ? 'Boy · Red' : genderOf(occupant) === 'girl' ? 'Girl · Blue' : 'Occupied' };
  if (seat.status === 'reserved') return { occupant: null, key: 'reserved', icon: '◐', label: 'Reserved · Yellow' };
  if (seat.status === 'unavailable') return { occupant: null, key: 'unavailable', icon: '✕', label: 'Unavailable · Grey' };
  return { occupant: null, key: 'available', icon: '✓', label: 'Available · Green' };
}
function renderSeats() {
  const layout = workspace.seatLayout;
  const floors = [...new Set([...layout.floors, ...layout.seats.map((s) => s.floor).filter(Boolean)])];
  const sectionsList = [...new Set([...layout.sections, ...layout.seats.map((s) => s.section).filter(Boolean)])];
  const rowsList = [...new Set([...layout.rows, ...layout.seats.map((s) => s.row).filter(Boolean)])];
  const visible = layout.seats.filter((s) =>
    (!seatFloorFilter || s.floor === seatFloorFilter) && (!seatSectionFilter || s.section === seatSectionFilter) &&
    (!seatStatusFilter || seatState(s).key === seatStatusFilter));
  const statusCounts = { '': layout.seats.length };
  layout.seats.forEach((s) => { const k2 = seatState(s).key; statusCounts[k2] = (statusCounts[k2] || 0) + 1; });
  const groups = new Map();
  visible.forEach((seat) => {
    const key = [seat.floor, seat.section, seat.row].filter(Boolean).join(' · ') || 'All Seats';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(seat);
  });
  const seatCard = (seat) => {
    const st = seatState(seat);
    const s = st.occupant;
    const tip = `Seat ${seat.label} · ${st.label}${s ? ' · ' + s.name + ' (' + s.studentId + ', ' + s.shift + ')' + (dueOf(s) > 0 ? ' · Due ' + money(dueOf(s)) : ' · Paid ✓') : ''} — tap for details`;
    return `<div class="seat ${st.key}" draggable="true" data-seat-card="${esc(seat.id)}" title="${esc(tip)}" data-tip="${esc(tip)}"
        role="button" tabindex="0" aria-label="${esc(tip)}">
      <div class="seat-icon" aria-hidden="true">${st.icon}</div>
      <div class="no">Seat ${esc(seat.label)}</div>
      <div class="sname">${s ? esc(s.name) : st.label}</div>
      <div>${s ? `${esc(s.studentId)} · ${esc(s.shift)}` : esc([seat.floor, seat.section, seat.row].filter(Boolean).join(' · ') || '—')}</div>
      ${s && dueOf(s) > 0 ? `<div class="due-line">Due ${money(dueOf(s))}</div>` : s ? '<div>✓ Paid</div>' : ''}
      <div class="seat-move">
        <button type="button" data-seat-move="-1" data-seat-id="${esc(seat.id)}" aria-label="Move seat ${esc(seat.label)} left">◀</button>
        <button type="button" data-seat-details="${esc(seat.id)}" aria-label="Seat ${esc(seat.label)} details">Details</button>
        <button type="button" data-seat-move="1" data-seat-id="${esc(seat.id)}" aria-label="Move seat ${esc(seat.label)} right">▶</button>
      </div></div>`;
  };
  $('#dashboardContent').innerHTML = `
    <h2>🪑 Live Seat Map &amp; Editor</h2>
    <p>${legendHtml()}</p>
    <div class="toolbar">
      <label>Shift <select id="seatShiftSelect" aria-label="Shift filter">
        ${workspace.shifts.map((sh) => `<option ${sh.name === seatShift ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>
      <label>Floor <select id="seatFloorSelect" aria-label="Floor filter"><option value="">All floors</option>
        ${floors.map((f) => `<option ${f === seatFloorFilter ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
      <label>Section <select id="seatSectionSelect" aria-label="Section filter"><option value="">All sections</option>
        ${sectionsList.map((f) => `<option ${f === seatSectionFilter ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
      <span class="muted">${visible.length} of ${layout.seats.length} seats shown · drag seats to reorder, or use ◀ ▶</span>
    </div>
    <div class="chip-row" role="group" aria-label="Filter seats by status">
      ${[['', 'Sab Seats'], ['available', '✓ Khaali (Green)'], ['boy', '♂ Boy (Red)'], ['girl', '♀ Girl (Blue)'], ['reserved', '◐ Reserved'], ['unavailable', '✕ Unavailable']]
        .map(([key, label]) => `<button type="button" class="chip ${seatStatusFilter === key ? 'active' : ''}" data-seat-filter="${key}" aria-pressed="${seatStatusFilter === key}">${label} (${statusCounts[key] || 0})</button>`).join('')}
    </div>
    <div class="card"><h3>Layout Editor</h3>
      <div class="toolbar flush">
        <button type="button" class="small-btn" id="addSeatBtn">+ Add Seat</button>
        <button type="button" class="small-btn" data-layout-add="floors">+ Add Floor</button>
        <button type="button" class="small-btn" data-layout-add="sections">+ Add Section</button>
        <button type="button" class="small-btn" data-layout-add="rows">+ Add Row</button>
      </div>
      ${[['floors', 'Floors', floors], ['sections', 'Sections', sectionsList], ['rows', 'Rows', rowsList]].map(([key, label, list]) => `
        <p><strong>${label}:</strong> ${list.length ? list.map((v) =>
          `<span class="badge">${esc(v)} <button type="button" class="link-btn" data-layout-remove="${key}" data-layout-value="${esc(v)}" aria-label="Remove ${label.slice(0, -1)} ${esc(v)}">✕</button></span>`).join(' ')
          : '<span class="muted">none yet</span>'}</p>`).join('')}
      <p class="muted">Click a seat for details, assign/change a student, rename it, or mark it reserved/unavailable.</p>
    </div>
    ${visible.length ? [...groups.entries()].map(([title, seats]) =>
      `<h3 class="seat-group-title">${esc(title)}</h3><div class="seat-grid">${seats.map(seatCard).join('')}</div>`).join('')
      : `<div class="card empty-state"><h3>🪑 Is filter mein koi seat nahi</h3><p class="muted">Filter badlo ya nayi seat add karo.</p>
        <button type="button" class="small-btn" id="clearSeatFilters">Sab seats dikhao</button></div>`}`;

  $$('[data-seat-filter]').forEach((b) => b.addEventListener('click', () => { seatStatusFilter = b.dataset.seatFilter; renderSeats(); }));
  const clearSeatBtn = $('#clearSeatFilters');
  if (clearSeatBtn) clearSeatBtn.addEventListener('click', () => { seatStatusFilter = ''; seatFloorFilter = ''; seatSectionFilter = ''; renderSeats(); });
  $('#seatShiftSelect').addEventListener('change', (e) => { seatShift = e.target.value; renderSeats(); });
  $('#seatFloorSelect').addEventListener('change', (e) => { seatFloorFilter = e.target.value; renderSeats(); });
  $('#seatSectionSelect').addEventListener('change', (e) => { seatSectionFilter = e.target.value; renderSeats(); });
  $('#addSeatBtn').addEventListener('click', () => {
    const nextLabel = String(Math.max(0, ...layout.seats.map((s) => num(s.label))) + 1);
    openModal('Add Seat', `
      <label><span>Seat Label / Number</span><input name="label" required value="${esc(nextLabel)}"></label>
      <div class="grid3">
        <label><span>Floor</span><input name="floor" list="floorList" value="${esc(seatFloorFilter)}"></label>
        <label><span>Section</span><input name="section" list="sectionList" value="${esc(seatSectionFilter)}"></label>
        <label><span>Row</span><input name="row" list="rowList"></label>
      </div>
      <datalist id="floorList">${floors.map((f) => `<option value="${esc(f)}">`).join('')}</datalist>
      <datalist id="sectionList">${sectionsList.map((f) => `<option value="${esc(f)}">`).join('')}</datalist>
      <datalist id="rowList">${rowsList.map((f) => `<option value="${esc(f)}">`).join('')}</datalist>
      <label><span>Status</span><select name="status">
        <option value="available">✓ Available (Green)</option>
        <option value="reserved">◐ Reserved (Yellow)</option>
        <option value="unavailable">✕ Unavailable (Grey)</option></select></label>
    `, async (fd) => {
      const label = String(fd.get('label')).trim();
      if (layout.seats.some((s) => String(s.label) === label)) { modalError(`Seat "${label}" already exists.`); return false; }
      layout.seats.push({ id: uid('seat'), label, floor: fd.get('floor'), section: fd.get('section'),
        row: fd.get('row'), status: fd.get('status'), order: layout.seats.length });
      ['floors', 'sections', 'rows'].forEach((key, i) => {
        const v = [fd.get('floor'), fd.get('section'), fd.get('row')][i];
        if (v && !layout[key].includes(v)) layout[key].push(v);
      });
      workspace.settings.totalSeats = layout.seats.length;
      await saveWorkspace('Seat added ✓'); renderDashboard(); return true;
    });
  });
  $$('[data-layout-add]').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.layoutAdd;
    const singular = key.slice(0, -1);
    openModal(`Add ${singular}`, `<label><span>${esc(singular)} name</span>
      <input name="value" required placeholder="e.g. ${singular === 'floor' ? 'Ground Floor' : singular === 'section' ? 'Section A' : 'Row 1'}"></label>`,
    async (fd) => {
      const v = String(fd.get('value')).trim();
      if (!v) return false;
      if (!layout[key].includes(v)) layout[key].push(v);
      await saveWorkspace(`${singular} added ✓`); renderDashboard(); return true;
    });
  }));
  $$('[data-layout-remove]').forEach((b) => b.addEventListener('click', async () => {
    const key = b.dataset.layoutRemove; const value = b.dataset.layoutValue;
    const field = key.slice(0, -1);
    if (!confirm(`Remove ${field} "${value}"? Seats in it will keep existing but lose this ${field} label.`)) return;
    layout[key] = layout[key].filter((v) => v !== value);
    layout.seats.forEach((s) => { if (s[field] === value) s[field] = ''; });
    if (field === 'floor') seatFloorFilter = '';
    if (field === 'section') seatSectionFilter = '';
    await saveWorkspace('Removed ✓'); renderDashboard();
  }));
  const reorder = async (dragId, targetId) => {
    const seats = layout.seats;
    const from = seats.findIndex((s) => s.id === dragId);
    const to = seats.findIndex((s) => s.id === targetId);
    if (from < 0 || to < 0 || from === to) return;
    const [moved] = seats.splice(from, 1);
    seats.splice(to, 0, moved);
    seats.forEach((s, i) => { s.order = i; });
    await saveWorkspace('Seat order saved ✓'); renderDashboard();
  };
  $$('[data-seat-card]').forEach((card) => {
    card.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', card.dataset.seatCard));
    card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drag-over'); });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', (e) => {
      e.preventDefault(); card.classList.remove('drag-over');
      reorder(e.dataTransfer.getData('text/plain'), card.dataset.seatCard);
    });
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openSeatDetails(card.dataset.seatCard);
    });
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter') openSeatDetails(card.dataset.seatCard); });
  });
  $$('[data-seat-details]').forEach((b) => b.addEventListener('click', () => openSeatDetails(b.dataset.seatDetails)));
  $$('[data-seat-move]').forEach((b) => b.addEventListener('click', async () => {
    const seats = layout.seats;
    const i = seats.findIndex((s) => s.id === b.dataset.seatId);
    const j = i + Number(b.dataset.seatMove);
    if (i < 0 || j < 0 || j >= seats.length) { toast('Seat is already at the edge.'); return; }
    [seats[i], seats[j]] = [seats[j], seats[i]];
    seats.forEach((s, idx) => { s.order = idx; });
    await saveWorkspace('Seat moved ✓'); renderDashboard();
  }));
}
function openSeatDetails(seatId) {
  const seat = workspace.seatLayout.seats.find((s) => s.id === seatId);
  if (!seat) return;
  const st = seatState(seat);
  const occupant = st.occupant;
  const assignable = activeStudents().filter((s) => !occupant || s.studentId !== occupant.studentId);
  openModal(`Seat ${seat.label} — ${st.label}`, `
    <p>${legendHtml()}</p>
    ${occupant ? `<div class="card flush-y"><h4>${nameHtml(occupant)} (${esc(occupant.studentId)})</h4>
      <p>Shift: ${esc(occupant.shift)} · Fee: ${money(occupant.fee)} · Paid: ${money(occupant.paidAmount)} ·
      <span class="badge ${feeStatusOf(occupant).key}">${esc(feeStatusOf(occupant).label)}</span></p>
      <p class="muted">Mobile: ${esc(occupant.phone)}${occupant.dueDate ? ' · Due date: ' + esc(occupant.dueDate) : ''}</p>
      <div class="actions">
        <button type="button" class="small-btn" id="seatEditStudent">Edit Student</button>
        <button type="button" class="small-btn" id="seatCollectFee">Collect Fee</button>
        <button type="button" class="danger-btn" id="seatUnassign">Remove from Seat</button>
      </div></div>` : '<p class="muted">No student on this seat for the selected shift.</p>'}
    <label><span>Assign / Change Student (shift: ${esc(seatShift)})</span>
      <select name="assignStudentId"><option value="">— Select student —</option>
      ${assignable.map((s) => `<option value="${esc(s.studentId)}">${esc(s.name)} (${esc(s.studentId)}) — ${genderOf(s) === 'boy' ? '♂ Boy Red' : genderOf(s) === 'girl' ? '♀ Girl Blue' : 'gender not set'} · ${esc(s.shift)}${s.seat ? ' · currently Seat ' + esc(s.seat) : ''}</option>`).join('')}
      </select></label>
    <div class="grid2">
      <label><span>Seat Label / Number</span><input name="label" required value="${esc(seat.label)}"></label>
      <label><span>Status</span><select name="status">
        <option value="available" ${seat.status === 'available' ? 'selected' : ''}>✓ Available (Green)</option>
        <option value="reserved" ${seat.status === 'reserved' ? 'selected' : ''}>◐ Reserved (Yellow)</option>
        <option value="unavailable" ${seat.status === 'unavailable' ? 'selected' : ''}>✕ Unavailable (Grey)</option>
      </select></label>
    </div>
    <div class="grid3">
      <label><span>Floor</span><input name="floor" value="${esc(seat.floor)}"></label>
      <label><span>Section</span><input name="section" value="${esc(seat.section)}"></label>
      <label><span>Row</span><input name="row" value="${esc(seat.row)}"></label>
    </div>
    <button type="button" class="danger-btn" id="seatDelete">🗑 Delete This Seat</button>
  `, async (fd) => {
    const label = String(fd.get('label')).trim();
    if (workspace.seatLayout.seats.some((s) => s.id !== seat.id && String(s.label) === label)) {
      modalError(`Seat "${label}" already exists.`); return false;
    }
    const assignId = fd.get('assignStudentId');
    if (assignId) {
      const student = workspace.students.find((s) => s.studentId === assignId);
      const clash = activeStudents().find((other) => other.studentId !== assignId &&
        ((other.seatId && other.seatId === seat.id) || String(other.seat) === String(label)) &&
        shiftsOverlap(other.shift, student.shift));
      if (clash) { modalError(`Seat ${label} is already taken by ${clash.name} (${clash.shift}).`); return false; }
      if (occupant && occupant.studentId !== assignId && shiftsOverlap(occupant.shift, student.shift)) {
        occupant.seat = null; occupant.seatId = null;
        addHistory(occupant, `Removed from Seat ${seat.label} (reassigned)`);
      }
      student.seat = Number(label) || label;
      student.seatId = seat.id;
      addHistory(student, `Assigned Seat ${label} (${student.shift})`);
    }
    seat.label = label; seat.status = fd.get('status');
    seat.floor = fd.get('floor'); seat.section = fd.get('section'); seat.row = fd.get('row');
    const occ = occupantOfSeat(seat, seatShift);
    if (occ) occ.seat = Number(label) || label;
    await saveWorkspace('Seat saved ✓'); renderDashboard(); return true;
  });
  const editBtn = $('#seatEditStudent');
  if (editBtn) editBtn.addEventListener('click', () => { closeModal(); openStudentModal(occupant, {}); });
  const collectBtn = $('#seatCollectFee');
  if (collectBtn) collectBtn.addEventListener('click', () => { closeModal(); openCollectFeeModal(occupant); });
  const unassignBtn = $('#seatUnassign');
  if (unassignBtn) unassignBtn.addEventListener('click', async () => {
    occupant.seat = null; occupant.seatId = null;
    addHistory(occupant, `Removed from Seat ${seat.label}`);
    closeModal(); await saveWorkspace('Student removed from seat ✓'); renderDashboard();
  });
  $('#seatDelete').addEventListener('click', async () => {
    if (!confirm(`Delete Seat ${seat.label}? Any student on it will become unassigned.`)) return;
    workspace.students.forEach((s) => {
      if (s.seatId === seat.id || String(s.seat) === String(seat.label)) { s.seat = null; s.seatId = null; }
    });
    workspace.seatLayout.seats = workspace.seatLayout.seats.filter((s) => s.id !== seat.id);
    workspace.seatLayout.seats.forEach((s, i) => { s.order = i; });
    workspace.settings.totalSeats = workspace.seatLayout.seats.length;
    closeModal(); await saveWorkspace('Seat deleted ✓'); renderDashboard();
  });
}

/* ---------- students ---------- */
function studentsCsv() {
  const header = ['Student ID', 'Name', 'Gender', 'Mobile', 'Email', 'DOB', 'Address', 'Emergency Contact', 'Seat', 'Shift', 'Fee', 'Paid', 'Due', 'Advance', 'Security Deposit', 'Due Date', 'Joined', 'Membership', 'WhatsApp Consent', 'Notes'];
  const lines = workspace.students.map((s) => [s.studentId, s.name, genderOf(s), s.phone, s.email, s.dob, s.address,
    s.emergencyContact, s.seat ?? '', s.shift, s.fee, s.paidAmount, dueOf(s), advanceOf(s), s.securityDeposit,
    s.dueDate, s.joinedDate, s.membershipStatus, s.whatsappConsent ? 'yes' : 'no', s.notes]);
  return [header, ...lines].map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
}
function studentsXls() {
  const rows = workspace.students.map((s) => `<tr><td>${esc(s.studentId)}</td><td>${esc(s.name)}</td><td>${esc(genderOf(s))}</td>
    <td>${esc(s.phone)}</td><td>${esc(s.email)}</td><td>${esc(s.seat ?? '')}</td><td>${esc(s.shift)}</td>
    <td>${s.fee}</td><td>${s.paidAmount}</td><td>${dueOf(s)}</td><td>${s.securityDeposit}</td>
    <td>${esc(s.dueDate)}</td><td>${esc(s.joinedDate)}</td><td>${esc(s.membershipStatus)}</td></tr>`).join('');
  return `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="UTF-8"></head><body>
    <h2>${esc(workspace.settings.libraryName)} — Students</h2>
    <table border="1"><tr><th>Student ID</th><th>Name</th><th>Gender</th><th>Mobile</th><th>Email</th><th>Seat</th><th>Shift</th>
    <th>Fee</th><th>Paid</th><th>Due</th><th>Deposit</th><th>Due Date</th><th>Joined</th><th>Membership</th></tr>${rows}</table></body></html>`;
}
function printStudents() {
  printHtml(`<h1>${esc(workspace.settings.libraryName)} — Student List</h1>
    <p>Boy = Red ♂ · Girl = Blue ♀ · Printed ${today()}</p>
    <table><tr><th>ID</th><th>Name</th><th>Gender</th><th>Mobile</th><th>Seat/Shift</th><th>Fee</th><th>Paid</th><th>Due</th><th>Status</th></tr>
    ${workspace.students.map((s) => `<tr><td>${esc(s.studentId)}</td><td>${esc(s.name)}</td>
      <td>${genderOf(s) === 'boy' ? '♂ Boy (Red)' : genderOf(s) === 'girl' ? '♀ Girl (Blue)' : '—'}</td>
      <td>${esc(s.phone)}</td><td>${s.seat ? 'Seat ' + esc(s.seat) : '—'} · ${esc(s.shift)}</td>
      <td>${money(s.fee)}</td><td>${money(s.paidAmount)}</td><td>${money(dueOf(s))}</td><td>${esc(s.membershipStatus)}</td></tr>`).join('')}
    </table>`);
}
function renderStudents() {
  const q = studentSearch.toLowerCase();
  const filtered = workspace.students.filter((s) =>
    (!q || s.name.toLowerCase().includes(q) || s.studentId.toLowerCase().includes(q) || String(s.phone).includes(q) || String(s.email).toLowerCase().includes(q)) &&
    (!studentStatusFilter || (studentStatusFilter === 'due' ? dueOf(s) > 0
      : studentStatusFilter === 'boy' || studentStatusFilter === 'girl' ? genderOf(s) === studentStatusFilter
      : s.membershipStatus === studentStatusFilter)) &&
    (!studentShiftFilter || s.shift === studentShiftFilter));
  const rows = filtered.map((s) => {
    const fs = feeStatusOf(s);
    const inactive = s.membershipStatus === 'inactive' || s.membershipStatus === 'deactivated';
    return `<tr class="${fs.key === 'overdue' ? 'overdue-row' : ''}">
      <td><strong>${esc(s.studentId)}</strong></td>
      <td>${nameHtml(s)}${inactive ? ' <span class="badge inactive">Inactive</span>' : ''}<div class="muted">${esc(s.email || '')}</div></td>
      <td>${esc(s.phone)}</td>
      <td>${s.seat ? 'Seat ' + esc(s.seat) : '—'} · ${esc(s.shift)}</td>
      <td>${money(s.fee)}</td><td>${money(s.paidAmount)}</td>
      <td><span class="badge ${fs.key}">${esc(fs.label)}</span><div class="muted">${esc(s.dueDate || '')}</div></td>
      <td><div class="actions">
        <button type="button" class="small-btn" data-edit-student="${esc(s.studentId)}">Edit</button>
        <button type="button" class="small-btn" data-history-student="${esc(s.studentId)}">History</button>
        <button type="button" class="small-btn" data-payments-student="${esc(s.studentId)}">Payments</button>
        <button type="button" class="small-btn" data-transfer-student="${esc(s.studentId)}">Transfer</button>
        <button type="button" class="small-btn" data-toggle-student="${esc(s.studentId)}">${inactive ? 'Reactivate' : 'Deactivate'}</button>
        <button type="button" class="danger-btn" data-delete-student="${esc(s.studentId)}">Delete</button>
      </div></td></tr>`;
  }).join('');
  $('#dashboardContent').innerHTML = `
    <h2>🎓 Student Registry (${filtered.length}/${workspace.students.length})</h2>
    <p>${legendHtml()}</p>
    <div class="toolbar">
      <input id="studentSearch" type="search" placeholder="Search name, ID, mobile, email…" value="${esc(studentSearch)}" aria-label="Search students">
      <select id="studentStatusFilter" aria-label="Filter by status">
        <option value="">All statuses</option>
        <option value="active" ${studentStatusFilter === 'active' ? 'selected' : ''}>Active</option>
        <option value="inactive" ${studentStatusFilter === 'inactive' ? 'selected' : ''}>Inactive</option>
        <option value="due" ${studentStatusFilter === 'due' ? 'selected' : ''}>Fees Due</option>
        <option value="boy" ${studentStatusFilter === 'boy' ? 'selected' : ''}>♂ Boys (Red)</option>
        <option value="girl" ${studentStatusFilter === 'girl' ? 'selected' : ''}>♀ Girls (Blue)</option>
      </select>
      <select id="studentShiftFilter" aria-label="Filter by shift"><option value="">All shifts</option>
        ${workspace.shifts.map((sh) => `<option ${sh.name === studentShiftFilter ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select>
      <button type="button" class="small-btn" id="addStudent">+ Add Student</button>
      <button type="button" class="small-btn" id="exportStudentsCsv">⬇ CSV</button>
      <button type="button" class="small-btn" id="exportStudentsXls">⬇ Excel (.xls)</button>
      <button type="button" class="small-btn" id="printStudentsBtn">🖨 Print / PDF</button>
    </div>
    <div class="card">${workspace.students.length
      ? (filtered.length ? tableWrap(`<table><tr><th>Student ID</th><th>Name</th><th>Mobile</th><th>Seat / Shift</th><th>Fee</th><th>Paid</th><th>Status</th><th>Actions</th></tr>${rows}</table>`)
        : `<div class="empty-state"><h3>🔎 Koi student nahi mila</h3><p class="muted">Search ya filter badal kar dekho.</p>
            <button type="button" class="small-btn" id="clearStudentFilters">Search clear karo</button></div>`)
      : `<div class="empty-state"><h3>🎓 Abhi koi student nahi hai</h3>
          <p class="muted">Pehla student add karo — use Student ID milega (jaise STU-001) Student Portal ke liye. Boy = red seat ♂, Girl = blue seat ♀.</p>
          <button type="button" class="primary flush" id="emptyAddStudent">➕ Pehla Student Add Karo</button></div>`}
    </div>`;
  $('#studentSearch').addEventListener('input', (e) => {
    studentSearch = e.target.value;
    const pos = e.target.selectionStart;
    renderStudents();
    const input = $('#studentSearch');
    input.focus(); input.setSelectionRange(pos, pos);
  });
  $('#studentStatusFilter').addEventListener('change', (e) => { studentStatusFilter = e.target.value; renderStudents(); });
  $('#studentShiftFilter').addEventListener('change', (e) => { studentShiftFilter = e.target.value; renderStudents(); });
  $('#addStudent').addEventListener('click', () => openStudentModal(null, {}));
  const emptyAdd = $('#emptyAddStudent');
  if (emptyAdd) emptyAdd.addEventListener('click', () => openStudentModal(null, {}));
  const clearStu = $('#clearStudentFilters');
  if (clearStu) clearStu.addEventListener('click', () => { studentSearch = ''; studentStatusFilter = ''; studentShiftFilter = ''; renderStudents(); });
  $('#exportStudentsCsv').addEventListener('click', () => { download('students.csv', studentsCsv(), 'text/csv'); toastOk('Students CSV downloaded ✓'); });
  $('#exportStudentsXls').addEventListener('click', () => { download('students.xls', studentsXls(), 'application/vnd.ms-excel'); toastOk('Excel (.xls) file downloaded ✓'); });
  $('#printStudentsBtn').addEventListener('click', printStudents);
  const byId = (id) => workspace.students.find((s) => s.studentId === id);
  $$('[data-edit-student]').forEach((b) => b.addEventListener('click', () => openStudentModal(byId(b.dataset.editStudent), {})));
  $$('[data-history-student]').forEach((b) => b.addEventListener('click', () => openStudentHistory(byId(b.dataset.historyStudent))));
  $$('[data-payments-student]').forEach((b) => b.addEventListener('click', () => openStudentPayments(byId(b.dataset.paymentsStudent))));
  $$('[data-transfer-student]').forEach((b) => b.addEventListener('click', () => openTransferModal(byId(b.dataset.transferStudent))));
  $$('[data-toggle-student]').forEach((b) => b.addEventListener('click', async () => {
    const s = byId(b.dataset.toggleStudent);
    const inactive = s.membershipStatus === 'inactive' || s.membershipStatus === 'deactivated';
    s.membershipStatus = inactive ? 'active' : 'inactive';
    if (!inactive) { s.seat = null; s.seatId = null; }
    addHistory(s, inactive ? 'Membership reactivated' : 'Membership deactivated (seat released)');
    await saveWorkspace(inactive ? 'Student reactivated ✓' : 'Student deactivated, seat released ✓');
    renderDashboard();
  }));
  $$('[data-delete-student]').forEach((b) => b.addEventListener('click', async () => {
    const s = byId(b.dataset.deleteStudent);
    if (!confirm(`Delete ${s.name} (${s.studentId}) permanently? Attendance for them will also be removed. Payment records stay in Finance/Receipts.`)) return;
    workspace.students = workspace.students.filter((x) => x.studentId !== s.studentId);
    workspace.attendance = workspace.attendance.filter((a) => a.studentId !== s.studentId);
    await saveWorkspace('Student deleted ✓'); renderDashboard();
  }));
}
function seatOptionsHtml(selectedSeatId, selectedSeatLabel) {
  return '<option value="">— No seat —</option>' + workspace.seatLayout.seats.map((seat) => {
    const st = seatState(seat, 'Full-Day');
    const selected = (selectedSeatId && seat.id === selectedSeatId) ||
      (!selectedSeatId && selectedSeatLabel && String(seat.label) === String(selectedSeatLabel));
    return `<option value="${esc(seat.id)}" ${selected ? 'selected' : ''}>Seat ${esc(seat.label)} — ${esc(st.label)}${st.occupant ? ' (' + esc(st.occupant.name) + ')' : ''}${seat.floor || seat.section ? ' · ' + esc([seat.floor, seat.section, seat.row].filter(Boolean).join(' ')) : ''}</option>`;
  }).join('');
}
function openStudentModal(student, preset) {
  const s = student || {
    name: '', gender: '', phone: '', email: '', dob: '', address: '', emergencyContact: '',
    seat: preset.seat || null, seatId: preset.seatId || null, shift: preset.shift || 'Full-Day',
    fee: '', paidAmount: 0, securityDeposit: 0, dueDate: '', joinedDate: today(),
    membershipStatus: 'active', whatsappConsent: true, notes: '', history: [],
  };
  openModal(student ? `Edit Student (${student.studentId})` : 'Add Student', `
    <div class="grid2">
      <label><span>Full Name</span><input name="name" required value="${esc(s.name)}"></label>
      <label><span>Boy / Girl — seat colour: ♂ Boy = RED, ♀ Girl = BLUE</span>
        <select name="gender" required>
          <option value="" ${!s.gender || s.gender === 'unknown' ? 'selected' : ''} disabled>— Select Boy / Girl —</option>
          <option value="boy" ${s.gender === 'boy' ? 'selected' : ''}>♂ Boy (Red seat)</option>
          <option value="girl" ${s.gender === 'girl' ? 'selected' : ''}>♀ Girl (Blue seat)</option>
        </select></label>
      <label><span>Mobile Number (Student Portal + WhatsApp)</span><input name="phone" required inputmode="tel" value="${esc(s.phone)}"></label>
      <label><span>Email (optional)</span><input name="email" type="email" value="${esc(s.email || '')}"></label>
      <label><span>Date of Birth</span><input name="dob" type="date" value="${esc(s.dob || '')}"></label>
      <label><span>Emergency Contact</span><input name="emergencyContact" inputmode="tel" value="${esc(s.emergencyContact || '')}"></label>
    </div>
    <label><span>Address</span><textarea name="address" rows="2">${esc(s.address || '')}</textarea></label>
    <div class="grid2">
      <label><span>Seat</span><select name="seatId">${seatOptionsHtml(s.seatId, s.seat)}</select></label>
      <label><span>Shift</span><select name="shift">${workspace.shifts.map((sh) =>
        `<option ${sh.name === s.shift ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>
      <label><span>Monthly Fee (${esc(cur())})</span><input name="fee" type="number" min="0" required value="${esc(s.fee)}"></label>
      <label><span>Paid Amount (${esc(cur())}) — above fee = advance</span><input name="paidAmount" type="number" min="0" value="${num(s.paidAmount)}"></label>
      <label><span>Security Deposit (${esc(cur())})</span><input name="securityDeposit" type="number" min="0" value="${num(s.securityDeposit)}"></label>
      <label><span>Membership Status</span><select name="membershipStatus">
        <option value="active" ${s.membershipStatus === 'active' ? 'selected' : ''}>Active</option>
        <option value="inactive" ${s.membershipStatus !== 'active' ? 'selected' : ''}>Inactive</option></select></label>
      <label><span>Joined Date</span><input name="joinedDate" type="date" value="${esc(s.joinedDate || today())}"></label>
      <label><span>Fee Due Date</span><input name="dueDate" type="date" value="${esc(s.dueDate || '')}"></label>
    </div>
    <label class="check"><input name="whatsappConsent" type="checkbox" ${s.whatsappConsent !== false ? 'checked' : ''}>
      <span>WhatsApp consent (fee reminders / broadcasts)</span></label>
    <label><span>Notes</span><textarea name="notes" rows="2">${esc(s.notes || '')}</textarea></label>
    ${student && student.seat ? '<button type="button" class="danger-btn" id="modalRemoveSeat">Remove from Seat</button>' : ''}
  `, async (fd) => {
    const seatId = fd.get('seatId') || null;
    const seat = seatId ? workspace.seatLayout.seats.find((x) => x.id === seatId) : null;
    const shiftVal = fd.get('shift');
    if (seat) {
      const clash = activeStudents().find((other) =>
        other.studentId !== (student && student.studentId) &&
        ((other.seatId && other.seatId === seat.id) || String(other.seat) === String(seat.label)) &&
        shiftsOverlap(other.shift, shiftVal));
      if (clash) { modalError(`Seat ${seat.label} is already taken by ${clash.name} (${clash.shift}).`); return false; }
      if (seat.status === 'unavailable') { modalError(`Seat ${seat.label} is marked unavailable (grey). Change its status on the Seat Map first.`); return false; }
    }
    const record = {
      ...(student || {}),
      id: student ? student.id : uid('stu'),
      studentId: student ? student.studentId : '',
      name: fd.get('name'), gender: fd.get('gender'), phone: fd.get('phone'), email: fd.get('email'),
      dob: fd.get('dob'), address: fd.get('address'), emergencyContact: fd.get('emergencyContact'),
      seat: seat ? (Number(seat.label) || seat.label) : null, seatId: seat ? seat.id : null,
      shift: shiftVal, fee: num(fd.get('fee')), paidAmount: num(fd.get('paidAmount')),
      securityDeposit: num(fd.get('securityDeposit')), joinedDate: fd.get('joinedDate'),
      dueDate: fd.get('dueDate'), membershipStatus: fd.get('membershipStatus'),
      whatsappConsent: fd.get('whatsappConsent') === 'on', notes: fd.get('notes'),
      history: student ? (student.history || []) : [{ date: new Date().toISOString(), text: 'Student added' }],
    };
    if (student) {
      if (String(student.seat ?? '') !== String(record.seat ?? '') || student.shift !== record.shift) {
        addHistory(record, `Transferred: Seat ${student.seat ?? '—'}/${student.shift} → Seat ${record.seat ?? '—'}/${record.shift}`);
      }
      workspace.students = workspace.students.map((x) => (x.studentId === student.studentId ? record : x));
    } else {
      workspace.students.push(record); // server assigns the stable STU-xxx ID
    }
    const ok = await saveWorkspace(student ? 'Student updated ✓' : 'Student added ✓');
    renderDashboard();
    return ok;
  });
  const removeBtn = $('#modalRemoveSeat');
  if (removeBtn) removeBtn.addEventListener('click', async () => {
    const rec = workspace.students.find((x) => x.studentId === student.studentId);
    rec.seat = null; rec.seatId = null;
    addHistory(rec, 'Removed from seat');
    closeModal(); await saveWorkspace('Removed from seat ✓'); renderDashboard();
  });
}
function openStudentHistory(s) {
  if (!s) return;
  const att = workspace.attendance.filter((a) => a.studentId === s.studentId);
  const present = att.filter((a) => a.status === 'present').length;
  const payments = workspace.payments.filter((p) => p.studentId === s.studentId);
  openModal(`History — ${s.name} (${s.studentId})`, `
    <p>${nameHtml(s)} · Seat ${esc(s.seat ?? '—')} · ${esc(s.shift)} · ${esc(s.membershipStatus)}</p>
    <div class="kv">
      <div><span>Joined</span>${esc(s.joinedDate || '—')}</div>
      <div><span>Attendance</span>${present} present / ${att.length - present} absent</div>
      <div><span>Total Paid (records)</span>${money(payments.reduce((sum, p) => sum + p.amount, 0))}</div>
      <div><span>Current Due</span>${money(dueOf(s))}</div>
    </div>
    <h4>Timeline</h4>
    ${(s.history || []).length ? `<ul>${[...s.history].reverse().map((h) =>
      `<li><span class="muted">${esc(String(h.date || '').slice(0, 10))}</span> — ${esc(h.text || h.event || '')}</li>`).join('')}</ul>`
      : '<p class="muted">No history events recorded yet. Transfers, payments and status changes will appear here.</p>'}
    ${s.notes ? `<h4>Notes</h4><p>${esc(s.notes)}</p>` : ''}
  `, async () => true, 'Close');
}
function openStudentPayments(s) {
  if (!s) return;
  const payments = workspace.payments.filter((p) => p.studentId === s.studentId);
  openModal(`Payments — ${s.name} (${s.studentId})`, `
    <p>Fee ${money(s.fee)} · Paid ${money(s.paidAmount)} · <span class="badge ${feeStatusOf(s).key}">${esc(feeStatusOf(s).label)}</span>
    · Deposit ${money(s.securityDeposit)}</p>
    ${payments.length ? tableWrap(`<table><tr><th>Date</th><th>Amount</th><th>Type</th><th>Method</th><th>Receipt</th></tr>
      ${payments.map((p) => `<tr><td>${esc(p.date)}</td><td>${money(p.amount)}</td><td>${esc(p.type)}</td>
        <td>${esc(p.method)}</td><td>${esc(p.receiptNo)}</td></tr>`).join('')}</table>`)
      : '<p class="muted">No payment records yet.</p>'}
    <button type="button" class="small-btn" id="historyCollectBtn">💰 Collect Fee</button>
  `, async () => true, 'Close');
  $('#historyCollectBtn').addEventListener('click', () => { closeModal(); openCollectFeeModal(s); });
}
function openTransferModal(s) {
  if (!s) return;
  openModal(`Transfer — ${s.name} (${s.studentId})`, `
    <p class="muted">Current: Seat ${esc(s.seat ?? '—')} · ${esc(s.shift)} (${genderOf(s) === 'boy' ? '♂ Boy Red' : genderOf(s) === 'girl' ? '♀ Girl Blue' : 'gender not set'})</p>
    <label><span>New Seat</span><select name="seatId">${seatOptionsHtml(s.seatId, s.seat)}</select></label>
    <label><span>New Shift</span><select name="shift">${workspace.shifts.map((sh) =>
      `<option ${sh.name === s.shift ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>
    <label><span>Reason (optional)</span><input name="reason" placeholder="e.g. Student request"></label>
  `, async (fd) => {
    const seatId = fd.get('seatId') || null;
    const seat = seatId ? workspace.seatLayout.seats.find((x) => x.id === seatId) : null;
    const shiftVal = fd.get('shift');
    if (seat) {
      const clash = activeStudents().find((other) => other.studentId !== s.studentId &&
        ((other.seatId && other.seatId === seat.id) || String(other.seat) === String(seat.label)) &&
        shiftsOverlap(other.shift, shiftVal));
      if (clash) { modalError(`Seat ${seat.label} is already taken by ${clash.name} (${clash.shift}).`); return false; }
    }
    const from = `Seat ${s.seat ?? '—'}/${s.shift}`;
    s.seat = seat ? (Number(seat.label) || seat.label) : null;
    s.seatId = seat ? seat.id : null;
    s.shift = shiftVal;
    addHistory(s, `Transferred ${from} → Seat ${s.seat ?? '—'}/${s.shift}${fd.get('reason') ? ' (' + fd.get('reason') + ')' : ''}`);
    await saveWorkspace('Student transferred ✓'); renderDashboard(); return true;
  }, 'Transfer');
}

/* ---------- shifts ---------- */
function shiftConflict(candidate, ignoreId) {
  if (!candidate.start || !candidate.end) return null;
  if (candidate.end <= candidate.start) return 'End time must be after start time.';
  const clash = workspace.shifts.find((s) => s.id !== ignoreId && s.start && s.end &&
    candidate.start < s.end && s.start < candidate.end &&
    candidate.name !== 'Full-Day' && s.name !== 'Full-Day');
  return clash ? `Time conflict with "${clash.name}" (${clash.start}–${clash.end}). Students in overlapping shifts cannot share a seat.` : null;
}
function renderShifts() {
  const rows = workspace.shifts.map((sh) => {
    const count = activeStudents().filter((s) => s.shift === sh.name).length;
    return `<tr><td><strong>${esc(sh.name)}</strong></td><td>${esc(sh.start || '—')} – ${esc(sh.end || '—')}</td>
      <td>${sh.fee ? money(sh.fee) : '—'}</td><td>${count}</td>
      <td><div class="actions">
        <button type="button" class="small-btn" data-edit-shift="${esc(sh.id)}">Edit</button>
        <button type="button" class="danger-btn" data-delete-shift="${esc(sh.id)}">Delete</button>
      </div></td></tr>`;
  }).join('');
  $('#dashboardContent').innerHTML = `
    <h2>🕐 Shifts</h2>
    <div class="toolbar"><button type="button" class="small-btn" id="addShiftBtn">+ Add Shift</button>
      <span class="muted">Full-Day overlaps every shift (same seat cannot be shared). Overlapping times are flagged before saving.</span></div>
    <p id="shiftError" class="error hidden" role="alert"></p>
    <div class="card">${tableWrap(`<table><tr><th>Shift</th><th>Time</th><th>Fee</th><th>Students</th><th>Actions</th></tr>${rows}</table>`)}</div>`;
  const shiftModal = (shift) => {
    const sh = shift || { name: '', start: '06:00', end: '12:00', fee: '' };
    openModal(shift ? `Edit Shift — ${shift.name}` : 'Add Shift', `
      <label><span>Shift Name</span><input name="name" required value="${esc(sh.name)}" placeholder="e.g. Morning"></label>
      <div class="grid3">
        <label><span>Start Time</span><input name="start" type="time" value="${esc(sh.start || '')}"></label>
        <label><span>End Time</span><input name="end" type="time" value="${esc(sh.end || '')}"></label>
        <label><span>Monthly Fee (${esc(cur())})</span><input name="fee" type="number" min="0" value="${esc(sh.fee || '')}"></label>
      </div>
      <p id="shiftConflictHint" class="muted"></p>
    `, async (fd) => {
      const record = { id: shift ? shift.id : uid('shift'), name: String(fd.get('name')).trim(),
        start: fd.get('start'), end: fd.get('end'), fee: num(fd.get('fee')) };
      if (workspace.shifts.some((x) => x.id !== record.id && x.name.toLowerCase() === record.name.toLowerCase())) {
        modalError(`A shift named "${record.name}" already exists.`); return false;
      }
      const conflict = shiftConflict(record, record.id);
      if (conflict) { modalError(conflict); return false; }
      if (shift && shift.name !== record.name) {
        workspace.students.forEach((s) => { if (s.shift === shift.name) s.shift = record.name; });
        if (seatShift === shift.name) seatShift = record.name;
      }
      if (shift) workspace.shifts = workspace.shifts.map((x) => (x.id === shift.id ? record : x));
      else workspace.shifts.push(record);
      await saveWorkspace('Shift saved ✓'); renderDashboard(); return true;
    });
    const check = () => {
      const form = $('#modalForm');
      const candidate = { name: form.elements.name.value, start: form.elements.start.value, end: form.elements.end.value };
      const conflict = shiftConflict(candidate, shift ? shift.id : null);
      $('#shiftConflictHint').textContent = conflict ? '⚠ ' + conflict : '✓ No time conflict with other shifts.';
    };
    ['name', 'start', 'end'].forEach((n) => $('#modalForm').elements[n].addEventListener('input', check));
    check();
  };
  $('#addShiftBtn').addEventListener('click', () => shiftModal(null));
  $$('[data-edit-shift]').forEach((b) => b.addEventListener('click', () =>
    shiftModal(workspace.shifts.find((s) => s.id === b.dataset.editShift))));
  $$('[data-delete-shift]').forEach((b) => b.addEventListener('click', async () => {
    const sh = workspace.shifts.find((s) => s.id === b.dataset.deleteShift);
    const count = workspace.students.filter((s) => s.shift === sh.name).length;
    if (count) {
      const el = $('#shiftError');
      el.textContent = `Cannot delete "${sh.name}": ${count} student(s) are in this shift. Transfer them to another shift first.`;
      el.classList.remove('hidden');
      toastErr(el.textContent);
      return;
    }
    if (!confirm(`Delete shift "${sh.name}"?`)) return;
    workspace.shifts = workspace.shifts.filter((s) => s.id !== sh.id);
    await saveWorkspace('Shift deleted ✓'); renderDashboard();
  }));
}

/* ---------- attendance ---------- */
function renderAttendance() {
  const marked = new Map(workspace.attendance.filter((a) => a.date === attendanceDate).map((a) => [a.studentId, a.status]));
  const students = activeStudents();
  const present = students.filter((s) => marked.get(s.studentId) === 'present').length;
  const rows = students.map((s) => {
    const status = marked.get(s.studentId) || '';
    return `<tr><td><strong>${esc(s.studentId)}</strong></td><td>${nameHtml(s)}</td>
      <td>${s.seat ? 'Seat ' + esc(s.seat) : '—'} · ${esc(s.shift)}</td>
      <td>${status ? `<span class="badge ${status === 'present' ? 'paid' : 'due'}">${status === 'present' ? '✓ Present' : '✕ Absent'}</span>` : '<span class="badge free">not marked</span>'}</td>
      <td><div class="actions">
        <button type="button" class="small-btn" data-present="${esc(s.studentId)}">✓ Present</button>
        <button type="button" class="danger-btn" data-absent="${esc(s.studentId)}">✕ Absent</button>
      </div></td></tr>`;
  }).join('');
  $('#dashboardContent').innerHTML = `
    <h2>✅ Attendance</h2>
    <div class="toolbar">
      <label>Date <input id="attendanceDate" type="date" value="${attendanceDate}"></label>
      <button type="button" class="small-btn" id="markAllPresent">Mark All Present</button>
      <button type="button" class="small-btn" id="printAttendanceBtn">🖨 Print / PDF</button>
      <span class="muted">${present}/${students.length} present on ${esc(attendanceDate)}</span>
    </div>
    <div class="card">${students.length
      ? tableWrap(`<table><tr><th>Student ID</th><th>Name</th><th>Seat / Shift</th><th>Status</th><th>Mark</th></tr>${rows}</table>`)
      : '<p class="muted">Add active students first, then mark attendance here. Students see it in their portal.</p>'}
    </div>`;
  $('#attendanceDate').addEventListener('change', (e) => { attendanceDate = e.target.value || today(); renderAttendance(); });
  const mark = async (studentId, status) => {
    workspace.attendance = workspace.attendance.filter((a) => !(a.date === attendanceDate && a.studentId === studentId));
    workspace.attendance.push({ date: attendanceDate, studentId, status });
    await saveWorkspace(); renderAttendance();
  };
  $$('[data-present]').forEach((b) => b.addEventListener('click', () => mark(b.dataset.present, 'present')));
  $$('[data-absent]').forEach((b) => b.addEventListener('click', () => mark(b.dataset.absent, 'absent')));
  $('#markAllPresent').addEventListener('click', async () => {
    students.forEach((s) => {
      workspace.attendance = workspace.attendance.filter((a) => !(a.date === attendanceDate && a.studentId === s.studentId));
      workspace.attendance.push({ date: attendanceDate, studentId: s.studentId, status: 'present' });
    });
    await saveWorkspace('All marked present ✓'); renderAttendance();
  });
  $('#printAttendanceBtn').addEventListener('click', () => {
    printHtml(`<h1>${esc(workspace.settings.libraryName)} — Attendance ${esc(attendanceDate)}</h1>
      <table><tr><th>ID</th><th>Name</th><th>Seat/Shift</th><th>Status</th></tr>
      ${students.map((s) => `<tr><td>${esc(s.studentId)}</td><td>${esc(s.name)}</td>
        <td>${s.seat ? 'Seat ' + esc(s.seat) : '—'} · ${esc(s.shift)}</td>
        <td>${esc(marked.get(s.studentId) || 'not marked')}</td></tr>`).join('')}</table>`);
  });
}

/* ---------- fees ---------- */
function openCollectFeeModal(s, presetType) {
  if (!s) return;
  const due = dueOf(s);
  openModal(`Collect Payment — ${s.name} (${s.studentId})`, `
    <p>${nameHtml(s)} · Fee ${money(s.fee)} · Paid ${money(s.paidAmount)} ·
      <span class="badge ${feeStatusOf(s).key}">${esc(feeStatusOf(s).label)}</span> · Deposit held ${money(s.securityDeposit)}</p>
    <div class="grid2">
      <label><span>Payment Type</span><select name="type" id="collectType">
        <option value="fee" ${presetType === 'fee' || !presetType ? 'selected' : ''}>Monthly Fee (partial allowed)</option>
        <option value="advance" ${presetType === 'advance' ? 'selected' : ''}>Advance Fee</option>
        <option value="security-deposit" ${presetType === 'security-deposit' ? 'selected' : ''}>Security Deposit</option>
        <option value="late-fee" ${presetType === 'late-fee' ? 'selected' : ''}>Late Fee</option>
        <option value="admission" ${presetType === 'admission' ? 'selected' : ''}>Admission Fee</option>
      </select></label>
      <label><span>Amount (${esc(cur())})</span><input name="amount" type="number" min="1" required value="${due || ''}"></label>
      <label><span>Method</span><select name="method">
        <option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option><option>Razorpay (online)</option>
      </select></label>
      <label><span>Date</span><input name="date" type="date" value="${today()}"></label>
      <label><span>Next Due Date (optional)</span><input name="nextDueDate" type="date" value="${esc(s.dueDate || '')}"></label>
      <label><span>Note</span><input name="note" placeholder="Optional"></label>
    </div>
    <p class="muted">Partial payment keeps the remaining due. Paying more than the fee becomes advance. Deposit is tracked separately and is refundable.</p>
  `, async (fd) => {
    const amount = num(fd.get('amount'));
    const type = fd.get('type');
    if (amount <= 0) { modalError('Enter an amount greater than 0.'); return false; }
    const student = workspace.students.find((x) => x.studentId === s.studentId) || s;
    if (type === 'security-deposit') student.securityDeposit = num(student.securityDeposit) + amount;
    else if (type === 'fee' || type === 'advance') student.paidAmount = num(student.paidAmount) + amount;
    if (fd.get('nextDueDate')) student.dueDate = fd.get('nextDueDate');
    const receiptNo = 'RCP-' + String(workspace.payments.length + 1).padStart(4, '0');
    workspace.payments.push({
      id: uid('pay'), studentId: student.studentId, studentName: student.name, amount,
      method: fd.get('method'), date: fd.get('date') || today(), receiptNo, type,
      status: 'completed', note: fd.get('note') || '',
    });
    addHistory(student, `Payment ${money(amount)} (${type}, ${fd.get('method')}) · ${receiptNo}`);
    await saveWorkspace(`Payment recorded ✓ Receipt ${receiptNo}`);
    renderDashboard();
    return true;
  }, 'Record Payment');
}
function renderFees() {
  const students = activeStudents();
  const reminders = feeReminders();
  const overdue = reminders.filter((s) => s.overdue);
  const totalDue = students.reduce((sum, s) => sum + dueOf(s), 0);
  const totalAdvance = students.reduce((sum, s) => sum + advanceOf(s), 0);
  const totalDeposit = students.reduce((sum, s) => sum + num(s.securityDeposit), 0);
  const partial = students.filter((s) => dueOf(s) > 0 && num(s.paidAmount) > 0).length;
  const wa = integrationState('whatsapp');
  const rz = integrationState('razorpay');
  const rows = [...students].sort((a, b) => dueOf(b) - dueOf(a)).map((s) => {
    const fs = feeStatusOf(s);
    return `<tr class="${fs.key === 'overdue' ? 'overdue-row' : ''}">
      <td><strong>${esc(s.studentId)}</strong></td><td>${nameHtml(s)}<div class="muted">${esc(s.phone)}</div></td>
      <td>${money(s.fee)}</td><td>${money(s.paidAmount)}</td><td>${money(s.securityDeposit)}</td>
      <td><span class="badge ${fs.key}">${esc(fs.label)}</span><div class="muted">${esc(s.dueDate || '')}</div></td>
      <td><div class="actions">
        <button type="button" class="small-btn" data-collect="${esc(s.studentId)}">💰 Collect</button>
        ${dueOf(s) > 0 && s.whatsappConsent && s.phone
          ? waAnchor(s.phone, reminderText(s), '💬 WhatsApp Reminder') : ''}
        ${dueOf(s) > 0 ? `<button type="button" class="small-btn" data-wa-api="${esc(s.studentId)}">WhatsApp API Send</button>` : ''}
      </div></td></tr>`;
  }).join('');
  $('#dashboardContent').innerHTML = `
    <h2>💰 Fees &amp; Reminders</h2>
    <div class="kpis">
      ${kpiCard('Total Due', money(totalDue), `${reminders.length} students · ${overdue.length} overdue`)}
      ${kpiCard('Partial Payments', partial)}
      ${kpiCard('Advance Held', money(totalAdvance))}
      ${kpiCard('Security Deposits', money(totalDeposit))}
      ${kpiCard('Collected (records)', money(workspace.payments.filter((p) => p.type !== 'security-deposit').reduce((sum, p) => sum + p.amount, 0)))}
    </div>
    <div class="card wa-centre-cta"><h3>💬 WhatsApp Reminder Centre</h3>
      <p>Auto reminder kab jayega, kis student ko jayega — sab ek jagah simple mein set karo.
      <strong>Auto reminder tabhi jayega jab WhatsApp Business API connected hoga.</strong>
      Tab tak har student ke liye one-tap WhatsApp button ready hai.</p>
      <button type="button" class="primary flush" id="feesOpenWaCentre">💬 Reminder Centre Kholo</button>
    </div>
    <div class="card"><h3>Reminder Channels — honest status</h3>
      <p>💬 <strong>WhatsApp wa.me:</strong> <span class="badge paid">✓ Works now</span> one tap per student, message pre-filled.</p>
      <p>🤖 <strong>WhatsApp Business API (automatic):</strong>
        <span class="badge ${wa.configured ? 'paid' : 'pending'}">${esc(wa.label)}</span>
        ${wa.configured ? '' : 'Automatic sending needs WhatsApp Business credentials on the server.'}</p>
      <p>💳 <strong>Razorpay online collection:</strong>
        <span class="badge ${rz.configured ? 'paid' : 'pending'}">${esc(rz.label)}</span>
        ${rz.configured ? '' : 'Needs Razorpay key ID + secret on the server. Cash/UPI recording works now.'}</p>
      <div class="toolbar">
        <button type="button" class="small-btn" id="feesCheckIntegrations">↻ Re-check Integrations</button>
        <button type="button" class="small-btn" id="feesExportDue">⬇ Export Due List CSV</button>
        <button type="button" class="small-btn" id="feesPrintDue">🖨 Print Due List</button>
      </div>
      <p id="feesApiMsg" role="status"></p>
      ${(workspace.whatsapp.deliveryLog || []).length ? `<h4>WhatsApp Delivery Log</h4>
        ${tableWrap(`<table><tr><th>Date</th><th>Student</th><th>Status</th><th>Detail</th></tr>
        ${[...workspace.whatsapp.deliveryLog].reverse().slice(0, 10).map((d) => `<tr>
          <td>${esc(String(d.date || d.createdAt || '').slice(0, 10))}</td><td>${esc(d.studentName || d.studentId || '')}</td>
          <td>${esc(d.status || '')}</td><td>${esc(d.detail || d.message || '')}</td></tr>`).join('')}</table>`)}` : ''}
    </div>
    <div class="card"><h3>All Active Students — Fee Status</h3>
      ${students.length ? tableWrap(`<table><tr><th>ID</th><th>Name</th><th>Fee</th><th>Paid</th><th>Deposit</th><th>Status</th><th>Actions</th></tr>${rows}</table>`)
        : `<div class="empty-state"><h3>🎓 Abhi koi active student nahi</h3><p class="muted">Student add karte hi fees aur reminders yahan dikhne lagenge.</p>
            <button type="button" class="small-btn" id="feesAddStudent">➕ Student Add Karo</button></div>`}
    </div>`;
  $('#feesOpenWaCentre').addEventListener('click', () => goSection('whatsapp'));
  const feesAdd = $('#feesAddStudent');
  if (feesAdd) feesAdd.addEventListener('click', () => openStudentModal(null, {}));
  $$('[data-collect]').forEach((b) => b.addEventListener('click', () =>
    openCollectFeeModal(workspace.students.find((s) => s.studentId === b.dataset.collect))));
  $$('[data-wa-api]').forEach((b) => b.addEventListener('click', async () => {
    const s = workspace.students.find((x) => x.studentId === b.dataset.waApi);
    const msgEl = $('#feesApiMsg');
    b.disabled = true;
    try {
      const data = await api('/api/owner/whatsapp/reminders', {
        method: 'POST', body: { studentId: s.studentId, message: reminderText(s) },
      });
      msgEl.textContent = data.message || `WhatsApp API reminder queued for ${s.name}.`;
      toastOk(msgEl.textContent);
    } catch (err) {
      msgEl.textContent = `Automatic WhatsApp sending is not available: WhatsApp Business API credentials are needed on the server. Use the wa.me reminder button instead. (${err.message})`;
      toastErr('WhatsApp Business API credentials needed.');
    } finally { b.disabled = false; }
  }));
  $('#feesCheckIntegrations').addEventListener('click', async () => {
    await loadIntegrations(); toast('Integration status refreshed.'); renderFees();
  });
  $('#feesExportDue').addEventListener('click', () => {
    const lines = [['Student ID', 'Name', 'Gender', 'Mobile', 'Fee', 'Paid', 'Due', 'Due Date', 'Status'],
      ...reminders.map((s) => [s.studentId, s.name, genderOf(s), s.phone, s.fee, s.paidAmount, s.dueAmount, s.dueDate, s.overdue ? 'overdue' : 'due'])];
    download('fees-due.csv', lines.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
    toastOk('Due list CSV downloaded ✓');
  });
  $('#feesPrintDue').addEventListener('click', () => {
    printHtml(`<h1>${esc(workspace.settings.libraryName)} — Fees Due List</h1><p>Printed ${today()}</p>
      <table><tr><th>ID</th><th>Name</th><th>Mobile</th><th>Due</th><th>Due Date</th></tr>
      ${reminders.map((s) => `<tr><td>${esc(s.studentId)}</td><td>${esc(s.name)}</td><td>${esc(s.phone)}</td>
        <td>${money(s.dueAmount)}</td><td>${esc(s.dueDate || '—')}</td></tr>`).join('')}</table>`);
  });
}

/* ---------- WhatsApp Reminder Centre ---------- */
function whatsappConfigured() {
  if (whatsappState && whatsappState.available) return Boolean(whatsappState.configured);
  return integrationState('whatsapp').configured;
}
function waQueue() {
  if (whatsappState && Array.isArray(whatsappState.queue)) return whatsappState.queue;
  return (workspace && workspace.whatsapp.queue) || [];
}
function waQueueTodayCount() {
  const t = today();
  return waQueue().filter((q) => ['scheduled', 'queued'].includes(q.status) &&
    String(q.scheduledFor || '').slice(0, 10) === t).length;
}
async function loadWhatsAppCentre() {
  if (whatsappLoading) return whatsappState;
  whatsappLoading = true;
  try {
    const data = await api('/api/owner/whatsapp/reminders');
    whatsappState = {
      available: true,
      configured: Boolean(data.configured),
      schedule: normalizeWaSchedule(data.schedule || (workspace && workspace.whatsapp.schedule)),
      queue: (Array.isArray(data.queue) ? data.queue : []).map(normalizeWaQueueItem),
      next: Array.isArray(data.next) ? data.next.map(normalizeWaQueueItem) : null,
      stats: (data.stats && typeof data.stats === 'object') ? data.stats : null,
    };
    if (workspace) {
      workspace.whatsapp.schedule = whatsappState.schedule;
      workspace.whatsapp.queue = whatsappState.queue;
    }
  } catch {
    /* Endpoint not live yet (404) or offline: fall back to workspace data +
       integrations status. Nothing is faked — UI says setup is needed. */
    whatsappState = {
      available: false,
      configured: integrationState('whatsapp').configured,
      schedule: normalizeWaSchedule(workspace && workspace.whatsapp.schedule),
      queue: ((workspace && workspace.whatsapp.queue) || []).map(normalizeWaQueueItem),
      next: null, stats: null,
    };
  } finally { whatsappLoading = false; }
  return whatsappState;
}
const waStatusChip = (status) => {
  const map = {
    scheduled: ['pending', '🕐 Scheduled'], queued: ['pending', '⏳ Queued'],
    sent: ['paid', '✅ Sent'], failed: ['due', '❌ Failed'],
    skipped: ['free', '⏭️ Skipped'], cancelled: ['free', '🚫 Cancelled'],
  };
  const [cls, label] = map[status] || ['free', status || '—'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
};
const fmtWaWhen = (v) => {
  if (!v) return '—';
  const s = String(v).replace('T', ' ');
  return s.length > 16 ? s.slice(0, 16) : s;
};
function waQueueRow(q, withActions) {
  const student = workspace.students.find((s) => s.studentId === q.studentId);
  const phone = q.phone || (student && student.phone) || '';
  return `<div class="wa-queue-item">
    <div class="wa-queue-main">
      <strong>${esc(q.studentName || (student && student.name) || q.studentId || 'Student')}</strong>
      ${student ? genderBadge(student) : ''}
      <span class="muted">${esc(q.studentId)}</span>
      <div class="muted">💰 ${money(q.amount)}${q.dueDate ? ' · Due date: ' + esc(q.dueDate) : ''} · 🕐 ${esc(fmtWaWhen(q.scheduledFor))}</div>
      ${q.reason ? `<div class="muted">${esc(q.reason)}</div>` : ''}
      ${q.error ? `<div class="wa-error">⚠️ ${esc(q.error)}</div>` : ''}
      ${q.attempts ? `<div class="muted">Attempts: ${esc(q.attempts)}</div>` : ''}
    </div>
    <div class="wa-queue-side">${waStatusChip(q.status)}
      ${withActions ? `<div class="actions">
        ${q.status === 'failed' && q.id ? `<button type="button" class="small-btn" data-wa-retry="${esc(q.id)}">↻ Retry</button>` : ''}
        ${['scheduled', 'queued'].includes(q.status) && q.id ? `<button type="button" class="danger-btn" data-wa-cancel="${esc(q.id)}">Cancel</button>` : ''}
        ${phone && student && student.whatsappConsent ? waAnchor(phone, reminderText(student), '💬 One-tap') : ''}
      </div>` : ''}
    </div>
  </div>`;
}
function renderWhatsApp() {
  if (!whatsappState && !whatsappLoading) {
    $('#dashboardContent').innerHTML = `<h2>💬 WhatsApp Reminder Centre</h2>
      <div class="card" aria-busy="true"><div class="skeleton"></div><div class="skeleton short"></div><div class="skeleton"></div>
      <p class="muted"><span class="spinner" aria-hidden="true"></span> Reminder settings load ho rahi hain…</p></div>`;
    loadWhatsAppCentre().then(() => { if (section === 'whatsapp') renderWhatsApp(); });
    return;
  }
  const st = whatsappState || { available: false, configured: false, schedule: normalizeWaSchedule(), queue: [] };
  const sched = normalizeWaSchedule(st.schedule);
  const configured = whatsappConfigured();
  const queue = waQueue();
  const nextList = (Array.isArray(st.next) && st.next.length ? st.next
    : queue.filter((q) => ['scheduled', 'queued'].includes(q.status)))
    .slice().sort((a, b) => String(a.scheduledFor).localeCompare(String(b.scheduledFor)));
  const history = queue.filter((q) => ['sent', 'failed', 'skipped', 'cancelled'].includes(q.status))
    .slice().sort((a, b) => String(b.scheduledFor).localeCompare(String(a.scheduledFor)));
  const reminders = feeReminders();
  const sample = reminders[0] || null;
  const stats = st.stats || {};
  const statChips = [
    ['scheduled', '🕐 Scheduled'], ['queued', '⏳ Queued'], ['sent', '✅ Sent'],
    ['failed', '❌ Failed'], ['today', '📅 Aaj ke reminders'], ['sentToday', '✅ Aaj bheje'],
  ].filter(([key]) => stats[key] !== undefined)
    .map(([key, label]) => `<span class="badge">${label}: ${esc(stats[key])}</span>`).join(' ');
  const checklist = [
    'WhatsApp Business number (Meta par registered)',
    'Phone Number ID (Meta WhatsApp Manager se)',
    'Permanent Access Token (Meta se)',
    'Approved message template ka naam (Meta se approved)',
  ];
  $('#dashboardContent').innerHTML = `
    <h2>💬 WhatsApp Reminder Centre</h2>
    <p class="muted wa-intro">Fees due hone par student ko WhatsApp reminder apne aap jaye — bas yahan time set karo.
    <strong>Auto reminder tabhi jayega jab WhatsApp Business API connected hoga.</strong>
    Tab tak neeche har student ke liye <strong>one-tap WhatsApp button</strong> ready hai (message pehle se likha hua).</p>

    <div class="wa-status ${configured ? 'connected' : 'setup-needed'}" role="status">
      <div class="wa-status-icon" aria-hidden="true">${configured ? '✅' : '⚠️'}</div>
      <div>
        <strong>${configured ? 'Connected ✅ — Auto reminder ON ho sakta hai' : 'Setup needed ⚠️ — Auto reminder abhi nahi jayega'}</strong>
        <p>${configured
          ? 'WhatsApp Business API server par connected hai. Neeche schedule set karo, reminders apne aap jayenge.'
          : 'Auto reminder tabhi jayega jab WhatsApp Business API connected hoga. Tab tak one-tap button se reminder bhejo — wo abhi kaam karta hai.'}</p>
        ${st.available ? '' : '<p class="muted">Note: reminder server abhi jawab nahi de raha, isliye settings yahan library data mein save hongi aur queue due-list se dikhegi.</p>'}
      </div>
    </div>

    <div class="card"><h3>🔐 Connection ke liye kya chahiye?</h3>
      <ul class="setup-list">${checklist.map((item) => `<li class="${configured ? 'done' : ''}">
        <span aria-hidden="true">${configured ? '✅' : '⬜'}</span> <span>${esc(item)}</span></li>`).join('')}
      </ul>
      <p class="muted">Ye sab <strong>admin Vercel ke Environment Variables mein add karega</strong> — secret token kabhi is website mein mat daalo.
      Website mein sirf template ka naam aur time set hota hai, koi secret nahi.</p>
      <div class="wa-steps" aria-label="How auto reminders work">
        <div><span aria-hidden="true">1️⃣</span><strong>Time set karo</strong><span>Due date se pehle / due date par</span></div>
        <div><span aria-hidden="true">2️⃣</span><strong>Queue banti hai</strong><span>Kis student ko kab jayega</span></div>
        <div><span aria-hidden="true">3️⃣</span><strong>WhatsApp jata hai</strong><span>API connected ho to apne aap</span></div>
      </div>
    </div>

    <form id="waScheduleForm" class="card">
      <h3>🕐 Auto Reminder Schedule</h3>
      <label class="wa-toggle-row">
        <span><strong>Auto reminder ${sched.enabled ? 'ON' : 'OFF'}</strong>
        <small>${configured ? 'ON karne par schedule ke hisaab se reminder jayega.' : 'API connect hone ke baad hi auto jayega; setting abhi save kar sakte ho.'}</small></span>
        <span class="switch"><input type="checkbox" id="waEnabled" ${sched.enabled ? 'checked' : ''} aria-label="Auto WhatsApp reminder on or off"><span class="switch-track" aria-hidden="true"></span></span>
      </label>
      <div class="grid3">
        <label><span>Roz kis time bhejein?</span>
          <input type="time" id="waSendTime" value="${esc(sched.sendTime)}" required></label>
        <label><span>Timezone</span>
          <input type="text" id="waTimezone" value="${esc(sched.timezone)}" readonly aria-describedby="waTzHint">
          <small id="waTzHint" class="muted">India time (IST)</small></label>
        <label><span>Approved Template Name (Meta)</span>
          <input type="text" id="waTemplateName" value="${esc(sched.templateName)}" placeholder="e.g. fee_reminder" autocomplete="off"></label>
        <label><span>Template Language</span>
          <select id="waTemplateLanguage">
            ${[['en', 'English (en)'], ['en_US', 'English US (en_US)'], ['hi', 'Hindi (hi)'], ['hi_IN', 'Hindi India (hi_IN)']]
              .map(([v, l]) => `<option value="${v}" ${sched.templateLanguage === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label>
        <label><span>Overdue par kitne din baad phir bhejein?</span>
          <input type="number" id="waOverdueRepeat" min="1" max="30" value="${esc(sched.overdueRepeatDays)}"></label>
        <label><span>Ek student ko max kitne reminder?</span>
          <input type="number" id="waMaxReminders" min="1" max="20" value="${esc(sched.maxReminders)}"></label>
      </div>
      <fieldset class="wa-fieldset"><legend>Due date se kitne din pehle reminder jaye?</legend>
        <div class="chip-row">
          ${[7, 3, 1].map((d) => `<label class="chip-check"><input type="checkbox" name="waDaysBefore" value="${d}" ${sched.daysBefore.includes(d) ? 'checked' : ''}> ${d} din pehle</label>`).join('')}
          <label class="chip-check"><input type="checkbox" id="waOnDueDate" ${sched.onDueDate ? 'checked' : ''}> Due date wale din bhi</label>
        </div>
      </fieldset>
      <label><span>Message (one-tap aur preview ke liye)</span>
        <textarea id="waMessageTemplate" rows="3" maxlength="1000">${esc(sched.messageTemplate)}</textarea>
        <small class="muted">Ye likho to apne aap bhar jayega: {name} = student ka naam, {amount} = due amount, {library} = library ka naam, {dueDate} = due date.</small></label>
      <div class="wa-preview-wrap">
        <div>
          <strong>📱 Message Preview</strong>
          <p class="muted">${sample ? `Asli due student <strong>${esc(sample.name)}</strong> ke data se preview:` : 'Abhi koi fees due nahi hai — ye sirf <strong>preview</strong> hai, asli student nahi:'}</p>
        </div>
        <div class="wa-phone" aria-label="WhatsApp message preview">
          <div class="wa-phone-head">💬 WhatsApp</div>
          <div class="wa-bubble" id="waPreview"></div>
        </div>
      </div>
      <div class="toolbar">
        <button type="submit" class="primary flush" id="waSaveBtn">💾 Schedule Save Karo</button>
        <button type="button" class="small-btn" id="waRefreshBtn">↻ Queue Refresh Karo</button>
        <span id="waFormMsg" role="status"></span>
      </div>
    </form>

    <div class="card"><h3>📅 Next Reminders ${nextList.length ? `(${nextList.length})` : ''}</h3>
      ${statChips ? `<p>${statChips}</p>` : ''}
      ${nextList.length ? nextList.slice(0, 30).map((q) => waQueueRow(q, true)).join('')
        : `<div class="empty-state"><h3>🕐 Abhi koi reminder scheduled nahi hai</h3>
            <p class="muted">${configured ? 'Queue refresh karo — due students ke reminder yahan aa jayenge.' : 'API connect + schedule ON hone par reminders yahan dikhenge. Tab tak neeche one-tap button use karo.'}</p>
            <button type="button" class="small-btn" id="waEmptyRefresh">↻ Queue Refresh Karo</button></div>`}
    </div>

    <div class="card"><h3>👆 One-Tap WhatsApp Reminder — abhi bhejo (${reminders.length} due)</h3>
      <p class="muted">Button dabao → WhatsApp khulega, message ready milega → bas Send dabana hai.</p>
      ${reminders.length ? reminders.slice(0, 30).map((s) => `<div class="wa-queue-item">
          <div class="wa-queue-main"><strong>${esc(s.name)}</strong>${genderBadge(s)} <span class="muted">${esc(s.studentId)}</span>
            <div class="muted">💰 Due ${money(s.dueAmount)}${s.dueDate ? ' · Due date: ' + esc(s.dueDate) : ''}${s.overdue ? ` · ⚠️ ${s.daysOverdue} din overdue` : ''}</div></div>
          <div class="wa-queue-side"><div class="actions">
            ${s.whatsappConsent && s.phone ? waAnchor(s.phone, reminderText(s), '💬 WhatsApp Bhejo') : '<span class="muted">No WhatsApp consent/number</span>'}
            <button type="button" class="small-btn" data-wa-api-centre="${esc(s.studentId)}">🤖 API se Bhejo</button>
          </div></div></div>`).join('')
        : `<div class="empty-state"><h3>🎉 Kisi ki fees due nahi hai</h3><p class="muted">Sab paid hai — reminder ki zaroorat nahi.</p>
            <button type="button" class="small-btn" data-go="fees">💰 Fees Dekho</button></div>`}
      <p id="waApiMsg" role="status"></p>
    </div>

    <div class="card"><h3>🧾 Delivery History</h3>
      ${history.length ? history.slice(0, 30).map((q) => waQueueRow(q, true)).join('')
        : '<p class="muted">Abhi tak koi auto reminder bheja nahi gaya. Bheja gaya / fail hua reminder yahan dikhega.</p>'}
      ${(workspace.whatsapp.deliveryLog || []).length ? `<h4>Recent API Attempts</h4>
        ${[...workspace.whatsapp.deliveryLog].reverse().slice(0, 10).map((d) => `<div class="wa-queue-item">
          <div class="wa-queue-main"><strong>${esc(d.studentName || d.studentId || 'Student')}</strong>
          <div class="muted">${esc(fmtWaWhen(d.date || d.createdAt))} · ${esc(d.detail || d.message || '')}</div></div>
          <div class="wa-queue-side">${waStatusChip(d.status === 'sent' ? 'sent' : d.status === 'failed' ? 'failed' : 'queued')}</div></div>`).join('')}` : ''}
    </div>`;

  const previewEl = $('#waPreview');
  const updatePreview = () => {
    const tpl = $('#waMessageTemplate').value;
    previewEl.textContent = fillWaTemplate(tpl, sample
      ? { name: sample.name, amount: sample.dueAmount, library: workspace.settings.libraryName, dueDate: sample.dueDate || '' }
      : { name: '(Student ka naam)', amount: '(due amount)', library: workspace.settings.libraryName, dueDate: '(due date)' });
  };
  $('#waMessageTemplate').addEventListener('input', updatePreview);
  updatePreview();
  const enabledBox = $('#waEnabled');
  enabledBox.addEventListener('change', () => {
    toast(enabledBox.checked
      ? (configured ? 'Auto reminder ON — Save dabana mat bhoolna 💾' : 'Setting ON ki hai, lekin auto reminder tabhi jayega jab WhatsApp Business API connected hoga ⚠️')
      : 'Auto reminder OFF — Save dabana mat bhoolna 💾');
  });
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => goSection(b.dataset.go)));

  const setBusy = (btn, busy, label) => {
    if (!btn) return;
    btn.disabled = busy;
    if (busy) { btn.dataset.oldLabel = btn.textContent; btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> ' + label; }
    else if (btn.dataset.oldLabel) btn.textContent = btn.dataset.oldLabel;
  };
  const refreshQueue = async (btn) => {
    setBusy(btn, true, 'Refresh ho raha hai…');
    try {
      const data = await api('/api/owner/whatsapp/queue/refresh', { method: 'POST', body: {} });
      if (data && (data.queue || data.next || data.schedule)) {
        whatsappState = {
          available: true, configured: Boolean(data.configured ?? configured),
          schedule: normalizeWaSchedule(data.schedule || sched),
          queue: (Array.isArray(data.queue) ? data.queue : queue).map(normalizeWaQueueItem),
          next: Array.isArray(data.next) ? data.next.map(normalizeWaQueueItem) : null,
          stats: data.stats || st.stats || null,
        };
        workspace.whatsapp.schedule = whatsappState.schedule;
        workspace.whatsapp.queue = whatsappState.queue;
      } else {
        await loadWhatsAppCentre();
      }
      toastOk('Queue refresh ho gayi ✓');
    } catch (err) {
      whatsappState = null;
      await loadWhatsAppCentre();
      toastErr(whatsappState && whatsappState.available
        ? 'Queue refresh nahi hui: ' + err.message
        : 'Auto-reminder server abhi live nahi hai — due list neeche one-tap ke liye ready hai.');
    } finally {
      setBusy(btn, false);
      if (section === 'whatsapp') renderWhatsApp();
    }
  };
  $('#waRefreshBtn').addEventListener('click', (e) => refreshQueue(e.currentTarget));
  const emptyRefresh = $('#waEmptyRefresh');
  if (emptyRefresh) emptyRefresh.addEventListener('click', (e) => refreshQueue(e.currentTarget));

  $('#waScheduleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const schedule = normalizeWaSchedule({
      enabled: $('#waEnabled').checked,
      sendTime: $('#waSendTime').value || '09:00',
      timezone: $('#waTimezone').value || 'Asia/Kolkata',
      daysBefore: $$('input[name="waDaysBefore"]:checked').map((x) => Number(x.value)),
      onDueDate: $('#waOnDueDate').checked,
      overdueRepeatDays: Number($('#waOverdueRepeat').value),
      maxReminders: Number($('#waMaxReminders').value),
      templateName: $('#waTemplateName').value.trim(),
      templateLanguage: $('#waTemplateLanguage').value,
      messageTemplate: $('#waMessageTemplate').value.trim() || WA_DEFAULT_TEMPLATE,
    });
    const btn = $('#waSaveBtn');
    const msg = $('#waFormMsg');
    setBusy(btn, true, 'Save ho raha hai…');
    try {
      const data = await api('/api/owner/whatsapp/schedule', { method: 'POST', body: { schedule } });
      const saved = normalizeWaSchedule((data && data.schedule) || schedule);
      workspace.whatsapp.schedule = saved;
      if (whatsappState) { whatsappState.schedule = saved; whatsappState.available = true; }
      msg.textContent = 'Saved ✓';
      toastOk(schedule.enabled && !configured
        ? 'Schedule save ho gaya ✓ Auto reminder tabhi jayega jab WhatsApp Business API connected hoga.'
        : 'Reminder schedule save ho gaya ✓');
      await loadWhatsAppCentre();
    } catch (err) {
      if (err.status === 404 || err.status === 405 || err.status === 501) {
        workspace.whatsapp.schedule = schedule;
        const ok = await saveWorkspace();
        if (whatsappState) whatsappState.schedule = schedule;
        msg.textContent = ok ? 'Saved ✓ (library settings mein)' : '';
        toast(ok
          ? 'Schedule library settings mein save ho gaya ✓ Auto-send ke liye WhatsApp Business API connect hona zaroori hai.'
          : 'Save nahi hua — dobara try karo.', ok ? 'ok' : 'error');
      } else {
        msg.textContent = '';
        toastErr('Save nahi hua: ' + err.message);
      }
    } finally {
      setBusy(btn, false);
      if (section === 'whatsapp') renderWhatsApp();
    }
  });

  const queueAction = async (btn, id, action) => {
    setBusy(btn, true, action === 'retry' ? 'Retry…' : 'Cancel…');
    try {
      await api(`/api/owner/whatsapp/queue/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: {} });
      toastOk(action === 'retry' ? 'Reminder dobara queue mein gaya ✓' : 'Reminder cancel ho gaya ✓');
      whatsappState = null;
      await loadWhatsAppCentre();
    } catch (err) {
      toastErr('Ye action abhi nahi hua: ' + err.message + ' — one-tap WhatsApp button use kar sakte ho.');
    } finally {
      setBusy(btn, false);
      if (section === 'whatsapp') renderWhatsApp();
    }
  };
  $$('[data-wa-retry]').forEach((b) => b.addEventListener('click', () => queueAction(b, b.dataset.waRetry, 'retry')));
  $$('[data-wa-cancel]').forEach((b) => b.addEventListener('click', () => queueAction(b, b.dataset.waCancel, 'cancel')));
  $$('[data-wa-api-centre]').forEach((b) => b.addEventListener('click', async () => {
    const s = workspace.students.find((x) => x.studentId === b.dataset.waApiCentre);
    const msgEl = $('#waApiMsg');
    setBusy(b, true, 'Bhej raha hai…');
    try {
      const data = await api('/api/owner/whatsapp/reminders', {
        method: 'POST', body: { studentId: s.studentId, message: reminderText(s) },
      });
      msgEl.textContent = data.message || `WhatsApp API reminder queued for ${s.name}.`;
      toastOk(msgEl.textContent);
      whatsappState = null;
      await loadWhatsAppCentre();
      if (section === 'whatsapp') renderWhatsApp();
    } catch (err) {
      msgEl.textContent = `Auto WhatsApp abhi nahi jayega: WhatsApp Business API connected nahi hai. One-tap wala green button use karo. (${err.message})`;
      toastErr('WhatsApp Business API connected nahi hai — one-tap button use karo.');
      setBusy(b, false);
    }
  }));
}

/* ---------- finance ---------- */
function financeForMonth(month) {
  const payments = workspace.payments.filter((p) => monthOf(p.date) === month);
  const recognized = payments.filter((p) => ['fee', 'admission', 'late-fee'].includes(p.type)).reduce((s, p) => s + p.amount, 0);
  const advance = payments.filter((p) => p.type === 'advance').reduce((s, p) => s + p.amount, 0);
  const deposits = payments.filter((p) => p.type === 'security-deposit').reduce((s, p) => s + p.amount, 0);
  const otherIncome = workspace.incomeEntries.filter((e) => monthOf(e.date) === month).reduce((s, e) => s + e.amount, 0);
  const expenses = workspace.expenses.filter((e) => monthOf(e.date) === month).reduce((s, e) => s + e.amount, 0);
  const cashIn = recognized + advance + deposits + otherIncome;
  return { recognized, advance, deposits, otherIncome, expenses, cashIn, cashFlow: cashIn - expenses,
    unpaid: activeStudents().reduce((s, x) => s + dueOf(x), 0) };
}
function categoryTotals(entries, month) {
  const map = new Map();
  entries.filter((e) => !month || monthOf(e.date) === month)
    .forEach((e) => map.set(e.category || 'Other', (map.get(e.category || 'Other') || 0) + num(e.amount)));
  return [...map.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}
function renderFinance() {
  const f = financeForMonth(financeMonth);
  const monthly = monthlyFinance(12);
  const yearlyMap = new Map();
  monthlyFinance(36).forEach((m) => {
    const y = String(m.month).slice(0, 4);
    if (!yearlyMap.has(y)) yearlyMap.set(y, { year: y, income: 0, expense: 0 });
    yearlyMap.get(y).income += m.income; yearlyMap.get(y).expense += m.expense;
  });
  const yearly = [...yearlyMap.values()].filter((y) => y.year);
  const incomeRows = [...workspace.incomeEntries].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const expenseRows = [...workspace.expenses].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const entryTable = (entries, kind) => entries.length ? tableWrap(`<table><tr><th>Date</th><th>Title</th><th>Category</th><th>Amount</th><th>Actions</th></tr>
    ${entries.map((e) => `<tr><td>${esc(e.date || '—')}</td><td>${esc(e.title)}${e.note ? `<div class="muted">${esc(e.note)}</div>` : ''}</td>
      <td>${esc(e.category)}</td><td>${money(e.amount)}</td>
      <td><div class="actions">
        <button type="button" class="small-btn" data-edit-entry="${kind}:${esc(e.id)}">Edit</button>
        <button type="button" class="danger-btn" data-delete-entry="${kind}:${esc(e.id)}">Delete</button>
      </div></td></tr>`).join('')}</table>`)
    : `<p class="muted">No ${kind} entries yet.</p>`;
  $('#dashboardContent').innerHTML = `
    <h2>📈 Finance</h2>
    <div class="toolbar">
      <label>Month <input id="financeMonth" type="month" value="${esc(financeMonth)}"></label>
      <button type="button" class="small-btn" id="addIncomeBtn">+ Add Income</button>
      <button type="button" class="small-btn" id="addExpenseBtn">+ Add Expense</button>
      <button type="button" class="small-btn" id="financeExportBtn">⬇ Export Month CSV</button>
      <button type="button" class="small-btn" id="financePrintBtn">🖨 Print / PDF Report</button>
    </div>
    <div class="kpis">
      ${kpiCard('Recognized Fee Income', money(f.recognized), esc(financeMonth))}
      ${kpiCard('Advance Collected', money(f.advance), 'not yet earned')}
      ${kpiCard('Deposits Collected', money(f.deposits), 'refundable liability')}
      ${kpiCard('Other Income', money(f.otherIncome))}
      ${kpiCard('Unpaid Fees (all)', money(f.unpaid))}
      ${kpiCard('Expenses', money(f.expenses), esc(financeMonth))}
      ${kpiCard('Cash In', money(f.cashIn))}
      ${kpiCard('Cash Flow', money(f.cashFlow), 'cash in − expenses')}
    </div>
    <div class="card"><h3>Monthly Income vs Expenses (12 months)</h3>
      ${groupedBarChart(monthly.map((m) => m.month), monthly.map((m) => m.income), monthly.map((m) => m.expense), 'Income', 'Expenses')}
      ${tableWrap(`<table><tr><th>Month</th><th>Income</th><th>Expenses</th><th>Profit</th></tr>
        ${monthly.map((m) => `<tr><td>${esc(m.month)}</td><td>${money(m.income)}</td><td>${money(m.expense)}</td><td>${money(m.profit)}</td></tr>`).join('')}</table>`)}
    </div>
    <div class="card"><h3>Yearly Summary</h3>
      ${yearly.length ? groupedBarChart(yearly.map((y) => y.year), yearly.map((y) => y.income), yearly.map((y) => y.expense), 'Income', 'Expenses')
        : '<p class="muted">No yearly data yet.</p>'}
    </div>
    <div class="grid2">
      <div class="card flush"><h3>Income by Category (${esc(financeMonth)})</h3>
        ${barChart(categoryTotals(workspace.incomeEntries, financeMonth).map((d) => ({ ...d, color: '#16a34a' })), { money: true, title: 'Income by category' })}</div>
      <div class="card flush"><h3>Expenses by Category (${esc(financeMonth)})</h3>
        ${barChart(categoryTotals(workspace.expenses, financeMonth).map((d) => ({ ...d, color: '#dc2626' })), { money: true, title: 'Expenses by category' })}</div>
    </div>
    <div class="card"><h3>Income Entries</h3>${entryTable(incomeRows, 'income')}</div>
    <div class="card"><h3>Expense Entries</h3>${entryTable(expenseRows, 'expense')}</div>`;
  $('#financeMonth').addEventListener('change', (e) => { financeMonth = e.target.value || thisMonth(); renderFinance(); });
  const entryModal = (kind, entry) => {
    const isIncome = kind === 'income';
    const cats = isIncome ? INCOME_CATS : EXPENSE_CATS;
    const e = entry || { title: '', category: cats[0], amount: '', date: today(), note: '' };
    openModal(`${entry ? 'Edit' : 'Add'} ${isIncome ? 'Income' : 'Expense'}`, `
      <label><span>Title</span><input name="title" required value="${esc(e.title)}" placeholder="${isIncome ? 'e.g. Admission fees' : 'e.g. Monthly rent'}"></label>
      <div class="grid2">
        <label><span>Category</span><input name="category" list="catList" required value="${esc(e.category)}"></label>
        <label><span>Amount (${esc(cur())})</span><input name="amount" type="number" min="0" required value="${esc(e.amount)}"></label>
        <label><span>Date</span><input name="date" type="date" value="${esc(e.date || today())}"></label>
        <label><span>Note</span><input name="note" value="${esc(e.note || '')}"></label>
      </div>
      <datalist id="catList">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
    `, async (fd) => {
      const record = { id: entry ? entry.id : uid(isIncome ? 'inc' : 'exp'), title: fd.get('title'),
        category: fd.get('category'), amount: num(fd.get('amount')), date: fd.get('date'), note: fd.get('note') };
      const list = isIncome ? workspace.incomeEntries : workspace.expenses;
      if (entry) {
        const idx = list.findIndex((x) => x.id === entry.id);
        if (idx >= 0) list[idx] = record;
      } else list.push(record);
      await saveWorkspace((isIncome ? 'Income' : 'Expense') + ' saved ✓');
      renderDashboard(); return true;
    });
  };
  $('#addIncomeBtn').addEventListener('click', () => entryModal('income', null));
  $('#addExpenseBtn').addEventListener('click', () => entryModal('expense', null));
  $$('[data-edit-entry]').forEach((b) => b.addEventListener('click', () => {
    const [kind, id] = b.dataset.editEntry.split(':');
    const list = kind === 'income' ? workspace.incomeEntries : workspace.expenses;
    entryModal(kind, list.find((x) => x.id === id));
  }));
  $$('[data-delete-entry]').forEach((b) => b.addEventListener('click', async () => {
    const [kind, id] = b.dataset.deleteEntry.split(':');
    if (!confirm('Delete this entry?')) return;
    if (kind === 'income') workspace.incomeEntries = workspace.incomeEntries.filter((x) => x.id !== id);
    else workspace.expenses = workspace.expenses.filter((x) => x.id !== id);
    await saveWorkspace('Entry deleted ✓'); renderDashboard();
  }));
  $('#financeExportBtn').addEventListener('click', () => {
    const lines = [['Type', 'Date', 'Title/Student', 'Category/Type', 'Amount', 'Method/Note'],
      ...workspace.payments.filter((p) => monthOf(p.date) === financeMonth)
        .map((p) => ['Payment', p.date, p.studentName, p.type, p.amount, p.method]),
      ...workspace.incomeEntries.filter((e) => monthOf(e.date) === financeMonth)
        .map((e) => ['Income', e.date, e.title, e.category, e.amount, e.note]),
      ...workspace.expenses.filter((e) => monthOf(e.date) === financeMonth)
        .map((e) => ['Expense', e.date, e.title, e.category, -e.amount, e.note])];
    download(`finance-${financeMonth}.csv`,
      lines.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
    toastOk('Finance CSV downloaded ✓');
  });
  $('#financePrintBtn').addEventListener('click', () => {
    printHtml(`<h1>${esc(workspace.settings.libraryName)} — Finance Report ${esc(financeMonth)}</h1>
      <table><tr><th>Item</th><th>Amount</th></tr>
      <tr><td>Recognized fee income</td><td>${money(f.recognized)}</td></tr>
      <tr><td>Advance collected</td><td>${money(f.advance)}</td></tr>
      <tr><td>Deposits collected</td><td>${money(f.deposits)}</td></tr>
      <tr><td>Other income</td><td>${money(f.otherIncome)}</td></tr>
      <tr><td>Unpaid fees</td><td>${money(f.unpaid)}</td></tr>
      <tr><td>Expenses</td><td>${money(f.expenses)}</td></tr>
      <tr><td><strong>Cash flow</strong></td><td><strong>${money(f.cashFlow)}</strong></td></tr></table>
      <h2>Monthly</h2><table><tr><th>Month</th><th>Income</th><th>Expenses</th><th>Profit</th></tr>
      ${monthly.map((m) => `<tr><td>${esc(m.month)}</td><td>${money(m.income)}</td><td>${money(m.expense)}</td><td>${money(m.profit)}</td></tr>`).join('')}</table>`);
  });
}

/* ---------- pro-rata ---------- */
function proRataCalc(fee, from, to, holidays, rounding, billingDays) {
  if (!from || !to || to < from) return null;
  const totalDays = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const holidaySet = new Set(holidays || []);
  let holidayCount = 0;
  for (let d = Date.parse(from); d <= Date.parse(to); d += 86400000) {
    if (holidaySet.has(new Date(d).toISOString().slice(0, 10))) holidayCount += 1;
  }
  const billableDays = Math.max(0, totalDays - holidayCount);
  const daysInMonth = billingDays > 0 ? billingDays
    : new Date(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0).getDate();
  const perDay = fee / daysInMonth;
  const raw = perDay * billableDays;
  const amount = rounding === 'up' ? Math.ceil(raw) : rounding === 'down' ? Math.floor(raw)
    : rounding === 'none' ? Math.round(raw * 100) / 100 : Math.round(raw);
  return { totalDays, holidayCount, billableDays, daysInMonth, perDay, raw, amount };
}
function renderCalculator() {
  const pr = workspace.settings.proRata;
  const monthStart = today().slice(0, 8) + '01';
  $('#dashboardContent').innerHTML = `
    <h2>🧮 Pro-Rata Calculator</h2>
    <div class="card">
      <p class="muted">Student beech month mein join/leave kare to sirf billable dinon ki fees — holidays excluded, rounding configurable.</p>
      <div class="grid3">
        <label><span>Monthly Fee (${esc(cur())})</span><input id="calcFee" type="number" min="0" value="1000"></label>
        <label><span>From Date</span><input id="calcFrom" type="date" value="${monthStart}"></label>
        <label><span>To Date</span><input id="calcTo" type="date" value="${today()}"></label>
        <label><span>Billing Days in Month (0 = calendar)</span><input id="calcBillingDays" type="number" min="0" max="31" value="${num(pr.billingDays) || 0}"></label>
        <label><span>Rounding</span><select id="calcRounding">
          <option value="nearest" ${pr.rounding === 'nearest' ? 'selected' : ''}>Nearest rupee</option>
          <option value="up" ${pr.rounding === 'up' ? 'selected' : ''}>Round up</option>
          <option value="down" ${pr.rounding === 'down' ? 'selected' : ''}>Round down</option>
          <option value="none" ${pr.rounding === 'none' ? 'selected' : ''}>Exact (paise)</option>
        </select></label>
      </div>
      <div id="calcBreakdown" aria-live="polite"></div>
      <div class="toolbar"><button type="button" class="small-btn" id="calcSaveSettings">Save Rounding/Billing Days as Default</button></div>
    </div>
    <div class="card"><h3>Library Holidays (excluded from pro-rata)</h3>
      <div class="toolbar">
        <input id="holidayDate" type="date" aria-label="Holiday date">
        <button type="button" class="small-btn" id="addHolidayBtn">+ Add Holiday</button>
      </div>
      <div id="holidayList">${pr.holidays.length ? pr.holidays.map((h) =>
        `<span class="badge">${esc(h)} <button type="button" class="link-btn" data-remove-holiday="${esc(h)}" aria-label="Remove holiday ${esc(h)}">✕</button></span>`).join(' ')
        : '<span class="muted">No holidays configured.</span>'}</div>
    </div>`;
  const update = () => {
    const result = proRataCalc(num($('#calcFee').value), $('#calcFrom').value, $('#calcTo').value,
      workspace.settings.proRata.holidays, $('#calcRounding').value, num($('#calcBillingDays').value));
    $('#calcBreakdown').innerHTML = result ? `
      <h3>Pro-rata amount: ${money(result.amount)}</h3>
      ${tableWrap(`<table><tr><th>Breakdown</th><th>Value</th></tr>
        <tr><td>Total days in range</td><td>${result.totalDays}</td></tr>
        <tr><td>Holidays excluded</td><td>${result.holidayCount}</td></tr>
        <tr><td>Billable days</td><td>${result.billableDays}</td></tr>
        <tr><td>Billing days in month</td><td>${result.daysInMonth}</td></tr>
        <tr><td>Per-day rate</td><td>${cur()}${result.perDay.toFixed(2)}</td></tr>
        <tr><td>Exact amount before rounding</td><td>${cur()}${result.raw.toFixed(2)}</td></tr>
        <tr><td><strong>Payable (rounded)</strong></td><td><strong>${money(result.amount)}</strong></td></tr>
      </table>`)}`
      : '<p class="error">Select a valid date range (To date must be on/after From date).</p>';
  };
  ['calcFee', 'calcFrom', 'calcTo', 'calcBillingDays', 'calcRounding'].forEach((id) =>
    $('#' + id).addEventListener('input', update));
  update();
  $('#calcSaveSettings').addEventListener('click', async () => {
    workspace.settings.proRata.rounding = $('#calcRounding').value;
    workspace.settings.proRata.billingDays = num($('#calcBillingDays').value);
    await saveWorkspace('Pro-rata defaults saved ✓');
  });
  $('#addHolidayBtn').addEventListener('click', async () => {
    const value = $('#holidayDate').value;
    if (!value) { toastErr('Pick a holiday date first.'); return; }
    if (!workspace.settings.proRata.holidays.includes(value)) {
      workspace.settings.proRata.holidays.push(value);
      workspace.settings.proRata.holidays.sort();
    }
    await saveWorkspace('Holiday added ✓'); renderCalculator();
  });
  $$('[data-remove-holiday]').forEach((b) => b.addEventListener('click', async () => {
    workspace.settings.proRata.holidays = workspace.settings.proRata.holidays.filter((h) => h !== b.dataset.removeHoliday);
    await saveWorkspace('Holiday removed ✓'); renderCalculator();
  }));
}

/* ---------- broadcast ---------- */
function broadcastTargets(audience, shiftName) {
  const students = activeStudents();
  if (audience === 'due') return students.filter((s) => dueOf(s) > 0);
  if (audience === 'paid') return students.filter((s) => dueOf(s) === 0);
  if (audience === 'boy') return students.filter((s) => genderOf(s) === 'boy');
  if (audience === 'girl') return students.filter((s) => genderOf(s) === 'girl');
  if (audience === 'shift') return students.filter((s) => s.shift === shiftName);
  return students;
}
function renderBroadcast() {
  const wa = integrationState('whatsapp');
  const templates = workspace.whatsapp.templates || [];
  const log = [...workspace.broadcasts].reverse();
  $('#dashboardContent').innerHTML = `
    <h2>📣 Broadcast Message</h2>
    <div class="card">
      <div class="grid3">
        <label><span>Audience</span><select id="bcAudience">
          <option value="all">All Active Students</option>
          <option value="due">Fees Due Only</option>
          <option value="paid">Paid Only</option>
          <option value="boy">♂ Boys Only (Red)</option>
          <option value="girl">♀ Girls Only (Blue)</option>
          <option value="shift">One Shift</option>
        </select></label>
        <label><span>Shift (if audience = One Shift)</span><select id="bcShift">
          ${workspace.shifts.map((sh) => `<option>${esc(sh.name)}</option>`).join('')}</select></label>
        <label><span>Message Type</span><select id="bcType">
          <option value="announcement">Announcement</option><option value="fee">Fee Reminder</option>
          <option value="holiday">Holiday</option><option value="emergency">Emergency</option>
          <option value="event">Event</option></select></label>
      </div>
      ${templates.length ? `<label><span>Use Saved Template</span><select id="bcTemplate">
        <option value="">— Choose template —</option>
        ${templates.map((t, i) => `<option value="${i}">${esc(t.name || t.type || ('Template ' + (i + 1)))}</option>`).join('')}
      </select></label>` : ''}
      <label><span>Message</span><textarea id="bcMessage" rows="3" placeholder="Kal library band rahegi…"></textarea></label>
      <p id="bcAudienceCount" class="muted" aria-live="polite"></p>
      <div class="toolbar">
        <button type="button" class="primary flush" id="bcSend">Save Broadcast &amp; Generate WhatsApp Links</button>
        <button type="button" class="small-btn" id="bcSaveTemplate">Save Message as Template</button>
      </div>
      <p class="muted">Saved broadcasts appear in the Student Portal (in-app). WhatsApp links open wa.me chats one by one.
        Automatic bulk sending: <span class="badge ${wa.configured ? 'paid' : 'pending'}">WhatsApp Business API — ${esc(wa.label)}</span></p>
      <div id="bcLinks"></div>
    </div>
    <div class="card"><h3>Broadcast History</h3>
      ${log.length ? tableWrap(`<table><tr><th>Date</th><th>Type</th><th>Audience</th><th>Recipients</th><th>Message</th></tr>
        ${log.map((b) => `<tr><td>${esc(String(b.date).slice(0, 10))}</td><td>${esc(b.type)}</td><td>${esc(b.audience)}</td>
          <td>${(b.recipientIds || []).length}</td><td>${esc(b.message)}</td></tr>`).join('')}</table>`)
        : '<p class="muted">No broadcasts yet.</p>'}
    </div>
    <div class="card"><h3>WhatsApp Templates</h3>
      ${templates.length ? templates.map((t, i) => `<div class="notif-item"><strong>${esc(t.name || t.type || 'Template')}</strong>
        <p>${esc(t.body || t.message || '')}</p>
        <button type="button" class="danger-btn" data-delete-template="${i}">Delete Template</button></div>`).join('')
        : '<p class="muted">No templates yet. Write a message above and tap “Save Message as Template”. Use {name}, {amount}, {library}, {dueDate} in a fee template.</p>'}
    </div>`;
  const updateCount = () => {
    const targets = broadcastTargets($('#bcAudience').value, $('#bcShift').value);
    $('#bcAudienceCount').textContent = `${targets.length} student(s) in this audience (${targets.filter((s) => s.whatsappConsent && s.phone).length} with WhatsApp consent + number).`;
  };
  ['bcAudience', 'bcShift'].forEach((id) => $('#' + id).addEventListener('change', updateCount));
  updateCount();
  const templateSelect = $('#bcTemplate');
  if (templateSelect) templateSelect.addEventListener('change', () => {
    const t = templates[Number(templateSelect.value)];
    if (t) $('#bcMessage').value = t.body || t.message || '';
  });
  $('#bcSaveTemplate').addEventListener('click', async () => {
    const message = $('#bcMessage').value.trim();
    if (!message) { toastErr('Message likho pehle.'); return; }
    workspace.whatsapp.templates.push({ id: uid('tpl'), name: $('#bcType').value + ' template', type: $('#bcType').value, body: message });
    await saveWorkspace('Template saved ✓'); renderBroadcast();
  });
  $$('[data-delete-template]').forEach((b) => b.addEventListener('click', async () => {
    workspace.whatsapp.templates.splice(Number(b.dataset.deleteTemplate), 1);
    await saveWorkspace('Template deleted ✓'); renderBroadcast();
  }));
  $('#bcSend').addEventListener('click', async () => {
    const message = $('#bcMessage').value.trim();
    const audience = $('#bcAudience').value;
    const type = $('#bcType').value;
    if (!message) { toastErr('Message likho pehle.'); return; }
    const targets = broadcastTargets(audience, $('#bcShift').value);
    workspace.broadcasts.push({
      id: uid('bc'), message, audience: audience === 'shift' ? 'shift:' + $('#bcShift').value : audience,
      type, date: new Date().toISOString(), recipientIds: targets.map((s) => s.studentId),
    });
    targets.forEach((s) => {
      workspace.notifications.push({
        id: uid('notif'), title: '📣 ' + type, message, date: new Date().toISOString(),
        read: false, type: 'broadcast', studentId: s.studentId,
      });
    });
    const ok = await saveWorkspace('Broadcast saved — visible in Student Portal ✓');
    if (!ok) return;
    const waTargets = targets.filter((s) => s.whatsappConsent && s.phone);
    $('#bcLinks').innerHTML = waTargets.length
      ? `<h4>WhatsApp Links (${waTargets.length}) — tap each student to send</h4>` + waTargets.map((s) =>
        `<p>${waAnchor(s.phone, message, `💬 WhatsApp: ${esc(s.name)} (${esc(s.studentId)}) — ${genderOf(s) === 'boy' ? '♂ Boy Red' : genderOf(s) === 'girl' ? '♀ Girl Blue' : ''}`)}</p>`).join('')
      : '<p class="muted">Is audience mein WhatsApp consent wala koi student nahi hai. In-app broadcast still saved.</p>';
  });
}

/* ---------- chat / complaints (owner) ---------- */
function renderChat() {
  const conversations = [...workspace.conversations].sort((a, b) => {
    const last = (c) => String((c.messages[c.messages.length - 1] || {}).createdAt || '');
    return last(b).localeCompare(last(a));
  });
  if (!selectedConversationId && conversations.length) selectedConversationId = conversations[0].id;
  const selected = conversations.find((c) => c.id === selectedConversationId) || null;
  const studentName = (c) => {
    const s = workspace.students.find((x) => x.studentId === c.studentId);
    return c.studentName || (s ? s.name : c.studentId || 'Student');
  };
  $('#dashboardContent').innerHTML = `
    <h2>💬 Chat / Complaints ${unreadChatCount() ? `<span class="badge due">${unreadChatCount()} unread</span>` : ''}</h2>
    <div class="toolbar"><button type="button" class="small-btn" id="newConversationBtn">+ New Message to Student</button></div>
    <div class="grid2">
      <div class="card flush"><h3>Conversations</h3>
        <div class="chat-list">${conversations.length ? conversations.map((c) => {
          const unread = c.messages.filter((m) => m.sender === 'student' && !m.read).length;
          const lastMsg = c.messages[c.messages.length - 1] || {};
          return `<button type="button" class="chat-item ${unread ? 'unread' : ''}" data-open-conversation="${esc(c.id)}">
            <strong>${esc(c.subject)}</strong>
            <span class="badge ${c.status === 'resolved' ? 'resolved' : 'open'}">${esc(c.status)}</span>
            ${unread ? `<span class="badge due">${unread} unread</span>` : ''}
            <div>${esc(studentName(c))} (${esc(c.studentId)}) · ${esc(c.category)}</div>
            <div class="muted">${esc(String(lastMsg.body || '').slice(0, 90))}</div>
          </button>`;
        }).join('') : '<p class="muted">No student messages yet. Students can message from their portal.</p>'}
        </div>
      </div>
      <div class="card flush" id="conversationDetail">
        ${selected ? `
          <h3>${esc(selected.subject)}</h3>
          <p class="muted">${esc(studentName(selected))} (${esc(selected.studentId)}) · ${esc(selected.category)} ·
            <span class="badge ${selected.status === 'resolved' ? 'resolved' : 'open'}">${esc(selected.status)}</span></p>
          <div class="thread">${selected.messages.map((m) => {
            const mine = ['owner', 'admin', 'library'].includes(String(m.sender || '').toLowerCase());
            return `<div class="bubble ${mine ? 'mine' : ''}">${esc(m.body)}
              <div class="meta">${esc(m.sender)} · ${esc(String(m.createdAt || '').slice(0, 16).replace('T', ' '))}</div></div>`;
          }).join('') || '<p class="muted">No messages yet.</p>'}</div>
          <form id="replyForm">
            <label><span>Reply</span><textarea name="body" rows="3" required placeholder="Reply likho…"></textarea></label>
            <div class="toolbar">
              <button type="submit" class="primary flush">Send Reply</button>
              ${selected.status !== 'resolved'
                ? '<button type="button" class="small-btn" id="resolveConversationBtn">✓ Mark Resolved</button>'
                : '<button type="button" class="small-btn" id="reopenConversationBtn">Reopen</button>'}
            </div>
            <p id="replyMsg" role="status"></p>
          </form>`
        : '<p class="muted">Select a conversation to read and reply.</p>'}
      </div>
    </div>`;
  $$('[data-open-conversation]').forEach((b) => b.addEventListener('click', async () => {
    selectedConversationId = b.dataset.openConversation;
    const conv = workspace.conversations.find((c) => c.id === selectedConversationId);
    if (conv && conv.messages.some((m) => m.sender === 'student' && !m.read)) {
      conv.messages.forEach((m) => { if (m.sender === 'student') m.read = true; });
      await saveWorkspace();
    }
    renderDashboard();
  }));
  $('#newConversationBtn').addEventListener('click', () => {
    openModal('New Message to Student', `
      <label><span>Student</span><select name="studentId" required>
        ${activeStudents().map((s) => `<option value="${esc(s.studentId)}">${esc(s.name)} (${esc(s.studentId)})</option>`).join('')}
      </select></label>
      <div class="grid2">
        <label><span>Subject</span><input name="subject" required maxlength="160"></label>
        <label><span>Category</span><select name="category">
          <option value="general">General</option><option value="fee">Fee</option>
          <option value="seat">Seat</option><option value="announcement">Announcement</option></select></label>
      </div>
      <label><span>Message</span><textarea name="body" rows="3" required></textarea></label>
    `, async (fd) => {
      const student = workspace.students.find((s) => s.studentId === fd.get('studentId'));
      const conv = {
        id: uid('conv'), studentId: fd.get('studentId'), studentName: student ? student.name : '',
        subject: fd.get('subject'), category: fd.get('category'), status: 'open',
        messages: [{ sender: 'owner', body: fd.get('body'), createdAt: new Date().toISOString(), read: true }],
      };
      workspace.conversations.push(conv);
      selectedConversationId = conv.id;
      await saveWorkspace('Message saved — student will see it in their portal ✓');
      renderDashboard(); return true;
    }, 'Send');
  });
  if (!selected) return;
  $('#replyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = new FormData(e.target).get('body');
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await api(`/api/owner/conversations/${encodeURIComponent(selected.id)}/reply`, { method: 'POST', body: { body, message: body } });
      selected.messages.push({ sender: 'owner', body, createdAt: new Date().toISOString(), read: true });
      selected.status = 'open';
      toastOk('Reply sent ✓');
      renderDashboard();
    } catch (err) {
      if (err.status === 404 || err.status === 501) {
        // Older backend without conversation API: persist in workspace (student portal reads it).
        selected.messages.push({ sender: 'owner', body, createdAt: new Date().toISOString(), read: true });
        selected.status = 'open';
        await saveWorkspace('Reply saved in workspace ✓');
        renderDashboard();
      } else {
        $('#replyMsg').textContent = 'Could not send reply: ' + err.message;
        toastErr(err.message);
      }
    } finally { btn.disabled = false; }
  });
  const resolveBtn = $('#resolveConversationBtn');
  if (resolveBtn) resolveBtn.addEventListener('click', async () => {
    try {
      await api(`/api/owner/conversations/${encodeURIComponent(selected.id)}/resolve`, { method: 'POST', body: {} });
    } catch (err) {
      if (err.status !== 404 && err.status !== 501) { toastErr(err.message); return; }
    }
    selected.status = 'resolved';
    await saveWorkspace('Conversation resolved ✓');
    renderDashboard();
  });
  const reopenBtn = $('#reopenConversationBtn');
  if (reopenBtn) reopenBtn.addEventListener('click', async () => {
    selected.status = 'open';
    await saveWorkspace('Conversation reopened ✓');
    renderDashboard();
  });
}

/* ---------- insights (from real data only) ---------- */
function renderInsights() {
  const k = computeKpis();
  const reminders = feeReminders();
  const overdue = reminders.filter((s) => s.overdue);
  const dueSoon = reminders.filter((s) => s.dueSoon && !s.overdue);
  const monthly = monthlyFinance(6);
  const last = monthly[monthly.length - 1] || { income: 0, expense: 0 };
  const prev = monthly[monthly.length - 2] || { income: 0, expense: 0 };
  const incomeChange = prev.income ? Math.round(((last.income - prev.income) / prev.income) * 100) : null;
  const att = workspace.attendance;
  const attRate = att.length ? Math.round(att.filter((a) => a.status === 'present').length / att.length * 100) : null;
  const shiftCounts = workspace.shifts.map((sh) => ({
    label: sh.name, value: activeStudents().filter((s) => s.shift === sh.name).length, color: '#2563eb',
  }));
  const topExpense = categoryTotals(workspace.expenses, '')[0];
  const collectionRate = (k.collected + k.due) ? Math.round(k.collected / (k.collected + k.due) * 100) : null;
  const serverInsights = (serverAnalytics && Array.isArray(serverAnalytics.insights)) ? serverAnalytics.insights : [];
  const insights = [
    ...serverInsights.map((i) => (typeof i === 'string' ? i : (i.text || i.message || i.title || ''))).filter(Boolean),
    k.capacity ? `Seat occupancy is ${k.occupancyPct}% (${k.occupied}/${k.capacity}). ${k.occupancyPct >= 85 ? 'Almost full — consider adding seats or a waitlist.' : k.occupancyPct < 50 ? 'Many seats are free — a broadcast offer could fill them.' : 'Healthy occupancy.'}` : '',
    overdue.length ? `${overdue.length} student(s) are overdue on fees totalling ${money(overdue.reduce((s, x) => s + x.dueAmount, 0))}. Send WhatsApp reminders from Fees.` : 'No overdue fees right now. 🎉',
    dueSoon.length ? `${dueSoon.length} fee(s) are due within 3 days (${money(dueSoon.reduce((s, x) => s + x.dueAmount, 0))}).` : '',
    collectionRate !== null ? `Fee collection rate is about ${collectionRate}% of billed fees.` : '',
    incomeChange !== null ? `Income this month is ${incomeChange >= 0 ? 'up' : 'down'} ${Math.abs(incomeChange)}% vs last month (${money(last.income)} vs ${money(prev.income)}).` : '',
    attRate !== null ? `Overall attendance rate is ${attRate}% across ${att.length} marked day(s).` : 'Mark attendance daily to unlock attendance insights.',
    topExpense ? `Biggest expense category: ${topExpense.label} (${money(topExpense.value)} all time).` : '',
    `Students: ${k.boys} ♂ boys (red seats), ${k.girls} ♀ girls (blue seats), ${k.activeStudents} active total.`,
    k.advance ? `${money(k.advance)} is held as advance fees and ${money(k.deposits)} as refundable security deposits — keep this aside from profit.` : '',
  ].filter(Boolean);
  $('#dashboardContent').innerHTML = `
    <h2>💡 Insights <span class="muted">(from your real data — no demo numbers)</span></h2>
    ${insights.map((text) => `<div class="card insight"><p class="flush">${esc(text)}</p></div>`).join('')}
    <div class="grid2">
      <div class="card flush"><h3>Students by Shift</h3>${barChart(shiftCounts, { title: 'Students by shift' })}</div>
      <div class="card flush"><h3>Income — Last 6 Months</h3>
        ${barChart(monthly.map((m) => ({ label: m.month, value: m.income, color: '#16a34a' })), { money: true, title: 'Monthly income' })}</div>
    </div>`;
}

/* ---------- notifications centre ---------- */
function renderNotifications() {
  const wsNotifs = [...workspace.notifications].reverse();
  const apiNotifs = [...ownerNotifications].reverse();
  const adminNotifs = (ownerNotices && ownerNotices.notifications) || [];
  const item = (n, source) => `<div class="notif-item ${n.read || n.readAt ? '' : 'unread'}">
      <strong>${esc(n.title || (source === 'admin' ? '🔔 Admin Notification' : 'Notification'))}</strong>
      ${n.read || n.readAt ? '<span class="badge free">read</span>' : '<span class="badge due">new</span>'}
      <p>${esc(n.message || '')}</p>
      <span class="muted">${esc(String(n.date || n.createdAt || '').slice(0, 16).replace('T', ' '))}${n.month ? ' · ' + esc(n.month) : ''}</span>
    </div>`;
  $('#dashboardContent').innerHTML = `
    <h2>🔔 Notifications Centre</h2>
    <div class="toolbar">
      <button type="button" class="small-btn" id="markAllReadBtn">✓ Mark All as Read</button>
      <button type="button" class="small-btn" id="refreshNotifsBtn">↻ Refresh</button>
    </div>
    ${ownerNotices && ownerNotices.feeDue ? `<div class="owner-notice"><h3>Monthly Platform Fee Due</h3>
      <p><strong>₹${esc(ownerNotices.monthlyFee)}</strong> for ${esc(ownerNotices.currentMonth)} — please pay the admin.</p></div>` : ''}
    <div class="card"><h3>From Admin</h3>
      ${adminNotifs.length ? adminNotifs.map((n) => item(n, 'admin')).join('') : '<p class="muted">No admin notifications.</p>'}
    </div>
    <div class="card"><h3>Library Notifications</h3>
      ${apiNotifs.length ? apiNotifs.map((n) => item(n, 'api')).join('') : ''}
      ${wsNotifs.length ? wsNotifs.map((n) => item(n, 'workspace')).join('') : ''}
      ${!apiNotifs.length && !wsNotifs.length ? '<p class="muted">No notifications yet. Broadcasts and system events will appear here.</p>' : ''}
    </div>`;
  $('#refreshNotifsBtn').addEventListener('click', async () => {
    await loadOwnerNotices(); toastOk('Notifications refreshed ✓'); renderDashboard();
  });
  $('#markAllReadBtn').addEventListener('click', async () => {
    workspace.notifications.forEach((n) => { n.read = true; });
    await Promise.allSettled([
      api('/api/owner/notifications/read', { method: 'POST', body: {} }),
      api('/api/owner/notices/read', { method: 'POST', body: {} }),
      saveWorkspace(),
    ]);
    await loadOwnerNotices();
    toastOk('All notifications marked as read ✓');
    renderDashboard();
  });
}

/* ---------- receipts ---------- */
function receiptHtml(p) {
  const s = workspace.settings;
  return `<div class="receipt">
    ${s.logoUrl ? `<img class="logo-img" src="${esc(s.logoUrl)}" alt="Library logo">` : ''}
    <h3>${esc(s.libraryName)}</h3>
    ${s.address ? `<p class="muted">📍 ${esc(s.address)}</p>` : ''}
    ${s.contact ? `<p class="muted">📞 ${esc(s.contact)}</p>` : ''}
    <p class="muted">Fee Receipt · ${esc(p.receiptNo)}</p>
    <p>Received from: <strong>${esc(p.studentName)}</strong> (${esc(p.studentId)})</p>
    <p>Amount: <strong>${money(p.amount)}</strong> (${esc(p.type || 'fee')}) via ${esc(p.method)}</p>
    <p>Date: ${esc(p.date)} · Status: ${esc(p.status || 'completed')}</p>
    ${p.note ? `<p>Note: ${esc(p.note)}</p>` : ''}
    <p class="muted">Owner: ${esc(s.ownerName)}</p>
    ${s.receiptText ? `<p>${esc(s.receiptText)}</p>` : ''}
  </div>`;
}
function renderReceipts() {
  const payments = [...workspace.payments].reverse();
  $('#dashboardContent').innerHTML = `
    <h2>🧾 Digital Receipts</h2>
    <div class="toolbar">
      <input id="receiptSearch" type="search" placeholder="Search receipt, student…" aria-label="Search receipts">
      <button type="button" class="small-btn" id="exportPaymentsBtn">⬇ Export Payments CSV</button>
    </div>
    <div class="card" id="receiptList">${payments.length
      ? tableWrap(`<table><tr><th>Receipt</th><th>Date</th><th>Student</th><th>Amount</th><th>Type</th><th>Method</th><th></th></tr>
        ${payments.map((p) => `<tr data-receipt-row="${esc((p.receiptNo + ' ' + p.studentName + ' ' + p.studentId).toLowerCase())}">
          <td>${esc(p.receiptNo)}</td><td>${esc(p.date)}</td>
          <td>${esc(p.studentName)} (${esc(p.studentId)})</td><td>${money(p.amount)}</td>
          <td>${esc(p.type)}</td><td>${esc(p.method)}</td>
          <td><div class="actions">
            <button type="button" class="small-btn" data-view-receipt="${esc(p.id)}">View</button>
            <button type="button" class="small-btn" data-print-receipt="${esc(p.id)}">🖨 Print</button>
          </div></td></tr>`).join('')}</table>`)
      : '<p class="muted">No payments yet. Collect a fee and a receipt will appear here.</p>'}
    </div>
    <div id="receiptArea"></div>`;
  $('#receiptSearch').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    $$('[data-receipt-row]').forEach((row) => { row.style.display = row.dataset.receiptRow.includes(q) ? '' : 'none'; });
  });
  $('#exportPaymentsBtn').addEventListener('click', () => {
    const lines = [['Receipt', 'Date', 'Student ID', 'Student', 'Amount', 'Type', 'Method', 'Status'],
      ...workspace.payments.map((p) => [p.receiptNo, p.date, p.studentId, p.studentName, p.amount, p.type, p.method, p.status])];
    download('payments.csv', lines.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
    toastOk('Payments CSV downloaded ✓');
  });
  $$('[data-view-receipt]').forEach((b) => b.addEventListener('click', () => {
    const p = workspace.payments.find((x) => x.id === b.dataset.viewReceipt);
    $('#receiptArea').innerHTML = receiptHtml(p) +
      '<p><button type="button" class="small-btn" id="receiptPrintBtn">🖨 Print Receipt</button></p>';
    $('#receiptPrintBtn').addEventListener('click', () => printHtml(receiptHtml(p)));
    $('#receiptArea').scrollIntoView({ behavior: 'smooth' });
  }));
  $$('[data-print-receipt]').forEach((b) => b.addEventListener('click', () => {
    const p = workspace.payments.find((x) => x.id === b.dataset.printReceipt);
    printHtml(receiptHtml(p));
  }));
}

/* ---------- settings / branding / backup ---------- */
function renderSettings() {
  const s = workspace.settings;
  const c = seatColors();
  $('#dashboardContent').innerHTML = `
    <h2>⚙️ Settings, Branding &amp; Data</h2>
    ${s.coverUrl ? `<img class="cover-img" src="${esc(s.coverUrl)}" alt="Library cover photo">` : ''}
    <div class="card"><h3>Library Branding &amp; Capacity</h3>
      <form id="settingsForm">
        <div class="grid2">
          <label><span>Library Name</span><input name="libraryName" required value="${esc(s.libraryName)}"></label>
          <label><span>Owner Name</span><input name="ownerName" required value="${esc(s.ownerName)}"></label>
          <label><span>Logo URL (same-site/data URL under CSP)</span><input name="logoUrl" type="url" placeholder="https://…" value="${esc(s.logoUrl || '')}"></label>
          <label><span>Cover Photo URL (same-site/data URL under CSP)</span><input name="coverUrl" type="url" placeholder="https://…" value="${esc(s.coverUrl || '')}"></label>
          <label><span>Address</span><input name="address" value="${esc(s.address || '')}"></label>
          <label><span>Contact (phone / WhatsApp)</span><input name="contact" value="${esc(s.contact || '')}"></label>
          <label><span>Timings</span><input name="timings" placeholder="e.g. 6 AM – 10 PM, all days" value="${esc(s.timings || '')}"></label>
          <label><span>Currency Symbol</span><input name="currency" maxlength="8" value="${esc(s.currency)}"></label>
          <label><span>Primary Colour</span><input name="primaryColor" type="color" value="${esc(s.primaryColor || '#1d4ed8')}"></label>
          <label><span>Secondary Colour</span><input name="secondaryColor" type="color" value="${esc(s.secondaryColor || '#06b6d4')}"></label>
          <label><span>Total Seats (syncs seat map)</span>
            <input name="totalSeats" type="number" min="1" max="1000" required value="${workspace.seatLayout.seats.length}"></label>
        </div>
        <label><span>Library Rules (shown to students)</span><textarea name="rules" rows="3">${esc(s.rules || '')}</textarea></label>
        <label><span>Receipt Footer Text</span><textarea name="receiptText" rows="2">${esc(s.receiptText || '')}</textarea></label>
        <h4>Seat Colours (labels/icons always shown too)</h4>
        <div class="grid3">
          <label><span>♂ Boy / Male (default Red)</span><input name="seatMale" type="color" value="${esc(c.male)}"></label>
          <label><span>♀ Girl / Female (default Blue)</span><input name="seatFemale" type="color" value="${esc(c.female)}"></label>
          <label><span>✓ Available (default Green)</span><input name="seatAvailable" type="color" value="${esc(c.available)}"></label>
          <label><span>◐ Reserved (default Yellow)</span><input name="seatReserved" type="color" value="${esc(c.reserved)}"></label>
          <label><span>✕ Unavailable (default Grey)</span><input name="seatUnavailable" type="color" value="${esc(c.unavailable)}"></label>
        </div>
        <p>${legendHtml()}</p>
        <button class="primary" type="submit">Save Settings</button>
      </form>
    </div>
    <div class="card"><h3>🔌 Integrations</h3>
      ${integrationsHtml()}
      <div class="toolbar">
        <button type="button" class="small-btn" id="testWhatsappBtn">Test WhatsApp Business API</button>
        <button type="button" class="small-btn" id="testRazorpayBtn">Test Razorpay</button>
      </div>
      <p id="integrationTestMsg" role="status"></p>
    </div>
    <div class="card"><h3>Change Password</h3>
      <form id="passwordForm">
        <label><span>Current Password</span><input name="currentPassword" type="password" required autocomplete="current-password"></label>
        <label><span>New Password (min 6)</span><input name="newPassword" type="password" required minlength="6" autocomplete="new-password"></label>
        <button class="primary" type="submit">Change Password</button>
      </form>
      <p id="passwordMsg" role="status"></p>
    </div>
    <div class="card"><h3>Export / Backup / Restore</h3>
      <div class="toolbar">
        <button type="button" class="small-btn" id="exportCsvBtn">⬇ Students CSV</button>
        <button type="button" class="small-btn" id="exportXlsBtn">⬇ Students Excel (.xls)</button>
        <button type="button" class="small-btn" id="exportJsonBtn">⬇ JSON Backup</button>
        <label class="small-btn flush">⬆ Restore JSON Backup
          <input id="importJson" type="file" accept="application/json" class="hidden"></label>
      </div>
      <p class="muted">Account mobile: ${esc(account ? account.mobile : '')} · Theme and language are saved on this device only; all library data is saved on the server.</p>
    </div>`;
  wireIntegrations(renderSettings);
  $('#settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const wantedSeats = Math.min(1000, Math.max(1, num(fd.get('totalSeats')) || workspace.seatLayout.seats.length));
    const seats = workspace.seatLayout.seats;
    if (wantedSeats > seats.length) {
      let next = Math.max(0, ...seats.map((x) => num(x.label)));
      while (seats.length < wantedSeats) {
        next += 1;
        seats.push({ id: uid('seat'), label: String(next), floor: '', section: '', row: '', status: 'available', order: seats.length });
      }
    } else if (wantedSeats < seats.length) {
      const removed = seats.splice(wantedSeats);
      const removedIds = new Set(removed.map((x) => x.id));
      const occupiedRemoved = workspace.students.filter((st) => st.seatId && removedIds.has(st.seatId));
      if (occupiedRemoved.length && !confirm(`${occupiedRemoved.length} student(s) sit on seats being removed and will become unassigned. Continue?`)) {
        seats.push(...removed);
        return;
      }
      workspace.students.forEach((st) => { if (st.seatId && removedIds.has(st.seatId)) { st.seat = null; st.seatId = null; } });
      seats.forEach((x, i) => { x.order = i; });
    }
    workspace.settings = {
      ...workspace.settings,
      libraryName: fd.get('libraryName'), ownerName: fd.get('ownerName'),
      logoUrl: fd.get('logoUrl'), coverUrl: fd.get('coverUrl'), address: fd.get('address'),
      contact: fd.get('contact'), timings: fd.get('timings'), rules: fd.get('rules'),
      receiptText: fd.get('receiptText'), currency: fd.get('currency') || '₹',
      primaryColor: fd.get('primaryColor'), secondaryColor: fd.get('secondaryColor'),
      totalSeats: seats.length,
      seatColors: {
        male: fd.get('seatMale'), female: fd.get('seatFemale'), available: fd.get('seatAvailable'),
        reserved: fd.get('seatReserved'), unavailable: fd.get('seatUnavailable'),
      },
    };
    applyBranding();
    await saveWorkspace('Settings saved ✓');
    renderDashboard();
  });
  const testIntegration = async (pathName, label) => {
    const msgEl = $('#integrationTestMsg');
    try {
      const data = await api(pathName, { method: 'POST', body: { test: true } });
      msgEl.textContent = data.message || `${label} responded OK.`;
      toastOk(msgEl.textContent);
    } catch (err) {
      msgEl.textContent = `${label} is not configured yet — server credentials are needed before this can work. (${err.message})`;
      toastErr(`${label} credentials needed.`);
    }
  };
  $('#testWhatsappBtn').addEventListener('click', () => testIntegration('/api/owner/whatsapp/test', 'WhatsApp Business API'));
  $('#testRazorpayBtn').addEventListener('click', () => testIntegration('/api/owner/razorpay/test', 'Razorpay'));
  $('#passwordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: fd.get('currentPassword'), newPassword: fd.get('newPassword') },
      });
      $('#passwordMsg').textContent = 'Password changed ✓';
      toastOk('Password changed ✓');
      e.target.reset();
    } catch (err) { $('#passwordMsg').textContent = err.message; toastErr(err.message); }
  });
  $('#exportCsvBtn').addEventListener('click', () => { download('students.csv', studentsCsv(), 'text/csv'); toastOk('CSV downloaded ✓'); });
  $('#exportXlsBtn').addEventListener('click', () => { download('students.xls', studentsXls(), 'application/vnd.ms-excel'); toastOk('Excel file downloaded ✓'); });
  $('#exportJsonBtn').addEventListener('click', () => {
    download('library-backup.json', JSON.stringify(workspace, null, 2), 'application/json');
    toastOk('JSON backup downloaded ✓');
  });
  $('#importJson').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || !parsed.settings) throw new Error('Not a library backup file.');
      if (!confirm('Restore this backup? Current library data will be replaced.')) return;
      workspace = normalizeWorkspace(parsed);
      applyBranding();
      await saveWorkspace('Backup restored ✓');
      renderDashboard();
    } catch (err) { toastErr('Invalid backup file: ' + err.message); }
  });
}

/* ---------- admin auth (incl. MFA) ---------- */
let adminSetupRequired = false;
let adminMfaRequired = false;
async function openAdminForm() {
  showAuthError(''); showAuthOk('');
  try {
    const status = await api('/api/admin/status');
    adminSetupRequired = Boolean(status.setupRequired);
    if (status.signedIn) { await loadAdminPanel(); return; }
  } catch { adminSetupRequired = false; }
  showAuthForm('adminForm');
  $('#adminFormTitle').textContent = adminSetupRequired ? 'Admin Setup' : 'Admin Login';
  $('#adminFormHint').textContent = adminSetupRequired
    ? 'First time only: enter the one-time setup code from the server settings and create your admin password.'
    : 'Enter your admin password to manage all libraries.';
  $('#adminSetupCodeField').classList.toggle('hidden', !adminSetupRequired);
  $('#adminConfirmField').classList.toggle('hidden', !adminSetupRequired);
  $('#adminMfaField').classList.toggle('hidden', !adminMfaRequired);
  $('#adminPasswordLabel').textContent = adminSetupRequired ? 'Create Admin Password (min 8)' : 'Admin Password';
  $('#adminSubmitBtn').textContent = adminSetupRequired ? 'Set Up Admin & Open Panel'
    : adminMfaRequired ? 'Verify Code & Open Panel' : 'Admin Login';
}
$('#adminLoginBtn').addEventListener('click', openAdminForm);
$('#adminBackBtn').addEventListener('click', () => { adminMfaRequired = false; showAuthForm('signinForm'); });
$('#adminForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; showAuthError('');
  try {
    if (adminSetupRequired) {
      if (fd.get('password') !== fd.get('confirmPassword')) throw new Error('Passwords do not match.');
      await api('/api/admin/setup', {
        method: 'POST',
        body: { setupCode: fd.get('setupCode'), password: fd.get('password'), confirmPassword: fd.get('confirmPassword') },
      });
    } else {
      const code = String(fd.get('mfaCode') || '').trim();
      const data = await api('/api/admin/signin', {
        method: 'POST',
        body: { password: fd.get('password'), mfaCode: code, code, totp: code },
      });
      if (data && data.mfaRequired) {
        adminMfaRequired = true;
        $('#adminMfaField').classList.remove('hidden');
        $('#adminSubmitBtn').textContent = 'Verify Code & Open Panel';
        showAuthOk('🔐 MFA is enabled: enter the 6-digit code from your authenticator app, then tap Verify.');
        $('#adminMfaField input').focus();
        return;
      }
    }
    adminMfaRequired = false;
    e.target.reset();
    await loadAdminPanel();
  } catch (err) {
    if ((err.data && err.data.mfaRequired) || /mfa|authenticator|totp|two.factor|2fa/i.test(err.message)) {
      adminMfaRequired = true;
      $('#adminMfaField').classList.remove('hidden');
      $('#adminSubmitBtn').textContent = 'Verify Code & Open Panel';
      showAuthError('🔐 Enter the 6-digit authenticator code (MFA) and tap Verify. ' + err.message);
      $('#adminMfaField input').focus();
    } else {
      showAuthError(err.message);
    }
  } finally { btn.disabled = false; }
});

/* ---------- admin panel ---------- */
$$('#adminNav button').forEach((b) => b.addEventListener('click', () => {
  adminSection = b.dataset.adminSection;
  renderAdmin();
}));
$('#adminRefresh').addEventListener('click', () => loadAdminPanel('Refreshed ✓').catch((err) => toastErr(err.message)));
$('#adminSignOut').addEventListener('click', async () => {
  await api('/api/admin/signout', { method: 'POST' }).catch(() => {});
  adminLibraries = []; adminOverview = null; adminSettings = null;
  adminPlans = []; adminAudit = []; adminComplaints = [];
  showView('auth'); showAuthForm('signinForm');
});
function adminMsg(message, isError) {
  const el = $('#adminMsg');
  el.textContent = message || '';
  el.className = message ? (isError ? 'error page-msg' : 'ok page-msg') : 'hidden page-msg';
  if (message) (isError ? toastErr : toastOk)(message);
}
async function loadAdminPanel(message) {
  const data = await api('/api/admin/libraries');
  adminLibraries = data.libraries || [];
  const [overview, settings, plans, audit, complaints] = await Promise.allSettled([
    api('/api/admin/overview'),
    api('/api/admin/settings'),
    api('/api/admin/plans'),
    api('/api/admin/audit'),
    api('/api/admin/complaints'),
  ]);
  adminOverview = overview.status === 'fulfilled' ? (overview.value.overview || overview.value) : null;
  adminSettings = settings.status === 'fulfilled' ? (settings.value.settings || settings.value) : null;
  adminPlans = plans.status === 'fulfilled'
    ? (plans.value.plans || (Array.isArray(plans.value) ? plans.value : []))
    : ((adminSettings && adminSettings.plans) || (adminOverview && adminOverview.plans) || []);
  adminAudit = audit.status === 'fulfilled'
    ? (audit.value.audit || audit.value.entries || audit.value.log || (Array.isArray(audit.value) ? audit.value : [])) : [];
  adminComplaints = complaints.status === 'fulfilled'
    ? (complaints.value.complaints || complaints.value.items || (Array.isArray(complaints.value) ? complaints.value : [])) : [];
  await loadIntegrations();
  showView('admin');
  adminMsg(message || '');
  renderAdmin();
}
function adminStatusBadge(l) {
  const s = l.approvalStatus || l.status || 'approved';
  const labels = {
    pending: '⏳ Pending Approval', rejected: '✕ Rejected', approved: '✓ Approved',
    suspended: '⛔ Suspended', active: '✓ Active',
  };
  return `<span class="badge ${esc(s)}">${esc(labels[s] || s)}</span>`;
}
async function adminAction(pathName, body, doneMessage, method) {
  try {
    await api(pathName, { method: method || 'POST', body: body || {} });
    await loadAdminPanel(doneMessage);
    return true;
  } catch (err) {
    adminMsg(err.message, true);
    return false;
  }
}
function renderAdmin() {
  $$('#adminNav button').forEach((b) => b.classList.toggle('active', b.dataset.adminSection === adminSection));
  const pendingCount = adminLibraries.filter((l) => l.approvalStatus === 'pending').length;
  const countEl = $('#adminPendingCount');
  countEl.textContent = pendingCount ? String(pendingCount) : '';
  countEl.classList.toggle('hidden', !pendingCount);
  const renderers = {
    overview: renderAdminOverview, pending: renderAdminPending, libraries: renderAdminLibraries,
    plans: renderAdminPlans, announcements: renderAdminAnnouncements, complaints: renderAdminComplaints,
    audit: renderAdminAudit, platform: renderAdminPlatform, integrations: renderAdminIntegrations,
    security: renderAdminSecurity,
  };
  (renderers[adminSection] || renderAdminOverview)();
}
function adminLibraryActions(l) {
  const id = esc(l.id);
  const status = l.approvalStatus || 'approved';
  return `<div class="actions">
    ${status === 'pending' || status === 'rejected'
      ? `<button type="button" class="approve-btn" data-admin-approve="${id}" data-name="${esc(l.libraryName)}">✓ Approve</button>` : ''}
    ${status === 'pending'
      ? `<button type="button" class="danger-btn" data-admin-reject="${id}" data-name="${esc(l.libraryName)}">✕ Reject</button>` : ''}
    ${status === 'approved'
      ? `<button type="button" class="danger-btn" data-admin-reject="${id}" data-name="${esc(l.libraryName)}">Block Login</button>
         <button type="button" class="danger-btn" data-admin-suspend="${id}" data-name="${esc(l.libraryName)}">⛔ Suspend</button>` : ''}
    ${status === 'suspended'
      ? `<button type="button" class="approve-btn" data-admin-reactivate="${id}" data-name="${esc(l.libraryName)}">✓ Reactivate</button>` : ''}
    <button type="button" class="danger-btn" data-admin-remove="${id}" data-name="${esc(l.libraryName)}" data-owner="${esc(l.ownerName)}">Remove</button>
  </div>`;
}
function wireAdminLibraryActions() {
  $$('[data-admin-approve]').forEach((b) => b.addEventListener('click', () =>
    adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.adminApprove)}/approve`, {},
      `Approved "${b.dataset.name}". They can sign in now.`)));
  $$('[data-admin-reject]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm(`Reject/block "${b.dataset.name}"? They will not be able to sign in. You can approve them again later.`)) return;
    adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.adminReject)}/reject`, {},
      `Rejected "${b.dataset.name}". Their login is blocked.`);
  }));
  $$('[data-admin-suspend]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm(`Suspend "${b.dataset.name}"? The owner will be blocked until you reactivate them.`)) return;
    adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.adminSuspend)}/suspend`, {},
      `Suspended "${b.dataset.name}".`);
  }));
  $$('[data-admin-reactivate]').forEach((b) => b.addEventListener('click', () =>
    adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.adminReactivate)}/reactivate`, {},
      `Reactivated "${b.dataset.name}".`)));
  $$('[data-admin-remove]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`Remove "${b.dataset.name}" (${b.dataset.owner})?\n\nTheir account, library and all students will be deleted. This cannot be undone.`)) return;
    b.disabled = true;
    await adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.adminRemove)}`, {},
      `Removed "${b.dataset.name}".`, 'DELETE');
  }));
}
function renderAdminOverview() {
  const o = adminOverview || {};
  const libs = adminLibraries;
  const byStatus = (s) => libs.filter((l) => (l.approvalStatus || 'approved') === s).length;
  const totalStudents = num(o.totalStudents ?? o.students) || libs.reduce((s, l) => s + num(l.studentCount), 0);
  const totalSeats = num(o.totalSeats ?? o.seats) || libs.reduce((s, l) => s + num(l.seatCount ?? l.totalSeats), 0);
  const expected = libs.reduce((s, l) => s + num(l.monthlyFee), 0);
  const collected = num(o.revenueCollected ?? o.collected ?? o.monthlyRevenue)
    || libs.filter((l) => l.feePaid).reduce((s, l) => s + num(l.monthlyFee), 0);
  const due = Math.max(0, expected - libs.filter((l) => l.feePaid).reduce((s, l) => s + num(l.monthlyFee), 0));
  const monthly = Array.isArray(o.monthly) ? o.monthly : (Array.isArray(o.revenueByMonth) ? o.revenueByMonth : []);
  $('#adminContent').innerHTML = `
    <h2>📊 Platform Overview</h2>
    <div class="kpis">
      ${kpiCard('Total Libraries', num(o.totalLibraries ?? o.libraries) || libs.length)}
      ${kpiCard('Pending Approvals', byStatus('pending'))}
      ${kpiCard('Approved / Active', byStatus('approved') + byStatus('active'))}
      ${kpiCard('Suspended', byStatus('suspended'))}
      ${kpiCard('Rejected', byStatus('rejected'))}
      ${kpiCard('Total Students', totalStudents)}
      ${kpiCard('Total Seats', totalSeats || '—')}
      ${kpiCard('Monthly Fee Expected', '₹' + expected.toLocaleString('en-IN'))}
      ${kpiCard('Collected This Month', '₹' + collected.toLocaleString('en-IN'))}
      ${kpiCard('Platform Fee Due', '₹' + due.toLocaleString('en-IN'))}
      ${kpiCard('Plans', adminPlans.length)}
      ${kpiCard('Open Complaints', adminComplaints.filter((c) => c.status !== 'resolved').length)}
    </div>
    <div class="card"><h3>Revenue</h3>
      ${monthly.length
        ? barChart(monthly.map((m) => ({ label: m.month || m.label, value: num(m.revenue ?? m.amount ?? m.collected), color: '#16a34a' })),
            { title: 'Monthly platform revenue' })
        : barChart([
            { label: 'Expected', value: expected, color: '#2563eb' },
            { label: 'Collected', value: collected, color: '#16a34a' },
            { label: 'Due', value: due, color: '#dc2626' },
          ], { title: 'Platform fee expected vs collected vs due' })}
      <p class="muted">${monthly.length ? 'Monthly platform revenue from the server.' : 'Computed from library monthly-fee data (server monthly series not available yet).'}</p>
    </div>
    <div class="card"><h3>Libraries by Status</h3>
      ${barChart([
        { label: '✓ Approved', value: byStatus('approved') + byStatus('active'), color: '#16a34a' },
        { label: '⏳ Pending', value: byStatus('pending'), color: '#eab308' },
        { label: '⛔ Suspended', value: byStatus('suspended'), color: '#dc2626' },
        { label: '✕ Rejected', value: byStatus('rejected'), color: '#94a3b8' },
      ], { title: 'Libraries by status' })}
      <div class="toolbar">
        <button type="button" class="small-btn" data-admin-go="pending">⏳ Review Pending</button>
        <button type="button" class="small-btn" data-admin-go="libraries">🏛️ Manage Libraries</button>
        <button type="button" class="small-btn" data-admin-go="plans">💎 Plans</button>
      </div>
    </div>`;
  $$('[data-admin-go]').forEach((b) => b.addEventListener('click', () => { adminSection = b.dataset.adminGo; renderAdmin(); }));
}
function renderAdminPending() {
  const pending = adminLibraries.filter((l) => l.approvalStatus === 'pending');
  $('#adminContent').innerHTML = `
    <h2>⏳ Pending Approvals (${pending.length})</h2>
    <div class="card">
      <p class="muted">New library owners cannot sign in until you approve them. Reject blocks their login (you can still approve or remove them later).</p>
      ${pending.length ? tableWrap(`<table><tr><th>Library</th><th>Owner</th><th>Mobile</th><th>Email</th><th>Joined</th><th>Decision</th></tr>
        ${pending.map((l) => `<tr><td><strong>${esc(l.libraryName)}</strong></td><td>${esc(l.ownerName)}</td>
          <td>${esc(l.mobile)}</td><td>${esc(l.emailMasked || '—')}</td>
          <td>${l.createdAt ? esc(String(l.createdAt).slice(0, 10)) : '—'}</td>
          <td>${adminLibraryActions(l)}</td></tr>`).join('')}</table>`)
        : '<p class="muted">No pending approvals. New owners will appear here.</p>'}
    </div>`;
  wireAdminLibraryActions();
}
function adminFeeCell(l) {
  if ((l.approvalStatus || 'approved') !== 'approved') return '<span class="muted">—</span>';
  const status = !(l.monthlyFee > 0)
    ? '<span class="badge free">No fee set</span>'
    : l.feePaid ? `<span class="badge paid">✓ Paid ${esc(l.currentMonth || '')}</span>`
    : `<span class="badge due">Due ₹${esc(l.monthlyFee)} · ${esc(l.currentMonth || '')}</span>`;
  const last = l.lastNotification
    ? `<div class="muted">Last notified: ${esc(String(l.lastNotification.createdAt || '').slice(0, 10))}${l.lastNotification.readAt ? ' · read ✓' : ' · unread'}</div>`
    : '<div class="muted">Not notified yet</div>';
  return `${status}${last}
    <div class="actions mt-sm">
      <input class="admin-fee-input" type="number" min="0" step="1" value="${esc(l.monthlyFee || '')}"
        placeholder="₹/month" aria-label="Monthly fee for ${esc(l.libraryName)}" data-fee-input="${esc(l.id)}">
      <button type="button" class="small-btn" data-set-fee="${esc(l.id)}">Set Fee</button>
      ${l.feePaid
        ? `<button type="button" class="small-btn" data-fee-paid="${esc(l.id)}" data-paid="false">Mark Unpaid</button>`
        : `<button type="button" class="approve-btn" data-fee-paid="${esc(l.id)}" data-paid="true">Mark Paid</button>`}
      <button type="button" class="small-btn" data-notify-owner="${esc(l.id)}">🔔 Notify Owner</button>
      ${waAnchor(l.mobile, `Namaste ${l.ownerName}, aapki library "${l.libraryName}" ki monthly fee ₹${l.monthlyFee || 0} (${l.currentMonth || ''}) due hai. Kripya jald jama kar dein. — Admin, Library On Autopilot`, '💬 WhatsApp')}
    </div>`;
}
function renderAdminLibraries() {
  const q = adminSearchQ.trim().toLowerCase();
  const rows = adminLibraries.filter((l) => !q ||
    [l.libraryName, l.ownerName, l.mobile, l.plan, l.planName].some((v) => String(v || '').toLowerCase().includes(q)));
  $('#adminContent').innerHTML = `
    <h2>🏛️ All Libraries (${rows.length}/${adminLibraries.length})</h2>
    <div class="card">
      <p class="muted">Students, seats, subscription/plan and monthly platform fee per library. Suspend blocks the owner until reactivated; Remove deletes everything permanently.</p>
      <div class="toolbar">
        <input id="adminSearch" type="search" placeholder="Search library, owner, mobile or plan…" value="${esc(adminSearchQ)}" aria-label="Search libraries">
      </div>
      ${rows.length ? tableWrap(`<table><tr><th>Library</th><th>Owner</th><th>Students / Seats</th><th>Status</th><th>Plan / Subscription</th><th>Monthly Fee (Admin)</th><th>Joined</th><th>Actions</th></tr>
        ${rows.map((l) => `<tr>
          <td><strong>${esc(l.libraryName)}</strong><div class="muted">${esc(l.mobile)} · ${esc(l.emailMasked || '—')}</div></td>
          <td>${esc(l.ownerName)}</td>
          <td>${num(l.studentCount)} students<div class="muted">${num(l.seatCount ?? l.totalSeats) || '—'} seats</div></td>
          <td>${adminStatusBadge(l)}</td>
          <td>
            <div>${esc(l.planName || l.plan || l.subscriptionPlan || 'No plan')}</div>
            <div class="muted">${esc(l.subscriptionStatus || l.subscription || '')}${l.subscriptionEndsAt || l.planExpiresAt ? ' · till ' + esc(String(l.subscriptionEndsAt || l.planExpiresAt).slice(0, 10)) : ''}</div>
            <div class="actions mt-sm">
              <select data-plan-select="${esc(l.id)}" aria-label="Assign plan to ${esc(l.libraryName)}" class="auto-width">
                <option value="">— Select plan —</option>
                ${adminPlans.map((p) => `<option value="${esc(p.id || p.name)}" ${String(l.planId || l.plan || '') === String(p.id || p.name) ? 'selected' : ''}>${esc(p.name)}${p.price !== undefined ? ' · ₹' + esc(p.price) : ''}</option>`).join('')}
              </select>
              <button type="button" class="small-btn" data-assign-plan="${esc(l.id)}" ${adminPlans.length ? '' : 'disabled title="Create a plan first"'}>Assign Plan</button>
            </div>
            ${adminPlans.length ? '' : '<div class="muted">Create a plan in the Plans tab first.</div>'}
          </td>
          <td>${adminFeeCell(l)}</td>
          <td>${l.createdAt ? esc(String(l.createdAt).slice(0, 10)) : '—'}</td>
          <td>${adminLibraryActions(l)}</td>
        </tr>`).join('')}</table>`)
        : '<p class="muted">No libraries found.</p>'}
    </div>`;
  const search = $('#adminSearch');
  search.addEventListener('input', (e) => {
    adminSearchQ = e.target.value;
    const pos = e.target.selectionStart;
    renderAdminLibraries();
    const input = $('#adminSearch');
    input.focus(); input.setSelectionRange(pos, pos);
  });
  wireAdminLibraryActions();
  $$('[data-set-fee]').forEach((b) => b.addEventListener('click', () => {
    const input = document.querySelector(`[data-fee-input="${CSS.escape(b.dataset.setFee)}"]`);
    const amount = Number(input && input.value);
    if (!Number.isFinite(amount) || amount < 0) { adminMsg('Enter a valid monthly fee amount.', true); return; }
    adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.setFee)}/monthly-fee`,
      { amount }, `Monthly fee set to ₹${amount}.`);
  }));
  $$('[data-fee-paid]').forEach((b) => b.addEventListener('click', () => {
    const paid = b.dataset.paid === 'true';
    adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.feePaid)}/fee-paid`,
      { paid }, paid ? 'Marked paid for this month ✓' : 'Marked unpaid for this month.');
  }));
  $$('[data-notify-owner]').forEach((b) => b.addEventListener('click', () =>
    adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.notifyOwner)}/notify`, {},
      'Fee notification sent to the owner inside the website 🔔')));
  $$('[data-assign-plan]').forEach((b) => b.addEventListener('click', () => {
    const select = document.querySelector(`[data-plan-select="${CSS.escape(b.dataset.assignPlan)}"]`);
    const planId = select && select.value;
    if (!planId) { adminMsg('Select a plan first.', true); return; }
    const plan = adminPlans.find((p) => String(p.id || p.name) === String(planId));
    adminAction(`/api/admin/libraries/${encodeURIComponent(b.dataset.assignPlan)}/plan`,
      { planId, plan: planId, planName: plan ? plan.name : planId },
      `Plan "${plan ? plan.name : planId}" assigned ✓`);
  }));
}
function renderAdminPlans() {
  $('#adminContent').innerHTML = `
    <h2>💎 Subscription Plans</h2>
    <div class="card"><h3>Create / Update Plan</h3>
      <form id="planForm">
        <div class="grid3">
          <label><span>Plan Name</span><input name="name" required placeholder="e.g. Pro"></label>
          <label><span>Price (₹/month)</span><input name="price" type="number" min="0" required></label>
          <label><span>Max Students</span><input name="maxStudents" type="number" min="0" placeholder="0 = unlimited"></label>
          <label><span>Max Seats</span><input name="maxSeats" type="number" min="0" placeholder="0 = unlimited"></label>
          <label><span>Duration (days)</span><input name="durationDays" type="number" min="1" value="30"></label>
        </div>
        <label><span>Features (one per line)</span><textarea name="features" rows="3" placeholder="Seat map&#10;WhatsApp reminders"></textarea></label>
        <button class="primary" type="submit">Save Plan</button>
      </form>
    </div>
    <div class="card"><h3>Existing Plans (${adminPlans.length})</h3>
      ${adminPlans.length ? tableWrap(`<table><tr><th>Plan</th><th>Price</th><th>Limits</th><th>Duration</th><th>Features</th><th>Libraries</th></tr>
        ${adminPlans.map((p) => `<tr><td><strong>${esc(p.name)}</strong></td><td>₹${esc(p.price ?? '—')}</td>
          <td>${esc(p.maxStudents || '∞')} students · ${esc(p.maxSeats || '∞')} seats</td>
          <td>${esc(p.durationDays || 30)} days</td>
          <td>${esc(Array.isArray(p.features) ? p.features.join(', ') : (p.features || '—'))}</td>
          <td>${adminLibraries.filter((l) => String(l.planId || l.plan || l.planName || '') === String(p.id || p.name) || l.planName === p.name).length}</td></tr>`).join('')}
        </table>`)
        : '<p class="muted">No plans yet. Create your first plan above, then assign it from the Libraries tab.</p>'}
    </div>`;
  $('#planForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      name: fd.get('name'), price: num(fd.get('price')),
      maxStudents: num(fd.get('maxStudents')), maxSeats: num(fd.get('maxSeats')),
      durationDays: num(fd.get('durationDays')) || 30,
      features: String(fd.get('features') || '').split('\n').map((x) => x.trim()).filter(Boolean),
    };
    const ok = await adminAction('/api/admin/plans', body, `Plan "${body.name}" saved ✓`);
    if (ok) adminSection = 'plans';
  });
}
function renderAdminAnnouncements() {
  const existing = (adminSettings && adminSettings.announcements) || (adminOverview && adminOverview.announcements) || [];
  $('#adminContent').innerHTML = `
    <h2>📣 Announcements</h2>
    <div class="card"><h3>Send Announcement to Library Owners</h3>
      <form id="announcementForm">
        <div class="grid2">
          <label><span>Title</span><input name="title" required maxlength="160" placeholder="e.g. New feature live"></label>
          <label><span>Audience</span><select name="audience">
            <option value="all">All Libraries</option><option value="approved">Approved Only</option>
            <option value="pending">Pending Only</option></select></label>
        </div>
        <label><span>Message</span><textarea name="message" rows="4" required></textarea></label>
        <button class="primary" type="submit">Send Announcement</button>
      </form>
    </div>
    <div class="card"><h3>Previous Announcements</h3>
      ${existing.length ? existing.map((a) => `<div class="notif-item"><strong>${esc(a.title || 'Announcement')}</strong>
        <p>${esc(a.message || '')}</p><span class="muted">${esc(String(a.date || a.createdAt || '').slice(0, 10))} · ${esc(a.audience || 'all')}</span></div>`).join('')
        : '<p class="muted">No previous announcements returned by the server.</p>'}
    </div>`;
  $('#announcementForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await adminAction('/api/admin/announcements',
      { title: fd.get('title'), message: fd.get('message'), audience: fd.get('audience') },
      'Announcement sent ✓');
  });
}
function renderAdminComplaints() {
  $('#adminContent').innerHTML = `
    <h2>💬 Complaints / Support (${adminComplaints.length})</h2>
    <div class="card">
      ${adminComplaints.length ? adminComplaints.map((c, i) => `<div class="notif-item ${c.status === 'resolved' ? '' : 'unread'}">
        <strong>${esc(c.subject || c.title || 'Complaint')}</strong>
        <span class="badge ${c.status === 'resolved' ? 'resolved' : 'open'}">${esc(c.status || 'open')}</span>
        <div class="muted">${esc(c.libraryName || c.ownerName || c.studentName || '')} ${c.studentId ? '(' + esc(c.studentId) + ')' : ''}
          · ${esc(c.category || 'general')} · ${esc(String(c.date || c.createdAt || '').slice(0, 10))}</div>
        <p>${esc(c.message || c.body || '')}</p>
        ${(c.messages || []).map((m) => `<p class="muted"><strong>${esc(m.sender)}:</strong> ${esc(m.body || m.message || '')}</p>`).join('')}
        <div class="actions">
          <button type="button" class="small-btn" data-complaint-reply="${i}">Reply</button>
          ${c.status !== 'resolved' ? `<button type="button" class="small-btn" data-complaint-resolve="${i}">✓ Resolve</button>` : ''}
        </div>
      </div>`).join('')
        : '<p class="muted">No complaints or support tickets. Student complaints to owners appear in each owner\'s Chat section; platform-level tickets will appear here.</p>'}
    </div>`;
  $$('[data-complaint-reply]').forEach((b) => b.addEventListener('click', () => {
    const c = adminComplaints[Number(b.dataset.complaintReply)];
    openModal('Reply to Complaint', `
      <p class="muted">${esc(c.subject || c.title || 'Complaint')}</p>
      <label><span>Reply</span><textarea name="body" rows="4" required></textarea></label>
    `, async (fd) => {
      const ok = await adminAction(`/api/admin/complaints/${encodeURIComponent(c.id)}/reply`,
        { body: fd.get('body'), message: fd.get('body') }, 'Reply sent ✓');
      return ok;
    }, 'Send Reply');
  }));
  $$('[data-complaint-resolve]').forEach((b) => b.addEventListener('click', () => {
    const c = adminComplaints[Number(b.dataset.complaintResolve)];
    adminAction(`/api/admin/complaints/${encodeURIComponent(c.id)}/resolve`, {}, 'Complaint resolved ✓');
  }));
}
function renderAdminAudit() {
  $('#adminContent').innerHTML = `
    <h2>🧾 Audit / Login Activity</h2>
    <div class="card">
      ${adminAudit.length ? tableWrap(`<table><tr><th>Time</th><th>Actor</th><th>Action</th><th>Detail</th><th>IP / Device</th></tr>
        ${adminAudit.map((a) => `<tr>
          <td>${esc(String(a.createdAt || a.date || a.time || '').slice(0, 19).replace('T', ' '))}</td>
          <td>${esc(a.actor || a.user || a.email || a.mobile || '—')}</td>
          <td><span class="badge">${esc(a.action || a.event || a.type || 'event')}</span></td>
          <td>${esc(a.detail || a.message || a.libraryName || '')}</td>
          <td>${esc(a.ip || '')}<div class="muted">${esc(String(a.userAgent || a.device || '').slice(0, 60))}</div></td>
        </tr>`).join('')}</table>`)
        : '<p class="muted">No audit entries returned by the server yet. Admin/owner login and approval activity will appear here when the audit API records it.</p>'}
    </div>`;
}
function renderAdminPlatform() {
  const s = adminSettings || {};
  $('#adminContent').innerHTML = `
    <h2>⚙️ Platform Settings &amp; Branding</h2>
    <div class="card">
      ${adminSettings ? '' : '<p class="error">Platform settings could not be loaded from the server — saving will still be attempted and any error shown honestly.</p>'}
      <form id="platformForm">
        <div class="grid2">
          <label><span>Platform Name</span><input name="platformName" value="${esc(s.platformName || s.name || 'Library On Autopilot')}"></label>
          <label><span>Support Email</span><input name="supportEmail" type="email" value="${esc(s.supportEmail || '')}"></label>
          <label><span>Support Phone / WhatsApp</span><input name="supportPhone" value="${esc(s.supportPhone || '')}"></label>
          <label><span>Logo URL (same-site/data URL under CSP)</span><input name="logoUrl" type="url" value="${esc(s.logoUrl || '')}"></label>
          <label><span>Primary Colour</span><input name="primaryColor" type="color" value="${esc(s.primaryColor || '#1d4ed8')}"></label>
          <label><span>Secondary Colour</span><input name="secondaryColor" type="color" value="${esc(s.secondaryColor || '#06b6d4')}"></label>
          <label><span>Default Monthly Fee (₹)</span><input name="defaultMonthlyFee" type="number" min="0" value="${esc(s.defaultMonthlyFee ?? '')}"></label>
          <label><span>Trial Days</span><input name="trialDays" type="number" min="0" value="${esc(s.trialDays ?? '')}"></label>
        </div>
        <label><span>Welcome / Announcement Banner</span><textarea name="banner" rows="2">${esc(s.banner || s.announcement || '')}</textarea></label>
        <label class="check"><input name="signupsOpen" type="checkbox" ${s.signupsOpen === false ? '' : 'checked'}>
          <span>New library signups open</span></label>
        <label class="check"><input name="maintenanceMode" type="checkbox" ${s.maintenanceMode ? 'checked' : ''}>
          <span>Maintenance mode</span></label>
        <button class="primary" type="submit">Save Platform Settings</button>
      </form>
    </div>`;
  $('#platformForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      ...(adminSettings || {}),
      platformName: fd.get('platformName'), supportEmail: fd.get('supportEmail'),
      supportPhone: fd.get('supportPhone'), logoUrl: fd.get('logoUrl'),
      primaryColor: fd.get('primaryColor'), secondaryColor: fd.get('secondaryColor'),
      defaultMonthlyFee: num(fd.get('defaultMonthlyFee')), trialDays: num(fd.get('trialDays')),
      banner: fd.get('banner'),
      signupsOpen: fd.get('signupsOpen') === 'on',
      maintenanceMode: fd.get('maintenanceMode') === 'on',
    };
    await adminAction('/api/admin/settings', body, 'Platform settings saved ✓', 'PUT');
  });
}
function renderAdminIntegrations() {
  $('#adminContent').innerHTML = `
    <h2>🔌 Integrations — Configuration Status</h2>
    <div class="card">
      <p class="muted">These services need server-side credentials. Until they are configured, the UI clearly shows “credentials needed” instead of pretending to send/collect.</p>
      ${integrationsHtml()}
    </div>`;
  wireIntegrations(renderAdminIntegrations);
}
function renderAdminSecurity() {
  const mfaEnabled = Boolean(adminSettings && (adminSettings.mfaEnabled || adminSettings.mfaConfigured));
  $('#adminContent').innerHTML = `
    <h2>🔐 Security — MFA &amp; Password</h2>
    <div class="card"><h3>Two-Factor Authentication (MFA)</h3>
      <p>Status: <span class="badge ${mfaEnabled ? 'paid' : 'pending'}">${mfaEnabled ? '✓ MFA enabled' : 'MFA status unknown / not enabled'}</span></p>
      <div class="toolbar">
        <button type="button" class="small-btn" id="mfaSetupBtn">Set Up MFA</button>
      </div>
      <div id="mfaSetupArea"></div>
      <form id="mfaVerifyForm">
        <label><span>Authenticator Code (to verify setup)</span>
          <input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code"></label>
        <button class="primary" type="submit">Verify &amp; Enable MFA</button>
      </form>
      <form id="mfaDisableForm" class="mt-lg">
        <div class="grid2">
          <label><span>Admin Password (to disable)</span><input name="password" type="password" autocomplete="current-password"></label>
          <label><span>Authenticator Code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code"></label>
        </div>
        <button type="submit" class="danger-btn">Disable MFA</button>
      </form>
      <p id="mfaMsg" role="status"></p>
    </div>
    <div class="card"><h3>Change Admin Password</h3>
      <form id="adminPasswordForm">
        <label><span>Current Admin Password</span>
          <input name="currentPassword" type="password" required autocomplete="current-password"></label>
        <label><span>New Admin Password (min 8)</span>
          <input name="newPassword" type="password" required minlength="8" autocomplete="new-password"></label>
        <label><span>Confirm New Admin Password</span>
          <input name="confirmPassword" type="password" required minlength="8" autocomplete="new-password"></label>
        <button class="primary" type="submit">Change Admin Password</button>
      </form>
      <p id="adminPasswordMsg" role="status"></p>
    </div>`;
  const mfaMsg = (text, isError) => {
    const el = $('#mfaMsg');
    el.textContent = text;
    el.className = isError ? 'error' : 'ok';
    (isError ? toastErr : toastOk)(text);
  };
  $('#mfaSetupBtn').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const data = await api('/api/admin/mfa/setup', { method: 'POST', body: {} });
      const secret = data.secret || data.totpSecret || '';
      const otpauth = data.otpauthUrl || data.otpauth || data.uri || '';
      $('#mfaSetupArea').innerHTML = `<div class="notif-item">
        <p><strong>Add this secret to your authenticator app</strong> (Google Authenticator / Authy), then enter the 6-digit code below to verify.</p>
        ${secret ? `<p>Secret: <code>${esc(secret)}</code></p>` : ''}
        ${otpauth ? `<p class="wrap-anywhere">Setup link: <code>${esc(otpauth)}</code></p>` : ''}
        ${!secret && !otpauth ? `<p>${esc(data.message || 'MFA setup started on the server. Enter the code from your authenticator app below.')}</p>` : ''}
      </div>`;
      mfaMsg('MFA setup started — verify with a code to enable it.');
    } catch (err) {
      mfaMsg('MFA setup is not available yet: ' + err.message, true);
    } finally { e.target.disabled = false; }
  });
  $('#mfaVerifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = String(new FormData(e.target).get('code') || '').trim();
    if (!code) { mfaMsg('Enter the 6-digit authenticator code first.', true); return; }
    try {
      await api('/api/admin/mfa/verify', { method: 'POST', body: { code, mfaCode: code, totp: code } });
      mfaMsg('✓ MFA enabled. You will be asked for a code at admin login.');
      await loadAdminPanel('✓ MFA enabled');
      adminSection = 'security';
      renderAdmin();
    } catch (err) { mfaMsg(err.message, true); }
  });
  $('#mfaDisableForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (!confirm('Disable MFA for the admin account?')) return;
    try {
      await api('/api/admin/mfa/disable', {
        method: 'POST',
        body: { password: fd.get('password'), code: fd.get('code'), mfaCode: fd.get('code'), totp: fd.get('code') },
      });
      mfaMsg('MFA disabled.');
      await loadAdminPanel('MFA disabled');
      adminSection = 'security';
      renderAdmin();
    } catch (err) { mfaMsg(err.message, true); }
  });
  $('#adminPasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const msg = $('#adminPasswordMsg');
    if (fd.get('newPassword') !== fd.get('confirmPassword')) { msg.textContent = 'Passwords do not match.'; return; }
    try {
      await api('/api/admin/change-password', {
        method: 'POST',
        body: { currentPassword: fd.get('currentPassword'), newPassword: fd.get('newPassword'), confirmPassword: fd.get('confirmPassword') },
      });
      msg.textContent = 'Admin password changed ✓';
      toastOk('Admin password changed ✓');
      e.target.reset();
    } catch (err) { msg.textContent = err.message; toastErr(err.message); }
  });
}

/* ---------- boot: restore existing session ---------- */
(async function boot() {
  applyTheme();
  applyLang();
  try {
    const data = await api('/api/auth/me');
    account = data.account;
    await enterOwnerDashboard();
    return;
  } catch { /* not signed in as owner */ }
  try {
    await loadStudentPortal();
    return;
  } catch { /* not signed in as student */ }
  try {
    await api('/api/admin/me');
    await loadAdminPanel();
    return;
  } catch { /* not signed in as admin */ }
  showView('auth');
  showAuthForm('signinForm');
})();
