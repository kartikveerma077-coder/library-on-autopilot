'use strict';
/* Library On Autopilot frontend.
   Accounts and tenant data live on the server (Postgres in production).
   localStorage is used ONLY for the language preference. */

const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SHIFTS = ['Full-Day', 'Morning', 'Evening', 'Night'];
const today = () => new Date().toISOString().slice(0, 10);

const I18N = {
  en: {
    tabSignIn: 'Sign In', tabSignUp: 'Create Account', tabStudent: 'Student Portal',
    identifier: 'Mobile Number or Email', password: 'Password',
    keepSignedIn: 'Keep me signed in on this device', signInBtn: 'Sign In to Library',
    libraryName: 'Library Name', ownerName: 'Owner Name', mobile: 'Mobile Number',
    emailOptional: 'Email (Optional)', createPassword: 'Create Password (min 6)',
    confirmPassword: 'Confirm Password', signUpBtn: 'Create Account & Start',
    selectLibrary: 'Select Library', studentId: 'Student ID / Roll No',
    registeredMobile: 'Registered Mobile Number', studentBtn: 'Open Student Portal',
    studentHint: 'Your Student ID is given by your library owner (e.g. STU-001).',
  },
  hi: {
    tabSignIn: 'साइन इन', tabSignUp: 'नया अकाउंट बनाएं', tabStudent: 'स्टूडेंट पोर्टल',
    identifier: 'मोबाइल नंबर या ईमेल', password: 'पासवर्ड',
    keepSignedIn: 'इस डिवाइस पर साइन इन रखें', signInBtn: 'लाइब्रेरी में साइन इन करें',
    libraryName: 'लाइब्रेरी का नाम', ownerName: 'मालिक का नाम', mobile: 'मोबाइल नंबर',
    emailOptional: 'ईमेल (वैकल्पिक)', createPassword: 'पासवर्ड बनाएं (कम से कम 6)',
    confirmPassword: 'पासवर्ड की पुष्टि करें', signUpBtn: 'अकाउंट बनाएं और शुरू करें',
    selectLibrary: 'लाइब्रेरी चुनें', studentId: 'स्टूडेंट ID / रोल नंबर',
    registeredMobile: 'रजिस्टर्ड मोबाइल नंबर', studentBtn: 'स्टूडेंट पोर्टल खोलें',
    studentHint: 'आपकी स्टूडेंट ID लाइब्रेरी मालिक द्वारा दी जाती है (जैसे STU-001)।',
  },
  hinglish: {
    tabSignIn: 'Sign In', tabSignUp: 'Naya Account Banao', tabStudent: 'Student Portal',
    identifier: 'Mobile Number ya Email', password: 'Password',
    keepSignedIn: 'Is device par signed in rakho', signInBtn: 'Library Mein Sign In Karo',
    libraryName: 'Library Name', ownerName: 'Owner Name', mobile: 'Mobile Number',
    emailOptional: 'Email (Optional)', createPassword: 'Password Banao (min 6)',
    confirmPassword: 'Password Confirm Karo', signUpBtn: 'Account Banao aur Shuru Karo',
    selectLibrary: 'Library Select Karo', studentId: 'Student ID / Roll No',
    registeredMobile: 'Registered Mobile Number', studentBtn: 'Student Portal Kholo',
    studentHint: 'Tumhari Student ID library owner deta hai (jaise STU-001).',
  },
};

let lang = localStorage.getItem('loa-lang') || 'hinglish';
let account = null;
let workspace = null;
let section = 'overview';
let seatShift = 'Full-Day';
let studentSearch = '';
let attendanceDate = today();

function applyLang() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (I18N[lang] && I18N[lang][key]) el.textContent = I18N[lang][key];
  });
  document.querySelectorAll('.lang-btn').forEach((b) => b.classList.toggle('active', b.dataset.lang === lang));
}
document.querySelectorAll('.lang-btn').forEach((b) => b.addEventListener('click', () => {
  lang = b.dataset.lang;
  localStorage.setItem('loa-lang', lang);
  applyLang();
}));

async function api(pathname, options = {}) {
  const res = await fetch(pathname, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

function showAuthError(msg) {
  const el = $('#authError');
  el.textContent = msg || '';
  el.classList.toggle('hidden', !msg);
}
function showView(name) {
  $('#authView').classList.toggle('hidden', name !== 'auth');
  $('#studentView').classList.toggle('hidden', name !== 'student');
  $('#dashboardView').classList.toggle('hidden', name !== 'dashboard');
  $('#adminView').classList.toggle('hidden', name !== 'admin');
}

/* ---------- Tabs ---------- */
document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
  $('#signinForm').classList.toggle('hidden', tab.dataset.tab !== 'signin');
  $('#signupForm').classList.toggle('hidden', tab.dataset.tab !== 'signup');
  $('#studentForm').classList.toggle('hidden', tab.dataset.tab !== 'student');
  $('#adminForm').classList.add('hidden');
  showAuthError('');
  if (tab.dataset.tab === 'student') loadLibraries();
}));

