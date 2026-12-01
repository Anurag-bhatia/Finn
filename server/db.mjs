import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { createClient } from '@libsql/client';

// One code path for both places the journal runs: a SQLite file on the Mac, or Turso on Vercel.
function connect() {
  if (process.env.TURSO_DATABASE_URL) return createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
  const dir = process.env.DATA_DIR ?? path.join(import.meta.dirname, '..', 'data');
  mkdirSync(dir, { recursive: true });
  return createClient({ url: `file:${process.env.DB_FILE ?? path.join(dir, 'journal.db')}` });
}

const client = connect();

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    phone TEXT NOT NULL UNIQUE,
    pin_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  -- One row per trade, so phone and laptop can edit different trades without clobbering each other.
  CREATE TABLE IF NOT EXISTS trades (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    data TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  -- Each segment's profile, settings, journey, reviews, deleted-trade log: one JSON document each.
  CREATE TABLE IF NOT EXISTS docs (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  CREATE INDEX IF NOT EXISTS trades_by_time ON trades (user_id, updated_at);
  CREATE INDEX IF NOT EXISTS docs_by_time ON docs (user_id, updated_at);
  -- Wrong-PIN lockout. Kept in the database so it holds across serverless instances.
  CREATE TABLE IF NOT EXISTS login_attempts (
    phone TEXT PRIMARY KEY,
    fails INTEGER NOT NULL,
    locked_until INTEGER NOT NULL
  );
  -- NSE reports, kept forever once fetched (past days never change).
  CREATE TABLE IF NOT EXISTS market_files (
    name TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );
  -- Which of the two daily checks (8 pm, 9 pm) already ran.
  CREATE TABLE IF NOT EXISTS market_checks (
    day TEXT NOT NULL,
    hour INTEGER NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (day, hour)
  );
`;

let ready;
/** The database, with the schema in place. */
export function db() {
  ready ??= (async () => {
    await client.execute('PRAGMA foreign_keys = ON');
    await client.executeMultiple(SCHEMA);
    // Documents saved before the Equity segment existed belonged to F&O.
    await client.executeMultiple(`
      UPDATE docs SET key = 'fno.' || key
      WHERE key IN ('settings', 'profile', 'journey', 'reviews', 'deletedLog')
        AND NOT EXISTS (SELECT 1 FROM docs d2 WHERE d2.user_id = docs.user_id AND d2.key = 'fno.' || docs.key);
      DELETE FROM docs WHERE key IN ('settings', 'profile', 'journey', 'reviews', 'deletedLog');
    `);
    return client;
  })();
  return ready;
}

/** First row of a query, or undefined. */
export async function one(sql, args = []) {
  return (await (await db()).execute({ sql, args })).rows[0];
}

export async function all(sql, args = []) {
  return (await (await db()).execute({ sql, args })).rows;
}

export async function run(sql, args = []) {
  return (await db()).execute({ sql, args });
}

/** Indian mobile number → +91XXXXXXXXXX, or null if it isn't one. */
export function normalizePhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

export const validPin = (pin) => typeof pin === 'string' && /^\d{4,6}$/.test(pin);

export function hashPin(pin) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(pin, salt, 32).toString('hex')}`;
}

export function checkPin(pin, stored) {
  const [salt, hash] = String(stored).split(':');
  const got = scryptSync(pin, Buffer.from(salt, 'hex'), 32);
  return timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
