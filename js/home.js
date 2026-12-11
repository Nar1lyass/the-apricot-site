import { demoLunch } from './demo-lunch.js';
import { t, lang, api, pick } from './common.js';

const $ = (s, r = document) => r.querySelector(s);
const scenes = [...document.querySelectorAll('.scene')];
const N = scenes.length;          // six film scenes; the booking section follows in normal flow
const SPAN = 1.35;
const rm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const top = $('#top'), rail = $('#rail'), track = $('#track'), hint = $('#hint'), fold = $('#fold'), book = $('#book');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- rail ---------- */
function renderRail() {
  rail.innerHTML = Array.from({ length: N + 1 }, (_, i) => `<button type="button" data-go="${i}"><span>${esc(t('scene.' + i))}</span></button>`).join('');
}
renderRail();

/* ---------- collages: [img, x, y, w, rot, z, ar, captionKey, paper] ---------- */
const piece = ([f, x, y, w, r, z, ar, cap, paper], altKey) => `<figure class="pc ${paper ? 'paper' : ''}" style="--x:${x}%;--y:${y}%;--w:${w};--r:${r};--z:${z};--ar:${ar}">${paper ? '<span class="tape"></span>' : ''}<img class="torn" src="img/site/${f}.webp" alt="${esc(t(altKey || cap))}" data-i18n-attr="alt:${altKey || cap}" loading="lazy" decoding="async">${cap ? `<figcaption data-i18n="${cap}">${esc(t(cap))}</figcaption>` : ''}</figure>`;
$('#col1').innerHTML = [
  ['hall1', 17, 30, 'min(30vw,420px)', -7, -260, '4/3', '', 1],
  ['hall2', 83, 72, 'min(28vw,380px)', 5, -120, '4/3', '', 1],
  ['khinkali', 81, 22, 'min(17vw,220px)', 9, -650, '1/1', 'cap.khinkali', 0],
  ['dolma', 19, 79, 'min(18vw,240px)', -5, -850, '1/1', 'cap.dolma', 0]
].map((p) => piece(p, p[0].startsWith('hall') ? 'about.hall' : null)).join('')
  + '<div class="stamp" style="left:63%;top:8%" lang="ka" aria-hidden="true">სუფრა</div>'
  + '<div class="apri" aria-hidden="true" style="--sz:min(10vmin,90px);left:7%;top:52%;transform:translateZ(calc((150 + var(--p) * 900) * 1px))"></div>'
  + '<div class="seed" aria-hidden="true" style="width:22px;height:22px;left:58%;top:86%;transform:translateZ(calc((-300 + var(--p) * 900) * 1px))"></div>'
  + '<div class="seed" aria-hidden="true" style="width:14px;height:14px;left:62%;top:90%;transform:translateZ(calc((-300 + var(--p) * 900) * 1px))"></div>';
$('#col2').innerHTML = [
  ['grill-kebab', 19, 27, 'min(26vw,360px)', -6, -200, '4/3', 'cap.grill', 1],
  ['borscht', 81, 24, 'min(19vw,250px)', 7, -520, '1/1', 'cap.borscht', 0],
  ['mushrooms', 84, 74, 'min(19vw,250px)', -8, -300, '1/1', 'cap.mushrooms', 0],
  ['kubdari', 16, 76, 'min(18vw,240px)', 6, -700, '1/1', 'cap.kubdari', 0],
  ['tabaka', 50, 13, 'min(15vw,200px)', -3, -1100, '4/5', 'cap.tabaka', 0],
  ['cheese', 55, 84, 'min(16vw,210px)', 4, -950, '1/1', 'cap.cheese', 0],
  ['hall3', 66, 46, 'min(20vw,280px)', 3, -1400, '4/3', '', 1]
].map((p) => piece(p, p[0] === 'hall3' ? 'cap.hall' : null)).join('');

