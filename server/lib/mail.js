import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import os from 'node:os';
import { config } from '../config.js';

/* ======================================================================
   Minimal SMTP client (no dependencies).
   Port 465 (or SMTP_SECURE=true) = TLS from the start; otherwise plain + STARTTLS (required).
   ====================================================================== */

class SmtpConn {
  constructor(socket, timeout) { this.timeout = timeout; this.queue = []; this.waiters = []; this.lines = []; this.buf = ''; this.attach(socket); }
  attach(socket) {
    if (this.socket) this.socket.removeAllListeners('data');
    this.socket = socket;
    socket.setTimeout(this.timeout, () => socket.destroy(new Error('smtp_timeout')));
    socket.on('data', (d) => this.onData(d));
    socket.on('error', (e) => { this.error = e; this.flushError(e); });
    socket.on('close', () => this.flushError(this.error || new Error('smtp_closed')));
  }
  onData(d) {
    this.buf += d.toString('utf8');
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, ''); this.buf = this.buf.slice(i + 1);
      this.lines.push(line);
      if (/^\d{3}(?: |$)/.test(line)) { // last line of a reply
        const reply = { code: Number(line.slice(0, 3)), text: this.lines.join('\n') }; this.lines = [];
        const w = this.waiters.shift(); if (w) w.resolve(reply); else this.queue.push(reply);
      }
    }
  }
  flushError(e) { while (this.waiters.length) this.waiters.shift().reject(e); }
  read() {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    if (this.socket.destroyed) return Promise.reject(this.error || new Error('smtp_closed'));
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }
  async cmd(line, expect) {
    if (line !== null) this.socket.write(line + '\r\n');
    const r = await this.read();
    if (expect && !expect.includes(r.code)) {
      const shown = line && /^AUTH|^[A-Za-z0-9+/=]{8,}$/.test(line) ? '(auth)' : line;
      throw new Error(`smtp ${r.code} after ${shown ?? 'connect'}: ${r.text.slice(0, 200)}`);
    }
    return r;
  }
}

