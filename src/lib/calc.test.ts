import { describe, expect, it } from 'vitest';
import { checkBreakers, streakState } from './breakers';
import { calcCharges, limits } from './charges';
import { gateProgress } from './journey';
import { mistakeCosts } from './leaks';
import { runSizer } from './sizer';
import { coach, computeStats, consecutiveWinsToTarget, excursions, winsFor } from './stats';
import { buildOpenTrade, settle } from './trade';
import type { ClosedTrade, Mistake } from './types';
import { DEFAULT_SETTINGS as S } from './types';

const lim = limits(S);
const baseInput = { direction: 'CE' as const, niftyEntry: 24000, niftyStop: 23988, niftyTarget: 24080, bufferPts: 3, premium: 120, delta: 0.5, lots: 2 };
const ctx = { maxRisk: lim.maxRisk, blockedReasons: [], streakMode: false };

let seq = 0;
function mkTrade(netTarget: 'win' | 'loss', opts: { date?: string; mistakes?: Mistake[]; lots?: number; exit?: number } = {}): ClosedTrade {
  const r = runSizer({ ...baseInput, lots: opts.lots ?? 1 }, S, ctx)!;
  const now = new Date(`${opts.date ?? '2026-12-01'}T10:${String(seq++ % 60).padStart(2, '0')}:00`);
  const open = buildOpenTrade({ input: baseInput, result: r, lots: opts.lots ?? 1, strike: 24000, expiry: '2026-12-02', setup: 'Other', settings: S, streakMode: false, tradesToday: 0, now });
  const exit = opts.exit ?? (netTarget === 'win' ? 140 : r.stopPrem);
  return settle(open, { exitPremium: exit, exitReason: 'manual', rulesFollowed: true, mistakes: opts.mistakes ?? [], setup: 'Other', note: '', bestPremium: Math.max(exit, 120), worstPremium: Math.min(exit, 120) }, now);
}

describe('settings-derived limits (6B)', () => {
  it('matches the PRD starting values', () => {
    expect(lim.maxRisk).toBe(1200);
    expect(lim.dailyLimit).toBe(2400);
    expect(Math.round(lim.weeklyLimit)).toBe(4998);
    expect(lim.monthlyLimit).toBe(9000);
    expect(lim.defaultQty).toBe(130);
  });
});

describe('charges', () => {
  it('computes a round trip', () => {
    const c = calcCharges(S, 100, 120, 130);
    expect(c.brokerage).toBe(40);
    expect(c.stt).toBeCloseTo(120 * 130 * 0.0015, 6);
    expect(c.stamp).toBeCloseTo(100 * 130 * 0.00003, 6);
    expect(c.gst).toBeCloseTo((40 + c.exchange + c.sebi) * 0.18, 6);
    // 40 + 23.40 STT + 10.02 exch + 0.03 SEBI + 0.39 stamp + 9.01 GST
    expect(c.total).toBeCloseTo(82.85, 2);
  });
});

describe('F1 sizer', () => {
  it('stop, risk, targets', () => {
    const r = runSizer(baseInput, S, ctx)!;
    expect(r.stopPts).toBe(15);
    expect(r.premRisk).toBeCloseTo(8, 6); // 15 × 0.5 + 0.5
    expect(r.stopPrem).toBeCloseTo(112, 6);
    expect(r.chartRR).toBeCloseTo((80 * 0.5) / 8, 6);
    expect(r.target2).toBeCloseTo(120 + 16 + r.charges.total / r.qty, 6);
  });
  it('trades 2 lots when it fits', () => {
    const r = runSizer(baseInput, S, ctx)!;
    expect(r.rupeeRisk).toBeLessThanOrEqual(1200);
    expect(r.verdict.label).toBe('TRADE 2 LOTS');
  });
  it('drops to 1 lot on a wider stop', () => {
    const r = runSizer({ ...baseInput, niftyStop: 23975, niftyTarget: 24120 }, S, ctx)!;
    expect(r.verdict.label).toBe('TRADE 1 LOT');
  });
  it('skips a stop that is too wide and reports the max swing', () => {
    const r = runSizer({ ...baseInput, niftyStop: 23940 }, S, ctx)!;
    expect(r.verdict.label).toBe('SKIP: stop too wide');
    expect(r.maxSwing).toBeGreaterThan(25);
    expect(r.maxSwing).toBeLessThan(36);
    // At exactly the max affordable stop, 1 lot risk ≈ max risk
    expect(r.riskByLots[1]).toBeGreaterThan(1200);
  });
  it('skips when chart RR is below minimum', () => {
    const r = runSizer({ ...baseInput, niftyTarget: 24020 }, S, ctx)!;
    expect(r.verdict.label).toBe('SKIP: RR below minimum');
  });
  it('blocks on a circuit breaker', () => {
    const r = runSizer(baseInput, S, { ...ctx, blockedReasons: ['Done for today'] })!;
    expect(r.verdict.kind).toBe('BLOCKED');
  });
});

