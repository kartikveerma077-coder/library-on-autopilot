'use strict';

/*
 * Workspace schema v2 (per-tenant JSON document).
 *
 * Backward compatibility:
 * - Legacy workspaces (settings.totalSeats + students with numeric `seat`
 *   and a shift *name*) migrate in sanitiseWorkspace(): a seatLayout is
 *   generated from totalSeats, default shifts are created, and every new
 *   field gets a safe default. Nothing is invented beyond those defaults.
 * - Student `seat` (number) and `shift` (name) are kept alongside the new
 *   `seatId` / `shiftId` so the existing frontend keeps working.
 * - Gender values stay 'boy' | 'girl' | 'unknown'. Colour choice (owner's
 *   decision): boy/male = RED, girl/female = BLUE (settings.seatColors).
 */

const SCHEMA_VERSION = 2;
const SHIFTS = ['Full-Day', 'Morning', 'Evening', 'Night'];
const DEFAULT_SEATS = 60;
const MAX_SEATS = 2000;

const DEFAULT_SEAT_COLORS = {
  male: '#dc2626', // boy students: red
  female: '#2563eb', // girl students: blue
  available: '#16a34a',
  reserved: '#eab308',
  unavailable: '#6b7280',
};

const DEFAULT_SHIFTS = [
  { id: 'morning', name: 'Morning', startTime: '06:00', endTime: '12:00', fee: 0, active: true },
  { id: 'evening', name: 'Evening', startTime: '12:00', endTime: '18:00', fee: 0, active: true },
  { id: 'night', name: 'Night', startTime: '18:00', endTime: '23:00', fee: 0, active: true },
  { id: 'full-day', name: 'Full-Day', startTime: '00:00', endTime: '23:59', fee: 0, active: true },
  { id: 'exam-preparation', name: 'Exam Preparation', startTime: '06:00', endTime: '22:00', fee: 0, active: true },
  { id: 'custom', name: 'Custom', startTime: '09:00', endTime: '17:00', fee: 0, active: true },
];

const EXPENSE_CATEGORIES = [
  'Rent', 'Electricity', 'Internet', 'Staff Salary', 'Cleaning', 'Maintenance',
  'Furniture', 'Books & Material', 'Marketing', 'Water', 'Other',
];
const PAYMENT_TYPES = ['fee', 'admission', 'security-deposit', 'advance', 'late-fee', 'other'];
const PAYMENT_STATUSES = ['paid', 'pending', 'partial', 'failed', 'refunded'];
const MEMBERSHIP_STATUSES = ['active', 'inactive', 'deactivated'];
const SEAT_STATUSES = ['available', 'reserved', 'unavailable'];

/* ---------------- small helpers ---------------- */
function str(v, max = 200) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function money(v) { return Math.round(Math.max(0, num(v)) * 100) / 100; }
function bool(v, fallback = false) {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return fallback;
}
function arr(v, max) { return Array.isArray(v) ? v.slice(0, max) : []; }
// Append-only records: when over the cap keep the NEWEST, never silently
// drop the record the user just saved.
function arrLast(v, max) { return Array.isArray(v) ? v.slice(-max) : []; }
function obj(v) { return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {}; }
function isDate(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v); }
function dateOrEmpty(v) { return isDate(v) ? v : ''; }
function isMonth(v) { return typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v); }
function clampSeats(v) {
  const n = Math.round(num(v, DEFAULT_SEATS));
  return Math.min(MAX_SEATS, Math.max(1, n || DEFAULT_SEATS));
}
function randId(prefix) { return `${prefix}-${Math.random().toString(36).slice(2, 10)}`; }
function slug(v, fallback) {
  const s = str(v, 80).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}
function hexColor(v, fallback) {
  const s = str(v, 9);
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}
function imageUrl(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/i.test(s)) return s.slice(0, 400000);
  if (/^https?:\/\/[^\s]+$/i.test(s)) return s.slice(0, 2000);
  return '';
}
function timeOr(v, fallback) {
  const s = str(v, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : fallback;
}
function isoOr(v) {
  const s = str(v, 40);
  return s && !Number.isNaN(Date.parse(s)) ? s : '';
}
// Drop anything that looks like a secret from free-form detail objects.
const SECRET_KEY = /(secret|token|password|passwd|api[-_]?key|access[-_]?key|private|credential|authorization)/i;
function safeDetails(v, depth = 0) {
  if (depth > 3) return undefined;
  if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
    return typeof v === 'string' ? v.slice(0, 500) : v;
  }
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => safeDetails(x, depth + 1));
  if (typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v).slice(0, 30)) {
      if (SECRET_KEY.test(k)) continue;
      const clean = safeDetails(val, depth + 1);
      if (clean !== undefined) out[k.slice(0, 60)] = clean;
    }
    return out;
  }
  return undefined;
}

/* ---------------- shifts ---------------- */
function sanitiseShifts(input) {
  const raw = arr(input, 50);
  if (!raw.length) return DEFAULT_SHIFTS.map((s) => ({ ...s }));
  const seen = new Set();
  const shifts = [];
  for (const item of raw) {
    const s = obj(item);
    const name = str(s.name, 80);
    if (!name) continue;
    let id = slug(s.id || name, randId('shift'));
    if (seen.has(id)) id = `${id}-${shifts.length + 1}`;
    seen.add(id);
    shifts.push({
      id,
      name,
      startTime: timeOr(s.startTime || s.start, '09:00'),
      endTime: timeOr(s.endTime || s.end, '17:00'),
      fee: money(s.fee),
      active: bool(s.active, true),
    });
  }
  return shifts.length ? shifts : DEFAULT_SHIFTS.map((s) => ({ ...s }));
}

