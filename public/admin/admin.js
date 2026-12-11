const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let csrf = '';
const STATUS = { pending: 'Новая', confirmed: 'Подтверждена', seated: 'Пришли', no_show: 'Не пришли', cancelled: 'Отменена' };
const ACTIONS = [['confirmed', 'Подтвердить'], ['seated', 'Пришли'], ['no_show', 'Не пришли'], ['cancelled', 'Отменить']];

async function call(path, opts = {}) {
  const res = await fetch('/api/admin/' + path, {
    ...opts, credentials: 'same-origin',
    headers: { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== 'login') { showLogin(); throw new Error('unauthorized'); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'error'), data, { status: res.status });
  return data;
}
function toast(msg, bad) {
  const d = document.createElement('div'); d.textContent = msg; if (bad) d.className = 'bad';
  $('#toasts').append(d); setTimeout(() => d.remove(), 3500);
}

/* ---------- auth ---------- */
function showLogin() { $('#app').hidden = true; $('#login').hidden = false; $('#pw').focus(); }
function showApp() { $('#login').hidden = true; $('#app').hidden = false; loadRes(); }
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#loginErr').textContent = '';
  try { const r = await call('login', { method: 'POST', body: JSON.stringify({ password: $('#pw').value }) }); csrf = r.csrf; $('#pw').value = ''; showApp(); }
  catch (err) { $('#loginErr').textContent = err.status === 429 ? 'Слишком много попыток. Подождите 15 минут.' : 'Неверный пароль.'; }
});
$('#logout').addEventListener('click', async () => { try { await call('logout', { method: 'POST' }); } catch {} csrf = ''; showLogin(); });

/* ---------- tabs ---------- */
document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  document.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  for (const t of ['res', 'menu', 'lunch']) $('#p-' + t).hidden = b.dataset.tab !== t;
  if (b.dataset.tab === 'menu' && !menu) loadMenu();
  if (b.dataset.tab === 'lunch' && !lunch) loadLunch();
});

/* ---------- reservations ---------- */
const pragueToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(new Date());
const addDays = (iso, k) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const dayName = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
function setRange(r) {
  const t = pragueToday();
  const map = { today: [t, t], tomorrow: [addDays(t, 1), addDays(t, 1)], week: [t, addDays(t, 6)], month: [t, addDays(t, 29)] };
  [$('#from').value, $('#to').value] = map[r];
  document.querySelectorAll('#range button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.r === r)));
}
setRange('today');
$('#range').addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) { setRange(b.dataset.r); loadRes(); } });
['from', 'to', 'status'].forEach((id) => $('#' + id).addEventListener('change', () => {
  if (id !== 'status') document.querySelectorAll('#range button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  loadRes();
}));
$('#reload').addEventListener('click', () => loadRes());

let lastIds = null;
async function loadRes(quiet) {
  const q = new URLSearchParams({ from: $('#from').value, to: $('#to').value });
  if ($('#status').value) q.set('status', $('#status').value);
  let data;
  try { data = await call('reservations?' + q); } catch { return; }
  const rs = data.reservations;
  const ids = new Set(rs.map((r) => r.id));
  if (quiet && lastIds && [...ids].some((id) => !lastIds.has(id))) toast('Новая бронь!');
  lastIds = ids;
  const live = rs.filter((r) => r.status !== 'cancelled' && r.status !== 'no_show');
  $('#stats').innerHTML = [
    [rs.length, 'броней'], [live.reduce((s, r) => s + r.guests, 0), 'гостей ожидается'],
    [rs.filter((r) => r.status === 'pending').length, 'ждут подтверждения']
  ].map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join('');
  if (!rs.length) { $('#resList').innerHTML = '<p class="empty">Броней за этот период нет.</p>'; return; }
  let html = '', day = '';
  for (const r of rs) {
    if (r.date !== day) { day = r.date; html += `<h2 class="day">${esc(dayName(day))}</h2>`; }
    html += `<article class="r" data-s="${esc(r.status)}" data-id="${r.id}">
      <div class="tm">${esc(r.time)}<small>${r.guests} гост.</small></div>
      <div class="who"><b>${esc(r.name)}</b><a href="tel:${esc(r.phone.replace(/[^+\d]/g, ''))}">${esc(r.phone)}</a>${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}
        <span class="pill">${esc(STATUS[r.status])}</span><span class="pill">${esc(r.code)} · ${esc(r.lang.toUpperCase())}</span>
        ${r.note ? `<br><span class="note">${esc(r.note)}</span>` : ''}</div>
      <div class="act">${ACTIONS.map(([s, l]) => `<button type="button" data-set="${s}" aria-pressed="${r.status === s}">${l}</button>`).join('')}</div></article>`;
  }
  $('#resList').innerHTML = html;
}
$('#resList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-set]'); if (!b) return;
  const art = b.closest('.r');
  const status = b.getAttribute('aria-pressed') === 'true' ? 'pending' : b.dataset.set;
  if (status === 'cancelled' && !confirm('Отменить эту бронь?')) return;
  try { await call('reservations/' + art.dataset.id, { method: 'PATCH', body: JSON.stringify({ status }) }); toast('Статус: ' + STATUS[status]); loadRes(); }
  catch { toast('Не удалось сохранить', true); }
});
setInterval(() => { if (!$('#app').hidden && !document.hidden && !$('#p-res').hidden) loadRes(true); }, 60000);

