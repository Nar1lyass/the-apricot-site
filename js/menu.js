import { demoLunch } from './demo-lunch.js';
import { t, pick, lang, api } from './common.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const FILTERS = [
  ['signature', '★'], ['vegetarian', 'V'], ['vegan', 'VG'], ['gluten_free', 'GF'], ['spicy', '🌶']
];
const ICON = Object.fromEntries(FILTERS);
const active = new Set();
let menu = null, query = '', group = 'food';
const groupsBox = $('#groups');
const kc = (n) => `${n} Kč`;

const list = $('#list'), chips = $('#chips'), filtersBox = $('#filters'), count = $('#count'), empty = $('#empty'), dlg = $('#dish'), dlgBody = $('#dish-body');
const photo = (p) => (p ? p.replace(/^\//, '') : '');

let lunch = null;
const LOC = { cs: 'cs-CZ', en: 'en-GB', ru: 'ru-RU' };
function renderLunch() {
  const box = $('#lunch');
  const show = lunch && group === 'food' && !query && lunch.days.some((d) => d.items.length);
  box.hidden = !show;
  if (!show) return;
  $('#h-lw').textContent = t(lunch.today < lunch.monday ? 'lunch.nextWeekTitle' : 'lunch.weekTitle');
  $('#lwDays').innerHTML = lunch.days.map((d) => {
    const dt = new Date(d.date + 'T12:00:00Z');
    const wd = dt.toLocaleDateString(LOC[lang], { weekday: 'long', timeZone: 'UTC' });
    const dm = dt.toLocaleDateString(LOC[lang], { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
    const isToday = d.date === lunch.today;
    return `<article class="lw-day${isToday ? ' today' : ''}${d.date < lunch.today ? ' past' : ''}"><h3>${esc(wd)} ${isToday ? `<span class="now">${esc(t('lunch.todayBadge'))}</span>` : `<small>${esc(dm)}</small>`}</h3>
      ${d.items.length ? `<ul>${d.items.map((i) => `<li><small>${esc(t('lunch.k.' + i.kind))}</small>${i.price ? `<i>${i.price} Kč</i>` : ''}<b>${esc(pick(i.name))}</b></li>`).join('')}</ul>` : `<p class="none">${esc(t('lunch.dayEmpty'))}</p>`}</article>`;
  }).join('');
  const cur = $('#lwDays .today');
  if (cur && matchMedia('(max-width:720px)').matches) $('#lwDays').scrollLeft = cur.offsetLeft - $('#lwDays').offsetLeft; // phones: start at today
}

async function load() {
  api('lunch').catch(demoLunch).then((r) => { lunch = r; renderLunch(); if (location.hash === '#lunch') jumpToHash(); }).catch(() => {});
  try { menu = await api('menu'); }
  catch {
    try { const r = await fetch('data/menu.json'); if (!r.ok) throw 0; menu = await r.json(); } // static preview fallback
    catch { list.innerHTML = `<p class="loading">${esc(t('menu.loadError'))}</p>`; return; }
  }
  const hashId = decodeURIComponent(location.hash.slice(1));
  const hit = menu.categories.find((c) => 'cat-' + c.id === hashId || c.items.some((i) => i.id === hashId));
  if (hit) setGroup(hit.group || 'food', false);
  renderFilters(); render(); renderAllergens(); jumpToHash();
}

function renderFilters() {
  filtersBox.innerHTML = FILTERS.map(([k, i]) => `<button type="button" class="fchip" data-f="${k}" aria-pressed="${active.has(k)}"><i aria-hidden="true">${i}</i>${esc(t('tag.' + k))}</button>`).join('');
}

function matches(item, cat) {
  if (!query && (cat.group || 'food') !== group) return false;
  if ((cat.group || 'food') === 'food' || !query) for (const f of active) if (!item.tags.includes(f)) return false;
  if (!query) return true;
  const hay = norm([item.name.cs, item.name.en, item.name.ru, item.desc.cs, item.desc.en, item.desc.ru].join(' '));
  return query.split(/\s+/).every((w) => hay.includes(w));
}

function card(item) {
  const name = pick(item.name);
  const badges = [];
  if (item.tags.includes('signature')) badges.push(`<span class="badge sig">★ ${esc(t('tag.signature'))}</span>`);
  else if (item.tags.includes('recommended')) badges.push(`<span class="badge">${esc(t('tag.recommended'))}</span>`);
  const icons = ['vegetarian', 'vegan', 'gluten_free', 'spicy'].filter((k) => item.tags.includes(k) && !(k === 'vegetarian' && item.tags.includes('vegan')))
    .map((k) => `<span class="ic" title="${esc(t('tag.' + k))}"><span aria-hidden="true">${ICON[k]}</span><span class="sr-only">${esc(t('tag.' + k))}</span></span>`).join('');
  const ph = item.photo
    ? `<div class="ph"><img src="${esc(photo(item.photo))}" alt="" loading="lazy" decoding="async" width="320" height="240">${badges.length ? `<div class="badges">${badges.join('')}</div>` : ''}</div>`
    : `<div class="ph none"><div class="apri" aria-hidden="true"></div>${badges.length ? `<div class="badges">${badges.join('')}</div>` : ''}</div>`;
  return `<button type="button" class="item" id="${esc(item.id)}" data-id="${esc(item.id)}" aria-haspopup="dialog">${ph}<div class="body"><h3>${esc(name)}</h3><p>${esc(pick(item.desc))}</p><div class="meta"><span class="price">${item.variants?.length > 1 ? item.variants.map((v) => v.price).join(' / ') + ' Kč' : kc(item.price)}</span>${item.weight ? `<span class="wt">${esc(item.weight)}</span>` : ''}<span class="icons">${icons}</span></div></div></button>`;
}

function drinkRow(item) {
  const vs = item.variants?.length ? item.variants : [{ size: null, price: item.price }];
  const badge = item.tags.includes('signature') ? `<span class="badge sig">★ ${esc(t('tag.signature'))}</span>` : (item.tags.includes('recommended') ? `<span class="badge">${esc(t('tag.recommended'))}</span>` : '');
  return `<button type="button" class="drow" id="${esc(item.id)}" data-id="${esc(item.id)}" aria-haspopup="dialog">${item.photo ? `<img src="${esc(photo(item.photo))}" alt="" loading="lazy" decoding="async">` : ''}<span class="dt"><h3>${esc(pick(item.name))}${badge}</h3>${pick(item.desc) ? `<p>${esc(pick(item.desc))}</p>` : ''}</span><span class="dp">${vs.map((v) => `<span>${v.size ? `<small>${esc(pick(v.size))}</small>` : ''}<b>${kc(v.price)}</b></span>`).join('')}</span></button>`;
}

function render() {
  let total = 0;
  const html = menu.categories.map((c, ci) => {
    const items = c.items.filter((i) => matches(i, c));
    total += items.length;
    if (!items.length) return '';
    return `<section class="cat" id="cat-${esc(c.id)}" aria-labelledby="h-${esc(c.id)}"><div class="cat-head"><span class="n">${String(menu.categories.filter((x) => (x.group || 'food') === (c.group || 'food')).indexOf(c) + 1).padStart(2, '0')}</span><h2 id="h-${esc(c.id)}">${esc(pick(c.name))}</h2><span class="k">${items.length}</span></div>${(c.group || 'food') === 'drinks' ? `<div class="dlist">${items.map(drinkRow).join('')}</div>` : `<div class="grid">${items.map(card).join('')}</div>`}</section>`;
  }).join('');
  list.innerHTML = html;
  renderLunch();
  empty.hidden = total > 0;
  count.textContent = (query || active.size) ? t('menu.count', { n: total }) : '';
  filtersBox.hidden = group === 'drinks' && !query;
  chips.innerHTML = menu.categories.filter((c) => list.querySelector(`#cat-${CSS.escape(c.id)}`))
    .map((c) => `<a href="#cat-${esc(c.id)}" data-cat="${esc(c.id)}">${esc(pick(c.name))}</a>`).join('');
  observe();
}

function renderAllergens() {
  $('#allergens').innerHTML = Object.entries(menu.allergens).map(([k, v]) => `<li><b>${esc(k)}</b>${esc(pick(v))}</li>`).join('');
}

/* scroll-spy for the category chips */
let io;
function observe() {
  io?.disconnect();
  const visible = new Map();
  io = new IntersectionObserver((entries) => {
    entries.forEach((e) => visible.set(e.target.id, e.isIntersecting ? e.boundingClientRect.top : null));
    const cur = [...visible.entries()].filter(([, v]) => v !== null).sort((a, b) => a[1] - b[1])[0];
    if (!cur) return;
    chips.querySelectorAll('a').forEach((a) => {
      const on = 'cat-' + a.dataset.cat === cur[0];
      if (on && a.getAttribute('aria-current') !== 'true') a.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
      a.setAttribute('aria-current', String(on));
    });
  }, { rootMargin: '-220px 0px -55% 0px' });
  list.querySelectorAll('.cat').forEach((s) => io.observe(s));
}

/* dish dialog */
function openDish(id) {
  const cat = menu.categories.find((c) => c.items.some((i) => i.id === id));
  const item = cat?.items.find((i) => i.id === id);
  if (!item) return;
  const others = Object.keys({ cs: 1, en: 1, ru: 1 }).filter((l) => l !== lang).map((l) => item.name[l]).filter((n) => n && n !== pick(item.name));
  const alt = [...new Set(others)].join(' · ');
  const tags = item.tags.filter((k) => k !== 'recommended' || !item.tags.includes('signature'));
  dlgBody.innerHTML = `${item.photo ? `<div class="big${(cat.group || 'food') === 'drinks' ? ' drink' : ''}"><img src="${esc(photo(item.photo))}" alt="${esc(pick(item.name))}"></div>` : '<div class="big none"><div class="apri" aria-hidden="true"></div></div>'}
    <div class="in"><p class="cat-l">${esc(pick(cat.name))}</p><h2 id="dish-name">${esc(pick(item.name))}</h2>${alt ? `<p class="alt">${esc(alt)}</p>` : ''}
    <p class="desc">${esc(pick(item.desc))}</p>
    ${tags.length ? `<div class="tags">${tags.map((k) => `<span class="tag">${ICON[k] ? `<span aria-hidden="true">${ICON[k]}</span> ` : ''}${esc(t('tag.' + k))}</span>`).join('')}</div>` : ''}
    <div class="row2">${item.variants?.length ? `<ul class="vars">${item.variants.map((v) => `<li><small>${esc(pick(v.size))}</small><span class="price">${kc(v.price)}</span></li>`).join('')}</ul>` : `<span class="price">${kc(item.price)}</span>`}${item.weight ? `<span class="wt">${esc(t('menu.weight'))}: ${esc(item.weight)}</span>` : ''}</div>
    ${item.allergens.length ? `<div class="alg"><b>${esc(t('menu.allergens'))}</b><ul>${item.allergens.map((a) => { const base = String(a).replace(/\D+$/, ''); return `<li>${esc(a)} · ${esc(pick(menu.allergens[a] || menu.allergens[base]))}</li>`; }).join('')}</ul></div>` : ''}</div>`;
  dlg.showModal();
  dlg.scrollTop = 0;
}
let opener = null;
list.addEventListener('click', (e) => { const b = e.target.closest('.item,.drow'); if (b) { opener = b; openDish(b.dataset.id); } });
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // click on backdrop
dlg.addEventListener('close', () => opener?.focus());

/* food / drinks tabs */
function setGroup(g, rerender = true) {
  group = g;
  groupsBox.querySelectorAll('[data-g]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.g === g)));
  if (rerender) { render(); const top = $('#bar').offsetTop; if (scrollY > top) scrollTo({ top }); }
}
groupsBox.addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b && b.dataset.g !== group) setGroup(b.dataset.g); });

/* toolbar */
let timer;
$('#q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { query = norm(e.target.value.trim()); render(); }, 120); });
filtersBox.addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]'); if (!b) return;
  const k = b.dataset.f; active.has(k) ? active.delete(k) : active.add(k);
  b.setAttribute('aria-pressed', String(active.has(k)));
  render();
});
$('#clear').addEventListener('click', () => { active.clear(); query = ''; $('#q').value = ''; renderFilters(); render(); $('#q').focus(); });
chips.addEventListener('click', (e) => {
  const a = e.target.closest('a'); if (!a) return;
  e.preventDefault();
  const el = document.getElementById('cat-' + a.dataset.cat);
  el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  history.replaceState(null, '', '#cat-' + a.dataset.cat);
});

function jumpToHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id) return;
  const el = document.getElementById(id);
  if (!el) return;
  requestAnimationFrame(() => {
    el.scrollIntoView({ block: el.matches('.item,.drow') ? 'center' : 'start' });
    if (el.matches('.item,.drow')) { el.classList.add('flash'); el.focus({ preventScroll: true }); }
  });
}

const totop = $('#totop');
addEventListener('scroll', () => { totop.hidden = scrollY < 1200; }, { passive: true });
totop.addEventListener('click', () => { scrollTo({ top: 0, behavior: 'smooth' }); $('#q').focus({ preventScroll: true }); });

document.addEventListener('langchange', () => { if (!menu) return; renderFilters(); render(); renderAllergens(); if (dlg.open) dlg.close(); });
load();
