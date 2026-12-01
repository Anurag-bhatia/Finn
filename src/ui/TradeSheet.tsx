import { useState } from 'react';
import { fmtTime, minutesBetween } from '../lib/dates';
import { mistakeCosts } from '../lib/leaks';
import { setState, useAppState } from '../lib/store';
import { settle, suggestMistakes } from '../lib/trade';
import type { Emotion, ExitReason, Mistake, Setup, Trade } from '../lib/types';
import { EMOTIONS, EXIT_REASONS, MISTAKES } from '../lib/types';
import { Chips, fx, heldText, Money, More, NumField, readScreenshot, rupees, Section, Seg, Sheet, sizeText, tradeName } from './common';

/** Close an open trade, or view / edit / delete any trade (edits need an audit note). */
export function TradeSheet({ trade, onClose }: { trade: Trade; onClose: () => void }) {
  const editing = trade.status === 'closed';
  const [exitPremium, setExit] = useState<number | ''>(trade.exitPremium ?? '');
  const [exitReason, setReason] = useState<ExitReason>(trade.exitReason ?? 'stop');
  const [worst, setWorst] = useState<number | ''>(trade.worstPremium ?? '');
  const [best, setBest] = useState<number | ''>(trade.bestPremium ?? '');
  const [setup, setSetup] = useState<Setup>(trade.setup);
  const [mistakes, setMistakes] = useState<Mistake[]>(trade.mistakes);
  const [touchedTags, setTouched] = useState(editing);
  const [rules, setRules] = useState(trade.rulesFollowed);
  const [emotion, setEmotion] = useState<Emotion | undefined>(trade.emotion);
  const [note, setNote] = useState(trade.note);
  const [shot, setShot] = useState(trade.screenshot);
  const [audit, setAudit] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const ex = exitPremium === '' ? NaN : exitPremium;
  const valid = Number.isFinite(ex) && ex >= 0;

  // Pre-tick mistakes the numbers already prove, until the trader touches the tags.
  const shownMistakes = !touchedTags && valid ? suggestMistakes(trade, ex, exitReason, best === '' ? undefined : best) : mistakes;
  const rulesNow = shownMistakes.length === 0 && rules;

  const preview = valid
    ? settle(trade, {
        exitPremium: ex,
        exitReason,
        worstPremium: worst === '' ? undefined : worst,
        bestPremium: best === '' ? undefined : best,
        rulesFollowed: rulesNow,
        mistakes: shownMistakes,
        emotion,
        setup,
        note,
        screenshot: shot,
      }, new Date())
    : null;

  const canSave = !!preview && (!editing || audit.trim().length >= 3);

  function save() {
    if (!preview || !canSave) return;
    const next = editing
      ? { ...preview, audit: [...trade.audit, { at: new Date().toISOString(), action: 'edit' as const, note: audit.trim() }] }
      : preview;
    setState((s) => ({ ...s, trades: s.trades.map((t) => (t.id === trade.id ? next : t)) }));
    onClose();
  }

  function remove() {
    if (audit.trim().length < 3) return;
    setState((s) => ({
      ...s,
      trades: s.trades.filter((t) => t.id !== trade.id),
      deletedLog: [...s.deletedLog, { at: new Date().toISOString(), tradeId: trade.id, date: trade.date, netPnl: trade.netPnl, note: audit.trim() }],
    }));
    onClose();
  }

  const costs = preview ? mistakeCosts(preview) : {};

  const eq = trade.segment === 'equity';
  const priceWord = eq ? 'price' : 'premium';
  const short = trade.side === 'short';
  const setups = [...new Set([...useAppState().settings.setups, trade.setup])];
  const title = editing
    ? `${tradeName(trade)} on ${new Date(trade.date + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
    : `Close ${tradeName(trade)}`;
  const sub = `${sizeText(trade)} at ${fx(trade.entryPremium)}, opened ${trade.date === (trade.exitTime ?? new Date().toISOString()).slice(0, 10) ? '' : `${trade.date} `}${fmtTime(trade.entryTime)}${
    trade.exitTime ? `, held ${heldText(minutesBetween(trade.entryTime, trade.exitTime))}` : ''
  }`;

  const foot = confirmDelete ? (
    <>
      <label className="field">
        Why are you deleting it?
        <input type="text" autoFocus value={audit} onChange={(e) => setAudit(e.target.value)} placeholder="Logged twice by mistake" />
      </label>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn" onClick={() => setConfirmDelete(false)}>
          Keep it
        </button>
        <button className="btn danger" style={{ flex: 1 }} disabled={audit.trim().length < 3} onClick={remove}>
          Delete trade
        </button>
      </div>
    </>
  ) : (
    <>
      {editing && (
        <label className="field">
          What did you change?
          <input type="text" value={audit} onChange={(e) => setAudit(e.target.value)} placeholder={`Fixed exit ${priceWord} typo`} />
        </label>
      )}
      <button className="btn primary block" disabled={!canSave} onClick={save}>
        {!valid ? `Enter the exit ${priceWord}` : editing ? (audit.trim().length < 3 ? 'Note what you changed to save' : 'Save changes') : `Close trade at ${fx(ex)}`}
      </button>
    </>
  );

  return (
    <Sheet title={title} sub={sub} onClose={onClose} foot={foot}>
      <div className="plan-strip">
        <div>
          <span className="k">Planned stop</span>
          <span className="v">{fx(trade.stopPremium)}</span>
        </div>
        <div>
          <span className="k">Target</span>
          <span className="v">{fx(trade.targetPremium)}</span>
        </div>
        <div>
          <span className="k">Risk</span>
          <span className="v">{rupees(trade.plannedRisk)}</span>
        </div>
      </div>
      {trade.overrideReason && <p className="callout stop">Opened with an override: {trade.overrideReason}</p>}

      <div className="section">
        <NumField label={`Exit ${priceWord}`} value={exitPremium} onChange={setExit} big autoFocus={!editing} />
        <Seg label="Exit reason" options={EXIT_REASONS} value={exitReason} onChange={setReason} render={(r) => r[0].toUpperCase() + r.slice(1)} />
      </div>

      {preview && (
        <div className="pair">
          <div>
            <span className="label">Net P&L</span>
            <Money v={preview.netPnl} className="readout lg" />
            <span className="tiny ink-3">after {rupees(preview.charges.total)} charges</span>
          </div>
          <div style={{ justifyItems: 'end', textAlign: 'right' }}>
            <span className="label">R multiple</span>
            <span className={`readout lg ${preview.rMultiple > 0 ? 'go' : 'stop'}`}>{fx(preview.rMultiple, 2)}R</span>
          </div>
        </div>
      )}

      <Section title="How far did it move?">
        <p className="small ink-2">
          {preview && worst !== '' && best !== ''
            ? `It went ${fx(preview.maeR, 1)}R against you and ${fx(preview.mfeR, 1)}R in your favour.`
            : `The ${eq ? 'worst and best price' : 'lowest and highest premium'} while it was open. This finds early exits and checks your stop width.`}
        </p>
        <div className="fields">
          <NumField label={eq ? `Worst price (${short ? 'highest' : 'lowest'})` : 'Lowest premium'} value={worst} onChange={setWorst} placeholder={fx(trade.entryPremium)} />
          <NumField label={eq ? `Best price (${short ? 'lowest' : 'highest'})` : 'Highest premium'} value={best} onChange={setBest} placeholder={fx(trade.entryPremium)} />
        </div>
      </Section>

      <Section title="Mistakes" aside={!touchedTags && valid && shownMistakes.length > 0 ? 'Pre-ticked from your numbers' : undefined}>
        <Chips
          options={MISTAKES}
          value={shownMistakes}
          danger
          onChange={(v) => {
            setTouched(true);
            setMistakes(v);
          }}
        />
        {Object.keys(costs).length > 0 && (
          <p className="small ink-2">
            {Object.entries(costs)
              .map(([m, c]) => `${m[0].toUpperCase() + m.slice(1)} cost ${rupees(c ?? 0)}`)
              .join('. ')}
            .
          </p>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span>Followed every rule?</span>
          <Seg inline label="Rules followed" options={['Yes', 'No'] as const} value={rulesNow ? 'Yes' : 'No'} onChange={(v) => setRules(v === 'Yes')} />
        </div>
        {shownMistakes.length > 0 && <p className="tiny ink-3">A tagged mistake always counts as a rule break.</p>}
      </Section>

      <div>
        <More title="Setup, emotion, note, screenshot" summary={[setup, emotion, shot ? 'screenshot' : ''].filter(Boolean).join(', ')} open={editing && !!(note || shot)}>
          <label className="field">
            Strategy
            <select value={setup} onChange={(e) => setSetup(e.target.value)}>
              {setups.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <Chips options={EMOTIONS} value={emotion ? [emotion] : []} onChange={(v) => setEmotion(v.filter((x) => x !== emotion)[0])} />
          <label className="field">
            Note
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened? What would you do differently?" />
          </label>
          {shot ? (
            <div style={{ display: 'grid', gap: 6 }}>
              <img className="shot" src={shot} alt="Chart screenshot for this trade" />
              <button className="text-btn" style={{ justifySelf: 'start' }} onClick={() => setShot(undefined)}>
                Remove screenshot
              </button>
            </div>
          ) : (
            <label className="btn" style={{ justifySelf: 'start' }}>
              Add screenshot
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setShot(await readScreenshot(f));
                }}
              />
            </label>
          )}
        </More>
        {trade.audit.length > 0 && (
          <More title="Change history" summary={`${trade.audit.length} change${trade.audit.length > 1 ? 's' : ''}`}>
            <div className="small ink-2">
              {trade.audit.map((a, i) => (
                <div key={i}>
                  {a.at.slice(0, 16).replace('T', ' ')}, {a.action}: {a.note}
                </div>
              ))}
            </div>
          </More>
        )}
      </div>

      {!confirmDelete && (
        <button className="text-btn danger" style={{ justifySelf: 'start' }} onClick={() => setConfirmDelete(true)}>
          Delete this trade
        </button>
      )}
    </Sheet>
  );
}
