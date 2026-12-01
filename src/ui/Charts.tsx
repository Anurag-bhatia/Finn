import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtDate } from '../lib/dates';
import type { Stats } from '../lib/stats';
import { pct, rupees } from './common';

const axis = { stroke: 'var(--ink-3)', tickLine: false, axisLine: false, fontSize: 11 } as const;
const yFmt = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : String(v));

function Tip({ active, payload, render }: { active?: boolean; payload?: { payload: unknown }[]; render: (p: never) => ReactNode }) {
  if (!active || !payload?.length) return null;
  return <div className="tt">{render(payload[0].payload as never)}</div>;
}

export function EquityChart({ st }: { st: Stats }) {
  return (
    <div className="chart" aria-label="Equity curve">
      <ResponsiveContainer>
        <LineChart data={st.equity} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="i" {...axis} />
          <YAxis {...axis} width={44} tickFormatter={yFmt} />
          <ReferenceLine y={0} stroke="var(--ink-3)" strokeDasharray="3 3" />
          <Tooltip
            cursor={{ stroke: 'var(--ink-3)', strokeWidth: 1 }}
            content={<Tip render={(p: { i: number; date: string; equity: number; net: number }) => (
              <>
                Trade {p.i} {p.date && `· ${fmtDate(p.date)}`}
                <br />
                Equity <b>{rupees(p.equity, { sign: true })}</b>
                {p.i > 0 && <><br />Trade <b>{rupees(p.net, { sign: true })}</b></>}
              </>
            )} />}
          />
          <Line type="linear" dataKey="equity" stroke="var(--series)" strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--raised)' }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DailyBars({ st }: { st: Stats }) {
  return (
    <div className="chart" aria-label="Daily P&L">
      <ResponsiveContainer>
        <BarChart data={st.daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="date" {...axis} tickFormatter={fmtDate} minTickGap={16} />
          <YAxis {...axis} width={44} tickFormatter={yFmt} />
          <ReferenceLine y={0} stroke="var(--ink-3)" />
          <Tooltip
            cursor={{ fill: 'var(--raised-2)' }}
            content={<Tip render={(p: { date: string; net: number }) => (
              <>
                {fmtDate(p.date)}: <b>{rupees(p.net, { sign: true })}</b>
              </>
            )} />}
          />
          <Bar dataKey="net" radius={[4, 4, 4, 4]} maxBarSize={28} isAnimationActive={false}>
            {st.daily.map((d) => (
              <Cell key={d.date} fill={d.net >= 0 ? 'var(--series)' : 'var(--stop)'} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RollingWinRate({ st, breakeven }: { st: Stats; breakeven: number }) {
  if (st.rolling20.length < 2) return <div className="empty">Needs 21+ trades.</div>;
  return (
    <div className="chart" aria-label="Rolling 20-trade win rate">
      <ResponsiveContainer>
        <LineChart data={st.rolling20} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="i" {...axis} />
          <YAxis {...axis} width={40} domain={[0, 1]} tickFormatter={(v: number) => pct(v)} />
          <ReferenceLine y={breakeven} stroke="var(--wait)" strokeDasharray="4 3" label={{ value: `breakeven ${pct(breakeven)}`, position: "insideBottomLeft", fill: 'var(--ink-3)', fontSize: 11 }} />
          <Tooltip
            cursor={{ stroke: 'var(--ink-3)', strokeWidth: 1 }}
            content={<Tip render={(p: { i: number; winRate: number }) => (
              <>
                Trades {p.i - 19}–{p.i}: <b>{pct(p.winRate)}</b>
              </>
            )} />}
          />
          <Line type="linear" dataKey="winRate" stroke="var(--series)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MaeHistogram({ buckets }: { buckets: { label: string; count: number }[] }) {
  return (
    <div className="chart" style={{ height: 160 }} aria-label="MAE of winning trades">
      <ResponsiveContainer>
        <BarChart data={buckets} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="label" {...axis} />
          <YAxis {...axis} width={28} allowDecimals={false} />
          <Tooltip cursor={{ fill: 'var(--raised-2)' }} content={<Tip render={(p: { label: string; count: number }) => <>MAE {p.label}: <b>{p.count}</b> winners</>} />} />
          <Bar dataKey="count" fill="var(--series)" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const compact = (v: number) => {
  const a = Math.abs(v);
  return a >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : a >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : a >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(Math.round(v));
};

export interface OiRow {
  strike: number;
  ce: number;
  pe: number;
  ceChg: number;
  peChg: number;
}

/** Call and put open interest by strike, with the spot price marked. */
export function OiChart({ rows, spot, change }: { rows: OiRow[]; spot: number; change: boolean }) {
  const data = rows.map((r) => ({ strike: r.strike, calls: change ? r.ceChg : r.ce, puts: change ? r.peChg : r.pe }));
  const nearest = rows.reduce((b, r) => (Math.abs(r.strike - spot) < Math.abs(b - spot) ? r.strike : b), rows[0]?.strike ?? 0);
  return (
    <div className="chart" style={{ height: 280 }} aria-label={change ? 'Change in open interest by strike' : 'Open interest by strike'}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 16, right: 4, left: 0, bottom: 0 }} barGap={1} barCategoryGap="18%">
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="strike" {...axis} interval="preserveStartEnd" minTickGap={18} />
          <YAxis {...axis} width={40} tickFormatter={compact} />
          {change && <ReferenceLine y={0} stroke="var(--ink-3)" />}
          <ReferenceLine x={nearest} stroke="var(--ink-2)" strokeDasharray="4 3" label={{ value: `Spot ${spot.toFixed(0)}`, position: 'top', fill: 'var(--ink-2)', fontSize: 11 }} />
          <Tooltip
            cursor={{ fill: 'var(--raised-2)' }}
            content={<Tip render={(p: { strike: number; calls: number; puts: number }) => (
              <>
                Strike <b>{p.strike}</b>
                <br />
                Calls <b>{compact(p.calls)}</b> · Puts <b>{compact(p.puts)}</b> contracts
              </>
            )} />}
          />
          <Bar dataKey="calls" fill="var(--series-2)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="puts" fill="var(--series)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Net index futures (long − short contracts) over recent days, for FIIs and retail. */
export function ParticipantTrend({ data }: { data: { date: string; fii: number; client: number }[] }) {
  return (
    <div className="chart" style={{ height: 220 }} aria-label="Net index futures by participant">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="date" {...axis} tickFormatter={fmtDate} minTickGap={16} />
          <YAxis {...axis} width={44} tickFormatter={compact} />
          <ReferenceLine y={0} stroke="var(--ink-3)" />
          <Tooltip
            cursor={{ stroke: 'var(--ink-3)', strokeWidth: 1 }}
            content={<Tip render={(p: { date: string; fii: number; client: number }) => (
              <>
                {fmtDate(p.date)}
                <br />
                FII <b>{compact(p.fii)}</b> · Retail <b>{compact(p.client)}</b>
              </>
            )} />}
          />
          <Line type="linear" dataKey="fii" stroke="var(--series)" strokeWidth={2} dot={{ r: 3, strokeWidth: 0, fill: 'var(--series)' }} isAnimationActive={false} />
          <Line type="linear" dataKey="client" stroke="var(--series-2)" strokeWidth={2} dot={{ r: 3, strokeWidth: 0, fill: 'var(--series-2)' }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export { compact };
