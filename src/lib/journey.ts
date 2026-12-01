import { monthKey, pnlDay } from './dates';
import type { Limits } from './charges';
import { computeStats } from './stats';
import type { ClosedTrade, Journey, Settings } from './types';

export const STAGE_NAMES = { 1: 'Diagnose', 2: 'Fix leaks', 3: 'Prove edge', 4: 'Scale carefully' } as const;

export interface GateCheck {
  label: string;
  value: string;
  pass: boolean;
}

export interface GateProgress {
  stage: Journey['currentStage'];
  stageTrades: number;
  needed: number; // trades needed in stage (0 for stage 4)
  checks: GateCheck[];
  passed: boolean;
  dropReason?: string;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const ruleRate = (ts: ClosedTrade[]) => (ts.length ? ts.filter((t) => t.rulesFollowed).length / ts.length : 0);

export function gateProgress(j: Journey, closed: ClosedTrade[], s: Settings, lim: Limits, now: Date): GateProgress {
  const inStage = closed.filter((t) => t.entryTime >= j.stageStartedOn);
  const n = inStage.length;
  let checks: GateCheck[] = [];
  let needed = 0;

  if (j.currentStage === 1) {
    needed = s.stage1Length;
    checks = [{ label: 'Trades logged', value: `${n} / ${needed}`, pass: n >= needed }];
  } else if (j.currentStage === 2) {
    needed = 20;
    const last = inStage.slice(-20);
    const rr = ruleRate(last);
    checks = [
      { label: 'Trades in stage', value: `${n} / 20`, pass: n >= 20 },
      { label: 'Rules followed (last 20)', value: `${pct(rr)} / 90%`, pass: n >= 20 && rr >= 0.9 },
    ];
  } else if (j.currentStage === 3) {
    needed = 60;
    const last = inStage.slice(-60);
    const st = computeStats(last);
    checks = [
      { label: 'Trades in stage', value: `${n} / 60`, pass: n >= 60 },
      {
        label: 'Expectancy after charges',
        value: `₹${Math.round(st.expectancy)}`,
        pass: n >= 60 && st.expectancy > 0,
      },
      {
        label: 'Payoff ratio',
        value: `${Number.isFinite(st.payoff) ? st.payoff.toFixed(2) : '∞'} / 1.8`,
        pass: n >= 60 && st.payoff >= 1.8,
      },
      { label: 'Rules followed', value: `${pct(st.ruleRate)} / 95%`, pass: n >= 60 && st.ruleRate >= 0.95 },
    ];
  } else {
    const mk = monthKey(now);
    const monthNet = closed.filter((t) => pnlDay(t).startsWith(mk)).reduce((a, t) => a + t.netPnl, 0);
    checks = [
      {
        label: 'Inside monthly loss limit',
        value: `₹${Math.round(monthNet)} / −₹${Math.round(lim.monthlyLimit)}`,
        pass: monthNet > -lim.monthlyLimit,
      },
    ];
  }

  let dropReason: string | undefined;
  if (j.currentStage > 1) {
    const mk = monthKey(now);
    const stageMonthNet = inStage.filter((t) => pnlDay(t).startsWith(mk)).reduce((a, t) => a + t.netPnl, 0);
    const last10 = inStage.slice(-10);
    if (stageMonthNet <= -lim.monthlyLimit) dropReason = 'Monthly loss limit hit';
    else if (last10.length === 10 && ruleRate(last10) < 0.8)
      dropReason = `Rules followed on ${pct(ruleRate(last10))} of the last 10 trades (below 80%)`;
  }

  return {
    stage: j.currentStage,
    stageTrades: n,
    needed,
    checks,
    passed: j.currentStage < 4 && checks.every((c) => c.pass),
    dropReason,
  };
}

/** Apply at most one stage move. Returns the same object if nothing changed. */
export function advanceJourney(j: Journey, g: GateProgress, now: Date): Journey {
  const at = now.toISOString();
  if (g.dropReason) {
    const to = (j.currentStage - 1) as Journey['currentStage'];
    return { currentStage: to, stageStartedOn: at, history: [...j.history, { at, from: j.currentStage, to, reason: g.dropReason }] };
  }
  if (g.passed) {
    const to = (j.currentStage + 1) as Journey['currentStage'];
    return { currentStage: to, stageStartedOn: at, history: [...j.history, { at, from: j.currentStage, to, reason: 'Gate passed' }] };
  }
  return j;
}
