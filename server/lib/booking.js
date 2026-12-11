import { config } from '../config.js';

const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Current date and minutes-of-day in Prague, regardless of server timezone. */
export function pragueNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function allSlots(b = config.booking) {
  const out = [];
  for (let m = toMin(b.firstSlot); m <= toMin(b.lastSlot); m += b.stepMinutes) out.push(toTime(m));
  return out;
}

export const isValidDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** Guests already seated around a slot (reservations overlapping a dining window). */
function guestsAround(db, date, time, b) {
  const t = toMin(time);
  const rows = db.prepare(`SELECT time, guests FROM reservations WHERE date = ? AND status IN ('pending','confirmed','seated')`).all(date);
  return rows.reduce((sum, r) => (Math.abs(toMin(r.time) - t) < b.durationMinutes ? sum + r.guests : sum), 0);
}

export function availability(db, date, guests = 2, now = new Date(), b = config.booking) {
  const today = pragueNow(now);
  const last = addDays(today.date, b.daysAhead);
  if (!isValidDate(date) || date < today.date || date > last) return [];
  return allSlots(b).map((time) => {
    const tooSoon = date === today.date && toMin(time) < today.minutes + b.minLeadMinutes;
    const free = b.seats - guestsAround(db, date, time, b);
    return { time, available: !tooSoon && free >= guests };
  });
}

/** Validates a reservation request; returns { value } or { errors }. */
export function validateReservation(input, db, now = new Date(), b = config.booking) {
  const errors = {};
  const s = (v, max) => (typeof v === 'string' ? v.trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : '');
  const value = {
    date: s(input.date, 10), time: s(input.time, 5), guests: Number.parseInt(input.guests, 10),
    name: s(input.name, 80), phone: s(input.phone, 30), email: s(input.email, 120), note: s(input.note, 500),
    lang: ['cs', 'en', 'ru'].includes(input.lang) ? input.lang : 'cs'
  };
  if (!isValidDate(value.date)) errors.date = 'invalid';
  if (!/^\d{2}:\d{2}$/.test(value.time) || !allSlots(b).includes(value.time)) errors.time = 'invalid';
  if (!Number.isInteger(value.guests) || value.guests < 1) errors.guests = 'invalid';
  else if (value.guests > b.maxGuestsOnline) errors.guests = 'too_many';
  if (value.name.length < 2) errors.name = 'required';
  if (!/^\+?[0-9 ()\-]{7,20}$/.test(value.phone) || value.phone.replace(/\D/g, '').length < 7) errors.phone = 'invalid';
  if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.email)) errors.email = 'invalid';
  if (!errors.date && !errors.time && !errors.guests) {
    const slot = availability(db, value.date, value.guests, now, b).find((x) => x.time === value.time);
    if (!slot) errors.date = 'out_of_range';
    else if (!slot.available) errors.time = 'unavailable';
  }
  return Object.keys(errors).length ? { errors } : { value };
}