async function loadLibraries() {
  try {
    const { libraries } = await api('/api/libraries');
    const select = $('#librarySelect');
    select.innerHTML = '<option value="">— Select Library —</option>' +
      libraries.map((l) => `<option value="${esc(l.id)}">${esc(l.libraryName)}</option>`).join('');
    if (!libraries.length) {
      select.innerHTML = '<option value="">No libraries registered yet</option>';
    }
  } catch (err) { showAuthError(err.message); }
}

/* ---------- Owner auth ---------- */
$('#signinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; showAuthError('');
  try {
    const data = await api('/api/auth/signin', {
      method: 'POST',
      body: { identifier: fd.get('identifier'), password: fd.get('password'), keepSignedIn: fd.get('keepSignedIn') === 'on' },
    });
    account = data.account;
    await loadWorkspace();
    showView('dashboard');
    renderDashboard();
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
        libraryName: fd.get('libraryName'), ownerName: fd.get('ownerName'),
        mobile: fd.get('mobile'), email: fd.get('email'),
        password: fd.get('password'), confirmPassword: fd.get('confirmPassword'),
      },
    });
    account = data.account;
    await loadWorkspace();
    showView('dashboard');
    renderDashboard();
  } catch (err) { showAuthError(err.message); } finally { btn.disabled = false; }
});

$('#signOutBtn').addEventListener('click', async () => {
  await api('/api/auth/signout', { method: 'POST' }).catch(() => {});
  account = null; workspace = null;
  showView('auth');
});

/* ---------- Student portal ---------- */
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
  showView('auth');
});

async function loadStudentPortal() {
  const data = await api('/api/student/me');
  const s = data.student;
  const cur = data.currency || '₹';
  $('#studentLibraryName').textContent = data.libraryName;
  const feeBadge = s.dueAmount > 0
    ? `<span class="badge due">Due ${cur}${s.dueAmount}</span>`
    : '<span class="badge paid">Fees Paid</span>';
  $('#studentContent').innerHTML = `
    <div class="card">
      <h2>${esc(s.name)} <span class="muted">(${esc(s.studentId)})</span></h2>
      <p>Seat: <strong>${s.seat ? 'Seat ' + s.seat : 'Not assigned'}</strong> · Shift: <strong>${esc(s.shift)}</strong></p>
      <p>Monthly Fee: ${cur}${s.fee} · Paid: ${cur}${s.paidAmount} · ${feeBadge}</p>
      ${s.dueDate ? `<p>Due Date: ${esc(s.dueDate)}</p>` : ''}
    </div>
    <div class="kpis">
      <div class="kpi"><div class="label">Days Present</div><div class="value">${data.attendanceSummary.present}</div></div>
      <div class="kpi"><div class="label">Days Absent</div><div class="value">${data.attendanceSummary.absent}</div></div>
    </div>
    <div class="card"><h3>My Attendance</h3>
      ${data.attendance.length ? `<table><tr><th>Date</th><th>Status</th></tr>${data.attendance.map((a) =>
        `<tr><td>${esc(a.date)}</td><td><span class="badge ${a.status === 'present' ? 'paid' : 'due'}">${esc(a.status)}</span></td></tr>`).join('')}</table>`
        : '<p class="muted">No attendance marked yet.</p>'}
    </div>
    <div class="card"><h3>My Payments</h3>
      ${data.payments.length ? `<table><tr><th>Date</th><th>Amount</th><th>Method</th><th>Receipt</th></tr>${data.payments.map((p) =>
        `<tr><td>${esc(p.date)}</td><td>${cur}${p.amount}</td><td>${esc(p.method)}</td><td>${esc(p.receiptNo)}</td></tr>`).join('')}</table>`
        : '<p class="muted">No payments recorded yet.</p>'}
    </div>`;
  showView('student');
}

/* ---------- Workspace ---------- */
async function loadWorkspace() {
  const data = await api('/api/workspace');
  workspace = data.workspace;
}
let saveTimer = null;
async function saveWorkspace() {
  $('#saveStatus').textContent = 'Saving…';
  try {
    const data = await api('/api/workspace', { method: 'PUT', body: { workspace } });
    workspace = data.workspace;
    $('#saveStatus').textContent = 'Saved ✓';
  } catch (err) {
    $('#saveStatus').textContent = 'Save failed: ' + err.message;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { $('#saveStatus').textContent = ''; }, 3000);
}
const cur = () => (workspace.settings.currency || '₹');
const dueOf = (s) => Math.max(0, (s.fee || 0) - (s.paidAmount || 0));
const waLink = (phone, text) => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) digits = '91' + digits;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
};

document.querySelectorAll('#sidenav button').forEach((b) => b.addEventListener('click', () => {
  section = b.dataset.section;
  renderDashboard();
}));

function renderDashboard() {
  if (!workspace) return;
  $('#dashLibraryName').textContent = workspace.settings.libraryName;
  $('#dashOwnerName').textContent = '· ' + workspace.settings.ownerName;
  document.querySelectorAll('#sidenav button').forEach((b) => b.classList.toggle('active', b.dataset.section === section));
  const renderers = {
    overview: renderOverview, seats: renderSeats, students: renderStudents,
    attendance: renderAttendance, fees: renderFees, calculator: renderCalculator,
    expenses: renderExpenses, broadcast: renderBroadcast, receipts: renderReceipts,
    settings: renderSettings,
  };
  (renderers[section] || renderOverview)();
}

