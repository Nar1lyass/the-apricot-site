import { config } from '../config.js';

/** Sends a new-reservation alert to Telegram and/or a webhook. Never throws. */
export async function notifyReservation(r, cfg = config.notify) {
  const head = r.event === 'cancelled' ? '❌ Cancelled by guest · The Apricot' : '🍑 New reservation · The Apricot';
  const text = [
    head,
    `#${r.code} · ${r.date} ${r.time} · ${r.guests} guests`,
    `${r.name} · ${r.phone}${r.email ? ' · ' + r.email : ''}`,
    r.note ? `Note: ${r.note}` : ''
  ].filter(Boolean).join('\n');
  const jobs = [];
  if (cfg.telegramToken && cfg.telegramChatId) {
    jobs.push(fetch(`https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.telegramChatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000)
    }));
  }
  if (cfg.webhookUrl) {
    jobs.push(fetch(cfg.webhookUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: r.event === 'cancelled' ? 'reservation.cancelled' : 'reservation.created', reservation: r, text }),
      signal: AbortSignal.timeout(8000)
    }));
  }
  const results = await Promise.allSettled(jobs);
  for (const x of results) {
    if (x.status === 'rejected') console.warn('[notify] failed:', x.reason?.message || x.reason);
    else if (!x.value.ok) console.warn('[notify] HTTP', x.value.status);
  }
}
