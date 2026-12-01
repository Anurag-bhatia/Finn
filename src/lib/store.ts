import { get, set } from 'idb-keyval';
import { useSyncExternalStore } from 'react';
import type { AppState, RootState, Segment, Settings } from './types';
import { defaultSettings } from './types';

const KEY = 'nifty-journal-v1';

export function freshState(segment: Segment = 'fno'): AppState {
  return {
    version: 1,
    segment,
    settings: defaultSettings(segment),
    trades: [],
    journey: { currentStage: 1, stageStartedOn: new Date(0).toISOString(), history: [] },
    reviews: {},
    deletedLog: [],
  };
}

export function freshRoot(): RootState {
  return { version: 2, active: 'fno', segments: { fno: freshState('fno'), equity: freshState('equity') } };
}

let root: RootState = freshRoot();
let loaded = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export async function loadState(): Promise<void> {
  try {
    const saved = await get(KEY);
    if (saved) root = migrateRoot(saved);
  } catch (e) {
    console.error('Could not load saved data', e);
  }
  loaded = true;
  emit();
}

function migrateSegment(s: Partial<AppState>, segment: Segment): AppState {
  const settings = { ...defaultSettings(segment), ...s.settings };
  if (!Array.isArray(settings.setups) || settings.setups.length === 0) settings.setups = defaultSettings(segment).setups;
  // Early onboarding builds rounded the risk % to 2 decimals (₹670 instead of ₹667 a trade).
  const p = s.profile;
  if (p && p.capital > 0 && p.tradesPerDay > 0) {
    const daily = (p.dailyLoss / p.capital) * 100;
    const exact = { riskPct: daily / p.tradesPerDay, dailyLossPct: daily, weeklyLossPct: daily * (8.33 / 4), monthlyLossPct: daily * (15 / 4) };
    for (const k of Object.keys(exact) as (keyof typeof exact)[])
      if (Math.abs(settings[k] - exact[k]) < 0.006) settings[k] = Math.round(exact[k] * 1e6) / 1e6;
  }
  const trades = (s.trades ?? []).map((t) => (t.segment ? t : { ...t, segment }));
  return { ...freshState(segment), ...s, segment, settings, trades };
}

/** Accepts the current two-segment shape, or a journal saved before segments existed (that was F&O). */
export function migrateRoot(raw: unknown): RootState {
  const r = raw as Partial<RootState> & Partial<AppState>;
  if (r && r.version === 2 && r.segments) {
    return {
      version: 2,
      active: r.active === 'equity' ? 'equity' : 'fno',
      segments: { fno: migrateSegment(r.segments.fno ?? {}, 'fno'), equity: migrateSegment(r.segments.equity ?? {}, 'equity') },
    };
  }
  return { ...freshRoot(), segments: { fno: migrateSegment(r ?? {}, 'fno'), equity: freshState('equity') } };
}

function commit(next: RootState) {
  root = next;
  emit();
  set(KEY, root).catch((e) => console.error('Could not save', e));
}

// ----- The whole account (both segments). Used by sync, backup and the segment switch. -----
export const getRoot = (): RootState => root;
export const setRootFromSync = (next: RootState): void => commit(next);
export const replaceRoot = (next: unknown): void => commit(migrateRoot(next));
export const setActive = (segment: Segment): void => commit({ ...root, active: segment });

// ----- The segment on screen. Screens read and write only their own journal. -----
export const getState = (): AppState => root.segments[root.active];

export function setState(fn: (s: AppState) => AppState): void {
  const seg = root.active;
  commit({ ...root, segments: { ...root.segments, [seg]: fn(root.segments[seg]) } });
}

export function replaceState(next: AppState): void {
  setState(() => migrateSegment(next, root.active));
}

export function updateSettings(patch: Partial<Settings>): void {
  setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
}

/** Notified after every change; used by sync to push edits. */
export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const sub = (l: () => void) => subscribe(l);
export const useAppState = (): AppState => useSyncExternalStore(sub, getState);
export const useRoot = (): RootState => useSyncExternalStore(sub, getRoot);
export const useLoaded = (): boolean => useSyncExternalStore(sub, () => loaded);