function kpis() {
  const students = workspace.students;
  const paid = students.reduce((sum, s) => sum + Math.min(s.paidAmount || 0, s.fee || 0), 0);
  const due = students.reduce((sum, s) => sum + dueOf(s), 0);
  const expenses = workspace.expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const occupied = new Set(students.filter((s) => s.seat).map((s) => s.seat)).size;
  return { paid, due, expenses, profit: paid - expenses, occupied, capacity: workspace.settings.totalSeats };
}

function renderOverview() {
  const k = kpis();
  const pct = k.capacity ? Math.round((k.occupied / k.capacity) * 100) : 0;
  $('#dashboardContent').innerHTML = `
    <h2>Overview</h2>
    <div class="kpis">
      <div class="kpi"><div class="label">Fees Collected (Paid)</div><div class="value">${cur()}${k.paid}</div></div>
      <div class="kpi"><div class="label">Fees Due</div><div class="value">${cur()}${k.due}</div></div>
      <div class="kpi"><div class="label">Expenses</div><div class="value">${cur()}${k.expenses}</div></div>
      <div class="kpi"><div class="label">Profit</div><div class="value">${cur()}${k.profit}</div></div>
      <div class="kpi"><div class="label">Occupancy</div><div class="value">${k.occupied}/${k.capacity} (${pct}%)</div></div>
      <div class="kpi"><div class="label">Students</div><div class="value">${workspace.students.length}</div></div>
    </div>
    <div class="card"><h3>Quick Start</h3>
      <p class="muted">Add students from the Students tab (each gets a Student ID like STU-001 for the Student Portal),
      assign seats on the Live Seat Map, mark attendance daily, and collect fees from Fees Due.</p>
    </div>`;
}

/* ---------- Seat map ---------- */
function studentOnSeat(seat, shift) {
  return workspace.students.find((s) => s.seat === seat && (s.shift === shift || s.shift === 'Full-Day' || shift === 'Full-Day'));
}
function renderSeats() {
  const capacity = workspace.settings.totalSeats;
  let cells = '';
  for (let seat = 1; seat <= capacity; seat++) {
    const s = studentOnSeat(seat, seatShift);
    const status = !s ? 'free' : dueOf(s) > 0 ? 'due' : 'paid';
    cells += `<button type="button" class="seat ${status}" data-seat="${seat}">
      <div class="no">${seat}</div><div>${s ? esc(s.name) : 'Free'}</div>
      <div>${s ? esc(s.shift) : ''}</div></button>`;
  }
  $('#dashboardContent').innerHTML = `
    <h2>Live Seat Map</h2>
    <div class="toolbar">
      <label style="margin:0">Shift
        <select id="shiftSelect">${SHIFTS.map((sh) => `<option ${sh === seatShift ? 'selected' : ''}>${sh}</option>`).join('')}</select>
      </label>
      <span class="badge free">Free</span><span class="badge paid">Paid</span><span class="badge due">Due</span>
      <span class="muted">Capacity: ${capacity} seats (change in Settings)</span>
    </div>
    <div class="seat-grid">${cells}</div>`;
  $('#shiftSelect').addEventListener('change', (e) => { seatShift = e.target.value; renderSeats(); });
  document.querySelectorAll('.seat').forEach((el) => el.addEventListener('click', () => {
    const seat = Number(el.dataset.seat);
    const existing = studentOnSeat(seat, seatShift);
    openStudentModal(existing || null, { seat, shift: seatShift });
  }));
}

/* ---------- Students ---------- */
function renderStudents() {
  const q = studentSearch.toLowerCase();
  const rows = workspace.students
    .filter((s) => !q || s.name.toLowerCase().includes(q) || s.studentId.toLowerCase().includes(q) || String(s.phone).includes(q))
    .map((s) => `<tr>
      <td><strong>${esc(s.studentId)}</strong></td><td>${esc(s.name)}</td><td>${esc(s.phone)}</td>
      <td>${s.seat ? 'Seat ' + s.seat : '—'} · ${esc(s.shift)}</td>
      <td>${cur()}${s.fee}</td><td>${cur()}${s.paidAmount}</td>
      <td>${dueOf(s) > 0 ? `<span class="badge due">Due ${cur()}${dueOf(s)}</span>` : '<span class="badge paid">Paid</span>'}</td>
      <td><button class="small-btn" data-edit="${esc(s.studentId)}">Edit</button>
          <button class="danger-btn" data-remove="${esc(s.studentId)}">Remove</button></td></tr>`).join('');
  $('#dashboardContent').innerHTML = `
    <h2>Student Registry</h2>
    <div class="toolbar">
      <input id="studentSearch" type="search" placeholder="Search name, ID, mobile…" value="${esc(studentSearch)}">
      <button class="small-btn" id="addStudent">+ Add Student</button>
    </div>
    <div class="card">${workspace.students.length
      ? `<table><tr><th>Student ID</th><th>Name</th><th>Mobile</th><th>Seat / Shift</th><th>Fee</th><th>Paid</th><th>Status</th><th></th></tr>${rows}</table>`
      : '<p class="muted">No students yet. Add your first student — they will get a Student ID for the Student Portal.</p>'}
    </div>`;
  $('#studentSearch').addEventListener('input', (e) => { studentSearch = e.target.value; renderStudents(); $('#studentSearch').focus(); });
  $('#addStudent').addEventListener('click', () => openStudentModal(null, {}));
  document.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () =>
    openStudentModal(workspace.students.find((s) => s.studentId === b.dataset.edit), {})));
  document.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Remove this student? Their seat will become free.')) return;
    workspace.students = workspace.students.filter((s) => s.studentId !== b.dataset.remove);
    workspace.attendance = workspace.attendance.filter((a) => a.studentId !== b.dataset.remove);
    await saveWorkspace(); renderDashboard();
  }));
}

