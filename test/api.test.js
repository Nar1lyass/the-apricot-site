import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDb, seedMenu, setSetting } from '../server/db.js';
import { hashPassword, resetRateLimits } from '../server/lib/security.js';
import { createApp } from '../server/app.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { composeGuestEmail, buildMime } from '../server/lib/mail.js';
import { sendDueReminders } from '../server/lib/reminders.js';

// Fixed clock: Wednesday 2026-12-09 12:00 in Prague (11:00 UTC).
const NOW = new Date('2026-12-09T11:00:00Z');
const notified = [];
const mails = [];
const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apricot-up-'));
let server, base, db;

before(async () => {
  db = openDb(':memory:');
  seedMenu(db);
  setSetting(db, 'admin_hash', hashPassword('correct horse'));
  server = http.createServer(createApp({ db, now: () => NOW, notify: (r) => { notified.push(r); }, mail: (kind, r) => { mails.push({ kind, r }); }, uploadsDir }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); db.close(); fs.rmSync(uploadsDir, { recursive: true, force: true }); });
beforeEach(() => resetRateLimits());

const req = async (path, { method = 'GET', body, cookie, csrf, headers = {} } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
};
const booking = (over = {}) => ({ date: '2026-12-12', time: '19:00', guests: 2, name: 'Jana Nováková', phone: '+420 777 123 456', lang: 'cs', ...over });
async function login() {
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) });
  const data = await res.json();
  return { cookie: res.headers.get('set-cookie').split(';')[0], csrf: data.csrf };
}

test('health and security headers', async () => {
  const r = await req('/api/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('menu: food and drinks in three languages, hidden items excluded', async () => {
  const r = await req('/api/menu');
  assert.equal(r.status, 200);
  assert.equal(r.json.categories.filter((c) => c.group === 'food').length, 15);
  assert.equal(r.json.categories.filter((c) => c.group === 'drinks').length, 7);
  const wine = r.json.categories.flatMap((c) => c.items).find((i) => i.id === 'saperavi');
  assert.deepEqual(wine.variants.map((v) => v.price), [135, 650]);
  assert.equal(wine.variants[1].size.ru, 'бутылка 0,75 л');
  const items = r.json.categories.flatMap((c) => c.items);
  assert.ok(items.length >= 145);
  for (const i of items) {
    for (const l of ['cs', 'en', 'ru']) assert.ok(i.name[l], `${i.id} has a ${l} name`);
    assert.ok(Number.isInteger(i.price) && i.price > 0);
  }
  assert.ok(r.json.allergens['1'].ru);
});

test('availability: slots every 15 minutes, today respects lead time', async () => {
  const r = await req('/api/availability?date=2026-12-12&guests=2');
  assert.equal(r.status, 200);
  assert.equal(r.json.slots[0].time, '11:00');
  assert.equal(r.json.slots.at(-1).time, '21:00');
  assert.ok(r.json.slots.every((s) => s.available));
  const today = await req('/api/availability?date=2026-12-09&guests=2');
  const s = Object.fromEntries(today.json.slots.map((x) => [x.time, x.available]));
  assert.equal(s['12:30'], false); // within 60 min of 12:00
  assert.equal(s['13:00'], true);
  assert.equal((await req('/api/availability?date=nope')).status, 400);
});

test('reservation: created, notified, then visible to admin', async () => {
  const r = await req('/api/reservations', { method: 'POST', body: booking({ note: 'Narozeniny' }) });
  assert.equal(r.status, 201);
  assert.match(r.json.code, /^[0-9A-F]{8}$/);
  assert.equal(r.json.status, 'pending');
  assert.equal(notified.at(-1).code, r.json.code);
  const { cookie } = await login();
  const list = await req('/api/admin/reservations?from=2026-12-12&to=2026-12-12', { cookie });
  assert.equal(list.status, 200);
  assert.ok(list.json.reservations.some((x) => x.code === r.json.code && x.note === 'Narozeniny'));
});

test('reservation: validation errors are specific', async () => {
  const r = await req('/api/reservations', { method: 'POST', body: { date: '2026-12-12', time: '10:00', guests: 40, name: '', phone: 'abc', email: 'x@' } });
  assert.equal(r.status, 422);
  assert.deepEqual(r.json.details, { time: 'invalid', guests: 'too_many', name: 'required', phone: 'invalid', email: 'invalid' });
  const far = await req('/api/reservations', { method: 'POST', body: booking({ date: '2027-06-01' }) });
  assert.equal(far.json.details.date, 'out_of_range');
  const past = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-01' }) });
  assert.equal(past.json.details.date, 'out_of_range');
});

test('reservation: capacity is enforced across overlapping times', async () => {
  for (let i = 0; i < 5; i++) {
    const r = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-20', time: '18:00', guests: 12, name: 'Group ' + i }) });
    assert.equal(r.status, 201);
    resetRateLimits();
  }
  const full = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-20', time: '19:00', guests: 2 }) });
  assert.equal(full.status, 422);
  assert.equal(full.json.details.time, 'unavailable');
  const later = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-20', time: '20:00', guests: 2 }) });
  assert.equal(later.status, 201, '18:00 tables are free again two hours later');
});

test('reservation: honeypot, content type, body size and rate limit', async () => {
  const before = notified.length;
  const bot = await req('/api/reservations', { method: 'POST', body: booking({ website: 'http://spam' }) });
  assert.equal(bot.status, 201);
  assert.equal(notified.length, before, 'bots are not stored or notified');
  const form = await fetch(base + '/api/reservations', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' });
  assert.equal(form.status, 415);
  const big = await req('/api/reservations', { method: 'POST', body: booking({ note: 'x'.repeat(20000) }) }).catch(() => ({ status: 413 }));
  assert.equal(big.status, 413);
  resetRateLimits();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-13', name: 'R' + i }) })).status);
  assert.deepEqual(codes, [201, 201, 201, 201, 201, 429]);
});

test('admin: login, wrong password, unauthorised access', async () => {
  assert.equal((await req('/api/admin/reservations')).status, 401);
  assert.equal((await req('/api/admin/login', { method: 'POST', body: { password: 'nope' } })).status, 401);
  const me0 = await req('/api/admin/me');
  assert.equal(me0.json.ok, false);
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) });
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const me = await req('/api/admin/me', { cookie: cookie.split(';')[0] });
  assert.equal(me.json.ok, true);
  assert.ok(me.json.csrf);
});

