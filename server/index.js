import http from 'node:http';
import crypto from 'node:crypto';
import { config } from './config.js';
import { openDb, seedMenu, getSetting, setSetting } from './db.js';
import { hashPassword, verifyPassword } from './lib/security.js';
import { createApp } from './app.js';
import { sendGuestEmail } from './lib/mail.js';
import { startReminders } from './lib/reminders.js';

const db = openDb();
const added = seedMenu(db);
if (added) console.log(`[db] ${added} menu items added from data/menu.seed.json`);

// Admin password: ADMIN_PASSWORD wins; otherwise generate one on first start and print it once.
if (config.adminPassword) {
  if (!verifyPassword(config.adminPassword, getSetting(db, 'admin_hash'))) setSetting(db, 'admin_hash', hashPassword(config.adminPassword));
} else if (!getSetting(db, 'admin_hash')) {
  const pw = crypto.randomBytes(9).toString('base64url');
  setSetting(db, 'admin_hash', hashPassword(pw));
  console.log(`\n[admin] No ADMIN_PASSWORD set. Generated admin password: ${pw}\n        Log in at /admin and keep it safe (or set ADMIN_PASSWORD).\n`);
}

const server = http.createServer(createApp({ db }));
server.requestTimeout = 15000;
server.headersTimeout = 10000;
startReminders(db, sendGuestEmail);
if (!config.mail.host) console.log('[mail] SMTP_HOST not set: guest emails are off');
server.listen(config.port, config.host, () => console.log(`[http] The Apricot running on http://localhost:${config.port}`));

const stop = () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
