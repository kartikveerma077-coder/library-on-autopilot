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

module.exports = { normaliseIdentifier, isValidIdentifier, hashPassword, verifyPassword, newSessionToken, hashToken, newId, safeEqualString, maskEmail };