function timeToMinutes(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(t || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
// Intervals for a shift; overnight shifts (end <= start, e.g. 22:00-06:00)
// wrap past midnight and become two intervals. Adjacent shifts that only
// touch (Morning ends 12:00, Evening starts 12:00) do NOT overlap.
function shiftIntervals(shift) {
  const s = obj(shift);
  let start = timeToMinutes(s.startTime);
  let end = timeToMinutes(s.endTime);
  if (start === null) start = 0;
  if (end === null) end = 23 * 60 + 59;
  if (end === start) return [[0, 24 * 60]]; // treat as full day
  if (end > start) return [[start, end]];
  return [[start, 24 * 60], [0, end]];
}
function shiftsOverlap(a, b) {
  for (const [a1, a2] of shiftIntervals(a)) {
    for (const [b1, b2] of shiftIntervals(b)) {
      if (a1 < b2 && b1 < a2) return true;
    }
  }
  return false;
}
function findShift(shifts, ref) {
  const value = str(ref, 80);
  if (!value) return null;
  return shifts.find((s) => s.id === value || s.name.toLowerCase() === value.toLowerCase()) || null;
}

/* ---------------- seat layout ---------------- */
function generateSeats(totalSeats) {
  return Array.from({ length: totalSeats }, (_, i) => ({
    id: `SEAT-${i + 1}`,
    label: String(i + 1),
    floor: '',
    section: '',
    row: '',
    status: 'available',
    order: i + 1,
  }));
}
function nameList(v, max = 100) {
  const out = [];
  for (const item of arr(v, max)) {
    const name = typeof item === 'string' ? str(item, 80) : str(obj(item).name, 80);
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}
function sanitiseSeatLayout(input, totalSeats) {
  const layout = obj(input);
  const rawSeats = arr(layout.seats, MAX_SEATS);
  let seats;
  if (rawSeats.length) {
    const seen = new Set();
    seats = rawSeats.map((item, i) => {
      const s = obj(item);
      let id = str(s.id, 64) || `SEAT-${i + 1}`;
      if (seen.has(id)) id = `${id}-${i + 1}`;
      seen.add(id);
      return {
        id,
        label: str(s.label, 40) || String(i + 1),
        floor: str(s.floor, 80),
        section: str(s.section, 80),
        row: str(s.row, 80),
        status: SEAT_STATUSES.includes(s.status) ? s.status : 'available',
        order: Math.max(1, Math.round(num(s.order, i + 1))),
      };
    }).sort((a, b) => a.order - b.order);
    // Legacy totalSeats larger than the supplied layout: fill the gap with
    // generated seats so numeric seat numbers keep meaning the same seat.
    if (seats.length < totalSeats) {
      const used = new Set(seats.map((s) => s.id));
      for (let n = 1; seats.length < totalSeats && n <= MAX_SEATS; n += 1) {
        const id = `SEAT-${n}`;
        if (used.has(id)) continue;
        seats.push({ id, label: String(n), floor: '', section: '', row: '', status: 'available', order: n });
      }
      seats.sort((a, b) => a.order - b.order);
    }
  } else {
    seats = generateSeats(totalSeats);
  }
  const derive = (key) => [...new Set(seats.map((s) => s[key]).filter(Boolean))];
  return {
    floors: nameList(layout.floors).length ? nameList(layout.floors) : derive('floor'),
    sections: nameList(layout.sections).length ? nameList(layout.sections) : derive('section'),
    rows: nameList(layout.rows).length ? nameList(layout.rows) : derive('row'),
    seats,
  };
}

/* ---------------- settings ---------------- */
function sanitiseSettings(input, account) {
  const s = obj(input);
  const colors = obj(s.seatColors);
  const proRata = obj(s.proRata);
  const rounding = ['none', 'nearest', 'up', 'down', 'nearest10'].includes(proRata.rounding)
    ? proRata.rounding : 'nearest';
  return {
    libraryName: str(s.libraryName, 120) || (account && account.libraryName) || '',
    ownerName: str(s.ownerName, 120) || (account && account.ownerName) || '',
    totalSeats: clampSeats(s.totalSeats),
    currency: str(s.currency, 8) || '₹',
    nextStudentSeq: Math.max(1, Math.round(num(s.nextStudentSeq, 1))),
    // Branding / library profile (all owner-entered, nothing fabricated).
    logoUrl: imageUrl(s.logoUrl),
    coverUrl: imageUrl(s.coverUrl),
    address: str(s.address, 500),
    contact: str(s.contact, 200),
    contactPhone: str(s.contactPhone, 32),
    contactEmail: str(s.contactEmail, 160).toLowerCase(),
    primaryColor: hexColor(s.primaryColor, '#0b2545'),
    secondaryColor: hexColor(s.secondaryColor, '#0f766e'),
    rules: str(s.rules, 5000),
    timings: str(s.timings, 500),
    receiptText: str(s.receiptText, 1000),
    // Late-fee policy used by fee reminders (0 = no late fee).
    lateFeePerDay: money(s.lateFeePerDay),
    feeCycle: {
      enabled: obj(s.feeCycle).enabled !== false,
      dueDay: Math.min(28, Math.max(1, Math.round(num(obj(s.feeCycle).dueDay, 1)) || 1)),
    },
    lateFeeGraceDays: Math.min(90, Math.max(0, Math.round(num(s.lateFeeGraceDays, 0)))),
    seatColors: {
      male: hexColor(colors.male, DEFAULT_SEAT_COLORS.male),
      female: hexColor(colors.female, DEFAULT_SEAT_COLORS.female),
      available: hexColor(colors.available, DEFAULT_SEAT_COLORS.available),
      reserved: hexColor(colors.reserved, DEFAULT_SEAT_COLORS.reserved),
      unavailable: hexColor(colors.unavailable, DEFAULT_SEAT_COLORS.unavailable),
    },
    proRata: {
      holidays: arr(proRata.holidays, 366).filter(isDate),
      rounding,
      billingDays: Math.min(366, Math.max(0, Math.round(num(proRata.billingDays, 0)))),
    },
  };
}

function defaultIntegrationSettings() {
  // Non-secret configuration only. API keys/tokens live in server env vars
  // and are never stored in the workspace.
  return {
    razorpay: { enabled: false, displayName: '' },
    email: { enabled: false, fromName: '' },
    biometric: { enabled: false, provider: '', deviceName: '', branch: '' },
    customDomain: '',
  };
}
function sanitiseIntegrationSettings(input) {
  const s = obj(input);
  const base = defaultIntegrationSettings();
  const rz = obj(s.razorpay); const em = obj(s.email); const bio = obj(s.biometric);
  return {
    razorpay: { enabled: bool(rz.enabled, false), displayName: str(rz.displayName, 120) },
    email: { enabled: bool(em.enabled, false), fromName: str(em.fromName, 120) },
    // Configuration only: live biometric attendance needs a compatible
    // device/vendor account, API credentials and a tested sync.
    biometric: {
      enabled: bool(bio.enabled, false), provider: str(bio.provider, 120),
      deviceName: str(bio.deviceName, 120), branch: str(bio.branch, 120),
    },
    customDomain: str(s.customDomain, 253).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
  };
}

/* ---------------- records ---------------- */
function sanitiseHistory(input) {
  return arrLast(input, 200).map((item) => {
    const h = obj(item);
    return {
      id: str(h.id, 64) || randId('hist'),
      type: str(h.type, 60) || 'note',
      note: str(h.note || h.message || h.text, 1000),
      text: str(h.text || h.note || h.message, 1000),
      amount: h.amount === undefined ? null : money(h.amount),
      date: dateOrEmpty(typeof h.date === 'string' ? h.date.slice(0, 10) : h.date),
      createdAt: isoOr(h.createdAt),
    };
  }).filter((h) => h.note || h.type !== 'note');
}

function sanitiseStudent(raw, ctx) {
  const st = obj(raw);
  let studentId = str(st.studentId, 32).toUpperCase();
  if (!studentId || ctx.usedIds.has(studentId)) {
    do { studentId = `STU-${String(ctx.seq).padStart(3, '0')}`; ctx.seq += 1; } while (ctx.usedIds.has(studentId));
  } else {
    const m = /^STU-(\d+)$/.exec(studentId);
    if (m) ctx.seq = Math.max(ctx.seq, Number(m[1]) + 1);
  }
  ctx.usedIds.add(studentId);

  const genderRaw = String(st.gender || '').toLowerCase();
  const gender = ['boy', 'male'].includes(genderRaw) ? 'boy'
    : ['girl', 'female'].includes(genderRaw) ? 'girl' : 'unknown';

  // Seat: keep numeric `seat` (legacy) and `seatId` (layout) in sync.
  let seat = Math.round(num(st.seat, 0));
  let seatId = str(st.seatId, 64);
  const seatById = seatId ? ctx.seatsById.get(seatId) : null;
  if (seatById) {
    const numeric = /^SEAT-(\d+)$/.exec(seatById.id);
    seat = numeric ? Number(numeric[1]) : seatById.order;
  } else if (seat >= 1 && seat <= ctx.totalSeats) {
    seatId = ctx.seatsById.has(`SEAT-${seat}`) ? `SEAT-${seat}` : '';
    if (!seatId) {
      const byOrder = ctx.seats.find((s) => s.order === seat);
      seatId = byOrder ? byOrder.id : '';
    }
  } else {
    seat = null;
    seatId = '';
  }
  if (seat !== null && !(seat >= 1 && seat <= ctx.totalSeats)) { seat = null; seatId = ''; }

  const shift = findShift(ctx.shifts, st.shiftId) || findShift(ctx.shifts, st.shift)
    || findShift(ctx.shifts, 'Full-Day') || ctx.shifts[0];

  const admissionDate = dateOrEmpty(st.admissionDate) || dateOrEmpty(st.joinedDate);
  const emergency = obj(st.emergencyContact);
  const emergencyName = str(st.emergencyName || emergency.name, 120);
  const emergencyPhone = str(st.emergencyPhone || emergency.phone, 32);
  const emergencyContact = typeof st.emergencyContact === 'string'
    ? str(st.emergencyContact, 200)
    : [emergencyName, emergencyPhone].filter(Boolean).join(' ');

  return {
    id: str(st.id, 64) || studentId,
    studentId,
    name: str(st.name, 120),
    gender, // 'boy' renders red, 'girl' renders blue (settings.seatColors)
    phone: str(st.phone, 32),
    email: str(st.email, 160).toLowerCase(),
    dob: dateOrEmpty(st.dob),
    address: str(st.address, 500),
    emergencyContact,
    emergencyName,
    emergencyPhone,
    seat,
    seatId: seatId || null,
    shift: shift ? shift.name : 'Full-Day',
    shiftId: shift ? shift.id : 'full-day',
    fee: money(st.fee),
    paidAmount: money(st.paidAmount),
    pendingDue: money(st.pendingDue),
    feeCycleMonth: /^\d{4}-\d{2}$/.test(String(st.feeCycleMonth || '')) ? st.feeCycleMonth : '',
    securityDeposit: money(st.securityDeposit),
    dueDate: dateOrEmpty(st.dueDate),
    joinedDate: admissionDate,
    admissionDate,
    membershipStatus: MEMBERSHIP_STATUSES.includes(st.membershipStatus) ? st.membershipStatus : 'active',
    branch: str(st.branch, 120),
    whatsappConsent: bool(st.whatsappConsent, false),
    notes: str(st.notes, 500),
    history: sanitiseHistory(st.history),
  };
}

function sanitisePayments(input) {
  return arrLast(input, 10000).map((item) => {
    const p = obj(item);
    const type = PAYMENT_TYPES.includes(p.type) ? p.type : 'fee';
    return {
      id: str(p.id, 64) || randId('pay'),
      studentId: str(p.studentId, 32).toUpperCase(),
      studentName: str(p.studentName, 120),
      amount: money(p.amount),
      method: str(p.method, 40) || 'Cash',
      date: dateOrEmpty(p.date),
      receiptNo: str(p.receiptNo, 40),
      type,
      category: str(p.category, 80) || type,
      status: PAYMENT_STATUSES.includes(p.status) ? p.status : 'paid',
      note: str(p.note, 500),
      transactionId: str(p.transactionId, 80),
    };
  }).filter((p) => p.amount > 0);
}

function sanitiseExpenses(input) {
  return arrLast(input, 5000).map((item) => {
    const e = obj(item);
    return {
      id: str(e.id, 64) || randId('exp'),
      title: str(e.title, 160),
      category: str(e.category, 80) || 'Other',
      amount: money(e.amount),
      date: dateOrEmpty(e.date),
      method: str(e.method, 40),
      note: str(e.note, 500),
      recurring: bool(e.recurring, false),
    };
  }).filter((e) => e.title);
}

function sanitiseIncomeEntries(input) {
  return arrLast(input, 5000).map((item) => {
    const e = obj(item);
    return {
      id: str(e.id, 64) || randId('inc'),
      title: str(e.title, 160),
      category: str(e.category, 80) || 'Other',
      amount: money(e.amount),
      date: dateOrEmpty(e.date),
      method: str(e.method, 40),
      note: str(e.note, 500),
      status: PAYMENT_STATUSES.includes(e.status) ? e.status : 'paid',
    };
  }).filter((e) => e.title && e.amount > 0);
}

function sanitiseBroadcasts(input) {
  const audiences = ['all', 'active', 'inactive', 'due', 'paid', 'custom', 'boy', 'girl'];
  return arrLast(input, 1000).map((item) => {
    const b = obj(item);
    return {
      id: str(b.id, 64) || randId('bc'),
      title: str(b.title, 160),
      message: str(b.message, 2000),
      audience: audiences.includes(b.audience) || /^shift:.{1,60}$/.test(String(b.audience || '')) ? String(b.audience).slice(0, 70) : 'all',
      type: str(b.type, 60) || 'announcement',
      recipientIds: arr(b.recipientIds, 5000).map((x) => str(x, 32).toUpperCase()).filter(Boolean),
      status: ['draft', 'sent', 'scheduled'].includes(b.status) ? b.status : 'sent',
      date: str(b.date, 40),
      createdAt: isoOr(b.createdAt) || str(b.date, 40),
      history: arr(b.history, 100).map((h) => {
        const entry = obj(h);
        return {
          id: str(entry.id, 64) || randId('bch'),
          action: str(entry.action, 60) || 'sent',
          note: str(entry.note, 500),
          createdAt: isoOr(entry.createdAt),
        };
      }),
    };
  }).filter((b) => b.message);
}

function sanitiseConversations(input) {
  return arrLast(input, 2000).map((item) => {
    const c = obj(item);
    const messages = arrLast(c.messages, 500).map((m) => {
      const msg = obj(m);
      return {
        id: str(msg.id, 64) || randId('msg'),
        sender: ['student', 'owner', 'admin'].includes(msg.sender) ? msg.sender : 'student',
        body: str(msg.body || msg.message, 4000),
        createdAt: isoOr(msg.createdAt) || new Date().toISOString(),
        readAt: isoOr(msg.readAt) || (msg.read ? new Date().toISOString() : null),
      };
    }).filter((m) => m.body);
    const createdAt = isoOr(c.createdAt) || (messages[0] && messages[0].createdAt) || new Date().toISOString();
    return {
      id: str(c.id, 64) || randId('conv'),
      studentId: str(c.studentId, 32).toUpperCase(),
      studentName: str(c.studentName, 120),
      subject: str(c.subject, 200) || 'Message',
      category: str(c.category, 60) || 'query',
      status: ['open', 'pending', 'resolved', 'closed'].includes(c.status) ? c.status : 'open',
      createdAt,
      updatedAt: isoOr(c.updatedAt) || createdAt,
      messages,
    };
  }).filter((c) => c.studentId);
}

function sanitiseNotifications(input) {
  return arrLast(input, 1000).map((item) => {
    const n = obj(item);
    return {
      id: str(n.id, 64) || randId('ntf'),
      type: str(n.type, 60) || 'info',
      title: str(n.title, 200),
      message: str(n.message, 2000),
      studentId: str(n.studentId, 32).toUpperCase() || null,
      createdAt: isoOr(n.createdAt) || new Date().toISOString(),
      readAt: isoOr(n.readAt) || (n.read ? new Date().toISOString() : null),
    };
  }).filter((n) => n.message || n.title);
}

function sanitiseAuditLog(input) {
  return arrLast(input, 1000).map((item) => {
    const a = obj(item);
    return {
      id: str(a.id, 64) || randId('aud'),
      action: str(a.action, 120),
      actor: str(a.actor, 120),
      details: safeDetails(a.details) || {},
      createdAt: isoOr(a.createdAt) || new Date().toISOString(),
    };
  }).filter((a) => a.action);
}

/* ---------------- Simple WhatsApp reminders: date/time list ----------------
 * workspace.whatsapp.schedule / .queue are server-owned (the owner PUT
 * /api/workspace handler preserves the stored copies; schedule changes go
 * through POST /api/owner/whatsapp/schedule). This only prepares a
 * "aaj reminder bhejna hai" list from real fee data. The owner taps the
 * green WhatsApp button, WhatsApp opens with the message ready, and the
 * owner taps Send. The server never sends a WhatsApp message itself. */
const DEFAULT_WHATSAPP_SCHEDULE = {
  enabled: false,
  sendTime: '09:00',
  timezone: 'Asia/Kolkata',
  daysBefore: [3, 1],
  onDueDate: true,
  overdueRepeatDays: 3,
  maxReminders: 5,
  messageTemplate: '',
};
const WHATSAPP_QUEUE_STATUSES = ['scheduled', 'skipped', 'cancelled'];

function validTimezone(v) {
  const tz = str(v, 64);
  if (!tz) return DEFAULT_WHATSAPP_SCHEDULE.timezone;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch { return DEFAULT_WHATSAPP_SCHEDULE.timezone; }
}
function sanitiseWhatsappSchedule(input) {
  const s = obj(input);
  const d = DEFAULT_WHATSAPP_SCHEDULE;
  let daysBefore = arr(s.daysBefore, 10)
    .map((x) => Math.round(num(x, -1)))
    .filter((x) => x >= 0 && x <= 60);
  daysBefore = [...new Set(daysBefore)].sort((a, b) => b - a);
  if (s.daysBefore !== undefined && !Array.isArray(s.daysBefore)) daysBefore = [...d.daysBefore];
  else if (s.daysBefore === undefined) daysBefore = [...d.daysBefore];
  return {
    enabled: bool(s.enabled, d.enabled),
    sendTime: timeOr(s.sendTime, d.sendTime),
    timezone: validTimezone(s.timezone),
    daysBefore,
    onDueDate: bool(s.onDueDate, d.onDueDate),
    overdueRepeatDays: Math.min(30, Math.max(1,
      Math.round(num(s.overdueRepeatDays, d.overdueRepeatDays)) || d.overdueRepeatDays)),
    maxReminders: Math.min(20, Math.max(1,
      Math.round(num(s.maxReminders, d.maxReminders)) || d.maxReminders)),
    messageTemplate: str(s.messageTemplate, 2000),
  };
}
function sanitiseWhatsappQueue(input) {
  const seen = new Set();
  return arr(input, 5000).map((item) => {
    const q = obj(item);
    let id = str(q.id, 80) || randId('waq');
    if (seen.has(id)) id = `${id}-${seen.size + 1}`;
    seen.add(id);
    return {
      id,
      studentId: str(q.studentId, 32).toUpperCase(),
      studentName: str(q.studentName, 120),
      phone: str(q.phone, 32),
      dueDate: dateOrEmpty(q.dueDate),
      amount: money(q.amount),
      scheduledFor: isoOr(q.scheduledFor),
      // Legacy migration: old automatic-send history is ignored (dropped
      // below); an old 'queued' item simply becomes a list item again.
      status: q.status === 'queued' ? 'scheduled'
        : WHATSAPP_QUEUE_STATUSES.includes(q.status) ? q.status : 'scheduled',
      legacyStatus: str(q.status, 20),
      reason: str(q.reason, 120),
      kind: ['before', 'due', 'overdue', 'catchup'].includes(q.kind) ? q.kind : '',
      reminderKey: str(q.reminderKey, 200),
      createdAt: isoOr(q.createdAt) || new Date().toISOString(),
      updatedAt: isoOr(q.updatedAt) || isoOr(q.createdAt) || new Date().toISOString(),
    };
  }).filter((q) => q.studentId && q.scheduledFor
      && !['sent', 'failed'].includes(q.legacyStatus))
    .map(({ legacyStatus, ...q }) => q)
    .sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor));
}

// Normalise a mobile for WhatsApp: strip punctuation, drop a leading 0
// (Indian trunk prefix), add country code 91 to a bare 10-digit number.
// Returns '' when the result is not 10-15 digits.
function normalizeWhatsappPhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return /^\d{10,15}$/.test(digits) ? digits : '';
}

