import crypto from 'node:crypto';
import { config } from '../config.js';

/* ---------- passwords (scrypt) ---------- */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(password, stored) {
  if (!stored || typeof password !== 'string') return false;
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

/* ---------- sessions (opaque id stored server-side) ---------- */
const SESSION_HOURS = 12;
export function createSession(db) {
  const id = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  const expires = Date.now() + SESSION_HOURS * 3600e3;
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  db.prepare('INSERT INTO sessions (id, csrf, expires) VALUES (?, ?, ?)').run(id, csrf, expires);
  return { id, csrf, expires };
}
export function getSession(db, req) {
  const id = parseCookies(req.headers.cookie || '').apricot_admin;
  if (!id) return null;
  const s = db.prepare('SELECT id, csrf, expires FROM sessions WHERE id = ?').get(id);
  if (!s || s.expires < Date.now()) return null;
  return s;
}
export function destroySession(db, id) { db.prepare('DELETE FROM sessions WHERE id = ?').run(id); }
export function sessionCookie(id, maxAgeSec) {
  return [`apricot_admin=${id}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`, config.https ? 'Secure' : '']
    .filter(Boolean).join('; ');
}
export function parseCookies(header) {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/* ---------- rate limiting (fixed window, in memory) ---------- */
const buckets = new Map();
export function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) { b = { count: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.count++;
  if (buckets.size > 5000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
  return b.count <= limit;
}
export function resetRateLimits() { buckets.clear(); }

export function clientIp(req) {
  if (config.trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return String(fwd).split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

/* ---------- request body ---------- */
export function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    if (!type.startsWith('application/json')) return reject(httpError(415, 'unsupported_media_type'));
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(httpError(413, 'payload_too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(httpError(400, 'invalid_json')); }
    });
    req.on('error', reject);
  });
}

/** Reads a binary body up to `limit` bytes (used for photo uploads). */
export function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length'] || 0);
    if (len > limit) { reject(httpError(413, 'payload_too_large')); req.resume(); return; }
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(httpError(413, 'payload_too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function httpError(status, code, details) {
  const e = new Error(code); e.status = status; e.code = code; if (details) e.details = details; return e;
}

/* ---------- headers ---------- */
export function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join('; '));
  if (config.https) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

/** Mutating admin requests must come from our own origin and carry the session's CSRF token. */
export function checkCsrf(req, session) {
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    try { if (new URL(origin).host !== host) return false; } catch { return false; }
  }
  const token = req.headers['x-csrf-token'];
  if (typeof token !== 'string' || token.length !== session.csrf.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(session.csrf));
}
