'use strict';

// NOVA agent brain: deterministic command understanding (English / Hindi /
// Hinglish) for real in-app actions, extractive summarisation, CSV analysis,
// invoice maths, and a free no-key text-AI call for general questions.
// Nothing here fakes success: unknown commands fall through to the AI API,
// and if that is unavailable the reply says so honestly.

function clean(s, max = 2000) { return String(s == null ? '' : s).trim().slice(0, max); }
function lower(s) { return clean(s).toLowerCase(); }

// ---------- date / time parsing (aaj/kal/parso, today/tomorrow, 5 baje, 5pm) ----------
function parseWhen(text, now = new Date()) {
  const t = lower(text);
  const d = new Date(now);
  let daySet = false;
  if (/\b(parso|day after tomorrow)\b/.test(t)) { d.setDate(d.getDate() + 2); daySet = true; }
  else if (/\b(kal|tomorrow)\b/.test(t)) { d.setDate(d.getDate() + 1); daySet = true; }
  else if (/\b(aaj|today)\b/.test(t)) { daySet = true; }
  const iso = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) { d.setFullYear(+iso[1], +iso[2] - 1, +iso[3]); daySet = true; }
  let hour = 9; let minute = 0; let timeSet = false;
  const tm = t.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje|bajey)?\b/);
  // Only treat a bare number as time when a time word is present.
  const timeMatch = t.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/) || t.match(/(\d{1,2})(?::(\d{2}))?\s*baje/);
  if (timeMatch) {
    hour = +timeMatch[1]; minute = +(timeMatch[2] || 0); timeSet = true;
    const ap = timeMatch[3];
    if (ap === 'pm' && hour < 12) hour += 12;
    if (ap === 'am' && hour === 12) hour = 0;
    // Hinglish "5 baje" without subah usually means evening.
    if (!ap && hour >= 1 && hour <= 7 && !/\b(subah|morning)\b/.test(t)) hour += 12;
  } else if (/\b(subah|morning)\b/.test(t)) { hour = 8; timeSet = true; }
  else if (/\b(shaam|sham|evening)\b/.test(t)) { hour = 18; timeSet = true; }
  else if (/\b(raat|night)\b/.test(t)) { hour = 21; timeSet = true; }
  void tm;
  d.setHours(hour, minute, 0, 0);
  if (!daySet && !timeSet) return null;
  if (!daySet && d.getTime() < now.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

function stripWhenWords(text) {
  return clean(text)
    .replace(/\b(aaj|kal|parso|today|tomorrow|day after tomorrow|subah|shaam|sham|raat|morning|evening|night)\b/gi, '')
    .replace(/\d{4}-\d{2}-\d{2}/g, '')
    .replace(/\d{1,2}(:\d{2})?\s*(am|pm|baje)\b/gi, '')
    .replace(/\s+/g, ' ').trim();
}

function parseAmount(text) {
  const m = String(text).replace(/,/g, '').match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(k|hazaar|hazar|lakh|lac)?\b/i);
  if (!m) return null;
  let n = parseFloat(m[1]);
  if (/k|hazaar|hazar/i.test(m[2] || '')) n *= 1000;
  if (/lakh|lac/i.test(m[2] || '')) n *= 100000;
  return Math.round(n * 100) / 100;
}

// ---------- extractive summary ----------
function summarise(text, maxSentences = 5) {
  const cleanText = clean(text, 60000).replace(/\s+/g, ' ');
  const sentences = cleanText.match(/[^.!?।]+[.!?।]+/g) || (cleanText ? [cleanText] : []);
  const words = cleanText.split(/\s+/).filter(Boolean);
  if (!sentences.length) return { summary: '', words: 0, sentences: 0 };
  const freq = new Map();
  for (const w of words) {
    const k = w.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '');
    if (k.length > 3) freq.set(k, (freq.get(k) || 0) + 1);
  }
  const scored = sentences.map((s, i) => {
    let score = 0;
    for (const w of s.toLowerCase().split(/\s+/)) score += freq.get(w.replace(/[^a-z0-9\u0900-\u097f]/g, '')) || 0;
    return { s: s.trim(), i, score: score / Math.max(1, s.split(/\s+/).length) };
  });
  const picked = scored.slice().sort((a, b) => b.score - a.score)
    .slice(0, Math.min(maxSentences, sentences.length))
    .sort((a, b) => a.i - b.i).map((x) => x.s);
  return { summary: picked.join(' '), words: words.length, sentences: sentences.length };
}

// ---------- CSV analysis ----------
function parseCsv(text) {
  const lines = clean(text, 200000).split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { headers: [], rows: [], totals: {} };
  const split = (line) => {
    const out = []; let cur = ''; let q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim()); return out;
  };
  const headers = split(lines[0]);
  const rows = lines.slice(1).map(split);
  const totals = {};
  headers.forEach((h, i) => {
    let sum = 0; let numeric = 0;
    for (const r of rows) {
      const n = parseFloat(String(r[i] || '').replace(/[₹,]/g, ''));
      if (Number.isFinite(n)) { sum += n; numeric += 1; }
    }
    if (numeric && numeric >= rows.length / 2) totals[h] = Math.round(sum * 100) / 100;
  });
  return { headers, rows: rows.slice(0, 200), rowCount: rows.length, totals };
}

