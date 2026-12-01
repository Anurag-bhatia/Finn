import { fyKey, minutesBetween, pnlDay } from './dates';
import type { ClosedTrade, Trade } from './types';

const COLS: [string, (t: Trade) => unknown][] = [
  ['id', (t) => t.id],
  ['segment', (t) => t.segment ?? 'fno'],
  ['symbol', (t) => t.symbol],
  ['side', (t) => t.side ?? 'long'],
  ['product', (t) => t.product],
  ['date', (t) => t.date],
  ['trade_no_of_day', (t) => t.tradeNoOfDay],
  ['entry_time', (t) => t.entryTime],
  ['exit_time', (t) => t.exitTime],
  ['holding_min', (t) => (t.exitTime ? minutesBetween(t.entryTime, t.exitTime) : '')],
  ['direction', (t) => t.direction],
  ['strike', (t) => t.strike],
  ['expiry', (t) => t.expiry],
  ['setup', (t) => t.setup],
  ['nifty_entry', (t) => t.niftyEntry],
  ['nifty_stop', (t) => t.niftyStop],
  ['nifty_target', (t) => t.niftyTarget],
  ['buffer_pts', (t) => t.bufferPts],
  ['delta', (t) => t.delta],
  ['entry_premium', (t) => t.entryPremium],
  ['stop_premium', (t) => t.stopPremium.toFixed(2)],
  ['target_premium', (t) => t.targetPremium.toFixed(2)],
  ['lots', (t) => t.lots],
  ['qty', (t) => t.qty],
  ['allowed_lots', (t) => t.allowedLots],
  ['planned_risk', (t) => t.plannedRisk.toFixed(2)],
  ['planned_rr', (t) => t.plannedRR.toFixed(2)],
  ['exit_premium', (t) => t.exitPremium],
  ['exit_reason', (t) => t.exitReason],
  ['worst_premium', (t) => t.worstPremium],
  ['best_premium', (t) => t.bestPremium],
  ['mae_r', (t) => t.maeR?.toFixed(2)],
  ['mfe_r', (t) => t.mfeR?.toFixed(2)],
  ['gross_pnl', (t) => t.grossPnl?.toFixed(2)],
  ['brokerage', (t) => t.charges?.brokerage.toFixed(2)],
  ['stt', (t) => t.charges?.stt.toFixed(2)],
  ['exchange_fee', (t) => t.charges?.exchange.toFixed(2)],
  ['sebi_fee', (t) => t.charges?.sebi.toFixed(2)],
  ['stamp_duty', (t) => t.charges?.stamp.toFixed(2)],
  ['gst', (t) => t.charges?.gst.toFixed(2)],
  ['charges', (t) => t.charges?.total.toFixed(2)],
  ['net_pnl', (t) => t.netPnl?.toFixed(2)],
  ['r_multiple', (t) => t.rMultiple?.toFixed(2)],
  ['result', (t) => t.result],
  ['rules_followed', (t) => (t.rulesFollowed ? 'Y' : 'N')],
  ['mistakes', (t) => t.mistakes.join('; ')],
  ['mistake_cost', (t) => t.mistakeCost?.toFixed(2)],
  ['streak_mode', (t) => (t.streakMode ? 'Y' : 'N')],
  ['emotion', (t) => t.emotion],
  ['note', (t) => t.note],
  ['override_reason', (t) => t.overrideReason],
];

const cell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows: unknown[][]): string {
  return rows.map((r) => r.map(cell).join(',')).join('\n');
}

export function tradesCsv(trades: Trade[]): string {
  return toCsv([COLS.map((c) => c[0]), ...trades.map((t) => COLS.map((c) => c[1](t)))]);
}

export function download(name: string, content: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** F12: Indian FY summary. Turnover per the ICAI guidance note: sum of |P&L| per trade. */
export interface TaxMonth {
  month: string;
  trades: number;
  turnover: number;
  gross: number;
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stamp: number;
  gst: number;
  dp: number;
  charges: number;
  net: number;
  // Equity split for the CA (gross P&L): intraday is speculative business income;
  // swing/delivery are capital gains, short term if held a year or less.
  intraday: number;
  stcg: number;
  ltcg: number;
}

export function taxSummary(ts: ClosedTrade[], fy: string): { months: TaxMonth[]; total: TaxMonth } {
  const zero = (month: string): TaxMonth => ({ month, trades: 0, turnover: 0, gross: 0, brokerage: 0, stt: 0, exchange: 0, sebi: 0, stamp: 0, gst: 0, dp: 0, charges: 0, net: 0, intraday: 0, stcg: 0, ltcg: 0 });
  const map = new Map<string, TaxMonth>();
  const total = zero('Total');
  for (const t of ts.filter((x) => fyKey(pnlDay(x) + 'T12:00') === fy)) {
    const m = map.get(pnlDay(t).slice(0, 7)) ?? zero(pnlDay(t).slice(0, 7));
    for (const row of [m, total]) {
      row.trades += 1;
      row.turnover += Math.abs(t.grossPnl);
      row.gross += t.grossPnl;
      row.brokerage += t.charges.brokerage;
      row.stt += t.charges.stt;
      row.exchange += t.charges.exchange;
      row.sebi += t.charges.sebi;
      row.stamp += t.charges.stamp;
      row.gst += t.charges.gst;
      row.dp += t.charges.dp ?? 0;
      if (t.segment === 'equity') {
        if (t.product === 'intraday') row.intraday += t.grossPnl;
        else if (new Date(t.exitTime).getTime() - new Date(t.entryTime).getTime() > 365 * 864e5) row.ltcg += t.grossPnl;
        else row.stcg += t.grossPnl;
      }
      row.charges += t.charges.total;
      row.net += t.netPnl;
    }
    map.set(m.month, m);
  }
  return { months: [...map.values()].sort((a, b) => a.month.localeCompare(b.month)), total };
}

export function taxCsv(sum: ReturnType<typeof taxSummary>): string {
  const keys: (keyof TaxMonth)[] = ['month', 'trades', 'turnover', 'gross', 'intraday', 'stcg', 'ltcg', 'brokerage', 'stt', 'exchange', 'sebi', 'stamp', 'gst', 'dp', 'charges', 'net'];
  return toCsv([keys, ...[...sum.months, sum.total].map((m) => keys.map((k) => (typeof m[k] === 'number' ? (m[k] as number).toFixed(2) : m[k])))]);
}
