import { calcCharges, chargesFor } from './charges';
import { dayKey } from './dates';
import { totalMistakeCost } from './leaks';
import type { EquityInput, EquityResult } from './equitySizer';
import type { SizerInput, SizerResult } from './sizer';
import type { ClosedTrade, Emotion, ExitReason, Mistake, Settings, Setup, Trade } from './types';
import { dirOf } from './types';

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export interface OpenParams {
  input: SizerInput;
  result: SizerResult;
  lots: number;
  strike: number;
  expiry: string;
  setup: Setup;
  settings: Settings;
  streakMode: boolean;
  overrideReason?: string;
  tradesToday: number;
  now: Date;
}

export function buildOpenTrade(p: OpenParams): Trade {
  const qty = p.lots * p.settings.lotSize;
  const charges = calcCharges(p.settings, p.input.premium, Math.max(0, p.result.stopPrem), qty);
  const plannedRisk = p.result.premRisk * qty + charges.total;
  const mistakes: Mistake[] = [];
  if (p.overrideReason) mistakes.push('broke breaker');
  if (p.lots > p.result.fitLots) mistakes.push('oversized');
  return {
    id: uid(),
    segment: 'fno',
    status: 'open',
    date: dayKey(p.now),
    tradeNoOfDay: p.tradesToday + 1,
    entryTime: p.now.toISOString(),
    direction: p.input.direction,
    strike: p.strike,
    expiry: p.expiry,
    setup: p.setup,
    niftyEntry: p.input.niftyEntry,
    niftyStop: p.input.niftyStop,
    niftyTarget: p.input.niftyTarget,
    bufferPts: p.input.bufferPts,
    delta: Math.abs(p.input.delta),
    entryPremium: p.input.premium,
    stopPremium: p.result.stopPrem,
    premRiskPerUnit: p.result.premRisk,
    targetPremium: p.input.premium + p.settings.minRR * p.result.premRisk + charges.total / qty,
    lots: p.lots,
    qty,
    allowedLots: p.result.fitLots,
    plannedRisk,
    plannedRR: p.result.chartRR,
    rulesFollowed: mistakes.length === 0,
    mistakes,
    streakMode: p.streakMode,
    note: '',
    overrideReason: p.overrideReason,
    settingsSnapshot: { ...p.settings },
    audit: p.overrideReason ? [{ at: p.now.toISOString(), action: 'override', note: p.overrideReason }] : [],
  };
}

export interface EquityOpenParams {
  input: EquityInput;
  result: EquityResult;
  symbol: string;
  qty: number;
  setup: Setup;
  settings: Settings;
  streakMode: boolean;
  overrideReason?: string;
  tradesToday: number;
  now: Date;
}

export function buildEquityTrade(p: EquityOpenParams): Trade {
  const leg = { segment: 'equity' as const, side: p.input.side, product: p.input.product, qty: p.qty };
  const charges = chargesFor(p.settings, leg, p.input.entry, p.input.stop);
  const rps = p.result.riskPerShare;
  const dir = dirOf(leg);
  const mistakes: Mistake[] = [];
  if (p.overrideReason && p.result.verdict.kind === 'BLOCKED') mistakes.push('broke breaker');
  if (p.qty > p.result.qty) mistakes.push('oversized');
  return {
    id: uid(),
    segment: 'equity',
    status: 'open',
    date: dayKey(p.now),
    tradeNoOfDay: p.tradesToday + 1,
    entryTime: p.now.toISOString(),
    direction: 'CE',
    strike: 0,
    expiry: '',
    symbol: p.symbol.trim().toUpperCase(),
    side: p.input.side,
    product: p.input.product,
    setup: p.setup,
    niftyEntry: 0,
    niftyStop: 0,
    niftyTarget: p.input.target || 0,
    bufferPts: 0,
    delta: 1,
    entryPremium: p.input.entry,
    stopPremium: p.input.stop,
    premRiskPerUnit: rps,
    targetPremium: p.input.entry + dir * (p.settings.minRR * rps + charges.total / Math.max(1, p.qty)),
    lots: p.qty,
    qty: p.qty,
    allowedLots: p.result.qty,
    plannedRisk: rps * p.qty + charges.total,
    plannedRR: p.result.rr,
    rulesFollowed: mistakes.length === 0,
    mistakes,
    streakMode: p.streakMode,
    note: '',
    overrideReason: p.overrideReason,
    settingsSnapshot: { ...p.settings },
    audit: p.overrideReason ? [{ at: p.now.toISOString(), action: 'override', note: p.overrideReason }] : [],
  };
}

