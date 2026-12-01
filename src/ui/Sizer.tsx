import { useMemo, useState } from 'react';
import { derive } from '../lib/derive';
import { LEAK_RULE } from '../lib/leaks';
import { runSizer } from '../lib/sizer';
import type { SizerInput } from '../lib/sizer';
import { setState } from '../lib/store';
import { buildOpenTrade } from '../lib/trade';
import type { AppState, Direction, Setup } from '../lib/types';
import { fx, More, NumField, rupees, Section, Seg } from './common';

export interface SizerDraft {
  direction: Direction;
  strike: number | '';
  expiry: string;
  setup: Setup;
  niftyEntry: number | '';
  niftyStop: number | '';
  niftyTarget: number | '';
  bufferPts: number | '';
  premium: number | '';
  delta: number | '';
  lots: number | null; // null = use the default for the current mode
}

/** NIFTY weekly options expire on Tuesday. */
export function nextExpiry(now = new Date()): string {
  const d = new Date(now);
  const add = (2 - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + (add === 0 && d.getHours() * 60 + d.getMinutes() > 930 ? 7 : add));
  return d.toISOString().slice(0, 10);
}

export const emptyDraft = (): SizerDraft => ({
  direction: 'CE',
  strike: '',
  expiry: nextExpiry(),
  setup: 'VWAP+OR retest',
  niftyEntry: '',
  niftyStop: '',
  niftyTarget: '',
  bufferPts: 3,
  premium: '',
  delta: 0.5,
  lots: null,
});

const n = (v: number | '') => (v === '' ? NaN : v);

