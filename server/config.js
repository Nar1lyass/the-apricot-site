import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const int = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);

export const config = {
  root,
  port: int(env.PORT, 3000),
  host: env.HOST || '0.0.0.0',
  production: env.NODE_ENV === 'production',
  dbFile: env.DB_FILE || path.join(root, 'data', 'apricot.db'),
  // uploaded dish photos live next to the database (inside the Docker volume)
  uploadsDir: env.UPLOADS_DIR || path.join(path.dirname(env.DB_FILE || path.join(root, 'data', 'apricot.db')), 'uploads'),
  publicDir: path.join(root, 'public'),
  seedFile: path.join(root, 'data', 'menu.seed.json'),
  // Set when the site is served over HTTPS (behind a proxy): enables Secure cookies and HSTS.
  https: env.HTTPS === 'true' || env.NODE_ENV === 'production',
  trustProxy: env.TRUST_PROXY === 'true',
  siteUrl: (env.SITE_URL || 'https://www.the-apricot.com').replace(/\/$/, ''),
  adminPassword: env.ADMIN_PASSWORD || '',
  sessionSecret: env.SESSION_SECRET || '',
  timezone: 'Europe/Prague',
  restaurant: {
    name: 'The Apricot',
    phone: '+420 777 757 884',
    email: 'the.apricot.praha@gmail.com',
    address: 'Havlíčkova 1025/4, 110 00 Nové Město, Praha 1',
    mapsUrl: 'https://maps.app.goo.gl/o8y3bXh4mzp8jcmg6',
    instagram: 'https://www.instagram.com/the.apricot.praha/',
    facebook: 'https://www.facebook.com/p/The-Apricot-Restaurant-61569184587137/',
    deliveryUrl: 'https://the-apricot.choiceqr.com/delivery',
    open: '11:00',
    close: '23:00',
    lunch: 'Mon–Fri 11:00–15:00'
  },
  booking: {
    firstSlot: env.BOOKING_FIRST_SLOT || '11:00',
    lastSlot: env.BOOKING_LAST_SLOT || '21:00',
    stepMinutes: int(env.BOOKING_STEP_MINUTES, 15),
    seats: int(env.BOOKING_SEATS, 60),
    durationMinutes: int(env.BOOKING_DURATION_MINUTES, 120),
    maxGuestsOnline: int(env.BOOKING_MAX_GUESTS, 12),
    daysAhead: int(env.BOOKING_DAYS_AHEAD, 60),
    minLeadMinutes: int(env.BOOKING_MIN_LEAD_MINUTES, 60)
  },
  notify: {
    telegramToken: env.TELEGRAM_BOT_TOKEN || '',
    telegramChatId: env.TELEGRAM_CHAT_ID || '',
    webhookUrl: env.WEBHOOK_URL || ''
  },
  // Guest emails (confirmation, reminder, cancel link). Empty SMTP_HOST = emails off.
  mail: {
    host: env.SMTP_HOST || '',
    port: int(env.SMTP_PORT, 465),
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : undefined,
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || '',
    reminderHour: int(env.REMINDER_HOUR, 10)
  }
};