function openStudentModal(student, preset) {
  const s = student || { name: '', phone: '', email: '', seat: preset.seat || '', shift: preset.shift || 'Full-Day', fee: '', paidAmount: 0, dueDate: '', joinedDate: today() };
  openModal(student ? `Edit Student (${student.studentId})` : 'Add Student', `
    <label><span>Name</span><input name="name" required value="${esc(s.name)}"></label>
    <label><span>Mobile Number (for Student Portal + WhatsApp)</span><input name="phone" required inputmode="tel" value="${esc(s.phone)}"></label>
    <label><span>Email (optional)</span><input name="email" type="email" value="${esc(s.email || '')}"></label>
    <div class="grid2">
      <label><span>Seat No (1–${workspace.settings.totalSeats}, blank = none)</span>
        <input name="seat" type="number" min="1" max="${workspace.settings.totalSeats}" value="${s.seat || ''}"></label>
      <label><span>Shift</span><select name="shift">${SHIFTS.map((sh) => `<option ${sh === s.shift ? 'selected' : ''}>${sh}</option>`).join('')}</select></label>
    </div>
    <div class="grid2">
      <label><span>Monthly Fee (${cur()})</span><input name="fee" type="number" min="0" required value="${s.fee}"></label>
      <label><span>Paid Amount (${cur()})</span><input name="paidAmount" type="number" min="0" value="${s.paidAmount || 0}"></label>
    </div>
    <div class="grid2">
      <label><span>Joined Date</span><input name="joinedDate" type="date" value="${esc(s.joinedDate || today())}"></label>
      <label><span>Fee Due Date</span><input name="dueDate" type="date" value="${esc(s.dueDate || '')}"></label>
    </div>
    ${student ? '<button type="button" class="danger-btn" id="modalRemoveSeat">Remove from Seat</button>' : ''}
  `, async (fd) => {
    const seatVal = fd.get('seat') ? Number(fd.get('seat')) : null;
    const shiftVal = fd.get('shift');
    if (seatVal) {
      const clash = workspace.students.find((other) =>
        other.studentId !== (student && student.studentId) && other.seat === seatVal &&
        (other.shift === shiftVal || other.shift === 'Full-Day' || shiftVal === 'Full-Day'));
      if (clash) { alert(`Seat ${seatVal} is already taken by ${clash.name} (${clash.shift}).`); return false; }
    }
    const record = {
      id: student ? student.id : 'stu-' + Date.now(),
      studentId: student ? student.studentId : '',
      name: fd.get('name'), phone: fd.get('phone'), email: fd.get('email'),
      seat: seatVal, shift: shiftVal,
      fee: Number(fd.get('fee')) || 0, paidAmount: Number(fd.get('paidAmount')) || 0,
      joinedDate: fd.get('joinedDate'), dueDate: fd.get('dueDate'), notes: student ? student.notes : '',
    };
    if (student) {
      workspace.students = workspace.students.map((x) => (x.studentId === student.studentId ? record : x));
    } else {
      workspace.students.push(record); // server assigns the stable STU-xxx ID
    }
    await saveWorkspace();
    renderDashboard();
    return true;
  });
  const removeBtn = $('#modalRemoveSeat');
  if (removeBtn) removeBtn.addEventListener('click', async () => {
    workspace.students = workspace.students.map((x) => (x.studentId === student.studentId ? { ...x, seat: null } : x));
    closeModal();
    await saveWorkspace(); renderDashboard();
  });
}

