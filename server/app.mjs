// The journal's API. The same handler runs on the Mac (server/index.mjs) and as a Vercel Function (api/index.mjs).
import { randomBytes } from 'node:crypto';
import { all, checkPin, db, hashPin, normalizePhone, one, run, sha256, validPin } from './db.mjs';
import { marketData } from './market.mjs';

const SESSION_DAYS = 90;
const MAX_BODY = 20 * 1024 * 1024;
// Vercel caps a response at 4.5 MB, so a full sync with screenshots is sent in pages.
const PAGE_BYTES = 3 * 1024 * 1024;
// Each segment's documents: fno.settings, equity.profile, ...
const DOC_KEY = /^(fno|equity)\.(settings|profile|journey|reviews|deletedLog)$/;
const LOCK_TRIES = 5;
const LOCK_MS = 5 * 60 * 1000;

/** Numbers allowed to create an account (comma-separated). Unset = anyone, which is fine on a Mac at home. */
const allowed = () =>
  (process.env.ALLOWED_PHONES ?? '')
    .split(',')
    .map(normalizePhone)
    .filter(Boolean);

export function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  // Vercel may have read and parsed the body already.
  if (req.body !== undefined) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body ?? {};
    try {
      return JSON.parse(String(req.body) || '{}');
    } catch {
      throw Object.assign(new Error('Bad JSON'), { status: 400 });
    }
  }
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Too large'), { status: 413 });
    chunks.push(c);
  }
  try {
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
  } catch {
    throw Object.assign(new Error('Bad JSON'), { status: 400 });
  }
}

function cookieToken(req) {
  const m = /(?:^|;\s*)nj_session=([a-f0-9]{64})/.exec(req.headers.cookie ?? '');
  return m ? m[1] : null;
}

const secure = (req) => (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');

async function currentUser(req) {
  const t = cookieToken(req);
  if (!t) return undefined;
  return one('SELECT u.id, u.phone FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', [sha256(t), Date.now()]);
}

async function startSession(req, res, userId, phone) {
  const token = randomBytes(32).toString('hex');
  await run('DELETE FROM sessions WHERE expires_at <= ?', [Date.now()]);
  await run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [sha256(token), userId, Date.now() + SESSION_DAYS * 864e5]);
  send(res, 200, { phone }, { 'Set-Cookie': `nj_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure(req)}` });
}

