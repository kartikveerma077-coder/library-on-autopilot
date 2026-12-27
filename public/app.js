'use strict';
/* HML Library frontend (vanilla, no CDN — CSP self only).
   Accounts/tenant data live on the server. localStorage: language, theme + WhatsApp send-queue progress ONLY.
   Seat colours (user choice): boy/male = RED, girl/female = BLUE,
   available = green, reserved = yellow, unavailable = grey.
   Colours are configurable via workspace.settings.seatColors and are always
   paired with text labels/icons, never colour alone. */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
/* Perf: search typing par har key par pura page re-render nahi hota. */
const debounce = (fn, ms = 90) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const rafThrottle = (fn) => { let queued = false; return (...a) => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fn(...a); }); }; };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }; // local date (IST), not UTC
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

let lang = localStorage.getItem('hml-lang') || 'hinglish';
let theme = localStorage.getItem('hml-theme') || 'light';
let account = null;
let workspace = null;
let workspaceVersion = null;
let serverReminders = null;
let serverAnalytics = null;
let ownerNotices = null;
let ownerNotifications = [];
let integrationsStatus = null;
let whatsappState = null; // {available, schedule, queue, next, today, stats} — simple WhatsApp list
let whatsappLoading = false;
let seatStatusFilter = '';
let section = 'overview';
let seatShift = 'Full-Day';
let seatFloorFilter = '';
let seatSectionFilter = '';
let seatSearch = '';
let studentSearch = '';
let studentStatusFilter = '';
let studentShiftFilter = '';
let studentGenderFilter = '';
let studentFeeFilter = '';
let studentBranchFilter = '';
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
  localStorage.setItem('hml-theme', theme);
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
  localStorage.setItem('hml-lang', lang);
  applyLang();
}));

/* ---------- api / toast ---------- */
async function api(pathname, options = {}) {
  let res;
  try {
    res = await fetch(pathname, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined,
    });
  } catch (e) {
    const err = new Error('Internet slow hai ya connection gaya. Dobara try karo — data save nahi hua.');
    err.code = 'NETWORK';
    throw err;
  }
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
function showAuthError(msg) {
  const el = $('#authError');
  el.textContent = msg || '';
  el.classList.toggle('hidden', !msg);
  if (msg) { el.scrollIntoView({ block: 'center' }); toastErr(msg); }
}
function showAuthOk(msg) { const el = $('#authOk'); el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
function resetUiState() {
  section = 'overview'; studentSearch = ''; studentStatusFilter = '';
  studentShiftFilter = ''; studentGenderFilter = ''; studentFeeFilter = ''; studentBranchFilter = '';
  seatStatusFilter = ''; seatFloorFilter = ''; seatSectionFilter = ''; seatSearch = '';
  selectedConversationId = null; workspace = null; account = null;
  document.documentElement.removeAttribute('style');
  document.body.classList.remove('mobile-menu-open');
}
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
  document.body.appendChild(a);
  a.click();
  a.remove();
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
    messageTemplate: src.messageTemplate || WA_DEFAULT_TEMPLATE,
  };
}
function normalizeWaQueueItem(q) {
  const src = (q && typeof q === 'object') ? q : {};
  return {
    id: src.id || '', studentId: src.studentId || '', studentName: src.studentName || src.name || '',
    phone: src.phone || '', dueDate: src.dueDate || '', amount: num(src.amount),
    scheduledFor: src.scheduledFor || src.scheduledAt || '',
    // Legacy automatic-send items are ignored as history; queued = list item.
    status: src.status === 'queued' ? 'scheduled'
      : ['scheduled', 'skipped', 'cancelled'].includes(src.status) ? src.status : 'cancelled',
    reason: src.reason || '',
  };
}

/* ---------- workspace normalisation (defensive vs backend contract) ---------- */
function normalizeWorkspace(ws) {
  const w = (ws && typeof ws === 'object') ? ws : {};
  w.settings = {
    libraryName: 'My Library', ownerName: '', totalSeats: 60, currency: '₹', nextStudentSeq: 1,
    logoUrl: '', coverUrl: '', address: '', contact: '', primaryColor: '#0b2545',
    secondaryColor: '#0f766e', rules: '', timings: '', receiptText: '',
    ...(w.settings || {}),
  };
  w.settings.seatColors = { ...DEFAULT_SEAT_COLORS, ...(w.settings.seatColors || {}) };
  w.settings.proRata = { holidays: [], rounding: 'nearest', billingDays: 30, ...(w.settings.proRata || {}) };
  w.settings.feeCycle = { enabled: true, dueDay: 1, ...(w.settings.feeCycle || {}) };
  w.settings.feeCycle.dueDay = Math.min(28, Math.max(1, Math.round(num(w.settings.feeCycle.dueDay)) || 1));
  if (!Array.isArray(w.settings.proRata.holidays)) w.settings.proRata.holidays = [];
  w.settings.totalSeats = Math.min(1000, Math.max(1, num(w.settings.totalSeats) || 60));

  if (!Array.isArray(w.shifts) || !w.shifts.length) w.shifts = DEFAULT_SHIFTS.map((s) => ({ ...s }));
  w.shifts = w.shifts.map((s, i) => (typeof s === 'string'
    ? { id: 'shift-' + i, name: s, start: '', end: '', fee: 0 }
    : { id: s.id || 'shift-' + i, name: s.name || 'Shift ' + (i + 1), start: s.start || s.startTime || '', end: s.end || s.endTime || '', startTime: s.startTime || s.start || '', endTime: s.endTime || s.end || '', fee: num(s.fee), active: s.active !== false }));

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
    const history = Array.isArray(s.history) ? s.history : [];
    // "WhatsApp khola" time: kept on the student AND as a history entry,
    // because the server only round-trips known student fields — history
    // (type/createdAt/text) survives a save, so re-derive from it here.
    const lastWaHistory = history
      .filter((h) => h && (h.type === 'whatsapp-opened' || /WhatsApp khola/.test(String(h.text || h.note || ''))))
      .map((h) => h.createdAt || h.date || '').filter(Boolean).sort().pop() || '';
    return {
      id: s.id || uid('stu'), studentId: s.studentId || '', name: s.name || '', gender: genderOf(s),
      phone: s.phone || '', email: s.email || '', dob: s.dob || '', address: s.address || '',
      emergencyContact: s.emergencyContact || '', branch: s.branch || '',
      seat: seatLabel ? (Number(seatLabel) || seatLabel) : null,
      seatId: matched ? matched.id : (s.seatId || null), shift: s.shift || 'Full-Day', shiftId: s.shiftId || '',
      admissionDate: s.admissionDate || s.joinedDate || '', emergencyName: s.emergencyName || '', emergencyPhone: s.emergencyPhone || '',
      fee: num(s.fee), paidAmount: num(s.paidAmount), pendingDue: num(s.pendingDue),
      feeCycleMonth: /^\d{4}-\d{2}$/.test(s.feeCycleMonth || '') ? s.feeCycleMonth : '',
      securityDeposit: num(s.securityDeposit),
      dueDate: s.dueDate || '', joinedDate: s.joinedDate || '', membershipStatus: s.membershipStatus || 'active',
      whatsappConsent: s.whatsappConsent !== false, notes: s.notes || '',
      lastWhatsappOpenedAt: s.lastWhatsappOpenedAt || lastWaHistory || '',
      history,
    };
  });
  w.attendance = Array.isArray(w.attendance) ? w.attendance : [];
  w.payments = (Array.isArray(w.payments) ? w.payments : []).map((p) => ({
    id: p.id || uid('pay'), studentId: p.studentId || '', studentName: p.studentName || '',
    amount: num(p.amount), method: p.method || 'Cash', date: p.date || '', receiptNo: p.receiptNo || '',
    type: p.type === 'security-deposit' ? 'security-deposit' : (p.type || 'fee'), status: p.status || 'completed', note: p.note || '',
    category: p.category || '', transactionId: p.transactionId || '',
  }));
  w.expenses = (Array.isArray(w.expenses) ? w.expenses : []).map((e) => ({
    id: e.id || uid('exp'), title: e.title || '', category: e.category || 'Other',
    amount: num(e.amount), date: e.date || '', note: e.note || '', method: e.method || '', recurring: Boolean(e.recurring),
  }));
  w.incomeEntries = (Array.isArray(w.incomeEntries) ? w.incomeEntries : []).map((e) => ({
    id: e.id || uid('inc'), title: e.title || '', category: e.category || 'Other Income',
    amount: num(e.amount), date: e.date || '', note: e.note || '', method: e.method || '', status: e.status || 'paid',
  }));
  w.broadcasts = (Array.isArray(w.broadcasts) ? w.broadcasts : []).map((b) => ({
    id: b.id || uid('bc'), title: b.title || '', message: b.message || '', audience: b.audience || 'all',
    type: b.type || 'announcement', date: b.date || b.createdAt || '', createdAt: b.createdAt || b.date || '',
    status: b.status || 'sent', history: Array.isArray(b.history) ? b.history : [],
    recipientIds: Array.isArray(b.recipientIds) ? b.recipientIds : [],
  }));
  w.conversations = (Array.isArray(w.conversations) ? w.conversations : []).map((c) => ({
    id: c.id || uid('conv'), studentId: c.studentId || '', studentName: c.studentName || '',
    subject: c.subject || 'Message', category: c.category || 'general', status: c.status || 'open',
    createdAt: c.createdAt || '', updatedAt: c.updatedAt || '',
    messages: (Array.isArray(c.messages) ? c.messages : []).map((m) => ({
      id: m.id || '', sender: m.sender || 'student', body: m.body || m.message || '',
      createdAt: m.createdAt || m.date || '', read: Boolean(m.read || m.readAt),
      readAt: m.readAt || (m.read ? new Date().toISOString() : null),
    })),
  }));
  w.notifications = (Array.isArray(w.notifications) ? w.notifications : []).map((n) => ({
    id: n.id || uid('notif'), title: n.title || '', message: n.message || '',
    date: n.date || n.createdAt || '', createdAt: n.createdAt || n.date || '',
    read: Boolean(n.read || n.readAt), readAt: n.readAt || (n.read ? new Date().toISOString() : null),
    type: n.type || 'info', studentId: n.studentId || null,
  }));
  w.whatsapp = (w.whatsapp && typeof w.whatsapp === 'object') ? w.whatsapp : {};
  w.whatsapp.templates = Array.isArray(w.whatsapp.templates) ? w.whatsapp.templates : [];
  w.whatsapp.deliveryLog = []; // legacy field, always empty in simple WhatsApp
  w.whatsapp.schedule = normalizeWaSchedule(w.whatsapp.schedule);
  w.whatsapp.queue = (Array.isArray(w.whatsapp.queue) ? w.whatsapp.queue : []).map(normalizeWaQueueItem);
  w.branches = (Array.isArray(w.branches) ? w.branches : []).map((b) => ({
    id: b.id || uid('branch'), name: b.name || '', address: b.address || '', phone: b.phone || '', notes: b.notes || '',
  })).filter((b) => b.name);
  w.lockers = (Array.isArray(w.lockers) ? w.lockers : []).map((l) => ({
    id: l.id || uid('locker'), label: String(l.label || ''), branch: l.branch || '',
    status: ['available', 'assigned', 'maintenance'].includes(l.status) ? l.status : 'available',
    studentId: l.studentId || '', assignedDate: l.assignedDate || '', monthlyFee: num(l.monthlyFee), notes: l.notes || '',
  })).filter((l) => l.label);
  w.enquiries = (Array.isArray(w.enquiries) ? w.enquiries : []).map((e) => ({
    id: e.id || uid('enq'), name: e.name || '', mobile: e.mobile || e.phone || '', source: e.source || 'Walk-in',
    interestedShift: e.interestedShift || '', branch: e.branch || '', followUpDate: e.followUpDate || '',
    status: e.status || 'new', notes: e.notes || '', createdAt: e.createdAt || '', convertedStudentId: e.convertedStudentId || '',
  })).filter((e) => e.name);
  w.focusSessions = (Array.isArray(w.focusSessions) ? w.focusSessions : []).map((f) => ({
    id: f.id || uid('focus'), studentId: f.studentId || '', plannedMinutes: num(f.plannedMinutes) || 25,
    minutes: num(f.minutes), date: f.date || '', startedAt: f.startedAt || '', endedAt: f.endedAt || '',
    completed: Boolean(f.completed),
  })).filter((f) => f.studentId && f.minutes > 0);
  w.integrationSettings = (w.integrationSettings && typeof w.integrationSettings === 'object') ? w.integrationSettings : {};
  w.integrationSettings.biometric = { enabled: false, provider: '', deviceName: '', branch: '', ...(w.integrationSettings.biometric || {}) };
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
let saveChain = Promise.resolve();
let lastSaveFailed = false;
let workspaceDirty = 0; // bumped by every saveWorkspace call (mutation marker)
function saveWorkspace(successMsg) {
  // Serialize saves: rapid taps (attendance, seat moves) queue up instead
  // of racing each other and losing the earlier change.
  workspaceDirty += 1;
  const run = () => doSaveWorkspace(successMsg);
  const result = saveChain.then(run, run);
  saveChain = result.then(() => {}, () => {});
  return result;
}
async function doSaveWorkspace(successMsg) {
  const statusEl = $('#saveStatus');
  if (statusEl) { statusEl.textContent = 'Saving… ⏳'; statusEl.classList.remove('save-status-btn'); }
  const dirtyAtStart = workspaceDirty;
  try {
    const data = await api('/api/workspace', { method: 'PUT', body: { workspace, version: workspaceVersion } });
    // If the user made another change while this save was in flight, keep
    // the local copy (with that change); the queued save will persist it.
    if (data.workspace && workspaceDirty === dirtyAtStart) workspace = normalizeWorkspace(data.workspace);
    if (data.version !== undefined) workspaceVersion = data.version;
    if (Array.isArray(data.reminders)) serverReminders = data.reminders;
    if (data.analytics) serverAnalytics = data.analytics;
    applyBranding();
    lastSaveFailed = false;
    if (statusEl) statusEl.textContent = 'Saved ✓';
    if (successMsg) toastOk(successMsg);
    return true;
  } catch (err) {
    lastSaveFailed = true;
    if (statusEl) {
      statusEl.textContent = '⚠ Save nahi hua — dobara try karne ke liye yahan tap karo';
      statusEl.classList.add('save-status-btn');
    }
    toastErr('Save nahi hua: ' + err.message);
    return false;
  } finally {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { if (statusEl && !lastSaveFailed) statusEl.textContent = ''; }, 3500);
  }
}
const cur = () => (workspace && workspace.settings.currency) || '₹';
const money = (v) => cur() + Math.round(num(v)).toLocaleString('en-IN');
const dueOf = (s) => Math.max(0, num(s.fee) + num(s.pendingDue) - num(s.paidAmount));
const advanceOf = (s) => Math.max(0, num(s.paidAmount) - num(s.fee) - num(s.pendingDue));
const payableOf = (s) => num(s.fee) + num(s.pendingDue);
const activeStudents = () => workspace.students.filter((s) => s.membershipStatus !== 'inactive' && s.membershipStatus !== 'deactivated');
const waPhone = (phone) => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits; // +91 98765 43210
  if (digits.length === 13 && digits.startsWith('091')) digits = digits.slice(1); // 091 98765 43210
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1); // 09876543210
  if (digits.length === 10) digits = '91' + digits; // Indian mobile without country code
  return digits;
};
/* A wa.me link is only built for a real Indian mobile (91 + 10 digits
   starting 6-9, same rule as the student form). Anything else gets a
   clear "theek karo" action instead of a dead/broken WhatsApp link. */
const waPhoneValid = (phone) => /^91[6-9]\d{9}$/.test(waPhone(phone));
const waLink = (phone, text) => `https://wa.me/${waPhone(phone)}?text=${encodeURIComponent(text)}`;
/* target="_top": opens WhatsApp reliably even inside an embedded frame;
   target="_blank" popups get blocked there. Message stays pre-filled. */
const waTarget = () => (window.top !== window.self ? '_top' : '_blank');
const waAnchor = (phone, text, label, cls, studentId) => {
  if (!waPhoneValid(phone)) return ''; // never render a broken wa.me link
  return `<a class="${cls || 'small-btn wa-btn wa-big'}" target="${waTarget()}" rel="noopener" href="${waLink(phone, text)}"${studentId ? ` data-wa-student="${esc(studentId)}"` : ''} aria-label="${esc(label.replace(/<[^>]*>/g, ''))} on WhatsApp (message ready, one tap to send)">${label}</a>`;
};
const fillWaTemplate = (tpl, vals) => String(tpl || '')
  .replaceAll('{name}', vals.name || '').replaceAll('{amount}', String(vals.amount ?? ''))
  .replaceAll('{library}', vals.library || '').replaceAll('{dueDate}', vals.dueDate || '');
const reminderText = (s) => {
  const vals = { name: s.name, amount: dueOf(s), library: workspace.settings.libraryName, dueDate: s.dueDate || '' };
  const schedTpl = workspace.whatsapp.schedule && workspace.whatsapp.schedule.messageTemplate;
  const tpl = schedTpl || ((workspace.whatsapp.templates || []).find((t) => (t.type || t.name || '').toLowerCase().includes('fee')) || {}).body;
  if (!tpl) {
    return `Namaste ${s.name}, aapki ${vals.library} ki fees ${cur()}${vals.amount} due hai${s.dueDate ? ' (due date: ' + s.dueDate + ')' : ''}. Kripya jald jama kar dein. Dhanyavaad!`;
  }
  let text = fillWaTemplate(tpl, vals)
    .replace(/\(\s*due date:\s*\)/gi, '') // no due date set — drop the empty bracket
    .replace(/\s{2,}/g, ' ').replace(/\s+\./g, '.').trim();
  // Custom template bhool gaya ho to bhi naam/amount/due/library message
  // mein hona chahiye — jo placeholder missing hai, wo line jod do.
  const missing = [];
  if (!tpl.includes('{name}')) missing.push(`Namaste ${s.name}`);
  if (!tpl.includes('{library}')) missing.push(vals.library);
  if (!tpl.includes('{amount}')) missing.push(`fees ${cur()}${vals.amount} due hai`);
  if (s.dueDate && !tpl.includes('{dueDate}')) missing.push(`due date: ${s.dueDate}`);
  if (missing.length) text += `\n(${missing.join(' · ')})`;
  return text;
};
const reminderWaLink = (s) => waLink(s.phone, reminderText(s));

/* ---------- WhatsApp opened ("khola") tracking ----------
   Clicking a student WhatsApp button only OPENS WhatsApp with the message
   ready — it does not mean the message was sent. We record when it was
   opened (student.lastWhatsappOpenedAt + a history entry that survives
   the server round-trip) so the owner does not send duplicates by
   mistake, and show "WhatsApp khola: ..." next to the button. */
const initialsOf = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2)
  .map((part) => part[0]).join('').toUpperCase() || '?';
const lastWaOpenedAt = (s) => (s && s.lastWhatsappOpenedAt) || '';
const waOpenedToday = (s) => {
  const at = lastWaOpenedAt(s);
  if (!at) return false;
  const d = new Date(at);
  return !Number.isNaN(d.getTime()) &&
    d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === today();
};
const fmtWaOpened = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '').slice(0, 16).replace('T', ' ');
  const time = d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
  if (d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === today()) return `aaj ${time}`;
  return `${d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}, ${time}`;
};
const waOpenedHtml = (s) => {
  const at = lastWaOpenedAt(s);
  if (!at) return `<span class="wa-opened muted" data-wa-opened-for="${esc(s.studentId)}"></span>`;
  const warn = waOpenedToday(s)
    ? ' — dobara bhejne se pehle check kar lo, duplicate na ho jaye. Send dabana baki ho sakta hai.'
    : ' (message ready tha; Send owner ne dabaya hoga)';
  return `<span class="wa-opened muted" data-wa-opened-for="${esc(s.studentId)}">🕐 WhatsApp khola: ${esc(fmtWaOpened(at))}${esc(warn)}</span>`;
};
function markWhatsappOpened(studentId) {
  if (!workspace || !studentId) return;
  const s = workspace.students.find((x) => x.studentId === studentId);
  if (!s) return;
  const prev = Date.parse(lastWaOpenedAt(s) || '');
  if (prev && Date.now() - prev < 10000) return; // double-tap: ek hi entry
  const nowIso = new Date().toISOString();
  s.lastWhatsappOpenedAt = nowIso;
  s.history = Array.isArray(s.history) ? s.history : [];
  s.history.push({
    id: uid('hist'), type: 'whatsapp-opened', date: today(), createdAt: nowIso,
    text: `WhatsApp khola (message ready tha, Send dabana owner ka kaam hai)${dueOf(s) > 0 ? ` — fees due ${money(dueOf(s))}` : ''}`,
  });
  // Screen par turant dikhao, bina re-render kiye (WhatsApp khul raha hai).
  $$(`[data-wa-opened-for="${CSS.escape(String(studentId))}"]`).forEach((el) => {
    el.outerHTML = waOpenedHtml(s);
  });
  // WhatsApp pehle khule, save baad mein background mein — click slow nahi hoga.
  setTimeout(() => { saveWorkspace(); }, 0);
}
/* Why a student cannot get a WhatsApp button right now (null = sab theek). */
const waIssueOf = (s) => {
  if (!s) return { key: 'no_student', label: 'Student nahi mila' };
  if (!String(s.phone || '').trim()) return { key: 'no_phone', label: '📱 Mobile number nahi hai' };
  if (!waPhoneValid(s.phone)) return { key: 'invalid_phone', label: `⚠️ Mobile number sahi nahi hai (${s.phone})` };
  if (!s.whatsappConsent) return { key: 'no_consent', label: '⚠️ WhatsApp consent OFF hai' };
  return null;
};
/* The one WhatsApp action used everywhere for a student: big green button
   when possible, otherwise a clear tappable fix (consent ON / number theek
   karo) — kabhi dead muted text nahi. opts: {label, cls, text, reminder} */