/* torn paper edges */
document.querySelectorAll('.torn').forEach((el) => {
  const pts = [], j = () => (Math.random() * 2.2).toFixed(2), n = 14;
  for (let i = 0; i <= n; i++) pts.push(`${(i / n * 100).toFixed(1)}% ${j()}%`);
  for (let i = 0; i <= n; i++) pts.push(`${(100 - j()).toFixed(2)}% ${(i / n * 100).toFixed(1)}%`);
  for (let i = n; i >= 0; i--) pts.push(`${(i / n * 100).toFixed(1)}% ${(100 - j()).toFixed(2)}%`);
  for (let i = n; i >= 0; i--) pts.push(`${j()}% ${(i / n * 100).toFixed(1)}%`);
  el.style.clipPath = `polygon(${pts.join(',')})`;
});

/* ---------- ring of signature dishes (prices come live from the menu API) ---------- */
const DISHES = [
  { id: 'chinkali-mix-5-ks', img: 'khinkali', ka: 'ხინკალი', price: 269,
    name: { cs: 'Chinkali', en: 'Khinkali', ru: 'Хинкали' },
    desc: { cs: 'Ručně skládané taštičky se šťavnatým vývarem uvnitř.', en: 'Hand-pleated dumplings with a juicy broth inside.', ru: 'Мешочки ручной лепки с сочным бульоном внутри.' } },
  { id: 'charco', img: 'kharcho', ka: 'ხარჩო', price: 159,
    name: { cs: 'Charčo', en: 'Kharcho', ru: 'Харчо' },
    desc: { cs: 'Hustá gruzínská polévka s hovězím, rýží a rajčaty.', en: 'Thick Georgian beef soup with rice, tomatoes and red pepper.', ru: 'Густой грузинский суп с говядиной, рисом и томатами.' } },
  { id: 'masove-prkno-saslik-mix', img: 'grill-board', ka: 'მწვადი', price: 2349,
    name: { cs: 'Masové prkno – šašlik mix', en: 'Grill board – shashlik mix', ru: 'Мясная доска – ассорти шашлыков' },
    desc: { cs: 'Vepřový, jehněčí a kuřecí šašlik, žebírka, zelenina a omáčky. Pro celou partu.', en: 'Pork, lamb and chicken shashlik, ribs, vegetables and sauces — made for sharing.', ru: 'Шашлык из свинины, баранины и курицы, рёбрышки, овощи и соусы — на компанию.' } },
  { id: 'skmeruli', img: 'shkmeruli', ka: 'შქმერული', price: 499,
    name: { cs: 'Škmeruli', en: 'Shkmeruli', ru: 'Шкмерули' },
    desc: { cs: 'Kuře v smetanovo-česnekové omáčce.', en: 'Chicken in a creamy garlic sauce.', ru: 'Цыплёнок в сливочно-чесночном соусе.' } },
  { id: 'jehneci-saslik', img: 'lamb', ka: 'ცხვრის მწვადი', price: 599,
    name: { cs: 'Jehněčí šašlik', en: 'Lamb shashlik', ru: 'Шашлык из баранины' },
    desc: { cs: 'Jehněčí z ohně s bylinkami, červenou cibulí a adžikou.', en: 'Fire-grilled lamb with herbs, red onion and adjika.', ru: 'Баранина на огне с зеленью, красным луком и аджикой.' } },
  { id: 'napoleon', img: 'napoleon', ka: 'ნაპოლეონი', price: 239,
    name: { cs: 'Napoleon', en: 'Napoleon cake', ru: 'Наполеон' },
    desc: { cs: 'Dezert: křehké listové pláty a jemný vanilkový krém.', en: 'Dessert: crisp puff layers and silky vanilla cream.', ru: 'Десерт: хрустящие слоёные коржи и нежный ванильный крем.' } }
];
function renderRing() {
  $('#ring').innerHTML = DISHES.map((d, i) => `<a class="card" href="menu.html#${d.id}" style="--a:${i * 60}deg"><img src="img/site/${d.img}.webp" alt="" loading="lazy" decoding="async"><span class="ka" lang="ka">${d.ka}</span><h3>${esc(pick(d.name))}</h3><p>${esc(pick(d.desc))}</p><span class="price">${d.price} Kč</span></a>`).join('');
}
renderRing();
api('menu').then((m) => {
  const byId = new Map(m.categories.flatMap((c) => c.items).map((i) => [i.id, i]));
  DISHES.forEach((d) => { const it = byId.get(d.id); if (it) d.price = it.price; });
  renderRing();
}).catch(() => {});

