'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  normaliseIdentifier, isValidIdentifier, hashPassword, verifyPassword,
  newToken, hashToken, newId, newRoomCode,
} = require('./security');
const { LANGUAGES, LANG_CODES, createTranslator, TranslateError } = require('./translate');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_DAYS = 30;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const PRESENCE_MS = 20000;
const AVATAR_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#059669', '#0891b2', '#4f46e5', '#be185d'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function cleanText(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    identifier: user.identifier,
    mobile: user.mobile || '',
    country: user.country || '',
    language: user.language || 'hi',
    color: user.color || AVATAR_COLORS[0],
    plan: user.plan || 'free',
    historyConsent: user.historyConsent !== false,
    createdAt: user.createdAt,
  };
}

function createApp({ db, env = process.env, translator = null } = {}) {
  if (!db) throw new Error('createApp requires a db adapter');
  const translate = translator || createTranslator({ db, env });
  const isProd = env.NODE_ENV === 'production';
  const authAttempts = new Map(); // ip -> {count, resetAt}

  function sendJson(res, status, body) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'Cache-Control': 'no-store',
    });
    res.end(payload);
  }

  function fail(res, status, error) {
    sendJson(res, status, { ok: false, error });
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > 256 * 1024) {
          reject(Object.assign(new Error('Request too large.'), { status: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 }));
        }
      });
      req.on('error', reject);
    });
  }

  function parseCookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
    return out;
  }

  function sessionCookie(token, maxAgeSec) {
    const parts = [
      `vb_session=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isProd) parts.push('Secure');
    return parts.join('; ');
  }

  async function currentUser(req) {
    const token = parseCookies(req).vb_session;
    if (!token) return null;
    const session = await db.get('sessions', hashToken(token));
    if (!session || new Date(session.expiresAt).getTime() < Date.now()) return null;
    return db.get('users', session.userId);
  }

  async function startSession(res, userId) {
    const token = newToken();
    await db.put('sessions', hashToken(token), {
      userId,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    });
    res.setHeader('Set-Cookie', sessionCookie(token, SESSION_DAYS * 24 * 60 * 60));
  }

  function rateLimited(req) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0].trim();
    const now = Date.now();
    const entry = authAttempts.get(ip);
    if (!entry || entry.resetAt < now) {
      authAttempts.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
      return false;
    }
    entry.count += 1;
    return entry.count > 30;
  }

  /* ---------------- rooms ---------------- */

  async function getRoom(code) {
    const room = await db.get('rooms', String(code || '').toUpperCase());
    if (!room) return null;
    if (Date.now() - new Date(room.createdAt).getTime() > ROOM_TTL_MS) return null;
    return room;
  }

  async function roomMembers(code) {
    const all = await db.list('members');
    return all.filter((m) => m.roomCode === code);
  }

  function publicMember(member) {
    return {
      id: member.id,
      name: member.name,
      language: member.language,
      color: member.color,
      isGuest: !member.userId,
      online: Date.now() - new Date(member.lastSeenAt).getTime() < PRESENCE_MS,
      joinedAt: member.joinedAt,
    };
  }

  async function memberFromRequest(req, code) {
    const token = req.headers['x-member-token'];
    if (!token) return null;
    const members = await roomMembers(code);
    const hashed = hashToken(String(token));
    return members.find((m) => m.tokenHash === hashed) || null;
  }

  async function addMember(room, { user, name, language }) {
    const token = newToken();
    const member = {
      id: newId(),
      roomCode: room.code,
      userId: user ? user.id : null,
      name: cleanText(name || (user && user.name) || 'Guest', 60) || 'Guest',
      language: LANG_CODES.has(language) ? language : ((user && user.language) || 'hi'),
      color: (user && user.color) || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
      tokenHash: hashToken(token),
      joinedAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    };
    await db.put('members', member.id, member);
    return { member, token };
  }

  /* ---------------- routes ---------------- */

  async function handleApi(req, res, url) {
    const method = req.method;
    const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
    const route = parts.slice(1).join('/');

    if (route === 'languages' && method === 'GET') {
      return sendJson(res, 200, { ok: true, languages: LANGUAGES });
    }

    /* ----- auth ----- */
    if (route === 'auth/signup' && method === 'POST') {
      if (rateLimited(req)) return fail(res, 429, 'Too many attempts. Please wait a few minutes.');
      const body = await readBody(req);
      const name = cleanText(body.name, 60);
      const identifier = normaliseIdentifier(body.identifier);
      const password = String(body.password || '');
      if (!name) return fail(res, 400, 'Please enter your name.');
      if (!isValidIdentifier(identifier)) {
        return fail(res, 400, 'Enter a valid mobile number or email.');
      }
      if (password.length < 6) return fail(res, 400, 'Password must be at least 6 characters.');
      const users = await db.list('users');
      if (users.some((u) => u.identifier === identifier)) {
        return fail(res, 409, 'An account with this mobile/email already exists. Please sign in.');
      }
      const user = {
        id: newId(),
        name,
        identifier,
        mobile: identifier.includes('@') ? cleanText(body.mobile, 20) : identifier,
        country: cleanText(body.country, 60),
        language: LANG_CODES.has(body.language) ? body.language : 'hi',
        color: AVATAR_COLORS.includes(body.color) ? body.color : AVATAR_COLORS[0],
        plan: 'free',
        historyConsent: true,
        passwordHash: await hashPassword(password),
        createdAt: new Date().toISOString(),
      };
      await db.put('users', user.id, user);
      await startSession(res, user.id);
      return sendJson(res, 201, { ok: true, user: publicUser(user) });
    }

    if (route === 'auth/login' && method === 'POST') {
      if (rateLimited(req)) return fail(res, 429, 'Too many attempts. Please wait a few minutes.');
      const body = await readBody(req);
      const identifier = normaliseIdentifier(body.identifier);
      const password = String(body.password || '');
      const users = await db.list('users');
      const user = users.find((u) => u.identifier === identifier);
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        return fail(res, 401, 'Mobile/email or password is wrong.');
      }
      await startSession(res, user.id);
      return sendJson(res, 200, { ok: true, user: publicUser(user) });
    }

    if (route === 'auth/logout' && method === 'POST') {
      const token = parseCookies(req).vb_session;
      if (token) await db.del('sessions', hashToken(token));
      res.setHeader('Set-Cookie', sessionCookie('', 0));
      return sendJson(res, 200, { ok: true });
    }

    if (route === 'auth/me' && method === 'GET') {
      const user = await currentUser(req);
      return sendJson(res, 200, { ok: true, user: publicUser(user) });
    }

    if (route === 'profile' && method === 'PUT') {
      const user = await currentUser(req);
      if (!user) return fail(res, 401, 'Sign in required.');
      const body = await readBody(req);
      if (body.name !== undefined) user.name = cleanText(body.name, 60) || user.name;
      if (body.country !== undefined) user.country = cleanText(body.country, 60);
      if (body.mobile !== undefined) user.mobile = cleanText(body.mobile, 20);
      if (LANG_CODES.has(body.language)) user.language = body.language;
      if (AVATAR_COLORS.includes(body.color)) user.color = body.color;
      if (typeof body.historyConsent === 'boolean') user.historyConsent = body.historyConsent;
      await db.put('users', user.id, user);
      return sendJson(res, 200, { ok: true, user: publicUser(user) });
    }

    /* ----- translation ----- */
    if (route === 'translate' && method === 'POST') {
      const body = await readBody(req);
      try {
        const result = await translate.translate(
          cleanText(body.text, 1000),
          body.source || 'auto',
          Array.isArray(body.targets) ? body.targets : []
        );
        return sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        if (err instanceof TranslateError) return fail(res, 502, err.message);
        throw err;
      }
    }

    /* ----- rooms ----- */
    if (route === 'rooms' && method === 'POST') {
      const body = await readBody(req);
      const user = await currentUser(req);
      if (!user && !cleanText(body.name, 60)) {
        return fail(res, 400, 'Enter your name to start a call, or sign in.');
      }
      let code = newRoomCode();
      for (let i = 0; i < 5 && (await getRoom(code)); i += 1) code = newRoomCode();
      const room = {
        code,
        title: cleanText(body.title, 80) || 'VoiceBridge Call',
        createdBy: user ? user.id : null,
        createdAt: new Date().toISOString(),
        seq: 0,
      };
      await db.put('rooms', code, room);
      const { member, token } = await addMember(room, {
        user, name: body.name, language: body.language,
      });
      return sendJson(res, 201, {
        ok: true, code, memberId: member.id, memberToken: token,
        member: publicMember(member),
      });
    }

    const roomMatch = route.match(/^rooms\/([A-Za-z0-9]{6})(?:\/(join|state|messages|heartbeat|leave))?$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const action = roomMatch[2] || '';
      const room = await getRoom(code);
      if (!room) return fail(res, 404, 'Call code not found. Check the code and try again.');

      if (action === 'join' && method === 'POST') {
        const body = await readBody(req);
        const user = await currentUser(req);
        if (!user && !cleanText(body.name, 60)) {
          return fail(res, 400, 'Enter your name to join the call.');
        }
        const { member, token } = await addMember(room, {
          user, name: body.name, language: body.language,
        });
        const members = await roomMembers(code);
        return sendJson(res, 200, {
          ok: true, code, memberId: member.id, memberToken: token,
          member: publicMember(member),
          members: members.map(publicMember),
          room: { code: room.code, title: room.title, createdAt: room.createdAt },
        });
      }

      const member = await memberFromRequest(req, code);
      if (!member) return fail(res, 401, 'Join the call first.');

      if (action === 'heartbeat' && method === 'POST') {
        const body = await readBody(req);
        member.lastSeenAt = new Date().toISOString();
        if (LANG_CODES.has(body.language)) member.language = body.language;
        await db.put('members', member.id, member);
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'leave' && method === 'POST') {
        await db.del('members', member.id);
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'state' && method === 'GET') {
        member.lastSeenAt = new Date().toISOString();
        await db.put('members', member.id, member);
        const since = Number(url.searchParams.get('since') || 0);
        const [members, allMessages] = await Promise.all([
          roomMembers(code), db.list('messages'),
        ]);
        const messages = allMessages
          .filter((m) => m.roomCode === code && m.seq > since)
          .sort((a, b) => a.seq - b.seq)
          .slice(-100);
        return sendJson(res, 200, {
          ok: true,
          room: { code: room.code, title: room.title, createdAt: room.createdAt },
          members: members.map(publicMember),
          messages,
          seq: room.seq,
        });
      }

      if (action === 'messages' && method === 'POST') {
        const body = await readBody(req);
        const text = cleanText(body.text, 1000);
        if (!text) return fail(res, 400, 'Nothing to send.');
        const sourceLang = LANG_CODES.has(body.sourceLang) ? body.sourceLang : member.language;
        const members = await roomMembers(code);
        const targetLangs = [...new Set(members.map((m) => m.language))];
        // Client may supply translations (computed from the sender's
        // phone); the server fills any missing language itself.
        const translations = {};
        if (body.translations && typeof body.translations === 'object') {
          for (const lang of targetLangs) {
            const value = cleanText(body.translations[lang], 1200);
            if (value) translations[lang] = value;
          }
        }
        let detected = sourceLang;
        const missing = targetLangs.filter((l) => l !== sourceLang && !translations[l]);
        if (missing.length) {
          try {
            const result = await translate.translate(text, sourceLang, missing);
            Object.assign(translations, result.translations);
            detected = result.detected || detected;
          } catch {
            // Message still goes out with the original text; receivers
            // see the original and can retry translation on their side.
          }
        }
        translations[sourceLang] = text;
        room.seq += 1;
        await db.put('rooms', code, room);
        const message = {
          id: newId(),
          roomCode: code,
          seq: room.seq,
          memberId: member.id,
          memberName: member.name,
          kind: body.kind === 'text' ? 'text' : 'voice',
          sourceLang: detected,
          original: text,
          translations,
          createdAt: new Date().toISOString(),
        };
        await db.put('messages', message.id, message);
        member.lastSeenAt = new Date().toISOString();
        await db.put('members', member.id, member);
        return sendJson(res, 201, { ok: true, message });
      }
    }

    /* ----- contacts ----- */
    if (route === 'contacts' && method === 'GET') {
      const user = await currentUser(req);
      if (!user) return fail(res, 401, 'Sign in required.');
      const all = await db.list('contacts');
      const contacts = all
        .filter((c) => c.userId === user.id)
        .sort((a, b) => Number(b.favourite) - Number(a.favourite)
          || a.name.localeCompare(b.name));
      return sendJson(res, 200, { ok: true, contacts });
    }

    if (route === 'contacts' && method === 'POST') {
      const user = await currentUser(req);
      if (!user) return fail(res, 401, 'Sign in required.');
      const body = await readBody(req);
      const name = cleanText(body.name, 60);
      if (!name) return fail(res, 400, 'Enter the contact name.');
      const contact = {
        id: newId(),
        userId: user.id,
        name,
        mobile: cleanText(body.mobile, 20),
        language: LANG_CODES.has(body.language) ? body.language : 'en',
        favourite: Boolean(body.favourite),
        createdAt: new Date().toISOString(),
      };
      await db.put('contacts', contact.id, contact);
      return sendJson(res, 201, { ok: true, contact });
    }

    const contactMatch = route.match(/^contacts\/([\w-]+)$/);
    if (contactMatch && (method === 'PUT' || method === 'DELETE')) {
      const user = await currentUser(req);
      if (!user) return fail(res, 401, 'Sign in required.');
      const contact = await db.get('contacts', contactMatch[1]);
      if (!contact || contact.userId !== user.id) return fail(res, 404, 'Contact not found.');
      if (method === 'DELETE') {
        await db.del('contacts', contact.id);
        return sendJson(res, 200, { ok: true });
      }
      const body = await readBody(req);
      if (body.name !== undefined) contact.name = cleanText(body.name, 60) || contact.name;
      if (body.mobile !== undefined) contact.mobile = cleanText(body.mobile, 20);
      if (LANG_CODES.has(body.language)) contact.language = body.language;
      if (typeof body.favourite === 'boolean') contact.favourite = body.favourite;
      await db.put('contacts', contact.id, contact);
      return sendJson(res, 200, { ok: true, contact });
    }

    /* ----- history (consent-gated) ----- */
    if (route === 'history' && method === 'GET') {
      const user = await currentUser(req);
      if (!user) return fail(res, 401, 'Sign in required.');
      const all = await db.list('history');
      const history = all
        .filter((h) => h.userId === user.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 100);
      return sendJson(res, 200, { ok: true, history, consent: user.historyConsent !== false });
    }

    if (route === 'history' && method === 'POST') {
      const user = await currentUser(req);
      if (!user) return fail(res, 401, 'Sign in required.');
      if (user.historyConsent === false) {
        return sendJson(res, 200, { ok: true, saved: false, reason: 'consent-off' });
      }
      const body = await readBody(req);
      const entry = {
        id: newId(),
        userId: user.id,
        title: cleanText(body.title, 120) || 'Translated call',
        roomCode: cleanText(body.roomCode, 12),
        participants: Array.isArray(body.participants)
          ? body.participants.slice(0, 20).map((p) => cleanText(p, 60)) : [],
        transcript: Array.isArray(body.transcript)
          ? body.transcript.slice(0, 300).map((line) => ({
            name: cleanText(line && line.name, 60),
            original: cleanText(line && line.original, 1000),
            translated: cleanText(line && line.translated, 1200),
            sourceLang: cleanText(line && line.sourceLang, 5),
            at: cleanText(line && line.at, 40),
          })) : [],
        createdAt: new Date().toISOString(),
      };
      await db.put('history', entry.id, entry);
      return sendJson(res, 201, { ok: true, saved: true, entry });
    }

    const historyMatch = route.match(/^history\/([\w-]+)$/);
    if (historyMatch && method === 'DELETE') {
      const user = await currentUser(req);
      if (!user) return fail(res, 401, 'Sign in required.');
      if (historyMatch[1] === 'all') {
        const all = await db.list('history');
        await Promise.all(all.filter((h) => h.userId === user.id)
          .map((h) => db.del('history', h.id)));
        return sendJson(res, 200, { ok: true });
      }
      const entry = await db.get('history', historyMatch[1]);
      if (!entry || entry.userId !== user.id) return fail(res, 404, 'History entry not found.');
      await db.del('history', entry.id);
      return sendJson(res, 200, { ok: true });
    }

    /* ----- feedback ----- */
    if (route === 'feedback' && method === 'POST') {
      const body = await readBody(req);
      const rating = body.rating === 'up' ? 'up' : body.rating === 'down' ? 'down' : null;
      if (!rating) return fail(res, 400, 'Rating must be up or down.');
      const user = await currentUser(req);
      const entry = {
        id: newId(),
        userId: user ? user.id : null,
        messageId: cleanText(body.messageId, 80),
        original: cleanText(body.original, 500),
        translated: cleanText(body.translated, 600),
        sourceLang: cleanText(body.sourceLang, 5),
        targetLang: cleanText(body.targetLang, 5),
        rating,
        createdAt: new Date().toISOString(),
      };
      await db.put('feedback', entry.id, entry);
      return sendJson(res, 201, { ok: true });
    }

    /* ----- plans / integrations (honest status) ----- */
    if (route === 'plans' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        paymentsLive: false,
        plans: [
          { id: 'free', name: 'Free', price: '₹0', features: ['Translated call rooms', 'All 19 languages', 'Standard AI voices', 'Face-to-face mode'] },
          { id: 'premium', name: 'Premium', price: 'Coming soon', features: ['More calling minutes', 'Better voice quality', 'Faster translation', 'Priority support'] },
          { id: 'business', name: 'Business', price: 'Coming soon', features: ['Higher calling limits', 'Group translation', 'Business features', 'Priority support'] },
        ],
        note: 'Payments are not live yet — nothing is charged. Free plan features work now.',
      });
    }

    if (route === 'integrations' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        integrations: [
          { id: 'otp', name: 'Mobile OTP login', live: false, note: 'Needs an SMS provider (e.g. MSG91/Twilio) account and credentials. Mobile/email + password login works now.' },
          { id: 'google', name: 'Google login', live: false, note: 'Needs a Google OAuth client ID/secret configured by the app owner.' },
          { id: 'payments', name: 'Premium payments', live: false, note: 'Needs a payment provider (e.g. Razorpay) account and credentials. No fake checkout is shown.' },
          { id: 'cellular', name: 'Cellular phone calls', live: false, note: 'Phones do not allow apps to translate normal SIM calls. VoiceBridge uses in-app internet call rooms instead.' },
        ],
      });
    }

    return fail(res, 404, 'Not found.');
  }

  function serveStatic(req, res, url) {
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const filePath = path.normalize(path.join(PUBLIC_DIR, pathname));
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403); return res.end('Forbidden');
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        // SPA fallback for app routes like /join/ABC123
        return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, html) => {
          if (err2) { res.writeHead(404); return res.end('Not found'); }
          res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
          res.end(html);
        });
      }
      const ext = path.extname(filePath);
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      if (pathname === '/sw.js') {
        headers['Cache-Control'] = 'no-cache';
        headers['Service-Worker-Allowed'] = '/';
      } else if (ext === '.html' || ext === '.webmanifest') {
        headers['Cache-Control'] = 'no-cache';
      } else {
        headers['Cache-Control'] = 'public, max-age=3600';
      }
      res.writeHead(200, headers);
      res.end(data);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Referrer-Policy', 'same-origin');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        + "img-src 'self' data:; connect-src 'self' https://api.mymemory.translated.net; "
        + "media-src 'self' blob:; worker-src 'self'; manifest-src 'self'; "
        + "frame-ancestors 'self'; base-uri 'self'"
      );
      if (isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

      if (url.pathname === '/health') {
        return sendJson(res, 200, {
          ok: true, service: 'voicebridge-ai', time: new Date().toISOString(),
        });
      }
      if (url.pathname.startsWith('/api/')) {
        return await handleApi(req, res, url);
      }
      if (req.method !== 'GET') {
        res.writeHead(405); return res.end('Method not allowed');
      }
      return serveStatic(req, res, url);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) fail(res, err.status || 500, err.status ? err.message : 'Something went wrong.');
      return undefined;
    }
  });

  return server;
}

module.exports = { createApp, AVATAR_COLORS };