test('admin: login is rate limited', async () => {
  const codes = [];
  for (let i = 0; i < 9; i++) codes.push((await req('/api/admin/login', { method: 'POST', body: { password: 'x' } })).status);
  assert.equal(codes.at(-1), 429);
});

test('admin: status change needs CSRF token and same origin', async () => {
  const r = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-14' }) });
  const { cookie, csrf } = await login();
  const list = await req('/api/admin/reservations?from=2026-12-14&to=2026-12-14', { cookie });
  const id = list.json.reservations.find((x) => x.code === r.json.code).id;
  assert.equal((await req(`/api/admin/reservations/${id}`, { method: 'PATCH', body: { status: 'confirmed' }, cookie })).status, 403);
  assert.equal((await req(`/api/admin/reservations/${id}`, { method: 'PATCH', body: { status: 'confirmed' }, cookie, csrf, headers: { origin: 'https://evil.example' } })).status, 403);
  const ok = await req(`/api/admin/reservations/${id}`, { method: 'PATCH', body: { status: 'confirmed' }, cookie, csrf });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.status, 'confirmed');
  assert.equal((await req(`/api/admin/reservations/${id}`, { method: 'PATCH', body: { status: 'eaten' }, cookie, csrf })).status, 422);
  assert.equal((await req('/api/admin/reservations/99999', { method: 'PATCH', body: { status: 'confirmed' }, cookie, csrf })).status, 404);
});

test('admin: cancelled bookings free their seats', async () => {
  const { cookie, csrf } = await login();
  const ids = [];
  for (let i = 0; i < 5; i++) {
    resetRateLimits();
    const r = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-21', time: '18:00', guests: 12 }) });
    ids.push(r.json.code);
  }
  const before = await req('/api/availability?date=2026-12-21&guests=2');
  assert.equal(before.json.slots.find((s) => s.time === '18:00').available, false);
  const list = await req('/api/admin/reservations?from=2026-12-21&to=2026-12-21', { cookie });
  await req(`/api/admin/reservations/${list.json.reservations[0].id}`, { method: 'PATCH', body: { status: 'cancelled' }, cookie, csrf });
  const afterRes = await req('/api/availability?date=2026-12-21&guests=2');
  assert.equal(afterRes.json.slots.find((s) => s.time === '18:00').available, true);
});