/* ---------- scroll engine ----------
   Scenes follow the real scroll position with a very short ease (time-based, same feel at 60/120 Hz),
   and the loop sleeps when nothing moves. Style values are written only when they change. */
let H = innerHeight, target = scrollY, cur = scrollY, mx = 0, my = 0, tmx = 0, tmy = 0, last = -1, lastLight = null;
let running = false, lastT = 0;
const cache = new WeakMap();
const setVar = (el, k, v) => { let c = cache.get(el); if (!c) cache.set(el, c = {}); if (c[k] !== v) { c[k] = v; el.style.setProperty(k, v); } };
function wake() { if (!running) { running = true; lastT = performance.now(); requestAnimationFrame(frame); } }
function size() { H = innerHeight; track.style.height = ((N - 1) * SPAN * H + H) + 'px'; target = scrollY; wake(); }
size();
addEventListener('resize', size);
addEventListener('scroll', () => { target = scrollY; wake(); }, { passive: true });
addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && !rm) { tmx = e.clientX / innerWidth - 0.5; tmy = e.clientY / innerHeight - 0.5; wake(); } }, { passive: true });
const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v), sm = (v) => v * v * (3 - 2 * v), root = document.documentElement;

function frame(now) {
  const dt = Math.min(64, now - lastT); lastT = now;
  const k = rm ? 1 : 1 - Math.exp(-dt / 60);      // ~60 ms ease: spreads mouse-wheel steps over a few frames, never trails far behind
  cur += (target - cur) * k;
  if (Math.abs(target - cur) < 0.5) cur = target;
  const km = 1 - Math.exp(-dt / 160);
  mx += (tmx - mx) * km; my += (tmy - my) * km;
  if (Math.abs(tmx - mx) < 0.001) mx = tmx;
  if (Math.abs(tmy - my) < 0.001) my = tmy;
  setVar(root, '--mx', mx.toFixed(3)); setVar(root, '--my', my.toFixed(3));
  const t0 = cur / (H * SPAN);
  const active = Math.min(N - 1, Math.max(0, Math.round(t0)));
  scenes.forEach((s, i) => {
    const d = t0 - i;
    const inn = i === 0 ? 1 : sm(cl((d + 1) / 0.75));
    const out = i === N - 1 ? 0 : sm(cl((d - 0.25) / 0.75));
    const vis = inn > 0.001 && out < 0.999;
    setVar(s, 'visibility', vis ? 'visible' : 'hidden');
    if (i === 0) heroPlay(vis);
    s.classList.toggle('act', i === active);
    if (!vis) return;
    // Copy is gone by out=.25 and only appears after in=.75, so two texts never share the screen.
    const c = Math.min(i === 0 ? 1 : cl(inn * 4 - 3), i === N - 1 ? 1 : cl(1 - out * 4));
    setVar(s, '--in', inn.toFixed(4));
    setVar(s, '--out', out.toFixed(4));
    setVar(s, '--c', c.toFixed(3));
    setVar(s, '--p', (rm ? 0 : Math.max(-1, Math.min(1, d))).toFixed(4));
    setVar(s, '--s', (rm ? 1 : sm(cl((d + 0.6) / 0.8))).toFixed(4));
    setVar(s, 'z-index', String(i));
    if (i === 4) s.classList.toggle('full', inn > 0.995 || rm);
  });
  // booking section fold-in
  const r = book.getBoundingClientRect();
  const f = rm ? 1 : cl(1 - (r.top - H * 0.15) / (H * 0.7));
  setVar(fold, '--f', f.toFixed(3));
  const inBook = r.top < H * 0.5;
  const railIdx = inBook ? N : active;
  if (railIdx !== last) { [...rail.children].forEach((b, i) => b.classList.toggle('on', i === railIdx)); last = railIdx; }
  // header and rail switch to their light variant over cream scenes (header keeps its own solid surface either way)
  const light = !inBook && r.top > 70 && scenes[active].classList.contains('light');
  if (light !== lastLight) { top.classList.toggle('light', light); rail.classList.toggle('light', light); lastLight = light; }
  setVar(hint, 'opacity', t0 > 0.2 ? '0' : '1');
  const railOff = t0 < 0.5 || r.bottom < H * 0.4;
  setVar(rail, 'opacity', railOff ? '0' : '1');
  setVar(rail, 'pointer-events', railOff ? 'none' : '');
  if (cur === target && mx === tmx && my === tmy) { running = false; return; } // idle: sleep until the next scroll / mouse move
  requestAnimationFrame(frame);
}

