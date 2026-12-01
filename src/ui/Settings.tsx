import { useState } from 'react';
import { dayKey } from '../lib/dates';
import type { Derived } from '../lib/derive';
import { download } from '../lib/export';
import { freshState, getRoot, migrateRoot, replaceRoot, replaceState, setState, updateSettings } from '../lib/store';
import { useSyncStatus } from '../lib/sync';
import type { AppState, Segment, Settings as S } from '../lib/types';
import { defaultSettings, SEGMENT_NAMES } from '../lib/types';
import { Section, NumField, rupees, Seg } from './common';

/** Lets the field be cleared while typing; commits only valid numbers. */
function SettingField({ label, value, hint, onCommit }: { label: string; value: number; hint?: string; onCommit: (v: number) => void }) {
  const [text, setText] = useState<number | ''>(value);
  const [focused, setFocused] = useState(false);
  return (
    <div onFocus={() => { if (!focused) setText(value); setFocused(true); }} onBlur={() => { setFocused(false); setText(value); }}>
      <NumField
        label={label}
        hint={hint}
        value={focused ? text : value}
        onChange={(v) => {
          setText(v);
          if (v !== '') onCommit(v);
        }}
      />
    </div>
  );
}

type Key = { [K in keyof S]: S[K] extends number ? K : never }[keyof S];
type Group = { title: string; fields: [Key, string, string?][] };
const RISK: Group = {
  title: 'Risk rules',
  fields: [
    ['riskPct', 'Risk per trade %'],
    ['maxTradesPerDay', 'Max trades per day'],
    ['minRR', 'Minimum RR'],
    ['dailyLossPct', 'Daily loss limit %'],
    ['weeklyLossPct', 'Weekly loss limit %'],
    ['monthlyLossPct', 'Monthly loss limit %'],
    ['streakTrigger', 'Losing-streak trigger', 'Losses in a row'],
    ['cooldownMin', 'Cooldown after a loss (min)', 'Used when revenge trading is a top leak'],
  ],
};
const GOALS: Group = {
  title: 'Goals and journey',
  fields: [
    ['monthlyGoal', 'Monthly profit goal (₹)'],
    ['stage1Length', 'Stage 1 length (trades)', 'Diagnose gate, e.g. 20, 30 or 50'],
  ],
};
const GROUPS: Record<Segment, Group[]> = {
  fno: [
    {
      title: 'Account and size',
      fields: [
        ['capital', 'Capital (₹)'],
        ['lotSize', 'Lot size', 'Edit when NSE revises it'],
        ['defaultLots', 'Default lots'],
        ['maxLots', 'Max lots', 'Upper cap for the sizer'],
      ],
    },
    RISK,
    {
      title: 'Charges',
      fields: [
        ['slippage', 'Slippage buffer (₹/unit)'],
        ['brokeragePerOrder', 'Brokerage (₹/order)'],
        ['sttPct', 'STT % of sell premium'],
        ['exchangePct', 'Exchange % of turnover'],
        ['sebiPerCrore', 'SEBI fee (₹/crore)'],
        ['stampPct', 'Stamp duty % of buy'],
        ['gstPct', 'GST %'],
      ],
    },
    GOALS,
  ],
  equity: [
    {
      title: 'Account and size',
      fields: [
        ['capital', 'Capital (₹)'],
        ['intradayLeverage', 'Intraday margin (×)', 'MIS position can be up to capital × this'],
      ],
    },
    RISK,
    {
      title: 'Charges',
      fields: [
        ['slippage', 'Slippage buffer (₹/share)'],
        ['brokeragePerOrder', 'Intraday brokerage cap (₹/order)'],
        ['brokeragePct', 'Intraday brokerage %', 'Whichever is lower'],
        ['deliveryBrokeragePerOrder', 'Delivery brokerage (₹/order)'],
        ['sttIntradayPct', 'STT intraday % of sell'],
        ['sttDeliveryPct', 'STT delivery % of buy and sell'],
        ['exchangeEqPct', 'Exchange % of turnover'],
        ['sebiPerCrore', 'SEBI fee (₹/crore)'],
        ['stampIntradayPct', 'Stamp duty intraday % of buy'],
        ['stampDeliveryPct', 'Stamp duty delivery % of buy'],
        ['dpCharge', 'DP charge (₹ per delivery sale)'],
        ['gstPct', 'GST %'],
      ],
    },
    GOALS,
  ],
};