describe('F5 wins needed', () => {
  it('PRD example: 20 trades, 9 wins, target 55% → 5', () => {
    expect(consecutiveWinsToTarget(20, 9, 0.55)).toBe(5);
  });
  it('0 when already there', () => {
    expect(consecutiveWinsToTarget(20, 12, 0.55)).toBe(0);
  });
  it('wins to goal', () => {
    expect(winsFor(10000, 2400)).toBe(5);
    expect(winsFor(-5, 2400)).toBe(0);
  });
});

describe('trade settle + stats', () => {
  it('a stop-out loses about planned risk; R ≈ −1', () => {
    const t = mkTrade('loss', { lots: 1 });
    expect(t.result).toBe('loss');
    expect(t.rMultiple).toBeGreaterThan(-1.01);
    expect(t.rMultiple).toBeLessThan(-0.9);
    expect(t.maeR).toBeCloseTo((120 - t.exitPremium) / 8, 6);
  });
  it('payoff, breakeven, expectancy', () => {
    const ts = [mkTrade('win'), mkTrade('loss'), mkTrade('loss')];
    const st = computeStats(ts);
    expect(st.winRate).toBeCloseTo(1 / 3, 6);
    expect(st.breakeven).toBeCloseTo(st.avgLoss / (st.avgWin + st.avgLoss), 6);
    expect(st.expectancy).toBeCloseTo((1 / 3) * st.avgWin - (2 / 3) * st.avgLoss, 6);
    expect(st.longestLosingStreak).toBe(2);
    expect(st.maxDrawdown).toBeCloseTo(st.avgLoss * 2, 6);
  });
  it('coach estimates from planned RR under 20 trades', () => {
    const c = coach(computeStats([mkTrade('win')]), 0, S, 1200, 40);
    expect(c.enoughData).toBe(false);
    // Charges come out of the 1:2 win, so breakeven sits just above 1/3
    expect(c.breakeven).toBeGreaterThan(1 / 3);
    expect(c.breakeven).toBeLessThan(0.36);
    expect(c.requiredWR).toBeCloseTo((10000 + 40 * c.avgLoss) / (40 * (c.avgWin + c.avgLoss)), 6);
  });
});

describe('F10 mistake cost', () => {
  it('revenge costs the whole result', () => {
    const t = mkTrade('loss', { mistakes: ['revenge'] });
    expect(mistakeCosts(t).revenge).toBeCloseTo(-t.netPnl, 6);
  });
  it('moved stop costs loss beyond plan', () => {
    const t = mkTrade('loss', { mistakes: ['moved stop'], exit: 90 });
    expect(mistakeCosts(t)['moved stop']).toBeCloseTo(-t.netPnl - t.plannedRisk, 6);
  });
});

describe('F9 excursions', () => {
  it('flags early exits and money left', () => {
    const t = { ...mkTrade('win', { exit: 128 }), mfeR: 2.5 }; // r ≈ +1
    const e = excursions([t]);
    expect(e.earlyExits).toHaveLength(1);
    expect(e.moneyLeft).toBeCloseTo((2 - t.rMultiple) * t.plannedRisk, 6);
  });
});

