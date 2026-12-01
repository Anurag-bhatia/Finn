import { chargesFor } from './charges';
import type { SizerContext, Verdict } from './sizer';
import type { Charges, Product, Settings, Side } from './types';

export interface EquityInput {
  side: Side;
  product: Product;
  entry: number;
  stop: number;
  target: number;
}

export interface EquityResult {
  riskPerShare: number; // incl. slippage
  qtyByRisk: number;
  qtyByCapital: number;
  qty: number; // what the verdict allows (0 if none)
  shownQty: number; // qty the numbers below are worked out for
  charges: Charges;
  rupeeRisk: number;
  positionValue: number;
  target2: number;
  target3: number;
  targetMin: number;
  rr: number;
  warnings: string[];
  verdict: Verdict;
}

const ok = (n: number) => Number.isFinite(n) && n > 0;
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function runEquitySizer(inp: EquityInput, s: Settings, ctx: SizerContext & { capital: number }): EquityResult | null {
  if (!ok(inp.entry) || !ok(inp.stop)) return null;
  const dir = inp.side === 'short' ? -1 : 1;
  const warnings: string[] = [];
  const wrongStop = (inp.stop - inp.entry) * dir >= 0;
  const riskPerShare = Math.abs(inp.entry - inp.stop) + s.slippage;
  const leg = { segment: 'equity' as const, side: inp.side, product: inp.product };
  const riskFor = (q: number) => riskPerShare * q + chargesFor(s, { ...leg, qty: q }, inp.entry, inp.stop).total;

  let qtyByRisk = Math.floor(ctx.maxRisk / riskPerShare);
  while (qtyByRisk > 0 && riskFor(qtyByRisk) > ctx.maxRisk) qtyByRisk--;
  if (ctx.streakMode) qtyByRisk = Math.floor(qtyByRisk / 2);
  const leverage = inp.product === 'intraday' ? s.intradayLeverage : 1;
  const qtyByCapital = Math.floor((ctx.capital * leverage) / inp.entry);
  const allowed = wrongStop ? 0 : Math.max(0, Math.min(qtyByRisk, qtyByCapital));

  const shownQty = Math.max(1, allowed);
  const charges = chargesFor(s, { ...leg, qty: shownQty }, inp.entry, inp.stop);
  const rupeeRisk = riskPerShare * shownQty + charges.total;
  const target = (rr: number) => inp.entry + dir * (rr * riskPerShare + charges.total / shownQty);

  const hasTarget = ok(inp.target);
  const rr = hasTarget ? (Math.max(0, (inp.target - inp.entry) * dir)) / riskPerShare : 0;
  if (hasTarget && (inp.target - inp.entry) * dir <= 0) warnings.push(`For a ${inp.side}, the target must be ${dir > 0 ? 'above' : 'below'} entry.`);
  if (allowed > 0 && qtyByCapital < qtyByRisk)
    warnings.push(`Your capital limits this to ${allowed} shares (${inr(allowed * inp.entry)}${leverage > 1 ? ` at ${leverage}× intraday margin` : ''}). The risk would allow ${qtyByRisk}.`);

  let verdict: Verdict;
  if (ctx.blockedReasons.length) verdict = { kind: 'BLOCKED', label: 'BLOCKED: circuit breaker', detail: ctx.blockedReasons.join(' · ') };
  else if (inp.side === 'short' && inp.product !== 'intraday')
    verdict = { kind: 'SKIP', label: 'SKIP: short is intraday only', detail: 'In the cash market you can only short intraday (MIS).' };
  else if (wrongStop)
    verdict = { kind: 'SKIP', label: 'SKIP: stop on the wrong side', detail: `For a ${inp.side}, the stop must be ${dir > 0 ? 'below' : 'above'} entry.` };
  else if (allowed === 0)
    verdict = {
      kind: 'SKIP',
      label: 'SKIP: stop too wide',
      detail: qtyByCapital === 0 ? `One share costs more than your ${inr(ctx.capital * leverage)} buying power.` : `Even 1 share risks ${inr(riskFor(1))}; your limit is ${inr(ctx.maxRisk)}.`,
    };
  else if (!hasTarget) verdict = { kind: 'INCOMPLETE', label: 'Add a target', detail: 'It is needed to check the reward against the risk.' };
  else if (rr < s.minRR) verdict = { kind: 'SKIP', label: 'SKIP: RR below minimum', detail: `The target only gives 1:${rr.toFixed(1)}. You need at least 1:${s.minRR}.` };
  else
    verdict = {
      kind: 'TRADE',
      label: `${inp.side === 'short' ? 'SHORT' : 'BUY'} ${allowed} SHARES`,
      detail: `${ctx.streakMode ? 'Losing-streak mode: half size. ' : ''}${inr(riskFor(allowed))} at risk, inside your ${inr(ctx.maxRisk)} limit. RR 1:${rr.toFixed(1)}.`,
    };

  return {
    riskPerShare,
    qtyByRisk,
    qtyByCapital,
    qty: verdict.kind === 'TRADE' ? allowed : 0,
    shownQty,
    charges,
    rupeeRisk,
    positionValue: shownQty * inp.entry,
    target2: target(2),
    target3: target(3),
    targetMin: target(s.minRR),
    rr,
    warnings,
    verdict,
  };
}