export function Sizer({
  state,
  now,
  draft,
  setDraft,
  onOpened,
}: {
  state: AppState;
  now: Date;
  draft: SizerDraft;
  setDraft: (d: SizerDraft) => void;
  onOpened: () => void;
}) {
  const s = state.settings;
  const base = useMemo(() => derive(state, now), [state, now]);
  const streak = base.breakers.streak.active;
  const lots = draft.lots ?? (streak ? 1 : Math.min(s.defaultLots, s.maxLots));
  const up = (patch: Partial<SizerDraft>) => setDraft({ ...draft, ...patch });

  const input: SizerInput = {
    direction: draft.direction,
    niftyEntry: n(draft.niftyEntry),
    niftyStop: n(draft.niftyStop),
    niftyTarget: n(draft.niftyTarget),
    bufferPts: n(draft.bufferPts) || 0,
    premium: n(draft.premium),
    delta: n(draft.delta),
    lots,
  };

  // First pass for the trade's risk, then check breakers against that risk.
  const pre = runSizer(input, s, { maxRisk: base.lim.maxRisk, blockedReasons: [], streakMode: streak });
  const nextRisk = pre ? pre.riskByLots[Math.max(1, pre.fitLots || 1)] : base.lim.maxRisk;
  const d = useMemo(() => derive(state, now, nextRisk), [state, now, nextRisk]);
  const blocked = d.breakers.reasons.map((r) => r.message);
  if (streak && lots > 1) blocked.push('Losing streak: 1 lot for the next 2 trades');
  const res = runSizer(input, s, { maxRisk: d.lim.maxRisk, blockedReasons: blocked, streakMode: streak });

  const [reason, setReason] = useState('');
  const [ack, setAck] = useState<string[]>([]);
  const [overriding, setOverriding] = useState(false);
  const hardRules = d.stage >= 2 ? d.topLeaks.map((l) => l.mistake) : [];
  const allAck = hardRules.every((m) => ack.includes(m));
  const strike = draft.strike === '' && draft.niftyEntry !== '' ? Math.round(draft.niftyEntry / 50) * 50 : n(draft.strike);

  const kind = res?.verdict.kind;
  const needsOverride = kind === 'BLOCKED' || kind === 'SKIP';
  const openLots = kind === 'TRADE' ? res!.lots : lots;
  const canOpen = !!res && kind !== 'INCOMPLETE' && allAck && (!needsOverride || reason.trim().length >= 5);

  function open() {
    if (!res || !canOpen) return;
    const t = buildOpenTrade({
      input,
      result: res,
      lots: openLots,
      strike: Number.isFinite(strike) ? strike : 0,
      expiry: draft.expiry,
      setup: draft.setup,
      settings: s,
      streakMode: streak,
      overrideReason: needsOverride ? `${res.verdict.label}: ${reason.trim()}` : undefined,
      tradesToday: d.breakers.tradesToday,
      now: new Date(),
    });
    if (kind === 'SKIP') {
      // A skipped setup is not a breaker override; tag what was actually wrong with it.
      t.mistakes = t.mistakes.filter((m) => m !== 'broke breaker');
      if (res.verdict.label.includes('RR')) t.mistakes.push('low score setup');
    }
    t.rulesFollowed = t.mistakes.length === 0;
    setState((st) => ({ ...st, trades: [...st.trades, t] }));
    setReason('');
    setOverriding(false);
    setAck([]);
    setDraft(emptyDraft());
    onOpened();
  }

  const dateLabel = draft.expiry ? new Date(draft.expiry + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
  const stopTooWide = kind === 'SKIP' && res?.verdict.label.includes('wide');

  return (
    <>
      {streak && (
        <p className="callout">
          <b>Losing streak.</b> Trade 1 lot for the next 2 trades. You go back to {s.defaultLots} lots after one win, or after 2 trades at 1 lot within the rules.
        </p>
      )}

      <Section title="Chart">
        <Seg label="Direction" options={['CE', 'PE'] as const} value={draft.direction} onChange={(v) => up({ direction: v })} render={(v) => (v === 'CE' ? 'Call (CE)' : 'Put (PE)')} />
        <div className="fields">
          <NumField label="NIFTY entry" value={draft.niftyEntry} onChange={(v) => up({ niftyEntry: v })} placeholder="24000" />
          <NumField label="Swing stop" value={draft.niftyStop} onChange={(v) => up({ niftyStop: v })} placeholder="23985" />
          <NumField label="Next level (target)" value={draft.niftyTarget} onChange={(v) => up({ niftyTarget: v })} placeholder="24060" />
          <NumField label="Buffer, points" value={draft.bufferPts} onChange={(v) => up({ bufferPts: v })} />
        </div>
      </Section>

      <Section title="Option">
        <div className="fields">
          <NumField label="Premium" value={draft.premium} onChange={(v) => up({ premium: v })} placeholder="120" />
          <NumField label="Delta" value={draft.delta} onChange={(v) => up({ delta: v })} step="0.01" />
        </div>
        <Seg label="Lots" options={Array.from({ length: s.maxLots }, (_, i) => i + 1)} value={lots} onChange={(v) => up({ lots: v })} render={(v) => `${v} lot${v > 1 ? 's' : ''}`} />
        <More title="Strike, expiry, setup" summary={`${Number.isFinite(strike) ? strike : 'ATM'} ${draft.direction}, ${dateLabel}, ${draft.setup}`}>
          <div className="fields">
            <NumField label="Strike" value={draft.strike} placeholder={Number.isFinite(strike) ? String(strike) : 'ATM'} onChange={(v) => up({ strike: v })} />
            <label className="field">
              Expiry
              <input type="date" value={draft.expiry} onChange={(e) => up({ expiry: e.target.value })} />
            </label>
          </div>
          <label className="field">
            Strategy
            <select value={draft.setup} onChange={(e) => up({ setup: e.target.value })}>
              {[...new Set([...s.setups, draft.setup])].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </More>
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
                <td>Option stop<span className="note">{fx(res.premRisk)} below premium, slippage included</span></td>
                <td className="stop">{fx(res.stopPrem)}</td>
              </tr>
              <tr>
                <td>Target at 1:2 / 1:3<span className="note">charges included</span></td>
                <td className="go">
                  {fx(res.target2)} / {fx(res.target3)}
                </td>
              </tr>
              <tr>
                <td>Chart RR<span className="note">minimum 1:{s.minRR}</span></td>
                <td className={res.chartRR && res.chartRR < s.minRR ? 'stop' : ''}>{res.chartRR ? `1:${fx(res.chartRR)}` : '–'}</td>
              </tr>
              <tr>
                <td>Stop distance<span className="note">widest swing you can afford at 1 lot: {fx(Math.max(0, res.maxSwing), 1)} pts</span></td>
                <td>{fx(res.stopPts, 1)} pts</td>
              </tr>
              {res.riskByLots.slice(1).map((r, i) => (
                <tr key={i}>
                  <td>
                    Risk at {i + 1} lot{i ? 's' : ''}<span className="note">{(i + 1) * s.lotSize} qty, charges included</span>
                  </td>
                  <td className={r > d.lim.maxRisk ? 'stop' : ''}>{rupees(r)}</td>
                </tr>
              ))}
              <tr>
                <td>Loss room left today<span className="note">{d.breakers.tradesLeft} of {d.breakers.maxToday} trades left</span></td>
                <td>{rupees(d.breakers.riskLeftToday)}</td>
              </tr>
            </tbody>
          </table>
          <p className="tiny ink-3">Never tighten the stop to make a trade fit. If it doesn't fit, skip it.</p>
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
            <label className="field">
              Why are you overriding?
              <textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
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
                {stopTooWide ? `${res.verdict.detail} Don't tighten the stop to fit.` : res.verdict.detail}
              </div>
            </div>
            {kind === 'TRADE' && (
              <div style={{ textAlign: 'right', flex: 'none' }}>
                <div className="readout md">{rupees(res.riskByLots[res.lots])}</div>
                <div className="tiny ink-3">at risk</div>
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="verdict">{res ? res.verdict.label : 'Enter your plan'}</div>
            <div className="why">{res ? res.verdict.detail : 'Entry, swing stop, premium and delta give you a verdict.'}</div>
          </div>
        )}
        {kind === 'TRADE' && (
          <button className="btn go block" disabled={!canOpen} onClick={open}>
            {allAck ? `Open trade: ${openLots} lot${openLots > 1 ? 's' : ''} at ${fx(input.premium)}` : 'Tick the checklist to open'}
          </button>
        )}
        {needsOverride && overriding && (
          <button className="btn danger block" disabled={!canOpen} onClick={open}>
            {reason.trim().length < 5 ? 'Write a reason to override' : allAck ? `Override and open ${openLots} lot${openLots > 1 ? 's' : ''}` : 'Tick the checklist to open'}
          </button>
        )}
      </div>
    </>
  );
}
