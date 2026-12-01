import { calcCharges, calcEquityCharges } from './charges';
import type { Segment, Settings } from './types';

/**
 * Onboarding: turn capital, "what I can lose in a day" and trades a day into the risk
 * rules. Risk per trade = daily loss ÷ trades a day, so losing every trade lands exactly
 * on the daily limit. Weekly ≈ 2.08× daily and monthly = 3.75× daily, as in the PRD.
 */
export const PLAN = {
  weeklyPerDaily: 8.33 / 4,
  monthlyPerDaily: 15 / 4,
  tradingDays: 21,
  assumedPremium: 120,
  assumedDelta: 0.5,
  maxSafeDailyPct: 5,
  // Equity estimate: a ₹1,000 stock with a 1% stop, traded intraday.
  assumedPrice: 1000,
  assumedStopPct: 1,
};

/**
 * Expected net result of a planned 1:RR trade before you have your own numbers:
 * a full loss costs the risk (charges included); a target hit makes RR × the premium risk.
 */
export function estimateWinLoss(s: Settings, riskPerTrade: number, segment: Segment = 'fno') {
  let charges: number;
  if (segment === 'equity') {
    const perShare = (PLAN.assumedPrice * PLAN.assumedStopPct) / 100 + s.slippage;
    const qty = Math.max(1, Math.floor(riskPerTrade / perShare));
    charges = calcEquityCharges(s, PLAN.assumedPrice, PLAN.assumedPrice, qty, 'intraday').total;
  } else {
    charges = calcCharges(s, PLAN.assumedPremium, PLAN.assumedPremium, s.defaultLots * s.lotSize).total;
  }
  const avgLoss = riskPerTrade;
  const avgWin = Math.max(0, s.minRR * (riskPerTrade - charges));
  return { avgWin, avgLoss, charges, breakeven: avgWin + avgLoss > 0 ? avgLoss / (avgWin + avgLoss) : 1 };
}

/** Win rate needed to make `profit` over `trades` trades at the given average win and loss. */
export function winRateFor(profit: number, trades: number, avgWin: number, avgLoss: number): number {
  if (trades <= 0 || avgWin + avgLoss <= 0) return Infinity;
  return (Math.max(0, profit) / trades + avgLoss) / (avgWin + avgLoss);
}

/** How hard a win rate is to hold, in plain words. */
export function winRateDifficulty(wr: number): { label: string; tone: 'go' | 'wait' | 'stop' } {
  if (wr <= 0.42) return { label: 'Achievable with a decent setup', tone: 'go' };
  if (wr <= 0.5) return { label: 'Hard. Needs a proven edge', tone: 'wait' };
  if (wr <= 0.7) return { label: 'Very hard for option buyers', tone: 'stop' };
  return { label: 'Unrealistic', tone: 'stop' };
}

export interface PlanInput {
  capital: number;
  dailyLoss: number;
  tradesPerDay: number;
}

export interface Scenario {
  winRate: number;
  perTrade: number; // expected net ₹ per trade
  monthly: number; // expected net ₹ per month
}

export interface Plan {
  dailyPct: number;
  riskPerTrade: number;
  weeklyLimit: number;
  monthlyLimit: number;
  avgWin: number; // net ₹ on a 1:RR winner
  avgLoss: number; // net ₹ on a full stop-out
  charges: number; // round trip, default lots
  breakevenWR: number;
  scenarios: Scenario[];
  realistic: Scenario; // the 40% case
  maxStopPts: { lots: number; points: number }[]; // F&O
  positions: { stopPct: number; value: number }[]; // equity: position size a risk allows at each stop width
  tradesPerMonth: number;
  warnings: string[];
  settings: Partial<Settings>;
}

export function buildPlan(inp: PlanInput, s: Settings, segment: Segment = 'fno'): Plan {
  const capital = Math.max(0, inp.capital);
  const dailyLoss = Math.max(0, inp.dailyLoss);
  const dailyPct = capital > 0 ? (dailyLoss / capital) * 100 : 0;
  const tradesPerDay = Math.max(1, Math.round(inp.tradesPerDay) || 1);
  const riskPerTrade = dailyLoss / tradesPerDay;
  const riskPct = dailyPct / tradesPerDay;
  const { avgWin, avgLoss, charges, breakeven: breakevenWR } = estimateWinLoss(s, riskPerTrade, segment);
  const tradesPerMonth = PLAN.tradingDays * tradesPerDay;

  const scenario = (wr: number): Scenario => {
    const perTrade = wr * avgWin - (1 - wr) * avgLoss;
    return { winRate: wr, perTrade, monthly: perTrade * tradesPerMonth };
  };
  const scenarios = [0.35, 0.4, 0.45, 0.5].map(scenario);

  const maxStopPts = [1, 2, 3].slice(0, Math.max(1, s.maxLots)).map((lots) => {
    const q = lots * s.lotSize;
    const c = calcCharges(s, PLAN.assumedPremium, PLAN.assumedPremium * 0.9, q).total;
    return { lots, points: Math.max(0, ((riskPerTrade - c) / q - s.slippage) / PLAN.assumedDelta) };
  });

  const positions = [0.5, 1, 2, 4].map((stopPct) => ({ stopPct, value: Math.min(capital * s.intradayLeverage, riskPerTrade / (stopPct / 100)) }));

  const warnings: string[] = [];
  if (dailyPct > PLAN.maxSafeDailyPct)
    warnings.push(
      `${dailyPct.toFixed(1)}% of capital in a day is a lot. Three bad days would cost ${Math.round(dailyPct * 3)}% of your account. Most professionals keep it under 2–4%.`,
    );
  if (segment === 'fno' && maxStopPts[0].points < 10)
    warnings.push(
      `With ₹${Math.round(riskPerTrade)} per trade, even 1 lot only fits a stop of about ${maxStopPts[0].points.toFixed(0)} NIFTY points. Most swing stops will be too wide; expect to skip many trades.`,
    );
  if (dailyLoss > capital) warnings.push('The daily loss is larger than your capital.');
  if (tradesPerDay > 3)
    warnings.push(
      `${tradesPerDay} trades a day splits your daily loss into ₹${Math.round(riskPerTrade)} per trade and costs about ₹${Math.round(charges * tradesPerMonth)} a month in charges. Fewer, better trades usually do better.`,
    );

  return {
    dailyPct,
    riskPerTrade,
    weeklyLimit: dailyLoss * PLAN.weeklyPerDaily,
    monthlyLimit: dailyLoss * PLAN.monthlyPerDaily,
    avgWin,
    avgLoss,
    charges,
    breakevenWR,
    scenarios,
    realistic: scenario(0.4),
    maxStopPts,
    positions,
    tradesPerMonth,
    warnings,
    settings: {
      capital,
      maxTradesPerDay: tradesPerDay,
      riskPct: roundPct(riskPct),
      dailyLossPct: roundPct(dailyPct),
      weeklyLossPct: roundPct(dailyPct * PLAN.weeklyPerDaily),
      monthlyLossPct: roundPct(dailyPct * PLAN.monthlyPerDaily),
      monthlyGoal: Math.max(0, Math.round(scenario(0.4).monthly / 500) * 500),
    },
  };
}

// Keep enough precision that capital × % gives back the exact rupee figure shown in onboarding.
const roundPct = (n: number) => Math.round(n * 1e6) / 1e6;
