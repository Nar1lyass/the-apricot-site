// Usage: npm run reset-password -- "new password"
import { openDb, setSetting } from './db.js';
import { hashPassword } from './lib/security.js';

const pw = process.argv[2];
if (!pw || pw.length < 8) { console.error('Give a new password of at least 8 characters: npm run reset-password -- "new password"'); process.exit(1); }
const db = openDb();
setSetting(db, 'admin_hash', hashPassword(pw));
db.exec('DELETE FROM sessions');
console.log('Admin password updated; all admin sessions were signed out.');