/* ---------- menu ---------- */
let menu = null;
async function loadMenu() {
  try { menu = await call('menu'); } catch { return; }
  renderMenu();
}
function renderMenu() {
  const q = $('#mq').value.trim().toLowerCase(), onlyHidden = $('#onlyHidden').checked;
  $('#menuList').innerHTML = menu.categories.map((c) => {
    const items = c.items.filter((i) => (!onlyHidden || !i.available) && (!q || (i.name.cs + ' ' + i.name.ru + ' ' + i.name.en).toLowerCase().includes(q)));
    if (!items.length) return '';
    return `<h2 class="mcat">${esc(c.name.ru)} · ${esc(c.name.cs)}</h2>` + items.map((i) => `<div class="mi${i.available ? '' : ' off'}" data-id="${esc(i.id)}">
      <div class="phbox"><button type="button" class="ph" data-photo title="Заменить фото" aria-label="Заменить фото: ${esc(i.name.ru)}">${i.photo ? `<img src="${esc(i.photo)}" alt="" loading="lazy">` : '<span class="noimg">+</span>'}<span class="cam" aria-hidden="true">📷</span></button>${i.photo?.startsWith('/uploads/') ? '<button type="button" class="revert" data-revert title="Вернуть исходное фото">↺ исходное</button>' : ''}</div>
      <div><b>${esc(i.name.ru)}</b><small>${esc(i.name.cs)}${i.weight ? ' · ' + esc(i.weight) : ''}</small></div>
      ${i.variants?.length ? `<div class="vprices">${i.variants.map((v, k) => `<label class="inline"><small>${esc(v.size.ru)}</small><input type="number" min="0" max="100000" step="1" value="${v.price}" data-k="v" data-i="${k}" aria-label="Цена ${esc(i.name.ru)}, ${esc(v.size.ru)}"></label>`).join('')}</div>`
        : `<label class="inline">Kč <input type="number" min="0" max="100000" step="1" value="${i.price}" data-k="price" aria-label="Цена ${esc(i.name.ru)}"></label>`}
      <label class="sw"><input type="checkbox" data-k="available" ${i.available ? 'checked' : ''}> в наличии</label>
      <button class="save" type="button" disabled>Сохранить</button></div>`).join('');
  }).join('') || '<p class="hint">Ничего не найдено.</p>';
}
$('#mq').addEventListener('input', () => menu && renderMenu());
$('#onlyHidden').addEventListener('change', () => menu && renderMenu());
$('#menuList').addEventListener('input', (e) => { const row = e.target.closest('.mi'); if (row) row.querySelector('.save').disabled = false; });
$('#menuList').addEventListener('click', async (e) => {
  const b = e.target.closest('.save'); if (!b) return;
  const row = b.closest('.mi');
  const body = { available: row.querySelector('[data-k=available]').checked };
  const vin = [...row.querySelectorAll('[data-k=v]')];
  if (vin.length) body.variants = vin.map((x) => Number(x.value)); else body.price = Number(row.querySelector('[data-k=price]').value);
  try {
    const it = await call('menu/items/' + encodeURIComponent(row.dataset.id), { method: 'PATCH', body: JSON.stringify(body) });
    const cat = menu.categories.find((c) => c.items.some((i) => i.id === it.id));
    Object.assign(cat.items.find((i) => i.id === it.id), it);
    b.disabled = true; row.classList.toggle('off', !it.available); toast('Сохранено: ' + it.name.ru);
  } catch { toast('Проверьте цену (целое число)', true); }
});