/* Date helpers in the schedule timezone (default Asia/Kolkata). */
function addDays(dateStr, days) {
  const d = new Date(Date.parse(`${dateStr}T00:00:00Z`) + days * 24 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}
function daysBetween(fromDateStr, toDateStr) {
  return Math.round((Date.parse(`${toDateStr}T00:00:00Z`)
    - Date.parse(`${fromDateStr}T00:00:00Z`)) / (24 * 3600 * 1000));
}
function dateInTimezone(now, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
// Instant (UTC ISO) of `dateStr` at `timeStr` wall-clock in `timezone`.
function zonedTimeToUtcIso(dateStr, timeStr, timezone) {
  const [y, mo, da] = dateStr.split('-').map(Number);
  const [h, mi] = timeStr.split(':').map(Number);
  let utc = Date.UTC(y, mo - 1, da, h, mi);
  // Two passes settle the offset (incl. DST edges) without a tz library.
  for (let i = 0; i < 2; i += 1) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(utc));
    const get = (t) => Number(parts.find((p) => p.type === t).value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'),
      get('hour') % 24, get('minute'), get('second'));
    utc += Date.UTC(y, mo - 1, da, h, mi) - asUtc;
  }
  return new Date(utc).toISOString();
}

// Pure schedule maths: the reminder candidate dates for one due date, in
// chronological order — dueDate-daysBefore each, dueDate itself when
// onDueDate, then overdue every overdueRepeatDays. Generation continues
// past maxReminders when `now` is given and early candidates are already
// past (long-overdue student), so the caller can pick one catch-up plus
// future slots instead of a flood of past items; without `now` exactly
// the first maxReminders candidates are returned. `enabled` is ignored
// here (buildWhatsappQueue enforces it).
function whatsappScheduleDates(scheduleInput, dueDate, now) {
  const schedule = sanitiseWhatsappSchedule(scheduleInput);
  if (!isDate(dueDate)) return [];
  const candidates = [];
  const seen = new Set();
  const push = (date, kind) => {
    if (seen.has(date)) return;
    seen.add(date);
    candidates.push({
      date,
      kind,
      scheduledFor: zonedTimeToUtcIso(date, schedule.sendTime, schedule.timezone),
    });
  };
  for (const days of schedule.daysBefore) push(addDays(dueDate, -days), 'before');
  if (schedule.onDueDate) push(dueDate, 'due');
  candidates.sort((a, b) => a.date.localeCompare(b.date));
  const nowMs = now ? new Date(now).getTime() : null;
  // Overdue slots: enough to reach maxReminders total, and (when now is
  // known) enough future slots beyond today for a late-enabled schedule.
  const horizon = nowMs !== null
    ? addDays(dateInTimezone(new Date(nowMs), schedule.timezone),
      schedule.overdueRepeatDays * (schedule.maxReminders + 1))
    : null;
  for (let k = 1; k <= 500; k += 1) {
    const date = addDays(dueDate, k * schedule.overdueRepeatDays);
    if (candidates.length >= schedule.maxReminders
      && (!horizon || date > horizon)) break;
    push(date, 'overdue');
    if (horizon && date > horizon && candidates.length >= schedule.maxReminders) break;
  }
  candidates.sort((a, b) => a.date.localeCompare(b.date));
  return candidates;
}