/* ---------- Attendance ---------- */
function renderAttendance() {
  const marked = new Map(workspace.attendance.filter((a) => a.date === attendanceDate).map((a) => [a.studentId, a.status]));
  const rows = workspace.students.map((s) => {
    const status = marked.get(s.studentId) || '';
    return `<tr><td><strong>${esc(s.studentId)}</strong></td><td>${esc(s.name)}</td>
      <td>${s.seat ? 'Seat ' + s.seat : '—'} · ${esc(s.shift)}</td>
      <td>${status ? `<span class="badge ${status === 'present' ? 'paid' : 'due'}">${status}</span>` : '<span class="badge free">not marked</span>'}</td>
      <td><button class="small-btn" data-present="${esc(s.studentId)}">Present</button>
          <button class="danger-btn" data-absent="${esc(s.studentId)}">Absent</button></td></tr>`;
  }).join('');
  $('#dashboardContent').innerHTML = `
    <h2>Attendance</h2>
    <div class="toolbar">
      <label style="margin:0">Date <input id="attendanceDate" type="date" value="${attendanceDate}"></label>
      <button class="small-btn" id="markAllPresent">Mark All Present</button>
    </div>
    <div class="card">${workspace.students.length
      ? `<table><tr><th>Student ID</th><th>Name</th><th>Seat / Shift</th><th>Status</th><th>Mark</th></tr>${rows}</table>`
      : '<p class="muted">Add students first, then mark attendance here. Students see it in their portal.</p>'}
    </div>`;
  $('#attendanceDate').addEventListener('change', (e) => { attendanceDate = e.target.value || today(); renderAttendance(); });
  const mark = async (studentId, status) => {
    workspace.attendance = workspace.attendance.filter((a) => !(a.date === attendanceDate && a.studentId === studentId));
    workspace.attendance.push({ date: attendanceDate, studentId, status });
    await saveWorkspace(); renderAttendance();
  };
  document.querySelectorAll('[data-present]').forEach((b) => b.addEventListener('click', () => mark(b.dataset.present, 'present')));
  document.querySelectorAll('[data-absent]').forEach((b) => b.addEventListener('click', () => mark(b.dataset.absent, 'absent')));
  $('#markAllPresent').addEventListener('click', async () => {
    for (const s of workspace.students) {
      workspace.attendance = workspace.attendance.filter((a) => !(a.date === attendanceDate && a.studentId === s.studentId));
      workspace.attendance.push({ date: attendanceDate, studentId: s.studentId, status: 'present' });
    }
    await saveWorkspace(); renderAttendance();
  });
}

/* ---------- Fees due ---------- */
function renderFees() {
  const dueStudents = workspace.students.filter((s) => dueOf(s) > 0);
  const rows = dueStudents.map((s) => {
    const msg = `Namaste ${s.name}, aapki ${workspace.settings.libraryName} ki fees ${cur()}${dueOf(s)} due hai${s.dueDate ? ' (due date: ' + s.dueDate + ')' : ''}. Kripya jald jama kar dein. Dhanyavaad!`;
    return `<tr><td><strong>${esc(s.studentId)}</strong></td><td>${esc(s.name)}</td><td>${esc(s.phone)}</td>
      <td>${cur()}${s.fee}</td><td>${cur()}${s.paidAmount}</td><td><span class="badge due">Due ${cur()}${dueOf(s)}</span></td>
      <td>${esc(s.dueDate || '—')}</td>
      <td><button class="small-btn" data-markpaid="${esc(s.studentId)}">Mark Paid</button>
          <a class="small-btn" style="text-decoration:none" target="_blank" rel="noopener" href="${waLink(s.phone, msg)}">WhatsApp Reminder</a></td></tr>`;
  }).join('');
  $('#dashboardContent').innerHTML = `
    <h2>Fees Due</h2>
    <div class="card">${dueStudents.length
      ? `<table><tr><th>ID</th><th>Name</th><th>Mobile</th><th>Fee</th><th>Paid</th><th>Due</th><th>Due Date</th><th>Actions</th></tr>${rows}</table>`
      : '<p class="muted">No fees due. Sab paid hai 🎉</p>'}
    </div>`;
  document.querySelectorAll('[data-markpaid]').forEach((b) => b.addEventListener('click', () => {
    const s = workspace.students.find((x) => x.studentId === b.dataset.markpaid);
    openModal(`Collect Fee — ${s.name} (${s.studentId})`, `
      <label><span>Amount (${cur()})</span><input name="amount" type="number" min="1" required value="${dueOf(s)}"></label>
      <label><span>Method</span><select name="method"><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option></select></label>
      <label><span>Date</span><input name="date" type="date" value="${today()}"></label>
    `, async (fd) => {
      const amount = Number(fd.get('amount')) || 0;
      s.paidAmount = (s.paidAmount || 0) + amount;
      workspace.payments.push({
        id: 'pay-' + Date.now(), studentId: s.studentId, studentName: s.name,
        amount, method: fd.get('method'), date: fd.get('date'),
        receiptNo: 'RCP-' + String(workspace.payments.length + 1).padStart(4, '0'),
      });
      await saveWorkspace(); renderDashboard();
      return true;
    });
  }));
}

/* ---------- Pro-rata calculator ---------- */
function renderCalculator() {
  $('#dashboardContent').innerHTML = `
    <h2>Pro-Rata Calculator</h2>
    <div class="card">
      <p class="muted">Student beech month mein join/leave kare to sirf use kiye gaye dinon ki fees calculate karo.</p>
      <div class="grid2">
        <label><span>Monthly Fee (${cur()})</span><input id="calcFee" type="number" min="0" value="1000"></label>
        <label><span>Total Days in Month</span><input id="calcTotal" type="number" min="1" max="31" value="30"></label>
        <label><span>Days Used / Remaining</span><input id="calcUsed" type="number" min="0" max="31" value="15"></label>
      </div>
      <h3 id="calcResult"></h3>
    </div>`;
  const update = () => {
    const fee = Number($('#calcFee').value) || 0;
    const total = Math.max(1, Number($('#calcTotal').value) || 30);
    const used = Math.max(0, Number($('#calcUsed').value) || 0);
    const amount = Math.round((fee / total) * used);
    $('#calcResult').textContent = `Pro-rata amount: ${cur()}${amount}  (${cur()}${(fee / total).toFixed(2)}/day × ${used} days)`;
  };
  ['calcFee', 'calcTotal', 'calcUsed'].forEach((id) => $('#' + id).addEventListener('input', update));
  update();
}