/** Net P&L of a trade if it exits at `exit`, by segment and side. */
export function netAt(t: Trade, exit: number): { gross: number; net: number } {
  const gross = (exit - t.entryPremium) * t.qty * dirOf(t);
  return { gross, net: gross - chargesFor(t.settingsSnapshot, t, t.entryPremium, exit).total };
}

export interface CloseParams {
  exitPremium: number;
  exitReason: ExitReason;
  worstPremium?: number;
  bestPremium?: number;
  rulesFollowed: boolean;
  mistakes: Mistake[];
  emotion?: Emotion;
  setup: Setup;
  note: string;
  screenshot?: string;
  exitTime?: string;
}

/** Recompute every derived field of a trade from its inputs (used on close and on edit). */
export function settle(t: Trade, c: CloseParams, now: Date): ClosedTrade {
  const charges = chargesFor(t.settingsSnapshot, t, t.entryPremium, c.exitPremium);
  const dir = dirOf(t);
  const grossPnl = (c.exitPremium - t.entryPremium) * t.qty * dir;
  const netPnl = grossPnl - charges.total;
  const r = t.premRiskPerUnit;
  // Worst = furthest against you, best = furthest in your favour (price falls against a long, rises against a short).
  const [lo, hi] = [Math.min(t.entryPremium, c.exitPremium), Math.max(t.entryPremium, c.exitPremium)];
  const worst = c.worstPremium ?? (dir > 0 ? lo : hi);
  const best = c.bestPremium ?? (dir > 0 ? hi : lo);
  const closed: ClosedTrade = {
    ...t,
    status: 'closed',
    exitTime: c.exitTime ?? t.exitTime ?? now.toISOString(),
    exitPremium: c.exitPremium,
    exitReason: c.exitReason,
    worstPremium: c.worstPremium,
    bestPremium: c.bestPremium,
    maeR: r > 0 ? Math.max(0, (t.entryPremium - worst) * dir) / r : 0,
    mfeR: r > 0 ? Math.max(0, (best - t.entryPremium) * dir) / r : 0,
    grossPnl,
    charges,
    netPnl,
    rMultiple: t.plannedRisk > 0 ? netPnl / t.plannedRisk : 0,
    result: netPnl > 0 ? 'win' : 'loss',
    rulesFollowed: c.rulesFollowed && c.mistakes.length === 0,
    mistakes: c.mistakes,
    emotion: c.emotion,
    setup: c.setup,
    note: c.note,
    screenshot: c.screenshot,
  };
  closed.mistakeCost = totalMistakeCost(closed);
  return closed;
}

/** Mistakes the numbers already prove; pre-ticked on the close screen. */
export function suggestMistakes(t: Trade, exitPremium: number, exitReason: ExitReason, best?: number): Mistake[] {
  const s = t.settingsSnapshot;
  const out = new Set<Mistake>(t.mistakes);
  const { net } = netAt(t, exitPremium);
  if (net < -t.plannedRisk * 1.1) out.add('moved stop');
  if (t.lots > t.allowedLots) out.add('oversized');
  if (best !== undefined && t.premRiskPerUnit > 0) {
    const mfeR = ((best - t.entryPremium) * dirOf(t)) / t.premRiskPerUnit;
    if (exitReason === 'manual' && mfeR >= s.minRR && net < s.minRR * t.plannedRisk * 0.9) out.add('early exit');
  }
  return [...out];
}