function connect(cfg) {
  return new Promise((resolve, reject) => {
    const opts = { host: cfg.host, port: cfg.port, servername: cfg.host };
    const secure = cfg.secure ?? cfg.port === 465;
    const s = secure ? tls.connect(opts) : net.connect(opts);
    s.once(secure ? 'secureConnect' : 'connect', () => resolve(s));
    s.once('error', reject);
    s.setTimeout(15000, () => s.destroy(new Error('smtp_timeout')));
  });
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap76 = (s) => s.replace(/.{1,76}/g, '$&\r\n');
const encWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const addrOf = (s) => (String(s).match(/<([^>]+)>/) || [null, String(s).trim()])[1];

/** Builds the raw RFC 5322 message (multipart/alternative, base64 parts). */
export function buildMime({ from, to, subject, text, html, replyTo }, date = new Date()) {
  const boundary = 'apricot-' + crypto.randomBytes(12).toString('hex');
  const fromName = String(from).match(/^\s*"?([^"<]+?)"?\s*</);
  const fromHeader = fromName ? `${encWord(fromName[1])} <${addrOf(from)}>` : addrOf(from);
  const domain = addrOf(from).split('@')[1] || 'localhost';
  const headers = [
    `From: ${fromHeader}`, `To: ${to}`, `Subject: ${encWord(subject)}`, `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`, replyTo ? `Reply-To: ${replyTo}` : '',
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`
  ].filter(Boolean);
  const part = (type, body) => `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64(body))}`;
  return headers.join('\r\n') + '\r\n\r\n' + part('text/plain', text) + part('text/html', html) + `--${boundary}--\r\n`;
}

/** Sends one message. Throws on failure. */
export async function smtpSend(msg, cfg = config.mail) {
  const to = addrOf(msg.to);
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(to)) throw new Error('smtp bad recipient');
  const c = new SmtpConn(await connect(cfg), 20000);
  const helo = os.hostname().replace(/[^\w.-]/g, '') || 'localhost';
  try {
    await c.cmd(null, [220]);
    let ehlo = await c.cmd(`EHLO ${helo}`, [250]);
    if (!(cfg.secure ?? cfg.port === 465)) {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error('smtp server does not offer STARTTLS');
      await c.cmd('STARTTLS', [220]);
      const secure = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: c.socket, servername: cfg.host }, () => resolve(s));
        s.once('error', reject);
      });
      c.attach(secure);
      ehlo = await c.cmd(`EHLO ${helo}`, [250]);
    }
    if (cfg.user) {
      if (/AUTH[^\n]*PLAIN/i.test(ehlo.text)) await c.cmd('AUTH PLAIN ' + b64(`\0${cfg.user}\0${cfg.pass}`), [235]);
      else { await c.cmd('AUTH LOGIN', [334]); await c.cmd(b64(cfg.user), [334]); await c.cmd(b64(cfg.pass), [235]); }
    }
    await c.cmd(`MAIL FROM:<${addrOf(cfg.from || cfg.user)}>`, [250]);
    await c.cmd(`RCPT TO:<${to}>`, [250, 251]);
    await c.cmd('DATA', [354]);
    const raw = buildMime({ ...msg, from: cfg.from || cfg.user }).replace(/^\./gm, '..');
    await c.cmd(raw + '\r\n.', [250]);
    await c.cmd('QUIT').catch(() => {});
  } finally { c.socket.destroy(); }
}

/* ======================================================================
   Guest emails in the guest's language
   ====================================================================== */

const L = {
  cs: {
    locale: 'cs-CZ',
    received: ['Rezervaci jsme přijali', 'Děkujeme, {name}! Vaši rezervaci jsme přijali a brzy ji potvrdíme.'],
    confirmed: ['Rezervace potvrzena', 'Těšíme se na vás, {name}! Váš stůl je potvrzený.'],
    cancelled: ['Rezervace zrušena', 'Dobrý den, {name}, vaše rezervace byla zrušena. Budeme rádi, když přijdete jindy.'],
    reminder: ['Zítra se vidíme', 'Dobrý den, {name}, připomínáme vaši zítřejší rezervaci. Těšíme se!'],
    subject: { received: 'Rezervace přijata · The Apricot', confirmed: 'Rezervace potvrzena · The Apricot', cancelled: 'Rezervace zrušena · The Apricot', reminder: 'Připomínka: zítra v The Apricot' },
    date: 'Datum', time: 'Čas', guests: 'Hosté', code: 'Kód',
    cancel: 'Zrušit rezervaci', cancelNote: 'Nemůžete přijít? Zrušte prosím rezervaci, uvolníte stůl dalším hostům.',
    changes: 'Změny a dotazy: zavolejte nám na {phone}.', address: 'Adresa', map: 'Mapa'
  },
  en: {
    locale: 'en-GB',
    received: ['We have your reservation', 'Thank you, {name}! We have received your reservation and will confirm it shortly.'],
    confirmed: ['Your table is confirmed', 'We look forward to seeing you, {name}! Your table is confirmed.'],
    cancelled: ['Reservation cancelled', 'Hello {name}, your reservation has been cancelled. We hope to see you another time.'],
    reminder: ['See you tomorrow', 'Hello {name}, a quick reminder of your reservation tomorrow. We look forward to it!'],
    subject: { received: 'Reservation received · The Apricot', confirmed: 'Reservation confirmed · The Apricot', cancelled: 'Reservation cancelled · The Apricot', reminder: 'Reminder: tomorrow at The Apricot' },
    date: 'Date', time: 'Time', guests: 'Guests', code: 'Code',
    cancel: 'Cancel reservation', cancelNote: 'Can’t make it? Please cancel so we can offer the table to other guests.',
    changes: 'Changes or questions: call us on {phone}.', address: 'Address', map: 'Map'
  },
  ru: {
    locale: 'ru-RU',
    received: ['Мы получили вашу бронь', 'Спасибо, {name}! Мы получили вашу бронь и скоро её подтвердим.'],
    confirmed: ['Бронь подтверждена', 'Ждём вас, {name}! Ваш стол подтверждён.'],
    cancelled: ['Бронь отменена', 'Здравствуйте, {name}! Ваша бронь отменена. Будем рады видеть вас в другой раз.'],
    reminder: ['До встречи завтра', 'Здравствуйте, {name}! Напоминаем о вашей брони на завтра. Ждём вас!'],
    subject: { received: 'Бронь получена · The Apricot', confirmed: 'Бронь подтверждена · The Apricot', cancelled: 'Бронь отменена · The Apricot', reminder: 'Напоминание: завтра в The Apricot' },
    date: 'Дата', time: 'Время', guests: 'Гостей', code: 'Код',
    cancel: 'Отменить бронь', cancelNote: 'Не получается прийти? Пожалуйста, отмените бронь — стол достанется другим гостям.',
    changes: 'Изменения и вопросы: звоните {phone}.', address: 'Адрес', map: 'Карта'
  }
};
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const cancelUrl = (r, siteUrl = config.siteUrl) => `${siteUrl}/cancel?code=${encodeURIComponent(r.code)}&t=${encodeURIComponent(r.cancel_token)}&lang=${r.lang || 'cs'}`;

/** kind: received | confirmed | cancelled | reminder → { to, subject, text, html } */
export function composeGuestEmail(kind, r, { siteUrl = config.siteUrl, restaurant = config.restaurant } = {}) {
  const l = L[r.lang] || L.cs;
  const [title, intro] = l[kind];
  const v = { name: r.name, phone: restaurant.phone };
  const date = new Date(`${r.date}T12:00:00Z`).toLocaleDateString(l.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const rows = [[l.date, date], [l.time, r.time], [l.guests, String(r.guests)], [l.code, r.code]];
  const canCancel = kind !== 'cancelled' && r.cancel_token;
  const link = canCancel ? cancelUrl(r, siteUrl) : '';
  const text = [
    title.toUpperCase(), '', fill(intro, v), '',
    ...rows.map(([k, x]) => `${k}: ${x}`), '',
    `${l.address}: ${restaurant.address}`, `${l.map}: ${restaurant.mapsUrl}`,
    fill(l.changes, v),
    ...(canCancel ? ['', l.cancelNote, `${l.cancel}: ${link}`] : []),
    '', 'The Apricot · ' + siteUrl
  ].join('\n');
  const td = 'padding:8px 0;border-bottom:1px solid #EAD6BC;font:15px/1.4 Arial,Helvetica,sans-serif';
  const html = `<!DOCTYPE html><html lang="${esc(r.lang || 'cs')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;background:#F6E6CE;color:#170D09">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6E6CE;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFF0DB;border-radius:16px;overflow:hidden">
