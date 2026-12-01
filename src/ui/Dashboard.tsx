import { useState } from 'react';
import { dayKey, monthKey, pnlDay, weekKey } from '../lib/dates';
import type { Derived } from '../lib/derive';
import { LEAK_PHRASE, leakReport } from '../lib/leaks';
import { computeStats, consecutiveWinsToTarget, excursions, winsFor, type Stats } from '../lib/stats';
import type { AppState, ClosedTrade, Setup } from '../lib/types';
import { DailyBars, EquityChart, MaeHistogram, RollingWinRate } from './Charts';
import { Fact, fx, Meter, Money, More, pct, rupees, Section, Seg } from './common';
import { JourneyCard } from './Journey';

const PERIODS = ['Today', 'Week', 'Month', 'All'] as const;
type Period = (typeof PERIODS)[number];
const PERIOD_WORDS: Record<Period, string> = { Today: 'today', Week: 'this week', Month: 'this month', All: 'so far' };

export function filterPeriod(ts: ClosedTrade[], p: Period, now: Date): ClosedTrade[] {
  if (p === 'Today') return ts.filter((t) => pnlDay(t) === dayKey(now));
  if (p === 'Week') return ts.filter((t) => weekKey(pnlDay(t) + 'T12:00') === weekKey(now));
  if (p === 'Month') return ts.filter((t) => pnlDay(t).startsWith(monthKey(now)));
  return ts;
}

const wins = (k: number) => (Number.isFinite(k) ? `${k} win${k === 1 ? '' : 's'}` : '–');

function EdgeGauge({ winRate, breakeven, estimated }: { winRate: number; breakeven: number; estimated: boolean }) {
  const ahead = winRate >= breakeven;
  return (
    <div className="gauge" aria-label={`Win rate ${pct(winRate)}, breakeven ${pct(breakeven)}`}>
      <div className="fill" style={{ width: `${winRate * 100}%`, background: ahead ? 'var(--go)' : 'var(--stop)' }} />
      <span className={`you ${ahead ? 'go' : 'stop'}`} style={{ left: `${Math.min(92, Math.max(8, winRate * 100))}%` }}>
        You {pct(winRate)}
      </span>
      <div className="tick" style={{ left: `${breakeven * 100}%` }}>
        <span>
          Breakeven {pct(breakeven)}
          {estimated && ' (est.)'}
        </span>
      </div>
    </div>
  );
}