/* ---------- Expenses ---------- */
function renderExpenses() {
  const total = workspace.expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const rows = workspace.expenses.map((e) => `<tr><td>${esc(e.date || '—')}</td><td>${esc(e.title)}</td>
    <td>${esc(e.category || '—')}</td><td>${cur()}${e.amount}</td>
    <td><button class="small-btn" data-editexp="${esc(e.id)}">Edit</button>
        <button class="danger-btn" data-delexp="${esc(e.id)}">Delete</button></td></tr>`).join('');
  $('#dashboardContent').innerHTML = `
    <h2>Expenses</h2>
    <div class="toolbar"><button class="small-btn" id="addExpense">+ Add Expense</button>
      <span class="muted">Total: ${cur()}${total}</span></div>
    <div class="card">${workspace.expenses.length
      ? `<table><tr><th>Date</th><th>Title</th><th>Category</th><th>Amount</th><th></th></tr>${rows}</table>`
      : '<p class="muted">No expenses recorded yet (rent, electricity, wifi, chai…).</p>'}
    </div>`;
  const expenseModal = (expense) => {
    const e = expense || { title: '', category: '', amount: '', date: today() };
    openModal(expense ? 'Edit Expense' : 'Add Expense', `
      <label><span>Title</span><input name="title" required value="${esc(e.title)}"></label>
      <label><span>Category</span><input name="category" value="${esc(e.category)}" placeholder="Rent / Electricity / Wifi"></label>
      <label><span>Amount (${cur()})</span><input name="amount" type="number" min="0" required value="${e.amount}"></label>
      <label><span>Date</span><input name="date" type="date" value="${esc(e.date || today())}"></label>
    `, async (fd) => {
      const record = { id: expense ? expense.id : 'exp-' + Date.now(), title: fd.get('title'), category: fd.get('category'), amount: Number(fd.get('amount')) || 0, date: fd.get('date') };
      if (expense) workspace.expenses = workspace.expenses.map((x) => (x.id === expense.id ? record : x));
      else workspace.expenses.push(record);
      await saveWorkspace(); renderDashboard();
      return true;
    });
  };
  $('#addExpense').addEventListener('click', () => expenseModal(null));
  document.querySelectorAll('[data-editexp]').forEach((b) => b.addEventListener('click', () =>
    expenseModal(workspace.expenses.find((e) => e.id === b.dataset.editexp))));
  document.querySelectorAll('[data-delexp]').forEach((b) => b.addEventListener('click', async () => {
    workspace.expenses = workspace.expenses.filter((e) => e.id !== b.dataset.delexp);
    await saveWorkspace(); renderDashboard();
  }));
}

/* ---------- Broadcast ---------- */
function renderBroadcast() {
  const log = [...workspace.broadcasts].reverse().map((b) => `<tr><td>${esc(String(b.date).slice(0, 10))}</td>
    <td>${esc(b.audience)}</td><td>${esc(b.message)}</td></tr>`).join('');
  $('#dashboardContent').innerHTML = `
    <h2>Broadcast Message</h2>
    <div class="card">
      <label><span>Message</span><textarea id="bcMessage" rows="3" placeholder="Kal library band rahegi…"></textarea></label>
      <label><span>Audience</span><select id="bcAudience">
        <option value="all">All Students</option><option value="due">Fees Due Only</option><option value="paid">Paid Only</option>
      </select></label>
      <button class="primary" id="bcSend" type="button">Save &amp; Generate WhatsApp Links</button>
      <div id="bcLinks" style="margin-top:1rem"></div>
      <p class="hint">WhatsApp links open wa.me chats one by one — tap each student to send. (Automatic bulk sending needs the WhatsApp Business API.)</p>
    </div>
    <div class="card"><h3>Broadcast Log</h3>
      ${workspace.broadcasts.length ? `<table><tr><th>Date</th><th>Audience</th><th>Message</th></tr>${log}</table>` : '<p class="muted">No broadcasts yet.</p>'}
    </div>`;
  $('#bcSend').addEventListener('click', async () => {
    const message = $('#bcMessage').value.trim();
    const audience = $('#bcAudience').value;
    if (!message) { alert('Message likho pehle.'); return; }
    workspace.broadcasts.push({ id: 'bc-' + Date.now(), message, audience, date: new Date().toISOString() });
    await saveWorkspace();
    const targets = workspace.students.filter((s) =>
      audience === 'all' ? true : audience === 'due' ? dueOf(s) > 0 : dueOf(s) === 0);
    $('#bcLinks').innerHTML = targets.length
      ? targets.map((s) => `<p><a class="small-btn" style="text-decoration:none" target="_blank" rel="noopener"
          href="${waLink(s.phone, message)}">WhatsApp: ${esc(s.name)} (${esc(s.studentId)})</a></p>`).join('')
      : '<p class="muted">Is audience mein koi student nahi hai.</p>';
  });
}

