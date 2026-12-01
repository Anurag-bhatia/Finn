// End-of-day market data from the daily reports NSE publishes for download
// (archives.nseindia.com). Each file is fetched once with a plain request and kept in the
// database: past days never change, so NSE is asked for any given file only once.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { all, one, run } from './db.mjs';

const ARCHIVE = 'https://archives.nseindia.com/content';
const pad = (n) => String(n).padStart(2, '0');
const ddmmyyyy = (d) => `${pad(d.getDate())}${pad(d.getMonth() + 1)}${d.getFullYear()}`;
const yyyymmdd = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const FILES = {
  participants: (d) => ({ url: `${ARCHIVE}/nsccl/fao_participant_oi_${ddmmyyyy(d)}.csv`, file: `participants-${iso(d)}.csv` }),
  indices: (d) => ({ url: `${ARCHIVE}/indices/ind_close_all_${ddmmyyyy(d)}.csv`, file: `indices-${iso(d)}.csv` }),
  bhavcopy: (d) => ({ url: `${ARCHIVE}/fo/BhavCopy_NSE_FO_0_0_0_${yyyymmdd(d)}_F_0000.csv.zip`, file: `options-${iso(d)}.json` }),
};

const missing = new Set(); // urls NSE didn't have (a holiday, or today's not published yet)
const inflight = new Map();
// Today's reports are only requested by the scheduled 8 pm / 9 pm checks, never by opening the tab.
let scheduledCheck = false;

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`NSE returned ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** A report for one day: from disk if we have it, otherwise from NSE once. Null if NSE has none. */
async function report(kind, d, transform = (buf) => buf.toString('utf8')) {
  const { url, file } = FILES[kind](d);
  const saved = await one('SELECT body FROM market_files WHERE name = ?', [file]);
  if (saved) return String(saved.body);
  if (iso(d) === ist().day && !scheduledCheck) return null;
  if (missing.has(url)) return null;
  if (!inflight.has(url))
    inflight.set(
      url,
      (async () => {
        try {
          const buf = await download(url);
          if (!buf) {
            missing.add(url);
            return null;
          }
          const text = transform(buf);
          await run('INSERT OR REPLACE INTO market_files (name, body, fetched_at) VALUES (?, ?, ?)', [file, text, new Date().toISOString()]);
          return text;
        } finally {
          inflight.delete(url);
        }
      })(),
    );
  return inflight.get(url);
}

/** The one file in a zip archive, using the central directory (works with streamed zips too). */
function unzipSingle(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Bad zip');
  const cd = buf.readUInt32LE(eocd + 16);
  const method = buf.readUInt16LE(cd + 10);
  const size = buf.readUInt32LE(cd + 20);
  const local = buf.readUInt32LE(cd + 42);
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + size);
  return method === 0 ? data : inflateRawSync(data);
}

function csvRows(text) {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => l.split(',').map((c) => c.replace(/^"+|"+$/g, '').trim()));
}

const OPTION_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY'];

/** Keep only index options of the symbols we chart, in a compact form. */
function compactBhavcopy(zip) {
  const [head, ...rows] = csvRows(unzipSingle(zip).toString('utf8'));
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  const out = {};
  for (const r of rows) {
    if (r[col.FinInstrmTp] !== 'IDO' || !OPTION_SYMBOLS.includes(r[col.TckrSymb])) continue;
    const sym = (out[r[col.TckrSymb]] ??= { underlying: Number(r[col.UndrlygPric]), lot: Number(r[col.NewBrdLotQty]) || 1, rows: [] });
    sym.rows.push([r[col.XpryDt], Number(r[col.StrkPric]), r[col.OptnTp], Number(r[col.OpnIntrst]), Number(r[col.ChngInOpnIntrst]), Number(r[col.ClsPric]), Number(r[col.TtlTradgVol])]);
  }
  return JSON.stringify(out);
}

const SECTORS = ['Nifty Auto', 'Nifty Bank', 'Nifty Financial Services', 'Nifty FMCG', 'Nifty IT', 'Nifty Media', 'Nifty Metal', 'Nifty Pharma', 'Nifty PSU Bank', 'Nifty Private Bank', 'Nifty Realty', 'Nifty Energy', 'Nifty Healthcare Index', 'Nifty Consumer Durables', 'Nifty Oil & Gas'];
const HEADLINE = ['Nifty 50', 'Nifty Bank', 'India VIX', 'Nifty Midcap 100', 'Nifty Smallcap 100', 'Nifty Financial Services'];

function parseIndices(text) {
  const [head, ...rows] = csvRows(text);
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  const byName = new Map();
  for (const r of rows) {
    const name = r[col['Index Name']];
    if (!byName.has(name))
      byName.set(name, {
        name,
        open: Number(r[col['Open Index Value']]),
        high: Number(r[col['High Index Value']]),
        low: Number(r[col['Low Index Value']]),
        close: Number(r[col['Closing Index Value']]),
        change: Number(r[col['Points Change']]),
        changePct: Number(r[col['Change(%)']]),
        pe: Number(r[col['P/E']]) || null,
      });
  }
  return {
    headline: HEADLINE.map((n) => byName.get(n)).filter(Boolean),
    sectors: SECTORS.map((n) => byName.get(n)).filter(Boolean).sort((a, b) => b.changePct - a.changePct),
  };
}

const PARTICIPANTS = ['Client', 'DII', 'FII', 'Pro'];

function parseParticipants(text) {
  const rows = csvRows(text);
  const hi = rows.findIndex((r) => r[0] === 'Client Type');
  const head = rows[hi];
  const col = (name) => head.findIndex((h) => h.replace(/\s+/g, ' ').trim() === name);
  const out = {};
  for (const r of rows.slice(hi + 1)) {
    if (!PARTICIPANTS.includes(r[0])) continue;
    const v = (name) => Number(r[col(name)]) || 0;
    out[r[0]] = {
      futLong: v('Future Index Long'),
      futShort: v('Future Index Short'),
      callLong: v('Option Index Call Long'),
      callShort: v('Option Index Call Short'),
      putLong: v('Option Index Put Long'),
      putShort: v('Option Index Put Short'),
      stockFutLong: v('Future Stock Long'),
      stockFutShort: v('Future Stock Short'),
    };
  }
  return out;
}

function optionChain(compact, symbol, wantExpiry, dayIso) {
  const s = JSON.parse(compact)[symbol];
  if (!s) return null;
  const expiries = [...new Set(s.rows.map((r) => r[0]))].sort();
  // After the close on expiry day, that expiry is done: default to the next one.
  const expiry = expiries.includes(wantExpiry) ? wantExpiry : (expiries.find((x) => x > dayIso) ?? expiries[0]);
  const strikes = new Map();
  for (const [x, k, type, oi, chg, close, vol] of s.rows) {
    if (x !== expiry) continue;
    const row = strikes.get(k) ?? { strike: k, ce: 0, pe: 0, ceChg: 0, peChg: 0, ceLtp: 0, peLtp: 0, ceVol: 0, peVol: 0 };
    const p = type === 'CE' ? 'ce' : 'pe';
    row[p] += oi / s.lot;
    row[`${p}Chg`] += chg / s.lot;
    row[`${p}Ltp`] = close;
    row[`${p}Vol`] += vol;
    strikes.set(k, row);
  }
  const all = [...strikes.values()].sort((a, b) => a.strike - b.strike);
  const totalCe = all.reduce((a, r) => a + r.ce, 0);
  const totalPe = all.reduce((a, r) => a + r.pe, 0);
  const totalCeChg = all.reduce((a, r) => a + r.ceChg, 0);
  const totalPeChg = all.reduce((a, r) => a + r.peChg, 0);
  // Max pain: the expiry price at which option buyers' total payout is smallest.
  let maxPain = null;
  let least = Infinity;
  for (const { strike: K } of all) {
    const pain = all.reduce((a, r) => a + r.ce * Math.max(0, K - r.strike) + r.pe * Math.max(0, r.strike - K), 0);
    if (pain < least) [least, maxPain] = [pain, K];
  }
  // Chart the strikes around the money; far strikes are noise.
  const step = all.length > 1 ? Math.min(...all.slice(1).map((r, i) => r.strike - all[i].strike).filter((d) => d > 0)) : 50;
  const near = all.filter((r) => Math.abs(r.strike - s.underlying) <= step * 15);
  // Resistance and support: the biggest call and put OI near the money, where it matters for the next move.
  const top = (k) => near.reduce((b, r) => (r[k] > (b?.[k] ?? -1) ? r : b), null)?.strike ?? null;
  return {
    symbol,
    expiry,
    expiries,
    underlying: s.underlying,
    lot: s.lot,
    strikes: near,
    pcr: totalCe > 0 ? totalPe / totalCe : null,
    maxPain,
    callWall: top('ce'),
    putWall: top('pe'),
    totalCe,
    totalPe,
    totalCeChg,
    totalPeChg,
  };
}

/** Weekdays back from `from` (inclusive), newest first. */
function weekdaysBack(from, n) {
  const out = [];
  const d = new Date(from);
  d.setHours(12, 0, 0, 0);
  while (out.length < n) {
    if (d.getDay() !== 0 && d.getDay() !== 6) out.push(new Date(d));
    d.setDate(d.getDate() - 1);
  }
  return out;
}

/** Newest trading day (up to `date`) for which NSE has published the participant report. */
async function latestDay(upTo) {
  for (const d of weekdaysBack(upTo, 10)) if (await report('participants', d)) return d;
  return null;
}

export async function marketData({ date, symbol = 'NIFTY', expiry, historyDays = 10 }) {
  const upTo = date ? new Date(`${date}T12:00:00`) : new Date();
  const day = await latestDay(upTo);
  if (!day) return { error: 'NSE has not published any reports for the last two weeks.' };

  const [indices, participants, bhav] = await Promise.all([
    report('indices', day),
    report('participants', day),
    report('bhavcopy', day, compactBhavcopy),
  ]);

  const history = [];
  for (const d of weekdaysBack(day, historyDays + 5)) {
    if (history.length >= historyDays) break;
    const text = await report('participants', d);
    if (text) history.push({ date: iso(d), ...parseParticipants(text) });
  }

  return {
    date: iso(day),
    snapshot: indices ? parseIndices(indices) : null,
    participants: participants ? parseParticipants(participants) : null,
    history: history.reverse(),
    options: bhav ? optionChain(bhav, OPTION_SYMBOLS.includes(symbol) ? symbol : 'NIFTY', expiry, iso(day)) : null,
    symbols: OPTION_SYMBOLS,
    source: 'NSE daily reports (archives.nseindia.com), end of day',
    updatedAt: (await one('SELECT fetched_at FROM market_files WHERE name = ?', [FILES.participants(day).file]))?.fetched_at ?? null,
    schedule: scheduleStatus(),
  };
}

// ---------- Daily refresh ----------
// NSE publishes the day's reports after the close. On weekdays the journal checks once at 8 pm IST
// and, only if they aren't all in, once more at 9 pm. Never more than those two a day: each check is
// recorded in the database before it runs, so a restart or a repeated trigger can't repeat one.
// On the Mac a timer drives the checks; on Vercel, Vercel Schedules call checkSlot().

const SLOTS = [20, 21]; // IST hours
let lastResult = null;

export const ist = (d = new Date()) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: 'numeric', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekend: parts.weekday === 'Sat' || parts.weekday === 'Sun' };
};

async function haveDay(dayIso) {
  const d = new Date(`${dayIso}T12:00:00`);
  const names = [FILES.participants(d).file, FILES.indices(d).file, FILES.bhavcopy(d).file];
  const rows = await all(`SELECT name FROM market_files WHERE name IN (?, ?, ?)`, names);
  return rows.length === names.length;
}

/** { "2026-12-02": [20, 21] }: which checks already ran on which day. */
async function loadChecks() {
  const out = {};
  for (const r of await all('SELECT day, hour FROM market_checks ORDER BY day, hour')) (out[r.day] ??= []).push(Number(r.hour));
  return out;
}

/** Record a check; false if it was already recorded (so it must not run again). */
async function recordCheck(day, hour) {
  const r = await run('INSERT OR IGNORE INTO market_checks (day, hour, at) VALUES (?, ?, ?)', [day, hour, new Date().toISOString()]);
  await run("DELETE FROM market_checks WHERE day < date('now', '-14 days')");
  return r.rowsAffected > 0;
}

/** The one place today's reports are requested from NSE. */
async function scheduledFetch(day, hour) {
  // Recorded before fetching, so a crash, restart or duplicate trigger can't repeat it.
  if (!(await recordCheck(day, hour))) return;
  for (const kind of Object.keys(FILES)) missing.delete(FILES[kind](new Date(`${day}T12:00:00`)).url);
  scheduledCheck = true;
  try {
    await marketData({});
    lastResult = (await haveDay(day)) ? `${hour}:00 check: got ${day}` : `${hour}:00 check: ${day} not published yet`;
  } catch (e) {
    lastResult = `${hour}:00 check failed: ${e.message}`;
  } finally {
    scheduledCheck = false;
  }
  console.log(`[market] ${lastResult}`);
}

/** Run the check for the slot `at` falls in (IST), if it is one of the two and hasn't run. */
export async function checkSlot(at = new Date()) {
  const now = ist(at);
  if (now.weekend || !SLOTS.includes(now.hour)) return;
  const done = (await loadChecks())[now.day] ?? [];
  if (done.includes(now.hour) || done.length >= SLOTS.length) return;
  if (await haveDay(now.day)) return; // got everything at 8 pm: skip 9 pm
  await scheduledFetch(now.day, now.hour);
}

const tick = () => checkSlot(new Date());

function scheduleStatus() {
  return { lastResult, rule: 'Weekdays at 8 pm IST, and at 9 pm only if the reports were not in at 8' };
}

/** Reports saved on disk by earlier versions: move them into the database instead of downloading again. */
async function importDiskCache() {
  const dir = path.join(process.env.DATA_DIR ?? path.join(import.meta.dirname, '..', 'data'), 'market');
  if (!existsSync(dir)) return;
  let n = 0;
  for (const name of await readdir(dir)) {
    if (!/^(participants|indices|options)-\d{4}-\d{2}-\d{2}\.(csv|json)$/.test(name)) continue;
    if (await one('SELECT 1 FROM market_files WHERE name = ?', [name])) continue;
    await run('INSERT INTO market_files (name, body, fetched_at) VALUES (?, ?, ?)', [name, await readFile(path.join(dir, name), 'utf8'), new Date().toISOString()]);
    n++;
  }
  try {
    const checks = JSON.parse(await readFile(path.join(dir, 'checks.json'), 'utf8'));
    for (const [day, hours] of Object.entries(checks)) for (const h of hours) await run('INSERT OR IGNORE INTO market_checks (day, hour, at) VALUES (?, ?, ?)', [day, h, new Date().toISOString()]);
  } catch {}
  if (n) console.log(`[market] moved ${n} saved reports into the database`);
}

/** On the Mac: a timer for the two evening checks, plus a catch-up for past days at startup. */
export function startMarketSchedule() {
  setTimeout(async () => {
    try {
      await importDiskCache();
      const m = await marketData({});
      console.log(`[market] startup: latest saved close is ${m.date ?? 'none'}`);
    } catch (e) {
      console.error('[market] startup catch-up failed', e.message);
    }
  }, 5000);
  setInterval(() => void tick().catch((e) => console.error('[market]', e.message)), 60000);
}

export const _test = { tick, loadChecks };