test('admin: menu edit changes price and availability on the public menu', async () => {
  const { cookie, csrf } = await login();
  const r = await req('/api/admin/menu/items/pchali-mix', { method: 'PATCH', body: { price: 315, available: false }, cookie, csrf });
  assert.equal(r.status, 200);
  assert.equal(r.json.price, 315);
  let pub = (await req('/api/menu')).json.categories.flatMap((c) => c.items);
  assert.equal(pub.find((i) => i.id === 'pchali-mix'), undefined);
  const all = (await req('/api/admin/menu', { cookie })).json.categories.flatMap((c) => c.items);
  assert.equal(all.find((i) => i.id === 'pchali-mix').available, false);
  await req('/api/admin/menu/items/pchali-mix', { method: 'PATCH', body: { available: true }, cookie, csrf });
  pub = (await req('/api/menu')).json.categories.flatMap((c) => c.items);
  assert.equal(pub.find((i) => i.id === 'pchali-mix').price, 315);
  assert.equal((await req('/api/admin/menu/items/pchali-mix', { method: 'PATCH', body: { price: -5 }, cookie, csrf })).status, 422);
  assert.equal((await req('/api/admin/menu/items/nope', { method: 'PATCH', body: { price: 5 }, cookie, csrf })).status, 404);
});

test('admin: logout ends the session', async () => {
  const { cookie, csrf } = await login();
  assert.equal((await req('/api/admin/logout', { method: 'POST', cookie, csrf, body: {} })).status, 200);
  assert.equal((await req('/api/admin/reservations', { cookie })).status, 401);
});

test('static: pages, pretty URLs, 404 and no path traversal', async () => {
  const home = await req('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /The Apricot/);
  assert.equal((await req('/menu')).status, 200);
  assert.equal((await req('/admin')).status, 200);
  const nf = await req('/does-not-exist');
  assert.equal(nf.status, 404);
  assert.match(nf.text, /nenalezena/);
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2fserver/config.js', '/img/../../data/menu.seed.json']) {
    const r = await req(p);
    assert.notEqual(r.status, 200, p);
  }
  assert.equal((await req('/api/nope')).status, 404);
  assert.equal((await req('/api/menu', { method: 'DELETE' })).status, 405);
});

test('admin: drink prices per size; reseeding keeps admin edits', async () => {
  const { cookie, csrf } = await login();
  const r = await req('/api/admin/menu/items/saperavi', { method: 'PATCH', body: { variants: [140, 690] }, cookie, csrf });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.variants.map((v) => v.price), [140, 690]);
  assert.equal(r.json.price, 140);
  assert.equal((await req('/api/admin/menu/items/saperavi', { method: 'PATCH', body: { variants: [140] }, cookie, csrf })).status, 422);
  assert.equal(seedMenu(db), 0, 'nothing new to add');
  const pub = (await req('/api/menu')).json.categories.flatMap((c) => c.items);
  assert.equal(pub.find((i) => i.id === 'saperavi').variants[1].price, 690);
});

/* ---------- guest emails and self-cancel ---------- */
test('email: confirmation on booking, then on admin confirm; none without email', async () => {
  mails.length = 0;
  await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-15', name: 'Bez mailu' }) });
  assert.equal(mails.length, 0);
  const r = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-15', email: 'guest@example.com', lang: 'ru' }) });
  assert.equal(mails.at(-1).kind, 'received');
  assert.equal(mails.at(-1).r.code, r.json.code);
  assert.ok(mails.at(-1).r.cancel_token.length >= 20);
  const { cookie, csrf } = await login();
  const id = (await req('/api/admin/reservations?from=2026-12-15&to=2026-12-15', { cookie })).json.reservations.find((x) => x.code === r.json.code).id;
  await req(`/api/admin/reservations/${id}`, { method: 'PATCH', body: { status: 'confirmed' }, cookie, csrf });
  await req(`/api/admin/reservations/${id}`, { method: 'PATCH', body: { status: 'confirmed' }, cookie, csrf });
  assert.deepEqual(mails.map((m) => m.kind), ['received', 'confirmed'], 'no duplicate on repeated status');
});

