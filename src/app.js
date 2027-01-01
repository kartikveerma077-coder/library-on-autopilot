'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  normaliseIdentifier, isValidIdentifier, hashPassword, verifyPassword,
  newToken, hashToken, newId,
} = require('./security');
const agent = require('./agent');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_DAYS = 30;
const COLLECTIONS = ['tasks', 'reminders', 'expenses', 'memories', 'automations',
  'contacts', 'customers', 'docs', 'activity', 'chats', 'callLog'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
const clean = agent.clean;
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, identifier: u.identifier, mobile: u.mobile || '',
    language: u.language || 'hinglish', mode: u.mode || 'assisted',
    voiceGender: u.voiceGender || 'female', voiceSpeed: u.voiceSpeed || 1,
    memoryPaused: !!u.memoryPaused, createdAt: u.createdAt,
  };
}

function createApp({ db, env = process.env, aiAsk = null } = {}) {
  if (!db) throw new Error('createApp requires a db adapter');
  const isProd = env.NODE_ENV === 'production';
  const askAI = aiAsk || ((prompt) => agent.askFreeAI(prompt, { env }));
  const authAttempts = new Map();

  function sendJson(res, status, body) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload), 'Cache-Control': 'no-store',
    });
    res.end(payload);
  }
  const fail = (res, status, error) => sendJson(res, status, { ok: false, error });

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > 512 * 1024) { reject(Object.assign(new Error('Request too large.'), { status: 413 })); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  function parseCookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
  }
  function sessionCookie(token, maxAge) {
    const p = [`nova_session=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
    if (isProd) p.push('Secure');
    return p.join('; ');
  }
  async function currentUser(req) {
    const token = parseCookies(req).nova_session;
    if (!token) return null;
    const s = await db.get('sessions', hashToken(token));
    if (!s || new Date(s.expiresAt).getTime() < Date.now()) return null;
    return db.get('users', s.userId);
  }
  async function startSession(res, userId) {
    const token = newToken();
    await db.put('sessions', hashToken(token), {
      userId, createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString(),
    });
    res.setHeader('Set-Cookie', sessionCookie(token, SESSION_DAYS * 86400));
  }
  function rateLimited(req) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now(); const e = authAttempts.get(ip);
    if (!e || e.resetAt < now) { authAttempts.set(ip, { count: 1, resetAt: now + 600000 }); return false; }
    e.count += 1; return e.count > 30;
  }

  async function mine(userId, collection) {
    const all = await db.list(collection);
    return all.filter((r) => r.userId === userId)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }
  async function addRecord(userId, collection, data) {
    const rec = { id: newId(), userId, createdAt: new Date().toISOString(), ...data };
    await db.put(collection, rec.id, rec);
    return rec;
  }
  async function logActivity(userId, text, kind = 'agent') {
    return addRecord(userId, 'activity', { text: clean(text, 300), kind });
  }

  function businessTotals(expenses) {
    const now = new Date();
    const month = expenses.filter((e) => {
      const d = new Date(e.date || e.createdAt);
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    });
    const sum = (list, kind) => Math.round(list.filter((e) => e.kind === kind)
      .reduce((a, e) => a + (Number(e.amount) || 0), 0) * 100) / 100;
    return {
      income: sum(expenses, 'income'), expense: sum(expenses, 'expense'),
      profit: Math.round((sum(expenses, 'income') - sum(expenses, 'expense')) * 100) / 100,
      monthIncome: sum(month, 'income'), monthExpense: sum(month, 'expense'),
      monthProfit: Math.round((sum(month, 'income') - sum(month, 'expense')) * 100) / 100,
    };
  }

  /* ---------------- agent execution ---------------- */
  async function runAgent(user, rawText, { confirmed = false } = {}) {
    const cmd = agent.parseCommand(rawText);
    const mode = user.mode || 'assisted';
    const plan = (steps) => steps;
    const reply = (text, extra = {}) => ({ reply: text, intent: cmd.intent, source: 'NOVA agent', ...extra });

    switch (cmd.intent) {
      case 'empty': return reply('Kuch bolo ya likho, main sun raha hu.');
      case 'greet': return reply(`Namaste ${user.name}! Main NOVA hu. Task, reminder, kharcha, note — jo chahiye bolo.`);
      case 'addTask': {
        const task = await addRecord(user.id, 'tasks', {
          title: cmd.title, status: 'active', dueAt: cmd.when ? cmd.when.toISOString() : null,
        });
        await logActivity(user.id, `Task add kiya: ${task.title}`);
        return reply(`Task add ho gaya: "${task.title}"${cmd.when ? ` — ${cmd.when.toLocaleString('en-IN')}` : ''}.`,
          { plan: plan(['Command samjha', 'Task save kiya']), record: task });
      }
      case 'listTasks': {
        const tasks = (await mine(user.id, 'tasks')).filter((t) => t.status === 'active');
        return reply(tasks.length
          ? `Tumhare ${tasks.length} active task:\n${tasks.map((t, i) => `${i + 1}. ${t.title}`).join('\n')}`
          : 'Koi active task nahi hai. "Task add karo ..." bol kar add karo.');
      }
      case 'completeTask': {
        const tasks = (await mine(user.id, 'tasks')).filter((t) => t.status === 'active');
        const q = (cmd.query || '').toLowerCase();
        const task = tasks.find((t) => t.title.toLowerCase().includes(q) && q)
          || tasks.find((t) => q && q.includes(t.title.toLowerCase()));
        if (!task) return reply(`"${cmd.query}" naam ka active task nahi mila. "My tasks" bol kar list dekho.`);
        task.status = 'completed'; task.completedAt = new Date().toISOString();
        await db.put('tasks', task.id, task);
        await logActivity(user.id, `Task complete: ${task.title}`);
        return reply(`Done ✅ "${task.title}" complete mark ho gaya.`, { record: task });
      }
      case 'addReminder': {
        const when = cmd.when || new Date(Date.now() + 3600000);
        const rem = await addRecord(user.id, 'reminders', {
          title: cmd.title, dueAt: when.toISOString(), done: false,
        });
        await logActivity(user.id, `Reminder: ${rem.title}`);
        return reply(`Reminder lag gaya: "${rem.title}" — ${when.toLocaleString('en-IN')}. App khula rahe to due time par yahi dikhega.`,
          { plan: plan(['Date/time samjha', 'Reminder save kiya']), record: rem });
      }
      case 'listReminders': {
        const rems = (await mine(user.id, 'reminders')).filter((r) => !r.done)
          .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
        return reply(rems.length
          ? `Upcoming reminders:\n${rems.map((r) => `• ${r.title} — ${new Date(r.dueAt).toLocaleString('en-IN')}`).join('\n')}`
          : 'Koi reminder nahi hai.');
      }
      case 'addExpense': {
        const rec = await addRecord(user.id, 'expenses', {
          kind: cmd.kind, amount: cmd.amount, note: cmd.note, category: cmd.note,
          date: (cmd.when || new Date()).toISOString(),
        });
        await logActivity(user.id, `${cmd.kind === 'income' ? 'Income' : 'Kharcha'} ${money(cmd.amount)} — ${cmd.note}`);
        const totals = businessTotals(await mine(user.id, 'expenses'));
        return reply(`${cmd.kind === 'income' ? 'Income' : 'Kharcha'} add ho gaya: ${money(cmd.amount)} (${cmd.note}). Is mahine: aamdani ${money(totals.monthIncome)}, kharcha ${money(totals.monthExpense)}, munafa ${money(totals.monthProfit)}.`,
          { record: rec });
      }
      case 'expenseReport': {
        const totals = businessTotals(await mine(user.id, 'expenses'));
        return reply(`Business report 📊\nIs mahine — Aamdani: ${money(totals.monthIncome)} | Kharcha: ${money(totals.monthExpense)} | Munafa: ${money(totals.monthProfit)}\nTotal — Aamdani: ${money(totals.income)} | Kharcha: ${money(totals.expense)} | Munafa: ${money(totals.profit)}`,
          { plan: plan(['Records nikale', 'Totals calculate kiye']) });
      }
      case 'addMemory': {
        if (user.memoryPaused) return reply('Memory pause hai, isliye save nahi kiya. Settings/Memory me resume karo.');
        if (/\b(password|otp|pin|cvv)\b/i.test(cmd.text)) return reply('Password/OTP main memory me save nahi karta — ye suraksha ke liye hai.');
        const rec = await addRecord(user.id, 'memories', { text: cmd.text });
        await logActivity(user.id, 'Memory save ki');
        return reply(`Yaad rakh liya: "${cmd.text}"`, { record: rec });
      }
      case 'recallMemory': {
        const mems = await mine(user.id, 'memories');
        return reply(mems.length
          ? `Mujhe ye yaad hai:\n${mems.map((m) => `• ${m.text}`).join('\n')}`
          : 'Abhi memory khali hai. "Yaad rakho ..." bol kar kuch save karo.');
      }
      case 'addAutomation': {
        const rec = await addRecord(user.id, 'automations', {
          name: cmd.name, steps: ['Trigger check', 'Plan banao', mode === 'autopilot' ? 'Low-risk step khud karo' : 'Approval lo', 'Result batao'],
          enabled: true, lastRunAt: null,
        });
        await logActivity(user.id, `Automation banayi: ${rec.name}`);
        return reply(`Automation ban gayi: "${rec.name}" (${mode} mode). Automations section me steps dekh sakte ho.`, { record: rec });
      }
      case 'dailyPlan': {
        const [tasks, rems] = await Promise.all([mine(user.id, 'tasks'), mine(user.id, 'reminders')]);
        const active = tasks.filter((t) => t.status === 'active');
        const upcoming = rems.filter((r) => !r.done).sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
        const lines = ['Kal ka plan 🗓️'];
        if (upcoming.length) lines.push(`Reminders: ${upcoming.slice(0, 5).map((r) => `${r.title} (${new Date(r.dueAt).toLocaleString('en-IN')})`).join('; ')}`);
        if (active.length) lines.push(`Tasks pehle ye karo: ${active.slice(0, 5).map((t) => t.title).join(' → ')}`);
        if (!active.length && !upcoming.length) lines.push('Kal ke liye koi task/reminder nahi hai. "Task add karo ..." se shuru karo.');
        lines.push('Important change se pehle main approval lunga.');
        return reply(lines.join('\n'), { plan: plan(['Tasks check kiye', 'Reminders check kiye', 'Plan banaya']) });
      }
      case 'summarise': {
        const s = agent.summarise(cmd.text);
        return reply(`Summary (${s.words} words → short):\n${s.summary}`);
      }
      case 'draft': {
        const to = cmd.to || 'Sir/Madam';
        const about = cmd.about || 'your matter';
        const text = cmd.kind.includes('mail')
          ? `Subject: ${about}\n\nDear ${to},\n\nI hope you are well. I am writing regarding ${about}. Please let me know a suitable time to discuss this further.\n\nRegards,\n${user.name}`
          : `Namaste ${to}, ${about}. Kripya jab time mile to bata dijiye. Dhanyavaad — ${user.name}`;
        await logActivity(user.id, `${cmd.kind} draft banaya`);
        return reply(`Draft ready hai (bheja nahi hai — bhejne se pehle tumhari approval chahiye):\n\n${text}`,
          { draft: text, needsApproval: true });
      }
      case 'openApp': {
        const url = agent.appLink(cmd.app, cmd.query);
        return reply(`${cmd.app} ${cmd.query ? `"${cmd.query}" search ke saath ` : ''}kholne ka link ready hai. Neeche button dabao — main bina approval ke kuch nahi kholta/bhejta.`,
          { actionLink: { label: `${cmd.app} kholo`, url }, needsApproval: mode !== 'autopilot' });
      }
      case 'call': {
        const contacts = await mine(user.id, 'contacts');
        const q = (cmd.name || '').toLowerCase();
        const contact = contacts.find((c) => q && c.name.toLowerCase().includes(q));
        if (!contact) return reply(`"${cmd.name}" naam ka contact nahi mila. Phone Assistant me contact add karo, phir main call button dunga.`);
        return reply(`${contact.name} (${contact.mobile}) ko call karne ka button ready hai. Call tumhare phone se lagegi, main khud call nahi kar sakta.`,
          { actionLink: { label: `${contact.name} ko call karo`, url: `tel:${contact.mobile}` }, needsApproval: true });
      }
      case 'whatsappDraft': {
        return reply('WhatsApp message ka draft Phone Assistant me banta hai — contact chuno, message likho, main ready link dunga aur bhejna tumhare Send tap se hoga. Bina approval ke main message nahi bhejta.');
      }
      default: {
        const builtIn = agent.builtInAnswer(rawText, user);
        if (builtIn) return reply(builtIn);
        try {
          const ai = await askAI(rawText);
          return { reply: ai.text, intent: 'chat', source: ai.source };
        } catch {
          return {
            reply: 'Free AI service abhi busy hai, isliye is sawal ka jawab abhi nahi de paya — jhoota jawab nahi dunga. Thodi der baad phir pucho, ya task/reminder/kharcha jaisi command do, woh main abhi kar dunga.',
            intent: 'chat', source: 'NOVA (AI service unavailable)', aiUnavailable: true,
          };
        }
      }
    }
  }

  /* ---------------- API ---------------- */
  async function handleApi(req, res, url) {
    const method = req.method;
    const parts = url.pathname.split('/').filter(Boolean);
    const route = parts.slice(1).join('/');

    if (route === 'auth/signup' && method === 'POST') {
      if (rateLimited(req)) return fail(res, 429, 'Too many attempts. Please wait a few minutes.');
      const body = await readBody(req);
      const name = clean(body.name, 60);
      const identifier = normaliseIdentifier(body.identifier);
      const password = String(body.password || '');
      if (!name) return fail(res, 400, 'Please enter your name.');
      if (!isValidIdentifier(identifier)) return fail(res, 400, 'Enter a valid mobile number or email.');
      if (password.length < 6) return fail(res, 400, 'Password must be at least 6 characters.');
      const users = await db.list('users');
      if (users.some((u) => u.identifier === identifier)) return fail(res, 409, 'Account already exists. Please sign in.');
      const user = {
        id: newId(), name, identifier,
        mobile: identifier.includes('@') ? clean(body.mobile, 20) : identifier,
        language: ['hindi', 'english', 'hinglish'].includes(body.language) ? body.language : 'hinglish',
        mode: 'assisted', voiceGender: 'female', voiceSpeed: 1, memoryPaused: false,
        passwordHash: await hashPassword(password), createdAt: new Date().toISOString(),
      };
      await db.put('users', user.id, user);
      await startSession(res, user.id);
      await logActivity(user.id, 'NOVA account banaya', 'auth');
      return sendJson(res, 201, { ok: true, user: publicUser(user) });
    }
    if (route === 'auth/login' && method === 'POST') {
      if (rateLimited(req)) return fail(res, 429, 'Too many attempts. Please wait a few minutes.');
      const body = await readBody(req);
      const identifier = normaliseIdentifier(body.identifier);
      const users = await db.list('users');
      const user = users.find((u) => u.identifier === identifier);
      if (!user || !(await verifyPassword(String(body.password || ''), user.passwordHash))) {
        return fail(res, 401, 'Mobile/email or password is wrong.');
      }
      await startSession(res, user.id);
      return sendJson(res, 200, { ok: true, user: publicUser(user) });
    }
    if (route === 'auth/logout' && method === 'POST') {
      const token = parseCookies(req).nova_session;
      if (token) await db.del('sessions', hashToken(token));
      res.setHeader('Set-Cookie', sessionCookie('', 0));
      return sendJson(res, 200, { ok: true });
    }

    const user = await currentUser(req);
    if (!user) return fail(res, 401, 'Sign in required.');

    if (route === 'me' && method === 'GET') return sendJson(res, 200, { ok: true, user: publicUser(user) });
    if (route === 'me' && method === 'PUT') {
      const body = await readBody(req);
      if (body.name != null) user.name = clean(body.name, 60) || user.name;
      if (body.mobile != null) user.mobile = clean(body.mobile, 20);
      if (['hindi', 'english', 'hinglish'].includes(body.language)) user.language = body.language;
      if (['manual', 'assisted', 'autopilot'].includes(body.mode)) user.mode = body.mode;
      if (['male', 'female'].includes(body.voiceGender)) user.voiceGender = body.voiceGender;
      if (body.voiceSpeed != null) user.voiceSpeed = Math.min(2, Math.max(0.5, Number(body.voiceSpeed) || 1));
      if (body.memoryPaused != null) user.memoryPaused = !!body.memoryPaused;
      await db.put('users', user.id, user);
      return sendJson(res, 200, { ok: true, user: publicUser(user) });
    }

    if (route === 'dashboard' && method === 'GET') {
      const [tasks, rems, expenses, acts, autos] = await Promise.all([
        mine(user.id, 'tasks'), mine(user.id, 'reminders'), mine(user.id, 'expenses'),
        mine(user.id, 'activity'), mine(user.id, 'automations'),
      ]);
      const today = new Date().toDateString();
      return sendJson(res, 200, {
        ok: true,
        activeTasks: tasks.filter((t) => t.status === 'active').length,
        completedTasks: tasks.filter((t) => t.status === 'completed').length,
        upcomingReminders: rems.filter((r) => !r.done).sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt))).slice(0, 5),
        dueReminders: rems.filter((r) => !r.done && new Date(r.dueAt).getTime() <= Date.now()),
        business: businessTotals(expenses),
        automations: autos.length,
        todayActivity: acts.filter((a) => new Date(a.createdAt).toDateString() === today).length,
        recentActivity: acts.slice(0, 10),
      });
    }

    if (route === 'agent' && method === 'POST') {
      const body = await readBody(req);
      const text = clean(body.text, 4000);
      if (!text) return fail(res, 400, 'Command khali hai.');
      const result = await runAgent(user, text, { confirmed: !!body.confirmed });
      await addRecord(user.id, 'chats', { role: 'user', text });
      await addRecord(user.id, 'chats', { role: 'nova', text: result.reply, source: result.source });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (route === 'files/analyse' && method === 'POST') {
      const body = await readBody(req);
      const name = clean(body.name, 160);
      const text = clean(body.text, 200000);
      if (!text) return fail(res, 400, 'File khali hai.');
      const isCsv = /\.csv$/i.test(name) || (text.includes(',') && text.split('\n').length > 2);
      const summary = agent.summarise(text);
      const csv = isCsv ? agent.parseCsv(text) : null;
      const doc = await addRecord(user.id, 'docs', {
        name: name || 'Untitled', summary: summary.summary, words: summary.words,
        csvTotals: csv ? csv.totals : null, rowCount: csv ? csv.rowCount : null,
      });
      await logActivity(user.id, `File analyse ki: ${doc.name}`);
      return sendJson(res, 200, { ok: true, doc, summary, csv });
    }

    if (route === 'business/invoice' && method === 'POST') {
      const body = await readBody(req);
      const invoice = agent.invoiceTotals(body.items || [], body.taxPercent || 0);
      if (!invoice.lines.length) return fail(res, 400, 'Invoice me kam se kam ek item dalo.');
      const rec = await addRecord(user.id, 'docs', {
        name: `Invoice — ${clean(body.customer, 80) || 'Customer'}`,
        invoice: { customer: clean(body.customer, 80), ...invoice, date: new Date().toISOString() },
        summary: `Total ${money(invoice.total)}`,
      });
      await logActivity(user.id, `Invoice banaya ${money(invoice.total)}`);
      return sendJson(res, 201, { ok: true, invoice: rec.invoice, docId: rec.id });
    }

    if (route === 'memory/export' && method === 'GET') {
      const mems = await mine(user.id, 'memories');
      return sendJson(res, 200, {
        ok: true, exportedAt: new Date().toISOString(),
        user: publicUser(user), memories: mems.map((m) => ({ text: m.text, createdAt: m.createdAt })),
      });
    }

    // Generic per-user CRUD: /api/data/:collection[/:id]
    if (parts[1] === 'data' && COLLECTIONS.includes(parts[2])) {
      const collection = parts[2];
      const id = parts[3];
      if (method === 'GET' && !id) return sendJson(res, 200, { ok: true, items: await mine(user.id, collection) });
      if (method === 'POST' && !id) {
        const body = await readBody(req);
        delete body.id; delete body.userId;
        if (collection === 'memories' && user.memoryPaused) return fail(res, 409, 'Memory is paused.');
        if (collection === 'memories' && /\b(password|otp|pin|cvv)\b/i.test(String(body.text || ''))) {
          return fail(res, 400, 'Passwords/OTPs are never stored in memory.');
        }
        const rec = await addRecord(user.id, collection, sanitize(collection, body));
        await logActivity(user.id, `${collection} me add kiya`);
        return sendJson(res, 201, { ok: true, item: rec });
      }
      if ((method === 'PUT' || method === 'DELETE') && id) {
        const existing = await db.get(collection, id);
        if (!existing || existing.userId !== user.id) return fail(res, 404, 'Record not found.');
        if (method === 'DELETE') {
          await db.del(collection, id);
          await logActivity(user.id, `${collection} se delete kiya`);
          return sendJson(res, 200, { ok: true });
        }
        const body = await readBody(req);
        delete body.id; delete body.userId;
        const updated = { ...existing, ...sanitize(collection, body), updatedAt: new Date().toISOString() };
        await db.put(collection, id, updated);
        return sendJson(res, 200, { ok: true, item: updated });
      }
    }

    return fail(res, 404, 'Not found.');
  }

  function sanitize(collection, body) {
    const out = {};
    const str = (k, max = 500) => { if (body[k] != null) out[k] = clean(body[k], max); };
    const num = (k) => { if (body[k] != null) out[k] = Number(body[k]) || 0; };
    const bool = (k) => { if (body[k] != null) out[k] = !!body[k]; };
    ['title', 'name', 'note', 'category', 'text', 'mobile', 'email', 'address',
      'summary', 'role', 'source', 'kind', 'status', 'dueAt', 'date', 'lastRunAt'].forEach((k) => str(k, k === 'text' || k === 'summary' ? 4000 : 300));
    ['amount', 'words', 'rowCount'].forEach(num);
    ['done', 'enabled', 'favourite'].forEach(bool);
    if (Array.isArray(body.steps)) out.steps = body.steps.slice(0, 12).map((s) => clean(s, 200));
    if (body.invoice && typeof body.invoice === 'object') out.invoice = body.invoice;
    if (body.csvTotals && typeof body.csvTotals === 'object') out.csvTotals = body.csvTotals;
    if (collection === 'tasks' && !out.status) out.status = 'active';
    if (collection === 'expenses' && !['income', 'expense'].includes(out.kind)) out.kind = 'expense';
    return out;
  }

  function serveStatic(req, res, url) {
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const filePath = path.join(PUBLIC_DIR, pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        // SPA fallback for app routes.
        return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
          if (e2) { res.writeHead(404); return res.end('Not found'); }
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
        });
      }
      const ext = path.extname(filePath);
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      if (pathname === '/sw.js') { headers['Service-Worker-Allowed'] = '/'; headers['Cache-Control'] = 'no-cache'; }
      else if (ext === '.html') headers['Cache-Control'] = 'no-cache';
      else headers['Cache-Control'] = 'public, max-age=3600';
      res.writeHead(200, headers);
      res.end(data);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'same-origin');
      res.setHeader('Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://text.pollinations.ai; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'");
      if (isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      if (url.pathname === '/health') {
        return sendJson(res, 200, { ok: true, service: 'nova-ai', version: '1.0.0', time: new Date().toISOString() });
      }
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      return serveStatic(req, res, url);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) fail(res, err.status || 500, err.status ? err.message : 'Server error.');
    }
  });
  return server;
}

module.exports = { createApp };