// ---------- invoice ----------
function invoiceTotals(items, taxPercent = 0) {
  const lines = (items || []).map((it) => {
    const qty = Math.max(0, Number(it.qty) || 0);
    const rate = Math.max(0, Number(it.rate) || 0);
    return { name: clean(it.name, 120), qty, rate, amount: Math.round(qty * rate * 100) / 100 };
  }).filter((l) => l.name);
  const subtotal = Math.round(lines.reduce((a, l) => a + l.amount, 0) * 100) / 100;
  const tax = Math.round(subtotal * (Number(taxPercent) || 0)) / 100;
  return { lines, subtotal, taxPercent: Number(taxPercent) || 0, tax, total: Math.round((subtotal + tax) * 100) / 100 };
}

// ---------- command parsing ----------
// Returns {intent, ...} or {intent:'chat'} for general questions.
function parseCommand(raw) {
  const text = clean(raw, 4000);
  const t = lower(text);
  if (!text) return { intent: 'empty' };

  if (/^(hi|hello|hey|namaste|hlo|hy)\b/.test(t) && t.length < 30) return { intent: 'greet' };
  if (/\b(organise|organize|plan)\b.*\b(tomorrow|kal|day|din)\b|\bkal ka plan\b|\bmera kal\b/.test(t)) return { intent: 'dailyPlan' };
  if (/\b(expense|kharcha|kharch|spending)\b.*\b(report|total|kitna|summary)\b|\b(report|total)\b.*\b(expense|kharcha)\b|\bmonthly report\b|\bbusiness report\b/.test(t)) return { intent: 'expenseReport' };
  if (/\b(list|show|dikhao|batao)\b.*\b(task|tasks|kaam)\b|\bmy tasks\b|\bpending tasks\b/.test(t)) return { intent: 'listTasks' };
  if (/\b(list|show|dikhao|batao)\b.*\b(reminder|reminders)\b|\bmy reminders\b/.test(t)) return { intent: 'listReminders' };

  let m = t.match(/\b(?:complete|done|finish|khatam|pura)\b.*?\b(?:task\s*)?(.+)$/) || t.match(/^(.+?)\s+(?:complete|done|ho gaya|kar diya)$/);
  if (m && /\b(complete|done|finish|khatam|ho gaya|kar diya)\b/.test(t) && !/\b(add|banao|create)\b/.test(t)) {
    return { intent: 'completeTask', query: clean(m[1]).replace(/^(the|task)\s+/, '') };
  }

  m = text.match(/(?:remind me|reminder (?:lagao|set karo|banao)|yaad dilana|yaad dila dena)\s*(?:to|ki|ke liye)?\s*(.+)/i)
    || text.match(/(.+?)\s+(?:ka|ki)?\s*reminder\s+(?:lagao|set karo|banao)/i);
  if (m) return { intent: 'addReminder', title: stripWhenWords(m[1]) || clean(m[1]), when: parseWhen(text) };

  m = text.match(/(?:add|create|banao|likho)\s+(?:a\s+)?(?:task|kaam)\s*[:\-]?\s*(.+)/i)
    || text.match(/(?:task|kaam)\s+(?:add karo|banao|likho)\s*[:\-]?\s*(.+)/i);
  if (m) return { intent: 'addTask', title: stripWhenWords(m[1]) || clean(m[1]), when: parseWhen(text) };

  if (/\b(expense|kharcha|kharch|spent|spend|diya|paid)\b/.test(t) && parseAmount(t) != null && !/\breport\b/.test(t)) {
    const amount = parseAmount(t);
    const note = stripWhenWords(text.replace(/₹?\s*[\d,]+(\.\d+)?\s*(k|hazaar|lakh)?/i, ''))
      .replace(/\b(add|expense|kharcha|kharch|spent|spend|diya|paid|rupees|rs|inr|ka|ki|par|on|for)\b/gi, '').replace(/\s+/g, ' ').trim();
    return { intent: 'addExpense', kind: 'expense', amount, note: note || 'Expense', when: parseWhen(text) };
  }
  if (/\b(income|aamdani|kamaya|received|mila|salary|payment aaya)\b/.test(t) && parseAmount(t) != null) {
    const amount = parseAmount(t);
    const note = stripWhenWords(text.replace(/₹?\s*[\d,]+(\.\d+)?\s*(k|hazaar|lakh)?/i, ''))
      .replace(/\b(add|income|aamdani|kamaya|received|mila|rupees|rs|inr|ka|ki|se|from)\b/gi, '').replace(/\s+/g, ' ').trim();
    return { intent: 'addExpense', kind: 'income', amount, note: note || 'Income', when: parseWhen(text) };
  }

  m = text.match(/(?:remember|yaad rakho|note karo|save karo)\s*(?:that|ki)?\s*(.+)/i);
  if (m) return { intent: 'addMemory', text: clean(m[1]) };
  if (/\b(what do you remember|kya yaad hai|meri memory|my memory|recall)\b/.test(t)) return { intent: 'recallMemory' };

  m = text.match(/(?:automation|workflow|routine)\s+(?:banao|create|add karo)\s*[:\-]?\s*(.+)/i);
  if (m) return { intent: 'addAutomation', name: clean(m[1], 120) };

  m = text.match(/(?:summarise|summarize|summary banao|short me batao)\s*[:\-]?\s*([\s\S]+)/i);
  if (m && m[1].length > 80) return { intent: 'summarise', text: m[1] };

  m = text.match(/(?:draft|likho|banao)\s+(?:an?\s+)?(email|mail|message|msg|sms|whatsapp message)\s*(?:to\s+([^:]+))?\s*[:\-]?\s*([\s\S]*)/i);
  if (m) return { intent: 'draft', kind: m[1].toLowerCase(), to: clean(m[2] || '', 80), about: clean(m[3] || '', 500) };

  m = t.match(/(?:open|search|khol|chalao)\s+(youtube|google|maps|map|gmail|calendar)\s*(.*)/);
  if (m) return { intent: 'openApp', app: m[1], query: clean(m[2]).replace(/^(par|me|mein|for)\s+/, '') };
  m = t.match(/(?:youtube|google)\s+(?:par|me|mein)\s+(.+?)\s+(?:search karo|dhundo|khol)/);
  if (m) return { intent: 'openApp', app: t.startsWith('youtube') ? 'youtube' : 'google', query: clean(m[1]) };

  if (/\b(call|phone karo|call karo)\b/.test(t)) {
    const name = clean(text.replace(/\b(call|phone karo|call karo|ko|karo|please)\b/gi, '')).trim();
    return { intent: 'call', name };
  }
  if (/\b(whatsapp)\b/.test(t) && /\b(message|msg|bhejo|send)\b/.test(t)) {
    return { intent: 'whatsappDraft', text };
  }
  return { intent: 'chat', text };
}

