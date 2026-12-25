'use strict';

const SHIFTS = ['Full-Day', 'Morning', 'Evening', 'Night'];
const DEFAULT_SEATS = 60;

function str(v, max = 200) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function clampSeats(v) {
  const n = Math.round(num(v, DEFAULT_SEATS));
  return Math.min(500, Math.max(1, n || DEFAULT_SEATS));
}

function defaultWorkspace(account) {
  return {
    settings: {
      libraryName: account.libraryName,
      ownerName: account.ownerName,
      totalSeats: DEFAULT_SEATS,
      currency: '₹',
      nextStudentSeq: 1,
    },
    students: [],
    expenses: [],
    broadcasts: [],
    payments: [],
    attendance: [], // [{date:'YYYY-MM-DD', studentId:'STU-001', status:'present'|'absent'}]
  };
}

// Validate + normalise a client-supplied workspace before persisting.
// Unknown fields are dropped; student IDs are kept stable and assigned
// (STU-001, STU-002, ...) to any student missing one.
function sanitiseWorkspace(input, account) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('Workspace must be an object.'), { status: 400 });
  }
  const base = defaultWorkspace(account);
  const s = (input.settings && typeof input.settings === 'object') ? input.settings : {};
  const settings = {
    libraryName: str(s.libraryName, 120) || base.settings.libraryName,
    ownerName: str(s.ownerName, 120) || base.settings.ownerName,
    totalSeats: clampSeats(s.totalSeats),
    currency: str(s.currency, 8) || '₹',
    nextStudentSeq: Math.max(1, Math.round(num(s.nextStudentSeq, 1))),
  };

  const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);

  let seq = settings.nextStudentSeq;
  const usedIds = new Set();
  const students = arr(input.students, 5000).map((raw) => {
    const st = (raw && typeof raw === 'object') ? raw : {};
    let studentId = str(st.studentId, 32).toUpperCase();
    if (!studentId || usedIds.has(studentId)) {
      do { studentId = `STU-${String(seq++).padStart(3, '0')}`; } while (usedIds.has(studentId));
    } else {
      const m = /^STU-(\d+)$/.exec(studentId);
      if (m) seq = Math.max(seq, Number(m[1]) + 1);
    }
    usedIds.add(studentId);
    const seat = Math.round(num(st.seat, 0));
    return {
      id: str(st.id, 64) || studentId,
      studentId,
      name: str(st.name, 120),
      phone: str(st.phone, 32),
      email: str(st.email, 160).toLowerCase(),
      seat: seat >= 1 && seat <= settings.totalSeats ? seat : null,
      shift: SHIFTS.includes(st.shift) ? st.shift : 'Full-Day',
      fee: Math.max(0, num(st.fee)),
      paidAmount: Math.max(0, num(st.paidAmount)),
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(st.dueDate || '') ? st.dueDate : '',
      joinedDate: /^\d{4}-\d{2}-\d{2}$/.test(st.joinedDate || '') ? st.joinedDate : '',
      notes: str(st.notes, 500),
    };
  }).filter((st) => st.name);
  settings.nextStudentSeq = Math.max(seq, settings.nextStudentSeq);

  const expenses = arr(input.expenses, 5000).map((raw) => {
    const e = (raw && typeof raw === 'object') ? raw : {};
    return {
      id: str(e.id, 64) || `exp-${Math.random().toString(36).slice(2, 10)}`,
      title: str(e.title, 160),
      category: str(e.category, 80),
      amount: Math.max(0, num(e.amount)),
      date: /^\d{4}-\d{2}-\d{2}$/.test(e.date || '') ? e.date : '',
    };
  }).filter((e) => e.title);

  const broadcasts = arr(input.broadcasts, 1000).map((raw) => {
    const b = (raw && typeof raw === 'object') ? raw : {};
    return {
      id: str(b.id, 64) || `bc-${Math.random().toString(36).slice(2, 10)}`,
      message: str(b.message, 2000),
      audience: ['all', 'due', 'paid'].includes(b.audience) ? b.audience : 'all',
      date: str(b.date, 40),
    };
  }).filter((b) => b.message);

  const payments = arr(input.payments, 10000).map((raw) => {
    const p = (raw && typeof raw === 'object') ? raw : {};
    return {
      id: str(p.id, 64) || `pay-${Math.random().toString(36).slice(2, 10)}`,
      studentId: str(p.studentId, 32).toUpperCase(),
      studentName: str(p.studentName, 120),
      amount: Math.max(0, num(p.amount)),
      method: str(p.method, 40) || 'Cash',
      date: /^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : '',
      receiptNo: str(p.receiptNo, 40),
    };
  }).filter((p) => p.amount > 0);

  const validStudentIds = new Set(students.map((st) => st.studentId));
  const attendanceMap = new Map();
  for (const raw of arr(input.attendance, 50000)) {
    const a = (raw && typeof raw === 'object') ? raw : {};
    const studentId = str(a.studentId, 32).toUpperCase();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date || '')) continue;
    if (!validStudentIds.has(studentId)) continue;
    if (!['present', 'absent'].includes(a.status)) continue;
    attendanceMap.set(`${a.date}|${studentId}`, { date: a.date, studentId, status: a.status });
  }

  return { settings, students, expenses, broadcasts, payments, attendance: [...attendanceMap.values()] };
}

module.exports = { SHIFTS, DEFAULT_SEATS, defaultWorkspace, sanitiseWorkspace };
