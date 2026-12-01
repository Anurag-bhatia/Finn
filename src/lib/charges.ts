import type { Charges, Product, Segment, Settings, Side } from './types';

/** Round-trip charges for buying at buyPrem and selling at sellPrem. */
export function calcCharges(s: Settings, buyPrem: number, sellPrem: number, qty: number): Charges {
  const buyT = Math.max(0, buyPrem) * qty;
  const sellT = Math.max(0, sellPrem) * qty;
  const turnover = buyT + sellT;
  const brokerage = s.brokeragePerOrder * 2;
  const stt = (sellT * s.sttPct) / 100;
  const exchange = (turnover * s.exchangePct) / 100;
  const sebi = (turnover * s.sebiPerCrore) / 1e7;
  const stamp = (buyT * s.stampPct) / 100;
  const gst = ((brokerage + exchange + sebi) * s.gstPct) / 100;
  return { brokerage, stt, exchange, sebi, stamp, gst, total: brokerage + stt + exchange + sebi + stamp + gst };
}

/** Round-trip charges on a stock trade. Intraday uses MIS rates; swing and delivery use CNC rates. */
export function calcEquityCharges(s: Settings, buyPrice: number, sellPrice: number, qty: number, product: Product): Charges {
  const buyT = Math.max(0, buyPrice) * qty;
  const sellT = Math.max(0, sellPrice) * qty;
  const turnover = buyT + sellT;
  const intraday = product === 'intraday';
  const perOrder = (v: number) => (intraday ? Math.min(s.brokeragePerOrder, (v * s.brokeragePct) / 100) : s.deliveryBrokeragePerOrder);
  const brokerage = perOrder(buyT) + perOrder(sellT);
  const stt = intraday ? (sellT * s.sttIntradayPct) / 100 : (turnover * s.sttDeliveryPct) / 100;
  const exchange = (turnover * s.exchangeEqPct) / 100;
  const sebi = (turnover * s.sebiPerCrore) / 1e7;
  const stamp = (buyT * (intraday ? s.stampIntradayPct : s.stampDeliveryPct)) / 100;
  const gst = ((brokerage + exchange + sebi) * s.gstPct) / 100;
  const dp = intraday ? 0 : s.dpCharge;
  return { brokerage, stt, exchange, sebi, stamp, gst, dp, total: brokerage + stt + exchange + sebi + stamp + gst + dp };
}

/** Charges for a trade entered at `entry` and exited at `exit`, by segment and side. */
export function chargesFor(
  s: Settings,
  t: { segment?: Segment; side?: Side; product?: Product; qty: number },
  entry: number,
  exit: number,
): Charges {
  if (t.segment !== 'equity') return calcCharges(s, entry, exit, t.qty);
  const [buy, sell] = t.side === 'short' ? [exit, entry] : [entry, exit];
  return calcEquityCharges(s, buy, sell, t.qty, t.product ?? 'intraday');
}

/** Section 6B: values calculated from settings (and, if compounding, from net P&L). */
export interface Limits {
  capital: number;
  maxRisk: number;
  dailyLimit: number;
  weeklyLimit: number;
  monthlyLimit: number;
  defaultQty: number;
}

export function limits(s: Settings, allTimeNet = 0): Limits {
  const capital = s.capital + (s.compounding ? allTimeNet : 0);
  return {
    capital,
    maxRisk: (capital * s.riskPct) / 100,
    dailyLimit: (capital * s.dailyLossPct) / 100,
    weeklyLimit: (capital * s.weeklyLossPct) / 100,
    monthlyLimit: (capital * s.monthlyLossPct) / 100,
    defaultQty: s.defaultLots * s.lotSize,
  };
}