function appLink(app, query) {
  const q = encodeURIComponent(query || '');
  switch (app) {
    case 'youtube': return query ? `https://www.youtube.com/results?search_query=${q}` : 'https://www.youtube.com';
    case 'google': return query ? `https://www.google.com/search?q=${q}` : 'https://www.google.com';
    case 'maps': case 'map': return query ? `https://www.google.com/maps/search/${q}` : 'https://www.google.com/maps';
    case 'gmail': return 'https://mail.google.com/mail/u/0/#inbox?compose=new';
    case 'calendar': return 'https://calendar.google.com/calendar/u/0/r/eventedit';
    default: return 'https://www.google.com';
  }
}

// ---------- free text AI (Pollinations, no key; optional key raises limits) ----------
async function askFreeAI(prompt, { env = process.env, fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (env.POLLINATIONS_API_KEY) headers.Authorization = `Bearer ${env.POLLINATIONS_API_KEY}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl('https://text.pollinations.ai/openai', {
      method: 'POST', headers, signal: ctrl.signal,
      body: JSON.stringify({
        model: 'openai',
        messages: [
          { role: 'system', content: 'You are NOVA AI, a helpful personal assistant. Reply in the same language as the user (Hindi, English or Hinglish). Keep answers short and clear. Never claim you performed a phone/app action you cannot do.' },
          { role: 'user', content: clean(prompt, 4000) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`AI service HTTP ${res.status}`);
    const data = await res.json();
    const text = data && data.choices && data.choices[0] && data.choices[0].message
      ? clean(data.choices[0].message.content, 6000) : '';
    if (!text) throw new Error('AI service returned an empty answer');
    return { text, source: 'Pollinations free AI' };
  } finally { clearTimeout(timer); }
}

function builtInAnswer(text, user) {
  const t = lower(text);
  const name = (user && user.name) || 'friend';
  if (/\b(who are you|tum kaun|aap kaun)\b/.test(t)) {
    return `Main NOVA AI hu, ${name} ka personal agent. Main tasks, reminders, expenses, notes/memory, reports aur drafts bana sakta hu — bol kar ya likh kar command do, jaise "kal 5 baje meeting ka reminder lagao" ya "500 kharcha add karo petrol".`;
  }
  if (/\b(help|kya kar sakte|what can you do|features)\b/.test(t)) {
    return 'Main ye kar sakta hu: task add/complete/list, reminder lagana, kharcha/income add aur report, note yaad rakhna, kal ka plan banana, lamba text summarise karna, email/message draft, YouTube/Google/Maps search link kholna, contacts ko call/WhatsApp draft. General sawal ke liye free AI service try karta hu; woh busy ho to sach bata deta hu.';
  }
  if (/\b(time|samay|baje)\b/.test(t) && t.length < 40) {
    return `Abhi time hai ${new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}.`;
  }
  if (/\b(date|tarikh|aaj kya)\b/.test(t) && t.length < 40) {
    return `Aaj hai ${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`;
  }
  return null;
}

module.exports = {
  clean, parseWhen, stripWhenWords, parseAmount, summarise, parseCsv,
  invoiceTotals, parseCommand, appLink, askFreeAI, builtInAnswer,
};
