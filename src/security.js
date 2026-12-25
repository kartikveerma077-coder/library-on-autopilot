'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

// Normalise a mobile number or email into one unique identifier.
// Emails are lower-cased; phone numbers are reduced to digits (with a
// leading country code kept), so "+91 98765-43210" and "919876543210" match.
function normaliseIdentifier(raw) {
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  if (value.includes('@')) return value.toLowerCase();
  let digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  // Canonicalise Indian numbers so +91XXXXXXXXXX and XXXXXXXXXX match.
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  return digits;
}

function isValidIdentifier(id) {
  if (!id) return false;
  if (id.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id) && id.length <= 254;
  return /^\d{10,15}$/.test(id);
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return ['scrypt', 16384, 8, 1, salt.toString('base64'), Buffer.from(derived).toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  try {
    const [scheme, n, r, p, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64');
    const derived = Buffer.from(await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(n), r: Number(r), p: Number(p),
    }));
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function newSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// Only the hash of a session token is ever stored in the database.
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// Constant-time string comparison (for the admin setup code).
function safeEqualString(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const hb = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// a***@example.com — never expose a full owner email/Gmail address.
function maskEmail(email) {
  const value = String(email || '').trim().toLowerCase();
  const at = value.indexOf('@');
  if (at < 1) return '';
  return `${value[0]}***@${value.slice(at + 1)}`;
}

function newId() {
  return crypto.randomUUID();
}


/* ---------------- TOTP (RFC 6238) + recovery codes, no deps ---------------- */
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buffer) {
  let bits = 0; let value = 0; let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(secret) {
  const clean = String(secret || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0; let value = 0; const bytes = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(ch); bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(bytes);
}
function generateTotpSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}
function totpCode(secret, timestampMs = Date.now(), { digits = 6, period = 30 } = {}) {
  const counter = Math.floor(timestampMs / 1000 / period);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16)
    | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(binary % (10 ** digits)).padStart(digits, '0');
}
function verifyTotp(secret, code, { window = 1, timestampMs = Date.now() } = {}) {
  const candidate = String(code || '').replace(/\s/g, '');
  if (!secret || !/^\d{6}$/.test(candidate)) return false;
  for (let i = -window; i <= window; i += 1) {
    const expected = totpCode(secret, timestampMs + i * 30000);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(candidate))) return true;
  }
  return false;
}
function otpauthUri({ secret, account = 'admin', issuer = 'Library On Autopilot' } = {}) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret, issuer, algorithm: 'SHA1', digits: '6', period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
function generateRecoveryCodes(count = 8) {
  return Array.from({ length: count }, () => {
    const raw = base32Encode(crypto.randomBytes(5)).slice(0, 8);
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  });
}
function hashRecoveryCode(code) {
  const normalised = String(code || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  return crypto.createHash('sha256').update(normalised).digest('hex');
}
// Returns the index of the matching stored hash (so the caller can consume
// that one-time code), or -1.
function findRecoveryCodeIndex(code, hashes) {
  if (!code || !Array.isArray(hashes)) return -1;
  const candidate = Buffer.from(hashRecoveryCode(code), 'hex');
  for (let i = 0; i < hashes.length; i += 1) {
    try {
      const stored = Buffer.from(String(hashes[i]), 'hex');
      if (stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate)) return i;
    } catch { /* skip malformed hash */ }
  }
  return -1;
}
function verifyRecoveryCode(code, hashes) {
  return findRecoveryCodeIndex(code, hashes) >= 0;
}
// Mask an identifier for audit/login logs: a***@example.com / ******3210.
function maskIdentifier(identifier) {
  const value = String(identifier || '').trim();
  if (!value) return '';
  if (value.includes('@')) return maskEmail(value);
  const digits = value.replace(/\D/g, '');
  if (digits.length >= 4) return `${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
  return '***';
}
module.exports = { normaliseIdentifier, isValidIdentifier, hashPassword, verifyPassword, newSessionToken, hashToken, newId, safeEqualString, maskEmail, maskIdentifier, generateTotpSecret, totpCode, verifyTotp, otpauthUri, generateRecoveryCodes, hashRecoveryCode, findRecoveryCodeIndex, verifyRecoveryCode };
