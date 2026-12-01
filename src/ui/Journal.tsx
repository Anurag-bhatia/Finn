import { useState } from 'react';
import { dayKey, fyKey } from '../lib/dates';
import type { Derived } from '../lib/derive';
import { download, taxCsv, taxSummary, tradesCsv } from '../lib/export';
import type { AppState, Mistake, Setup, Trade } from '../lib/types';
import { MISTAKES } from '../lib/types';
import { Section, Money, rupees, Seg } from './common';
import { filterPeriod } from './Dashboard';
import { TradeRow } from './Today';

const PERIODS = ['Today', 'Week', 'Month', 'All'] as const;

export function Journal({ state, d, now, onOpenTrade }: { state: AppState; d: Derived; now: Date; onOpenTrade: (t: Trade) => void }) {
  const [view, setView] = useState<'Trades' | 'Tax year'>('Trades');
  return (
    <>
      <Seg label="View" options={['Trades', 'Tax year'] as const} value={view} onChange={setView} />
      {view === 'Trades' ? <TradeList state={state} d={d} now={now} onOpenTrade={onOpenTrade} /> : <TaxView d={d} now={now} />}
    </>
  );
}

function TradeList({ state, d, now, onOpenTrade }: { state: AppState; d: Derived; now: Date; onOpenTrade: (t: Trade) => void }) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('All');
  const [setup, setSetup] = useState<Setup | 'All'>('All');
  const [result, setResult] = useState<'All' | 'Wins' | 'Losses' | 'Rule breaks'>('All');
  const [mistake, setMistake] = useState<Mistake | 'All'>('All');

  const closedIds = new Set(filterPeriod(d.closed, period, now).map((t) => t.id));
  const open = state.trades.filter((t) => t.status === 'open');
  const list = [...open.filter((t) => period !== 'Today' || t.date === dayKey(now)), ...state.trades.filter((t) => closedIds.has(t.id))]
    .filter((t) => setup === 'All' || t.setup === setup)
    .filter((t) => result === 'All' || (result === 'Wins' ? t.result === 'win' : result === 'Losses' ? t.result === 'loss' : !t.rulesFollowed))
    .filter((t) => mistake === 'All' || t.mistakes.includes(mistake))
    .sort((a, b) => b.entryTime.localeCompare(a.entryTime));
  const net = list.reduce((a, t) => a + (t.netPnl ?? 0), 0);

  return (
    <>
      <div style={{ display: 'grid', gap: 10 }}>
        <Seg label="Period" options={PERIODS} value={period} onChange={setPeriod} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          <select className="filter" value={setup} onChange={(e) => setSetup(e.target.value as Setup | 'All')} aria-label="Setup">
            <option value="All">All setups</option>
            {[...new Set([...state.settings.setups, ...state.trades.map((t) => t.setup)])].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select className="filter" value={result} onChange={(e) => setResult(e.target.value as typeof result)} aria-label="Result">
            {['All', 'Wins', 'Losses', 'Rule breaks'].map((x) => (
              <option key={x} value={x}>{x === 'All' ? 'All results' : x}</option>
            ))}
          </select>
          <select className="filter" value={mistake} onChange={(e) => setMistake(e.target.value as Mistake | 'All')} aria-label="Mistake">
            <option value="All">Any mistake</option>
            {MISTAKES.map((x) => (
              <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>
            ))}
          </select>
        </div>
      </div>

      <Section
        title={`${list.length} trade${list.length === 1 ? '' : 's'}`}
        aside={
          <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <Money v={net} className="strong" />
            <button className="btn sm" onClick={() => download(`nifty-trades-${dayKey(now)}.csv`, tradesCsv(list))} disabled={!list.length}>
              Export CSV
            </button>
          </span>
        }
      >
        {list.length ? (
          <div className="list">
            {list.map((t) => (
              <TradeRow key={t.id} t={t} showDate onClick={() => onOpenTrade(t)} />
            ))}
          </div>
        ) : (
          <p className="empty">{state.trades.length ? 'No trades match these filters.' : 'Your trades show up here once you open one from the Sizer.'}</p>
        )}
      </Section>

      {state.deletedLog.length > 0 && (
        <Section title="Deleted trades">
          <div className="tiny ink-3">
            {state.deletedLog.slice(-20).reverse().map((x, i) => (
              <div key={i}>
                Trade from {x.date}{x.netPnl !== undefined && ` (${rupees(x.netPnl, { sign: true })})`}, deleted {x.at.slice(0, 10)}: {x.note}
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

function TaxView({ d, now }: { d: Derived; now: Date }) {
  const years = [...new Set([fyKey(now), ...d.closed.map((t) => fyKey(t.date + 'T12:00'))])].sort().reverse();
  const [fy, setFy] = useState(years[0]);
  const sum = taxSummary(d.closed, fy);
  const r = (n: number) => rupees(n);
  const t = sum.total;
  return (
    <>
      <Section
        title={d.segment === 'equity' ? 'Equity summary for your CA' : 'F&O summary for your CA'}
        aside={
          <select className="filter" value={fy} onChange={(e) => setFy(e.target.value)} aria-label="Financial year">
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        }
      >
        <table className="kv">
          <tbody>
            <tr><td>Trades</td><td>{t.trades}</td></tr>
            {d.segment === 'equity' ? (
              <>
                <tr><td>Intraday P&L<span className="note">speculative business income</span></td><td>{rupees(t.intraday, { sign: true })}</td></tr>
                <tr><td>Short-term capital gains<span className="note">swing and delivery held a year or less</span></td><td>{rupees(t.stcg, { sign: true })}</td></tr>
                <tr><td>Long-term capital gains<span className="note">held more than a year</span></td><td>{rupees(t.ltcg, { sign: true })}</td></tr>
              </>
            ) : (
              <tr><td>F&O turnover (sum of |P&L| per trade)</td><td>{r(t.turnover)}</td></tr>
            )}
            <tr><td>Gross P&L</td><td>{rupees(t.gross, { sign: true })}</td></tr>
            <tr><td>Brokerage</td><td>{r(t.brokerage)}</td></tr>
            <tr><td>STT (not deductible)</td><td>{r(t.stt)}</td></tr>
            <tr><td>Exchange charges</td><td>{r(t.exchange)}</td></tr>
            <tr><td>SEBI fee</td><td>{r(t.sebi)}</td></tr>
            <tr><td>Stamp duty</td><td>{r(t.stamp)}</td></tr>
            <tr><td>GST</td><td>{r(t.gst)}</td></tr>
            {t.dp > 0 && <tr><td>DP charges</td><td>{r(t.dp)}</td></tr>}
            <tr><td>Total charges</td><td>{r(t.charges)}</td></tr>
            <tr><td><b>Net P&L</b></td><td><b>{rupees(t.net, { sign: true })}</b></td></tr>
          </tbody>
        </table>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn sm" disabled={!t.trades} onClick={() => download(`nifty-${fy.replace(/\s/g, '')}-tax.csv`, taxCsv(sum))}>
            Export CSV
          </button>
          <button className="btn sm" disabled={!t.trades} onClick={() => window.print()}>
            Print or save as PDF
          </button>
        </div>
      </Section>

      {sum.months.length > 0 && (
        <Section title="Month by month">
          <div className="scroll-x">
            <table className="data">
              <thead>
                <tr>
                  <th>Month</th><th className="r">Trades</th><th className="r">Turnover</th><th className="r">Gross</th><th className="r">Charges</th><th className="r">STT</th><th className="r">Net</th>
                </tr>
              </thead>
              <tbody>
                {sum.months.map((m) => (
                  <tr key={m.month}>
                    <td>{m.month}</td>
                    <td className="r">{m.trades}</td>
                    <td className="r">{r(m.turnover)}</td>
                    <td className="r">{rupees(m.gross, { sign: true })}</td>
                    <td className="r">{r(m.charges)}</td>
                    <td className="r">{r(m.stt)}</td>
                    <td className="r"><Money v={m.net} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <Section title="Before you file">
        <ul className="small ink-2" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
          {d.segment === 'equity' ? (
            <>
              <li>Intraday equity is speculative business income. Swing and delivery trades are capital gains: short term within a year, long term after.</li>
              <li>Capital gains are worked out on gross P&L here. Your CA will apply the cost and exemption rules.</li>
            </>
          ) : (
            <li>F&O trading is treated as non-speculative business income.</li>
          )}
          <li>STT is not deductible as an expense.</li>
          <li>Ask your CA to confirm the ITR form, whether a tax audit applies, and loss carry-forward.</li>
          <li>This app keeps records. It does not give tax advice.</li>
        </ul>
      </Section>
    </>
  );
}
