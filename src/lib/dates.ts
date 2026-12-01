const pad = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD in the device's local time zone (the trader is in IST). */
export function dayKey(d: Date | string): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/** The day a trade's P&L belongs to: the exit day (a swing trade lands on the day it closes). */
export const pnlDay = (t: { date: string; exitTime?: string }): string => (t.exitTime ? dayKey(t.exitTime) : t.date);

export function monthKey(d: Date | string): string {
  return dayKey(d).slice(0, 7);
}

/** Monday of the week containing d, as a day key. */
export function weekKey(d: Date | string): string {
  const x = new Date(typeof d === 'string' ? d : d.getTime());
  const dow = (x.getDay() + 6) % 7; // Mon=0
  x.setDate(x.getDate() - dow);
  return dayKey(x);
}

/** Indian financial year label, e.g. "FY 2026-27" for Apr 2026 – Mar 2027. */
export function fyKey(d: Date | string): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  const start = x.getMonth() >= 3 ? x.getFullYear() : x.getFullYear() - 1;
  return `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function isAfterClose(now: Date): boolean {
  return now.getHours() * 60 + now.getMinutes() >= 15 * 60 + 30;
}

/** Weekdays left in the month, counting today only if the market is still open. */
export function tradingDaysLeftInMonth(now: Date): number {
  const d = new Date(now);
  if (isAfterClose(now)) d.setDate(d.getDate() + 1);
  d.setHours(12, 0, 0, 0);
  const month = now.getMonth();
  let n = 0;
  while (d.getMonth() === month) {
    const dow = d.getDay();
    if (dow !== 0 && dow !== 6) n++;
    d.setDate(d.getDate() + 1);
  }
  return n;
}

export function fmtTime(iso?: string): string {
  if (!iso) return '–';
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDate(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function minutesBetween(a: string, b: string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
}
