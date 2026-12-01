import { dayKey, pnlDay } from './dates';
import { estimateWinLoss } from './plan';
import type { ClosedTrade, Segment, Settings, Trade } from './types';
import { isClosed } from './types';

export function closedSorted(trades: Trade[]): ClosedTrade[] {
  return trades.filter(isClosed).sort((a, b) => a.exitTime.localeCompare(b.exitTime));
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export interface EquityPoint {
  i: number;
  date: string;
  equity: number;
  net: number;
}

export interface Stats {
  n: number;
  wins: number;
  losses: number;
  winRate: number;
  net: number;
  gross: number;
  avgWin: number;
  avgLoss: number; // positive
  payoff: number;
  expectancy: number;
  breakeven: number;
  edge: number;
  avgR: number;
  largestWin: number;
  largestLoss: number;
  longestLosingStreak: number;
  maxDrawdown: number;
  currentDrawdown: number;
  totalCharges: number;
  chargesPctGrossProfit: number;
  ruleRate: number;
  rulesPnl: number;
  brokenPnl: number;
  rulesCount: number;
  equity: EquityPoint[];
  daily: { date: string; net: number }[];
  rolling20: { i: number; winRate: number }[];
}

export function computeStats(ts: ClosedTrade[]): Stats {
  const n = ts.length;
  const winsT = ts.filter((t) => t.result === 'win');
  const lossT = ts.filter((t) => t.result === 'loss');
  const wins = winsT.length;
  const losses = lossT.length;
  const winRate = n ? wins / n : 0;
  const avgWin = wins ? sum(winsT.map((t) => t.netPnl)) / wins : 0;
  const avgLoss = losses ? -sum(lossT.map((t) => t.netPnl)) / losses : 0;
  const payoff = avgLoss > 0 ? avgWin / avgLoss : wins ? Infinity : 0;
  const breakeven = avgWin + avgLoss > 0 ? avgLoss / (avgWin + avgLoss) : 0;

  let equity = 0;
  let peak = 0;
  let maxDD = 0;
  let run = 0;
  let longest = 0;
  const eq: EquityPoint[] = [{ i: 0, date: '', equity: 0, net: 0 }];
  ts.forEach((t, idx) => {
    equity += t.netPnl;
    peak = Math.max(peak, equity);
    maxDD = Math.max(maxDD, peak - equity);
    run = t.result === 'loss' ? run + 1 : 0;
    longest = Math.max(longest, run);
    eq.push({ i: idx + 1, date: pnlDay(t), equity, net: t.netPnl });
  });

  const byDay = new Map<string, number>();
  for (const t of ts) byDay.set(pnlDay(t), (byDay.get(pnlDay(t)) ?? 0) + t.netPnl);

  const rolling20: { i: number; winRate: number }[] = [];
  for (let i = 20; i <= n; i++) {
    const w = ts.slice(i - 20, i).filter((t) => t.result === 'win').length;
    rolling20.push({ i, winRate: w / 20 });
  }

  const followed = ts.filter((t) => t.rulesFollowed);
  const broken = ts.filter((t) => !t.rulesFollowed);
  const totalCharges = sum(ts.map((t) => t.charges.total));
  const grossProfit = sum(ts.map((t) => Math.max(0, t.grossPnl)));

  return {
    n,
    wins,
    losses,
    winRate,
    net: sum(ts.map((t) => t.netPnl)),
    gross: sum(ts.map((t) => t.grossPnl)),
    avgWin,
    avgLoss,
    payoff,
    expectancy: winRate * avgWin - (1 - winRate) * avgLoss,
    breakeven,
    edge: winRate - breakeven,
    avgR: n ? sum(ts.map((t) => t.rMultiple)) / n : 0,
    largestWin: wins ? Math.max(...winsT.map((t) => t.netPnl)) : 0,
    largestLoss: losses ? Math.min(...lossT.map((t) => t.netPnl)) : 0,
    longestLosingStreak: longest,
    maxDrawdown: maxDD,
    currentDrawdown: peak - equity,
    totalCharges,
    chargesPctGrossProfit: grossProfit > 0 ? totalCharges / grossProfit : 0,
    ruleRate: n ? followed.length / n : 0,
    rulesPnl: sum(followed.map((t) => t.netPnl)),
    brokenPnl: sum(broken.map((t) => t.netPnl)),
    rulesCount: followed.length,
    equity: eq,
    daily: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, net]) => ({ date, net })),
    rolling20,
  };
}

