// Forgot your PIN? npm run reset-pin -- 9876543210 1234
// Resets it in the database this machine points at: the local file, or Turso if TURSO_DATABASE_URL is set.
import { hashPin, normalizePhone, one, run, validPin } from './db.mjs';

const [rawPhone, pin] = process.argv.slice(2);
const phone = normalizePhone(rawPhone);
if (!phone || !validPin(pin)) {
  console.error('Usage: npm run reset-pin -- <10-digit mobile> <new 4-6 digit PIN>');
  process.exit(1);
}
const u = await one('SELECT id FROM users WHERE phone = ?', [phone]);
if (!u) {
  console.error(`No account for ${phone}.`);
  process.exit(1);
}
await run('UPDATE users SET pin_hash = ? WHERE id = ?', [hashPin(pin), u.id]);
await run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
await run('DELETE FROM login_attempts WHERE phone = ?', [phone]);
console.log(`PIN reset for ${phone}. Sign in again on each device.`);