const go = (i) => {
  const y = i >= N ? book.getBoundingClientRect().top + scrollY : i * SPAN * H;
  scrollTo({ top: y, behavior: rm ? 'auto' : 'smooth' });
};
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-go]');
  if (!g) return;
  e.preventDefault();
  go(+g.dataset.go);
  if (+g.dataset.go >= N) setTimeout(() => $('#f-date').focus({ preventScroll: true }), rm ? 0 : 900);
});
addEventListener('keydown', (e) => {
  if (e.target.closest('input,select,textarea,button,[contenteditable]')) return;
  const a = Math.round(cur / (H * SPAN));
  if (cur > (N - 1) * SPAN * H + H * 0.5) return; // let the page scroll normally below the film
  if (e.key === 'PageDown') { e.preventDefault(); go(Math.min(N, a + 1)); }
  if (e.key === 'PageUp') { e.preventDefault(); go(Math.max(0, a - 1)); }
});
// Decode every scene photo once the page is idle, so a scene never decodes its images while it flies in.
const predecode = () => document.querySelectorAll('.stage img').forEach((im) => { im.loading = 'eager'; im.decode?.().catch(() => {}); });
if ('requestIdleCallback' in window) addEventListener('load', () => requestIdleCallback(predecode, { timeout: 2500 }));
else addEventListener('load', () => setTimeout(predecode, 1200));

// hero fire video: plays only while the first scene is on screen; reduced motion keeps the still frame
const heroVideo = $('#heroVideo');
let heroOn = null;
function heroPlay(on) {
  if (!heroVideo || on === heroOn) return;
  heroOn = on;
  if (on && !rm && !document.hidden) heroVideo.play().catch(() => {}); else heroVideo.pause();
}
if (heroVideo && rm) { heroVideo.removeAttribute('autoplay'); heroVideo.pause(); }
document.addEventListener('visibilitychange', () => { const o = heroOn; heroOn = null; heroPlay(o && !document.hidden); });

if (location.hash === '#book') requestAnimationFrame(() => go(N));
else if (location.hash === '#about') requestAnimationFrame(() => go(1));
else if (location.hash === '#gallery') requestAnimationFrame(() => go(4));