test('email: composed in the guest language with a cancel link, safe HTML', () => {
  const r = { code: 'ABCD1234', cancel_token: 'tok_123', date: '2026-12-15', time: '19:00', guests: 3, name: 'Иван <b>', email: 'g@example.com', lang: 'ru' };
  const m = composeGuestEmail('confirmed', r, { siteUrl: 'https://example.cz' });
  assert.equal(m.subject, 'Бронь подтверждена · The Apricot');
  assert.match(m.text, /https:\/\/example\.cz\/cancel\?code=ABCD1234&t=tok_123/);
  assert.match(m.html, /Иван &lt;b&gt;/);
  assert.doesNotMatch(m.html, /Иван <b>/);
  assert.match(m.text, /вторник/);
  const c = composeGuestEmail('cancelled', { ...r, lang: 'en' });
  assert.doesNotMatch(c.text, /cancel\?code/);
  const raw = buildMime({ from: 'The Apricot <noreply@example.cz>', to: 'g@example.com', ...m });
  assert.match(raw, /^From: The Apricot <noreply@example\.cz>/);
  assert.match(raw, /Subject: =\?UTF-8\?B\?/);
  assert.ok(raw.split('\r\n').every((l) => l.length <= 998));
});

test('guest cancel: needs the right token, frees the seat, tells staff', async () => {
  mails.length = 0;
  const r = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-16', email: 'g@example.com' }) });
  const token = mails.at(-1).r.cancel_token;
  assert.equal((await req(`/api/reservations/manage?code=${r.json.code}&t=wrong`)).status, 404);
  assert.equal((await req(`/api/reservations/manage?code=${r.json.code}&t=`)).status, 404);
  const view = await req(`/api/reservations/manage?code=${r.json.code}&t=${token}`);
  assert.equal(view.status, 200);
  assert.equal(view.json.canCancel, true);
  assert.equal(view.json.phone, undefined, 'no contact details leak');
  assert.equal((await req('/api/reservations/cancel', { method: 'POST', body: { code: r.json.code, token: 'nope' } })).status, 404);
  const c = await req('/api/reservations/cancel', { method: 'POST', body: { code: r.json.code, token } });
  assert.equal(c.json.status, 'cancelled');
  assert.equal(notified.at(-1).event, 'cancelled');
  assert.equal(mails.at(-1).kind, 'cancelled');
  const again = await req('/api/reservations/cancel', { method: 'POST', body: { code: r.json.code, token } });
  assert.equal(again.status, 200);
  assert.equal(again.json.canCancel, false);
});

test('reminders: day before, once, after the reminder hour', async () => {
  const r = await req('/api/reservations', { method: 'POST', body: booking({ date: '2026-12-17', email: 'g@example.com' }) });
  const sent = [];
  const mail = (kind, x) => sent.push([kind, x.code]);
  const at = (iso) => new Date(iso);
  assert.equal(await sendDueReminders(db, mail, at('2026-12-16T08:00:00Z'), 10), 0, '09:00 Prague is too early');
  db.prepare("UPDATE reservations SET created_at = '2026-12-01 10:00:00' WHERE code = ?").run(r.json.code);
  assert.equal(await sendDueReminders(db, mail, at('2026-12-16T09:30:00Z'), 10), 1);
  assert.deepEqual(sent, [['reminder', r.json.code]]);
  assert.equal(await sendDueReminders(db, mail, at('2026-12-16T12:00:00Z'), 10), 0, 'only once');
});

