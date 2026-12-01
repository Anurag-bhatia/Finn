/**
 * Reading direction from NSE end-of-day data. Every label comes from a stated ratio and fixed
 * thresholds, so the reason can be shown next to it. These describe positioning, not a forecast.
 */

export type Label = 'Strong Bullish' | 'Medium Bullish' | 'Mild Bullish' | 'Indecisive' | 'Mild Bearish' | 'Medium Bearish' | 'Strong Bearish';

export interface Read {
  label: Label;
  /** −3 (strong bearish) … +3 (strong bullish) */
  score: number;
  why: string;
}

const LABELS: Label[] = ['Strong Bearish', 'Medium Bearish', 'Mild Bearish', 'Indecisive', 'Mild Bullish', 'Medium Bullish', 'Strong Bullish'];
// Round half away from zero, so −1.5 reads as bearish as +1.5 reads bullish (Math.round(−1.5) is −1).
const fromScore = (score: number): Label => LABELS[Math.max(-3, Math.min(3, Math.sign(score) * Math.round(Math.abs(score)))) + 3];
export const tone = (l: Label) => (l.includes('Bullish') ? 'go' : l.includes('Bearish') ? 'stop' : '');

/** Bullish share (0–1) → score, with symmetric bands around 50%. `bands` are the mild, medium and strong edges. */
function scoreShare(share: number, bands: [number, number, number]): number {
  const d = share - 0.5;
  const a = Math.abs(d);
  const s = a >= bands[2] ? 3 : a >= bands[1] ? 2 : a >= bands[0] ? 1 : 0;
  return Math.sign(d) * s;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const k = (n: number) => {
  const a = Math.abs(n);
  const s = a >= 1e5 ? `${(a / 1e5).toFixed(2)}L` : Math.round(a).toLocaleString('en-IN');
  return `${n < 0 ? '−' : ''}${s}`;
};

export interface Position {
  futLong: number;
  futShort: number;
  callLong: number;
  callShort: number;
  putLong: number;
  putShort: number;
  stockFutLong: number;
  stockFutShort: number;
}

export type SegmentKey = 'indexFutures' | 'stockFutures' | 'indexOptions';
export const SEGMENT_LABELS: Record<SegmentKey, string> = { indexFutures: 'Index futures', stockFutures: 'Stock futures', indexOptions: 'Index options' };

/** Net bullish contracts in a segment: long − short for futures; (calls − puts) bought minus sold for options. */
export function netOf(p: Position, seg: SegmentKey): number {
  if (seg === 'indexFutures') return p.futLong - p.futShort;
  if (seg === 'stockFutures') return p.stockFutLong - p.stockFutShort;
  return p.callLong - p.callShort - (p.putLong - p.putShort);
}

/** Futures: share of contracts that are long. Options: bullish bets (calls bought, puts sold) against bearish ones. */
export function readPosition(p: Position, seg: SegmentKey, allOptions?: number): Read {
  if (seg === 'indexOptions') {
    const bull = p.callLong + p.putShort;
    const bear = p.putLong + p.callShort;
    // A small options book (DIIs buying puts against their shares) is hedging, not a view.
    const share = allOptions ? (bull + bear) / allOptions : 1;
    if (share < 0.1)
      return { label: 'Indecisive', score: 0, why: `${share < 0.01 ? 'Under 1%' : `Only ${pct(share)}`} of all index options, mostly hedges; not read as a view` };
    const bullShare = bull + bear > 0 ? bull / (bull + bear) : 0.5;
    // Options carry a lot of hedging, so they need a bigger tilt before it counts.
    const score = scoreShare(bullShare, [0.1, 0.15, 0.25]);
    return { label: fromScore(score), score, why: `${pct(bullShare)} of index option positions are bullish bets (calls bought, puts sold)` };
  }
  const [long, short] = seg === 'indexFutures' ? [p.futLong, p.futShort] : [p.stockFutLong, p.stockFutShort];
  const share = long + short > 0 ? long / (long + short) : 0.5;
  const score = scoreShare(share, [0.02, 0.1, 0.3]);
  return { label: fromScore(score), score, why: `${pct(share)} of ${SEGMENT_LABELS[seg].toLowerCase()} contracts are long` };
}

/** One sentence on what a participant's net position did since the previous report. */
export function changeNote(net: number, prev: number | undefined): string {
  if (prev === undefined) return '';
  const d = net - prev;
  if (Math.abs(d) < 1) return 'unchanged';
  const growing = Math.sign(net) === Math.sign(d);
  const side = net >= 0 ? 'long' : 'short';
  return `${d > 0 ? '+' : '−'}${k(Math.abs(d))} (${growing ? `adding to ${side}s` : `cutting ${side}s`})`;
}

/** Index futures over recent days: is the FII position getting more bullish or more bearish? */
export function readTrend(nets: number[]): Read {
  if (nets.length < 2) return { label: 'Indecisive', score: 0, why: 'Not enough days yet' };
  const first = nets[0];
  const last = nets[nets.length - 1];
  const scale = Math.max(Math.abs(first), Math.abs(last), 1);
  const move = (last - first) / scale; // relative change in the net position
  const score = Math.abs(move) >= 0.5 ? Math.sign(move) * 3 : Math.abs(move) >= 0.2 ? Math.sign(move) * 2 : Math.abs(move) >= 0.07 ? Math.sign(move) : 0;
  const dir = last > first ? 'more long' : 'more short';
  return {
    label: fromScore(score),
    score,
    why: score === 0 ? `Net position roughly flat (${k(first)} to ${k(last)})` : `Net position moved ${dir}: ${k(first)} to ${k(last)} contracts`,
  };
}

export interface OptionsSummary {
  underlying: number;
  pcr: number | null;
  callWall: number | null;
  putWall: number | null;
  maxPain: number | null;
  totalCeChg: number;
  totalPeChg: number;
}

/**
 * Option writers' read. Put writers are bullish (they expect price to stay above), call writers
 * bearish. Combines: overall PCR, which side was written today, and where spot sits in the range.
 */
export function readOptions(o: OptionsSummary): Read & { reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;

  if (o.pcr !== null) {
    const s = o.pcr >= 1.3 ? 2 : o.pcr >= 1.1 ? 1 : o.pcr > 0.9 ? 0 : o.pcr > 0.7 ? -1 : -2;
    score += s;
    reasons.push(`PCR ${o.pcr.toFixed(2)}: ${s > 0 ? 'more puts written than calls (bullish)' : s < 0 ? 'more calls written than puts (bearish)' : 'puts and calls roughly balanced'}`);
  }

  const added = o.totalPeChg - o.totalCeChg;
  const gross = Math.abs(o.totalPeChg) + Math.abs(o.totalCeChg);
  if (gross > 0) {
    const tilt = added / gross; // −1 … +1
    const s = tilt >= 0.3 ? 1 : tilt <= -0.3 ? -1 : 0;
    score += s;
    reasons.push(
      `Today: puts ${o.totalPeChg >= 0 ? '+' : '−'}${k(Math.abs(o.totalPeChg))}, calls ${o.totalCeChg >= 0 ? '+' : '−'}${k(Math.abs(o.totalCeChg))} contracts${s > 0 ? ' (put writing led)' : s < 0 ? ' (call writing led)' : ''}`,
    );
  }

  if (o.callWall && o.putWall && o.callWall > o.putWall) {
    const pos = (o.underlying - o.putWall) / (o.callWall - o.putWall); // 0 at support, 1 at resistance
    reasons.push(`Range ${o.putWall.toLocaleString('en-IN')}–${o.callWall.toLocaleString('en-IN')}; spot is ${pos > 0.66 ? 'near resistance' : pos < 0.33 ? 'near support' : 'mid-range'}`);
    if (o.underlying > o.callWall) {
      score += 1;
      reasons.push('Spot closed above the biggest call wall: writers may have to cover');
    } else if (o.underlying < o.putWall) {
      score -= 1;
      reasons.push('Spot closed below the biggest put wall: support broken');
    }
  }
  if (o.maxPain) reasons.push(`Max pain ${o.maxPain.toLocaleString('en-IN')}, ${o.underlying > o.maxPain ? 'below' : o.underlying < o.maxPain ? 'above' : 'at'} spot`);

  return { label: fromScore(score), score, why: reasons[0] ?? '', reasons };
}

/** The day's move: NIFTY's change and how many sectors rose. */
export function readDay(niftyChangePct: number, sectorChanges: number[]): Read {
  const up = sectorChanges.filter((c) => c > 0).length;
  const n = sectorChanges.length || 1;
  const a = Math.abs(niftyChangePct);
  let score = Math.sign(niftyChangePct) * (a >= 1.2 ? 3 : a >= 0.6 ? 2 : a >= 0.2 ? 1 : 0);
  // Narrow moves (most sectors going the other way) are weaker than broad ones.
  const breadth = up / n;
  if (score > 0 && breadth < 0.5) score -= 1;
  if (score < 0 && breadth > 0.5) score += 1;
  return { label: fromScore(score), score, why: `NIFTY ${niftyChangePct >= 0 ? '+' : ''}${niftyChangePct.toFixed(2)}%, ${up} of ${n} sectors up` };
}

/** Overall: the average of the reads, weighted toward FII positioning and option writers. */
export function readOverall(parts: { read: Read; weight: number }[]): Read {
  const w = parts.reduce((a, p) => a + p.weight, 0) || 1;
  const score = parts.reduce((a, p) => a + p.read.score * p.weight, 0) / w;
  return { label: fromScore(score), score, why: `Weighted average of the reads below (${score >= 0 ? '+' : ''}${score.toFixed(1)} on a −3 to +3 scale)` };
}

/** All index option contracts held by every participant: the yardstick for "small book". */
export const optionsBook = (p: Position) => p.callLong + p.callShort + p.putLong + p.putShort;
