import type { ClosedTrade, Mistake } from './types';

/** F10: rupee cost of each mistake tag on one closed trade. */
export function mistakeCosts(t: ClosedTrade): Partial<Record<Mistake, number>> {
  const out: Partial<Record<Mistake, number>> = {};
  const loss = Math.max(0, -t.netPnl);
  for (const m of t.mistakes) {
    switch (m) {
      case 'moved stop':
        out[m] = Math.max(0, loss - t.plannedRisk);
        break;
      case 'oversized': {
        const correct = Math.min(t.allowedLots, t.lots);
        out[m] = t.lots > 0 ? loss * (1 - correct / t.lots) : 0;
        break;
      }
      case 'early exit': {
        const targetR = t.settingsSnapshot.minRR;
        out[m] = (t.mfeR ?? 0) >= targetR ? Math.max(0, targetR * t.plannedRisk - t.netPnl) : 0;
        break;
      }
      default:
        // Trades that should not have been taken: the whole result is the cost.
        out[m] = -t.netPnl;
    }
  }
  return out;
}

export function totalMistakeCost(t: ClosedTrade): number {
  return Object.values(mistakeCosts(t)).reduce((a, b) => a + (b ?? 0), 0);
}

export interface Leak {
  mistake: Mistake;
  cost: number;
  count: number;
}

export function leakReport(ts: ClosedTrade[]): Leak[] {
  const map = new Map<Mistake, Leak>();
  for (const t of ts) {
    for (const [m, c] of Object.entries(mistakeCosts(t)) as [Mistake, number][]) {
      const l = map.get(m) ?? { mistake: m, cost: 0, count: 0 };
      l.cost += c;
      l.count += 1;
      map.set(m, l);
    }
  }
  return [...map.values()].sort((a, b) => b.cost - a.cost);
}

export const LEAK_PHRASE: Record<Mistake, string> = {
  'moved stop': 'Moving stops',
  oversized: 'Oversizing',
  'early exit': 'Exiting winners early',
  revenge: 'Revenge trades',
  'chased entry': 'Chasing entries',
  'broke breaker': 'Overriding breakers',
  'low score setup': 'Low-score setups',
};

/** Stage 2 hard rule wording for each leak. */
export const LEAK_RULE: Record<Mistake, string> = {
  'moved stop': 'Stop is placed with the broker at entry and never moved further away.',
  oversized: 'Lots are capped at what the sizer allows. No exceptions.',
  'early exit': 'Hold to target or stop. Exit early only on a time exit.',
  revenge: 'Cooldown after every loss: new trades are blocked for the cooldown window.',
  'chased entry': 'Enter only at the planned level. If price has run, skip.',
  'broke breaker': 'Circuit breakers are final. No overrides.',
  'low score setup': 'Only A-grade VWAP+OR or PDH/PDL retests.',
};