/** Section 6C coach numbers. Falls back to planned-RR estimates under 20 trades. */
export interface Coach {
  enoughData: boolean;
  avgWin: number;
  avgLoss: number;
  breakeven: number;
  requiredWR: number; // for the monthly goal; Infinity if no trades left
  targetWR: number;
  edge: number;
  goalRemaining: number;
  tradesLeft: number;
}

export function coach(all: Stats, monthNet: number, s: Settings, maxRisk: number, tradesLeft: number, segment: Segment = 'fno'): Coach {
  const enoughData = all.n >= 20 && all.avgWin > 0 && all.avgLoss > 0;
  const est = estimateWinLoss(s, maxRisk, segment);
  const avgWin = enoughData ? all.avgWin : est.avgWin;
  const avgLoss = enoughData ? all.avgLoss : est.avgLoss;
  const breakeven = enoughData ? all.breakeven : est.breakeven;
  const goalRemaining = Math.max(0, s.monthlyGoal - monthNet);
  const requiredWR =
    goalRemaining <= 0
      ? 0
      : tradesLeft > 0
        ? (goalRemaining + tradesLeft * avgLoss) / (tradesLeft * (avgWin + avgLoss))
        : Infinity;
  return {
    enoughData,
    avgWin,
    avgLoss,
    breakeven,
    requiredWR,
    targetWR: Math.max(breakeven + 0.05, requiredWR),
    edge: all.n ? all.winRate - breakeven : 0,
    goalRemaining,
    tradesLeft,
  };
}

/** F5: how many more wins. */
export function consecutiveWinsToTarget(n: number, w: number, target: number): number {
  if (target >= 1) return Infinity;
  if (n > 0 && w / n >= target) return 0;
  return Math.max(0, Math.ceil((target * n - w) / (1 - target) - 1e-9));
}

export function winsFor(amount: number, avgWin: number): number {
  if (amount <= 0) return 0;
  if (avgWin <= 0) return Infinity;
  return Math.ceil(amount / avgWin);
}

/** F9: MAE / MFE insights. */
export interface Excursions {
  withData: number;
  moneyLeft: number;
  earlyExits: ClosedTrade[];
  maeBuckets: { label: string; count: number }[]; // winners only
  reach: { r1: number; r2: number; r3: number }; // share of trades
}

export function excursions(ts: ClosedTrade[]): Excursions {
  const d = ts.filter((t) => t.mfeR !== undefined && t.maeR !== undefined);
  const earlyExits = d.filter((t) => t.result === 'win' && (t.mfeR ?? 0) >= 2 && t.rMultiple < 1.5);
  const moneyLeft = sum(
    earlyExits.map((t) => {
      const target = t.settingsSnapshot.minRR;
      return Math.max(0, Math.min(t.mfeR ?? 0, target) - t.rMultiple) * t.plannedRisk;
    }),
  );
  const edges = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const winners = d.filter((t) => t.result === 'win');
  const maeBuckets = edges.slice(0, -1).map((lo, i) => ({
    label: `${lo.toFixed(1)}–${edges[i + 1].toFixed(1)}R`,
    count: winners.filter((t) => {
      const m = Math.max(0, t.maeR ?? 0);
      return m >= lo && (i === edges.length - 2 ? m <= 9 : m < edges[i + 1]);
    }).length,
  }));
  const share = (r: number) => (d.length ? d.filter((t) => (t.mfeR ?? 0) >= r).length / d.length : 0);
  return { withData: d.length, moneyLeft, earlyExits, maeBuckets, reach: { r1: share(1), r2: share(2), r3: share(3) } };
}

export function filterByDay(ts: ClosedTrade[], key: string) {
  return ts.filter((t) => pnlDay(t) === key);
}

export const today = () => dayKey(new Date());