function sanitiseWhatsapp(input) {
  const w = obj(input);
  return {
    templates: arr(w.templates, 100).map((item) => {
      const t = obj(item);
      return {
        id: str(t.id, 64) || slug(t.name, randId('tpl')),
        name: str(t.name, 120),
        body: str(t.body, 2000),
        language: str(t.language, 20) || 'en',
        category: str(t.category, 60) || 'utility',
      };
    }).filter((t) => t.name),
    deliveryLog: [], // legacy field kept empty; simple WhatsApp has no delivery log
    schedule: sanitiseWhatsappSchedule(w.schedule),
    queue: sanitiseWhatsappQueue(w.queue),
  };
}

/* ---------------- conflict prevention ---------------- */
// Same seat + overlapping shift times among ACTIVE students, or an active
// student on an unavailable seat, is a 409. Reserved seats may be assigned
// (that is what a reservation is for); only 'unavailable' blocks.
function validateWorkspaceConflicts(workspace) {
  const seatsById = new Map((workspace.seatLayout.seats || []).map((s) => [s.id, s]));
  const active = (workspace.students || []).filter(
    (s) => (s.membershipStatus || 'active') === 'active' && s.seatId);
  for (const student of active) {
    const seat = seatsById.get(student.seatId);
    if (seat && seat.status === 'unavailable') {
      throw Object.assign(
        new Error(`Seat ${seat.label} is marked unavailable and cannot be assigned to ${student.name} (${student.studentId}).`),
        { status: 409, code: 'SEAT_UNAVAILABLE' });
    }
  }
  const bySeat = new Map();
  for (const student of active) {
    if (!bySeat.has(student.seatId)) bySeat.set(student.seatId, []);
    bySeat.get(student.seatId).push(student);
  }
  for (const [seatId, occupants] of bySeat) {
    for (let i = 0; i < occupants.length; i += 1) {
      for (let j = i + 1; j < occupants.length; j += 1) {
        const a = occupants[i]; const b = occupants[j];
        const shiftA = findShift(workspace.shifts, a.shiftId) || findShift(workspace.shifts, a.shift);
        const shiftB = findShift(workspace.shifts, b.shiftId) || findShift(workspace.shifts, b.shift);
        if (shiftA && shiftB && shiftsOverlap(shiftA, shiftB)) {
          const seat = seatsById.get(seatId);
          throw Object.assign(
            new Error(`Seat ${seat ? seat.label : seatId} conflict: ${a.name} (${a.studentId}, ${shiftA.name} ${shiftA.startTime}-${shiftA.endTime}) `
              + `and ${b.name} (${b.studentId}, ${shiftB.name} ${shiftB.startTime}-${shiftB.endTime}) overlap. `
              + 'Choose a different seat or a non-overlapping shift.'),
            { status: 409, code: 'SEAT_SHIFT_CONFLICT' });
        }
      }
    }
  }
  return true;
}

/* ---------------- HML branches / lockers / enquiries / focus ---------------- */
function sanitiseBranches(input) {
  const seen = new Set(); const out = [];
  for (const item of arr(input, 100)) {
    const b = obj(item); const name = str(b.name, 120); if (!name) continue;
    let id = str(b.id, 64) || slug(name, randId('branch'));
    if (seen.has(id)) id = `${id}-${out.length + 1}`; seen.add(id);
    out.push({ id, name, address: str(b.address, 500), phone: str(b.phone, 32), notes: str(b.notes, 500) });
  }
  return out;
}
function sanitiseLockers(input, validStudentIds) {
  const seen = new Set(); const assigned = new Set(); const out = [];
  for (const item of arr(input, 5000)) {
    const l = obj(item); const label = str(l.label || l.number, 40); if (!label) continue;
    let id = str(l.id, 64) || randId('locker');
    if (seen.has(id)) id = `${id}-${out.length + 1}`; seen.add(id);
    let status = ['available', 'assigned', 'maintenance'].includes(l.status) ? l.status : 'available';
    let studentId = str(l.studentId, 32).toUpperCase();
    if (status !== 'assigned' || !validStudentIds.has(studentId) || assigned.has(studentId)) {
      if (status === 'assigned') status = 'available';
      studentId = '';
    } else assigned.add(studentId);
    out.push({
      id, label, branch: str(l.branch, 120), status, studentId,
      assignedDate: status === 'assigned' ? dateOrEmpty(l.assignedDate) : '',
      monthlyFee: money(l.monthlyFee), notes: str(l.notes, 500),
    });
  }
  return out;
}
function sanitiseEnquiries(input) {
  return arrLast(input, 5000).map((item) => {
    const e = obj(item);
    return {
      id: str(e.id, 64) || randId('enq'), name: str(e.name, 120),
      mobile: str(e.mobile || e.phone, 32), source: str(e.source, 80) || 'Walk-in',
      interestedShift: str(e.interestedShift || e.shift, 80), branch: str(e.branch, 120),
      followUpDate: dateOrEmpty(e.followUpDate),
      status: ['new', 'contacted', 'visit-scheduled', 'converted', 'lost'].includes(e.status) ? e.status : 'new',
      notes: str(e.notes, 1000), createdAt: isoOr(e.createdAt),
      convertedStudentId: str(e.convertedStudentId, 32).toUpperCase(),
    };
  }).filter((e) => e.name);
}
function sanitiseFocusSessions(input, validStudentIds) {
  return arrLast(input, 20000).map((item) => {
    const f = obj(item);
    return {
      id: str(f.id, 64) || randId('focus'),
      studentId: str(f.studentId, 32).toUpperCase(),
      plannedMinutes: Math.min(600, Math.max(1, Math.round(num(f.plannedMinutes, num(f.minutes, 25))) || 25)),
      minutes: Math.min(600, Math.max(0, Math.round(num(f.minutes) * 10) / 10)),
      date: dateOrEmpty(f.date), startedAt: isoOr(f.startedAt), endedAt: isoOr(f.endedAt),
      completed: bool(f.completed, false),
    };
  }).filter((f) => validStudentIds.has(f.studentId) && f.minutes > 0);
}