/* ---------- booking form ---------- */
const form = $('#bk'), dIn = $('#f-date'), gSel = $('#f-guests'), slotsBox = $('#slots'), slotsMsg = $('#slots-msg'), result = $('#result'), submit = $('#f-submit');
let info = { maxGuests: 12, daysAhead: 60, today: null }, chosen = null, offline = false, reqId = 0;
const pad = (n) => String(n).padStart(2, '0');
const localToday = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; };
const addDays = (iso, k) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const fmtDate = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString(lang === 'cs' ? 'cs-CZ' : lang === 'ru' ? 'ru-RU' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' });

function setupLimits() {
  const today = info.today || localToday();
  dIn.min = today; dIn.max = addDays(today, info.daysAhead);
  if (!dIn.value || dIn.value < dIn.min) dIn.value = today;
  const g = gSel.value || '2';
  gSel.innerHTML = Array.from({ length: info.maxGuests }, (_, i) => `<option value="${i + 1}"${String(i + 1) === g ? ' selected' : ''}>${i + 1}</option>`).join('');
  $('#bigGroups').textContent = t('book.big', { n: info.maxGuests });
}

function staticSlots(date) {
  // Used only in the static preview (no server): every 15 minutes 11:00–21:00, past times disabled.
  const out = []; const now = new Date(); const isToday = date === localToday();
  for (let m = 660; m <= 1260; m += 15) {
    const time = `${pad(m / 60 | 0)}:${pad(m % 60)}`;
    out.push({ time, available: !isToday || m > now.getHours() * 60 + now.getMinutes() + 60 });
  }
  return out;
}

function renderSlots(slots) {
  const avail = slots.filter((s) => s.available);
  if (chosen && !avail.some((s) => s.time === chosen)) chosen = null;
  if (!chosen && avail.length) {
    const pref = avail.find((s) => s.time >= '19:00') || avail[0];
    chosen = pref.time;
  }
  slotsBox.innerHTML = slots.map((s) => `<button type="button" class="slot" role="radio" aria-checked="${s.time === chosen}" ${s.available ? '' : 'disabled'} tabindex="${s.time === chosen ? 0 : -1}" data-time="${s.time}">${s.time}</button>`).join('');
  slotsMsg.textContent = avail.length ? '' : t('f.noSlots');
  const sel = slotsBox.querySelector('[aria-checked=true]');
  if (sel) slotsBox.scrollTop = Math.max(0, sel.offsetTop - 60); // never scrollIntoView: it would move the page
}

async function loadSlots() {
  const id = ++reqId;
  slotsMsg.textContent = t('f.loading');
  let slots;
  if (offline) slots = staticSlots(dIn.value);
  else {
    try { slots = (await api(`availability?date=${encodeURIComponent(dIn.value)}&guests=${gSel.value}`)).slots; }
    catch (e) { if (e.offline) { offline = true; slots = staticSlots(dIn.value); } else { slots = []; } }
  }
  if (id === reqId) renderSlots(slots);
}

slotsBox.addEventListener('click', (e) => {
  const b = e.target.closest('.slot');
  if (!b || b.disabled) return;
  chosen = b.dataset.time;
  slotsBox.querySelectorAll('.slot').forEach((x) => { const on = x === b; x.setAttribute('aria-checked', on); x.tabIndex = on ? 0 : -1; });
  b.focus();
});
slotsBox.addEventListener('keydown', (e) => {
  if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  const list = [...slotsBox.querySelectorAll('.slot:not(:disabled)')];
  const i = list.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  const next = list[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length];
  next.click();
});
dIn.addEventListener('change', loadSlots);
gSel.addEventListener('change', loadSlots);

function fieldError(name, code) {
  const input = form.elements[name];
  const box = $('#e-' + name);
  if (input) input.setAttribute('aria-invalid', code ? 'true' : 'false');
  if (box) box.textContent = code ? t(name === 'phone' && code ? 'err.phone' : (code === 'required' ? 'err.required' : 'err.invalid')) : '';
  if (input && box) input.setAttribute('aria-describedby', box.id);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  result.className = 'result wide'; result.textContent = '';
  const data = Object.fromEntries(new FormData(form));
  data.guests = Number(gSel.value); data.time = chosen; data.lang = lang;
  // client-side checks mirror the server
  let bad = false;
  const nameOk = data.name.trim().length >= 2; fieldError('name', nameOk ? null : 'required'); if (!nameOk) bad = true;
  const phoneOk = /^\+?[0-9 ()-]{7,20}$/.test(data.phone.trim()) && data.phone.replace(/\D/g, '').length >= 7; fieldError('phone', phoneOk ? null : 'invalid'); if (!phoneOk) bad = true;
  const emailOk = !data.email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email); fieldError('email', emailOk ? null : 'invalid'); if (!emailOk) bad = true;
  if (!chosen) { slotsMsg.textContent = t('f.pickTime'); bad = true; }
  if (bad) { form.querySelector('[aria-invalid=true]')?.focus(); return; }

  submit.disabled = true; submit.textContent = t('f.sending');
  const done = (cls, html) => { result.className = 'result wide ' + cls; result.innerHTML = html; result.focus(); };
  try {
    if (offline) throw { offline: true };
    const r = await api('reservations', { method: 'POST', body: JSON.stringify(data) });
    done('ok', esc(t('f.ok', { name: data.name.trim(), date: fmtDate(r.date), time: r.time, guests: r.guests }))
      + `<br><span>${esc(t('f.code'))}: <strong>${esc(r.code)}</strong></span><br><button type="button" class="btn" id="again">${esc(t('f.another'))}</button>`);
    form.querySelectorAll('input:not([type=date]),textarea').forEach((i) => { i.value = ''; });
    loadSlots();
  } catch (err) {
    if (err.offline) done('ok', esc(t('f.demo')));
    else if (err.status === 429) done('bad', esc(t('err.rate')));
    else if (err.status === 422 && err.details) {
      const d = err.details;
      for (const k of ['name', 'phone', 'email']) fieldError(k, d[k] || null);
      if (d.time === 'unavailable') { slotsMsg.textContent = t('err.unavailable'); loadSlots(); }
      if (d.guests === 'too_many') done('bad', esc(t('err.too_many')));
      else if (d.date === 'out_of_range') done('bad', esc(t('err.out_of_range')));
      else if (!d.name && !d.phone && !d.email && !d.time) done('bad', esc(t('err.invalid')));
      form.querySelector('[aria-invalid=true]')?.focus();
    } else done('bad', esc(t('err.server')));
  } finally {
    submit.disabled = false; submit.textContent = t('f.submit');
  }
});
result.addEventListener('click', (e) => { if (e.target.id === 'again') { result.className = 'result wide'; result.textContent = ''; $('#f-name').focus(); } });