export function Dashboard({ state, d, now }: { state: AppState; d: Derived; now: Date }) {
  const [period, setPeriod] = useState<Period>('Month');
  const [setup, setSetup] = useState<Setup | 'All'>('All');
  const ts = filterPeriod(d.closed, period, now).filter((t) => setup === 'All' || t.setup === setup);
  const st = computeStats(ts);
  const leaks = leakReport(ts).filter((l) => l.cost > 0);
  const exc = excursions(ts);
  const c = d.coach;
  const all = d.all;
  const s = state.settings;
  const when = PERIOD_WORDS[period];
  const gap = st.rulesPnl - st.net;
  const maxLeak = Math.max(...leaks.map((l) => l.cost), 1);
  const be = st.n >= 20 ? st.breakeven : c.breakeven;

  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <Seg inline label="Period" options={PERIODS} value={period} onChange={setPeriod} />
        <select className="filter" value={setup} onChange={(e) => setSetup(e.target.value as Setup | 'All')} aria-label="Setup">
          <option value="All">All setups</option>
          {[...new Set([...s.setups, ...d.closed.map((t) => t.setup)])].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </div>

      <Section>
        <div className="pair">
          <div>
            <span className="label">Rules-only P&L</span>
            <Money v={st.rulesPnl} className="readout xl" />
          </div>
          <div>
            <span className="label">Actual P&L</span>
            <Money v={st.net} className="readout xl" />
          </div>
        </div>
        <p className="lede">
          {st.n === 0
            ? `No closed trades ${when}. Pick a longer period, or close a trade to start.`
            : gap > 0.5
              ? `Breaking your rules cost you ${rupees(gap)} ${when}. Closing that gap is the fastest way to profit.`
              : `Rule breaks haven't cost you money ${when}.`}
        </p>
      </Section>

      {st.n > 0 && (
        <div className="cols">
          <Section title="Is there an edge?" aside={`${st.n} trade${st.n === 1 ? '' : 's'}`}>
            <p className="lede">
              You win {pct(st.winRate)} of trades. At your payoff you need {pct(be)} to break even
              {st.n >= 20 ? '' : ' (estimated from your planned RR until 20 trades)'}.
              {st.n >= 20 && (st.edge > 0 ? ` That's an edge of ${pct(st.edge, 1)}.` : ` You're ${pct(-st.edge, 1)} short.`)}
            </p>
            <EdgeGauge winRate={st.winRate} breakeven={be} estimated={st.n < 20} />
            <div className="facts">
              <Fact k="Expectancy per trade" v={<Money v={st.expectancy} />} />
              <Fact k="Payoff (avg win ÷ avg loss)" v={Number.isFinite(st.payoff) ? fx(st.payoff) : '∞'} className={st.payoff >= 2 ? 'go' : ''} />
              <Fact k="Average win" v={rupees(st.avgWin)} />
              <Fact k="Average loss" v={rupees(st.avgLoss)} />
            </div>
          </Section>

          <Section title="Where the money leaks" aside={leaks.length ? `${rupees(leaks.reduce((a, l) => a + l.cost, 0))} total` : undefined}>
            {leaks.length === 0 ? (
              <p className="empty">No tagged mistakes cost you money {when}.</p>
            ) : (
              <div className="list">
                {leaks.map((l) => (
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
            )}
            <table className="kv">
              <tbody>
                <tr>
                  <td>Trades where you followed the rules<span className="note">{st.rulesCount} of {st.n}, {pct(st.ruleRate)}</span></td>
                  <td><Money v={st.rulesPnl} /></td>
                </tr>
                <tr>
                  <td>Trades where you broke them<span className="note">{st.n - st.rulesCount} of {st.n}</span></td>
                  <td><Money v={st.brokenPnl} /></td>
                </tr>
              </tbody>
            </table>
          </Section>
        </div>
      )}

      {st.n > 0 && (
        <div className="cols">
          <Section title="Equity, after charges">
            <EquityChart st={st} />
          </Section>
          <Section title="Day by day">
            <DailyBars st={st} />
          </Section>
        </div>
      )}

      <div className="cols">
        <WinsNeeded d={d} s={s} />
        <Section title="Proof" aside={`${all.n} of 100 trades`}>
          <Meter used={all.n} max={100} caption={all.n < 20 ? 'Numbers become usable at 20' : all.n < 60 ? 'Verdict at 60' : all.n < 100 ? 'Solid at 100' : 'Enough trades to trust'} right="20, 60, 100" />
          <Validation st={all} />
        </Section>
      </div>

      {st.n > 0 && (
        <div className="cols">
          <Section title="How your trades move">
            {exc.withData === 0 ? (
              <p className="empty">Enter the worst and best price when you close a trade to see early exits and stop fit.</p>
            ) : (
              <>
                <p className="lede">
                  {exc.moneyLeft > 0.5 ? (
                    <>
                      You left <b className="stop">{rupees(exc.moneyLeft)}</b> on the table by exiting {exc.earlyExits.length} winner{exc.earlyExits.length > 1 ? 's' : ''} early.
                    </>
                  ) : (
                    'No early exits on winners that ran to 2R.'
                  )}{' '}
                  {pct(exc.reach.r1)} of trades reached 1R, {pct(exc.reach.r2)} reached 2R and {pct(exc.reach.r3)} reached 3R.
                  {exc.reach.r3 < 0.25 && exc.withData >= 10 && ' 1:2 targets suit this setup better than 1:3.'}
                </p>
                <span className="label">How far winners went against you first</span>
                <MaeHistogram buckets={exc.maeBuckets} />
                <p className="tiny ink-3">
                  If most winners never went past 0.4R, your stops may be wider than needed. If many went to 0.8R or more, your stops are about right. Review this every 30 trades, never mid-trade.
                </p>
              </>
            )}
          </Section>
          <Section title="Win rate, last 20 trades">
            <RollingWinRate st={st} breakeven={be} />
          </Section>
        </div>
      )}

      {st.n > 0 && (
        <div>
          <More title="Every number" summary={`${st.n} trades ${when}`}>
            <div className="facts">
              <Fact k="Wins / losses" v={`${st.wins} / ${st.losses}`} />
              <Fact k="Net P&L, % of capital" v={pct(st.net / d.lim.capital, 1)} className={st.net >= 0 ? 'go' : 'stop'} />
              <Fact k="Average R" v={`${fx(st.avgR)}R`} />
              <Fact k="Largest win" v={<Money v={st.largestWin} />} />
              <Fact k="Largest loss" v={<Money v={st.largestLoss} />} />
              <Fact k="Longest losing run" v={st.longestLosingStreak} />
              <Fact k="Max drawdown" v={rupees(st.maxDrawdown)} />
              <Fact k="Charges paid" v={rupees(st.totalCharges)} />
              <Fact k="Charges, % of gross profit" v={pct(st.chargesPctGrossProfit)} />
              <Fact k="Rules followed" v={pct(st.ruleRate)} className={st.ruleRate >= 0.95 ? 'go' : st.ruleRate < 0.8 ? 'stop' : ''} />
            </div>
          </More>
        </div>
      )}

      <JourneyCard state={state} d={d} />
    </>
  );
}

function WinsNeeded({ d, s }: { d: Derived; s: AppState['settings'] }) {
  const c = d.coach;
  const all = d.all;
  const kTarget = consecutiveWinsToTarget(all.n, all.wins, c.targetWR);
  const unrealistic = c.requiredWR > 0.7;
  return (
    <Section title="Wins you need" aside={c.enoughData ? undefined : `Estimated, ${all.n} of 20 trades`}>
      <table className="kv">
        <tbody>
          <tr>
            <td>To reach a {pct(c.targetWR)} win rate<span className="note">your target: breakeven + 5%, or what the goal needs</span></td>
            <td>{all.n ? `${wins(kTarget)} in a row` : '–'}</td>
          </tr>
          <tr>
            <td>To hit the {rupees(s.monthlyGoal)} monthly goal<span className="note">{rupees(c.goalRemaining)} to go</span></td>
            <td>{wins(winsFor(c.goalRemaining, c.avgWin))}</td>
          </tr>
          <tr>
            <td>To recover the drawdown<span className="note">{rupees(all.currentDrawdown)} below your peak</span></td>
            <td>{wins(winsFor(all.currentDrawdown, c.avgWin))}</td>
          </tr>
          <tr>
            <td>Win rate the goal needs<span className="note">over the {c.tradesLeft} trades left this month</span></td>
            <td className={unrealistic ? 'stop' : ''}>{Number.isFinite(c.requiredWR) ? pct(c.requiredWR) : '–'}</td>
          </tr>
        </tbody>
      </table>
      {unrealistic && (
        <p className="callout stop">
          <b>This month's goal is out of reach.</b> It needs a {Number.isFinite(c.requiredWR) ? pct(c.requiredWR) : '100%+'} win rate. Don't add trades to chase it: protect capital and carry the process into next month.
        </p>
      )}
    </Section>
  );
}

function Validation({ st }: { st: Stats }) {
  if (st.n < 60)
    return <p className="small ink-2">The verdict appears at 60 trades. Before that, luck moves the win rate too much to judge.</p>;
  const pass = st.expectancy > 0 && st.payoff >= 2 && st.ruleRate >= 0.95;
  const verdict = pass ? 'Edge positive' : st.expectancy < 0 ? 'No edge yet: expectancy is negative' : 'Not proven yet';
  return (
    <>
      <p className={`readout md ${pass ? 'go' : 'stop'}`}>{verdict}</p>
      <table className="kv">
        <tbody>
          <tr>
            <td>Expectancy after charges above ₹0</td>
            <td className={st.expectancy > 0 ? 'go' : 'stop'}>{rupees(st.expectancy)}</td>
          </tr>
          <tr>
            <td>Payoff of 2 or more</td>
            <td className={st.payoff >= 2 ? 'go' : 'stop'}>{fx(st.payoff)}</td>
          </tr>
          <tr>
            <td>Rules followed on 95% or more</td>
            <td className={st.ruleRate >= 0.95 ? 'go' : 'stop'}>{pct(st.ruleRate)}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}
