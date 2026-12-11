import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { config } from './config.js';
import { getSetting, loadAllergens } from './db.js';
import {
  readJson, readRaw, httpError, securityHeaders, rateLimit, clientIp, verifyPassword,
  createSession, getSession, destroySession, sessionCookie, checkCsrf
} from './lib/security.js';
import { availability, validateReservation, pragueNow, addDays, isValidDate } from './lib/booking.js';
import { notifyReservation } from './lib/notify.js';
import { sendGuestEmail } from './lib/mail.js';
import { mondayOf, getWeek, validateLunchItems, saveDay, copyWeek, isWeekend } from './lib/lunch.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.webm': 'video/webm'
};
const PAGES = { '/': 'index.html', '/menu': 'menu.html', '/cancel': 'cancel.html', '/admin': 'admin/index.html' };
const ACTIVE = ['pending', 'confirmed'];
const IMAGE_TYPES = [ // magic bytes → extension
  ['webp', (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
  ['jpg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['png', (b) => b.length > 8 && b.toString('hex', 0, 8) === '89504e470d0a1a0a']
];
const safeEq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && a.length > 0
  && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const STATUSES = ['pending', 'confirmed', 'cancelled', 'seated', 'no_show'];

export function createApp({ db, now = () => new Date(), notify = notifyReservation, mail = sendGuestEmail, uploadsDir = config.uploadsDir }) {
  const allergens = loadAllergens();
  const sendMail = (kind, r) => { if (r.email) Promise.resolve(mail(kind, r)).catch(() => {}); };
  let seedPhotos = null; // id → photo from the seed file, to restore after an upload is removed
  const seedPhoto = (id) => {
    if (!seedPhotos) {
      seedPhotos = {};
      for (const c of JSON.parse(fs.readFileSync(config.seedFile, 'utf8')).categories) for (const i of c.items) seedPhotos[i.id] = i.photo || '';
    }
    return seedPhotos[id] || '';
  };
  const removeUpload = (photo) => {
    if (!photo || !photo.startsWith('/uploads/')) return;
    const f = path.join(uploadsDir, path.basename(photo));
    fs.promises.unlink(f).catch(() => {});
  };
  const rowToItem = (r) => ({
    id: r.id, category: r.category_id, name: JSON.parse(r.name), desc: JSON.parse(r.description), price: r.price,
    weight: r.weight, tags: JSON.parse(r.tags), allergens: JSON.parse(r.allergens), photo: r.photo, available: !!r.available,
    variants: JSON.parse(r.variants || '[]')
  });
  function menu({ includeHidden = false } = {}) {
    const cats = db.prepare('SELECT * FROM categories ORDER BY position').all();
    const items = db.prepare(`SELECT * FROM items ${includeHidden ? '' : 'WHERE available = 1'} ORDER BY position`).all().map(rowToItem);
    return {
      currency: 'Kč', allergens,
      categories: cats.map((c) => ({ id: c.id, group: c.grp || 'food', name: JSON.parse(c.name), items: items.filter((i) => i.category === c.id) }))
        .filter((c) => includeHidden || c.items.length)
    };
  }

  const routes = [];
  const route = (method, pattern, handler, opts = {}) => {
    const keys = []; const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, ...opts });
  };

  /* ---------- public API ---------- */
  route('GET', '/api/health', () => ({ ok: true }));
  route('GET', '/api/info', () => ({ restaurant: config.restaurant, booking: {
    maxGuests: config.booking.maxGuestsOnline, daysAhead: config.booking.daysAhead, today: pragueNow(now()).date } }));
  route('GET', '/api/menu', () => menu());
  route('GET', '/api/availability', ({ url }) => {
    const date = url.searchParams.get('date') || '';
    const guests = Math.min(Math.max(Number.parseInt(url.searchParams.get('guests') || '2', 10) || 2, 1), config.booking.maxGuestsOnline);
    if (!isValidDate(date)) throw httpError(400, 'invalid_date');
    return { date, guests, slots: availability(db, date, guests, now()) };
  });
  route('POST', '/api/reservations', async ({ req, ip }) => {
    if (!rateLimit(`res:${ip}`, 5, 10 * 60e3)) throw httpError(429, 'too_many_requests');
    const body = await readJson(req);
    if (body.website) return { status: 201, body: { ok: true, code: 'OK' } }; // honeypot: pretend success
    const { value, errors } = validateReservation(body, db, now());
    if (errors) throw httpError(422, 'validation_failed', errors);
    const code = crypto.randomBytes(4).toString('hex').toUpperCase();
    const token = crypto.randomBytes(18).toString('base64url');
    const info = db.prepare(`INSERT INTO reservations (code, date, time, guests, name, phone, email, note, lang, cancel_token)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(code, value.date, value.time, value.guests, value.name, value.phone, value.email, value.note, value.lang, token);
    const r = { id: Number(info.lastInsertRowid), code, ...value, status: 'pending', cancel_token: token };
    Promise.resolve(notify(r)).catch(() => {});
    sendMail('received', r);
    return { status: 201, body: { ok: true, code, date: r.date, time: r.time, guests: r.guests, status: r.status } };
  });

  // Guest self-service from the link in the email: look up, then cancel.
  const findOwn = (code, token) => {
    const r = typeof code === 'string' && /^[0-9A-F]{8}$/.test(code) ? db.prepare('SELECT * FROM reservations WHERE code = ?').get(code) : null;
    if (!r || !safeEq(String(token || ''), r.cancel_token)) throw httpError(404, 'not_found');
    return r;
  };
  const isPast = (r) => { const p = pragueNow(now()); return r.date < p.date || (r.date === p.date && r.time <= `${String(Math.floor(p.minutes / 60)).padStart(2, '0')}:${String(p.minutes % 60).padStart(2, '0')}`); };
  const guestView = (r) => ({ code: r.code, date: r.date, time: r.time, guests: r.guests, name: r.name, status: r.status, lang: r.lang,
    canCancel: ACTIVE.includes(r.status) && !isPast(r) });
  route('GET', '/api/reservations/manage', ({ url, ip }) => {
    if (!rateLimit(`manage:${ip}`, 30, 10 * 60e3)) throw httpError(429, 'too_many_requests');
    return guestView(findOwn(url.searchParams.get('code'), url.searchParams.get('t')));
  });
  route('POST', '/api/reservations/cancel', async ({ req, ip }) => {
    if (!rateLimit(`manage:${ip}`, 30, 10 * 60e3)) throw httpError(429, 'too_many_requests');
    const body = await readJson(req, 1024);
    const r = findOwn(body.code, body.token);
    if (r.status === 'cancelled') return guestView(r);
    if (!guestView(r).canCancel) throw httpError(409, 'cannot_cancel');
    db.prepare(`UPDATE reservations SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`).run(r.id);
    const updated = { ...r, status: 'cancelled' };
    Promise.resolve(notify({ ...updated, event: 'cancelled' })).catch(() => {});
    sendMail('cancelled', updated);
    return guestView(updated);
  });

  // Business lunch: Mon–Fri of the current week (on weekends: next week).
  route('GET', '/api/lunch', () => {
    const today = pragueNow(now()).date;
    const monday = mondayOf(isWeekend(today) ? addDays(today, 2) : today);
    return { today, monday, days: getWeek(db, monday) };
  });

  /* ---------- admin API ---------- */
  route('POST', '/api/admin/login', async ({ req, ip, res }) => {
    if (!rateLimit(`login:${ip}`, 8, 15 * 60e3)) throw httpError(429, 'too_many_requests');
    const { password } = await readJson(req, 2048);
    const ok = verifyPassword(String(password || ''), getSetting(db, 'admin_hash'));
    if (!ok) throw httpError(401, 'invalid_password');
    const s = createSession(db);
    res.setHeader('Set-Cookie', sessionCookie(s.id, Math.floor((s.expires - Date.now()) / 1000)));
    return { ok: true, csrf: s.csrf };
  });
  route('POST', '/api/admin/logout', ({ session, res }) => {
    destroySession(db, session.id);
    res.setHeader('Set-Cookie', sessionCookie('', 0));
    return { ok: true };
  }, { admin: true });
  route('GET', '/api/admin/me', ({ req }) => { // public on purpose: tells the panel whether to show the login form
    const s = getSession(db, req);
    return s ? { ok: true, csrf: s.csrf } : { ok: false };
  });
  route('GET', '/api/admin/reservations', ({ url }) => {
    const today = pragueNow(now()).date;
    const from = isValidDate(url.searchParams.get('from')) ? url.searchParams.get('from') : today;
    const to = isValidDate(url.searchParams.get('to')) ? url.searchParams.get('to') : addDays(from, 30);
    const status = url.searchParams.get('status');
    const rows = STATUSES.includes(status)
      ? db.prepare('SELECT * FROM reservations WHERE date BETWEEN ? AND ? AND status = ? ORDER BY date, time').all(from, to, status)
      : db.prepare('SELECT * FROM reservations WHERE date BETWEEN ? AND ? ORDER BY date, time').all(from, to);
    const counts = db.prepare(`SELECT status, COUNT(*) AS n, SUM(guests) AS g FROM reservations WHERE date BETWEEN ? AND ? GROUP BY status`).all(from, to);
    return { from, to, reservations: rows, counts };
  }, { admin: true });
  route('PATCH', '/api/admin/reservations/:id', async ({ req, params }) => {
    const { status } = await readJson(req, 1024);
    if (!STATUSES.includes(status)) throw httpError(422, 'invalid_status');
    const before = db.prepare('SELECT status FROM reservations WHERE id = ?').get(Number(params.id));
    if (!before) throw httpError(404, 'not_found');
    db.prepare(`UPDATE reservations SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, Number(params.id));
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(params.id));
    if (before.status !== status && (status === 'confirmed' || status === 'cancelled')) sendMail(status, row);
    return row;
  }, { admin: true });
  route('GET', '/api/admin/menu', () => menu({ includeHidden: true }), { admin: true });
  route('PATCH', '/api/admin/menu/items/:id', async ({ req, params }) => {
    const body = await readJson(req, 8192);
    const row = db.prepare('SELECT * FROM items WHERE id = ?').get(params.id);
    if (!row) throw httpError(404, 'not_found');
    const item = rowToItem(row);
    const errors = {};
    if (body.price !== undefined) {
      const p = Number(body.price);
      if (!Number.isInteger(p) || p < 0 || p > 100000) errors.price = 'invalid'; else item.price = p;
    }
    if (body.variants !== undefined) { // list of prices, one per existing size
      const ps = Array.isArray(body.variants) ? body.variants.map(Number) : null;
      if (!ps || ps.length !== item.variants.length || ps.some((p) => !Number.isInteger(p) || p < 0 || p > 100000)) errors.variants = 'invalid';
      else { item.variants = item.variants.map((v, i) => ({ ...v, price: ps[i] })); item.price = Math.min(...ps); }
    }
    if (body.available !== undefined) item.available = !!body.available;
    if (body.weight !== undefined) item.weight = String(body.weight).slice(0, 20);
    for (const field of ['name', 'desc']) {
      if (body[field] !== undefined) {
        if (typeof body[field] !== 'object' || body[field] === null) { errors[field] = 'invalid'; continue; }
        for (const l of ['cs', 'en', 'ru']) if (typeof body[field][l] === 'string') item[field][l] = body[field][l].trim().slice(0, field === 'name' ? 100 : 600);
        if (field === 'name' && !item.name.cs) errors.name = 'required';
      }
    }
    if (body.tags !== undefined) {
      const allowed = ['vegetarian', 'vegan', 'gluten_free', 'spicy', 'recommended', 'signature', 'new'];
      if (!Array.isArray(body.tags)) errors.tags = 'invalid'; else item.tags = [...new Set(body.tags.filter((t) => allowed.includes(t)))];
    }
    if (Object.keys(errors).length) throw httpError(422, 'validation_failed', errors);
    db.prepare(`UPDATE items SET price = ?, available = ?, weight = ?, name = ?, description = ?, tags = ?, variants = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(item.price, item.available ? 1 : 0, item.weight, JSON.stringify(item.name), JSON.stringify(item.desc), JSON.stringify(item.tags), JSON.stringify(item.variants), item.id);
    return rowToItem(db.prepare('SELECT * FROM items WHERE id = ?').get(item.id));
  }, { admin: true });

  route('POST', '/api/admin/menu/items/:id/photo', async ({ req, params }) => {
    const row = db.prepare('SELECT id, photo FROM items WHERE id = ?').get(params.id);
    if (!row) throw httpError(404, 'not_found');
    if (!/^image\/(webp|jpeg|png)$/.test(req.headers['content-type'] || '')) throw httpError(415, 'unsupported_media_type');
    const buf = await readRaw(req, 6 * 1024 * 1024);
    const type = IMAGE_TYPES.find(([, test]) => test(buf));
    if (!type) throw httpError(422, 'not_an_image');
    await fs.promises.mkdir(uploadsDir, { recursive: true });
    const file = `${row.id.replace(/[^a-z0-9-]/gi, '').slice(0, 60) || 'item'}-${Date.now().toString(36)}.${type[0]}`;
    await fs.promises.writeFile(path.join(uploadsDir, file), buf, { flag: 'wx' });
    db.prepare(`UPDATE items SET photo = ?, updated_at = datetime('now') WHERE id = ?`).run('/uploads/' + file, row.id);
    removeUpload(row.photo);
    return rowToItem(db.prepare('SELECT * FROM items WHERE id = ?').get(row.id));
  }, { admin: true });
  route('DELETE', '/api/admin/menu/items/:id/photo', ({ params }) => { // back to the original photo
    const row = db.prepare('SELECT id, photo FROM items WHERE id = ?').get(params.id);
    if (!row) throw httpError(404, 'not_found');
    db.prepare(`UPDATE items SET photo = ?, updated_at = datetime('now') WHERE id = ?`).run(seedPhoto(row.id), row.id);
    removeUpload(row.photo);
    return rowToItem(db.prepare('SELECT * FROM items WHERE id = ?').get(row.id));
  }, { admin: true });

  route('GET', '/api/admin/lunch', ({ url }) => {
    const w = url.searchParams.get('week');
    const monday = mondayOf(isValidDate(w) ? w : pragueNow(now()).date);
    return { today: pragueNow(now()).date, monday, days: getWeek(db, monday) };
  }, { admin: true });
  route('PUT', '/api/admin/lunch/:date', async ({ req, params }) => {
    if (!isValidDate(params.date)) throw httpError(400, 'invalid_date');
    const { value, errors } = validateLunchItems((await readJson(req, 32 * 1024)).items);
    if (errors) throw httpError(422, 'validation_failed', errors);
    saveDay(db, params.date, value);
    return { date: params.date, items: value };
  }, { admin: true });
  route('POST', '/api/admin/lunch/copy', async ({ req }) => {
    const { from, to } = await readJson(req, 1024);
    if (!isValidDate(from) || !isValidDate(to)) throw httpError(400, 'invalid_date');
    const days = copyWeek(db, mondayOf(from), mondayOf(to));
    return { copied: days, days: getWeek(db, mondayOf(to)) };
  }, { admin: true });

  /* ---------- static files ---------- */
  function serveStatic(req, res, pathname, status = 200) {
    let base = config.publicDir;
    let rel = PAGES[pathname.replace(/\/$/, '') || '/'];
    if (!rel) {
      try { rel = decodeURIComponent(pathname).replace(/^\/+/, ''); } catch { return false; }
      if (rel.startsWith('uploads/')) { base = path.resolve(uploadsDir); rel = rel.slice(8); if (!/^[\w.-]+\.(webp|jpg|png)$/.test(rel)) return false; }
    }
    const file = path.normalize(path.join(base, rel));
    if (!file.startsWith(base + path.sep)) return false;
    let stat; try { stat = fs.statSync(file); } catch { return false; }
    if (!stat.isFile()) return false;
    const ext = path.extname(file).toLowerCase();
    const etag = `"${stat.size.toString(36)}-${stat.mtimeMs.toString(36)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', ext === '.html' ? 'no-cache' : (base !== config.publicDir ? 'public, max-age=31536000, immutable' : rel.startsWith('img/') ? 'public, max-age=604800' : 'public, max-age=3600'));
    if (status === 200 && req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return true; }
    const compressible = /^(text\/|application\/(json|xml|manifest)|image\/svg)/.test(MIME[ext] || '');
    if (compressible && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding');
      res.writeHead(status);
      if (req.method === 'HEAD') return res.end(), true;
      fs.createReadStream(file).pipe(zlib.createGzip()).pipe(res);
    } else {
      res.setHeader('Accept-Ranges', 'bytes');
      // byte ranges: Safari will not play a video without them
      const m = status === 200 && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (m && (m[1] || m[2])) {
        let start = m[1] ? Number(m[1]) : Math.max(0, stat.size - Number(m[2]));
        let end = m[1] && m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        if (start > end || start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return true; }
        res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
        if (req.method === 'HEAD') return res.end(), true;
        fs.createReadStream(file, { start, end }).pipe(res);
        return true;
      }
      res.setHeader('Content-Length', stat.size); res.writeHead(status);
      if (req.method === 'HEAD') return res.end(), true;
      fs.createReadStream(file).pipe(res);
    }
    return true;
  }

  function sendJson(res, status, body) {
    const data = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(data) });
    res.end(data);
  }

  return async function handler(req, res) {
    securityHeaders(res);
    const url = new URL(req.url, 'http://localhost');
    const ip = clientIp(req);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (!rateLimit(`api:${ip}`, 300, 60e3)) throw httpError(429, 'too_many_requests');
        const match = routes.map((r) => ({ r, m: r.re.exec(url.pathname) })).filter((x) => x.m);
        if (!match.length) throw httpError(404, 'not_found');
        const hit = match.find((x) => x.r.method === req.method);
        if (!hit) { res.setHeader('Allow', match.map((x) => x.r.method).join(', ')); throw httpError(405, 'method_not_allowed'); }
        const params = Object.fromEntries(hit.r.keys.map((k, i) => [k, decodeURIComponent(hit.m[i + 1])]));
        let session = null;
        if (hit.r.admin) {
          session = getSession(db, req);
          if (!session) throw httpError(401, 'unauthorized');
          if (req.method !== 'GET' && !checkCsrf(req, session)) throw httpError(403, 'csrf');
        }
        const out = await hit.r.handler({ req, res, url, params, ip, session });
        if (out && out.status && out.body) return sendJson(res, out.status, out.body);
        return sendJson(res, 200, out);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, 'method_not_allowed');
      if (serveStatic(req, res, url.pathname)) return;
      if (serveStatic(req, res, '/404.html', 404)) return;
      res.statusCode = 404;
      res.end('Not found');
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      if (res.headersSent) return res.end();
      if (url.pathname.startsWith('/api/')) return sendJson(res, status, { error: err.code || 'server_error', details: err.details });
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(String(status));
    }
  };
}