api('info').then((r) => { info = { ...info, ...r.booking }; }).catch((e) => { if (e.offline) offline = true; })
  .finally(() => { setupLimits(); loadSlots(); });

/* ---------- today's business lunch (edited in the admin) ---------- */
let lunchData = null;
function renderLunchToday() {
  const box = $('#lunchToday');
  if (!lunchData) return;
  const day = lunchData.days.find((d) => d.date === lunchData.today) || (lunchData.today < lunchData.monday ? lunchData.days[0] : null);
  if (!day || !day.items.length) { box.hidden = true; box.parentElement.classList.remove('has-today'); return; }
  $('#lunchTodayLabel').textContent = t(day.date === lunchData.today ? 'lunch.today' : 'lunch.monday');
  $('#lunchTodayList').innerHTML = day.items.slice(0, 4).map((i) => `<li><small>${esc(t('lunch.k.' + i.kind))}</small><span>${esc(pick(i.name))}</span>${i.price ? `<i>${i.price} Kč</i>` : ''}</li>`).join('');
  box.hidden = false; box.parentElement.classList.add('has-today');
}
api('lunch').catch(demoLunch).then((r) => { lunchData = r; renderLunchToday(); }).catch(() => {});

document.addEventListener('langchange', () => {
  renderLunchToday();
  renderRail(); last = -1; renderRing(); setupLimits(); wake();
  if (slotsMsg.textContent) loadSlots();
});