function waActionHtml(s, opts = {}) {
  if (!s) return '';
  const issue = waIssueOf(s);
  if (issue) {
    const fix = issue.key === 'no_consent'
      ? `<button type="button" class="small-btn wa-fix-btn" data-wa-enable-consent="${esc(s.studentId)}">✅ Consent ON Karo</button>
         <button type="button" class="small-btn wa-fix-btn" data-wa-fix="${esc(s.studentId)}">✏️ Student Edit Karo</button>`
      : `<button type="button" class="small-btn wa-fix-btn" data-wa-fix="${esc(s.studentId)}">✏️ Number Theek Karo</button>`;
    return `<span class="wa-issue"><span class="wa-issue-label">${esc(issue.label)} — WhatsApp nahi khulega.</span>${fix}</span>`;
  }
  let label = opts.label || '💬 WhatsApp Bhejo';
  if (opts.reminder && waOpenedToday(s)) label = '💬 Dobara WhatsApp Kholo';
  const text = opts.text || (dueOf(s) > 0 ? reminderText(s)
    : `Namaste ${s.name}, ${workspace.settings.libraryName} se message hai.`);
  return `<span class="wa-action">${waAnchor(s.phone, text, label, opts.cls || 'small-btn wa-btn wa-big', s.studentId)}${waOpenedHtml(s)}</span>`;
}
/* Global taps: WhatsApp khola mark karo, consent ON, number fix ke liye edit. */
let seatModalId = null; // seat detail sheet khula hai to uski seat id
document.addEventListener('click', async (e) => {
  const waLinkEl = e.target.closest('a[data-wa-student]');
  if (waLinkEl) markWhatsappOpened(waLinkEl.dataset.waStudent); // navigation rukta nahi
  const fixBtn = e.target.closest('[data-wa-fix]');
  if (fixBtn && workspace) {
    const s = workspace.students.find((x) => x.studentId === fixBtn.dataset.waFix);
    if (s) { closeModal(); openStudentModal(s, {}); }
    return;
  }
  const consentBtn = e.target.closest('[data-wa-enable-consent]');
  if (consentBtn && workspace) {
    const s = workspace.students.find((x) => x.studentId === consentBtn.dataset.waEnableConsent);
    if (!s || consentBtn.disabled) return;
    consentBtn.disabled = true;
    s.whatsappConsent = true;
    addHistory(s, 'WhatsApp consent ON kiya gaya');
    const ok = await saveWorkspace('WhatsApp consent ON ho gaya ✓ Ab green button dabao.');
    if (!ok) { consentBtn.disabled = false; return; }
    whatsappState = null; // reminder list consent ke hisaab se dobara bane
    if (seatModalId && !$('#modalBackdrop').classList.contains('hidden')) openSeatDetails(seatModalId);
    else if (section === 'broadcast') {
      // Broadcast page re-render karne se likha message/buttons ud jayenge.
      consentBtn.textContent = '✓ Consent ON ho gaya — "WhatsApp Buttons Banao" dobara dabao';
    } else renderDashboard();
  }
});

function feeStatusOf(s) {
  const due = dueOf(s);
  const overdue = due > 0 && s.dueDate && s.dueDate < today();
  if (advanceOf(s) > 0) return { key: 'advance', label: 'Advance ' + money(advanceOf(s)) };
  if (due === 0) return { key: 'paid', label: '✓ Paid' };
  if (overdue) return { key: 'overdue', label: '⚠ Overdue · Due ' + money(due) };
  if (num(s.paidAmount) > 0) return { key: 'partial', label: '◐ Partial · Due ' + money(due) };
  return { key: 'due', label: 'Due ' + money(due) };
}
let feeRemindersCache = { key: '', value: null };
function feeReminders() {
  const t = today();
  const cacheKey = t + ':' + workspaceDirty + ':' + workspace.students.length;
  if (feeRemindersCache.key === cacheKey && feeRemindersCache.value) return feeRemindersCache.value;
  const local = activeStudents().map((s) => {
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(s.dueDate || '') ? s.dueDate : '';
    const days = dueDate ? Math.round((Date.parse(t) - Date.parse(dueDate)) / 86400000) : 0;
    return { ...s, dueAmount: dueOf(s), overdue: Boolean(dueDate && days > 0), daysOverdue: Math.max(0, days), dueSoon: Boolean(dueDate && days <= 0 && days >= -3) };
  }).filter((s) => s.dueAmount > 0)
    .sort((a, b) => (b.overdue - a.overdue) || String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')) || b.dueAmount - a.dueAmount);
  feeRemindersCache = { key: cacheKey, value: local };
  return local;
}
function addHistory(student, text) {
  student.history = Array.isArray(student.history) ? student.history : [];
  student.history.push({ date: new Date().toISOString(), text });
}

/* ---------- inline SVG charts (phone par bade, tap detail) ---------- */
const compactMoney = (v) => {
  const n = num(v); const a = Math.abs(n); const sign = n < 0 ? '-' : '';
  if (a >= 100000) return `${sign}${cur()}${(a / 100000).toFixed(a >= 1000000 ? 0 : 1).replace(/\.0$/, '')}L`;
  if (a >= 1000) return `${sign}${cur()}${(a / 1000).toFixed(a >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`;
  return money(n);
};
const chartLabel = (label) => {
  const m = String(label || '').match(/^(\d{4})-(\d{2})$/);
  if (m) return ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m[2]) - 1] + " '" + m[1].slice(2);
  return String(label || '');
};
const chartWrap = (svg, hint) => `<div class="chart-wrap">${svg}
  <div class="chart-detail" role="status" aria-live="polite">${esc(hint || '👆 Bar par tap karo, detail yahi dikhegi')}</div></div>`;