/* ---------- Receipts ---------- */
function renderReceipts() {
  const rows = [...workspace.payments].reverse().map((p) => `<tr><td>${esc(p.receiptNo)}</td><td>${esc(p.date)}</td>
    <td>${esc(p.studentName)} (${esc(p.studentId)})</td><td>${cur()}${p.amount}</td><td>${esc(p.method)}</td>
    <td><button class="small-btn" data-receipt="${esc(p.id)}">View / Print</button></td></tr>`).join('');
  $('#dashboardContent').innerHTML = `
    <h2>Digital Receipts</h2>
    <div class="card">${workspace.payments.length
      ? `<table><tr><th>Receipt</th><th>Date</th><th>Student</th><th>Amount</th><th>Method</th><th></th></tr>${rows}</table>`
      : '<p class="muted">No payments yet. Collect a fee from Fees Due and a receipt will appear here.</p>'}
    </div>
    <div id="receiptArea"></div>`;
  document.querySelectorAll('[data-receipt]').forEach((b) => b.addEventListener('click', () => {
    const p = workspace.payments.find((x) => x.id === b.dataset.receipt);
    $('#receiptArea').innerHTML = `
      <div class="receipt" id="receiptPrint">
        <h3>${esc(workspace.settings.libraryName)}</h3>
        <p class="muted">Fee Receipt · ${esc(p.receiptNo)}</p>
        <p>Received from: <strong>${esc(p.studentName)}</strong> (${esc(p.studentId)})</p>
        <p>Amount: <strong>${cur()}${p.amount}</strong> via ${esc(p.method)}</p>
        <p>Date: ${esc(p.date)}</p>
        <p class="muted">Owner: ${esc(workspace.settings.ownerName)}</p>
      </div>
      <p><button class="small-btn" onclick="window.print()">Print Receipt</button></p>`;
  }));
}

/* ---------- Settings & data ---------- */
function renderSettings() {
  const s = workspace.settings;
  $('#dashboardContent').innerHTML = `
    <h2>Settings &amp; Data</h2>
    <div class="card"><h3>Library Branding &amp; Capacity</h3>
      <form id="settingsForm">
        <label><span>Library Name</span><input name="libraryName" required value="${esc(s.libraryName)}"></label>
        <label><span>Owner Name</span><input name="ownerName" required value="${esc(s.ownerName)}"></label>
        <label><span>Total Seats (Capacity, 1–500)</span>
          <input name="totalSeats" type="number" min="1" max="500" required value="${s.totalSeats}"></label>
        <label><span>Currency Symbol</span><input name="currency" maxlength="8" value="${esc(s.currency)}"></label>
        <button class="primary" type="submit">Save Settings</button>
      </form>
    </div>
    <div class="card"><h3>Change Password</h3>
      <form id="passwordForm">
        <label><span>Current Password</span><input name="currentPassword" type="password" required autocomplete="current-password"></label>
        <label><span>New Password (min 6)</span><input name="newPassword" type="password" required minlength="6" autocomplete="new-password"></label>
        <button class="primary" type="submit">Change Password</button>
      </form>
      <p id="passwordMsg"></p>
    </div>
    <div class="card"><h3>Export / Backup / Restore</h3>
      <div class="toolbar">
        <button class="small-btn" id="exportCsv">Export Students CSV</button>
        <button class="small-btn" id="exportJson">Download JSON Backup</button>
        <label class="small-btn" style="margin:0">Restore JSON Backup
          <input id="importJson" type="file" accept="application/json" class="hidden"></label>
      </div>
      <p class="muted">Account mobile: ${esc(account ? account.mobile : '')}</p>
    </div>`;
  $('#settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    workspace.settings = {
      ...workspace.settings,
      libraryName: fd.get('libraryName'), ownerName: fd.get('ownerName'),
      totalSeats: Math.min(500, Math.max(1, Number(fd.get('totalSeats')) || 60)),
      currency: fd.get('currency') || '₹',
    };
    await saveWorkspace(); renderDashboard();
  });
  $('#passwordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: fd.get('currentPassword'), newPassword: fd.get('newPassword') },
      });
      $('#passwordMsg').textContent = 'Password changed ✓';
      e.target.reset();
    } catch (err) { $('#passwordMsg').textContent = err.message; }
  });
  $('#exportCsv').addEventListener('click', () => {
    const header = 'Student ID,Name,Mobile,Email,Seat,Shift,Fee,Paid,Due,Due Date,Joined\n';
    const lines = workspace.students.map((st) => [st.studentId, st.name, st.phone, st.email, st.seat || '', st.shift, st.fee, st.paidAmount, dueOf(st), st.dueDate, st.joinedDate]
      .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
    download('students.csv', header + lines.join('\n'), 'text/csv');
  });
  $('#exportJson').addEventListener('click', () =>
    download('library-backup.json', JSON.stringify(workspace, null, 2), 'application/json'));
  $('#importJson').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!confirm('Restore this backup? Current data will be replaced.')) return;
      workspace = parsed;
      await saveWorkspace(); renderDashboard();
    } catch { alert('Invalid backup file.'); }
  });
}

function download(filename, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- Modal ---------- */
let modalSubmit = null;
function openModal(title, bodyHtml, onSubmit) {
  $('#modalTitle').textContent = title;
  $('#modalForm').innerHTML = bodyHtml + `
    <div class="modal-actions">
      <button type="button" class="ghost" id="modalCancel">Cancel</button>
      <button type="submit" class="primary">Save</button>
    </div>`;
  modalSubmit = onSubmit;
  $('#modalBackdrop').classList.remove('hidden');
  $('#modalCancel').addEventListener('click', closeModal);
}
function closeModal() { $('#modalBackdrop').classList.add('hidden'); modalSubmit = null; }
$('#modalForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!modalSubmit) return;
  const result = await modalSubmit(new FormData(e.target));
  if (result !== false) closeModal();
});
$('#modalBackdrop').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeModal(); });

