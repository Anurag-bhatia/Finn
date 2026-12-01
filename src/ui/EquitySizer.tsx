import { useMemo, useState } from 'react';
import { derive } from '../lib/derive';
import { runEquitySizer, type EquityInput } from '../lib/equitySizer';
import { LEAK_RULE } from '../lib/leaks';
import { setState } from '../lib/store';
import { buildEquityTrade } from '../lib/trade';
import type { AppState, Product, Side } from '../lib/types';
import { PRODUCTS } from '../lib/types';
import { fx, NumField, rupees, Section, Seg } from './common';

export interface EquityDraft {
  symbol: string;
  side: Side;
  product: Product;
  entry: number | '';
  stop: number | '';
  target: number | '';
  setup: string;
}

export const emptyEquityDraft = (): EquityDraft => ({ symbol: '', side: 'long', product: 'intraday', entry: '', stop: '', target: '', setup: '' });

const n = (v: number | '') => (v === '' ? NaN : v);
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function EquitySizer({
  state,
  now,
  draft,
  setDraft,
  onOpened,
}: {
  state: AppState;
  now: Date;
  draft: EquityDraft;
  setDraft: (d: EquityDraft) => void;
  onOpened: () => void;
}) {
  const s = state.settings;
  const up = (patch: Partial<EquityDraft>) => setDraft({ ...draft, ...patch });
  const setup = draft.setup || s.setups[0] || 'Other';
  const base = useMemo(() => derive(state, now), [state, now]);
  const streak = base.breakers.streak.active;
  const input: EquityInput = { side: draft.side, product: draft.product, entry: n(draft.entry), stop: n(draft.stop), target: n(draft.target) };

  const ctx0 = { maxRisk: base.lim.maxRisk, blockedReasons: [], streakMode: streak, capital: base.lim.capital };
  const pre = runEquitySizer(input, s, ctx0);
  const nextRisk = pre && pre.qty > 0 ? pre.rupeeRisk : base.lim.maxRisk;
  const d = useMemo(() => derive(state, now, nextRisk), [state, now, nextRisk]);
  const res = runEquitySizer(input, s, { ...ctx0, blockedReasons: d.breakers.reasons.map((r) => r.message) });

  const [overriding, setOverriding] = useState(false);
  const [reason, setReason] = useState('');
  const [overrideQty, setOverrideQty] = useState<number | ''>('');
  const [ack, setAck] = useState<string[]>([]);
  const hardRules = d.stage >= 2 ? d.topLeaks.map((l) => l.mistake) : [];
  const allAck = hardRules.every((m) => ack.includes(m));

  const kind = res?.verdict.kind;
  const needsOverride = kind === 'BLOCKED' || kind === 'SKIP';
  const qty = kind === 'TRADE' ? res!.qty : overrideQty === '' ? 0 : Math.floor(overrideQty);
  const hasSymbol = draft.symbol.trim().length > 0;
  const canOpen = !!res && kind !== 'INCOMPLETE' && hasSymbol && allAck && qty > 0 && (!needsOverride || reason.trim().length >= 5);

  function open() {
    if (!res || !canOpen) return;
    const t = buildEquityTrade({
      input,
      result: res,
      symbol: draft.symbol,
      qty,
      setup,
      settings: s,
      streakMode: streak,
      overrideReason: needsOverride ? `${res.verdict.label}: ${reason.trim()}` : undefined,
      tradesToday: d.breakers.tradesToday,
      now: new Date(),
    });
    if (kind === 'SKIP' && res.verdict.label.includes('RR')) t.mistakes.push('low score setup');
    t.rulesFollowed = t.mistakes.length === 0;
    setState((st) => ({ ...st, trades: [...st.trades, t] }));
    setReason('');
    setOverriding(false);
    setOverrideQty('');
    setAck([]);
    setDraft({ ...emptyEquityDraft(), product: draft.product, setup: draft.setup });
    onOpened();
  }

  const dir = draft.side === 'short' ? 'below' : 'above';

  return (
    <>
      {streak && (
        <p className="callout">
          <b>Losing streak.</b> The sizer halves your size for the next 2 trades. Full size comes back after one win, or after 2 trades at half size within the rules.
        </p>
      )}

      <Section title="Trade">
        <label className="field">
          Stock
          <input
            type="text"
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="RELIANCE"
            value={draft.symbol}
            onChange={(e) => up({ symbol: e.target.value.toUpperCase().replace(/[^A-Z0-9&-]/g, '') })}
          />
        </label>
        <Seg label="Side" options={['long', 'short'] as const} value={draft.side} onChange={(v) => up({ side: v, product: v === 'short' ? 'intraday' : draft.product })} render={(v) => (v === 'long' ? 'Buy (long)' : 'Short')} />
        <Seg label="Product" options={PRODUCTS} value={draft.product} onChange={(v) => up({ product: v })} render={cap} />
        <p className="tiny ink-3">
          {draft.product === 'intraday'
            ? `Intraday (MIS): closes today, up to ${s.intradayLeverage}× margin, intraday charges.`
            : draft.product === 'swing'
              ? 'Swing (CNC): held for days to weeks, delivery charges, no leverage.'
              : 'Delivery (CNC): held as an investment, delivery charges, no leverage.'}
        </p>
      </Section>

      <Section title="Prices">
        <div className="fields">
          <NumField label="Entry" value={draft.entry} onChange={(v) => up({ entry: v })} placeholder="1250" />
          <NumField label="Stop" value={draft.stop} onChange={(v) => up({ stop: v })} placeholder={draft.side === 'short' ? '1262' : '1238'} />
          <NumField label="Target" value={draft.target} onChange={(v) => up({ target: v })} placeholder={draft.side === 'short' ? '1226' : '1274'} />
          <label className="field">
            Strategy
            <select value={setup} onChange={(e) => up({ setup: e.target.value })}>
              {s.setups.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
      </Section>

      {res && (
        <Section title="The numbers">
          {res.warnings.map((w) => (
            <p key={w} className="callout">
              {w}
            </p>
          ))}
          <table className="kv">
            <tbody>
              <tr>
                <td>Shares<span className="note">risk allows {res.qtyByRisk}, capital allows {res.qtyByCapital}</span></td>
                <td>{res.qty || '–'}</td>
              </tr>
              <tr>
                <td>Position value<span className="note">{res.shownQty} × {fx(input.entry)}</span></td>
                <td>{rupees(res.positionValue)}</td>
              </tr>
              <tr>
                <td>Risk per share<span className="note">stop distance plus {fx(s.slippage)} slippage</span></td>
                <td>{fx(res.riskPerShare)}</td>
              </tr>
              <tr>
                <td>Risk if stopped<span className="note">limit {rupees(d.lim.maxRisk)}, charges included</span></td>
                <td className={res.rupeeRisk > d.lim.maxRisk ? 'stop' : ''}>{rupees(res.rupeeRisk)}</td>
              </tr>
              <tr>
                <td>Target at 1:2 / 1:3<span className="note">{dir} entry, charges included</span></td>
                <td className="go">
                  {fx(res.target2)} / {fx(res.target3)}
                </td>
              </tr>
              <tr>
                <td>Your target's RR<span className="note">minimum 1:{s.minRR}</span></td>
                <td className={res.rr && res.rr < s.minRR ? 'stop' : ''}>{res.rr ? `1:${fx(res.rr)}` : '–'}</td>
              </tr>
              <tr>
                <td>Charges<span className="note">{cap(draft.product)} rates, round trip</span></td>
                <td>{rupees(res.charges.total)}</td>
              </tr>
              <tr>
                <td>Loss room left today<span className="note">{d.breakers.tradesLeft} of {d.breakers.maxToday} trades left</span></td>
                <td>{rupees(d.breakers.riskLeftToday)}</td>
              </tr>
            </tbody>
          </table>
          <p className="tiny ink-3">Put the stop where the chart says you're wrong, then let the size follow. Never tighten the stop to buy more shares.</p>
        </Section>
      )}

      {res && hardRules.length > 0 && kind !== 'INCOMPLETE' && (
        <Section title="Before you enter">
          {hardRules.map((m) => (
            <label key={m} className="check">
              <input type="checkbox" checked={ack.includes(m)} onChange={(e) => setAck(e.target.checked ? [...ack, m] : ack.filter((x) => x !== m))} />
              <span>{LEAK_RULE[m]}</span>
            </label>
          ))}
        </Section>
      )}

      {needsOverride &&
        (overriding ? (
          <Section title="Take it anyway">
            <p className="small ink-2">It will be logged as a rule break and counted in your leak report.</p>
            <NumField label="Shares" value={overrideQty} onChange={setOverrideQty} />
            <label className="field">
              Why are you overriding?
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <button className="text-btn" onClick={() => { setOverriding(false); setReason(''); }}>
              Cancel, I'll skip it
            </button>
          </Section>
        ) : (
          <button className="text-btn" style={{ justifySelf: 'start' }} onClick={() => setOverriding(true)}>
            Take this trade anyway
          </button>
        ))}

      <div className={`dock ${kind ?? 'INCOMPLETE'}`} aria-live="polite">
        {res && kind !== 'INCOMPLETE' ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12 }}>
            <div>
              <div className="verdict">{res.verdict.label.split(':')[0]}</div>
              <div className="why">
                {res.verdict.label.includes(':') && <b>{res.verdict.label.split(':')[1].trim().replace(/^./, (c) => c.toUpperCase())}. </b>}
                {res.verdict.detail}
              </div>
            </div>
            {kind === 'TRADE' && (
              <div style={{ textAlign: 'right', flex: 'none' }}>
                <div className="readout md">{rupees(res.rupeeRisk)}</div>
                <div className="tiny ink-3">at risk</div>
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="verdict">{res ? res.verdict.label : 'Enter your plan'}</div>
            <div className="why">{res ? res.verdict.detail : 'Entry and stop give you the size; the target gives the verdict.'}</div>
          </div>
        )}
        {kind === 'TRADE' && (
          <button className="btn go block" disabled={!canOpen} onClick={open}>
            {!hasSymbol ? 'Enter the stock name to open' : allAck ? `${draft.side === 'short' ? 'Short' : 'Buy'} ${qty} ${draft.symbol} at ${fx(input.entry)}` : 'Tick the checklist to open'}
          </button>
        )}
        {needsOverride && overriding && (
          <button className="btn danger block" disabled={!canOpen} onClick={open}>
            {!hasSymbol ? 'Enter the stock name' : qty <= 0 ? 'Enter how many shares' : reason.trim().length < 5 ? 'Write a reason to override' : `Override and open ${qty} shares`}
          </button>
        )}
      </div>
    </>
  );
}