/* ---------- photo upload ---------- */
let photoRow = null;
function findItem(id) { for (const c of menu.categories) { const i = c.items.find((x) => x.id === id); if (i) return i; } return null; }
$('#menuList').addEventListener('click', async (e) => {
  const ph = e.target.closest('[data-photo]');
  if (ph) { photoRow = ph.closest('.mi'); $('#photoFile').value = ''; $('#photoFile').click(); return; }
  const rv = e.target.closest('[data-revert]');
  if (rv && confirm('Вернуть исходное фото?')) {
    const id = rv.closest('.mi').dataset.id;
    try { Object.assign(findItem(id), await call('menu/items/' + encodeURIComponent(id) + '/photo', { method: 'DELETE' })); renderMenu(); toast('Фото возвращено'); }
    catch { toast('Не удалось', true); }
  }
});
/** Resizes in the browser (max 1280px, WebP) so phone photos upload fast. */
async function toWebp(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.84));
  if (blob && blob.type === 'image/webp') return blob;
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86)); // Safari without WebP encoding
}
$('#photoFile').addEventListener('change', async () => {
  const file = $('#photoFile').files[0]; if (!file || !photoRow) return;
  const row = photoRow, id = row.dataset.id;
  row.classList.add('busy');
  try {
    const blob = await toWebp(file);
    const res = await fetch('/api/admin/menu/items/' + encodeURIComponent(id) + '/photo', {
      method: 'POST', credentials: 'same-origin', body: blob, headers: { 'Content-Type': blob.type, 'x-csrf-token': csrf, Accept: 'application/json' }
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { showLogin(); return; }
    if (!res.ok) throw new Error(data.error);
    Object.assign(findItem(id), data); renderMenu(); toast('Фото обновлено: ' + data.name.ru);
  } catch (err) {
    toast(err.message === 'payload_too_large' ? 'Файл слишком большой' : 'Не удалось загрузить фото', true);
  } finally { row.classList.remove('busy'); }
});

/* ---------- business lunch ---------- */
const KINDS = [['soup', 'Суп'], ['main', 'Основное'], ['dessert', 'Десерт'], ['drink', 'Напиток'], ['set', 'Комплекс']];
let lunch = null, week = null;
const shortDay = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
async function loadLunch(w) {
  try { lunch = await call('lunch' + (w ? '?week=' + w : '')); } catch { return; }
  week = lunch.monday; renderLunch();
}
const lunchRow = (it = { kind: 'main', name: {}, price: 0 }) => `<div class="lrow">
  <select data-f="kind" aria-label="Тип">${KINDS.map(([k, l]) => `<option value="${k}"${it.kind === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
  <input data-f="cs" value="${esc(it.name.cs)}" placeholder="Název (CZ) *" aria-label="Название по-чешски" maxlength="100">
  <input data-f="en" value="${esc(it.name.en)}" placeholder="EN" aria-label="Название по-английски" maxlength="100">
  <input data-f="ru" value="${esc(it.name.ru)}" placeholder="RU" aria-label="Название по-русски" maxlength="100">
  <label class="inline"><input data-f="price" type="number" min="0" max="10000" step="1" value="${it.price || ''}" placeholder="0" aria-label="Цена"> Kč</label>
  <button type="button" class="x" data-del aria-label="Удалить строку">×</button></div>`;
function renderLunch() {
  const t = lunch.today;
  $('#wkName').textContent = `${shortDay(week)} – ${shortDay(addDays(week, 4))}`;
  $('#wkNow').setAttribute('aria-pressed', String(lunch.days.some((d) => d.date === t)));
  $('#lunchDays').innerHTML = lunch.days.map((d) => `<article class="lday${d.date === t ? ' today' : ''}${d.date < t ? ' past' : ''}" data-date="${d.date}">
    <header><h2>${esc(dayName(d.date))}</h2>${d.date === t ? '<span class="pill">сегодня</span>' : ''}</header>
    <div class="lrows">${d.items.map(lunchRow).join('') || ''}</div>
    <div class="lfoot"><button type="button" class="btn small ghost" data-add>+ блюдо</button><button type="button" class="save" data-saveday disabled>Сохранить</button></div></article>`).join('');
}
$('#lunchDays').addEventListener('input', (e) => { const d = e.target.closest('.lday'); if (d) d.querySelector('[data-saveday]').disabled = false; });
$('#lunchDays').addEventListener('click', async (e) => {
  const day = e.target.closest('.lday'); if (!day) return;
  if (e.target.closest('[data-add]')) {
    day.querySelector('.lrows').insertAdjacentHTML('beforeend', lunchRow());
    day.querySelector('.lrow:last-child [data-f=cs]').focus(); day.querySelector('[data-saveday]').disabled = false; return;
  }
  if (e.target.closest('[data-del]')) { e.target.closest('.lrow').remove(); day.querySelector('[data-saveday]').disabled = false; return; }
  const save = e.target.closest('[data-saveday]'); if (!save) return;
  const items = [...day.querySelectorAll('.lrow')].map((r) => {
    const v = (f) => r.querySelector(`[data-f=${f}]`).value;
    return { kind: v('kind'), name: { cs: v('cs'), en: v('en'), ru: v('ru') }, price: v('price') === '' ? 0 : Number(v('price')) };
  }).filter((x) => x.name.cs.trim() || x.name.en.trim() || x.name.ru.trim());
  day.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
  try {
    const r = await call('lunch/' + day.dataset.date, { method: 'PUT', body: JSON.stringify({ items }) });
    lunch.days.find((d) => d.date === r.date).items = r.items;
    save.disabled = true; toast('Сохранено: ' + dayName(r.date));
  } catch (err) {
    const rows = day.querySelectorAll('.lrow');
    for (const k of Object.keys(err.details || {})) { const [i, f] = k.split('.'); rows[i]?.querySelector(`[data-f=${f === 'name' ? 'cs' : f}]`)?.setAttribute('aria-invalid', 'true'); }
    toast('Проверьте строки: нужно чешское название и целая цена', true);
  }
});
$('#wkPrev').addEventListener('click', () => loadLunch(addDays(week, -7)));
$('#wkNext').addEventListener('click', () => loadLunch(addDays(week, 7)));
$('#wkNow').addEventListener('click', () => loadLunch());
$('#wkCopy').addEventListener('click', async () => {
  if (lunch.days.some((d) => d.items.length) && !confirm('Заменить дни этой недели меню прошлой недели?')) return;
  try {
    const r = await call('lunch/copy', { method: 'POST', body: JSON.stringify({ from: addDays(week, -7), to: week }) });
    if (!r.copied) { toast('На прошлой неделе меню пустое', true); return; }
    lunch.days = r.days; renderLunch(); toast('Скопировано дней: ' + r.copied);
  } catch { toast('Не удалось', true); }
});

/* ---------- start ---------- */
fetch('/api/admin/me', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
  .then((r) => r.json())
  .then((r) => { if (!r.ok) throw 0; csrf = r.csrf; showApp(); })
  .catch(showLogin);
