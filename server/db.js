import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

export function openDb(file = config.dbFile) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      name TEXT NOT NULL, description TEXT NOT NULL,
      price INTEGER NOT NULL, weight TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]', allergens TEXT NOT NULL DEFAULT '[]',
      photo TEXT NOT NULL DEFAULT '', available INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      date TEXT NOT NULL, time TEXT NOT NULL, guests INTEGER NOT NULL,
      name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT 'cs',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','cancelled','seated','no_show')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_res_date ON reservations(date, time);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS lunch_days (
      date TEXT PRIMARY KEY, items TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL
    );
  `);
  // migrations for databases created by earlier versions
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols('categories').includes('grp')) db.exec("ALTER TABLE categories ADD COLUMN grp TEXT NOT NULL DEFAULT 'food'");
  if (!cols('items').includes('variants')) db.exec("ALTER TABLE items ADD COLUMN variants TEXT NOT NULL DEFAULT '[]'");
  const rc = cols('reservations');
  if (!rc.includes('cancel_token')) db.exec("ALTER TABLE reservations ADD COLUMN cancel_token TEXT NOT NULL DEFAULT ''");
  if (!rc.includes('reminder_sent')) db.exec('ALTER TABLE reservations ADD COLUMN reminder_sent INTEGER NOT NULL DEFAULT 0');
  return db;
}

/**
 * Loads data/menu.seed.json into the database.
 * Default: adds categories and items that are not in the database yet (prices edited in the admin stay).
 * force: replaces the whole menu with the seed file.
 */
export function seedMenu(db, seedFile = config.seedFile, { force = false } = {}) {
  const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
  let added = 0;
  db.exec('BEGIN');
  try {
    if (force) db.exec('DELETE FROM items; DELETE FROM categories;');
    const insC = db.prepare('INSERT INTO categories (id, position, name, grp) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET position = excluded.position, grp = excluded.grp');
    const hasI = db.prepare('SELECT 1 FROM items WHERE id = ?');
    // seed photos follow the seed file, but a photo uploaded in the admin (/uploads/…) always wins
    const setPhoto = db.prepare("UPDATE items SET photo = ? WHERE id = ? AND photo != ? AND photo NOT LIKE '/uploads/%'");
    const insI = db.prepare(`INSERT INTO items (id, category_id, position, name, description, price, weight, tags, allergens, photo, variants)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    seed.categories.forEach((c, ci) => {
      insC.run(c.id, ci, JSON.stringify(c.name), c.group || 'food');
      c.items.forEach((it, ii) => {
        if (hasI.get(it.id)) { if (it.photo) setPhoto.run(it.photo, it.id, it.photo); return; }
        insI.run(it.id, c.id, ii, JSON.stringify(it.name), JSON.stringify(it.desc), it.price, it.weight || '',
          JSON.stringify(it.tags || []), JSON.stringify(it.allergens || []), it.photo || '', JSON.stringify(it.variants || []));
        added++;
      });
    });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return added;
}

export function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}
export function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** Secret used to sign nothing sensitive client-side, but kept stable per install. */
export function ensureSecret(db) {
  if (config.sessionSecret) return config.sessionSecret;
  let s = getSetting(db, 'session_secret');
  if (!s) { s = crypto.randomBytes(32).toString('hex'); setSetting(db, 'session_secret', s); }
  return s;
}

export function loadAllergens(seedFile = config.seedFile) {
  return JSON.parse(fs.readFileSync(seedFile, 'utf8')).allergens;
}