/* ---------- photo upload ---------- */
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
test('admin: photo upload, served from /uploads, survives reseed, can be reverted', async () => {
  const { cookie, csrf } = await login();
  const up = (body, type = 'image/png', id = 'pchali-mix', c = csrf) => fetch(`${base}/api/admin/menu/items/${id}/photo`, { method: 'POST', headers: { cookie, 'x-csrf-token': c, 'content-type': type }, body });
  assert.equal((await up(PNG, 'image/png', 'pchali-mix', 'bad')).status, 403);
  assert.equal((await up(Buffer.from('<svg onload=alert(1)>'), 'image/png')).status, 422);
  assert.equal((await up(PNG, 'image/svg+xml')).status, 415);
  assert.equal((await up(Buffer.alloc(7 * 1024 * 1024, 1))).status, 413);
  const ok = await up(PNG);
  assert.equal(ok.status, 200);
  const item = await ok.json();
  assert.match(item.photo, /^\/uploads\/pchali-mix-[a-z0-9]+\.png$/);
  const img = await fetch(base + item.photo);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await req('/uploads/../package.json')).status, 404);
  seedMenu(db);
  const pub = (await req('/api/menu')).json.categories.flatMap((c) => c.items);
  assert.equal(pub.find((i) => i.id === 'pchali-mix').photo, item.photo, 'reseed keeps the uploaded photo');
  const second = await (await up(PNG)).json();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.existsSync(path.join(uploadsDir, path.basename(item.photo))), false, 'old upload is deleted');
  const back = await req('/api/admin/menu/items/pchali-mix/photo', { method: 'DELETE', cookie, csrf });
  assert.equal(back.status, 200);
  assert.doesNotMatch(back.json.photo, /uploads/);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.existsSync(path.join(uploadsDir, path.basename(second.photo))), false);
});

/* ---------- business lunch ---------- */
test('lunch: admin edits the week, public sees it, weekend shows next week', async () => {
  const { cookie, csrf } = await login();
  const day = { items: [
    { kind: 'soup', name: { cs: 'Čichirtma', en: 'Chikhirtma', ru: 'Чихиртма' }, price: 0 },
    { kind: 'main', name: { cs: 'Odžachuri kuřecí' }, price: 189 }
  ] };
  assert.equal((await req('/api/admin/lunch/2026-12-09', { method: 'PUT', body: day, cookie })).status, 403);
  const bad = await req('/api/admin/lunch/2026-12-09', { method: 'PUT', body: { items: [{ kind: 'pizza', name: { cs: '' }, price: -1 }] }, cookie, csrf });
  assert.equal(bad.status, 422);
  assert.deepEqual(Object.keys(bad.json.details).sort(), ['0.kind', '0.name', '0.price']);
  assert.equal((await req('/api/admin/lunch/2026-12-09', { method: 'PUT', body: day, cookie, csrf })).status, 200);
  const pub = await req('/api/lunch');
  assert.equal(pub.json.monday, '2026-12-07');
  assert.equal(pub.json.days.length, 5);
  const wed = pub.json.days.find((d) => d.date === '2026-12-09');
  assert.equal(wed.items[1].price, 189);
  assert.equal(wed.items[1].name.en, '');
  const copy = await req('/api/admin/lunch/copy', { method: 'POST', body: { from: '2026-12-07', to: '2026-12-14' }, cookie, csrf });
  assert.equal(copy.json.copied, 1);
  assert.equal(copy.json.days[2].items.length, 2);
  const wk = await req('/api/admin/lunch?week=2026-12-16', { cookie });
  assert.equal(wk.json.monday, '2026-12-14');
  // empty list clears the day
  await req('/api/admin/lunch/2026-12-16', { method: 'PUT', body: { items: [] }, cookie, csrf });
  assert.equal((await req('/api/admin/lunch?week=2026-12-14', { cookie })).json.days[2].items.length, 0);
});

test('static: videos are served with byte ranges (needed by Safari)', async () => {
  const full = await fetch(base + '/img/site/grill.mp4');
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  const size = Number(full.headers.get('content-length')); await full.arrayBuffer();
  const part = await fetch(base + '/img/site/grill.mp4', { headers: { range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 0-99/${size}`);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  const tail = await fetch(base + '/img/site/grill.mp4', { headers: { range: 'bytes=-10' } });
  assert.equal((await tail.arrayBuffer()).byteLength, 10);
  assert.equal((await fetch(base + '/img/site/grill.mp4', { headers: { range: `bytes=${size + 5}-` } })).status, 416);
});
