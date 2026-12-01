import { useEffect, useMemo, useState } from 'react';
import { checkBreakers } from './breakers';
import { limits } from './charges';
import { isAfterClose, monthKey, pnlDay, tradingDaysLeftInMonth } from './dates';
import { gateProgress } from './journey';
import { leakReport } from './leaks';
import { closedSorted, coach, computeStats } from './stats';
import type { AppState } from './types';

export function useNow(intervalMs = 30000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Everything the screens need that is computed, never stored (section 8). */
export function derive(state: AppState, now: Date, nextRisk?: number) {
  const s = state.settings;
  const closed = closedSorted(state.trades);
  const allTimeNet = closed.reduce((a, t) => a + t.netPnl, 0);
  const lim = limits(s, allTimeNet);
  const mk = monthKey(now);
  const monthClosed = closed.filter((t) => pnlDay(t).startsWith(mk));

  const monthLeaks = leakReport(monthClosed).filter((l) => l.cost > 0);
  const topLeaks = (monthLeaks.length ? monthLeaks : leakReport(closed).filter((l) => l.cost > 0)).slice(0, 3);
  const stage = state.journey.currentStage;
  const cooldownActive = stage >= 2 && topLeaks.some((l) => l.mistake === 'revenge');

  const breakers = checkBreakers(state.trades, closed, s, lim, now, nextRisk ?? lim.maxRisk, { cooldownActive });
  const all = computeStats(closed);
  const month = computeStats(monthClosed);
  const todayCounts = !isAfterClose(now) && now.getDay() % 6 !== 0;
  const tradesLeft = tradingDaysLeftInMonth(now) * s.maxTradesPerDay - (todayCounts ? breakers.tradesToday : 0);
  const c = coach(all, month.net, s, lim.maxRisk, Math.max(0, tradesLeft), state.segment);
  const gate = gateProgress(state.journey, closed, s, lim, now);

  return { segment: state.segment, s, closed, monthClosed, lim, all, month, breakers, topLeaks, monthLeaks, coach: c, gate, stage, cooldownActive };
}

export type Derived = ReturnType<typeof derive>;

export function useDerived(state: AppState, now: Date, nextRisk?: number): Derived {
  return useMemo(() => derive(state, now, nextRisk), [state, now, nextRisk]);
}
