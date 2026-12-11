import { config } from '../config.js';
import { pragueNow, addDays } from './booking.js';

/**
 * Day-before reminder: once it is past `hour` o'clock in Prague, every active booking for tomorrow
 * that has an email gets one reminder. Bookings made in the last 6 hours are skipped
 * (the guest has just received the confirmation email).
 */
export async function sendDueReminders(db, mail, now = new Date(), hour = config.mail.reminderHour) {
  const p = pragueNow(now);
  if (p.minutes < hour * 60) return 0;
  const recent = new Date(now.getTime() - 6 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
  const rows = db.prepare(`SELECT * FROM reservations WHERE date = ? AND status IN ('pending','confirmed')
    AND email != '' AND reminder_sent = 0 AND created_at <= ?`).all(addDays(p.date, 1), recent);
  const mark = db.prepare('UPDATE reservations SET reminder_sent = 1 WHERE id = ?');
  for (const r of rows) { mark.run(r.id); await Promise.resolve(mail('reminder', r)).catch(() => {}); }
  return rows.length;
}

export function startReminders(db, mail, everyMs = 10 * 60e3) {
  const tick = () => sendDueReminders(db, mail).catch((e) => console.warn('[mail] reminders failed:', e.message));
  setTimeout(tick, 30e3).unref();
  return setInterval(tick, everyMs).unref();
}
