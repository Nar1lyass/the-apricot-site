import { T, LANGS, fmt } from './i18n.js';

const KEY = 'apricot.lang';
function detect() {
  const q = new URLSearchParams(location.search).get('lang');
  if (q && LANGS[q]) return q;
  try { const s = localStorage.getItem(KEY); if (s && LANGS[s]) return s; } catch {}
  for (const l of navigator.languages || [navigator.language || '']) {
    const p = String(l).slice(0, 2).toLowerCase();
    if (p === 'ru' || p === 'uk' || p === 'be' || p === 'kk') return 'ru';
    if (p === 'cs' || p === 'sk') return 'cs';
    if (p === 'en') return 'en';
  }
  return 'cs';
}

export let lang = detect();
export const t = (key, vars) => fmt((T[key] && (T[key][lang] ?? T[key].cs)) ?? key, vars);
export const pick = (obj) => (obj ? obj[lang] || obj.cs || obj.en || '' : '');

export function applyI18n(root = document) {
  document.documentElement.lang = lang;
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); }); // trusted strings from i18n.js only
  root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    for (const pair of el.dataset.i18nAttr.split(';')) { const [attr, key] = pair.split(':'); el.setAttribute(attr, t(key)); }
  });
  const title = document.querySelector('meta[name="i18n-title"]');
  if (title) document.title = t(title.content);
  document.querySelectorAll('[data-lang-current]').forEach((el) => { el.textContent = lang.toUpperCase(); });
  document.querySelectorAll('.lang li button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.lang === lang)));
}

export function setLang(l) {
  if (!LANGS[l] || l === lang) return;
  lang = l;
  try { localStorage.setItem(KEY, l); } catch {}
  applyI18n();
  document.dispatchEvent(new CustomEvent('langchange', { detail: l }));
}

function initLangMenu() {
  document.querySelectorAll('.lang').forEach((box) => {
    const btn = box.querySelector(':scope > button');
    const list = box.querySelector('ul');
    list.innerHTML = Object.entries(LANGS).map(([k, n]) => `<li><button type="button" data-lang="${k}" lang="${k}">${n}<span aria-hidden="true">${k.toUpperCase()}</span></button></li>`).join('');
    const close = () => { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', (e) => { e.stopPropagation(); const open = list.hidden; list.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) list.querySelector('[aria-current=true]')?.focus(); });
    list.addEventListener('click', (e) => { const b = e.target.closest('[data-lang]'); if (b) { setLang(b.dataset.lang); close(); btn.focus(); } });
    document.addEventListener('click', (e) => { if (!box.contains(e.target)) close(); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { close(); btn.focus(); } });
  });
}

/** Calls the backend. Throws {offline:true} when there is no API (static preview). */
export async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch('/api/' + path, { ...opts, headers: { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
  } catch { throw { offline: true }; }
  const type = res.headers.get('content-type') || '';
  if (!type.includes('application/json')) throw { offline: true, status: res.status };
  const data = await res.json();
  if (!res.ok) throw { status: res.status, ...data };
  return data;
}

export function toast(msg, ms = 4000) {
  const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = msg;
  document.body.append(el); setTimeout(() => el.remove(), ms);
}

const y = document.getElementById('year'); if (y) y.textContent = new Date().getFullYear();
initLangMenu();
applyI18n();
