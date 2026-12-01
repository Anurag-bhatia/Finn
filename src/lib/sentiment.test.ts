import { describe, expect, it } from 'vitest';
import { changeNote, netOf, readDay, readOptions, readOverall, readPosition, readTrend, type Position } from './sentiment';

// NSE participant-wise OI, 1 Dec 2026
const FII: Position = { futLong: 39078, futShort: 124195, callLong: 436149, callShort: 500292, putLong: 662702, putShort: 395362, stockFutLong: 3442841, stockFutShort: 2550372 };
const pos = (long: number, short: number): Position => ({ ...FII, futLong: long, futShort: short });

describe('participant positioning', () => {
  it('FII index futures, 24% long → Medium Bearish, net −85,117', () => {
    expect(netOf(FII, 'indexFutures')).toBe(-85117);
    expect(readPosition(FII, 'indexFutures').label).toBe('Medium Bearish');
  });
  it('bands for futures', () => {
    expect(readPosition(pos(65, 35), 'indexFutures').label).toBe('Medium Bullish');
    expect(readPosition(pos(58, 42), 'indexFutures').label).toBe('Mild Bullish');
    expect(readPosition(pos(50, 50), 'indexFutures').label).toBe('Indecisive');
    expect(readPosition(pos(85, 15), 'indexFutures').label).toBe('Strong Bullish');
    expect(readPosition(pos(10, 90), 'indexFutures').label).toBe('Strong Bearish');
  });
  it('FII index options: net −3.31L, but hedged enough to be Indecisive', () => {
    expect(netOf(FII, 'indexOptions')).toBe(-331483);
    expect(readPosition(FII, 'indexOptions').label).toBe('Indecisive');
  });
  it('a small options book is read as hedging, not a view', () => {
    const DII: Position = { ...FII, callLong: 4865, callShort: 2229, putLong: 47934, putShort: 2387 };
    expect(readPosition(DII, 'indexOptions', 2_000_000).label).toBe('Indecisive');
    expect(readPosition(DII, 'indexOptions', 2_000_000).why).toContain('hedges');
    expect(readPosition(DII, 'indexOptions').label).toBe('Strong Bearish'); // without the market total
  });
  it('change notes say whether a position is growing or being cut', () => {
    expect(changeNote(-85117, -86619)).toContain('cutting shorts');
    expect(changeNote(-90000, -85000)).toContain('adding to shorts');
    expect(changeNote(72045, 66403)).toContain('adding to longs');
  });
});

describe('trend, options, day, overall', () => {
  it('FII net short growing from −65k to −85k is bearish', () => {
    const r = readTrend([-65123, -70670, -85117]);
    expect(r.score).toBeLessThan(0);
    expect(r.label).toBe('Medium Bearish');
  });
  it('options: low PCR and call writing → bearish; high PCR and put writing → bullish', () => {
    const base = { underlying: 25893, callWall: 26000, putWall: 25500, maxPain: 25950 };
    // Both signals agree strongly → Strong; one of them only → Medium or Mild
    expect(readOptions({ ...base, pcr: 0.68, totalCeChg: 200000, totalPeChg: 50000 }).label).toBe('Strong Bearish');
    expect(readOptions({ ...base, pcr: 0.85, totalCeChg: 200000, totalPeChg: 50000 }).label).toBe('Medium Bearish');
    expect(readOptions({ ...base, pcr: 1.35, totalCeChg: 20000, totalPeChg: 150000 }).label).toBe('Strong Bullish');
    expect(readOptions({ ...base, pcr: 1.15, totalCeChg: 50000, totalPeChg: 60000 }).label).toBe('Mild Bullish');
    expect(readOptions({ ...base, pcr: 1.0, totalCeChg: 1000, totalPeChg: 1000 }).label).toBe('Indecisive');
    expect(readOptions({ ...base, underlying: 26100, pcr: 1.0, totalCeChg: 0, totalPeChg: 0 }).reasons.join(' ')).toContain('above the biggest call wall');
  });
  it('day: a broad 1% fall is Medium Bearish; a narrow rise is weaker', () => {
    expect(readDay(-0.98, [1.1, 0.7, -0.1, -0.2, -0.4, -0.6, -0.7, -0.8, -1, -1.2, -1.3, -1.6, -1.7, -1.9, -2]).label).toBe('Medium Bearish');
    expect(readDay(0.7, [0.5, -0.2, -0.3, -0.4]).label).toBe('Mild Bullish');
  });
  it('rounds −1.5 to Medium Bearish, the same as +1.5 to Medium Bullish', () => {
    const r = (score: number) => ({ label: 'Indecisive' as const, score, why: '' });
    // 1 Dec 2026: FII futures −2 (×3), FII trend −2 (×2), option writers 0 (×2), the day −2 (×1) → −1.5
    expect(readOverall([{ read: r(-2), weight: 3 }, { read: r(-2), weight: 2 }, { read: r(0), weight: 2 }, { read: r(-2), weight: 1 }]).label).toBe('Medium Bearish');
    expect(readOverall([{ read: r(2), weight: 3 }, { read: r(2), weight: 2 }, { read: r(0), weight: 2 }, { read: r(2), weight: 1 }]).label).toBe('Medium Bullish');
  });
  it('overall is the weighted average', () => {
    const r = (score: number) => ({ label: 'Indecisive' as const, score, why: '' });
    expect(readOverall([{ read: r(-2), weight: 2 }, { read: r(0), weight: 1 }, { read: r(-1), weight: 1 }]).label).toBe('Mild Bearish');
  });
});
