import { addDays, isValidDate } from './booking.js';

export const LUNCH_KINDS = ['soup', 'main', 'dessert', 'drink', 'set'];

/** Monday of the week that contains `date` (YYYY-MM-DD). */
export function mondayOf(date) {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}
export const weekdays = (monday) => [0, 1, 2, 3, 4].map((i) => addDays(monday, i));
export const isWeekend = (date) => [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());

export function getWeek(db, monday) {
  const rows = db.prepare('SELECT date, items FROM lunch_days WHERE date BETWEEN ? AND ?').all(monday, addDays(monday, 4));
  const by = Object.fromEntries(rows.map((r) => [r.date, JSON.parse(r.items)]));
  return weekdays(monday).map((date) => ({ date, items: by[date] || [] }));
}

/** Validates one day's dishes; returns { value } or { errors }. */
export function validateLunchItems(items) {
  if (!Array.isArray(items) || items.length > 12) return { errors: { items: 'invalid' } };
  const s = (v, max) => (typeof v === 'string' ? v.trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : '');
  const errors = {};
  const value = items.map((it, i) => {
    const o = it && typeof it === 'object' ? it : {};
    const name = { cs: s(o.name?.cs, 100), en: s(o.name?.en, 100), ru: s(o.name?.ru, 100) };
    const price = o.price === '' || o.price == null ? 0 : Number(o.price);
    if (!LUNCH_KINDS.includes(o.kind)) errors[`${i}.kind`] = 'invalid';
    if (!name.cs) errors[`${i}.name`] = 'required';
    if (!Number.isInteger(price) || price < 0 || price > 10000) errors[`${i}.price`] = 'invalid';
    return { kind: o.kind, name, price };
  });
  return Object.keys(errors).length ? { errors } : { value };
}

export function saveDay(db, date, items) {
  if (!items.length) { db.prepare('DELETE FROM lunch_days WHERE date = ?').run(date); return; }
  db.prepare(`INSERT INTO lunch_days (date, items, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(date) DO UPDATE SET items = excluded.items, updated_at = excluded.updated_at`).run(date, JSON.stringify(items));
}

export function copyWeek(db, fromMonday, toMonday) {
  const src = getWeek(db, fromMonday);
  let n = 0;
  src.forEach((d, i) => { if (d.items.length) { saveDay(db, addDays(toMonday, i), d.items); n++; } });
  return n;
}

export { isValidDate };