/* ---------- Admin ---------- */
let adminSetupRequired = false;
let adminLibraries = [];

async function openAdminForm() {
  showAuthError('');
  try {
    const status = await api('/api/admin/status');
    adminSetupRequired = Boolean(status.setupRequired);
    if (status.signedIn) { await loadAdminPanel(); return; }
  } catch { adminSetupRequired = false; }
  $('#signinForm').classList.add('hidden');
  $('#signupForm').classList.add('hidden');
  $('#studentForm').classList.add('hidden');
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
  $('#adminFormTitle').textContent = adminSetupRequired ? 'Admin Setup' : 'Admin Login';
  $('#adminFormHint').textContent = adminSetupRequired
    ? 'First time only: enter the one-time setup code from the server settings and create your admin password.'
    : 'Enter your admin password to manage all libraries on this device.';
  $('#adminSetupCodeField').classList.toggle('hidden', !adminSetupRequired);
  $('#adminConfirmField').classList.toggle('hidden', !adminSetupRequired);
  $('#adminPasswordLabel').textContent = adminSetupRequired ? 'Create Admin Password (min 8)' : 'Admin Password';
  $('#adminSubmitBtn').textContent = adminSetupRequired ? 'Set Up Admin & Open Panel' : 'Admin Login';
  $('#adminForm').classList.remove('hidden');
}
$('#adminLoginBtn').addEventListener('click', openAdminForm);
$('#adminBackBtn').addEventListener('click', () => {
  $('#adminForm').classList.add('hidden');
  document.querySelector('.tab[data-tab="signin"]').click();
});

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
      await api('/api/admin/signin', { method: 'POST', body: { password: fd.get('password') } });
    }
    e.target.reset();
    await loadAdminPanel();
  } catch (err) { showAuthError(err.message); } finally { btn.disabled = false; }
});

function renderAdminLibraries() {
  const q = ($('#adminSearch').value || '').trim().toLowerCase();
  const rows = adminLibraries.filter((l) => !q ||
    [l.libraryName, l.ownerName, l.mobile].some((v) => String(v || '').toLowerCase().includes(q)));
  $('#adminLibraries').innerHTML = rows.length ? `
    <table><tr><th>Library</th><th>Owner</th><th>Mobile</th><th>Email</th><th>Students</th><th>Joined</th><th></th></tr>
    ${rows.map((l) => `<tr>
      <td><strong>${esc(l.libraryName)}</strong></td>
      <td>${esc(l.ownerName)}</td>
      <td>${esc(l.mobile)}</td>
      <td>${esc(l.emailMasked || '—')}</td>
      <td>${l.studentCount}</td>
      <td>${l.createdAt ? esc(String(l.createdAt).slice(0, 10)) : '—'}</td>
      <td><button type="button" class="danger-btn" data-remove-library="${esc(l.id)}"
        data-library-name="${esc(l.libraryName)}" data-owner-name="${esc(l.ownerName)}">Remove</button></td>
    </tr>`).join('')}</table>`
    : '<p class="muted">No libraries found.</p>';
  document.querySelectorAll('[data-remove-library]').forEach((btn) => btn.addEventListener('click', async () => {
    const name = btn.dataset.libraryName;
    const owner = btn.dataset.ownerName;
    if (!confirm(`Remove "${name}" (${owner})?\n\nTheir account, library and all students will be deleted and they cannot sign in again. This cannot be undone.`)) return;
    btn.disabled = true;
    try {
      await api(`/api/admin/libraries/${encodeURIComponent(btn.dataset.removeLibrary)}`, { method: 'DELETE' });
      await loadAdminPanel(`Removed "${name}".`);
    } catch (err) {
      const msg = $('#adminMsg');
      msg.textContent = err.message;
      msg.className = 'error';
      btn.disabled = false;
    }
  }));
}

async function loadAdminPanel(message) {
  const data = await api('/api/admin/libraries');
  adminLibraries = data.libraries || [];
  const msg = $('#adminMsg');
  msg.textContent = message || '';
  msg.className = message ? 'ok' : 'hidden';
  renderAdminLibraries();
  showView('admin');
}
$('#adminSearch').addEventListener('input', renderAdminLibraries);
$('#adminRefresh').addEventListener('click', () => loadAdminPanel().catch((err) => alert(err.message)));
$('#adminSignOut').addEventListener('click', async () => {
  await api('/api/admin/signout', { method: 'POST' }).catch(() => {});
  adminLibraries = [];
  showView('auth');
  document.querySelector('.tab[data-tab="signin"]').click();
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
    e.target.reset();
  } catch (err) { msg.textContent = err.message; }
});

/* ---------- Boot: restore existing session ---------- */
(async function boot() {
  applyLang();
  try {
    const data = await api('/api/auth/me');
    account = data.account;
    await loadWorkspace();
    showView('dashboard');
    renderDashboard();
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
})();