describe('F11 + F3 breakers', () => {
  it('3 losses → streak mode; a win ends it', () => {
    const ls = [mkTrade('loss'), mkTrade('loss'), mkTrade('loss')];
    expect(streakState(ls, S, '2026-12-02').active).toBe(true);
    expect(streakState([...ls, mkTrade('win')], S, '2026-12-02').active).toBe(false);
  });
  it('2 compliant reduced-size trades end streak mode', () => {
    const inMode = () => ({ ...mkTrade('loss'), streakMode: true });
    const ls = [mkTrade('loss'), mkTrade('loss'), mkTrade('loss'), inMode(), inMode()];
    expect(streakState(ls.slice(0, 4), S, '2026-12-02').active).toBe(true);
    expect(streakState(ls, S, '2026-12-02').active).toBe(false);
  });
  it('2 red days → half day', () => {
    const ts = [mkTrade('loss', { date: '2026-11-27' }), mkTrade('loss', { date: '2026-11-30' })];
    expect(streakState(ts, S, '2026-12-01').halfDay).toBe(true);
  });
  it('daily limit: one full loss is fine, a bigger one blocks', () => {
    const now = new Date('2026-12-01T11:00:00');
    const one = [mkTrade('loss', { lots: 2 })];
    const ok = checkBreakers(one, one, S, lim, now, 1200, { cooldownActive: false });
    expect(one[0].netPnl).toBeLessThan(-1000);
    expect(ok.reasons).toHaveLength(0);
    const big = [mkTrade('loss', { lots: 2, exit: 108 })];
    const st = checkBreakers(big, big, S, lim, now, 1200, { cooldownActive: false });
    expect(st.reasons.map((r) => r.code)).toContain('daily');
  });
  it('trade count limit', () => {
    const now = new Date('2026-12-01T11:00:00');
    const two = [mkTrade('win'), mkTrade('win')];
    const st = checkBreakers(two, two, S, lim, now, 1200, { cooldownActive: false });
    expect(st.reasons[0].code).toBe('trades');
  });
  it('cooldown after loss when active', () => {
    const t = mkTrade('loss');
    const now = new Date(new Date(t.exitTime).getTime() + 5 * 60000);
    const st = checkBreakers([t], [t], S, lim, now, 0, { cooldownActive: true });
    expect(st.reasons.map((r) => r.code)).toContain('cooldown');
  });
});

describe('journey gate', () => {
  it('stage 1 passes after stage1Length trades', () => {
    const ts = Array.from({ length: 30 }, () => mkTrade('win'));
    const g = gateProgress({ currentStage: 1, stageStartedOn: new Date(0).toISOString(), history: [] }, ts, S, lim, new Date());
    expect(g.passed).toBe(true);
  });
});

describe('win rate needed', () => {
  it('is breakeven at zero profit and rises with the goal', async () => {
    const { winRateFor } = await import('./plan');
    expect(winRateFor(0, 42, 2400, 1200)).toBeCloseTo(1 / 3, 6);
    // ₹7,560 over 42 trades = ₹180 a trade → (180 + 1200) / 3600
    expect(winRateFor(7560, 42, 2400, 1200)).toBeCloseTo(1380 / 3600, 6);
    expect(winRateFor(100, 0, 2400, 1200)).toBe(Infinity);
  });
});

describe('onboarding plan', () => {
  it('₹60,000 capital and ₹2,400 a day reproduces the PRD defaults', async () => {
    const { buildPlan } = await import('./plan');
    const p = buildPlan({ capital: 60000, dailyLoss: 2400, tradesPerDay: 2 }, S);
    expect(p.settings.riskPct).toBe(2);
    expect(p.settings.dailyLossPct).toBe(4);
    expect(p.settings.weeklyLossPct).toBeCloseTo(8.33, 6);
    expect(p.settings.monthlyLossPct).toBe(15);
    expect(p.riskPerTrade).toBe(1200);
    expect(p.monthlyLimit).toBe(9000);
    // 1:2 with charges: breakeven a little above 1/3
    expect(p.breakevenWR).toBeGreaterThan(1 / 3);
    expect(p.breakevenWR).toBeLessThan(0.36);
    // 40% × win − 60% × 1200, over 42 trades
    expect(p.realistic.monthly).toBeCloseTo(42 * (0.4 * p.avgWin - 0.6 * 1200), 6);
    expect(p.scenarios[0].monthly).toBeLessThan(p.scenarios[3].monthly);
    expect(p.settings.maxTradesPerDay).toBe(2);
  });
  it('splits the daily loss across the trades you take', async () => {
    const { buildPlan } = await import('./plan');
    const one = buildPlan({ capital: 60000, dailyLoss: 2400, tradesPerDay: 1 }, S);
    const four = buildPlan({ capital: 60000, dailyLoss: 2400, tradesPerDay: 4 }, S);
    expect(one.riskPerTrade).toBe(2400);
    expect(one.settings.riskPct).toBe(4);
    expect(four.riskPerTrade).toBe(600);
    const three = buildPlan({ capital: 100000, dailyLoss: 2000, tradesPerDay: 3 }, S);
    // ₹2,000 ÷ 3 = ₹666.67, and the saved % must give that back, not ₹670
    expect((100000 * three.settings.riskPct!) / 100).toBeCloseTo(666.67, 1);
    expect(four.tradesPerMonth).toBe(84);
    expect(four.warnings.some((w) => w.includes('4 trades a day'))).toBe(true);
  });
  it('warns when the daily loss is too big a share of capital', async () => {
    const { buildPlan } = await import('./plan');
    expect(buildPlan({ capital: 50000, dailyLoss: 5000, tradesPerDay: 2 }, S).warnings.length).toBeGreaterThan(0);
  });
});