/* ---------------- workspace root ---------------- */
function defaultWorkspace(account) {
  const settings = sanitiseSettings({}, account || {});
  return {
    schemaVersion: SCHEMA_VERSION,
    settings,
    seatLayout: sanitiseSeatLayout(null, settings.totalSeats),
    shifts: DEFAULT_SHIFTS.map((s) => ({ ...s })),
    students: [],
    branches: [],
    lockers: [],
    enquiries: [],
    focusSessions: [],
    expenses: [],
    incomeEntries: [],
    broadcasts: [],
    payments: [],
    attendance: [],
    conversations: [],
    notifications: [],
    auditLog: [],
    whatsapp: {
      templates: [], deliveryLog: [],
      schedule: { ...DEFAULT_WHATSAPP_SCHEDULE, daysBefore: [...DEFAULT_WHATSAPP_SCHEDULE.daysBefore] },
      queue: [],
    },
    integrationSettings: defaultIntegrationSettings(),
  };
}

// Validate + normalise a client-supplied (or legacy stored) workspace.
// Unknown fields and anything secret-looking are dropped. Options:
//   validateConflicts (default true) — throw 409 on seat/shift conflicts.
//   Internal migrations of already-stored data pass false so a legacy
//   conflict never blocks reading/replying; the next owner PUT re-checks.
function sanitiseWorkspace(input, account, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('Workspace must be an object.'), { status: 400 });
  }
  const settings = sanitiseSettings(input.settings, account || {});
  const seatLayout = sanitiseSeatLayout(input.seatLayout, settings.totalSeats);
  settings.totalSeats = seatLayout.seats.length;
  const shifts = sanitiseShifts(input.shifts);

  const ctx = {
    seq: settings.nextStudentSeq,
    usedIds: new Set(),
    seats: seatLayout.seats,
    seatsById: new Map(seatLayout.seats.map((s) => [s.id, s])),
    totalSeats: settings.totalSeats,
    shifts,
  };
  const students = arr(input.students, 5000)
    .map((raw) => sanitiseStudent(raw, ctx))
    .filter((st) => st.name);
  settings.nextStudentSeq = Math.max(ctx.seq, settings.nextStudentSeq);

  const validStudentIds = new Set(students.map((st) => st.studentId));
  const attendanceMap = new Map();
  for (const raw of arr(input.attendance, 50000)) {
    const a = obj(raw);
    const studentId = str(a.studentId, 32).toUpperCase();
    if (!isDate(a.date) || !validStudentIds.has(studentId)) continue;
    if (!['present', 'absent'].includes(a.status)) continue;
    attendanceMap.set(`${a.date}|${studentId}`, { date: a.date, studentId, status: a.status });
  }

  const workspace = {
    schemaVersion: SCHEMA_VERSION,
    settings,
    seatLayout,
    shifts,
    students,
    branches: sanitiseBranches(input.branches),
    lockers: sanitiseLockers(input.lockers, validStudentIds),
    enquiries: sanitiseEnquiries(input.enquiries),
    focusSessions: sanitiseFocusSessions(input.focusSessions, validStudentIds),
    expenses: sanitiseExpenses(input.expenses),
    incomeEntries: sanitiseIncomeEntries(input.incomeEntries),
    broadcasts: sanitiseBroadcasts(input.broadcasts),
    payments: sanitisePayments(input.payments),
    attendance: [...attendanceMap.values()],
    conversations: sanitiseConversations(input.conversations),
    notifications: sanitiseNotifications(input.notifications),
    auditLog: sanitiseAuditLog(input.auditLog),
    whatsapp: sanitiseWhatsapp(input.whatsapp),
    integrationSettings: sanitiseIntegrationSettings(input.integrationSettings),
  };
  if (options.validateConflicts !== false) validateWorkspaceConflicts(workspace);
  return workspace;
}


/* ---------------- monthly fee cycle ----------------
   Har mahine dueDay (default 1 tarikh) par active students ki nayi fees
   pending ho jati hai. Purani unpaid fees pendingDue mein aage badhti hai,
   advance paidAmount mein adjust hota hai, payment history kabhi nahi
   udti. feeCycleMonth duplicate cycle rokta hai. */
const monthKeyOf = (dateStr) => String(dateStr || '').slice(0, 7);
function nextMonthKey(mk) {
  const [y, m] = mk.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 7);
}
function applyMonthlyFeeCycle(workspace, todayStr, opts = {}) {
  const today = isDate(todayStr) ? todayStr
    : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const currentMonth = monthKeyOf(today);
  const todayDay = Number(today.slice(8, 10));
  const fc = (workspace.settings && workspace.settings.feeCycle) || {};
  const dueDay = Math.min(28, Math.max(1, Math.round(Number(fc.dueDay)) || 1));
  const result = { changed: false, applied: [], count: 0, totalDue: 0, month: currentMonth, dueDay };
  if (fc.enabled === false && !opts.force) return result;
  for (const st of workspace.students || []) {
    if (!st.feeCycleMonth) {
      // Pehli baar (purana data): dueDate se andaza, lekin zyada se zyada
      // ek mahina peeche — purani date se saalo ki fees ek saath nahi judegi.
      const prevMonth = nextMonthKey(monthKeyOf(
        new Date(Date.UTC(Number(currentMonth.slice(0, 4)), Number(currentMonth.slice(5, 7)) - 2, 1))
          .toISOString().slice(0, 10)));
      const derived = isDate(st.dueDate) ? monthKeyOf(st.dueDate) : currentMonth;
      st.feeCycleMonth = derived < prevMonth ? prevMonth : derived;
      result.changed = true;
    }
    const active = (st.membershipStatus || 'active') === 'active';
    if (!active) {
      // Band student par naye mahine ki fees nahi; purani pending safe.
      if (st.feeCycleMonth < currentMonth) { st.feeCycleMonth = currentMonth; result.changed = true; }
      continue;
    }
    if (!(Number(st.fee) > 0)) continue;
    let guard = 0;
    while (st.feeCycleMonth < currentMonth && guard < 24) {
      guard += 1;
      const next = nextMonthKey(st.feeCycleMonth);
      if (next === currentMonth && todayDay < dueDay && !opts.force) break;
      const payable = (Number(st.fee) || 0) + (Number(st.pendingDue) || 0);
      const paid = Number(st.paidAmount) || 0;
      const unpaid = Math.max(0, Math.round((payable - paid) * 100) / 100);
      const advance = Math.max(0, Math.round((paid - payable) * 100) / 100);
      st.pendingDue = unpaid;
      st.paidAmount = advance;
      st.feeCycleMonth = next;
      st.dueDate = `${next}-${String(dueDay).padStart(2, '0')}`;
      st.history = Array.isArray(st.history) ? st.history : [];
      const totalDue = Math.max(0, (Number(st.fee) || 0) + unpaid - advance);
      st.history.push({
        id: randId('hist'), type: 'fee-cycle', date: today, createdAt: new Date().toISOString(),
        text: `Naye mahine (${next}) ki fees pending ho gayi: mahine ki fees ${st.fee}`
          + (unpaid ? ` + purani pending ${unpaid}` : '')
          + (advance ? ` - advance adjust ${advance}` : '')
          + ` = total due ${totalDue}. Purani payment history safe hai.`,
        note: '', amount: totalDue,
      });
      result.changed = true;
      if (next === currentMonth) {
        result.applied.push({ studentId: st.studentId, name: st.name, totalDue });
      }
    }
  }
  result.count = result.applied.length;
  result.totalDue = Math.round(result.applied.reduce((sum, x) => sum + x.totalDue, 0) * 100) / 100;
  return result;
}

