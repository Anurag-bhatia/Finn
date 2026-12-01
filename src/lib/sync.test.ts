import { describe, expect, it } from 'vitest';
import { freshRoot, migrateRoot } from './store';
import { applyRemote, diff, firstMerge, snapshotOf, type Pull } from './sync-core';
import type { RootState, Segment, Trade } from './types';

const trade = (id: string, net = 0, segment: Segment = 'fno') => ({ id, segment, status: 'closed', netPnl: net, mistakes: [], audit: [] }) as unknown as Trade;
function root(fno: Trade[] = [], equity: Trade[] = [], patch: (r: RootState) => void = () => {}): RootState {
  const r = freshRoot();
  r.segments.fno.trades = fno;
  r.segments.equity.trades = equity;
  patch(r);
  return r;
}
const pull = (p: Partial<Pull>): Pull => ({ cursor: 1, trades: [], docs: {}, ...p });
const ids = (r: RootState, s: Segment) => r.segments[s].trades.map((t) => [t.id, t.netPnl]);

describe('sync', () => {
  it('finds new, changed and deleted records in both segments', () => {
    const base = root([trade('a'), trade('b')], [trade('e1', 0, 'equity')]);
    const synced = snapshotOf(base);
    const now = root([trade('a', 50), trade('c')], [trade('e1', 0, 'equity')], (r) => (r.segments.equity.settings = { ...r.segments.equity.settings, capital: 1 }));
    const { push, count } = diff(now, synced);
    expect(push.trades.map((t) => [t.id, !!t.data])).toEqual([['a', true], ['c', true], ['b', false]]);
    expect(Object.keys(push.docs)).toEqual(['equity.settings']);
    expect(count).toBe(4);
    expect(diff(base, synced).count).toBe(0);
  });

  it('applies remote changes into the right segment and keeps unpushed local edits', () => {
    const base = root([trade('a'), trade('b')]);
    const synced = snapshotOf(base);
    const local = root([trade('a', 99), trade('b')]); // edited a, not pushed
    const r = pull({
      trades: [
        { id: 'a', deleted: false, data: trade('a', 1) },
        { id: 'b', deleted: true, data: null },
        { id: 'c', deleted: false, data: trade('c', 7, 'equity') },
      ],
    });
    const out = applyRemote(local, synced, r);
    expect(ids(out.state, 'fno')).toEqual([['a', 99]]);
    expect(ids(out.state, 'equity')).toEqual([['c', 7]]);
    expect(diff(out.state, out.synced).push.trades.map((t) => t.id)).toEqual(['a']);
  });

  it('a new device takes the account data; old unprefixed documents count as F&O', () => {
    const settings = { ...freshRoot().segments.fno.settings, capital: 100000 };
    const r = pull({
      trades: [{ id: 'x', deleted: false, data: { ...trade('x', 5), segment: undefined } as Trade }],
      docs: { settings, 'equity.profile': { capital: 50000, dailyLoss: 1000, tradesPerDay: 2, onboardedAt: 'z' } },
    });
    const out = firstMerge(freshRoot(), r, false);
    expect(out.state.segments.fno.settings.capital).toBe(100000);
    expect(out.state.segments.equity.profile?.capital).toBe(50000);
    expect(ids(out.state, 'fno')).toEqual([['x', 5]]);
    expect(diff(out.state, out.synced).push.docs['fno.settings']).toBeUndefined();
  });

  it('pre-account data on this device joins the account', () => {
    const local = root([trade('l1'), trade('shared', 1)], [], (r) => (r.segments.fno.profile = { capital: 5, dailyLoss: 1, tradesPerDay: 1, onboardedAt: 'l' }));
    const r = pull({ trades: [{ id: 'shared', deleted: false, data: trade('shared', 2) }, { id: 'r1', deleted: false, data: trade('r1') }] });
    const out = firstMerge(local, r, true);
    expect(ids(out.state, 'fno').sort()).toEqual([['l1', 0], ['r1', 0], ['shared', 2]]);
    const { push } = diff(out.state, out.synced);
    expect(push.trades.map((t) => t.id)).toEqual(['l1']);
    expect(push.docs['fno.profile']).toBeDefined();
  });

  it('a journal saved before segments existed becomes the F&O segment', () => {
    const old = { version: 1, settings: { capital: 100000 }, trades: [{ id: 'o1', netPnl: 3 }], journey: { currentStage: 2 } };
    const r = migrateRoot(old);
    expect(r.active).toBe('fno');
    expect(r.segments.fno.settings.capital).toBe(100000);
    expect(r.segments.fno.trades[0].segment).toBe('fno');
    expect(r.segments.fno.journey.currentStage).toBe(2);
    expect(r.segments.equity.trades).toEqual([]);
    expect(r.segments.equity.settings.setups).toContain('Breakout');
  });
});