const api = {
  async 'GET /api/me'(req, res) {
    const u = await currentUser(req);
    return u ? send(res, 200, { phone: u.phone }) : send(res, 401, { error: 'Not signed in' });
  },

  async 'POST /api/auth/check'(req, res) {
    const phone = normalizePhone((await readJson(req)).phone);
    if (!phone) return send(res, 400, { error: 'Enter a 10-digit Indian mobile number.' });
    send(res, 200, { phone, registered: !!(await one('SELECT 1 FROM users WHERE phone = ?', [phone])) });
  },

  async 'POST /api/auth/register'(req, res) {
    const body = await readJson(req);
    const phone = normalizePhone(body.phone);
    if (!phone) return send(res, 400, { error: 'Enter a 10-digit Indian mobile number.' });
    const list = allowed();
    if (list.length && !list.includes(phone)) return send(res, 403, { error: 'This journal is private. This number cannot create an account.' });
    if (!validPin(body.pin)) return send(res, 400, { error: 'The PIN must be 4 to 6 digits.' });
    if (await one('SELECT 1 FROM users WHERE phone = ?', [phone])) return send(res, 409, { error: 'This number already has an account. Enter its PIN.' });
    const r = await run('INSERT INTO users (phone, pin_hash, created_at) VALUES (?, ?, ?)', [phone, hashPin(body.pin), new Date().toISOString()]);
    await startSession(req, res, Number(r.lastInsertRowid), phone);
  },

  async 'POST /api/auth/login'(req, res) {
    const body = await readJson(req);
    const phone = normalizePhone(body.phone) ?? 'invalid';
    const a = (await one('SELECT fails, locked_until FROM login_attempts WHERE phone = ?', [phone])) ?? { fails: 0, locked_until: 0 };
    if (Number(a.locked_until) > Date.now()) {
      const mins = Math.ceil((Number(a.locked_until) - Date.now()) / 60000);
      return send(res, 429, { error: `Too many wrong PINs. Try again in ${mins} minute${mins > 1 ? 's' : ''}.` });
    }
    const u = await one('SELECT id, phone, pin_hash FROM users WHERE phone = ?', [phone]);
    if (!u || typeof body.pin !== 'string' || !checkPin(body.pin, u.pin_hash)) {
      const fails = Number(a.fails) + 1;
      const locked = fails >= LOCK_TRIES;
      await run(
        'INSERT INTO login_attempts (phone, fails, locked_until) VALUES (?, ?, ?) ON CONFLICT (phone) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until',
        [phone, locked ? 0 : fails, locked ? Date.now() + LOCK_MS : 0],
      );
      const left = LOCK_TRIES - fails;
      return send(res, 401, { error: locked ? 'Too many wrong PINs. Try again in 5 minutes.' : `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.` });
    }
    await run('DELETE FROM login_attempts WHERE phone = ?', [phone]);
    await startSession(req, res, Number(u.id), u.phone);
  },

  async 'POST /api/auth/logout'(req, res) {
    const t = cookieToken(req);
    if (t) await run('DELETE FROM sessions WHERE token_hash = ?', [sha256(t)]);
    send(res, 200, {}, { 'Set-Cookie': `nj_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure(req)}` });
  },

  /** End-of-day snapshot, option OI and participant positions from NSE's published reports. */
  async 'GET /api/market'(req, res, url) {
    if (!(await currentUser(req))) return send(res, 401, { error: 'Not signed in' });
    const p = url.searchParams;
    const valid = (d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
    try {
      send(res, 200, await marketData({ date: valid(p.get('date')), symbol: p.get('symbol') ?? 'NIFTY', expiry: valid(p.get('expiry')) }));
    } catch (e) {
      console.error('market data', e);
      send(res, 502, { error: "Couldn't get NSE's reports right now. Try again in a while." });
    }
  },

  /** What changed after `since`, oldest first, in pages of about 3 MB (`more` says there is another page). */
  async 'GET /api/sync'(req, res, url) {
    const u = await currentUser(req);
    if (!u) return send(res, 401, { error: 'Not signed in' });
    const since = Number(url.searchParams.get('since')) || 0;
    const rows = await all(
      `SELECT 't' AS kind, id AS k, data, deleted, updated_at FROM trades WHERE user_id = ? AND updated_at > ?
       UNION ALL
       SELECT 'd', key, data, 0, updated_at FROM docs WHERE user_id = ? AND updated_at > ?
       ORDER BY updated_at`,
      [u.id, since, u.id, since],
    );
    const trades = [];
    const docs = {};
    let cursor = since;
    let bytes = 0;
    let more = false;
    for (const r of rows) {
      const size = r.data ? String(r.data).length : 0;
      if (bytes > 0 && bytes + size > PAGE_BYTES) {
        more = true;
        break;
      }
      bytes += size;
      cursor = Number(r.updated_at);
      if (r.kind === 't') trades.push({ id: r.k, deleted: !!Number(r.deleted), data: r.data ? JSON.parse(r.data) : null });
      else docs[r.k] = JSON.parse(r.data);
    }
    send(res, 200, { cursor, more, trades, docs });
  },

  /** Save changed trades (data null = deleted) and documents. Last write wins per record. */
  async 'POST /api/sync'(req, res) {
    const u = await currentUser(req);
    if (!u) return send(res, 401, { error: 'Not signed in' });
    const body = await readJson(req);
    const trades = (Array.isArray(body.trades) ? body.trades : []).filter((t) => typeof t?.id === 'string' && t.id);
    const docs = Object.entries(body.docs && typeof body.docs === 'object' ? body.docs : {}).filter(([k, v]) => DOC_KEY.test(k) && v !== undefined);
    // Each write gets a time strictly later than anything this user already has, so a sync cursor never skips one.
    const latest = await one(
      'SELECT MAX(m) AS m FROM (SELECT MAX(updated_at) AS m FROM trades WHERE user_id = ? UNION ALL SELECT MAX(updated_at) FROM docs WHERE user_id = ?)',
      [u.id, u.id],
    );
    let last = Number(latest?.m ?? 0);
    const stamp = () => (last = Math.max(Date.now(), last + 1));
    const statements = [
      ...trades.map((t) => ({
        sql: `INSERT INTO trades (user_id, id, data, deleted, updated_at) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT (user_id, id) DO UPDATE SET data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at`,
        args: [u.id, t.id, t.data ? JSON.stringify(t.data) : null, t.data ? 0 : 1, stamp()],
      })),
      ...docs.map(([key, data]) => ({
        sql: `INSERT INTO docs (user_id, key, data, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT (user_id, key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        args: [u.id, key, JSON.stringify(data), stamp()],
      })),
    ];
    if (statements.length) await (await db()).batch(statements, 'write');
    send(res, 200, { saved: statements.length });
  },
};

/** Handle an API request; returns false if the path isn't part of the API. */
export async function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://local');
  const handler = api[`${req.method} ${url.pathname}`];
  try {
    if (handler) await handler(req, res, url);
    else if (url.pathname.startsWith('/api/')) send(res, 404, { error: 'Not found' });
    else return false;
  } catch (e) {
    if (!res.headersSent) send(res, e.status ?? 500, { error: e.status ? e.message : 'Server error' });
    if (!e.status) console.error(e);
  }
  return true;
}
