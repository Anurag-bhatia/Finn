import { Fragment, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import {
  changeNote,
  netOf,
  readDay,
  readOptions,
  readOverall,
  readPosition,
  readTrend,
  SEGMENT_LABELS,
  tone as readTone,
  type Label,
  type Position,
  type Read,
  type SegmentKey,
  optionsBook,
} from '../lib/sentiment';
import { compact, OiChart, ParticipantTrend, type OiRow } from './Charts';
import { Fact, fx, Section, Seg } from './common';

interface IndexRow {
  name: string;
  open: number;
  high: number;
  low: number;
  close: number;
  change: number;
  changePct: number;
  pe: number | null;
}

type Participant = 'Client' | 'DII' | 'FII' | 'Pro';

interface MarketData {
  date: string;
  error?: string;
  snapshot: { headline: IndexRow[]; sectors: IndexRow[] } | null;
  participants: Record<Participant, Position> | null;
  history: ({ date: string } & Record<Participant, Position>)[];
  options: {
    symbol: string;
    expiry: string;
    expiries: string[];
    underlying: number;
    lot: number;
    strikes: (OiRow & { ceLtp: number; peLtp: number })[];
    pcr: number | null;
    maxPain: number | null;
    callWall: number | null;
    putWall: number | null;
    totalCeChg: number;
    totalPeChg: number;
  } | null;
  symbols: string[];
  updatedAt: string | null;
  schedule?: { lastCheck: string | null; lastResult: string | null; rule: string };
}

const PARTICIPANT_NAMES: Record<Participant, string> = { FII: 'FII', Client: 'Retail (Client)', Pro: 'Pro (prop desks)', DII: 'DII' };
const ORDER: Participant[] = ['FII', 'Client', 'Pro', 'DII'];
const SEGMENTS: SegmentKey[] = ['indexFutures', 'stockFutures', 'indexOptions'];
const nice = (d: string) => new Date(d + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const short = (d: string) => new Date(d + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const signed = (n: number, digits = 2) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}`;
const tone = (n: number) => (n > 0 ? 'go' : n < 0 ? 'stop' : '');
/** Contracts: exact below 1 lakh (85,117), in lakhs above (3.31L). */
const contracts = (n: number) => (Math.abs(n) >= 1e5 ? `${n < 0 ? '−' : ''}${(Math.abs(n) / 1e5).toFixed(2)}L` : `${n < 0 ? '−' : ''}${Math.round(Math.abs(n)).toLocaleString('en-IN')}`);
const names: Record<string, string> = { 'Nifty 50': 'NIFTY 50', 'Nifty Bank': 'BANK NIFTY', 'India VIX': 'India VIX', 'Nifty Financial Services': 'FIN NIFTY', 'Nifty Midcap 100': 'Midcap 100', 'Nifty Smallcap 100': 'Smallcap 100' };

/** A direction label with its strength shown as 0–3 bars, so it never relies on colour alone. */
function Pill({ label, big }: { label: Label; big?: boolean }) {
  const strength = label.startsWith('Strong') ? 3 : label.startsWith('Medium') ? 2 : label.startsWith('Mild') ? 1 : 0;
  return (
    <span className={`pill ${readTone(label)} ${big ? 'big' : ''}`}>
      {strength > 0 && (
        <span className="pips" aria-hidden="true">
          {[1, 2, 3].map((i) => (
            <b key={i} className={i <= strength ? 'on' : ''} />
          ))}
        </span>
      )}
      {label}
    </span>
  );
}

function ReadBox({ title, read, reasons }: { title: string; read: Read; reasons?: string[] }) {
  return (
    <div className="read">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span className="strong">{title}</span>
        <Pill label={read.label} />
      </div>
      {reasons && reasons.length ? (
        <ul>
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : (
        <span className="small ink-2">{read.why}</span>
      )}
    </div>
  );
}

export function Market() {
  const [symbol, setSymbol] = useState('NIFTY');
  const [expiry, setExpiry] = useState<string | undefined>();
  const [showChange, setShowChange] = useState(false);
  const [data, setData] = useState<MarketData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    api
      .market<MarketData>({ symbol, expiry })
      .then((d) => live && (d.error ? setError(d.error) : setData(d)))
      .catch((e) => live && setError(e instanceof ApiError ? e.message : String(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [symbol, expiry, tick]);

  // The Mac fetches new reports at 8 or 9 pm; show them when this screen is open or reopened (reads the Mac's copy only).
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && setTick((t) => t + 1);
    const id = setInterval(again, 10 * 60000);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', again);
    };
  }, []);

  if (!data) return <p className={error ? 'callout stop' : 'empty'}>{error || "Getting the latest close from NSE's daily reports…"}</p>;

  const o = data.options;
  const p = data.participants;
  const nifty = data.snapshot?.headline.find((h) => h.name === 'Nifty 50');
  const others = data.snapshot?.headline.filter((h) => h.name !== 'Nifty 50') ?? [];
  const maxSector = Math.max(...(data.snapshot?.sectors.map((s) => Math.abs(s.changePct)) ?? [1]), 0.5);
  const trend = data.history.map((h) => ({ date: h.date, fii: netOf(h.FII, 'indexFutures'), client: netOf(h.Client, 'indexFutures') }));
  const prev = data.history.length >= 2 ? data.history[data.history.length - 2] : undefined;
  const allOptions = p ? ORDER.reduce((a, w) => a + optionsBook(p[w]), 0) : 0;

  // The reads
  const dayRead = nifty && data.snapshot ? readDay(nifty.changePct, data.snapshot.sectors.map((s) => s.changePct)) : null;
  const optRead = o ? readOptions(o) : null;
  const fiiRead = p ? readPosition(p.FII, 'indexFutures') : null;
  const trendRead = trend.length > 1 ? readTrend(trend.map((t) => t.fii)) : null;
  const parts = [
    fiiRead && { name: 'FII index futures', read: fiiRead, weight: 3 },
    trendRead && { name: 'FII trend, two weeks', read: trendRead, weight: 2 },
    optRead && { name: `${o!.symbol} option writers`, read: optRead, weight: 2 },
    dayRead && { name: 'Today’s move', read: dayRead, weight: 1 },
  ].filter(Boolean) as { name: string; read: Read; weight: number }[];
  const overall = parts.length ? readOverall(parts) : null;

  return (
    <>
      <p className="small ink-3">
        Close of {nice(data.date)}
        {data.updatedAt && `, fetched ${new Date(data.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`}. Your Mac checks NSE
        on weekdays at 8 pm, and once more at 9 pm only if the reports weren't in yet. Not live.
        {error && <span className="stop"> {error}</span>}
      </p>

      {overall && (
        <Section title="Overall read" aside="for the next session">
          <div className="read">
            <Pill label={overall.label} big />
            <div>
              {parts.map((x) => (
                <div key={x.name} className="read-row">
                  <span>{x.name}</span>
                  <Pill label={x.read.label} />
                  <span className="why">{x.read.why}</span>
                </div>
              ))}
            </div>
          </div>
          <p className="tiny ink-3">
            This reads how money is positioned in NSE's data, weighted toward FIIs. It isn't a forecast and isn't advice to buy or sell. Size every trade with the Sizer
            whatever the read says.
          </p>
        </Section>
      )}

      {data.snapshot && (
        <div className="cols">
          <Section title="Market snapshot">
            {nifty && (
              <div style={{ display: 'grid', gap: 4 }}>
                <span className="label">NIFTY 50</span>
                <span className="readout xl">{nifty.close.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                <span className={`strong ${tone(nifty.change)}`}>
                  {signed(nifty.change)} ({signed(nifty.changePct)}%)
                </span>
                <span className="tiny ink-3">
                  Open {fx(nifty.open)}, high {fx(nifty.high)}, low {fx(nifty.low)}
                  {nifty.pe ? `, P/E ${nifty.pe}` : ''}
                </span>
              </div>
            )}
            <div className="facts">
              {others.map((h) => (
                <Fact key={h.name} k={names[h.name] ?? h.name} v={<>{h.close.toLocaleString('en-IN', { maximumFractionDigits: 2 })} <span className={`small ${tone(h.change)}`}>{signed(h.changePct)}%</span></>} />
              ))}
            </div>
            {dayRead && <ReadBox title="Today’s move" read={dayRead} />}
          </Section>

          <Section title="Sectors" aside="change on the day">
            <div>
              {data.snapshot.sectors.map((s) => {
                const w = (Math.abs(s.changePct) / maxSector) * 50;
                return (
                  <div key={s.name} className="sector">
                    <span>{s.name.replace(/^Nifty /, '').replace(' Index', '')}</span>
                    <span className="track" aria-hidden="true">
                      <i style={{ left: s.changePct >= 0 ? '50%' : `${50 - w}%`, width: `${w}%`, background: s.changePct >= 0 ? 'var(--go)' : 'var(--stop)' }} />
                    </span>
                    <span className={`v ${tone(s.changePct)}`}>{signed(s.changePct)}%</span>
                  </div>
                );
              })}
            </div>
          </Section>
        </div>
      )}

      {o && (
        <Section title="Open interest by strike" aside={`${short(o.expiry)} expiry`}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'space-between' }}>
            <Seg inline label="Index" options={data.symbols} value={symbol} onChange={(v) => { setSymbol(v); setExpiry(undefined); }} />
            <select className="filter" value={o.expiry} onChange={(e) => setExpiry(e.target.value)} aria-label="Expiry">
              {o.expiries.map((x) => (
                <option key={x} value={x}>
                  {x.slice(0, 4) === data.date.slice(0, 4) ? short(x) : nice(x)}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div className="legend">
              <span><i style={{ background: 'var(--series-2)' }} />Calls</span>
              <span><i style={{ background: 'var(--series)' }} />Puts</span>
              <span className="ink-3">in contracts</span>
            </div>
            <Seg inline label="Show" options={['Open interest', 'Change today'] as const} value={showChange ? 'Change today' : 'Open interest'} onChange={(v) => setShowChange(v === 'Change today')} />
          </div>
          <div style={{ opacity: loading ? 0.5 : 1 }}>
            <OiChart rows={o.strikes} spot={o.underlying} change={showChange} />
          </div>
          <div className="facts">
            <Fact k="Put-call ratio (OI)" v={o.pcr ? o.pcr.toFixed(2) : '–'} />
            <Fact k="Max pain" v={o.maxPain ?? '–'} />
            <Fact k="Most call OI near spot (resistance)" v={o.callWall ?? '–'} />
            <Fact k="Most put OI near spot (support)" v={o.putWall ?? '–'} />
          </div>
          {optRead && <ReadBox title={`What ${o.symbol} option writers say`} read={optRead} reasons={optRead.reasons} />}
        </Section>
      )}

      {p && (
        <Section title="Who holds what" aside="contracts; change vs previous report">
          <div className="scroll-x">
            <table className="data">
              <thead>
                <tr>
                  <th>Participant</th>
                  <th>Segment</th>
                  <th>Read</th>
                  <th className="r">Net OI</th>
                  <th className="r">Change</th>
                </tr>
              </thead>
              <tbody>
                {ORDER.map((who) => (
                  <Fragment key={who}>
                    {SEGMENTS.map((seg, i) => {
                      const r = readPosition(p[who], seg, allOptions);
                      const net = netOf(p[who], seg);
                      const before = prev ? netOf(prev[who], seg) : undefined;
                      const chg = before === undefined ? undefined : net - before;
                      return (
                        <tr key={seg} style={i === 0 ? { borderTop: '2px solid var(--line)' } : undefined}>
                          <td className="strong">{i === 0 ? PARTICIPANT_NAMES[who] : ''}</td>
                          <td>{SEGMENT_LABELS[seg]}</td>
                          <td>
                            <Pill label={r.label} />
                            <span className="why">{r.why}</span>
                          </td>
                          <td className={`r ${tone(net)}`}>
                            {net > 0 ? '+' : ''}
                            {contracts(net)}
                          </td>
                          <td className={`r ${chg === undefined ? '' : tone(chg)}`}>{chg === undefined ? '–' : `${chg > 0 ? '+' : ''}${contracts(chg)}`}</td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {fiiRead && (
            <ReadBox
              title="FIIs, in one line"
              read={fiiRead}
              reasons={[
                `${fiiRead.why}; net ${contracts(netOf(p.FII, 'indexFutures'))} contracts${prev ? `, ${changeNote(netOf(p.FII, 'indexFutures'), netOf(prev.FII, 'indexFutures'))} since the previous report` : ''}.`,
                `Retail is on the other side: ${readPosition(p.Client, 'indexFutures').why}. Futures and options are zero-sum, so one group's net long is another's net short.`,
              ]}
            />
          )}
        </Section>
      )}

      {trend.length > 1 && (
        <Section title="Net index futures, last two weeks">
          <div className="legend">
            <span><i style={{ background: 'var(--series)' }} />FII</span>
            <span><i style={{ background: 'var(--series-2)' }} />Retail (Client)</span>
          </div>
          <ParticipantTrend data={trend} />
          {trendRead && (
            <ReadBox
              title="Which way FIIs are moving"
              read={trendRead}
              reasons={[`${trendRead.why} since ${short(trend[0].date)}.`, `Retail net went from ${compact(trend[0].client)} to ${compact(trend[trend.length - 1].client)}.`]}
            />
          )}
        </Section>
      )}
    </>
  );
}