<tr><td style="background:#170D09;padding:22px 28px;font:600 13px/1 Arial,Helvetica,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#F29A4A">The Apricot · Praha</td></tr>
<tr><td style="padding:30px 28px 8px">
<h1 style="margin:0 0 12px;font:italic 400 30px/1.15 Georgia,'Times New Roman',serif;color:#A6390E">${esc(title)}</h1>
<p style="margin:0 0 20px;font:16px/1.55 Arial,Helvetica,sans-serif;color:#170D09">${esc(fill(intro, v))}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.map(([k, x]) => `<tr><td style="${td};color:#6B4A36">${esc(k)}</td><td align="right" style="${td};font-weight:bold;color:#170D09">${esc(x)}</td></tr>`).join('')}</table>
<p style="margin:20px 0 0;font:14px/1.55 Arial,Helvetica,sans-serif;color:#170D09">${esc(restaurant.address)} · <a href="${esc(restaurant.mapsUrl)}" style="color:#A6390E">${esc(l.map)}</a><br>${esc(fill(l.changes, v))}</p>
</td></tr>
${canCancel ? `<tr><td style="padding:22px 28px 6px"><p style="margin:0 0 14px;font:14px/1.5 Arial,Helvetica,sans-serif;color:#6B4A36">${esc(l.cancelNote)}</p>
<a href="${esc(link)}" style="display:inline-block;padding:12px 22px;border:2px solid #A6390E;border-radius:999px;color:#A6390E;text-decoration:none;font:bold 14px Arial,Helvetica,sans-serif">${esc(l.cancel)}</a></td></tr>` : ''}
<tr><td style="padding:26px 28px;font:12px/1.5 Arial,Helvetica,sans-serif;color:#6B4A36"><a href="${esc(siteUrl)}" style="color:#6B4A36">${esc(siteUrl.replace(/^https?:\/\//, ''))}</a></td></tr>
</table></td></tr></table></body></html>`;
  return { to: r.email, subject: l.subject[kind], text, html };
}

/** Default guest mailer used by the app: composes, sends, never throws. */
export async function sendGuestEmail(kind, r, cfg = config.mail) {
  if (!r.email) return false;
  if (!cfg.host || !(cfg.from || cfg.user)) { console.log(`[mail] SMTP not configured, skipped "${kind}" for #${r.code}`); return false; }
  try {
    await smtpSend({ ...composeGuestEmail(kind, r), replyTo: config.restaurant.email }, cfg);
    console.log(`[mail] sent "${kind}" for #${r.code}`);
    return true;
  } catch (e) { console.warn(`[mail] "${kind}" for #${r.code} failed:`, e.message); return false; }
}