/** Add, rename-by-removing and remove strategy names for this segment. */
function SetupsEditor({ setups }: { setups: string[] }) {
  const [name, setName] = useState('');
  const add = () => {
    const n = name.trim();
    if (n && !setups.includes(n)) updateSettings({ setups: [...setups, n] });
    setName('');
  };
  return (
    <Section title="Your strategies">
      <p className="small ink-2">Tag every trade with one. Stats then shows which strategy actually makes money.</p>
      <div className="chips">
        {setups.map((x) => (
          <span key={x} className="chip on" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {x}
            {setups.length > 1 && (
              <button className="text-btn" style={{ padding: 0, textDecoration: 'none' }} aria-label={`Remove ${x}`} onClick={() => updateSettings({ setups: setups.filter((y) => y !== x) })}>
                ✕
              </button>
            )}
          </span>
        ))}
      </div>
      <form
        style={{ display: 'flex', gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <label className="field" style={{ flex: 1 }}>
          New strategy
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Opening range breakout" />
        </label>
        <button className="btn" style={{ alignSelf: 'end', minHeight: 50 }} disabled={!name.trim()}>
          Add
        </button>
      </form>
    </Section>
  );
}

export function SettingsScreen({
  state,
  d,
  phone,
  onRedoOnboarding,
  onSignOut,
}: {
  state: AppState;
  d: Derived;
  phone: string;
  onRedoOnboarding: () => void;
  onSignOut: () => Promise<void>;
}) {
  const sync = useSyncStatus();
  const [confirmOut, setConfirmOut] = useState(false);
  const s = state.settings;
  const [msg, setMsg] = useState('');
  const [erase, setErase] = useState('');

  function setNum(k: Key, v: number) {
    if (!Number.isFinite(v) || v < 0) return;
    if ((k === 'defaultLots' || k === 'maxLots') && v > s[k] && d.closed.length > 0) {
      if (state.journey.currentStage < 4) {
        setMsg('Size increases unlock in Stage 4. Pass the Stage 3 gate first.');
        return;
      }
      if (v > s[k] + 1) {
        setMsg('Stage 4: increase size one step at a time.');
        v = s[k] + 1;
      }
    }
    setMsg('');
    updateSettings({ [k]: k === 'defaultLots' || k === 'maxLots' || k === 'lotSize' || k === 'maxTradesPerDay' || k === 'streakTrigger' || k === 'stage1Length' ? Math.max(1, Math.round(v)) : v });
  }

  async function importFile(f: File) {
    try {
      const data = JSON.parse(await f.text());
      // Backups hold both segments; older ones hold a single F&O journal.
      const ok = data && ((data.version === 2 && data.segments) || (Array.isArray(data.trades) && data.settings));
      if (!ok) throw new Error('Not a journal backup');
      const r = migrateRoot(data);
      replaceRoot({ ...r, active: getRoot().active });
      setMsg(`Restored ${r.segments.fno.trades.length} F&O and ${r.segments.equity.trades.length} equity trades.`);
    } catch (e) {
      setMsg(`Import failed: ${(e as Error).message}`);
    }
  }

  const live: Partial<Record<Key, string>> = {
    capital: s.compounding ? `${rupees(d.lim.capital)} with net P&L added` : 'Kept fixed',
    defaultLots: `${d.lim.defaultQty} qty`,
    riskPct: `${rupees(d.lim.maxRisk)} per trade`,
    dailyLossPct: `${rupees(d.lim.dailyLimit)} a day`,
    weeklyLossPct: `${rupees(d.lim.weeklyLimit)} a week`,
    monthlyLossPct: `${rupees(d.lim.monthlyLimit)} a month`,
  };

  return (
    <>
      <Section title="Account" aside={<SyncNote />}>
        <table className="kv">
          <tbody>
            <tr>
              <td>Signed in as</td>
              <td>{phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2')}</td>
            </tr>
            <tr>
              <td>Saved to<span className="note">The journal database on your Mac</span></td>
              <td>{sync.pending ? `${sync.pending} change${sync.pending > 1 ? 's' : ''} waiting` : 'Up to date'}</td>
            </tr>
          </tbody>
        </table>
        {confirmOut ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="small ink-2">Your journal stays on your Mac. This device's copy is cleared until you sign in again.</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" onClick={() => setConfirmOut(false)}>Stay signed in</button>
              <button className="btn danger" style={{ flex: 1 }} onClick={() => void onSignOut()}>Sign out</button>
            </div>
          </div>
        ) : (
          <button className="btn" style={{ justifySelf: 'start' }} onClick={() => setConfirmOut(true)}>
            Sign out
          </button>
        )}
      </Section>

      <p className="lede">Changes apply from your next trade. Past trades keep the settings they were taken with, so old stats stay accurate.</p>

      {msg && <p className="callout">{msg}</p>}

      <SetupsEditor setups={s.setups} />

      {GROUPS[state.segment].map((g) => (
        <Section key={g.title} title={g.title}>
          {g.title === 'Account and size' && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <span>Capital</span>
              <Seg inline label="Capital mode" options={['Fixed', 'Compounding'] as const} value={s.compounding ? 'Compounding' : 'Fixed'} onChange={(v) => updateSettings({ compounding: v === 'Compounding' })} />
            </div>
          )}
          <div className="fields">
            {g.fields.map(([k, label, hint]) => (
              <SettingField key={k} label={label} value={s[k]} onCommit={(v) => setNum(k, v)} hint={live[k] ?? hint} />
            ))}
          </div>
        </Section>
      ))}

      <Section title="Backup">
        <p className="small ink-2">
          Your journal is saved in the database on your Mac and syncs to every device you sign in on. Export a backup file to keep an extra copy somewhere else.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn" onClick={() => download(`nifty-journal-backup-${dayKey(new Date())}.json`, JSON.stringify(getRoot()), 'application/json')}>
            Export backup
          </button>
          <label className="btn">
            Import backup
            <input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          </label>
        </div>
      </Section>

      <Section title="Reset">
        <div style={{ display: "grid", gap: 10 }}>
          <button className="btn" onClick={onRedoOnboarding}>
            Redo {SEGMENT_NAMES[state.segment]} setup: capital and daily loss
          </button>
          <button className="btn" onClick={() => updateSettings({ ...defaultSettings(state.segment), setups: s.setups })}>
            Restore default settings for {SEGMENT_NAMES[state.segment]}
          </button>
          <button
            className="btn"
            onClick={() =>
              setState((st) => ({
                ...st,
                journey: { currentStage: 1, stageStartedOn: new Date().toISOString(), history: [...st.journey.history, { at: new Date().toISOString(), from: st.journey.currentStage, to: 1, reason: 'Manual restart' }] },
              }))
            }
          >
            Restart the {SEGMENT_NAMES[state.segment]} journey at Stage 1
          </button>
          <label className="field">
            Type ERASE to delete all {SEGMENT_NAMES[state.segment]} trades and settings, on every device
            <input type="text" value={erase} onChange={(e) => setErase(e.target.value)} />
          </label>
          <button
            className="btn danger"
            disabled={erase !== 'ERASE'}
            onClick={() => {
              replaceState(freshState(state.segment));
              setErase('');
            }}
          >
            Erase {SEGMENT_NAMES[state.segment]} data
          </button>
        </div>
      </Section>
    </>
  );
}

function SyncNote() {
  const s = useSyncStatus();
  const text =
    s.phase === 'offline'
      ? "Can't reach your Mac"
      : s.phase === 'syncing'
        ? 'Saving…'
        : s.lastSaved
          ? `Saved ${new Date(s.lastSaved).toTimeString().slice(0, 5)}`
          : 'Saved';
  return (
    <span className={`sync-note ${s.phase}`}>
      <i />
      {text}
    </span>
  );
}
