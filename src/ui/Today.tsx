import { dayKey, fmtTime, isAfterClose, pnlDay } from '../lib/dates';
import type { Derived } from '../lib/derive';
import { LEAK_PHRASE } from '../lib/leaks';
import { setState } from '../lib/store';
import type { AppState, DayReview, Trade } from '../lib/types';
import { fx, Meter, Money, pct, rupees, Section, sizeText, tradeName } from './common';
import { YourPath } from './Journey';
import { winRateDifficulty } from '../lib/plan';

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const short = (key: string) => new Date(key + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export function TradeRow({ t, onClick, showDate }: { t: Trade; onClick: () => void; showDate?: boolean }) {
  const open = t.status === 'open';
  const multiDay = t.status === 'closed' ? pnlDay(t) !== t.date : t.date !== dayKey(new Date());
  return (
    <button className="row-item" onClick={onClick}>
      <div>
        <div className="main">
          {tradeName(t)}
          <span className="ink-3" style={{ fontWeight: 400 }}>
            {'  '}
            {sizeText(t)}
          </span>
        </div>
        <div className="meta">
          {(showDate || multiDay) && `${short(t.date)} `}
          {fmtTime(t.entryTime)}
          {t.exitTime && `–${multiDay ? `${short(pnlDay(t))} ` : ''}${fmtTime(t.exitTime)}`}, {t.setup}
        </div>
      </div>
      <div className="right">
        {open ? (
          <span className="tag go">Open</span>
        ) : (
          <>
            <Money v={t.netPnl ?? 0} className="pnl" />
            <span className="meta">
              {fx(t.entryPremium)} → {fx(t.exitPremium)}, {fx(t.rMultiple, 1)}R
            </span>
          </>
        )}
      </div>
      {(t.mistakes.length > 0 || (!t.rulesFollowed && !open) || t.emotion) && (
        <div className="tags">
          {t.mistakes.map((m) => (
            <span key={m} className="tag stop">
              {cap(m)}
            </span>
          ))}
          {!t.rulesFollowed && !t.mistakes.length && <span className="tag stop">Rule break</span>}
          {t.emotion && t.emotion !== 'calm' && <span className="tag">{t.emotion}</span>}
        </div>
      )}
    </button>
  );
}

export function StatusLight({ d }: { d: Derived }) {
  const b = d.breakers;
  const stop = b.reasons.length > 0;
  const caution = b.streak.active || b.streak.halfDay;
  const notes: string[] = [];
  if (b.streak.active) notes.push(`Losing streak: trade 1 lot for the next 2 trades.`);
  if (b.streak.halfDay) notes.push('Two red days in a row: half day, 1 trade max.');
  return (
    <div className={`status ${stop ? 'stop' : caution ? 'wait' : ''}`} role="status">
      <span className="lamp" />
      <div>
        <div className="head">{stop ? (b.reasons.length === 1 ? b.reasons[0].message : 'Stop trading for now') : caution ? 'Trade, with care' : 'Clear to trade'}</div>
        {(stop && b.reasons.length > 1) || notes.length ? (
          <ul>
            {stop && b.reasons.length > 1 && b.reasons.map((r) => <li key={r.code}>{r.message}</li>)}
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

export function Today({
  state,
  d,
  now,
  onNew,
  onOpenTrade,
  goStats,
}: {
  state: AppState;
  d: Derived;
  now: Date;
  onNew: () => void;
  onOpenTrade: (t: Trade) => void;
  goStats: () => void;
}) {
  const tk = dayKey(now);
  // Closed today includes swing trades opened earlier: their P&L lands on the exit day.
  const closedToday = state.trades.filter((t) => t.status === 'closed' && pnlDay(t) === tk).sort((a, b) => (b.exitTime ?? '').localeCompare(a.exitTime ?? ''));
  const b = d.breakers;
  const open = b.openTrades;
  const lossUsed = d.lim.dailyLimit - b.riskLeftToday;
  const gap = d.month.rulesPnl - d.month.net;
  const maxLeak = Math.max(...d.topLeaks.map((l) => l.cost), 1);

  return (
    <>
      <StatusLight d={d} />

      <Section>
        <div className="pair">
          <div>
            <span className="label">Today</span>
            <Money v={b.netToday} className="readout xl" />
          </div>
          <div style={{ justifyItems: 'end', textAlign: 'right' }}>
            <span className="label">Trades</span>
            <span className="readout xl">
              {b.tradesToday}
              <span className="ink-3">/{b.maxToday}</span>
            </span>
          </div>
        </div>
        <Meter
          used={lossUsed}
          max={d.lim.dailyLimit}
          caption={`${rupees(b.riskLeftToday)} you can still lose today`}
          right={b.netToday > 0.5 ? `limit ${rupees(d.lim.dailyLimit)} + profit` : `limit ${rupees(d.lim.dailyLimit)}`}
        />
      </Section>

      {open.map((t) => (
        <div key={t.id} className="panel live">
          <div className="section-head">
            <h2>
              Open: {tradeName(t)}, {sizeText(t)}
            </h2>
            <span className="aside">since {fmtTime(t.entryTime)}</span>
          </div>
          <div className="plan-strip" style={{ background: 'var(--raised-2)' }}>
            <div>
              <span className="k">Entry</span>
              <span className="v">{fx(t.entryPremium)}</span>
            </div>
            <div>
              <span className="k">Stop</span>
              <span className="v stop">{fx(t.stopPremium)}</span>
            </div>
            <div>
              <span className="k">Target</span>
              <span className="v go">{fx(t.targetPremium)}</span>
            </div>
          </div>
          <button className="btn primary block" onClick={() => onOpenTrade(t)}>
            Close trade
          </button>
        </div>
      ))}

      {open.length === 0 && (
        <button className={`btn block ${b.reasons.length ? '' : 'primary'}`} onClick={onNew}>
          {b.reasons.length ? 'Open the sizer anyway' : 'Plan a trade'}
        </button>
      )}

      <YourNumbers d={d} goal={state.settings.monthlyGoal} />

      <YourPath state={state} d={d} onOpen={goStats} />

      {closedToday.length > 0 && (
        <Section title="Today's trades">
          <div className="list">
            {closedToday.map((t) => (
              <TradeRow key={t.id} t={t} onClick={() => onOpenTrade(t)} />
            ))}
          </div>
        </Section>
      )}

      <Section title="This month" aside={`${d.month.n} trade${d.month.n === 1 ? '' : 's'}`}>
        <div className="pair">
          <div>
            <span className="label">Rules-only P&L</span>
            <Money v={d.month.rulesPnl} className="readout lg" />
          </div>
          <div>
            <span className="label">Actual P&L</span>
            <Money v={d.month.net} className="readout lg" />
          </div>
        </div>
        <p className="lede">
          {d.month.n === 0
            ? 'Your rules-only P&L appears here once you close a trade.'
            : gap > 0.5
              ? `Breaking your rules cost you ${rupees(gap)} this month.`
              : d.month.rulesCount === d.month.n
                ? 'You followed your rules on every trade this month.'
                : "Your rule breaks haven't cost you money this month. They will."}
        </p>
      </Section>

      {d.topLeaks.length > 0 && (
        <Section title="Where the money leaks" aside={<button className="text-btn" onClick={goStats}>All stats</button>}>
          <div className="list">
            {d.topLeaks.map((l) => (
              <div key={l.mistake} className="leak">
                <span>
                  {LEAK_PHRASE[l.mistake]} <span className="ink-3 small">({l.count} trade{l.count > 1 ? 's' : ''})</span>
                </span>
                <span className="amt">{rupees(l.cost)}</span>
                <div className="bar">
                  <i style={{ width: `${(l.cost / maxLeak) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {isAfterClose(now) && closedToday.length > 0 && <DailyReview state={state} date={tk} trades={closedToday} />}

    </>
  );
}

/** The two numbers that decide everything: the most you can lose on a trade, and the win rate to hold. */
function YourNumbers({ d, goal }: { d: Derived; goal: number }) {
  const c = d.coach;
  const goalMet = c.goalRemaining <= 0;
  const hold = goalMet || !Number.isFinite(c.requiredWR) ? c.breakeven : Math.max(c.breakeven, c.requiredWR);
  const diff = winRateDifficulty(hold);
  const m = d.month;
  return (
    <Section title="Your numbers" aside={c.enoughData ? 'From your trades' : `Estimated until 20 trades`}>
      <div className="pair">
        <div>
          <span className="label">Most you can lose a trade</span>
          <span className="readout lg">{rupees(d.lim.maxRisk)}</span>
          <span className="tiny ink-3">Every stop must fit inside this</span>
        </div>
        <div>
          <span className="label">Win rate to hold</span>
          <span className={`readout lg ${diff.tone}`}>{Number.isFinite(hold) ? pct(hold) : '–'}</span>
          <span className="tiny ink-3">{diff.label}</span>
        </div>
      </div>
      <p className="lede">
        {goalMet
          ? `You've reached your ${rupees(goal)} goal this month. Keep winning at least ${pct(c.breakeven)} of trades to hold on to it.`
          : c.requiredWR > 0.7
            ? `Your ${rupees(goal)} goal now needs ${Number.isFinite(c.requiredWR) ? pct(c.requiredWR) : 'more than 100%'} of the trades left. That's out of reach this month: aim to stay above ${pct(c.breakeven)} and protect capital.`
            : `Break even at ${pct(c.breakeven)}. To make ${rupees(goal)} this month, win ${pct(hold)} of the ${c.tradesLeft} trades left${m.n ? `; you're at ${pct(m.winRate)} so far (${m.wins} of ${m.n})` : ''}.`}
      </p>
    </Section>
  );
}

function DailyReview({ state, date, trades }: { state: AppState; date: string; trades: Trade[] }) {
  const r: DayReview = state.reviews[date] ?? { date, screenshots: false, mistakesTagged: false, lesson: '' };
  const save = (patch: Partial<DayReview>) => setState((s) => ({ ...s, reviews: { ...s.reviews, [date]: { ...r, ...patch } } }));
  const missingShots = trades.filter((t) => !t.screenshot).length;
  const done = r.screenshots && r.mistakesTagged && r.lesson.trim().length > 0;
  return (
    <Section title="End-of-day review" aside={done ? <span className="go">Done</span> : 'Market closed'}>
      <label className="check">
        <input type="checkbox" checked={r.screenshots} onChange={(e) => save({ screenshots: e.target.checked })} />
        <span>
          Screenshots added
          {missingShots > 0 && <span className="wait"> ({missingShots} missing)</span>}
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={r.mistakesTagged} onChange={(e) => save({ mistakesTagged: e.target.checked })} />
        <span>Mistakes and emotions tagged</span>
      </label>
      <label className="field">
        One lesson from today
        <textarea value={r.lesson} onChange={(e) => save({ lesson: e.target.value })} placeholder="What will you do differently tomorrow?" />
      </label>
    </Section>
  );
}