describe('equity', () => {
  it('intraday charges: brokerage capped at ₹20, STT on sell only', async () => {
    const { calcEquityCharges } = await import('./charges');
    const { DEFAULT_EQUITY_SETTINGS: E } = await import('./types');
    const c = calcEquityCharges(E, 1000, 1010, 100, 'intraday'); // ₹1L each way
    expect(c.brokerage).toBe(40); // 0.03% of ₹1L = ₹30 → capped at ₹20 per order
    expect(c.stt).toBeCloseTo(101000 * 0.00025, 6);
    expect(c.stamp).toBeCloseTo(100000 * 0.00003, 6);
    expect(c.dp).toBe(0);
    const d = calcEquityCharges(E, 1000, 1010, 100, 'delivery');
    expect(d.brokerage).toBe(0);
    expect(d.stt).toBeCloseTo(201000 * 0.001, 6);
    expect(d.dp).toBe(15.34);
  });

  it('sizes shares from risk, capped by capital', async () => {
    const { runEquitySizer } = await import('./equitySizer');
    const { DEFAULT_EQUITY_SETTINGS: E } = await import('./types');
    const ctx = { maxRisk: 1000, blockedReasons: [], streakMode: false, capital: 100000 };
    const r = runEquitySizer({ side: 'long', product: 'intraday', entry: 500, stop: 495, target: 515 }, E, ctx)!;
    expect(r.riskPerShare).toBeCloseTo(5.05, 6);
    expect(r.qty).toBeGreaterThan(180);
    expect(r.qty).toBeLessThan(198);
    expect(r.verdict.label).toBe(`BUY ${r.qty} SHARES`);
    // Delivery: no leverage, ₹1L buys at most 200 shares at ₹500
    const cap = runEquitySizer({ side: 'long', product: 'delivery', entry: 500, stop: 499, target: 503 }, E, ctx)!;
    expect(cap.qty).toBe(200);
    expect(cap.warnings.some((w) => w.includes('Your capital limits'))).toBe(true);
    // Short is intraday only
    const sh = runEquitySizer({ side: 'short', product: 'swing', entry: 500, stop: 505, target: 485 }, E, ctx)!;
    expect(sh.verdict.label).toBe('SKIP: short is intraday only');
  });

  it('a short wins when price falls, and MAE/MFE follow the direction', async () => {
    const { runEquitySizer } = await import('./equitySizer');
    const { buildEquityTrade, settle } = await import('./trade');
    const { DEFAULT_EQUITY_SETTINGS: E } = await import('./types');
    const input = { side: 'short' as const, product: 'intraday' as const, entry: 500, stop: 505, target: 485 };
    const r = runEquitySizer(input, E, { maxRisk: 1000, blockedReasons: [], streakMode: false, capital: 100000 })!;
    const t = buildEquityTrade({ input, result: r, symbol: 'infy', qty: r.qty, setup: 'Breakout', settings: E, streakMode: false, tradesToday: 0, now: new Date('2026-12-01T10:00:00') });
    expect(t.symbol).toBe('INFY');
    expect(t.targetPremium).toBeLessThan(500);
    const c = settle(t, { exitPremium: 490, exitReason: 'target', worstPremium: 503, bestPremium: 488, rulesFollowed: true, mistakes: [], setup: 'Breakout', note: '' }, new Date('2026-12-01T11:00:00'));
    expect(c.grossPnl).toBeCloseTo(10 * r.qty, 6);
    expect(c.result).toBe('win');
    expect(c.maeR).toBeCloseTo(3 / r.riskPerShare, 6);
    expect(c.mfeR).toBeCloseTo(12 / r.riskPerShare, 6);
  });

  it("a swing trade's P&L lands on the day it closes", async () => {
    const { pnlDay } = await import('./dates');
    expect(pnlDay({ date: '2026-12-01', exitTime: '2026-12-04T10:00:00' })).toBe('2026-12-04');
    expect(pnlDay({ date: '2026-12-01' })).toBe('2026-12-01');
  });
});