/* ---------------- fee reminders ---------------- */
// Automatic fee reminders computed from workspace data (nothing stored, no
// message sent by the server). Inactive/deactivated students are excluded.
// Accepts (students, todayStr, settings) or (workspace, todayStr).
function computeFeeReminders(studentsOrWorkspace, todayStr, settingsArg) {
  let students = studentsOrWorkspace;
  let settings = settingsArg || {};
  if (studentsOrWorkspace && !Array.isArray(studentsOrWorkspace)
    && Array.isArray(studentsOrWorkspace.students)) {
    students = studentsOrWorkspace.students;
    settings = settingsArg || studentsOrWorkspace.settings || {};
  }
  const today = isDate(todayStr) ? todayStr : new Date().toISOString().slice(0, 10);
  const dayMs = 24 * 3600 * 1000;
  const lateFeePerDay = money(settings.lateFeePerDay);
  const graceDays = Math.max(0, Math.round(num(settings.lateFeeGraceDays, 0)));
  return (Array.isArray(students) ? students : [])
    .filter((s) => (s.membershipStatus || 'active') === 'active')
    .map((s) => {
      const fee = Number(s.fee) || 0;
      const paidAmount = Number(s.paidAmount) || 0;
      const pendingDue = Number(s.pendingDue) || 0;
      const dueAmount = Math.max(0, fee + pendingDue - paidAmount);
      const dueDate = isDate(s.dueDate) ? s.dueDate : '';
      const daysOverdue = dueDate
        ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / dayMs)
        : 0;
      const overdue = Boolean(dueDate && daysOverdue > 0);
      const lateFee = overdue
        ? Math.round(lateFeePerDay * Math.max(0, daysOverdue - graceDays) * 100) / 100 : 0;
      const partial = paidAmount > 0 && dueAmount > 0;
      return {
        studentId: s.studentId, name: s.name, phone: s.phone || '',
        gender: ['boy', 'girl'].includes(s.gender) ? s.gender : 'unknown',
        seat: s.seat ?? null, seatId: s.seatId || null, shift: s.shift || 'Full-Day',
        fee, paidAmount, pendingDue, feeCycleMonth: s.feeCycleMonth || '', dueAmount, lateFee,
        totalDue: Math.round((dueAmount + lateFee) * 100) / 100,
        dueDate,
        overdue,
        daysOverdue: Math.max(0, daysOverdue),
        dueSoon: Boolean(dueDate && daysOverdue <= 0 && daysOverdue >= -3),
        partial,
        status: overdue ? 'overdue' : partial ? 'partial' : (dueDate && daysOverdue >= -3 && daysOverdue <= 0 ? 'due-soon' : 'due'),
        whatsappConsent: Boolean(s.whatsappConsent),
      };
    })
    .filter((r) => r.dueAmount > 0)
    .sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (Boolean(a.dueDate) !== Boolean(b.dueDate)) return a.dueDate ? -1 : 1;
      return b.totalDue - a.totalDue;
    });
}

/* ---------------- WhatsApp reminder queue builder ----------------
 * Regenerates workspace.whatsapp.queue from real fee/due data, merging
 * with the existing list so refreshes never duplicate an item:
 * identity is reminderKey = studentId|dueDate|scheduledDate
 * (amount deliberately excluded — a part-payment updates the pending
 * item's amount instead of creating a second reminder for the same day).
 *
 * Rules:
 * - Schedule disabled: pending items are cancelled (schedule_disabled),
 *   skipped/cancelled items are kept, nothing new added.
 * - Only active students with fee due > 0 and a dueDate get reminders.
 *   Paid-up / inactive students get no new item (a pending item is
 *   cancelled with reason no_due / inactive); they are not recorded as
 *   skipped, so the queue is not flooded with every paid student.
 * - No consent / invalid phone / missing dueDate: ONE skipped item per
 *   student per due cycle with reason no_consent / invalid_phone /
 *   no_due_date. If the student later becomes eligible, that item is
 *   revived to scheduled on the next refresh.
 * - maxReminders caps pending list items per student per due cycle.
 * - Missed dates (list enabled late, long overdue) collapse into ONE
 *   catch-up item for today at the chosen time ("aaj bhejna hai"); the
 *   next reminders follow the normal overdue spacing.
 * Returns the new queue array (does not mutate the workspace). */
