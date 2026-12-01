import { del, get, set } from 'idb-keyval';
import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { freshRoot, getRoot, replaceRoot, setRootFromSync, subscribe } from './store';
import { applyRemote, diff, firstMerge, hasData, type Pull, type Push, type Snapshot } from './sync-core';

const META_KEY = 'nifty-journal-sync-v1';
const PULL_EVERY_MS = 20000;
const RETRY_MS = 10000;

interface Meta {
  owner: string; // phone number whose data this device holds
  cursor: number;
  synced: Snapshot;
}

export interface SyncStatus {
  phase: 'off' | 'syncing' | 'saved' | 'offline';
  pending: number;
  lastSaved?: number;
  message?: string;
}

let meta: Meta | null = null;
let status: SyncStatus = { phase: 'off', pending: 0 };
const statusListeners = new Set<() => void>();
let stopFns: (() => void)[] = [];
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let pushing = false;
let pushAgain = false;
let onSignedOut: () => void = () => {};

// Vercel caps a request or response at 4.5 MB; screenshots ride inside trades, so sync in pieces.
const MAX_PUSH_BYTES = 3 * 1024 * 1024;

/** Every change after `since`, following the server's pages. */
async function pullAll(since: number): Promise<Pull> {
  const out: Pull = { cursor: since, trades: [], docs: {} };
  for (;;) {
    const page = await api.pull<Pull & { more?: boolean }>(out.cursor);
    out.trades.push(...page.trades);
    Object.assign(out.docs, page.docs);
    if (!page.more || page.cursor <= out.cursor) {
      out.cursor = Math.max(out.cursor, page.cursor);
      return out;
    }
    out.cursor = page.cursor;
  }
}

/** Split a push into requests under the size limit (documents go with the first). */
function chunks(body: Push): Push[] {
  const out: Push[] = [];
  let cur: Push = { trades: [], docs: body.docs };
  let size = JSON.stringify(body.docs).length;
  for (const t of body.trades) {
    const n = JSON.stringify(t).length;
    if (cur.trades.length && size + n > MAX_PUSH_BYTES) {
      out.push(cur);
      cur = { trades: [], docs: {} };
      size = 2;
    }
    cur.trades.push(t);
    size += n;
  }
  out.push(cur);
  return out;
}

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  statusListeners.forEach((l) => l());
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      statusListeners.add(l);
      return () => statusListeners.delete(l);
    },
    () => status,
  );
}

/** Phone number whose data is cached on this device, if any. */
export async function cachedOwner(): Promise<string | null> {
  meta = meta ?? ((await get(META_KEY)) as Meta | undefined) ?? null;
  return meta?.owner ?? null;
}

async function saveMeta() {
  if (meta) await set(META_KEY, meta).catch(() => {});
}

function handleError(e: unknown) {
  if (e instanceof ApiError && e.status === 401) {
    stopSync();
    onSignedOut();
    return;
  }
  setStatus({ phase: 'offline', message: e instanceof Error ? e.message : String(e) });
}

/** Start syncing this device with the signed-in account. */
export async function startSync(phone: string, signedOut: () => void): Promise<void> {
  onSignedOut = signedOut;
  stopSync();
  setStatus({ phase: 'syncing' });
  await cachedOwner();

  if (!meta || meta.owner !== phone) {
    const remote = await pullAll(0);
    const local = getRoot();
    // Data made on this device before it had an account joins the first account that signs in.
    const keepLocal = !meta && hasData(local);
    const merged = firstMerge(meta ? { ...freshRoot(), active: local.active } : local, remote, keepLocal);
    meta = { owner: phone, cursor: remote.cursor, synced: merged.synced };
    await saveMeta();
    replaceRoot(merged.state);
  } else {
    await pull();
  }

  const unsub = subscribe(schedulePush);
  const poll = setInterval(() => void pull().catch(handleError), PULL_EVERY_MS);
  const onVisible = () => document.visibilityState === 'visible' && void pull().catch(handleError);
  const onOnline = () => {
    schedulePush();
    void pull().catch(handleError);
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  stopFns = [unsub, () => clearInterval(poll), () => document.removeEventListener('visibilitychange', onVisible), () => window.removeEventListener('online', onOnline)];
  await push();
}

export function stopSync() {
  stopFns.forEach((f) => f());
  stopFns = [];
  clearTimeout(pushTimer);
}

function schedulePush() {
  if (!meta) return;
  setStatus({ pending: diff(getRoot(), meta.synced).count });
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void push(), 600);
}

async function push(): Promise<void> {
  if (!meta) return;
  if (pushing) {
    pushAgain = true;
    return;
  }
  const { push: body, next, count } = diff(getRoot(), meta.synced);
  if (count === 0) {
    setStatus({ phase: 'saved', pending: 0, lastSaved: status.lastSaved ?? Date.now(), message: undefined });
    return;
  }
  pushing = true;
  setStatus({ phase: 'syncing', pending: count });
  try {
    for (const part of chunks(body)) await api.push(part);
    meta.synced = next;
    await saveMeta();
    setStatus({ phase: 'saved', pending: diff(getRoot(), meta.synced).count, lastSaved: Date.now(), message: undefined });
  } catch (e) {
    handleError(e);
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void push(), RETRY_MS);
  } finally {
    pushing = false;
  }
  if (pushAgain) {
    pushAgain = false;
    await push();
  }
}

async function pull(): Promise<void> {
  if (!meta) return;
  const r = await pullAll(meta.cursor);
  const out = applyRemote(getRoot(), meta.synced, r);
  meta.cursor = r.cursor;
  meta.synced = out.synced;
  await saveMeta();
  if (out.changed) setRootFromSync({ ...out.state, active: getRoot().active });
  if (status.phase === 'offline') setStatus({ phase: 'saved', message: undefined });
}

/** Sign out: end the session and clear this device's copy. The data stays on the Mac. */
export async function signOut(): Promise<void> {
  stopSync();
  await push().catch(() => {});
  await api.logout().catch(() => {});
  meta = null;
  await del(META_KEY).catch(() => {});
  replaceRoot(freshRoot());
  setStatus({ phase: 'off', pending: 0, lastSaved: undefined });
}
