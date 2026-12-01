import { dayKey, monthKey, pnlDay, weekKey } from './dates';
import type { Limits } from './charges';
import type { ClosedTrade, Settings, Trade } from './types';

export interface StreakState {
  active: boolean; // losing-streak mode: 1 lot
  lossRun: number;
  compliantOneLot: number; // reduced-size trades within the rules while in mode
  halfDay: boolean; // 2 red days in a row → max 1 trade today
}

/** F11: replay closed trades to find whether losing-streak mode is on. */
export function streakState(closed: ClosedTrade[], s: Settings, todayKey: string): StreakState {
  let active = false;
  let lossRun = 0;
  let compliant = 0;
  for (const t of closed) {
    if (active) {
      if (t.result === 'win') {
        active = false;
        lossRun = 0;
      } else if (t.streakMode && t.rulesFollowed && ++compliant >= 2) {
        active = false;
        lossRun = 0;
      }
      continue;
    }
    lossRun = t.result === 'loss' ? lossRun + 1 : 0;
    if (lossRun >= s.streakTrigger) {
      active = true;
      compliant = 0;
      lossRun = 0;
    }
  }

  const byDay = new Map<string, number>();
  for (const t of closed) {
    const day = pnlDay(t);
    if (day < todayKey) byDay.set(day, (byDay.get(day) ?? 0) + t.netPnl);
  }
  const days = [...byDay.keys()].sort().slice(-2);
  const halfDay = days.length === 2 && days.every((d) => (byDay.get(d) ?? 0) < 0);

  return { active, lossRun, compliantOneLot: compliant, halfDay };
}

export interface BreakerReason {
  code: 'trades' | 'daily' | 'weekly' | 'monthly' | 'cooldown' | 'open';
  message: string;
}

export interface BreakerStatus {
  reasons: BreakerReason[];
  tradesToday: number;
  maxToday: number;
  tradesLeft: number;
  netToday: number;
  netWeek: number;
  netMonth: number;
  riskLeftToday: number;
  openTrades: Trade[];
  streak: StreakState;
  cooldownUntil?: Date;
}

export function checkBreakers(
  trades: Trade[],
  closed: ClosedTrade[],
  s: Settings,
  lim: Limits,
  now: Date,
  nextRisk: number,
  opts: { cooldownActive: boolean },
): BreakerStatus {
  const tk = dayKey(now);
  const wk = weekKey(now);
  const mk = monthKey(now);
  const sumNet = (f: (t: ClosedTrade) => boolean) => closed.filter(f).reduce((a, t) => a + t.netPnl, 0);
  const netToday = sumNet((t) => pnlDay(t) === tk);
  const netWeek = sumNet((t) => weekKey(pnlDay(t) + 'T12:00') === wk);
  const netMonth = sumNet((t) => pnlDay(t).startsWith(mk));
  const openTrades = trades.filter((t) => t.status === 'open');
  const openRisk = openTrades.reduce((a, t) => a + t.plannedRisk, 0);
  const tradesToday = trades.filter((t) => t.date === tk).length;
  const streak = streakState(closed, s, tk);
  const maxToday = streak.halfDay ? Math.min(1, s.maxTradesPerDay) : s.maxTradesPerDay;

  const reasons: BreakerReason[] = [];
  if (tradesToday >= maxToday)
    reasons.push({
      code: 'trades',
      message: streak.halfDay ? 'Done for today (half day after 2 red days)' : 'Done for today',
    });
  if (netToday - openRisk - nextRisk < -lim.dailyLimit + 0.005)
    reasons.push({ code: 'daily', message: 'Next loss breaks daily limit' });
  if (netWeek <= -lim.weeklyLimit) reasons.push({ code: 'weekly', message: 'Stop for the week' });
  if (netMonth <= -lim.monthlyLimit) reasons.push({ code: 'monthly', message: 'Stop live trading and review' });

  let cooldownUntil: Date | undefined;
  if (opts.cooldownActive) {
    const last = closed[closed.length - 1];
    if (last && last.result === 'loss') {
      const until = new Date(new Date(last.exitTime).getTime() + s.cooldownMin * 60000);
      if (until > now) {
        cooldownUntil = until;
        reasons.push({
          code: 'cooldown',
          message: `Cooldown after loss until ${until.toTimeString().slice(0, 5)}`,
        });
      }
    }
  }

  return {
    reasons,
    tradesToday,
    maxToday,
    tradesLeft: Math.max(0, maxToday - tradesToday),
    netToday,
    netWeek,
    netMonth,
    riskLeftToday: Math.max(0, lim.dailyLimit + netToday - openRisk),
    openTrades,
    streak,
    cooldownUntil,
  };
}
