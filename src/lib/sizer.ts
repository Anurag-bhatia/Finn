import { calcCharges } from './charges';
import type { Charges, Direction, Settings } from './types';

export interface SizerInput {
  direction: Direction;
  niftyEntry: number;
  niftyStop: number;
  niftyTarget: number;
  bufferPts: number;
  premium: number;
  delta: number;
  lots: number; // lots the trader wants
}

export type VerdictKind = 'TRADE' | 'SKIP' | 'BLOCKED' | 'INCOMPLETE';

export interface Verdict {
  kind: VerdictKind;
  label: string;
  detail: string;
}

export interface SizerResult {
  stopPts: number;
  premRisk: number; // per unit, incl. slippage
  stopPrem: number;
  lots: number; // lots the verdict allows (0 if none)
  qty: number;
  charges: Charges;
  rupeeRisk: number;
  fitLots: number;
  riskByLots: number[]; // index = lots
  target2: number;
  target3: number;
  targetMin: number;
  chartRR: number;
  maxStopPts: number; // max affordable stop distance at 1 lot (incl. buffer)
  maxSwing: number; // max affordable swing distance at 1 lot (excl. buffer)
  warnings: string[];
  verdict: Verdict;
}

export interface SizerContext {
  maxRisk: number;
  blockedReasons: string[]; // circuit breaker messages
  streakMode: boolean;
}

const valid = (n: number) => Number.isFinite(n) && n > 0;
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function runSizer(inp: SizerInput, s: Settings, ctx: SizerContext): SizerResult | null {
  if (![inp.niftyEntry, inp.niftyStop, inp.premium, inp.delta].every(valid)) return null;

  const delta = Math.abs(inp.delta);
  const stopPts = Math.abs(inp.niftyEntry - inp.niftyStop) + Math.max(0, inp.bufferPts || 0);
  const premRisk = stopPts * delta + s.slippage;
  const stopPrem = inp.premium - premRisk;
  const warnings: string[] = [];

  if (inp.direction === 'CE' && inp.niftyStop > inp.niftyEntry)
    warnings.push('CE trade but the swing stop is above entry. Check direction.');
  if (inp.direction === 'PE' && inp.niftyStop < inp.niftyEntry)
    warnings.push('PE trade but the swing stop is below entry. Check direction.');
  if (delta > 1) warnings.push('Delta should be between 0 and 1.');

  const riskFor = (lots: number) => {
    const qty = lots * s.lotSize;
    return premRisk * qty + calcCharges(s, inp.premium, Math.max(0, stopPrem), qty).total;
  };

  const cap = Math.max(1, Math.min(s.maxLots, Math.floor(inp.lots) || 1));
  const riskByLots = [0];
  let fitLots = 0;
  for (let n = 1; n <= Math.max(cap, s.maxLots); n++) {
    riskByLots.push(riskFor(n));
    if (n <= cap && riskByLots[n] <= ctx.maxRisk && stopPrem > 0) fitLots = n;
  }

  const shownLots = fitLots || cap;
  const qty = shownLots * s.lotSize;
  const charges = calcCharges(s, inp.premium, Math.max(0, stopPrem), qty);
  const rupeeRisk = premRisk * qty + charges.total;
  const target = (rr: number) => inp.premium + rr * premRisk + charges.total / qty;

  const hasTarget = valid(inp.niftyTarget);
  const chartRR = hasTarget ? (Math.abs(inp.niftyTarget - inp.niftyEntry) * delta) / premRisk : 0;
  if (hasTarget) {
    const wrongSide =
      (inp.direction === 'CE' && inp.niftyTarget < inp.niftyEntry) ||
      (inp.direction === 'PE' && inp.niftyTarget > inp.niftyEntry);
    if (wrongSide) warnings.push('Target level is on the wrong side of entry.');
  }

  const c1 = calcCharges(s, inp.premium, Math.max(0, stopPrem), s.lotSize).total;
  const maxStopPts = ((ctx.maxRisk - c1) / s.lotSize - s.slippage) / delta;
  const maxSwing = maxStopPts - Math.max(0, inp.bufferPts || 0);

  let verdict: Verdict;
  if (ctx.blockedReasons.length) {
    verdict = { kind: 'BLOCKED', label: 'BLOCKED: circuit breaker', detail: ctx.blockedReasons.join(' · ') };
  } else if (fitLots === 0) {
    verdict = {
      kind: 'SKIP',
      label: 'SKIP: stop too wide',
      detail:
        stopPrem <= 0
          ? 'The stop is below zero premium. Pick a closer setup or a higher premium strike.'
          : `Your swing is ${(stopPts - (inp.bufferPts || 0)).toFixed(1)} pts. The most you can afford at 1 lot is ${Math.max(0, maxSwing).toFixed(1)}.`,
    };
  } else if (!hasTarget) {
    verdict = { kind: 'INCOMPLETE', label: 'Add the next chart level', detail: 'It is needed to check the reward against the risk.' };
  } else if (chartRR < s.minRR) {
    verdict = {
      kind: 'SKIP',
      label: 'SKIP: RR below minimum',
      detail: `The next level only gives 1:${chartRR.toFixed(1)}. You need at least 1:${s.minRR}.`,
    };
  } else {
    const detail =
      fitLots < cap
        ? `Only ${fitLots} lot${fitLots > 1 ? 's fit' : ' fits'} inside your ${inr(ctx.maxRisk)} limit. Chart RR 1:${chartRR.toFixed(1)}.`
        : ctx.streakMode
          ? `Losing-streak mode: 1 lot. Chart RR 1:${chartRR.toFixed(1)}.`
          : `Inside your ${inr(ctx.maxRisk)} limit. Chart RR 1:${chartRR.toFixed(1)}.`;
    verdict = { kind: 'TRADE', label: `TRADE ${fitLots} LOT${fitLots > 1 ? 'S' : ''}`, detail };
  }

  return {
    stopPts,
    premRisk,
    stopPrem,
    lots: verdict.kind === 'TRADE' ? fitLots : 0,
    qty,
    charges,
    rupeeRisk,
    fitLots,
    riskByLots,
    target2: target(2),
    target3: target(3),
    targetMin: target(s.minRR),
    chartRR,
    maxStopPts,
    maxSwing,
    warnings,
    verdict,
  };
}
