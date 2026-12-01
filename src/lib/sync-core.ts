import type { AppState, RootState, Segment, Trade } from './types';
import { SEGMENTS, segmentOf } from './types';

/** Each segment's parts stored as one JSON document each on the server, as "fno.settings" etc. */
export const DOC_KEYS = ['settings', 'profile', 'journey', 'reviews', 'deletedLog'] as const;
export type DocKey = (typeof DOC_KEYS)[number];
const docKey = (seg: Segment, k: DocKey) => `${seg}.${k}`;

/** What the server last confirmed, as JSON strings, so changes can be found by comparison. */
export interface Snapshot {
  trades: Record<string, string>;
  docs: Record<string, string>;
}

export interface Pull {
  cursor: number;
  trades: { id: string; deleted: boolean; data: Trade | null }[];
  docs: Record<string, unknown>;
}

export interface Push {
  trades: { id: string; data: Trade | null }[];
  docs: Record<string, unknown>;
}

const json = (v: unknown) => JSON.stringify(v ?? null);
/** Documents saved before segments existed have no prefix; they were F&O. */
const normalizeKey = (k: string) => (k.includes('.') ? k : `fno.${k}`);

function flatten(r: RootState): { trades: Trade[]; docs: Record<string, unknown> } {
  const trades: Trade[] = [];
  const docs: Record<string, unknown> = {};
  for (const seg of SEGMENTS) {
    const s = r.segments[seg];
    trades.push(...s.trades);
    for (const k of DOC_KEYS) if (s[k] !== undefined) docs[docKey(seg, k)] = s[k];
  }
  return { trades, docs };
}

function unflatten(base: RootState, trades: Trade[], docs: Record<string, unknown>): RootState {
  const segments = { ...base.segments };
  for (const seg of SEGMENTS) {
    const s: AppState = { ...segments[seg], trades: trades.filter((t) => segmentOf(t) === seg) };
    for (const k of DOC_KEYS) {
      const key = docKey(seg, k);
      if (key in docs) (s as unknown as Record<string, unknown>)[k] = docs[key];
    }
    segments[seg] = s;
  }
  return { ...base, segments };
}

export function snapshotOf(r: RootState): Snapshot {
  const f = flatten(r);
  return {
    trades: Object.fromEntries(f.trades.map((t) => [t.id, json(t)])),
    docs: Object.fromEntries(Object.entries(f.docs).map(([k, v]) => [k, json(v)])),
  };
}

/** Local changes the server hasn't seen. Returns the push and the snapshot to keep once it succeeds. */
export function diff(r: RootState, synced: Snapshot): { push: Push; next: Snapshot; count: number } {
  const f = flatten(r);
  const now = snapshotOf(r);
  const push: Push = { trades: [], docs: {} };
  for (const t of f.trades) if (now.trades[t.id] !== synced.trades[t.id]) push.trades.push({ id: t.id, data: t });
  for (const id of Object.keys(synced.trades)) if (!(id in now.trades)) push.trades.push({ id, data: null });
  for (const [k, v] of Object.entries(now.docs)) if (v !== synced.docs[k]) push.docs[k] = f.docs[k];
  return { push, next: now, count: push.trades.length + Object.keys(push.docs).length };
}

/**
 * Apply changes from the server. A record edited here and not yet pushed is left alone:
 * it goes up on the next push and wins (last write wins).
 */
export function applyRemote(local: RootState, synced: Snapshot, r: Pull): { state: RootState; synced: Snapshot; changed: boolean } {
  const mine = snapshotOf(local);
  const f = flatten(local);
  const trades = new Map(f.trades.map((t) => [t.id, t]));
  const docs = { ...f.docs };
  const nextSynced: Snapshot = { trades: { ...synced.trades }, docs: { ...synced.docs } };
  let changed = false;

  for (const rt of r.trades) {
    if (mine.trades[rt.id] !== synced.trades[rt.id]) continue; // unpushed local edit
    if (rt.deleted || !rt.data) {
      if (trades.delete(rt.id)) changed = true;
      delete nextSynced.trades[rt.id];
    } else {
      trades.set(rt.id, rt.data);
      nextSynced.trades[rt.id] = json(rt.data);
      changed = changed || mine.trades[rt.id] !== nextSynced.trades[rt.id];
    }
  }

  for (const [rawKey, value] of Object.entries(r.docs)) {
    const k = normalizeKey(rawKey);
    if (mine.docs[k] !== synced.docs[k]) continue;
    const v = json(value);
    if (v !== mine.docs[k]) changed = true;
    docs[k] = value;
    nextSynced.docs[k] = v;
  }
  return { state: unflatten(local, [...trades.values()], docs), synced: nextSynced, changed };
}

/**
 * First sign-in on a device. If this device already has journal data from before it had an
 * account, that data joins the account: trades from both sides are kept, and the account's own
 * settings and profile win where it has them. A fresh device simply takes the account's data.
 */
export function firstMerge(local: RootState, r: Pull, keepLocal: boolean): { state: RootState; synced: Snapshot } {
  const start = keepLocal ? local : unflatten(local, [], flatten(local).docs);
  // Treat everything local as clean so whatever the account has overwrites it...
  const res = applyRemote(start, snapshotOf(start), r);
  // ...then forget whatever the account doesn't have, so it gets pushed up.
  const live = new Set(r.trades.filter((t) => !t.deleted).map((t) => t.id));
  const remoteDocs = new Set(Object.keys(r.docs).map(normalizeKey));
  const synced: Snapshot = {
    trades: Object.fromEntries(Object.entries(res.synced.trades).filter(([id]) => live.has(id))),
    docs: Object.fromEntries(Object.entries(res.synced.docs).filter(([k]) => remoteDocs.has(k))),
  };
  return { state: res.state, synced };
}

/** Whether this device holds any journal data worth keeping. */
export const hasData = (r: RootState) => SEGMENTS.some((s) => r.segments[s].trades.length > 0 || !!r.segments[s].profile);
