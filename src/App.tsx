import { useEffect, useState, type ReactElement } from 'react';
import { useDerived, useNow } from './lib/derive';
import { advanceJourney } from './lib/journey';
import { api, ApiError } from './lib/api';
import { setActive, setState, useAppState, useLoaded } from './lib/store';
import { SEGMENT_NAMES, SEGMENTS } from './lib/types';
import { cachedOwner, signOut, startSync, useSyncStatus } from './lib/sync';
import type { Trade } from './lib/types';
import { Dashboard } from './ui/Dashboard';
import { Journal } from './ui/Journal';
import { Market } from './ui/Market';
import { Onboarding } from './ui/Onboarding';
import { SettingsScreen } from './ui/Settings';
import { SignIn } from './ui/SignIn';
import { emptyDraft, Sizer, type SizerDraft } from './ui/Sizer';
import { emptyEquityDraft, EquitySizer, type EquityDraft } from './ui/EquitySizer';
import { Today } from './ui/Today';
import { TradeSheet } from './ui/TradeSheet';

type Session = { kind: 'checking' } | { kind: 'in'; phone: string; offline?: boolean } | { kind: 'out'; notice?: string };
type Tab = 'today' | 'sizer' | 'stats' | 'journal' | 'market' | 'settings';
const TABS: Tab[] = ['today', 'sizer', 'stats', 'journal', 'market'];

const ICONS: Record<Tab, ReactElement> = {
  today: <path d="M12 3v2M12 19v2M5 12H3M21 12h-2M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />,
  sizer: <path d="M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM8 7h8v3H8zM8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01M16 17.5h.01" />,
  stats: <path d="M3 20h18M6 16v-5M11 16V6M16 16v-8M21 16v-3" />,
  journal: <path d="M5 4h11l3 3v13H5zM8 9h8M8 13h8M8 17h5" />,
  market: <path d="M3 17l5-5 4 3 8-9M15 6h5v5" />,
  settings: <path d="M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4" />,
};
const LABELS: Record<Tab, string> = { today: 'Today', sizer: 'Sizer', stats: 'Stats', journal: 'Journal', market: 'Market', settings: 'Settings' };
const TITLES: Record<Tab, string> = { today: 'Today', sizer: 'Size a trade', stats: 'Stats', journal: 'Journal', market: 'Market', settings: 'Settings' };

function Icon({ tab }: { tab: Tab }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[tab]}
    </svg>
  );
}

export default function App() {
  const state = useAppState();
  const loaded = useLoaded();
  const now = useNow();
  const d = useDerived(state, now);
  const [tab, setTab] = useState<Tab>(() => {
    const h = location.hash.slice(1) as Tab;
    return h in LABELS ? h : 'today';
  });
  const [draft, setDraft] = useState<SizerDraft>(emptyDraft);
  const [eqDraft, setEqDraft] = useState<EquityDraft>(emptyEquityDraft);
  const [sheet, setSheet] = useState<Trade | null>(null);
  const [redoOnboarding, setRedo] = useState(false);
  const [session, setSession] = useState<Session>({ kind: 'checking' });
  const sync = useSyncStatus();
  const signedIn = session.kind === 'in';

  async function connect(phone: string) {
    try {
      await startSync(phone, () => setSession({ kind: 'out', notice: 'You were signed out. Sign in again.' }));
      setSession({ kind: 'in', phone });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setSession({ kind: 'out' });
      else setSession({ kind: 'in', phone, offline: true });
    }
  }

  // On launch: signed in on the Mac? If the Mac can't be reached, keep working from this device's copy.
  useEffect(() => {
    if (!loaded) return;
    (async () => {
      try {
        await connect((await api.me()).phone);
      } catch (e) {
        const owner = e instanceof ApiError && e.status === 0 ? await cachedOwner() : null;
        if (owner) setSession({ kind: 'in', phone: owner, offline: true });
        else setSession({ kind: 'out', notice: e instanceof ApiError && e.status === 0 ? e.message : undefined });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // While offline, keep trying to reach the Mac.
  useEffect(() => {
    if (session.kind !== 'in' || !session.offline) return;
    const id = setInterval(() => {
      api.me().then((me) => connect(me.phone), () => {});
    }, 15000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    history.replaceState(null, '', `#${tab}`);
    window.scrollTo(0, 0);
  }, [tab]);

  // Move through the 4-stage journey whenever the numbers pass a gate (or fail a drop-back check).
  useEffect(() => {
    if (!loaded || !signedIn) return;
    const next = advanceJourney(state.journey, d.gate, new Date());
    if (next !== state.journey) setState((s) => ({ ...s, journey: next }));
  }, [loaded, signedIn, d.gate, state.journey]);

  if (!loaded || session.kind === 'checking') return null;
  if (session.kind === 'out') return <SignIn notice={session.notice} onSignedIn={(phone) => void connect(phone)} />;
  const switcher = (
    <div className="seg inline seg-switch" role="radiogroup" aria-label="Segment">
      {SEGMENTS.map((s) => (
        <button key={s} type="button" role="radio" aria-checked={s === state.segment} className={s === state.segment ? 'on' : ''} onClick={() => { setActive(s); setRedo(false); }}>
          {SEGMENT_NAMES[s]}
        </button>
      ))}
    </div>
  );
  if (!state.profile || redoOnboarding)
    return (
      <Onboarding
        key={state.segment}
        state={state}
        switcher={switcher}
        onDone={() => {
          setRedo(false);
          setTab('today');
        }}
      />
    );

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="title">{TITLES[tab]}</h1>
        <div className="actions">
          {tab !== 'market' && switcher}
          <button className={`icon-btn ${tab === 'settings' ? 'on' : ''}`} onClick={() => setTab('settings')} aria-label="Settings">
            <Icon tab="settings" />
          </button>
        </div>
      </header>

      <main className={`${tab === 'stats' || tab === 'market' ? 'wide' : ''} ${tab === 'sizer' ? 'has-dock' : ''}`}>
        {(session.offline || sync.phase === 'offline') && (
          <p className="callout">
            <b>Can't reach your Mac.</b> Everything you do is saved on this device and syncs when the Mac is back on the same Wi-Fi.
          </p>
        )}
        {tab === 'today' && <Today state={state} d={d} now={now} onNew={() => setTab('sizer')} onOpenTrade={setSheet} goStats={() => setTab('stats')} />}
        {tab === 'sizer' &&
          (state.segment === 'equity' ? (
            <EquitySizer state={state} now={now} draft={eqDraft} setDraft={setEqDraft} onOpened={() => setTab('today')} />
          ) : (
            <Sizer state={state} now={now} draft={draft} setDraft={setDraft} onOpened={() => setTab('today')} />
          ))}
        {tab === 'stats' && <Dashboard state={state} d={d} now={now} />}
        {tab === 'market' && <Market />}
        {tab === 'journal' && <Journal state={state} d={d} now={now} onOpenTrade={setSheet} />}
        {tab === 'settings' && (
          <SettingsScreen
            state={state}
            d={d}
            phone={session.phone}
            onRedoOnboarding={() => setRedo(true)}
            onSignOut={async () => {
              await signOut();
              setTab('today');
              setSession({ kind: 'out' });
            }}
          />
        )}
      </main>

      <nav className="tabs" aria-label="Main">
        {TABS.map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}>
            <Icon tab={t} />
            {LABELS[t]}
          </button>
        ))}
      </nav>

      {sheet && <TradeSheet key={sheet.id} trade={state.trades.find((t) => t.id === sheet.id) ?? sheet} onClose={() => setSheet(null)} />}
    </div>
  );
}