function whatsappReminderKey(studentId, dueDate, scheduledDate) {
  return `${studentId}|${dueDate}|${scheduledDate}`;
}
function whatsappQueueId(reminderKey) {
  // Stable id from the key (FNV-1a) so refresh keeps the same id.
  let hash = 0x811c9dc5;
  for (let i = 0; i < reminderKey.length; i += 1) {
    hash ^= reminderKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `waq-${hash.toString(36)}`;
}
function whatsappQueueStats(queue) {
  const stats = { scheduled: 0, skipped: 0, cancelled: 0 };
  for (const item of Array.isArray(queue) ? queue : []) {
    if (stats[item.status] !== undefined) stats[item.status] += 1;
  }
  return stats;
}
function buildWhatsappQueue(workspace, nowInput) {
  const ws = obj(workspace);
  const now = nowInput ? new Date(nowInput) : new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const whatsapp = sanitiseWhatsapp(ws.whatsapp);
  const schedule = whatsapp.schedule;
  const existing = whatsapp.queue;
  const students = arr(ws.students, 5000);
  const byId = new Map(students.map((s) => [String(s.studentId || '').toUpperCase(), s]));
  const reminders = new Map(computeFeeReminders(ws).map((r) => [r.studentId, r]));
  const today = dateInTimezone(now, schedule.timezone);

  const queue = [];
  const keptKeys = new Set();
  const keep = (item) => { queue.push(item); if (item.reminderKey) keptKeys.add(item.reminderKey); };

  // Eligibility of a student right now: {ok} or {reason}.
  function eligibility(student) {
    if (!student) return { reason: 'student_removed' };
    if ((student.membershipStatus || 'active') !== 'active') return { reason: 'inactive' };
    const reminder = reminders.get(student.studentId);
    if (!reminder || reminder.dueAmount <= 0) return { reason: 'no_due' };
    if (!isDate(student.dueDate)) return { reason: 'no_due_date' };
    if (!student.whatsappConsent) return { reason: 'no_consent' };
    if (!normalizeWhatsappPhone(student.phone)) return { reason: 'invalid_phone' };
    return { ok: true, reminder };
  }

  // Pass 1: carry over existing items, cancelling pending ones that are
  // no longer valid. Skipped items for now-eligible students are dropped
  // here and recreated as scheduled below (same key, same id).
  const revivedKeys = new Set();
  for (const item of existing) {
    const student = byId.get(item.studentId);
    if (item.status === 'scheduled') {
      if (!schedule.enabled) {
        keep({ ...item, status: 'cancelled', reason: 'schedule_disabled', updatedAt: nowIso });
        continue;
      }
      const elig = eligibility(student);
      // A pending item for an old due cycle (dueDate changed) is stale.
      const staleCycle = student && isDate(student.dueDate) && item.dueDate !== student.dueDate;
      if (!elig.ok || staleCycle) {
        keep({
          ...item, status: 'cancelled',
          reason: staleCycle ? 'due_date_changed' : elig.reason, updatedAt: nowIso,
        });
        continue;
      }
      keep({
        ...item,
        studentName: student.name || item.studentName,
        phone: normalizeWhatsappPhone(student.phone),
        amount: elig.reminder.totalDue,
      });
      continue;
    }
    if (item.status === 'skipped' && schedule.enabled) {
      const elig = eligibility(student);
      if (elig.ok && item.dueDate === student.dueDate) { revivedKeys.add(item.reminderKey); continue; }
      if (!elig.ok && ['no_consent', 'invalid_phone', 'no_due_date'].includes(elig.reason)
        && student && (item.dueDate === student.dueDate || !item.dueDate)) {
        keep({ ...item, reason: elig.reason, studentName: student.name || item.studentName });
        continue;
      }
      if (!elig.ok && ['no_due', 'inactive', 'student_removed'].includes(elig.reason)) continue;
      keep(item);
      continue;
    }
    keep(item); // cancelled items stay cancelled (owner said "is baar nahi")
  }

  if (schedule.enabled) {
    // Pass 2: add missing reminders per eligible / skipped student.
    for (const student of students) {
      if ((student.membershipStatus || 'active') !== 'active') continue;
      const reminder = reminders.get(student.studentId);
      if (!reminder || reminder.dueAmount <= 0) continue; // no_due: excluded
      const elig = eligibility(student);
      const mine = queue.filter(
        (q) => q.studentId === student.studentId && q.dueDate === (student.dueDate || ''));
      if (!elig.ok) {
        // One skipped record per student per due cycle.
        if (mine.some((q) => q.status === 'skipped')) continue;
        const scheduledDate = isDate(student.dueDate) ? student.dueDate : today;
        const key = whatsappReminderKey(student.studentId, student.dueDate || '', scheduledDate);
        if (keptKeys.has(key)) continue;
        keep({
          id: whatsappQueueId(key),
          studentId: student.studentId,
          studentName: student.name || '',
          phone: normalizeWhatsappPhone(student.phone) || str(student.phone, 32),
          dueDate: student.dueDate || '',
          amount: reminder.totalDue,
          scheduledFor: zonedTimeToUtcIso(scheduledDate, schedule.sendTime, schedule.timezone),
          status: 'skipped',
          reason: elig.reason,
          kind: '',
          reminderKey: key,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        continue;
      }

      const counted = mine.filter((q) => q.status === 'scheduled').length;
      let slots = schedule.maxReminders - counted;
      if (slots <= 0) continue;
      const existingKeys = new Set(mine.map((q) => q.reminderKey));
      const candidates = whatsappScheduleDates(schedule, student.dueDate, now)
        .filter((c) => !existingKeys.has(
          whatsappReminderKey(student.studentId, student.dueDate, c.date)));
      const missed = candidates.filter((c) => Date.parse(c.scheduledFor) <= nowMs);
      const future = candidates.filter((c) => Date.parse(c.scheduledFor) > nowMs);
      const pendingPastDue = mine.some((q) => q.status === 'scheduled'
        && Date.parse(q.scheduledFor) <= nowMs);
      const toAdd = [];
      if (missed.length && !pendingPastDue && slots > 0) {
        // One catch-up item for today: "aaj reminder bhejna hai".
        const latest = missed[missed.length - 1];
        toAdd.push({
          date: latest.date,
          kind: 'catchup',
          scheduledFor: zonedTimeToUtcIso(today, schedule.sendTime, schedule.timezone),
        });
        slots -= 1;
      }
      for (const candidate of future) {
        if (slots <= 0) break;
        toAdd.push(candidate);
        slots -= 1;
      }
      for (const candidate of toAdd) {
        const key = whatsappReminderKey(student.studentId, student.dueDate, candidate.date);
        if (keptKeys.has(key) && !revivedKeys.has(key)) continue;
        keep({
          id: whatsappQueueId(key),
          studentId: student.studentId,
          studentName: student.name || '',
          phone: normalizeWhatsappPhone(student.phone),
          dueDate: student.dueDate,
          amount: reminder.totalDue,
          scheduledFor: candidate.scheduledFor,
          status: 'scheduled',
          reason: '',
          kind: candidate.kind,
          reminderKey: key,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }
  }

  // Deterministic ids could theoretically collide for different keys;
  // suffix duplicates so ids stay unique within the library.
  const seenIds = new Set();
  for (const item of queue) {
    if (seenIds.has(item.id)) item.id = `${item.id}-${seenIds.size + 1}`;
    seenIds.add(item.id);
  }
  return queue.sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor)
    || a.reminderKey.localeCompare(b.reminderKey));
}

/* ---------------- pro-rata ---------------- */
// calculateProRata({ fee|monthlyFee, admissionDate|startDate, endDate?,
//   holidays?, billingDays?, rounding? }) or (fee, admissionDate, options).
// Without endDate the period runs to the end of the admission month.
// Holidays inside the period are not billed. billingDays overrides the
// divisor (default: days in the admission month).
function calculateProRata(input, admissionDateArg, optionsArg) {
  const opts = typeof input === 'object' && input !== null
    ? input : { fee: input, admissionDate: admissionDateArg, ...(optionsArg || {}) };
  const fee = money(opts.fee ?? opts.monthlyFee);
  const start = dateOrEmpty(opts.admissionDate || opts.startDate || opts.joinedDate);
  if (!start) {
    return { amount: fee, fee, billableDays: 0, totalDays: 0, dailyRate: 0, startDate: '', endDate: '' };
  }
  const [y, m] = start.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = dateOrEmpty(opts.endDate) || `${start.slice(0, 7)}-${String(daysInMonth).padStart(2, '0')}`;
  const dayMs = 24 * 3600 * 1000;
  const span = Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / dayMs) + 1);
  const holidays = new Set(arr(opts.holidays, 366).filter(isDate));
  let holidayCount = 0;
  for (const h of holidays) if (h >= start && h <= end) holidayCount += 1;
  const billableDays = Math.max(0, span - holidayCount);
  const totalDays = Math.max(1, Math.round(num(opts.billingDays, 0)) || daysInMonth);
  const dailyRate = fee / totalDays;
  let amount = dailyRate * billableDays;
  const rounding = opts.rounding || 'nearest';
  if (rounding === 'nearest') amount = Math.round(amount);
  else if (rounding === 'up') amount = Math.ceil(amount);
  else if (rounding === 'down') amount = Math.floor(amount);
  else if (rounding === 'nearest10') amount = Math.round(amount / 10) * 10;
  else amount = Math.round(amount * 100) / 100;
  return {
    amount: Math.min(amount, fee) || amount,
    fee,
    billableDays,
    holidayCount,
    totalDays,
    dailyRate: Math.round(dailyRate * 100) / 100,
    startDate: start,
    endDate: end,
    rounding,
  };
}

/* ---------------- finance + analytics (real data only) ---------------- */
function monthOf(dateStr) { return isDate(dateStr) ? dateStr.slice(0, 7) : ''; }
function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}
function isRecognisedPayment(p) {
  return ['paid', 'partial'].includes(p.status || 'paid')
    && !['security-deposit', 'advance'].includes(p.type || 'fee');
}
function isCashPayment(p) { return ['paid', 'partial'].includes(p.status || 'paid'); }

function computeFinance(workspace, monthArg) {
  const ws = workspace || {};
  const month = isMonth(monthArg) ? monthArg : new Date().toISOString().slice(0, 7);
  const today = new Date().toISOString().slice(0, 10);
  const payments = Array.isArray(ws.payments) ? ws.payments : [];
  const income = Array.isArray(ws.incomeEntries) ? ws.incomeEntries : [];
  const expenses = Array.isArray(ws.expenses) ? ws.expenses : [];
  const students = Array.isArray(ws.students) ? ws.students : [];

  const sum = (list) => Math.round(list.reduce((t, x) => t + (Number(x.amount) || 0), 0) * 100) / 100;
  const inMonth = (x) => monthOf(x.date) === month;
  const recognised = payments.filter(isRecognisedPayment);
  const incomePaid = income.filter((e) => (e.status || 'paid') === 'paid');

  const monthRevenue = sum([...recognised.filter(inMonth), ...incomePaid.filter(inMonth)]);
  const todayRevenue = sum([...recognised, ...incomePaid].filter((x) => x.date === today));
  const monthExpenses = sum(expenses.filter(inMonth));
  const monthCashIn = sum([...payments.filter(isCashPayment).filter(inMonth), ...incomePaid.filter(inMonth)]);
  const advances = sum(payments.filter((p) => p.type === 'advance' && isCashPayment(p) && inMonth(p)));
  const deposits = sum(payments.filter((p) => p.type === 'security-deposit' && isCashPayment(p) && inMonth(p)));
  const refunds = sum(payments.filter((p) => p.status === 'refunded' && inMonth(p)));
  const pendingPayments = sum(payments.filter((p) => p.status === 'pending'));
  const activeStudents = students.filter((s) => (s.membershipStatus || 'active') === 'active');
  const unpaidAmount = Math.round(activeStudents.reduce(
    (t, s) => t + Math.max(0, (Number(s.fee) || 0) + (Number(s.pendingDue) || 0) - (Number(s.paidAmount) || 0)), 0) * 100) / 100;
  const expectedFees = sum(activeStudents.map((s) => ({ amount: Number(s.fee) || 0 })));
  const collectedFees = sum(activeStudents.map((s) => ({ amount: Math.min(Number(s.paidAmount) || 0, Number(s.fee) || 0) })));

  const monthlySeries = [];
  for (let i = 11; i >= 0; i -= 1) {
    const m = shiftMonth(month, -i);
    const rev = sum([...recognised, ...incomePaid].filter((x) => monthOf(x.date) === m));
    const exp = sum(expenses.filter((x) => monthOf(x.date) === m));
    const cashIn = sum([...payments.filter(isCashPayment), ...incomePaid].filter((x) => monthOf(x.date) === m));
    monthlySeries.push({
      month: m, revenue: rev, expenses: exp, netProfit: Math.round((rev - exp) * 100) / 100,
      cashIn, cashOut: exp, netCashFlow: Math.round((cashIn - exp) * 100) / 100,
    });
  }
  const years = new Map();
  for (const row of monthlySeries) {
    const y = row.month.slice(0, 4);
    if (!years.has(y)) years.set(y, { year: y, revenue: 0, expenses: 0, netProfit: 0 });
    const entry = years.get(y);
    entry.revenue += row.revenue; entry.expenses += row.expenses; entry.netProfit += row.netProfit;
  }
  // Include older years present in the data (outside the 12-month window).
  for (const x of [...recognised, ...incomePaid]) {
    const y = monthOf(x.date).slice(0, 4);
    if (y && !years.has(y)) years.set(y, { year: y, revenue: 0, expenses: 0, netProfit: 0, partialWindow: true });
  }

  const expenseByCategory = {};
  for (const e of expenses.filter(inMonth)) {
    expenseByCategory[e.category || 'Other'] = (expenseByCategory[e.category || 'Other'] || 0) + (Number(e.amount) || 0);
  }
  const revenueByType = {};
  for (const p of recognised.filter(inMonth)) {
    revenueByType[p.type || 'fee'] = (revenueByType[p.type || 'fee'] || 0) + (Number(p.amount) || 0);
  }

  return {
    month,
    todayRevenue,
    monthRevenue,
    monthExpenses,
    netProfit: Math.round((monthRevenue - monthExpenses) * 100) / 100,
    cashIn: monthCashIn,
    cashOut: monthExpenses,
    netCashFlow: Math.round((monthCashIn - monthExpenses) * 100) / 100,
    advances,
    deposits,
    refunds,
    pendingPayments,
    unpaidAmount,
    expectedFees,
    collectedFees,
    collectionRate: expectedFees > 0 ? Math.round((collectedFees / expectedFees) * 1000) / 10 : null,
    expenseByCategory,
    revenueByType,
    monthlySeries,
    yearlySeries: [...years.values()].sort((a, b) => a.year.localeCompare(b.year)),
  };
}

function computeAnalytics(workspace, monthArg) {
  const ws = workspace || {};
  const month = isMonth(monthArg) ? monthArg : new Date().toISOString().slice(0, 7);
  const students = Array.isArray(ws.students) ? ws.students : [];
  const seats = (ws.seatLayout && Array.isArray(ws.seatLayout.seats)) ? ws.seatLayout.seats : [];
  const totalSeats = seats.length || clampSeats(ws.settings && ws.settings.totalSeats);
  const active = students.filter((s) => (s.membershipStatus || 'active') === 'active');
  const inactive = students.filter((s) => s.membershipStatus === 'inactive');
  const deactivated = students.filter((s) => s.membershipStatus === 'deactivated');

  const occupiedSeatIds = new Set(active.filter((s) => s.seatId).map((s) => s.seatId));
  const reserved = seats.filter((s) => s.status === 'reserved').length;
  const unavailable = seats.filter((s) => s.status === 'unavailable').length;
  const occupied = occupiedSeatIds.size;
  const available = Math.max(0, totalSeats - occupied - reserved - unavailable);
  const occupancyRate = totalSeats > 0 ? Math.round((occupied / totalSeats) * 1000) / 10 : 0;

  const reminders = computeFeeReminders(ws);
  const dueAmount = Math.round(reminders.reduce((t, r) => t + r.totalDue, 0) * 100) / 100;
  const overdue = reminders.filter((r) => r.overdue);
  const admissionsThisMonth = students.filter(
    (s) => monthOf(s.admissionDate || s.joinedDate) === month).length;
  const finance = computeFinance(ws, month);

  const shifts = (Array.isArray(ws.shifts) ? ws.shifts : []).map((shift) => {
    const members = active.filter((s) => s.shiftId === shift.id || s.shift === shift.name);
    const shiftSeats = new Set(members.filter((s) => s.seatId).map((s) => s.seatId)).size;
    return {
      id: shift.id, name: shift.name, startTime: shift.startTime, endTime: shift.endTime,
      fee: shift.fee || 0, activeStudents: members.length, occupiedSeats: shiftSeats,
      occupancyRate: totalSeats > 0 ? Math.round((shiftSeats / totalSeats) * 1000) / 10 : 0,
      expectedFees: Math.round(members.reduce((t, s) => t + (Number(s.fee) || 0), 0) * 100) / 100,
    };
  });

  const avgFee = active.length
    ? Math.round((active.reduce((t, s) => t + (Number(s.fee) || 0), 0) / active.length) * 100) / 100 : 0;
  const insights = [];
  if (available > 0 && avgFee > 0) {
    insights.push({
      type: 'vacant-seats',
      title: `${available} seats are vacant`,
      message: `At the current average fee of ${avgFee}, filling them could add about ${Math.round(available * avgFee)} per month.`,
      value: Math.round(available * avgFee),
    });
  }
  const lowShift = shifts.filter((s) => s.activeStudents > 0)
    .sort((a, b) => a.occupancyRate - b.occupancyRate)[0];
  if (lowShift && shifts.length > 1 && lowShift.occupancyRate < occupancyRate) {
    insights.push({
      type: 'low-shift',
      title: `${lowShift.name} shift is the least filled`,
      message: `${lowShift.name} uses ${lowShift.occupiedSeats} of ${totalSeats} seats (${lowShift.occupancyRate}%). A shift-specific offer could fill it.`,
      value: lowShift.occupancyRate,
    });
  }
  if (students.length > 0) {
    const retention = Math.round((active.length / students.length) * 1000) / 10;
    insights.push({
      type: 'retention',
      title: `Retention ${retention}%`,
      message: `${active.length} of ${students.length} students are active (${inactive.length} inactive, ${deactivated.length} deactivated).`,
      value: retention,
    });
  }
  if (finance.collectionRate !== null) {
    insights.push({
      type: 'collection',
      title: `Fee collection ${finance.collectionRate}%`,
      message: `${finance.collectedFees} collected of ${finance.expectedFees} expected from active students; ${finance.unpaidAmount} still unpaid.`,
      value: finance.collectionRate,
    });
  }
  if (overdue.length > 0) {
    insights.push({
      type: 'overdue',
      title: `${overdue.length} students overdue`,
      message: `Overdue amount is ${Math.round(overdue.reduce((t, r) => t + r.totalDue, 0) * 100) / 100}. Send reminders from the fee-reminder list.`,
      value: overdue.length,
    });
  }
  if (avgFee > 0 && active.length > 0) {
    insights.push({
      type: 'pricing-scenario',
      title: 'Pricing scenario: +10% fee',
      message: `A 10% fee increase for ${active.length} active students would add about ${Math.round(finance.expectedFees * 0.1)} per month if nobody leaves.`,
      value: Math.round(finance.expectedFees * 0.1),
    });
  }

  return {
    month,
    kpis: {
      totalSeats,
      occupiedSeats: occupied,
      availableSeats: available,
      reservedSeats: reserved,
      unavailableSeats: unavailable,
      occupancyRate,
      activeStudents: active.length,
      totalStudents: students.length,
      admissionsThisMonth,
      dueCount: reminders.length,
      dueAmount,
      overdueCount: overdue.length,
      todayRevenue: finance.todayRevenue,
      monthRevenue: finance.monthRevenue,
      monthExpenses: finance.monthExpenses,
      netProfit: finance.netProfit,
      collectionRate: finance.collectionRate,
      averageFee: avgFee,
    },
    seats: { total: totalSeats, occupied, available, reserved, unavailable, occupancyRate },
    students: {
      total: students.length, active: active.length,
      inactive: inactive.length, deactivated: deactivated.length,
      admissionsThisMonth,
      boys: active.filter((s) => s.gender === 'boy').length,
      girls: active.filter((s) => s.gender === 'girl').length,
    },
    shifts,
    finance,
    cashFlow: {
      cashIn: finance.cashIn, cashOut: finance.cashOut, netCashFlow: finance.netCashFlow,
      advances: finance.advances, deposits: finance.deposits, refunds: finance.refunds,
    },
    series: { monthly: finance.monthlySeries, yearly: finance.yearlySeries },
    insights,
  };
}

module.exports = {
  SCHEMA_VERSION,
  SHIFTS,
  DEFAULT_SEATS,
  DEFAULT_SEAT_COLORS,
  DEFAULT_SHIFTS,
  EXPENSE_CATEGORIES,
  PAYMENT_TYPES,
  MEMBERSHIP_STATUSES,
  defaultWorkspace,
  sanitiseWorkspace,
  computeFeeReminders,
  applyMonthlyFeeCycle,
  computeAnalytics,
  computeFinance,
  calculateProRata,
  shiftsOverlap,
  validateWorkspaceConflicts,
  DEFAULT_WHATSAPP_SCHEDULE,
  sanitiseWhatsappSchedule,
  sanitiseWhatsappQueue,
  normalizeWhatsappPhone,
  whatsappScheduleDates,
  buildWhatsappQueue,
  whatsappQueueStats,
  whatsappReminderKey,
};
