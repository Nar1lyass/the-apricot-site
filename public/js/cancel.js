import { t, lang, api } from './common.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const q = new URLSearchParams(location.search);
const code = (q.get('code') || '').toUpperCase(), token = q.get('t') || '';
const LOC = { cs: 'cs-CZ', en: 'en-GB', ru: 'ru-RU' };
const fmtDate = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString(LOC[lang], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const body = $('#cx-body'), msg = $('#cx-msg');

function render(r) {
  const cancelled = r.status === 'cancelled';
  body.innerHTML = `<dl>
      <dt>${esc(t('f.date'))}</dt><dd>${esc(fmtDate(r.date))}</dd>
      <dt>${esc(t('f.time'))}</dt><dd>${esc(r.time)}</dd>
      <dt>${esc(t('f.guests'))}</dt><dd>${r.guests}</dd>
      <dt>${esc(t('f.code'))}</dt><dd>${esc(r.code)}</dd></dl>
    <span class="st${cancelled ? ' cancelled' : ''}">${esc(t('cx.st.' + r.status))}</span>
    ${r.canCancel ? `<div class="row"><button class="btn" type="button" id="cx-go">${esc(t('cx.btn'))}</button></div><p>${esc(t('cx.note'))}</p>`
      : (cancelled ? '' : `<p>${esc(t('cx.cannot'))}</p>`)}`;
  $('#cx-go')?.addEventListener('click', cancel);
}

async function cancel(e) {
  const b = e.currentTarget;
  b.disabled = true; msg.className = 'msg'; msg.textContent = '';
  try {
    const r = await api('reservations/cancel', { method: 'POST', body: JSON.stringify({ code, token }) });
    current = r; render(r); msg.textContent = t("cx.done");
  } catch (err) {
    b.disabled = false; msg.className = 'msg bad';
    msg.textContent = t(err.status === 409 ? 'cx.cannot' : err.status === 429 ? 'err.rate' : 'err.server');
  }
}

let current = null;
async function load() {
  if (!/^[0-9A-F]{8}$/.test(code) || !token) { body.innerHTML = `<p>${esc(t('cx.notFound'))}</p>`; return; }
  try { current = await api(`reservations/manage?code=${encodeURIComponent(code)}&t=${encodeURIComponent(token)}`); render(current); }
  catch (err) { body.innerHTML = `<p>${esc(t(err.status === 404 ? 'cx.notFound' : err.status === 429 ? 'err.rate' : 'err.server'))}</p>`; }
}
document.addEventListener('langchange', () => { if (current) render(current); });
load();