function barChart(series, opts = {}) {
  const data = (series || []).filter((d) => d && d.label !== undefined);
  if (!data.length) return '<p class="muted">Abhi is graph ke liye data nahi hai.</p>';
  const W = 440; const H = 268; const padL = 8; const padR = 8; const padB = 42; const padT = 34;
  const max = Math.max(1, ...data.map((d) => num(d.value)));
  const min = Math.min(0, ...data.map((d) => num(d.value)));
  const range = Math.max(1, max - min);
  const plotH = H - padB - padT;
  const zeroY = padT + (max / range) * plotH;
  const bw = (W - padL - padR) / data.length;
  const grid = [0, .5, 1].map((f) => {
    const y = padT + f * plotH;
    return `<line class="chart-grid" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"/>`;
  }).join('');
  const bars = data.map((d, i) => {
    const v = num(d.value);
    const h = Math.max(3, (Math.abs(v) / range) * plotH);
    const x = padL + i * bw + bw * 0.16;
    const y = v >= 0 ? zeroY - h : zeroY;
    const shown = opts.money ? compactMoney(v) : v;
    const detail = `${chartLabel(d.label)}: ${opts.money ? money(v) : v}`;
    const labelY = v >= 0 ? y - 7 : y + h + 17;
    return `<g class="chart-point" tabindex="0" role="button" data-chart-detail="${esc(detail)}" aria-label="${esc(detail)}">
      <rect class="chart-hit" x="${(padL + i * bw).toFixed(1)}" y="${padT}" width="${bw.toFixed(1)}" height="${plotH}" fill="transparent"/>
      <rect class="chart-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.68).toFixed(1)}" height="${h.toFixed(1)}" rx="7" fill="${esc(d.color || '#2563eb')}"><title>${esc(detail)}</title></rect>
      <text class="chart-value" x="${(x + bw * 0.34).toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle">${esc(shown)}</text>
      <text class="chart-label" x="${(padL + i * bw + bw / 2).toFixed(1)}" y="${H - 14}" text-anchor="middle">${esc(chartLabel(d.label).slice(0, 12))}</text></g>`;
  }).join('');
  return chartWrap(`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title || 'Graph')}">
    ${grid}<line class="axis" x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}"/>${bars}</svg>`);
}
function groupedBarChart(labels, seriesA, seriesB, nameA, nameB) {
  const all = labels.map((label, i) => ({ label, a: num(seriesA[i]), b: num(seriesB[i]) }));
  const data = all.length > 6 ? all.slice(-6) : all; // phone par last 6 mahine saaf dikhen
  if (!data.length) return '<p class="muted">Abhi is graph ke liye data nahi hai.</p>';
  const W = 440; const H = 282; const padL = 8; const padR = 8; const padB = 42; const padT = 48;
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b]));
  const plotH = H - padB - padT;
  const bw = (W - padL - padR) / data.length;
  const grid = [0, .5, 1].map((f) => {
    const y = padT + f * plotH;
    return `<line class="chart-grid" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"/>`;
  }).join('');
  const bars = data.map((d, i) => {
    const x = padL + i * bw;
    const ha = Math.max(3, (d.a / max) * plotH);
    const hb = Math.max(3, (d.b / max) * plotH);
    const profit = d.a - d.b;
    const detail = `${chartLabel(d.label)} · ${nameA} ${money(d.a)} · ${nameB} ${money(d.b)} · Munafa ${money(profit)}`;
    return `<g class="chart-point" tabindex="0" role="button" data-chart-detail="${esc(detail)}" aria-label="${esc(detail)}">
      <rect class="chart-hit" x="${x.toFixed(1)}" y="${padT}" width="${bw.toFixed(1)}" height="${plotH}" fill="transparent"/>
      <rect class="chart-bar" x="${(x + bw * 0.10).toFixed(1)}" y="${(H - padB - ha).toFixed(1)}" width="${(bw * 0.36).toFixed(1)}" height="${ha.toFixed(1)}" rx="6" fill="#16a34a"><title>${esc(detail)}</title></rect>
      <rect class="chart-bar" x="${(x + bw * 0.54).toFixed(1)}" y="${(H - padB - hb).toFixed(1)}" width="${(bw * 0.36).toFixed(1)}" height="${hb.toFixed(1)}" rx="6" fill="#dc2626"><title>${esc(detail)}</title></rect>
      <text class="chart-value" x="${(x + bw * 0.28).toFixed(1)}" y="${(H - padB - ha - 6).toFixed(1)}" text-anchor="middle">${esc(compactMoney(d.a))}</text>
      <text class="chart-value" x="${(x + bw * 0.72).toFixed(1)}" y="${(H - padB - hb - 6).toFixed(1)}" text-anchor="middle">${esc(compactMoney(d.b))}</text>
      <text class="chart-label" x="${(x + bw / 2).toFixed(1)}" y="${H - 14}" text-anchor="middle">${esc(chartLabel(d.label).slice(0, 10))}</text></g>`;
  }).join('');
  return chartWrap(`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(nameA)} aur ${esc(nameB)} graph">
    <rect x="${padL}" y="8" width="15" height="15" rx="4" fill="#16a34a"/><text class="chart-legend" x="${padL + 21}" y="21">${esc(nameA)}</text>
    <rect x="${padL + 150}" y="8" width="15" height="15" rx="4" fill="#dc2626"/><text class="chart-legend" x="${padL + 171}" y="21">${esc(nameB)}</text>
    ${grid}<line class="axis" x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}"/>${bars}</svg>`,
    '👆 Mahine par tap karo — aamdani, kharcha aur munafa dikhega');
}
/* Chart tap detail: bar dabate hi neeche detail, koi popup nahi */
document.addEventListener('click', (e) => {
  const point = e.target.closest && e.target.closest('[data-chart-detail]');
  if (!point) return;
  const wrap = point.closest('.chart-wrap');
  const box = wrap && wrap.querySelector('.chart-detail');
  if (box) { box.textContent = '📌 ' + point.dataset.chartDetail; box.classList.add('show'); }
  $$('.chart-point.selected').forEach((el) => el.classList.remove('selected'));
  point.classList.add('selected');
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-chart-detail]')) {
    e.preventDefault(); e.target.dispatchEvent(new Event('click', { bubbles: true }));
  }
});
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
    const start = performance.now(); const dur = 320;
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
function openModal(title, bodyHtml, onSubmit, submitLabel, opts = {}) {
  // opts.sheet: bottom-sheet style hook (CSS alag se) — seat detail ke liye.
  $('#modalBackdrop').classList.toggle('seat-sheet-backdrop', Boolean(opts.sheet));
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
  if (first && window.innerWidth > 860) first.focus();
}
function modalError(msg) {
  const el = $('#modalError');
  if (el) { el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
  if (msg) toastErr(msg);
}
function closeModal() {
  $('#modalBackdrop').classList.add('hidden');
  $('#modalBackdrop').classList.remove('seat-sheet-backdrop');
  modalSubmit = null; seatModalId = null;
}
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
  ['signinForm', 'signupForm', 'studentForm', 'adminForm', 'forgotForm', 'resetConfirmForm'].forEach((id) =>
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
const resetTokenParam = new URLSearchParams(window.location.search).get('resetToken') || '';
const resetBackBtn = $('#resetBackBtn');
if (resetBackBtn) resetBackBtn.addEventListener('click', () => showAuthForm('signinForm'));
const resetConfirmForm = $('#resetConfirmForm');
if (resetConfirmForm) resetConfirmForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  if (fd.get('newPassword') !== fd.get('confirmPassword')) { showAuthError('Dono password same nahi hain.'); return; }
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; showAuthError(''); showAuthOk('');
  try {
    const data = await api('/api/auth/password-reset/confirm', {
      method: 'POST', body: { token: resetTokenParam, newPassword: fd.get('newPassword') },
    });
    showAuthOk(data.message || 'Password updated. Ab sign in karo.');
    history.replaceState(null, '', window.location.pathname);
    showAuthForm('signinForm');
  } catch (err) { showAuthError(err.message); } finally { btn.disabled = false; }
});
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
  ownerNotices = null; ownerNotifications = []; whatsappState = null; resetUiState();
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
    ['razorpay', '💳 Razorpay Payments', 'Online fee collection needs Razorpay key ID + secret. Until then, collect Cash/UPI manually and record it here.'],
    ['email', '✉️ Email / Password Reset', 'Password-reset and email receipts need an email provider (SMTP/API key).'],
    ['sms', '📱 SMS', 'SMS reminders/reset codes need an SMS provider account.'],
    ['customDomain', '🌐 Custom Domain', 'A custom domain needs DNS setup with your hosting provider.'],
  ];
  return `<div class="grid2">
    <div class="card flush"><h3>🖐️ Biometric / Access Device</h3>
      <p><span class="badge pending">Configuration only — live nahi hai</span></p>
      <p class="muted">Biometric attendance tabhi chalegi jab compatible device, vendor account/API credentials aur tested attendance sync setup hoga. Bina uske HML Library attendance ko automatic nahi dikhata.</p></div>
    <div class="card flush"><h3>💬 Simple WhatsApp</h3>
      <p><span class="badge paid">✓ Ready hai</span></p>
      <p class="muted">Koi setup nahi chahiye. WhatsApp button dabao, message ready milega, Send dabao.</p></div>
    ${rows.map(([key, title, hint]) => {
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
  resetUiState();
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
        <div><span>Branch</span>${esc(s.branch || '—')}</div>
        <div><span>Locker</span>${data.locker ? '🔐 Locker ' + esc(data.locker.label) : 'Not assigned'}</div>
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
    <div class="card focus-card"><h3>⏱️ Mera Focus Timer</h3>
      <p class="muted">25, 50, 90 ya custom minute select karo. Session complete/save karne par library record me save hoga.</p>
      <div class="chip-row">
        ${[25, 50, 90].map((mins) => `<button type="button" class="chip ${mins === 25 ? 'active' : ''}" data-student-focus="${mins}">${mins} min</button>`).join('')}
        <span class="focus-custom"><input id="studentFocusCustom" type="number" min="1" max="600" inputmode="numeric" placeholder="Custom">
        <button type="button" class="small-btn" id="studentFocusCustomBtn">Set</button></span>
      </div>
      <div id="studentFocusClock" class="focus-clock">25:00</div>
      <div class="progress"><div id="studentFocusProgress"></div></div>
      <div class="toolbar focus-actions">
        <button type="button" class="primary flush" id="studentFocusStart">Start Focus</button>
        <button type="button" class="small-btn" id="studentFocusSave">💾 Session Save Karo</button>
        <button type="button" class="ghost" id="studentFocusReset">↺ Reset</button>
      </div>
      <p id="studentFocusMsg" role="status"></p>
      <h4>Mere Focus Sessions</h4>
      ${(data.focusSessions || []).length ? (data.focusSessions || []).slice(0, 10).map((f) =>
        `<p>⏱️ ${num(f.minutes)} min <span class="muted">· ${esc(f.date || '')}${f.completed ? ' · complete ✓' : ''}</span></p>`).join('')
        : '<p class="muted">Abhi koi focus session save nahi hua.</p>'}
    </div>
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
        <label><span>Monthly Fee (${esc(currency)})</span><input id="stuCalcFee" type="number" min="0" step="any" inputmode="decimal" value="${num(s.fee) || 1000}"></label>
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

  // Student focus timer (server-saved sessions).
  let stuFocus = { planned: 25, remaining: 25 * 60, running: false, startedAt: '', interval: null };
  const paintStuFocus = () => {
    const clock = $('#studentFocusClock'); if (!clock) { clearInterval(stuFocus.interval); return; }
    clock.textContent = focusClock(stuFocus.remaining);
    $('#studentFocusProgress').style.width = `${Math.min(100, Math.max(0, (1 - stuFocus.remaining / (stuFocus.planned * 60)) * 100))}%`;
    $('#studentFocusStart').textContent = stuFocus.running ? '⏸ Pause'
      : (stuFocus.remaining < stuFocus.planned * 60 ? 'Resume' : 'Start Focus');
  };
  const saveStuFocus = async (completed) => {
    const elapsed = Math.round(((stuFocus.planned * 60 - stuFocus.remaining) / 60) * 10) / 10;
    if (elapsed <= 0) { $('#studentFocusMsg').textContent = 'Timer thoda chalao, fir save karo.'; return; }
    try {
      await api('/api/student/focus-session', { method: 'POST', body: {
        plannedMinutes: stuFocus.planned, minutes: completed ? stuFocus.planned : elapsed,
        startedAt: stuFocus.startedAt, completed,
      } });
      toastOk('Focus session save ho gaya ✓');
      await loadStudentPortal();
    } catch (err) { $('#studentFocusMsg').textContent = 'Save nahi hua: ' + err.message; }
  };
  $$('[data-student-focus]').forEach((b) => b.addEventListener('click', () => {
    clearInterval(stuFocus.interval); stuFocus = { planned: Number(b.dataset.studentFocus), remaining: Number(b.dataset.studentFocus) * 60, running: false, startedAt: '', interval: null };
    $$('[data-student-focus]').forEach((x) => x.classList.toggle('active', x === b)); paintStuFocus();
  }));
  $('#studentFocusCustomBtn').addEventListener('click', () => {
    const mins = Math.min(600, Math.max(1, Math.round(num($('#studentFocusCustom').value)) || 25));
    clearInterval(stuFocus.interval); stuFocus = { planned: mins, remaining: mins * 60, running: false, startedAt: '', interval: null }; paintStuFocus();
  });
  $('#studentFocusStart').addEventListener('click', () => {
    if (stuFocus.running) { clearInterval(stuFocus.interval); stuFocus.running = false; paintStuFocus(); return; }
    if (!stuFocus.startedAt) stuFocus.startedAt = new Date().toISOString();
    stuFocus.running = true;
    stuFocus.interval = setInterval(async () => {
      stuFocus.remaining -= 1;
      if (stuFocus.remaining <= 0) {
        stuFocus.remaining = 0; clearInterval(stuFocus.interval); stuFocus.running = false; paintStuFocus();
        await saveStuFocus(true); return;
      }
      paintStuFocus();
    }, 1000);
    paintStuFocus();
  });
  $('#studentFocusSave').addEventListener('click', async () => {
    clearInterval(stuFocus.interval); stuFocus.running = false; await saveStuFocus(false);
  });
  $('#studentFocusReset').addEventListener('click', () => {
    clearInterval(stuFocus.interval); stuFocus.remaining = stuFocus.planned * 60; stuFocus.running = false; stuFocus.startedAt = ''; paintStuFocus();
  });
  paintStuFocus();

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
const saveStatusEl = $('#saveStatus');
if (saveStatusEl) saveStatusEl.addEventListener('click', async () => {
  if (!lastSaveFailed || !workspace) return;
  const ok = await saveWorkspace('Saved ✓');
  if (ok) renderDashboard();
});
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
  const enqNav = $('#enquiriesNavBtn');
  const dueEnquiries = workspace.enquiries.filter((e) => !['converted', 'lost'].includes(e.status) && e.followUpDate && e.followUpDate <= today()).length;
  if (enqNav) enqNav.textContent = dueEnquiries ? `📞 Enquiries (${dueEnquiries} follow-up)` : '📞 Enquiries';
  const waNav = $('#whatsappNavBtn');
  if (waNav) waNav.textContent = waToday ? `💬 WhatsApp Reminders (${waToday} aaj)` : '💬 WhatsApp Reminders';
  $$('#mobileNav [data-mobile-section]').forEach((b) => b.classList.toggle('active', b.dataset.mobileSection === section));
  renderOwnerNotice();
  const renderers = {
    overview: renderOverview, seats: renderSeats, students: renderStudents,
    branches: renderBranches, enquiries: renderEnquiries, focus: renderFocus, shifts: renderShifts,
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
  window.scrollTo(0, 0);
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
  const waToday = waQueueTodayCount();
  const dueTodayCount = reminders.filter((s) => s.dueDate === today()).length;
  const setupSteps = [
    { done: workspace.seatLayout.seats.length > 0, label: `Seats set karo (${workspace.seatLayout.seats.length} seats ready)`, go: 'seats', btn: '🪑 Seat Map' },
    { done: workspace.students.length > 0, label: `Students add karo (${workspace.students.length} added)`, go: 'students', btn: '🎓 Add Student' },
    { done: workspace.shifts.length > 0, label: `Shifts check karo (${workspace.shifts.map((s) => s.name).join(', ')})`, go: 'shifts', btn: '🕐 Shifts' },
    { done: true, label: 'Simple WhatsApp ready hai — button dabao, message ready, Send dabao', go: 'whatsapp', btn: '💬 WhatsApp' },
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
          <span>${waToday ? `${waToday} reminder aaj bhejna hai` : reminders.length ? `${reminders.length} student ki fees due hai` : 'Abhi koi reminder nahi'}${dueTodayCount ? ` · ${dueTodayCount} ki due date aaj hai` : ''}</span>
          <span class="action-cta">WhatsApp Kholo →</span></button>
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
    <div class="card chart-card"><h3>🪑 Seats Kitni Bhari Hain?</h3>
      <div class="progress" role="progressbar" aria-valuenow="${k.occupancyPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Seat occupancy">
        <div id="occupancyBar"></div></div>
      <p>${legendHtml()}</p>
      ${barChart([
        { label: '♂ Boy', value: seatCounts.boy, color: c.male },
        { label: '♀ Girl', value: seatCounts.girl, color: c.female },
        { label: '✓ Khaali', value: seatCounts.available, color: c.available },
        { label: '◐ Reserved', value: seatCounts.reserved, color: c.reserved },
        { label: '✕ Band', value: seatCounts.unavailable, color: c.unavailable },
      ], { title: 'Seat graph' })}
      <div class="toolbar">
        <button type="button" class="small-btn" data-go="seats">🪑 Open Seat Map</button>
        <button type="button" class="small-btn" data-go="students">🎓 Students</button>
        <button type="button" class="small-btn" data-go="fees">💰 Collect Fees</button>
        <button type="button" class="small-btn" data-go="finance">📈 Finance</button>
      </div>
    </div>
    <div class="card chart-card"><h3>📈 Pichhle 6 Mahine — Aamdani vs Kharcha</h3>
      ${groupedBarChart(monthly.map((m) => m.month), monthly.map((m) => m.income), monthly.map((m) => m.expense), 'Aamdani', 'Kharcha')}
      <h4 class="chart-subtitle">💰 Munafa (Profit) har mahine</h4>
      ${barChart(monthly.map((m) => ({ label: m.month, value: m.profit, color: m.profit >= 0 ? '#16a34a' : '#dc2626' })), { money: true, title: 'Munafa graph' })}
    </div>
    ${reminders.length ? `<div class="card"><h3>🔔 Fee Reminders (${reminders.length}${overdue.length ? ` · ${overdue.length} overdue` : ''})</h3>
      ${tableWrap(`<table><tr><th>Student</th><th>Due</th><th>Due Date</th><th>Action</th></tr>
      ${reminders.slice(0, 10).map((s) => `<tr class="${s.overdue ? 'overdue-row' : s.dueSoon ? 'duesoon-row' : ''}">
        <td>${nameHtml(s)} <span class="muted">(${esc(s.studentId)})</span></td>
        <td><span class="badge ${s.overdue ? 'overdue' : 'due'}">${s.overdue ? `⚠ Overdue ${s.daysOverdue}d · ` : ''}${money(s.dueAmount)}</span></td>
        <td>${esc(s.dueDate || '—')}</td>
        <td>${waActionHtml(s, { label: '💬 WhatsApp Reminder', reminder: true })}</td></tr>`).join('')}
      </table>`)}
      <p class="hint">WhatsApp button dabao, message ready milega, Send dabao.</p>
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
  const seatQ = seatSearch.trim().toLowerCase();
  const visible = layout.seats.filter((s) => {
    if (seatFloorFilter && s.floor !== seatFloorFilter) return false;
    if (seatSectionFilter && s.section !== seatSectionFilter) return false;
    if (seatStatusFilter && seatState(s).key !== seatStatusFilter) return false;
    if (!seatQ) return true;
    const occ = seatState(s).occupant;
    return [s.label, 'seat ' + s.label, s.floor, s.section, s.row,
      occ && occ.name, occ && occ.studentId, occ && occ.phone, occ && occ.shift]
      .filter(Boolean).join(' ').toLowerCase().includes(seatQ);
  });
  const statusCounts = { '': layout.seats.length };
  layout.seats.forEach((s) => { const k2 = seatState(s).key; statusCounts[k2] = (statusCounts[k2] || 0) + 1; });
  const groups = new Map();
  visible.forEach((seat) => {
    const key = [seat.floor, seat.section, seat.row].filter(Boolean).join(' · ') || 'All Seats';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(seat);
  });
  /* Clean tile: status icon + seat number + student full name clearly.
     No arrows, no buttons, no fees/details on the tile — poori detail
     tile tap karne par seat detail sheet mein khulti hai. */
  const seatCard = (seat) => {
    const st = seatState(seat);
    const s = st.occupant;
    const tileName = s ? String(s.name || '').trim()
      : st.key === 'reserved' ? 'Reserved'
      : st.key === 'unavailable' ? 'Band Hai'
      : 'Khaali';
    const tip = `Seat ${seat.label} · ${st.label}${s ? ' · ' + s.name + ' (' + s.studentId + ', ' + s.shift + ')' : ''} — tap for details`;
    const outsideLabel = `Seat ${seat.label} • ${tileName}`;
    return `<div class="seat-wrap">
      <div class="seat seat-tile ${st.key}" draggable="true" data-seat-card="${esc(seat.id)}" title="${esc(tip)}"
          role="button" tabindex="0" aria-label="${esc(tip)}">
        <span class="seat-tile-icon" aria-hidden="true">${st.icon}</span>
        <span class="seat-tile-no"><small>Seat</small>${esc(seat.label)}</span>
        <span class="seat-tile-name">${esc(tileName)}</span>
      </div>
      <div class="seat-outside-label" aria-hidden="true">${esc(outsideLabel)}</div>
    </div>`;
  };
  const occupiedCount = (statusCounts.boy || 0) + (statusCounts.girl || 0) + (statusCounts.unknown || 0);
  const vacantCount = statusCounts.available || 0;
  const occupancyPct = layout.seats.length ? Math.round((occupiedCount / layout.seats.length) * 100) : 0;
  const tabRow = (label, values, current, attr) => values.length ? `
    <div class="seat-tab-row"><span>${label}</span><div class="chip-row flush" role="group" aria-label="${label} filter">
      <button type="button" class="chip ${!current ? 'active' : ''}" data-${attr}="" aria-pressed="${!current}">Sab</button>
      ${values.map((v) => `<button type="button" class="chip ${current === v ? 'active' : ''}" data-${attr}="${esc(v)}" aria-pressed="${current === v}">${esc(v)}</button>`).join('')}
    </div></div>` : '';
  $('#dashboardContent').innerHTML = `
    <h2>🪑 Seat Map — ${esc(seatShift)} Shift</h2>
    <div class="seat-summary" aria-label="Seat summary">
      <button type="button" class="summary-tile" data-seat-filter=""><strong>${layout.seats.length}</strong><span>Sab seats</span></button>
      <button type="button" class="summary-tile paid" data-seat-filter="available"><strong>✓ ${vacantCount}</strong><span>Khaali · Green</span></button>
      <button type="button" class="summary-tile boy" data-seat-filter="boy"><strong>♂ ${statusCounts.boy || 0}</strong><span>Boy · Red</span></button>
      <button type="button" class="summary-tile girl" data-seat-filter="girl"><strong>♀ ${statusCounts.girl || 0}</strong><span>Girl · Blue</span></button>
      <button type="button" class="summary-tile due" data-seat-filter="reserved"><strong>◐ ${statusCounts.reserved || 0}</strong><span>Reserved · Yellow</span></button>
      <button type="button" class="summary-tile" data-seat-filter="unavailable"><strong>✕ ${statusCounts.unavailable || 0}</strong><span>Unavailable · Grey</span></button>
    </div>
    <div class="card seat-control-card seat-sticky">
      <div class="toolbar flush">
        <label>Shift <select id="seatShiftSelect" aria-label="Shift filter">
          ${workspace.shifts.map((sh) => `<option ${sh.name === seatShift ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>
        <span class="muted"><strong>${occupiedCount}/${layout.seats.length}</strong> seats bhari hain (${occupancyPct}%) · <strong>${vacantCount}</strong> khaali · ${visible.length} dikh rahi hain</span>
      </div>
      <label class="seat-search"><span>🔎 Seat ya student dhundo</span>
        <input id="seatSearch" type="search" inputmode="search" autocomplete="off"
          placeholder="Seat number, naam, ID ya mobile likho…" value="${esc(seatSearch)}"
          aria-label="Seat ya student search karo"></label>
      <div class="progress seat-occupancy" role="progressbar" aria-valuenow="${occupancyPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Seat occupancy">
        <div id="seatOccupancyBar"></div></div>
      <p>${legendHtml()}</p>
      ${tabRow('Floor', floors, seatFloorFilter, 'seat-floor-tab')}
      ${tabRow('Section', sectionsList, seatSectionFilter, 'seat-section-tab')}
      <div class="chip-row flush" role="group" aria-label="Filter seats by status">
        ${[['', 'Sab Seats'], ['available', '✓ Khaali (Green)'], ['boy', '♂ Boy (Red)'], ['girl', '♀ Girl (Blue)'], ['reserved', '◐ Reserved'], ['unavailable', '✕ Unavailable']]
          .map(([key, label]) => `<button type="button" class="chip ${seatStatusFilter === key ? 'active' : ''}" data-seat-filter="${key}" aria-pressed="${seatStatusFilter === key}">${label} (${statusCounts[key] || 0})</button>`).join('')}
      </div>
      <p class="muted flush">Seat par tap karo — poori detail wahi khulegi: student, fees, WhatsApp, seat change, sab kuch. Computer par drag karke seat aage-peeche bhi kar sakte ho.</p>
    </div>
    <div class="cinema-screen" aria-hidden="true"><span>🎬 Library Entrance / Front Side</span></div>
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
      `<section class="card seat-group"><h3 class="seat-group-title">🪑 ${esc(title)} <span class="muted">(${seats.length} seats)</span></h3><div class="seat-grid">${seats.map(seatCard).join('')}</div></section>`).join('')
      : `<div class="card empty-state"><h3>🪑 Kuch nahi mila</h3><p class="muted">Search ya filter badal kar dekho, ya nayi seat add karo.</p>
        <button type="button" class="small-btn" id="clearSeatFilters">Sab seats dikhao</button></div>`}`;

  $$('[data-seat-filter]').forEach((b) => b.addEventListener('click', () => { seatStatusFilter = b.dataset.seatFilter; renderSeats(); }));
  const clearSeatBtn = $('#clearSeatFilters');
  if (clearSeatBtn) clearSeatBtn.addEventListener('click', () => { seatStatusFilter = ''; seatFloorFilter = ''; seatSectionFilter = ''; seatSearch = ''; renderSeats(); });
  const occBar = $('#seatOccupancyBar');
  if (occBar) requestAnimationFrame(() => { occBar.style.width = occupancyPct + '%'; });
  $('#seatShiftSelect').addEventListener('change', (e) => { seatShift = e.target.value; renderSeats(); });
  const onSeatSearch = debounce(() => {
    const pos = ($('#seatSearch') || {}).selectionStart;
    renderSeats();
    const input = $('#seatSearch');
    if (input) { input.focus(); try { input.setSelectionRange(pos, pos); } catch (_) {} }
  }, 80);
  const seatSearchInput = $('#seatSearch');
  if (seatSearchInput) seatSearchInput.addEventListener('input', (e) => { seatSearch = e.target.value; onSeatSearch(); });
  $$('[data-seat-floor-tab]').forEach((b) => b.addEventListener('click', () => { seatFloorFilter = b.dataset.seatFloorTab; renderSeats(); }));
  $$('[data-seat-section-tab]').forEach((b) => b.addEventListener('click', () => { seatSectionFilter = b.dataset.seatSectionTab; renderSeats(); }));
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
      const ok = await saveWorkspace('Seat added ✓'); renderDashboard(); return ok;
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
      const ok = await saveWorkspace(`${singular} added ✓`); renderDashboard(); return ok;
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
    card.addEventListener('click', () => openSeatDetails(card.dataset.seatCard));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSeatDetails(card.dataset.seatCard); }
    });
  });
}
function openSeatDetails(seatId) {
  const seat = workspace.seatLayout.seats.find((s) => s.id === seatId);
  if (!seat) return;
  seatModalId = seat.id;
  const st = seatState(seat);
  const occupant = st.occupant;
  const seatPlace = [seat.floor, seat.section, seat.row].filter(Boolean).join(' · ');
  const otherShiftOccupants = activeStudents().filter((s) =>
    ((s.seatId && s.seatId === seat.id) || (!s.seatId && String(s.seat) === String(seat.label))) &&
    (!occupant || s.studentId !== occupant.studentId));
  const assignable = activeStudents()
    .filter((s) => !occupant || s.studentId !== occupant.studentId)
    .sort((a, b) => ((a.seat || a.seatId) ? 1 : 0) - ((b.seat || b.seatId) ? 1 : 0)
      || (a.shift === seatShift ? 0 : 1) - (b.shift === seatShift ? 0 : 1)
      || String(a.name).localeCompare(String(b.name)));

  /* Occupied: poori student detail sheet ke andar. */
  let occupantHtml = '';
  if (occupant) {
    const att = workspace.attendance.filter((a) => a.studentId === occupant.studentId);
    const present = att.filter((a) => a.status === 'present').length;
    const absent = att.filter((a) => a.status === 'absent').length;
    const attPct = att.length ? Math.round((present / att.length) * 100) : null;
    const todayAtt = att.find((a) => a.date === today());
    const fs = feeStatusOf(occupant);
    occupantHtml = `<div class="card flush-y seat-detail-student">
      <div class="student-card-top">
        <span class="student-avatar ${genderOf(occupant)}" aria-hidden="true">${esc(initialsOf(occupant.name))}</span>
        <div class="student-card-name">
          <strong>${nameHtml(occupant)}</strong>
          <span class="muted">${esc(occupant.studentId)} · Seat ${esc(seat.label)}${seatPlace ? ' · ' + esc(seatPlace) : ''}</span>
        </div>
        <span class="badge ${fs.key}">${esc(fs.label)}</span>
      </div>
      <div class="kv seat-detail-kv">
        <div><span>📱 Mobile</span>${esc(occupant.phone || 'Number nahi hai')}</div>
        <div><span>🕐 Shift</span>${esc(occupant.shift || '—')}</div>
        <div><span>🎓 Admission</span>${esc(occupant.admissionDate || occupant.joinedDate || '—')}</div>
        <div><span>🪑 Seat</span>Seat ${esc(seat.label)}${seat.floor ? ' · Floor: ' + esc(seat.floor) : ''}${seat.section ? ' · Section: ' + esc(seat.section) : ''}${seat.row ? ' · Row: ' + esc(seat.row) : ''}</div>
        <div><span>💰 Fee</span>${money(occupant.fee)}</div>
        <div><span>✅ Paid</span>${money(occupant.paidAmount)}</div>
        <div><span>${dueOf(occupant) > 0 ? '⚠️ Due' : '✅ Due'}</span>${dueOf(occupant) > 0 ? money(dueOf(occupant)) : 'Kuch due nahi'}${advanceOf(occupant) > 0 ? ' · Advance ' + money(advanceOf(occupant)) : ''}</div>
        <div><span>📅 Due Date</span>${esc(occupant.dueDate || '—')}</div>
        <div><span>✅ Attendance</span>${att.length
          ? `${present} present · ${absent} absent (${attPct}%)${todayAtt ? ' · Aaj: ' + (todayAtt.status === 'present' ? 'Present ✓' : 'Absent') : ' · Aaj mark nahi hua'}`
          : 'Abhi attendance mark nahi hui'}</div>
      </div>
      <div class="actions seat-detail-actions">
        ${waActionHtml(occupant, { label: dueOf(occupant) > 0 ? '💬 WhatsApp Reminder Bhejo' : '💬 WhatsApp', reminder: dueOf(occupant) > 0 })}
        ${waPhoneValid(occupant.phone) ? `<a class="small-btn call-btn" href="tel:+${waPhone(occupant.phone)}">📞 Call Karo</a>` : ''}
        <button type="button" class="small-btn" id="seatEditStudent">✏️ Edit Student</button>
        <button type="button" class="small-btn" id="seatCollectFee">💰 Collect Fee</button>
        <button type="button" class="small-btn" id="seatChangeSeat">🔄 Change Seat</button>
        <button type="button" class="danger-btn" id="seatUnassign">Seat se Hatao</button>
      </div>
    </div>`;
  } else if (seat.status === 'reserved') {
    occupantHtml = `<div class="card flush-y seat-detail-empty">
      <h4>◐ Seat ${esc(seat.label)} Reserved hai (Yellow)</h4>
      <p class="muted">Is shift (${esc(seatShift)}) mein koi student nahi baitha hai. Neeche se student bitha sakte ho, ya seat ko Available kar do.</p>
      <div class="actions"><button type="button" class="small-btn" id="seatMakeAvailable">✓ Available Karo (Green)</button></div>
    </div>`;
  } else if (seat.status === 'unavailable') {
    occupantHtml = `<div class="card flush-y seat-detail-empty">
      <h4>✕ Seat ${esc(seat.label)} Unavailable hai (Grey)</h4>
      <p class="muted">Ye seat band hai — student bithane se pehle Available karo.</p>
      <div class="actions"><button type="button" class="small-btn" id="seatMakeAvailable">✓ Available Karo (Green)</button></div>
    </div>`;
  } else {
    occupantHtml = `<div class="card flush-y seat-detail-empty">
      <h4>✓ Seat ${esc(seat.label)} Khaali hai (Green)</h4>
      <p class="muted">Is shift (${esc(seatShift)}) mein koi student nahi hai. Neeche search karke student bitha do 👇</p>
    </div>`;
  }
  const otherShiftHtml = otherShiftOccupants.length
    ? `<p class="muted">🕐 Doosri shift mein is seat par: ${otherShiftOccupants.map((s) =>
        `${esc(s.name)} (${esc(s.studentId)}, ${esc(s.shift)})`).join(' · ')}</p>` : '';

  openModal(`Seat ${seat.label} — ${st.label}`, `
    <div class="seat-detail-sheet">
    <p>${legendHtml()}</p>
    ${occupantHtml}
    ${otherShiftHtml}
    <div class="seat-assign-box">
      <label><span>${occupant ? '🔄 Student Change Karo — doosra student bithao' : '➕ Student Bithao'} (bina seat wale pehle dikhenge)</span>
        <input type="search" id="seatAssignSearch" placeholder="🔎 Naam, ID ya mobile search karo…" aria-label="Search student to assign" autocomplete="off"></label>
      <div id="seatAssignList" class="seat-assign-list" role="listbox" aria-label="Students"></div>
      <button type="button" class="small-btn" id="seatAddNewStudent">➕ Naya Student Add Karke Bithao</button>
    </div>
    <h4>Seat ki setting</h4>
    <div class="grid2">
      <label><span>Seat Label / Number (rename)</span><input name="label" required value="${esc(seat.label)}"></label>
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
    </div>
  `, async (fd) => {
    if (!applySeatForm(fd)) return false;
    const ok = await saveWorkspace('Seat saved ✓'); renderDashboard(); return ok;
  }, 'Seat Save Karo', { sheet: true });

  /* Form mein typed rename/status/floor-section-row apply karo (assign ya
     Available karne par typed changes khoye nahi). Galat label = ruk jao. */
  function applySeatForm(fd) {
    const form = $('#modalForm');
    const get = (name) => fd ? fd.get(name) : (form && form.elements[name] ? form.elements[name].value : '');
    const label = String(get('label') || '').trim();
    if (!label) { modalError('Seat ka number/naam khaali nahi ho sakta.'); return false; }
    if (workspace.seatLayout.seats.some((s) => s.id !== seat.id && String(s.label) === label)) {
      modalError(`Seat "${label}" already exists.`); return false;
    }
    seat.label = label;
    seat.status = get('status') || seat.status;
    seat.floor = get('floor') || ''; seat.section = get('section') || ''; seat.row = get('row') || '';
    ['floors', 'sections', 'rows'].forEach((key, i) => {
      const v = [seat.floor, seat.section, seat.row][i];
      if (v && !workspace.seatLayout[key].includes(v)) workspace.seatLayout[key].push(v);
    });
    workspace.students.forEach((s) => {
      if (s.seatId === seat.id) s.seat = Number(label) || label;
    });
    return true;
  }

  const renderAssignList = () => {
    const q = ($('#seatAssignSearch').value || '').trim().toLowerCase();
    const list = assignable.filter((s) => !q ||
      [s.name, s.studentId, s.phone, s.shift].some((v) => String(v ?? '').toLowerCase().includes(q)));
    $('#seatAssignList').innerHTML = list.length
      ? list.slice(0, 50).map((s) => `<button type="button" class="seat-assign-item" data-assign-student="${esc(s.studentId)}" role="option">
          <span class="student-avatar ${genderOf(s)}" aria-hidden="true">${esc(initialsOf(s.name))}</span>
          <span class="seat-assign-main"><strong>${esc(s.name)}</strong>${genderBadge(s)}
            <span class="muted">${esc(s.studentId)} · ${esc(s.shift)}${s.seat ? ' · abhi Seat ' + esc(s.seat) : ' · seat nahi hai'}</span></span>
          <span class="seat-assign-cta">Bithao →</span></button>`).join('')
        + (list.length > 50 ? `<p class="muted">Aur ${list.length - 50} students hain — search karke dhoondho.</p>` : '')
      : '<p class="muted">Koi student nahi mila. Search badlo ya naya student add karo.</p>';
    $$('#seatAssignList [data-assign-student]').forEach((b) =>
      b.addEventListener('click', () => assignStudent(b.dataset.assignStudent, b)));
  };
  async function assignStudent(studentId, btn) {
    const student = workspace.students.find((s) => s.studentId === studentId);
    if (!student || (btn && btn.disabled)) return;
    if (!applySeatForm(null)) return;
    if (seat.status === 'unavailable') {
      modalError(`Seat ${seat.label} Unavailable (grey) hai. Pehle "✓ Available Karo" dabao, phir student bithao.`);
      return;
    }
    const clash = activeStudents().find((other) => other.studentId !== studentId &&
      ((other.seatId && other.seatId === seat.id) || String(other.seat) === String(seat.label)) &&
      shiftsOverlap(other.shift, student.shift) &&
      !(occupant && other.studentId === occupant.studentId));
    if (clash) { modalError(`Seat ${seat.label} is already taken by ${clash.name} (${clash.shift}).`); return; }
    if (btn) btn.disabled = true;
    if (occupant && occupant.studentId !== studentId && shiftsOverlap(occupant.shift, student.shift)) {
      occupant.seat = null; occupant.seatId = null;
      addHistory(occupant, `Removed from Seat ${seat.label} (reassigned)`);
    }
    student.seat = Number(seat.label) || seat.label;
    student.seatId = seat.id;
    addHistory(student, `Assigned Seat ${seat.label} (${student.shift})`);
    closeModal();
    await saveWorkspace(`${student.name} ko Seat ${seat.label} par bitha diya ✓`);
    renderDashboard();
  }
  $('#seatAssignSearch').addEventListener('input', debounce(renderAssignList, 60));
  renderAssignList();
  $('#seatAddNewStudent').addEventListener('click', () => {
    closeModal();
    openStudentModal(null, { seat: Number(seat.label) || seat.label, seatId: seat.id, shift: seatShift });
  });
  const makeAvailableBtn = $('#seatMakeAvailable');
  if (makeAvailableBtn) makeAvailableBtn.addEventListener('click', async () => {
    if (!applySeatForm(null)) return;
    seat.status = 'available';
    const ok = await saveWorkspace(`Seat ${seat.label} Available ho gayi ✓`);
    if (ok) { renderDashboard(); openSeatDetails(seat.id); }
  });
  const editBtn = $('#seatEditStudent');
  if (editBtn) editBtn.addEventListener('click', () => { closeModal(); openStudentModal(occupant, {}); });
  const collectBtn = $('#seatCollectFee');
  if (collectBtn) collectBtn.addEventListener('click', () => { closeModal(); openCollectFeeModal(occupant); });
  const changeSeatBtn = $('#seatChangeSeat');
  if (changeSeatBtn) changeSeatBtn.addEventListener('click', () => { closeModal(); openTransferModal(occupant); });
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
  const q = studentSearch.trim().toLowerCase();
  const all = workspace.students;
  const isInactive = (s) => s.membershipStatus === 'inactive' || s.membershipStatus === 'deactivated';
  const counts = {
    total: all.length,
    active: all.filter((s) => !isInactive(s)).length,
    boy: all.filter((s) => genderOf(s) === 'boy').length,
    girl: all.filter((s) => genderOf(s) === 'girl').length,
    due: all.filter((s) => !isInactive(s) && dueOf(s) > 0).length,
    overdue: all.filter((s) => !isInactive(s) && feeStatusOf(s).key === 'overdue').length,
    paid: all.filter((s) => !isInactive(s) && dueOf(s) === 0).length,
    dueAmount: all.filter((s) => !isInactive(s)).reduce((sum, s) => sum + dueOf(s), 0),
  };
  const filtered = all.filter((s) => {
    const haystack = [s.name, s.studentId, s.phone, s.email, s.seat, s.shift, s.branch]
      .map((v) => String(v ?? '').toLowerCase()).join(' ');
    const feeOk = !studentFeeFilter
      || (studentFeeFilter === 'due' && dueOf(s) > 0)
      || (studentFeeFilter === 'overdue' && feeStatusOf(s).key === 'overdue')
      || (studentFeeFilter === 'partial' && feeStatusOf(s).key === 'partial')
      || (studentFeeFilter === 'paid' && dueOf(s) === 0);
    return (!q || haystack.includes(q))
      && (!studentGenderFilter || genderOf(s) === studentGenderFilter)
      && feeOk
      && (!studentStatusFilter || (studentStatusFilter === 'inactive' ? isInactive(s) : !isInactive(s)))
      && (!studentShiftFilter || s.shift === studentShiftFilter)
      && (!studentBranchFilter || s.branch === studentBranchFilter);
  }).sort((a, b) => (isInactive(a) - isInactive(b))
    || (dueOf(b) - dueOf(a)) || String(a.name).localeCompare(String(b.name)));
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2)
    .map((part) => part[0]).join('').toUpperCase() || '?';
  const callHref = (phone) => (waPhoneValid(phone) ? `tel:+${waPhone(phone)}` : '');
  const studentCard = (s) => {
    const fs = feeStatusOf(s);
    const inactive = isInactive(s);
    const gender = genderOf(s);
    return `<article class="student-card ${gender} ${fs.key === 'overdue' ? 'overdue' : ''} ${inactive ? 'inactive' : ''}">
      <div class="student-card-top">
        <span class="student-avatar ${gender}" aria-hidden="true">${esc(initials(s.name))}</span>
        <div class="student-card-name">
          <strong>${nameHtml(s)}</strong>
          <span class="muted">${esc(s.studentId)}${inactive ? ' · Inactive' : ''}</span>
        </div>
        <span class="badge ${fs.key}">${esc(fs.label)}</span>
      </div>
      <div class="student-meta">
        <span>🪑 ${s.seat ? 'Seat ' + esc(s.seat) : 'Seat nahi mili'}</span>
        <span>🕐 ${esc(s.shift || '—')}</span>
        ${s.branch ? `<span>🏢 ${esc(s.branch)}</span>` : ''}
        <span>📱 ${esc(s.phone || 'Number nahi hai')}</span>
        ${s.dueDate ? `<span>📅 Due date: ${esc(s.dueDate)}</span>` : ''}
      </div>
      <div class="student-money">
        <span>Fee <strong>${money(s.fee)}</strong></span>
        <span>Paid <strong>${money(s.paidAmount)}</strong></span>
        <span class="${dueOf(s) > 0 ? 'due-amount' : 'paid-amount'}">${dueOf(s) > 0 ? 'Due ' + money(dueOf(s)) : '✓ Paid'}</span>
      </div>
      <div class="student-quick">
        ${waActionHtml(s, { label: dueOf(s) > 0 ? '💬 WhatsApp Reminder' : '💬 WhatsApp', reminder: dueOf(s) > 0 })}
        ${callHref(s.phone) ? `<a class="small-btn call-btn" href="${callHref(s.phone)}" aria-label="Call ${esc(s.name)}">📞 Call</a>` : ''}
        <button type="button" class="small-btn" data-collect-student="${esc(s.studentId)}">💰 Fees</button>
        <button type="button" class="small-btn" data-edit-student="${esc(s.studentId)}">✏️ Edit</button>
      </div>
      <div class="actions student-more">
        <button type="button" class="small-btn" data-history-student="${esc(s.studentId)}">History</button>
        <button type="button" class="small-btn" data-payments-student="${esc(s.studentId)}">Payments</button>
        <button type="button" class="small-btn" data-transfer-student="${esc(s.studentId)}">Seat/Shift Change</button>
        <button type="button" class="small-btn" data-toggle-student="${esc(s.studentId)}">${inactive ? 'Reactivate' : 'Deactivate'}</button>
        <button type="button" class="danger-btn" data-delete-student="${esc(s.studentId)}">Delete</button>
      </div>
    </article>`;
  };
  const chip = (group, value, label, active) =>
    `<button type="button" class="chip ${active ? 'active' : ''}" data-student-chip="${group}:${value}" aria-pressed="${active}">${label}</button>`;
  $('#dashboardContent').innerHTML = `
    <h2>🎓 Students (${filtered.length}/${all.length})</h2>
    <div class="student-summary" aria-label="Student summary">
      <button type="button" class="summary-tile" data-student-chip="all:"><strong>${counts.total}</strong><span>Sab students</span></button>
      <button type="button" class="summary-tile boy" data-student-chip="gender:boy"><strong>♂ ${counts.boy}</strong><span>Boys · Red</span></button>
      <button type="button" class="summary-tile girl" data-student-chip="gender:girl"><strong>♀ ${counts.girl}</strong><span>Girls · Blue</span></button>
      <button type="button" class="summary-tile due" data-student-chip="fee:due"><strong>${counts.due}</strong><span>Fees due · ${money(counts.dueAmount)}</span></button>
      <button type="button" class="summary-tile overdue" data-student-chip="fee:overdue"><strong>${counts.overdue}</strong><span>Overdue ⚠️</span></button>
      <button type="button" class="summary-tile paid" data-student-chip="fee:paid"><strong>${counts.paid}</strong><span>Paid ✓</span></button>
    </div>
    <p>${legendHtml()}</p>
    <div class="card student-tools">
      <div class="toolbar flush">
        <input id="studentSearch" type="search" placeholder="🔎 Naam, ID, mobile, seat search karo…" value="${esc(studentSearch)}" aria-label="Search students">
        <select id="studentShiftFilter" aria-label="Filter by shift"><option value="">Sab shifts</option>
          ${workspace.shifts.map((sh) => `<option ${sh.name === studentShiftFilter ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select>
        <select id="studentBranchFilter" aria-label="Filter by branch">${branchOptionsHtml(studentBranchFilter, true)}</select>
        <select id="studentStatusFilter" aria-label="Filter by membership">
          <option value="">Active + Inactive</option>
          <option value="active" ${studentStatusFilter === 'active' ? 'selected' : ''}>Sirf Active</option>
          <option value="inactive" ${studentStatusFilter === 'inactive' ? 'selected' : ''}>Sirf Inactive</option>
        </select>
        <button type="button" class="primary flush" id="addStudent">➕ Student Add Karo</button>
      </div>
      <div class="chip-row flush" role="group" aria-label="Student filters">
        ${chip('all', '', 'Sab', !studentGenderFilter && !studentFeeFilter)}
        ${chip('gender', 'boy', `♂ Boys Red (${counts.boy})`, studentGenderFilter === 'boy')}
        ${chip('gender', 'girl', `♀ Girls Blue (${counts.girl})`, studentGenderFilter === 'girl')}
        ${chip('fee', 'due', `💰 Fees Due (${counts.due})`, studentFeeFilter === 'due')}
        ${chip('fee', 'overdue', `⚠️ Overdue (${counts.overdue})`, studentFeeFilter === 'overdue')}
        ${chip('fee', 'partial', '◐ Partial Paid', studentFeeFilter === 'partial')}
        ${chip('fee', 'paid', `✓ Paid (${counts.paid})`, studentFeeFilter === 'paid')}
      </div>
      <div class="toolbar flush">
        <button type="button" class="small-btn" id="exportStudentsCsv">⬇ CSV</button>
        <button type="button" class="small-btn" id="exportStudentsXls">⬇ Excel (.xls)</button>
        <button type="button" class="small-btn" id="printStudentsBtn">🖨 Print / PDF</button>
        <span class="muted">${filtered.length} student dikh rahe hain</span>
      </div>
    </div>
    ${all.length
      ? (filtered.length ? `<div class="student-grid">${filtered.map(studentCard).join('')}</div>`
        : `<div class="card empty-state"><h3>🔎 Koi student nahi mila</h3><p class="muted">Search ya filter badal kar dekho.</p>
            <button type="button" class="small-btn" id="clearStudentFilters">Sab students dikhao</button></div>`)
      : `<div class="card empty-state"><h3>🎓 Abhi koi student nahi hai</h3>
          <p class="muted">Pehla student add karo — use Student ID milega (jaise STU-001) Student Portal ke liye. Boy = red seat ♂, Girl = blue seat ♀.</p>
          <button type="button" class="primary flush" id="emptyAddStudent">➕ Pehla Student Add Karo</button></div>`}`;
  const onStudentSearch = debounce(() => {
    if (section !== 'students') return;
    const pos = ($('#studentSearch') || {}).selectionStart;
    renderStudents();
    const input = $('#studentSearch');
    if (input) { input.focus(); try { input.setSelectionRange(pos, pos); } catch (_) {} }
  }, 90);
  $('#studentSearch').addEventListener('input', (e) => { studentSearch = e.target.value; onStudentSearch(); });
  $('#studentStatusFilter').addEventListener('change', (e) => { studentStatusFilter = e.target.value; renderStudents(); });
  $('#studentShiftFilter').addEventListener('change', (e) => { studentShiftFilter = e.target.value; renderStudents(); });
  $('#studentBranchFilter').addEventListener('change', (e) => { studentBranchFilter = e.target.value; renderStudents(); });
  $$('[data-student-chip]').forEach((b) => b.addEventListener('click', () => {
    const [group, value] = b.dataset.studentChip.split(':');
    if (group === 'all') { studentGenderFilter = ''; studentFeeFilter = ''; }
    if (group === 'gender') studentGenderFilter = studentGenderFilter === value ? '' : value;
    if (group === 'fee') studentFeeFilter = studentFeeFilter === value ? '' : value;
    renderStudents();
  }));
  $('#addStudent').addEventListener('click', () => openStudentModal(null, {}));
  const emptyAdd = $('#emptyAddStudent');
  if (emptyAdd) emptyAdd.addEventListener('click', () => openStudentModal(null, {}));
  const clearStu = $('#clearStudentFilters');
  if (clearStu) clearStu.addEventListener('click', () => {
    studentSearch = ''; studentStatusFilter = ''; studentShiftFilter = '';
    studentGenderFilter = ''; studentFeeFilter = ''; studentBranchFilter = ''; renderStudents();
  });
  $('#exportStudentsCsv').addEventListener('click', () => { download('students.csv', studentsCsv(), 'text/csv'); toastOk('Students CSV downloaded ✓'); });
  $('#exportStudentsXls').addEventListener('click', () => { download('students.xls', studentsXls(), 'application/vnd.ms-excel'); toastOk('Excel (.xls) file downloaded ✓'); });
  $('#printStudentsBtn').addEventListener('click', printStudents);
  const byId = (id) => workspace.students.find((s) => s.studentId === id);
  $$('[data-collect-student]').forEach((b) => b.addEventListener('click', () => openCollectFeeModal(byId(b.dataset.collectStudent))));
  $$('[data-edit-student]').forEach((b) => b.addEventListener('click', () => openStudentModal(byId(b.dataset.editStudent), {})));
  $$('[data-history-student]').forEach((b) => b.addEventListener('click', () => openStudentHistory(byId(b.dataset.historyStudent))));
  $$('[data-payments-student]').forEach((b) => b.addEventListener('click', () => openStudentPayments(byId(b.dataset.paymentsStudent))));
  $$('[data-transfer-student]').forEach((b) => b.addEventListener('click', () => openTransferModal(byId(b.dataset.transferStudent))));
  $$('[data-toggle-student]').forEach((b) => b.addEventListener('click', async () => {
    const s = byId(b.dataset.toggleStudent);
    const inactive = isInactive(s);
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
    name: preset.name || '', gender: '', phone: preset.phone || '', email: '', dob: '', address: '', emergencyContact: '',
    branch: preset.branch || '',
    seat: preset.seat || null, seatId: preset.seatId || null, shift: preset.shift || 'Full-Day',
    fee: '', paidAmount: 0, pendingDue: 0, feeCycleMonth: thisMonth(), securityDeposit: 0, dueDate: '', joinedDate: today(),
    membershipStatus: 'active', whatsappConsent: true, notes: '', history: [],
  };
  openModal(student ? `Edit Student (${student.studentId})` : 'Add Student', `
    ${branchDatalistHtml()}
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
      <label><span>Branch</span><input name="branch" list="hmlBranchList" value="${esc(s.branch || '')}" placeholder="Branch naam"></label>
      <label><span>Shift</span><select name="shift">${workspace.shifts.map((sh) =>
        `<option ${sh.name === s.shift ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>
      <label><span>Monthly Fee (${esc(cur())})</span><input name="fee" type="number" min="0" step="any" inputmode="decimal" required value="${esc(s.fee)}"></label>
      <label><span>Paid Amount (${esc(cur())}) — above fee = advance</span><input name="paidAmount" type="number" min="0" step="any" inputmode="decimal" value="${num(s.paidAmount)}"></label>
      <label><span>Security Deposit (${esc(cur())})</span><input name="securityDeposit" type="number" min="0" step="any" inputmode="decimal" value="${num(s.securityDeposit)}"></label>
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
    const phoneDigits = String(fd.get('phone') || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(phoneDigits)) {
      modalError('Sahi 10-digit mobile number dalo (jaise 9876543210). WhatsApp aur Student Portal isi number se chalega.');
      return false;
    }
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
      branch: fd.get('branch') || '',
      seat: seat ? (Number(seat.label) || seat.label) : null, seatId: seat ? seat.id : null,
      shift: shiftVal, fee: num(fd.get('fee')), paidAmount: num(fd.get('paidAmount')),
      pendingDue: student ? num(student.pendingDue) : 0,
      feeCycleMonth: student && student.feeCycleMonth ? student.feeCycleMonth : thisMonth(),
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
      if (!workspace.students.some((x) => x.id === record.id)) workspace.students.push(record); // retry-safe; server assigns STU-xxx ID
    }
    let ok = await saveWorkspace(student ? 'Student updated ✓' : 'Student added ✓');
    if (ok && !student && preset.enquiryId) {
      const savedStudent = workspace.students.find((x) => x.phone === record.phone && x.name === record.name);
      const enquiry = workspace.enquiries.find((x) => x.id === preset.enquiryId);
      if (enquiry) {
        enquiry.status = 'converted';
        enquiry.convertedStudentId = savedStudent ? savedStudent.studentId : '';
        ok = await saveWorkspace('Enquiry student me convert ho gayi ✓');
      }
    }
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
      `<li><span class="muted">${esc(String(h.date || '').slice(0, 10))}</span> — ${esc(h.text || h.note || h.event || '')}</li>`).join('')}</ul>`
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
    const ok = await saveWorkspace('Student transferred ✓'); renderDashboard(); return ok;
  }, 'Transfer');
}

/* ---------- HML branches & lockers ---------- */
let lockerSearch = ''; let lockerBranchFilter = ''; let lockerStatusFilter = '';
let enquirySearch = ''; let enquiryStatusFilter = ''; let enquiryBranchFilter = '';
const branchNames = () => [...new Set([
  ...workspace.branches.map((b) => b.name),
  ...workspace.students.map((s) => s.branch), ...workspace.lockers.map((l) => l.branch),
  ...workspace.enquiries.map((e) => e.branch),
].filter(Boolean))].sort((a, b) => a.localeCompare(b));
const branchOptionsHtml = (selected = '', includeAll = false) =>
  `${includeAll ? '<option value="">Sab branches</option>' : '<option value="">— Branch select karo —</option>'}` +
  branchNames().map((name) => `<option ${name === selected ? 'selected' : ''}>${esc(name)}</option>`).join('');
const branchDatalistHtml = () => `<datalist id="hmlBranchList">${branchNames().map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>`;

function openBranchModal(branch) {
  const b = branch || { name: '', address: '', phone: '', notes: '' };
  openModal(branch ? `Edit Branch — ${b.name}` : '🏢 Nayi Branch Add Karo', `
    <label><span>Branch Name *</span><input name="name" required value="${esc(b.name)}" placeholder="e.g. Main Branch / Sector 12"></label>
    <label><span>Address</span><textarea name="address" rows="2">${esc(b.address || '')}</textarea></label>
    <div class="grid2">
      <label><span>Phone / WhatsApp</span><input name="phone" inputmode="tel" value="${esc(b.phone || '')}"></label>
      <label><span>Notes</span><input name="notes" value="${esc(b.notes || '')}"></label>
    </div>`, async (fd) => {
    const name = String(fd.get('name') || '').trim();
    if (!name) { modalError('Branch name zaroori hai.'); return false; }
    if (workspace.branches.some((x) => x.id !== b.id && x.name.toLowerCase() === name.toLowerCase())) {
      modalError('Is naam ki branch pehle se hai.'); return false;
    }
    const oldName = b.name;
    const record = { id: b.id || uid('branch'), name, address: fd.get('address'), phone: fd.get('phone'), notes: fd.get('notes') };
    if (branch) {
      workspace.branches = workspace.branches.map((x) => (x.id === b.id ? record : x));
      if (oldName && oldName !== name) {
        workspace.students.forEach((s) => { if (s.branch === oldName) s.branch = name; });
        workspace.lockers.forEach((l) => { if (l.branch === oldName) l.branch = name; });
        workspace.enquiries.forEach((e) => { if (e.branch === oldName) e.branch = name; });
      }
    } else workspace.branches.push(record);
    const ok = await saveWorkspace(branch ? 'Branch updated ✓' : 'Branch add ho gayi ✓');
    renderDashboard(); return ok;
  }, branch ? 'Save Branch' : 'Branch Add Karo');
}

function openLockerModal(locker) {
  const l = locker || { label: '', branch: lockerBranchFilter || '', status: 'available', studentId: '', monthlyFee: 0, notes: '' };
  const assignedElsewhere = new Set(workspace.lockers.filter((x) => x.id !== l.id && x.status === 'assigned').map((x) => x.studentId));
  openModal(locker ? `Locker ${l.label}` : '🔐 Locker Add Karo', `
    ${branchDatalistHtml()}
    <div class="grid2">
      <label><span>Locker Number / Label *</span><input name="label" required value="${esc(l.label)}" placeholder="e.g. L-01"></label>
      <label><span>Branch</span><input name="branch" list="hmlBranchList" value="${esc(l.branch || '')}" placeholder="Branch naam"></label>
      <label><span>Status</span><select name="status">
        <option value="available" ${l.status === 'available' ? 'selected' : ''}>Available</option>
        <option value="assigned" ${l.status === 'assigned' ? 'selected' : ''}>Assigned</option>
        <option value="maintenance" ${l.status === 'maintenance' ? 'selected' : ''}>Maintenance / Band</option></select></label>
      <label><span>Student (Assigned ho to)</span><select name="studentId"><option value="">— Student select karo —</option>
        ${activeStudents().filter((s) => !assignedElsewhere.has(s.studentId)).map((s) =>
          `<option value="${esc(s.studentId)}" ${s.studentId === l.studentId ? 'selected' : ''}>${esc(s.name)} (${esc(s.studentId)})${s.branch ? ' · ' + esc(s.branch) : ''}</option>`).join('')}</select></label>
      <label><span>Monthly Locker Fee (${esc(cur())})</span><input name="monthlyFee" type="number" min="0" step="any" inputmode="decimal" value="${num(l.monthlyFee)}"></label>
      <label><span>Notes</span><input name="notes" value="${esc(l.notes || '')}"></label>
    </div>`, async (fd) => {
    const status = fd.get('status'); const studentId = fd.get('studentId') || '';
    if (status === 'assigned' && !studentId) { modalError('Assigned locker ke liye student select karo.'); return false; }
    const record = {
      id: l.id || uid('locker'), label: String(fd.get('label') || '').trim(), branch: fd.get('branch'),
      status, studentId: status === 'assigned' ? studentId : '',
      assignedDate: status === 'assigned' ? (l.assignedDate || today()) : '',
      monthlyFee: num(fd.get('monthlyFee')), notes: fd.get('notes'),
    };
    if (locker) workspace.lockers = workspace.lockers.map((x) => (x.id === l.id ? record : x));
    else workspace.lockers.push(record);
    const ok = await saveWorkspace('Locker saved ✓'); renderDashboard(); return ok;
  }, 'Locker Save Karo');
}

function renderBranches() {
  const q = lockerSearch.trim().toLowerCase();
  const studentById = new Map(workspace.students.map((s) => [s.studentId, s]));
  const lockers = workspace.lockers.filter((l) => {
    const s = studentById.get(l.studentId);
    const hay = [l.label, l.branch, l.status, s && s.name, s && s.studentId].join(' ').toLowerCase();
    return (!q || hay.includes(q)) && (!lockerBranchFilter || l.branch === lockerBranchFilter)
      && (!lockerStatusFilter || l.status === lockerStatusFilter);
  });
  const counts = {
    total: workspace.lockers.length,
    available: workspace.lockers.filter((l) => l.status === 'available').length,
    assigned: workspace.lockers.filter((l) => l.status === 'assigned').length,
    maintenance: workspace.lockers.filter((l) => l.status === 'maintenance').length,
  };
  $('#dashboardContent').innerHTML = `
    <h2>🏢 Branches &amp; 🔐 Lockers</h2>
    <div class="kpis">
      ${kpiCard('Branches', workspace.branches.length)}
      ${kpiCard('Total Lockers', counts.total)}
      ${kpiCard('Available Lockers', counts.available)}
      ${kpiCard('Assigned Lockers', counts.assigned)}
    </div>
    <div class="card"><div class="toolbar flush"><h3 class="flush">🏢 Meri Branches</h3>
      <button type="button" class="primary flush" id="addBranch">➕ Branch Add Karo</button></div>
      ${workspace.branches.length ? `<div class="hml-grid">${workspace.branches.map((b) => {
        const students = workspace.students.filter((s) => s.branch === b.name && s.membershipStatus === 'active').length;
        const branchLockers = workspace.lockers.filter((l) => l.branch === b.name);
        return `<article class="hml-card"><h3>🏢 ${esc(b.name)}</h3>
          ${b.address ? `<p class="muted">📍 ${esc(b.address)}</p>` : ''}
          ${b.phone ? `<p>📞 ${esc(b.phone)}</p>` : ''}
          <p><span class="badge active">${students} active students</span>
             <span class="badge available">${branchLockers.filter((l) => l.status === 'available').length}/${branchLockers.length} lockers available</span></p>
          <div class="actions">
            <button type="button" class="small-btn" data-branch-students="${esc(b.name)}">🎓 Students Dekho</button>
            <button type="button" class="small-btn" data-edit-branch="${esc(b.id)}">✏️ Edit</button>
            <button type="button" class="danger-btn" data-delete-branch="${esc(b.id)}">Delete</button>
          </div></article>`;
      }).join('')}</div>` : '<p class="muted">Abhi branch nahi hai. Pehli branch add karo — students, lockers aur enquiries me branch select kar sakoge.</p>'}
    </div>
    <div class="card"><h3>🔐 Locker Management</h3>
      <div class="toolbar flush">
        <input id="lockerSearch" type="search" placeholder="🔎 Locker, student ya branch search…" value="${esc(lockerSearch)}">
        <select id="lockerBranchFilter">${branchOptionsHtml(lockerBranchFilter, true)}</select>
        <select id="lockerStatusFilter"><option value="">Sab status</option>
          ${['available', 'assigned', 'maintenance'].map((st) => `<option value="${st}" ${lockerStatusFilter === st ? 'selected' : ''}>${st}</option>`).join('')}</select>
        <button type="button" class="primary flush" id="addLocker">➕ Locker Add Karo</button>
        <button type="button" class="small-btn" id="bulkLockers">➕ Ek Saath Kai Locker</button>
      </div>
      <p class="muted">${counts.available} available · ${counts.assigned} assigned · ${counts.maintenance} maintenance</p>
      ${lockers.length ? `<div class="hml-grid">${lockers.map((l) => {
        const s = studentById.get(l.studentId);
        return `<article class="hml-card locker-${esc(l.status)}">
          <h3>🔐 Locker ${esc(l.label)}</h3>
          <p><span class="badge ${l.status === 'assigned' ? 'pending' : l.status === 'available' ? 'available' : 'unavailable'}">${esc(l.status)}</span>
          ${l.branch ? `<span class="badge">🏢 ${esc(l.branch)}</span>` : ''}</p>
          ${s ? `<p>${nameHtml(s)}<br><span class="muted">${esc(s.studentId)} · ${esc(s.phone || '')}${l.assignedDate ? ' · Assigned ' + esc(l.assignedDate) : ''}</span></p>`
            : '<p class="muted">Koi student assigned nahi hai.</p>'}
          ${num(l.monthlyFee) ? `<p>Monthly fee: <strong>${money(l.monthlyFee)}</strong></p>` : ''}
          ${l.notes ? `<p class="muted">${esc(l.notes)}</p>` : ''}
          <div class="actions">
            <button type="button" class="small-btn" data-edit-locker="${esc(l.id)}">${l.status === 'assigned' ? '✏️ Change' : '👤 Assign / Edit'}</button>
            ${l.status === 'assigned' ? `<button type="button" class="small-btn" data-release-locker="${esc(l.id)}">↩ Release</button>` : ''}
            <button type="button" class="small-btn" data-maintenance-locker="${esc(l.id)}">${l.status === 'maintenance' ? '✓ Available Karo' : '🛠 Maintenance'}</button>
            <button type="button" class="danger-btn" data-delete-locker="${esc(l.id)}">Delete</button>
          </div></article>`;
      }).join('')}</div>` : '<p class="muted">Is filter me koi locker nahi mila.</p>'}
    </div>`;
  $('#addBranch').addEventListener('click', () => openBranchModal(null));
  $('#addLocker').addEventListener('click', () => openLockerModal(null));
  $('#bulkLockers').addEventListener('click', () => {
    openModal('🔐 Ek Saath Locker Add Karo', `${branchDatalistHtml()}
      <div class="grid3">
        <label><span>Prefix</span><input name="prefix" value="L-" required></label>
        <label><span>Start Number</span><input name="start" type="number" min="1" value="1" required></label>
        <label><span>Kitne Locker?</span><input name="count" type="number" min="1" max="500" value="20" required></label>
      </div>
      <label><span>Branch</span><input name="branch" list="hmlBranchList" value="${esc(lockerBranchFilter)}"></label>`,
    async (fd) => {
      const prefix = String(fd.get('prefix') || 'L-'); const start = Math.max(1, Math.round(num(fd.get('start')) || 1));
      const count = Math.min(500, Math.max(1, Math.round(num(fd.get('count')) || 1)));
      const existing = new Set(workspace.lockers.map((l) => `${l.branch}|${l.label}`.toLowerCase()));
      let added = 0;
      for (let i = 0; i < count; i += 1) {
        const label = prefix + String(start + i).padStart(2, '0');
        const key = `${fd.get('branch') || ''}|${label}`.toLowerCase();
        if (existing.has(key)) continue;
        workspace.lockers.push({ id: uid('locker'), label, branch: fd.get('branch') || '', status: 'available', studentId: '', assignedDate: '', monthlyFee: 0, notes: '' });
        added += 1;
      }
      const ok = await saveWorkspace(`${added} locker add ho gaye ✓`); renderDashboard(); return ok;
    }, 'Locker Add Karo');
  });
  const search = $('#lockerSearch');
  search.addEventListener('input', debounce(() => {
    lockerSearch = search.value; const pos = search.selectionStart; renderBranches();
    const input = $('#lockerSearch'); input.focus(); try { input.setSelectionRange(pos, pos); } catch (_) {}
  }, 90));
  $('#lockerBranchFilter').addEventListener('change', (e) => { lockerBranchFilter = e.target.value; renderBranches(); });
  $('#lockerStatusFilter').addEventListener('change', (e) => { lockerStatusFilter = e.target.value; renderBranches(); });
  $$('[data-edit-branch]').forEach((b) => b.addEventListener('click', () =>
    openBranchModal(workspace.branches.find((x) => x.id === b.dataset.editBranch))));
  $$('[data-delete-branch]').forEach((b) => b.addEventListener('click', async () => {
    const branch = workspace.branches.find((x) => x.id === b.dataset.deleteBranch);
    if (!confirm(`Branch "${branch.name}" delete karein? Students/lockers ka data delete nahi hoga, sirf branch list se hategi.`)) return;
    workspace.branches = workspace.branches.filter((x) => x.id !== branch.id);
    await saveWorkspace('Branch deleted ✓'); renderDashboard();
  }));
  $$('[data-branch-students]').forEach((b) => b.addEventListener('click', () => {
    studentBranchFilter = b.dataset.branchStudents; goSection('students');
  }));
  $$('[data-edit-locker]').forEach((b) => b.addEventListener('click', () =>
    openLockerModal(workspace.lockers.find((x) => x.id === b.dataset.editLocker))));
  $$('[data-release-locker]').forEach((b) => b.addEventListener('click', async () => {
    const l = workspace.lockers.find((x) => x.id === b.dataset.releaseLocker);
    l.status = 'available'; l.studentId = ''; l.assignedDate = '';
    await saveWorkspace(`Locker ${l.label} release ho gaya ✓`); renderDashboard();
  }));
  $$('[data-maintenance-locker]').forEach((b) => b.addEventListener('click', async () => {
    const l = workspace.lockers.find((x) => x.id === b.dataset.maintenanceLocker);
    if (l.status === 'assigned' && !confirm('Assigned locker maintenance me dalne se student hat jayega. Continue?')) return;
    l.status = l.status === 'maintenance' ? 'available' : 'maintenance';
    l.studentId = ''; l.assignedDate = '';
    await saveWorkspace('Locker status saved ✓'); renderDashboard();
  }));
  $$('[data-delete-locker]').forEach((b) => b.addEventListener('click', async () => {
    const l = workspace.lockers.find((x) => x.id === b.dataset.deleteLocker);
    if (!confirm(`Locker ${l.label} delete karein?`)) return;
    workspace.lockers = workspace.lockers.filter((x) => x.id !== l.id);
    await saveWorkspace('Locker deleted ✓'); renderDashboard();
  }));
}

/* ---------- HML enquiries / follow-ups ---------- */
const ENQUIRY_STATUSES = ['new', 'contacted', 'visit-scheduled', 'converted', 'lost'];
function openEnquiryModal(enquiry) {
  const e = enquiry || { name: '', mobile: '', source: 'Walk-in', interestedShift: '', branch: enquiryBranchFilter || '', followUpDate: today(), status: 'new', notes: '' };
  openModal(enquiry ? `Enquiry — ${e.name}` : '📞 Nayi Enquiry Add Karo', `
    ${branchDatalistHtml()}
    <div class="grid2">
      <label><span>Name *</span><input name="name" required value="${esc(e.name)}"></label>
      <label><span>Mobile Number *</span><input name="mobile" required inputmode="tel" value="${esc(e.mobile)}"></label>
      <label><span>Source</span><select name="source">
        ${['Walk-in', 'Phone Call', 'WhatsApp', 'Instagram', 'Google', 'Friend / Referral', 'Poster', 'Other'].map((src) =>
          `<option ${src === e.source ? 'selected' : ''}>${src}</option>`).join('')}</select></label>
      <label><span>Interested Shift</span><select name="interestedShift"><option value="">— Shift select karo —</option>
        ${workspace.shifts.map((sh) => `<option ${sh.name === e.interestedShift ? 'selected' : ''}>${esc(sh.name)}</option>`).join('')}</select></label>
      <label><span>Branch</span><input name="branch" list="hmlBranchList" value="${esc(e.branch || '')}"></label>
      <label><span>Follow-up Date</span><input name="followUpDate" type="date" value="${esc(e.followUpDate || '')}"></label>
      <label><span>Status</span><select name="status">
        ${ENQUIRY_STATUSES.map((st) => `<option value="${st}" ${st === e.status ? 'selected' : ''}>${st}</option>`).join('')}</select></label>
    </div>
    <label><span>Notes</span><textarea name="notes" rows="3">${esc(e.notes || '')}</textarea></label>`,
  async (fd) => {
    const record = {
      id: e.id || uid('enq'), name: fd.get('name'), mobile: fd.get('mobile'), source: fd.get('source'),
      interestedShift: fd.get('interestedShift'), branch: fd.get('branch'), followUpDate: fd.get('followUpDate'),
      status: fd.get('status'), notes: fd.get('notes'), createdAt: e.createdAt || new Date().toISOString(),
      convertedStudentId: e.convertedStudentId || '',
    };
    if (enquiry) workspace.enquiries = workspace.enquiries.map((x) => (x.id === e.id ? record : x));
    else workspace.enquiries.push(record);
    const ok = await saveWorkspace('Enquiry saved ✓'); renderDashboard(); return ok;
  }, 'Enquiry Save Karo');
}
function renderEnquiries() {
  const q = enquirySearch.trim().toLowerCase();
  const dueFollowUps = workspace.enquiries.filter((e) =>
    !['converted', 'lost'].includes(e.status) && e.followUpDate && e.followUpDate <= today());
  const list = workspace.enquiries.filter((e) => {
    const hay = [e.name, e.mobile, e.source, e.branch, e.interestedShift, e.status].join(' ').toLowerCase();
    return (!q || hay.includes(q)) && (!enquiryStatusFilter || e.status === enquiryStatusFilter)
      && (!enquiryBranchFilter || e.branch === enquiryBranchFilter);
  }).sort((a, b) => String(a.followUpDate || '9999').localeCompare(String(b.followUpDate || '9999')));
  $('#dashboardContent').innerHTML = `
    <h2>📞 Enquiries &amp; Follow-ups</h2>
    <div class="kpis">
      ${kpiCard('Total Enquiries', workspace.enquiries.length)}
      ${kpiCard('Aaj Follow-up Due', dueFollowUps.length)}
      ${kpiCard('Converted Students', workspace.enquiries.filter((e) => e.status === 'converted').length)}
      ${kpiCard('New Enquiries', workspace.enquiries.filter((e) => e.status === 'new').length)}
    </div>
    <div class="card"><div class="toolbar flush">
      <input id="enquirySearch" type="search" placeholder="🔎 Naam, mobile, source search…" value="${esc(enquirySearch)}">
      <select id="enquiryStatusFilter"><option value="">Sab status</option>
        ${ENQUIRY_STATUSES.map((st) => `<option value="${st}" ${enquiryStatusFilter === st ? 'selected' : ''}>${st}</option>`).join('')}</select>
      <select id="enquiryBranchFilter">${branchOptionsHtml(enquiryBranchFilter, true)}</select>
      <button type="button" class="primary flush" id="addEnquiry">➕ Enquiry Add Karo</button>
    </div>
    ${list.length ? `<div class="hml-grid">${list.map((e) => {
      const due = !['converted', 'lost'].includes(e.status) && e.followUpDate && e.followUpDate <= today();
      return `<article class="hml-card ${due ? 'followup-due' : ''}">
        <h3>${esc(e.name)} <span class="badge ${e.status === 'converted' ? 'paid' : e.status === 'lost' ? 'due' : 'pending'}">${esc(e.status)}</span></h3>
        <p>📱 ${esc(e.mobile)} · ${esc(e.source)}</p>
        <p class="muted">${e.branch ? '🏢 ' + esc(e.branch) + ' · ' : ''}${e.interestedShift ? '🕐 ' + esc(e.interestedShift) + ' · ' : ''}
          ${e.followUpDate ? (due ? '⚠️ Follow-up due: ' : '📅 Follow-up: ') + esc(e.followUpDate) : 'Follow-up date nahi hai'}</p>
        ${e.notes ? `<p>${esc(e.notes)}</p>` : ''}
        ${e.convertedStudentId ? `<p><span class="badge paid">Student ${esc(e.convertedStudentId)}</span></p>` : ''}
        <div class="actions">
          ${waAnchor(e.mobile, `Namaste ${e.name}, main ${workspace.settings.libraryName} se baat kar raha hu. Aapne library ke baare me enquiry ki thi. Kya aap visit / admission ke liye time confirm karenge?`, '💬 WhatsApp', 'small-btn wa-btn')}
          ${waPhoneValid(e.mobile) ? `<a class="small-btn" href="tel:+${waPhone(e.mobile)}">📞 Call</a>` : ''}
          <button type="button" class="small-btn" data-edit-enquiry="${esc(e.id)}">✏️ Edit</button>
          ${e.status !== 'converted' ? `<button type="button" class="approve-btn" data-convert-enquiry="${esc(e.id)}">🎓 Student Banao</button>` : ''}
          <button type="button" class="danger-btn" data-delete-enquiry="${esc(e.id)}">Delete</button>
        </div></article>`;
    }).join('')}</div>` : '<p class="muted">Is filter me koi enquiry nahi mili. Nayi enquiry add karo.</p>'}
    </div>`;
  $('#addEnquiry').addEventListener('click', () => openEnquiryModal(null));
  const search = $('#enquirySearch');
  search.addEventListener('input', debounce(() => {
    enquirySearch = search.value; const pos = search.selectionStart; renderEnquiries();
    const input = $('#enquirySearch'); input.focus(); try { input.setSelectionRange(pos, pos); } catch (_) {}
  }, 90));
  $('#enquiryStatusFilter').addEventListener('change', (ev) => { enquiryStatusFilter = ev.target.value; renderEnquiries(); });
  $('#enquiryBranchFilter').addEventListener('change', (ev) => { enquiryBranchFilter = ev.target.value; renderEnquiries(); });
  $$('[data-edit-enquiry]').forEach((b) => b.addEventListener('click', () =>
    openEnquiryModal(workspace.enquiries.find((x) => x.id === b.dataset.editEnquiry))));
  $$('[data-delete-enquiry]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Ye enquiry delete karein?')) return;
    workspace.enquiries = workspace.enquiries.filter((x) => x.id !== b.dataset.deleteEnquiry);
    await saveWorkspace('Enquiry deleted ✓'); renderDashboard();
  }));
  $$('[data-convert-enquiry]').forEach((b) => b.addEventListener('click', () => {
    const e = workspace.enquiries.find((x) => x.id === b.dataset.convertEnquiry);
    openStudentModal(null, {
      name: e.name, phone: e.mobile, branch: e.branch, shift: e.interestedShift || 'Full-Day', enquiryId: e.id,
    });
  }));
}

/* ---------- HML focus timer ---------- */
let focusState = { studentId: '', planned: 25, remaining: 25 * 60, running: false, startedAt: '', interval: null };
function focusClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
function stopFocusInterval() {
  if (focusState.interval) clearInterval(focusState.interval);
  focusState.interval = null; focusState.running = false;
}
function paintFocusTimer() {
  const clock = $('#focusClock'); const bar = $('#focusProgress');
  if (!clock) { stopFocusInterval(); return; }
  clock.textContent = focusClock(focusState.remaining);
  if (bar) bar.style.width = `${Math.min(100, Math.max(0, (1 - focusState.remaining / (focusState.planned * 60)) * 100))}%`;
  const startBtn = $('#focusStartPause');
  if (startBtn) startBtn.textContent = focusState.running ? '⏸ Pause' : (focusState.remaining < focusState.planned * 60 ? 'Resume' : 'Start Focus');
}
async function saveOwnerFocusSession(completed) {
  const elapsedMinutes = Math.round(((focusState.planned * 60 - focusState.remaining) / 60) * 10) / 10;
  if (!focusState.studentId || elapsedMinutes <= 0) return false;
  workspace.focusSessions.push({
    id: uid('focus'), studentId: focusState.studentId, plannedMinutes: focusState.planned,
    minutes: completed ? focusState.planned : elapsedMinutes, date: today(),
    startedAt: focusState.startedAt || new Date().toISOString(), endedAt: new Date().toISOString(), completed,
  });
  return saveWorkspace(completed ? '🎉 Focus session complete aur save ho gaya ✓' : 'Focus session save ho gaya ✓');
}
function renderFocus() {
  if (!focusState.studentId && activeStudents().length) focusState.studentId = activeStudents()[0].studentId;
  const sessions = [...workspace.focusSessions].sort((a, b) =>
    String(b.endedAt || b.date).localeCompare(String(a.endedAt || a.date)));
  const totalMinutes = sessions.reduce((sum, f) => sum + num(f.minutes), 0);
  const todayMinutes = sessions.filter((f) => f.date === today()).reduce((sum, f) => sum + num(f.minutes), 0);
  const byStudent = new Map();
  sessions.forEach((f) => byStudent.set(f.studentId, (byStudent.get(f.studentId) || 0) + num(f.minutes)));
  const leaders = [...byStudent.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const studentName = (id) => {
    const s = workspace.students.find((x) => x.studentId === id);
    return s ? `${s.name} (${id})` : id;
  };
  $('#dashboardContent').innerHTML = `
    <h2>⏱️ Student Focus Timer</h2>
    <div class="kpis">
      ${kpiCard('Aaj Focus Time', `${Math.round(todayMinutes)} min`)}
      ${kpiCard('Total Focus Time', `${Math.round(totalMinutes)} min`)}
      ${kpiCard('Total Sessions', sessions.length)}
    </div>
    <div class="card focus-card">
      <label><span>Student Select Karo</span><select id="focusStudent">
        <option value="">— Student select karo —</option>
        ${activeStudents().map((s) => `<option value="${esc(s.studentId)}" ${s.studentId === focusState.studentId ? 'selected' : ''}>${esc(s.name)} (${esc(s.studentId)})${s.branch ? ' · ' + esc(s.branch) : ''}</option>`).join('')}
      </select></label>
      <div class="chip-row" role="group" aria-label="Focus duration">
        ${[25, 50, 90].map((mins) => `<button type="button" class="chip ${focusState.planned === mins ? 'active' : ''}" data-focus-minutes="${mins}">${mins} min</button>`).join('')}
        <span class="focus-custom"><input id="focusCustom" type="number" min="1" max="600" inputmode="numeric" placeholder="Custom min">
        <button type="button" class="small-btn" id="focusCustomBtn">Set</button></span>
      </div>
      <div id="focusClock" class="focus-clock" aria-live="polite">${focusClock(focusState.remaining)}</div>
      <div class="progress"><div id="focusProgress"></div></div>
      <div class="toolbar focus-actions">
        <button type="button" class="primary flush" id="focusStartPause">Start Focus</button>
        <button type="button" class="small-btn" id="focusSave">💾 Session Save Karo</button>
        <button type="button" class="ghost" id="focusReset">↺ Reset</button>
      </div>
      <p class="muted">Student apne Student Portal se bhi timer chala sakta hai — session server par save hoga.</p>
    </div>
    <div class="grid2">
      <div class="card"><h3>🏆 Focus Leaders</h3>
        ${leaders.length ? `<ol>${leaders.map(([id, mins]) => `<li>${esc(studentName(id))} — <strong>${Math.round(mins)} min</strong></li>`).join('')}</ol>`
          : '<p class="muted">Abhi koi focus session save nahi hua.</p>'}</div>
      <div class="card"><h3>Recent Sessions</h3>
        ${sessions.length ? sessions.slice(0, 15).map((f) => `<p>⏱️ <strong>${esc(studentName(f.studentId))}</strong> — ${num(f.minutes)} min
          <span class="muted">(${esc(f.date || '')}${f.completed ? ' · complete ✓' : ''})</span></p>`).join('')
          : '<p class="muted">Timer start karke pehla session save karo.</p>'}</div>
    </div>`;
  paintFocusTimer();
  $('#focusStudent').addEventListener('change', (e) => { focusState.studentId = e.target.value; });
  $$('[data-focus-minutes]').forEach((b) => b.addEventListener('click', () => {
    stopFocusInterval(); focusState.planned = Number(b.dataset.focusMinutes);
    focusState.remaining = focusState.planned * 60; focusState.startedAt = ''; renderFocus();
  }));
  $('#focusCustomBtn').addEventListener('click', () => {
    const mins = Math.min(600, Math.max(1, Math.round(num($('#focusCustom').value)) || 25));
    stopFocusInterval(); focusState.planned = mins; focusState.remaining = mins * 60; focusState.startedAt = ''; renderFocus();
  });
  $('#focusStartPause').addEventListener('click', () => {
    if (!focusState.studentId) { toastErr('Pehle student select karo.'); return; }
    if (focusState.running) { stopFocusInterval(); paintFocusTimer(); return; }
    if (!focusState.startedAt) focusState.startedAt = new Date().toISOString();
    focusState.running = true;
    focusState.interval = setInterval(async () => {
      focusState.remaining -= 1;
      if (focusState.remaining <= 0) {
        focusState.remaining = 0; stopFocusInterval(); paintFocusTimer();
        await saveOwnerFocusSession(true);
        focusState.remaining = focusState.planned * 60; focusState.startedAt = '';
        if (section === 'focus') renderFocus();
        return;
      }
      paintFocusTimer();
    }, 1000);
    paintFocusTimer();
  });
  $('#focusSave').addEventListener('click', async () => {
    if (!focusState.studentId) { toastErr('Pehle student select karo.'); return; }
    stopFocusInterval();
    if (await saveOwnerFocusSession(false)) {
      focusState.remaining = focusState.planned * 60; focusState.startedAt = ''; renderFocus();
    } else toastErr('Timer thoda chalao, fir session save karo.');
  });
  $('#focusReset').addEventListener('click', () => {
    stopFocusInterval(); focusState.remaining = focusState.planned * 60; focusState.startedAt = ''; paintFocusTimer();
  });
}

/* ---------- shifts ---------- */
function shiftConflict(candidate, ignoreId) {
  // Overlapping shifts are allowed (Morning + Exam Preparation etc.).
  // Seat sharing is prevented at student-assignment time instead, so
  // editing a shift fee/name must never be blocked by another shift.
  if (!candidate.start || !candidate.end) return null;
  if (candidate.end === candidate.start) return 'End time start time se alag rakho.';
  return null;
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
        <label><span>Monthly Fee (${esc(cur())})</span><input name="fee" type="number" min="0" step="any" inputmode="decimal" value="${esc(sh.fee || '')}"></label>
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
      const ok = await saveWorkspace('Shift saved ✓'); renderDashboard(); return ok;
    });
    const check = () => {
      const form = $('#modalForm');
      const candidate = { name: form.elements.name.value, start: form.elements.start.value, end: form.elements.end.value };
      const conflict = shiftConflict(candidate, shift ? shift.id : null);
      $('#shiftConflictHint').textContent = conflict ? '⚠ ' + conflict : '✓ Shift save ho jayega. Ek seat par ek time par ek hi student baithega — ye student add karte time check hota hai.';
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
    <p>${nameHtml(s)} · Mahine ki fee ${money(s.fee)}${num(s.pendingDue) ? ' + purani pending ' + money(s.pendingDue) : ''} · Paid ${money(s.paidAmount)} ·
      <span class="badge ${feeStatusOf(s).key}">${esc(feeStatusOf(s).label)}</span> · Deposit held ${money(s.securityDeposit)}</p>
    <div class="grid2">
      <label><span>Payment Type</span><select name="type" id="collectType">
        <option value="fee" ${presetType === 'fee' || !presetType ? 'selected' : ''}>Monthly Fee (partial allowed)</option>
        <option value="advance" ${presetType === 'advance' ? 'selected' : ''}>Advance Fee</option>
        <option value="security-deposit" ${presetType === 'security-deposit' ? 'selected' : ''}>Security Deposit</option>
        <option value="late-fee" ${presetType === 'late-fee' ? 'selected' : ''}>Late Fee</option>
        <option value="admission" ${presetType === 'admission' ? 'selected' : ''}>Admission Fee</option>
      </select></label>
      <label><span>Amount (${esc(cur())})</span><input name="amount" type="number" min="1" step="any" inputmode="decimal" required value="${due || ''}"></label>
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
    if (!workspace.payments.some((x) => x.receiptNo === receiptNo)) workspace.payments.push({
      id: uid('pay'), studentId: student.studentId, studentName: student.name, amount,
      method: fd.get('method'), date: fd.get('date') || today(), receiptNo, type,
      status: 'completed', note: fd.get('note') || '',
    });
    addHistory(student, `Payment ${money(amount)} (${type}, ${fd.get('method')}) · ${receiptNo}`);
    const ok = await saveWorkspace(`Payment recorded ✓ Receipt ${receiptNo}`);
    renderDashboard();
    return ok;
  }, 'Record Payment');
}

/* ---------- monthly fee cycle (1 tarikh auto pending) ---------- */
const feeCycleCfg = () => ({ enabled: true, dueDay: 1, ...((workspace.settings || {}).feeCycle || {}) });
function cycleEligible() {
  return activeStudents().filter((st) => num(st.fee) > 0
    && (!st.feeCycleMonth || st.feeCycleMonth < thisMonth()));
}
function cyclePreview(st) {
  // Ek cycle aage badhne par total due kitna hoga (purani pending + nayi
  // fees - advance adjust). Server bhi yehi hisaab lagata hai.
  const payable = payableOf(st); const paid = num(st.paidAmount);
  const unpaid = Math.max(0, payable - paid);
  const advance = Math.max(0, paid - payable);
  return { unpaid, advance, totalDue: Math.max(0, num(st.fee) + unpaid - advance) };
}
function applyCycleToStudent(st) {
  const { unpaid, advance, totalDue } = cyclePreview(st);
  st.pendingDue = unpaid; st.paidAmount = advance;
  st.feeCycleMonth = thisMonth();
  st.dueDate = `${thisMonth()}-${String(feeCycleCfg().dueDay).padStart(2, '0')}`;
  addHistory(st, `Naye mahine (${thisMonth()}) ki fees pending ho gayi: mahine ki fees ${money(st.fee)}`
    + (unpaid ? ` + purani pending ${money(unpaid)}` : '')
    + (advance ? ` - advance adjust ${money(advance)}` : '')
    + ` = total due ${money(totalDue)}. Purani payment history safe hai.`);
  return totalDue;
}
function openBulkPendingModal() {
  const eligible = cycleEligible();
  const already = activeStudents().filter((st) => num(st.fee) > 0 && st.feeCycleMonth === thisMonth()).length;
  if (!eligible.length) {
    toastOk(`Is mahine (${thisMonth()}) ki fees pehle se pending hai — ${already} students. Duplicate nahi hoga ✓`);
    return;
  }
  const total = eligible.reduce((sum, st) => sum + cyclePreview(st).totalDue, 0);
  openModal('Is Mahine Ki Fees Pending Karo', `
    <p><strong>${eligible.length} students</strong> ki is mahine ki fees pending ho jayegi.</p>
    <p>Total due hoga: <strong>${money(total)}</strong> (purani pending jud jayegi, advance adjust ho jayega).</p>
    <p class="muted">Purani payment history safe rahegi. Jo student pehle se is mahine mein hai (${already}), uski fees dobara pending nahi hogi.</p>
    <div class="wa-queue-item"><div class="wa-queue-main">
      ${eligible.slice(0, 10).map((st) => `<div>${esc(st.name)} ${genderBadge(st)} <span class="muted">${esc(st.studentId)}</span> — due <strong>${money(cyclePreview(st).totalDue)}</strong></div>`).join('')}
      ${eligible.length > 10 ? `<div class="muted">…aur ${eligible.length - 10} students</div>` : ''}
    </div></div>`, async () => {
    let sum = 0;
    eligible.forEach((st) => { sum += applyCycleToStudent(st); });
    whatsappState = null;
    const ok = await saveWorkspace(`${eligible.length} students ki fees pending ho gayi ✓ Total due ${money(sum)}`);
    renderDashboard();
    return ok;
  }, `✓ Haan, ${eligible.length} Students Ki Fees Pending Karo`);
}
function renderFees() {
  const students = activeStudents();
  const reminders = feeReminders();
  const overdue = reminders.filter((s) => s.overdue);
  const totalDue = students.reduce((sum, s) => sum + dueOf(s), 0);
  const totalAdvance = students.reduce((sum, s) => sum + advanceOf(s), 0);
  const totalDeposit = students.reduce((sum, s) => sum + num(s.securityDeposit), 0);
  const partial = students.filter((s) => dueOf(s) > 0 && num(s.paidAmount) > 0).length;
  const rz = integrationState('razorpay');
  const rows = [...students].sort((a, b) => dueOf(b) - dueOf(a)).map((s) => {
    const fs = feeStatusOf(s);
    return `<tr class="${fs.key === 'overdue' ? 'overdue-row' : ''}">
      <td><strong>${esc(s.studentId)}</strong></td><td>${nameHtml(s)}<div class="muted">${esc(s.phone)}</div></td>
      <td>${money(s.fee)}</td><td>${money(s.paidAmount)}</td><td>${money(s.securityDeposit)}</td>
      <td><span class="badge ${fs.key}">${esc(fs.label)}</span><div class="muted">${esc(s.dueDate || '')}</div></td>
      <td><div class="actions">
        <button type="button" class="small-btn" data-collect="${esc(s.studentId)}">💰 Collect</button>
        ${dueOf(s) > 0 ? waActionHtml(s, { label: '💬 WhatsApp Reminder', reminder: true }) : ''}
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
    <div class="card wa-centre-cta"><h3>💬 Simple WhatsApp Reminder</h3>
      <p><strong>WhatsApp button dabao, message ready milega, Send dabao.</strong>
      Kis student ko kis date par reminder bhejna hai, wo list bhi wahi milegi.</p>
      <button type="button" class="primary flush" id="feesOpenWaCentre">💬 WhatsApp Reminders Kholo</button>
    </div>
    <div class="card fee-cycle-card"><h3>🗓️ Har Mahine Ki Fees — Apne Aap Pending</h3>
      <p>Har mahine ki <strong>${feeCycleCfg().dueDay} tarikh</strong> ko sab active students ki nayi fees
      apne aap pending ho jati hai aur WhatsApp list ready milti hai. Purani pending jud jati hai,
      advance adjust ho jata hai, payment history safe rehti hai.</p>
      <div class="toolbar">
        <button type="button" class="primary flush" id="feesBulkPending">🧾 Is Mahine Ki Fees Pending Karo</button>
        <label class="inline-label"><span>Due date (tarikh)</span>
          <input type="number" id="feeCycleDueDay" min="1" max="28" value="${feeCycleCfg().dueDay}"></label>
        <button type="button" class="small-btn" id="feeCycleSaveDay">💾 Date Save Karo</button>
      </div>
      <p class="muted">${cycleEligible().length
        ? `${cycleEligible().length} students ki is mahine ki fees abhi pending karni hai — upar wala button dabao.`
        : `Is mahine (${thisMonth()}) ki fees sabki pending ho chuki hai ✓ Duplicate nahi hoga.`}</p>
    </div>
    <div class="card"><h3>Fees lene ke tareeke</h3>
      <p>💬 <strong>Simple WhatsApp:</strong> <span class="badge paid">✓ Ready hai</span> green button dabao, message ready milega, Send dabao.</p>
      <p>💳 <strong>Razorpay online collection:</strong>
        <span class="badge ${rz.configured ? 'paid' : 'pending'}">${esc(rz.label)}</span>
        ${rz.configured ? '' : 'Needs Razorpay key ID + secret on the server. Cash/UPI recording works now.'}</p>
      <div class="toolbar">
        <button type="button" class="small-btn" id="feesCheckIntegrations">↻ Re-check Integrations</button>
        <button type="button" class="small-btn" id="feesExportDue">⬇ Export Due List CSV</button>
        <button type="button" class="small-btn" id="feesPrintDue">🖨 Print Due List</button>
      </div>
    </div>
    <div class="card"><h3>All Active Students — Fee Status</h3>
      ${students.length ? tableWrap(`<table><tr><th>ID</th><th>Name</th><th>Fee</th><th>Paid</th><th>Deposit</th><th>Status</th><th>Actions</th></tr>${rows}</table>`)
        : `<div class="empty-state"><h3>🎓 Abhi koi active student nahi</h3><p class="muted">Student add karte hi fees aur reminders yahan dikhne lagenge.</p>
            <button type="button" class="small-btn" id="feesAddStudent">➕ Student Add Karo</button></div>`}
    </div>`;
  $('#feesOpenWaCentre').addEventListener('click', () => goSection('whatsapp'));
  $('#feesBulkPending').addEventListener('click', openBulkPendingModal);
  $('#feeCycleSaveDay').addEventListener('click', async () => {
    const day = Math.min(28, Math.max(1, Math.round(num($('#feeCycleDueDay').value)) || 1));
    workspace.settings.feeCycle = { ...feeCycleCfg(), dueDay: day };
    const ok = await saveWorkspace(`Due date har mahine ki ${day} tarikh set ho gayi ✓`);
    if (ok) renderFees();
  });
  const feesAdd = $('#feesAddStudent');
  if (feesAdd) feesAdd.addEventListener('click', () => openStudentModal(null, {}));
  $$('[data-collect]').forEach((b) => b.addEventListener('click', () =>
    openCollectFeeModal(workspace.students.find((s) => s.studentId === b.dataset.collect))));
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

/* ---------- Simple WhatsApp Reminders ---------- */
function waQueue() {
  if (whatsappState && Array.isArray(whatsappState.queue)) return whatsappState.queue;
  return (workspace && workspace.whatsapp.queue) || [];
}
function waQueueTodayCount() {
  const now = Date.now();
  return waQueue().filter((q) => q.status === 'scheduled' &&
    Date.parse(q.scheduledFor || '') <= now).length;
}
async function loadWhatsAppCentre() {
  if (whatsappLoading) return whatsappState;
  whatsappLoading = true;
  try {
    const data = await api('/api/owner/whatsapp/reminders');
    whatsappState = {
      available: true,
      schedule: normalizeWaSchedule(data.schedule || (workspace && workspace.whatsapp.schedule)),
      queue: (Array.isArray(data.queue) ? data.queue : []).map(normalizeWaQueueItem),
      next: Array.isArray(data.next) ? data.next.map(normalizeWaQueueItem) : null,
      today: Array.isArray(data.today) ? data.today.map(normalizeWaQueueItem) : null,
      stats: (data.stats && typeof data.stats === 'object') ? data.stats : null,
    };
    if (workspace) {
      workspace.whatsapp.schedule = whatsappState.schedule;
      workspace.whatsapp.queue = whatsappState.queue;
    }
  } catch {
    // List server se na mile to bhi due students ke green button kaam karenge.
    whatsappState = {
      available: false,
      schedule: normalizeWaSchedule(workspace && workspace.whatsapp.schedule),
      queue: ((workspace && workspace.whatsapp.queue) || []).map(normalizeWaQueueItem),
      next: null, today: null, stats: null,
    };
  } finally { whatsappLoading = false; }
  return whatsappState;
}
const waReasonText = (reason) => ({
  no_consent: '⚠️ Student ne WhatsApp reminder ke liye haan nahi kaha hai — student edit karke consent ON karo.',
  invalid_phone: '⚠️ Mobile number sahi nahi hai — student edit karke sahi 10-digit number daalo.',
  no_due_date: '⚠️ Due date nahi hai — student edit karke due date daalo.',
  owner_cancelled: 'Is baar reminder nahi bhejna hai.',
  schedule_disabled: 'Reminder list band hai.',
}[reason] || '');
const waStatusChip = (status) => {
  const map = {
    scheduled: ['pending', '📅 Bhejna hai'],
    skipped: ['due', '⚠️ Check karo'],
    cancelled: ['free', '🚫 Is baar nahi'],
  };
  const [cls, label] = map[status] || ['free', '📅 Bhejna hai'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
};
const fmtWaWhen = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 16).replace('T', ' ');
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
};
function waQueueRow(q, withActions) {
  const student = workspace.students.find((s) => s.studentId === q.studentId);
  const due = student ? dueOf(student) : num(q.amount);
  const when = Date.parse(q.scheduledFor || '');
  const whenLabel = Number.isNaN(when) ? fmtWaWhen(q.scheduledFor)
    : when <= Date.now() ? `aaj bhejna hai (${fmtWaWhen(q.scheduledFor)})`
      : `${fmtWaWhen(q.scheduledFor)} ko bhejna hai`;
  /* Button hamesha clear: green WhatsApp, ya consent/number theek karne
     ka tappable button — dead muted text kabhi nahi. */
  let actionHtml = '';
  if (student && due > 0) {
    actionHtml = waActionHtml(student, { label: '💬 WhatsApp Bhejo', reminder: true });
  } else if (student) {
    actionHtml = '<span class="badge paid">✓ Fees paid — reminder nahi chahiye</span>';
  } else if (waReasonText(q.reason)) {
    actionHtml = `<span class="wa-issue"><span class="wa-issue-label">${esc(waReasonText(q.reason))}</span></span>`;
  }
  return `<div class="wa-queue-item">
    <div class="wa-queue-main">
      <strong>${esc(q.studentName || (student && student.name) || q.studentId || 'Student')}</strong>
      ${student ? genderBadge(student) : ''}
      <span class="muted">${esc(q.studentId)}</span>
      <div class="muted">💰 Due ${money(due)}${(q.dueDate || (student && student.dueDate)) ? ' · Due date: ' + esc(q.dueDate || student.dueDate) : ''} · 📅 Reminder: ${esc(whenLabel)}</div>
      ${student && waReasonText(q.reason) && !waIssueOf(student) ? `<div class="muted">${esc(waReasonText(q.reason))}</div>` : ''}
    </div>
    <div class="wa-queue-side">${waStatusChip(q.status)}
      ${withActions ? `<div class="actions">
        ${actionHtml}
        ${q.status === 'scheduled' && q.id ? `<button type="button" class="small-btn" data-wa-cancel="${esc(q.id)}">Is baar nahi</button>` : ''}
      </div>` : ''}
    </div>
  </div>`;
}

/* ---------- Sabko WhatsApp Bhejo (ek-ek karke queue) ----------
   Simple WhatsApp mein ek tap se sabko automatic message NAHI jata.
   Ye queue ek-ek student ka WhatsApp kholti hai, owner Send dabata hai,
   wapas aane par Next student ready milta hai. Progress phone par save
   rehta hai taaki beech mein ruk jaye to wahi se resume ho. */
const WA_QUEUE_KEY = 'hml-wa-send-queue';
function loadWaSendQueue() {
  try {
    const q = JSON.parse(localStorage.getItem(WA_QUEUE_KEY) || 'null');
    if (q && Array.isArray(q.ids) && q.library === workspace.settings.libraryName) return q;
  } catch { /* ignore */ }
  return null;
}
function saveWaSendQueue(q) {
  try {
    if (q) localStorage.setItem(WA_QUEUE_KEY, JSON.stringify(q));
    else localStorage.removeItem(WA_QUEUE_KEY);
  } catch { /* ignore */ }
}
const waSendEligible = () => feeReminders().filter((st) => !waIssueOf(st));
function waSendQueueHtml() {
  const eligible = waSendEligible();
  const ineligible = feeReminders().length - eligible.length;
  const q = loadWaSendQueue();
  const honest = `<p class="muted">⚠️ Simple WhatsApp mein <strong>ek tap se sabko automatic nahi jata</strong> —
    ek-ek student ka WhatsApp khulega, tumhe har baar <strong>Send</strong> dabana hoga.
    Wapas aate hi agla student ready milega.</p>`;
  if (q && q.index < q.ids.length) {
    const currentId = q.ids[q.index];
    const st = workspace.students.find((x) => x.studentId === currentId);
    const total = q.ids.length;
    if (!st || dueOf(st) <= 0) {
      return `<div class="card wa-send-queue"><h3>💬 Sabko WhatsApp Bhejo — ${q.index + 1}/${total}</h3>
        <p>${esc(currentId)} ki fees ab due nahi hai ya student nahi mila.</p>${honest}
        <div class="toolbar"><button type="button" class="primary flush" id="waQueueNext">⏭️ Next Student</button>
        <button type="button" class="small-btn" id="waQueueStop">✕ Queue Band Karo</button></div></div>`;
    }
    return `<div class="card wa-send-queue"><h3>💬 Sabko WhatsApp Bhejo — ${q.index + 1}/${total}</h3>
      <div class="wa-queue-progress" role="progressbar" aria-valuenow="${q.index}" aria-valuemax="${total}">
        <span style="width:${Math.round((q.index / total) * 100)}%"></span></div>
      <p class="wa-big-line"><strong>${esc(st.name)}</strong>${genderBadge(st)}
        <span class="muted">${esc(st.studentId)} · 📱 ${esc(st.phone)}</span></p>
      <p>💰 Due <strong>${money(dueOf(st))}</strong>${st.dueDate ? ' · Due date: ' + esc(st.dueDate) : ''}
        ${q.opened.includes(st.studentId) ? ' · 🕐 WhatsApp khola tha' : ''}</p>
      ${honest}
      <div class="toolbar wa-queue-actions">
        <span id="waQueueOpenWrap">${waActionHtml(st, { label: `💬 ${q.index + 1}/${total} — ${esc(st.name)} Ko WhatsApp Kholo`, reminder: true })}</span>
        <button type="button" class="small-btn" id="waQueueSkip">⏭️ Skip Karo</button>
        <button type="button" class="small-btn" id="waQueueStop">✕ Queue Band Karo</button>
      </div>
      <p class="muted">WhatsApp khulne ke baad Send dabao, phir yahan wapas aao — agla student (${Math.min(q.index + 2, total)}/${total}) ready milega. Beech mein band kar do to yahi se resume hoga.</p>
    </div>`;
  }
  if (q && q.index >= q.ids.length && q.ids.length) {
    return `<div class="card wa-send-queue"><h3>🎉 Sabko WhatsApp khol diya — ${q.ids.length}/${q.ids.length}</h3>
      <p>Queue poori ho gayi. Dhyaan rahe: message tabhi gaya jab tumne WhatsApp mein <strong>Send</strong> dabaya.</p>
      <div class="toolbar"><button type="button" class="small-btn" id="waQueueStop">✓ Theek Hai, Band Karo</button>
      ${eligible.length ? `<button type="button" class="primary flush" id="waQueueStart">💬 Phir Se Sabko WhatsApp Bhejo (${eligible.length})</button>` : ''}</div></div>`;
  }
  return `<div class="card wa-send-queue"><h3>💬 Sabko WhatsApp Bhejo</h3>
    <p><strong>${eligible.length} students</strong> ki fees due hai aur WhatsApp ready hai${ineligible ? ` · ${ineligible} student ka number/consent theek karna hai (neeche list mein button milega)` : ''}.</p>
    ${honest}
    ${eligible.length
      ? `<button type="button" class="primary flush wa-send-all" id="waQueueStart">💬 Sabko WhatsApp Bhejo (${eligible.length} students, ek-ek karke)</button>`
      : '<p class="muted">Abhi koi due student WhatsApp ke liye ready nahi hai.</p>'}
  </div>`;
}
function bindWaSendQueue() {
  const start = $('#waQueueStart');
  if (start) start.addEventListener('click', () => {
    const ids = waSendEligible().map((st) => st.studentId);
    if (!ids.length) return;
    saveWaSendQueue({ ids, index: 0, opened: [], skipped: [], library: workspace.settings.libraryName, startedAt: new Date().toISOString() });
    renderWhatsApp();
  });
  const advance = (kind) => {
    const q = loadWaSendQueue();
    if (!q) return;
    const currentId = q.ids[q.index];
    if (kind === 'opened' && currentId && !q.opened.includes(currentId)) q.opened.push(currentId);
    if (kind === 'skipped' && currentId && !q.skipped.includes(currentId)) q.skipped.push(currentId);
    q.index += 1;
    saveWaSendQueue(q);
    if (section === 'whatsapp') renderWhatsApp();
  };
  const skip = $('#waQueueSkip');
  if (skip) skip.addEventListener('click', () => advance('skipped'));
  const next = $('#waQueueNext');
  if (next) next.addEventListener('click', () => advance('skipped'));
  const stop = $('#waQueueStop');
  if (stop) stop.addEventListener('click', () => { saveWaSendQueue(null); renderWhatsApp(); });
  const openWrap = $('#waQueueOpenWrap');
  if (openWrap) {
    const anchor = openWrap.querySelector('a[data-wa-student]');
    if (anchor) anchor.addEventListener('click', () => {
      // WhatsApp khul raha hai (naya tab/app); peeche page par Next ready.
      setTimeout(() => advance('opened'), 50);
    });
  }
}
function renderWhatsApp() {
  if (!whatsappState && !whatsappLoading) {
    $('#dashboardContent').innerHTML = `<h2>💬 WhatsApp Reminders</h2>
      <div class="card" aria-busy="true"><div class="skeleton"></div><div class="skeleton short"></div><div class="skeleton"></div>
      <p class="muted"><span class="spinner" aria-hidden="true"></span> Reminder list load ho rahi hai…</p></div>`;
    loadWhatsAppCentre().then(() => { if (section === 'whatsapp') renderWhatsApp(); });
    return;
  }
  const st = whatsappState || { available: false, schedule: normalizeWaSchedule(), queue: [] };
  const sched = normalizeWaSchedule(st.schedule);
  const queue = waQueue();
  const now = Date.now();
  const todayList = queue.filter((q) => q.status === 'scheduled' && Date.parse(q.scheduledFor || '') <= now)
    .slice().sort((a, b) => String(a.scheduledFor).localeCompare(String(b.scheduledFor)));
  const nextList = queue.filter((q) => q.status === 'scheduled' && Date.parse(q.scheduledFor || '') > now)
    .slice().sort((a, b) => String(a.scheduledFor).localeCompare(String(b.scheduledFor)));
  const checkList = queue.filter((q) => q.status === 'skipped');
  const reminders = feeReminders();
  const sample = reminders[0] || null;
  $('#dashboardContent').innerHTML = `
    <h2>💬 WhatsApp Reminders</h2>
    <div class="card wa-centre-cta">
      <h3>Bas itna sa kaam hai 👇</h3>
      <p class="wa-big-line"><strong>WhatsApp button dabao, message ready milega, Send dabao.</strong></p>
      <div class="wa-steps" aria-label="WhatsApp reminder kaise bhejein">
        <div><span aria-hidden="true">1️⃣</span><strong>Green button dabao</strong><span>Student ke naam ke saamne wala</span></div>
        <div><span aria-hidden="true">2️⃣</span><strong>WhatsApp khulega</strong><span>Message pehle se likha milega</span></div>
        <div><span aria-hidden="true">3️⃣</span><strong>Send dabao</strong><span>Ho gaya ✓</span></div>
      </div>
      ${st.available ? '' : '<p class="muted">Note: reminder list server se nahi mili, phir bhi neeche due students ke green WhatsApp button kaam karenge.</p>'}
      <p class="wa-centre-summary"><strong>Aaj: ${todayList.length}</strong> · Aane wale: ${nextList.length} · Check karo: ${checkList.length} · Fees due students: ${reminders.length}</p>
      <p class="muted">Button dabane se sirf WhatsApp <strong>khulta</strong> hai — "WhatsApp khola" ka time yahan dikh jayega taaki duplicate na bhejo. Bhejna Send dabane se hi hoga.</p>
    </div>

    ${waSendQueueHtml()}

    <div class="card"><h3>📅 Aaj reminder bhejna hai (${todayList.length})</h3>
      ${todayList.length ? '<p class="muted">In students ko aaj reminder bhejna hai — ek-ek karke green button dabao, message ready milega, Send dabao.</p>' : ''}
      ${todayList.length ? todayList.slice(0, 30).map((q) => waQueueRow(q, true)).join('')
        : `<div class="empty-state"><h3>🎉 Aaj kisi ko reminder nahi bhejna hai</h3>
            <p class="muted">${sched.enabled ? 'Jis din reminder ki date aayegi, student yahan dikhega.' : 'Reminder list band hai — neeche se ON kar sakte ho, ya due students ko abhi bhi green button se bhej sakte ho.'}</p></div>`}
    </div>

    <div class="card"><h3>👆 Fees due students — abhi WhatsApp bhejo (${reminders.length})</h3>
      <p class="muted">Green button dabao → WhatsApp khulega, message ready milega → Send dabao.</p>
      ${reminders.length ? reminders.slice(0, 30).map((s) => `<div class="wa-queue-item">
          <div class="wa-queue-main"><strong>${esc(s.name)}</strong>${genderBadge(s)} <span class="muted">${esc(s.studentId)}</span>
            <div class="muted">💰 Due ${money(s.dueAmount)}${s.dueDate ? ' · Due date: ' + esc(s.dueDate) : ''}${s.overdue ? ` · ⚠️ ${s.daysOverdue} din overdue` : ''}${s.phone ? ' · 📱 ' + esc(s.phone) : ''}</div></div>
          <div class="wa-queue-side"><div class="actions">
            ${waActionHtml(s, { label: '💬 WhatsApp Bhejo', reminder: true })}
          </div></div></div>`).join('')
        + (reminders.length > 30 ? `<p class="muted">Aur ${reminders.length - 30} due students hain — Fees page par sab dikhenge.</p>` : '')
        : `<div class="empty-state"><h3>🎉 Kisi ki fees due nahi hai</h3><p class="muted">Sab paid hai — reminder ki zaroorat nahi.</p>
            <button type="button" class="small-btn" data-go="fees">💰 Fees Dekho</button></div>`}
    </div>

    <form id="waScheduleForm" class="card">
      <h3>🗓️ Reminder ki date fix karo</h3>
      <p class="muted">Yahan date/time fix karne se sirf <strong>list</strong> banti hai ki kis din kis student ko reminder bhejna hai. Bhejna green button se hi hoga.</p>
      <label class="wa-toggle-row">
        <span><strong>Reminder list ${sched.enabled ? 'ON' : 'OFF'}</strong>
        <small>ON karne par due date ke hisaab se list apne aap banegi.</small></span>
        <span class="switch"><input type="checkbox" id="waEnabled" ${sched.enabled ? 'checked' : ''} aria-label="Reminder list on or off"><span class="switch-track" aria-hidden="true"></span></span>
      </label>
      <div class="grid3">
        <label><span>Roz kis time reminder bhejna hai?</span>
          <input type="time" id="waSendTime" value="${esc(sched.sendTime)}" required></label>
        <label><span>Overdue ho to kitne din baad phir list mein aaye?</span>
          <input type="number" id="waOverdueRepeat" min="1" max="30" value="${esc(sched.overdueRepeatDays)}"></label>
        <label><span>Ek student zyada se zyada kitni baar list mein aaye?</span>
          <input type="number" id="waMaxReminders" min="1" max="20" value="${esc(sched.maxReminders)}"></label>
      </div>
      <fieldset class="wa-fieldset"><legend>Due date se kitne din pehle list mein aaye?</legend>
        <div class="chip-row">
          ${[7, 3, 1].map((d) => `<label class="chip-check"><input type="checkbox" name="waDaysBefore" value="${d}" ${sched.daysBefore.includes(d) ? 'checked' : ''}> ${d} din pehle</label>`).join('')}
          <label class="chip-check"><input type="checkbox" id="waOnDueDate" ${sched.onDueDate ? 'checked' : ''}> Due date wale din bhi</label>
        </div>
      </fieldset>
      <label><span>WhatsApp message</span>
        <textarea id="waMessageTemplate" rows="3" maxlength="1000">${esc(sched.messageTemplate)}</textarea>
        <small class="muted">Ye likho to apne aap bhar jayega: {name} = student ka naam, {amount} = due amount, {library} = library ka naam, {dueDate} = due date.</small></label>
      <div class="wa-preview-wrap">
        <div>
          <strong>📱 Message aisa dikhega</strong>
          <p class="muted">${sample ? `Asli due student <strong>${esc(sample.name)}</strong> ke data se:` : 'Abhi koi fees due nahi hai — ye sirf <strong>preview</strong> hai:'}</p>
        </div>
        <div class="wa-phone" aria-label="WhatsApp message preview">
          <div class="wa-phone-head">💬 WhatsApp</div>
          <div class="wa-bubble" id="waPreview"></div>
        </div>
      </div>
      <div class="toolbar">
        <button type="submit" class="primary flush" id="waSaveBtn">💾 Date/Time Save Karo</button>
        <button type="button" class="small-btn" id="waRefreshBtn">↻ List Refresh Karo</button>
        <span id="waFormMsg" role="status"></span>
      </div>
    </form>

    <div class="card"><h3>🔜 Aane wale reminders (${nextList.length})</h3>
      ${nextList.length ? `<p class="muted">Ye reminders aane wali date par bhejne hain (har naam ke neeche date likhi hai). Chaaho to abhi bhi green button se bhej sakte ho.</p>`
        + nextList.slice(0, 30).map((q) => waQueueRow(q, true)).join('')
        : '<p class="muted">Aane wala koi reminder list mein nahi hai.</p>'}
    </div>
    ${checkList.length ? `<div class="card"><h3>⚠️ Ye students check karo (${checkList.length})</h3>
      <p class="muted">Inko reminder isliye nahi ja payega — neeche wale button se theek karo, phir green WhatsApp button aa jayega.</p>
      ${checkList.slice(0, 30).map((q) => waQueueRow(q, true)).join('')}</div>` : ''}`;

  const previewEl = $('#waPreview');
  const updatePreview = () => {
    previewEl.textContent = fillWaTemplate($('#waMessageTemplate').value, sample
      ? { name: sample.name, amount: sample.dueAmount, library: workspace.settings.libraryName, dueDate: sample.dueDate || '' }
      : { name: '(Student ka naam)', amount: '(due amount)', library: workspace.settings.libraryName, dueDate: '(due date)' });
  };
  $('#waMessageTemplate').addEventListener('input', rafThrottle(updatePreview));
  updatePreview();
  $('#waEnabled').addEventListener('change', (e) => {
    toast(e.target.checked ? 'Reminder list ON — Save dabana mat bhoolna 💾' : 'Reminder list OFF — Save dabana mat bhoolna 💾');
  });
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => goSection(b.dataset.go)));
  const setBusy = (btn, busy, label) => {
    if (!btn) return;
    btn.disabled = busy;
    if (busy) { btn.dataset.oldLabel = btn.textContent; btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> ' + label; }
    else if (btn.dataset.oldLabel) btn.textContent = btn.dataset.oldLabel;
  };
  $('#waRefreshBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'Refresh ho raha hai…');
    try {
      const data = await api('/api/owner/whatsapp/queue/refresh', { method: 'POST', body: {} });
      whatsappState = {
        available: true,
        schedule: normalizeWaSchedule(data.schedule || sched),
        queue: (Array.isArray(data.queue) ? data.queue : queue).map(normalizeWaQueueItem),
        next: Array.isArray(data.next) ? data.next.map(normalizeWaQueueItem) : null,
        today: Array.isArray(data.today) ? data.today.map(normalizeWaQueueItem) : null,
        stats: data.stats || null,
      };
      workspace.whatsapp.schedule = whatsappState.schedule;
      workspace.whatsapp.queue = whatsappState.queue;
      toastOk('List refresh ho gayi ✓');
    } catch {
      whatsappState = null;
      await loadWhatsAppCentre();
      toastErr('List refresh nahi hui — due students ke green button phir bhi kaam karenge.');
    } finally {
      setBusy(btn, false);
      if (section === 'whatsapp') renderWhatsApp();
    }
  });
  $('#waScheduleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const schedule = normalizeWaSchedule({
      enabled: $('#waEnabled').checked,
      sendTime: $('#waSendTime').value || '09:00',
      timezone: 'Asia/Kolkata',
      daysBefore: $$('input[name="waDaysBefore"]:checked').map((x) => Number(x.value)),
      onDueDate: $('#waOnDueDate').checked,
      overdueRepeatDays: Number($('#waOverdueRepeat').value),
      maxReminders: Number($('#waMaxReminders').value),
      messageTemplate: $('#waMessageTemplate').value.trim() || WA_DEFAULT_TEMPLATE,
    });
    const btn = $('#waSaveBtn');
    setBusy(btn, true, 'Save ho raha hai…');
    try {
      const data = await api('/api/owner/whatsapp/schedule', { method: 'POST', body: { schedule } });
      const saved = normalizeWaSchedule((data && data.schedule) || schedule);
      workspace.whatsapp.schedule = saved;
      whatsappState = null;
      await loadWhatsAppCentre();
      toastOk('Reminder date/time save ho gaya ✓');
    } catch (err) {
      if (err.status === 404 || err.status === 405 || err.status === 501) {
        workspace.whatsapp.schedule = schedule;
        const ok = await saveWorkspace();
        if (whatsappState) whatsappState.schedule = schedule;
        toast(ok ? 'Reminder date/time save ho gaya ✓' : 'Save nahi hua — dobara try karo.', ok ? 'ok' : 'error');
      } else {
        toastErr('Save nahi hua: ' + err.message);
      }
    } finally {
      setBusy(btn, false);
      if (section === 'whatsapp') renderWhatsApp();
    }
  });
  $$('[data-wa-cancel]').forEach((b) => b.addEventListener('click', async () => {
    setBusy(b, true, 'Ruko…');
    try {
      await api(`/api/owner/whatsapp/queue/${encodeURIComponent(b.dataset.waCancel)}/cancel`,
        { method: 'POST', body: {} });
      toastOk('Theek hai, is baar reminder nahi bhejna hai ✓');
      whatsappState = null;
      await loadWhatsAppCentre();
    } catch (err) {
      toastErr('Ye nahi hua: ' + err.message);
    } finally {
      setBusy(b, false);
      if (section === 'whatsapp') renderWhatsApp();
    }
  }));
  bindWaSendQueue();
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
    <div class="card chart-card"><h3>📈 Aamdani vs Kharcha — pichhle 6 mahine graph, neeche poori table</h3>
      ${groupedBarChart(monthly.map((m) => m.month), monthly.map((m) => m.income), monthly.map((m) => m.expense), 'Aamdani', 'Kharcha')}
      <h4 class="chart-subtitle">💰 Munafa (Profit) har mahine</h4>
      ${barChart(monthly.slice(-6).map((m) => ({ label: m.month, value: m.profit, color: m.profit >= 0 ? '#16a34a' : '#dc2626' })), { money: true, title: 'Munafa graph' })}
      ${tableWrap(`<table><tr><th>Month</th><th>Income</th><th>Expenses</th><th>Profit</th></tr>
        ${monthly.map((m) => `<tr><td>${esc(m.month)}</td><td>${money(m.income)}</td><td>${money(m.expense)}</td><td>${money(m.profit)}</td></tr>`).join('')}</table>`)}
    </div>
    <div class="card"><h3>Yearly Summary</h3>
      ${yearly.length ? groupedBarChart(yearly.map((y) => y.year), yearly.map((y) => y.income), yearly.map((y) => y.expense), 'Aamdani', 'Kharcha')
        : '<p class="muted">No yearly data yet.</p>'}
    </div>
    <div class="grid2">
      <div class="card flush"><h3>Aamdani kis se aayi (${esc(financeMonth)})</h3>
        ${barChart(categoryTotals(workspace.incomeEntries, financeMonth).map((d) => ({ ...d, color: '#16a34a' })), { money: true, title: 'Aamdani graph' })}</div>
      <div class="card flush"><h3>Kharcha kahan hua (${esc(financeMonth)})</h3>
        ${barChart(categoryTotals(workspace.expenses, financeMonth).map((d) => ({ ...d, color: '#dc2626' })), { money: true, title: 'Kharcha graph' })}</div>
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
        <label><span>Amount (${esc(cur())})</span><input name="amount" type="number" min="0" step="any" inputmode="decimal" required value="${esc(e.amount)}"></label>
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
      const ok = await saveWorkspace((isIncome ? 'Income' : 'Expense') + ' saved ✓');
      renderDashboard(); return ok;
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
        <label><span>Monthly Fee (${esc(cur())})</span><input id="calcFee" type="number" min="0" step="any" inputmode="decimal" value="1000"></label>
        <label><span>From Date</span><input id="calcFrom" type="date" value="${monthStart}"></label>
        <label><span>To Date</span><input id="calcTo" type="date" value="${today()}"></label>
        <label><span>Billing Days in Month (0 = calendar)</span><input id="calcBillingDays" type="number" min="0" step="any" inputmode="decimal" max="31" value="${num(pr.billingDays) || 0}"></label>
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
        <button type="button" class="primary flush" id="bcSend">Save Karo &amp; WhatsApp Buttons Banao</button>
        <button type="button" class="small-btn" id="bcSaveTemplate">Message Save Karo</button>
      </div>
      <p class="muted">Message Student Portal mein bhi dikhega. WhatsApp ke liye har student ka alag green button milega — button dabao, message ready milega, Send dabao.</p>
      <div id="bcLinks"></div>
    </div>
    <div class="card"><h3>Broadcast History</h3>
      ${log.length ? tableWrap(`<table><tr><th>Date</th><th>Type</th><th>Audience</th><th>Recipients</th><th>Message</th></tr>
        ${log.map((b) => `<tr><td>${esc(String(b.date).slice(0, 10))}</td><td>${esc(b.type)}</td><td>${esc(b.audience)}</td>
          <td>${(b.recipientIds || []).length}</td><td>${esc(b.message)}</td></tr>`).join('')}</table>`)
        : '<p class="muted">No broadcasts yet.</p>'}
    </div>
    <div class="card"><h3>Saved Messages</h3>
      ${templates.length ? templates.map((t, i) => `<div class="notif-item"><strong>${esc(t.name || t.type || 'Template')}</strong>
        <p>${esc(t.body || t.message || '')}</p>
        <button type="button" class="danger-btn" data-delete-template="${i}">Delete</button></div>`).join('')
        : '<p class="muted">Abhi koi saved message nahi hai. Upar message likh kar “Message Save Karo” dabao.</p>'}
    </div>`;
  const updateCount = () => {
    const targets = broadcastTargets($('#bcAudience').value, $('#bcShift').value);
    $('#bcAudienceCount').textContent = `${targets.length} student(s) in this audience (${targets.filter((s) => !waIssueOf(s)).length} ko WhatsApp button milega — consent ON + sahi number wale).`;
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
    await saveWorkspace('Message saved ✓'); renderBroadcast();
  });
  $$('[data-delete-template]').forEach((b) => b.addEventListener('click', async () => {
    workspace.whatsapp.templates.splice(Number(b.dataset.deleteTemplate), 1);
    await saveWorkspace('Saved message deleted ✓'); renderBroadcast();
  }));
  $('#bcSend').addEventListener('click', async (e) => {
    const bcBtn = e.currentTarget;
    if (bcBtn.disabled) return;
    bcBtn.disabled = true;
    try { await bcSendInner(); } finally { bcBtn.disabled = false; }
  });
  const bcSendInner = async () => {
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
    const waTargets = targets.filter((s) => !waIssueOf(s));
    const waExcluded = targets.filter((s) => waIssueOf(s));
    $('#bcLinks').innerHTML = (waTargets.length
      ? `<h4>WhatsApp Buttons (${waTargets.length}) — ek-ek student ka button dabao, message ready milega, Send dabao</h4>` + waTargets.map((s) =>
        `<p>${waAnchor(s.phone, message, `💬 WhatsApp: ${esc(s.name)} (${esc(s.studentId)}) — ${genderOf(s) === 'boy' ? '♂ Boy Red' : genderOf(s) === 'girl' ? '♀ Girl Blue' : ''}`, 'small-btn wa-btn wa-big', s.studentId)}${waOpenedHtml(s)}</p>`).join('')
      : '<p class="muted">Is audience mein kisi ko WhatsApp button nahi mil paya (consent/number check karo). In-app broadcast still saved.</p>')
      + (waExcluded.length
        ? `<h4>⚠️ Inko WhatsApp nahi jayega (${waExcluded.length}) — theek karo</h4>` + waExcluded.map((s) =>
          `<p><strong>${esc(s.name)}</strong> <span class="muted">(${esc(s.studentId)})</span> ${waActionHtml(s, { text: message })}</p>`).join('')
        : '');
    const linksEl = $('#bcLinks');
    if (linksEl) linksEl.scrollIntoView({ block: 'start' });
  };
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
      const ok = await saveWorkspace('Message saved — student will see it in their portal ✓');
      renderDashboard(); return ok;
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
      <div class="card flush"><h3>🕐 Shift me kitne students?</h3>${barChart(shiftCounts, { title: 'Shift graph' })}</div>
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
  const filterReceipts = rafThrottle((q) => {
    $$('[data-receipt-row]').forEach((row) => { row.style.display = row.dataset.receiptRow.includes(q) ? '' : 'none'; });
  });
  $('#receiptSearch').addEventListener('input', (e) => filterReceipts(e.target.value.toLowerCase()));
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
    $('#receiptArea').scrollIntoView();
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
          <label><span>Primary Colour</span><input name="primaryColor" type="color" value="${esc(s.primaryColor || '#0b2545')}"></label>
          <label><span>Secondary Colour</span><input name="secondaryColor" type="color" value="${esc(s.secondaryColor || '#0f766e')}"></label>
          <label><span>Total Seats (syncs seat map)</span>
            <input name="totalSeats" type="number" min="1" step="any" inputmode="decimal" max="1000" required value="${workspace.seatLayout.seats.length}"></label>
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
        <button type="button" class="small-btn" id="testRazorpayBtn">Test Razorpay</button>
      </div>
      <p id="integrationTestMsg" role="status"></p>
    </div>
    <div class="card"><h3>🖐️ Biometric / Access Configuration</h3>
      <p><span class="badge pending">Configuration only — live attendance abhi nahi hai</span></p>
      <p class="muted">Yahan device ki jaankari save kar sakte ho. Live biometric attendance ke liye compatible device, vendor account/API credentials aur tested sync setup zaroori hoga.</p>
      <form id="biometricForm"><div class="grid2">
        <label><span>Provider / Company</span><input name="provider" value="${esc((workspace.integrationSettings.biometric || {}).provider || '')}" placeholder="e.g. device vendor naam"></label>
        <label><span>Device Name / Model</span><input name="deviceName" value="${esc((workspace.integrationSettings.biometric || {}).deviceName || '')}"></label>
        <label><span>Branch</span><input name="branch" list="hmlBranchList" value="${esc((workspace.integrationSettings.biometric || {}).branch || '')}"></label>
        ${branchDatalistHtml()}
        <label class="check"><input name="enabled" type="checkbox" ${(workspace.integrationSettings.biometric || {}).enabled ? 'checked' : ''}>
          <span>Setup ke liye ready mark karo (live nahi)</span></label>
      </div><button class="primary" type="submit">Biometric Config Save Karo</button></form>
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
  $('#biometricForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = new FormData(e.target);
    workspace.integrationSettings.biometric = {
      enabled: fd.get('enabled') === 'on', provider: fd.get('provider'),
      deviceName: fd.get('deviceName'), branch: fd.get('branch'),
    };
    await saveWorkspace('Biometric configuration save ho gayi ✓ Live setup abhi baaki hai.');
    renderDashboard();
  });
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
      <input class="admin-fee-input" type="number" min="0" step="any" inputmode="decimal" step="1" value="${esc(l.monthlyFee || '')}"
        placeholder="₹/month" aria-label="Monthly fee for ${esc(l.libraryName)}" data-fee-input="${esc(l.id)}">
      <button type="button" class="small-btn" data-set-fee="${esc(l.id)}">Set Fee</button>
      ${l.feePaid
        ? `<button type="button" class="small-btn" data-fee-paid="${esc(l.id)}" data-paid="false">Mark Unpaid</button>`
        : `<button type="button" class="approve-btn" data-fee-paid="${esc(l.id)}" data-paid="true">Mark Paid</button>`}
      <button type="button" class="small-btn" data-notify-owner="${esc(l.id)}">🔔 Notify Owner</button>
      ${waPhoneValid(l.mobile)
        ? waAnchor(l.mobile, `Namaste ${l.ownerName}, aapki library "${l.libraryName}" ki monthly fee ₹${l.monthlyFee || 0} (${l.currentMonth || ''}) due hai. Kripya jald jama kar dein. — Admin, HML Library`, '💬 WhatsApp')
        : `<span class="wa-issue"><span class="wa-issue-label">⚠️ Owner ka mobile number sahi nahi hai (${esc(l.mobile || 'nahi hai')}) — WhatsApp nahi khulega, Notify Owner use karo.</span></span>`}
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
  const onAdminSearch = debounce(() => {
    const pos = ($('#adminSearch') || {}).selectionStart;
    renderAdminLibraries();
    const input = $('#adminSearch');
    if (input) { input.focus(); try { input.setSelectionRange(pos, pos); } catch (_) {} }
  }, 90);
  search.addEventListener('input', (e) => { adminSearchQ = e.target.value; onAdminSearch(); });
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
          <label><span>Price (₹/month)</span><input name="price" type="number" min="0" step="any" inputmode="decimal" required></label>
          <label><span>Max Students</span><input name="maxStudents" type="number" min="0" step="any" inputmode="decimal" placeholder="0 = unlimited"></label>
          <label><span>Max Seats</span><input name="maxSeats" type="number" min="0" step="any" inputmode="decimal" placeholder="0 = unlimited"></label>
          <label><span>Duration (days)</span><input name="durationDays" type="number" min="1" step="any" inputmode="decimal" value="30"></label>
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
          <label><span>Platform Name</span><input name="platformName" value="${esc(s.platformName || s.name || 'HML Library')}"></label>
          <label><span>Support Email</span><input name="supportEmail" type="email" value="${esc(s.supportEmail || '')}"></label>
          <label><span>Support Phone / WhatsApp</span><input name="supportPhone" value="${esc(s.supportPhone || '')}"></label>
          <label><span>Logo URL (same-site/data URL under CSP)</span><input name="logoUrl" type="url" value="${esc(s.logoUrl || '')}"></label>
          <label><span>Primary Colour</span><input name="primaryColor" type="color" value="${esc(s.primaryColor || '#0b2545')}"></label>
          <label><span>Secondary Colour</span><input name="secondaryColor" type="color" value="${esc(s.secondaryColor || '#0f766e')}"></label>
          <label><span>Default Monthly Fee (₹)</span><input name="defaultMonthlyFee" type="number" min="0" step="any" inputmode="decimal" value="${esc(s.defaultMonthlyFee ?? '')}"></label>
          <label><span>Trial Days</span><input name="trialDays" type="number" min="0" step="any" inputmode="decimal" value="${esc(s.trialDays ?? '')}"></label>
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
      const otpauth = data.otpauthUri || data.otpauthUrl || data.otpauth || data.uri || '';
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

/* ---------- PWA: phone app install, same website data ---------- */
(function setupPwa() {
  const banner = $('#installBanner');
  const installBtn = $('#installBtn');
  const dismissBtn = $('#installDismiss');
  if (!banner || !installBtn) return;
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
  let deferredPrompt = null;
  let dismissed = false;
  try { dismissed = sessionStorage.getItem('loa-install-dismissed') === '1'; } catch { /* private mode */ }

  function showBanner() {
    if (isStandalone || dismissed) return;
    banner.classList.remove('hidden');
  }
  function hideBanner() { banner.classList.add('hidden'); }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    showBanner();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    hideBanner();
    toastOk('📱 App install ho gaya! Home screen se kholo.');
  });
  // iPhone Safari me install prompt nahi aata — steps wala banner dikhao.
  if (isIos && !isStandalone) setTimeout(showBanner, 1200);

  installBtn.addEventListener('click', async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice.catch(() => null);
      deferredPrompt = null;
      hideBanner();
      if (choice && choice.outcome === 'accepted') toastOk('📱 App install ho raha hai…');
      return;
    }
    if (isIos) {
      hideBanner();
      openModal('📱 iPhone par App Install Karo', `
        <div class="hint" style="display:grid;gap:.6rem;font-size:1rem;line-height:1.5">
          <p><strong>1.</strong> Neeche <strong>Share</strong> button dabao (⬆️ wala).</p>
          <p><strong>2.</strong> <strong>“Add to Home Screen”</strong> chuno.</p>
          <p><strong>3.</strong> <strong>Add</strong> dabao — home screen par Library app ka icon ban jayega.</p>
          <p>Data website wala hi rahega, alag account nahi banega.</p>
        </div>`, async () => { closeModal(); }, 'Samajh Gaya');
      return;
    }
    toastOk('Browser menu (⋮) se “Install app” / “Add to Home screen” chuno.');
  });
  if (dismissBtn) dismissBtn.addEventListener('click', () => {
    hideBanner();
    try { sessionStorage.setItem('loa-install-dismissed', '1'); } catch { /* ignore */ }
  });

  // Service worker: app jaldi khule, API data kabhi cache nahi.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              toastOk('✨ Naya update ready hai — page refresh karo.');
            }
          });
        });
      }).catch(() => { /* SW na chale to website normal chalegi */ });
    });
  }
})();

/* ---------- boot: restore existing session ---------- */
(async function boot() {
  applyTheme();
  applyLang();
  if (resetTokenParam) { showView('auth'); showAuthForm('resetConfirmForm'); return; }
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
