import { useEffect, useState, type ReactNode } from 'react';
import { buildPlan, winRateDifficulty, winRateFor } from '../lib/plan';
import { setState } from '../lib/store';
import type { AppState } from '../lib/types';
import { More, NumField, pct, rupees, Section } from './common';
import { pathFor } from './Journey';

const CAPITAL_PICKS = [25000, 50000, 100000, 200000];
const LOSS_PCTS = [2, 3, 4];

export function Onboarding({ state, onDone, switcher }: { state: AppState; onDone: () => void; switcher?: ReactNode }) {
  const equity = state.segment === 'equity';
  const s = state.settings;
  const [step, setStepState] = useState(0);

  // Each step is a history entry, so the phone's back gesture steps back instead of leaving the app.
  useEffect(() => {
    history.replaceState({ onboardingStep: 0 }, '');
    const onPop = (e: PopStateEvent) => setStepState(Math.max(0, Number(e.state?.onboardingStep) || 0));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function setStep(next: number) {
    if (next === step) return;
    if (next > step) {
      history.pushState({ onboardingStep: next }, '');
      setStepState(next);
    } else history.go(next - step);
    window.scrollTo(0, 0);
  }
  const [capital, setCapital] = useState<number | ''>(state.profile?.capital ?? '');
  const [dailyLoss, setDailyLoss] = useState<number | ''>(state.profile?.dailyLoss ?? '');
  const [tradesPerDay, setTradesPerDay] = useState<number>(state.profile?.tradesPerDay ?? s.maxTradesPerDay);

  const cap = capital === '' ? 0 : capital;
  const loss = dailyLoss === '' ? 0 : dailyLoss;
  const plan = buildPlan({ capital: cap, dailyLoss: loss, tradesPerDay }, s, state.segment);
  const lossPct = cap > 0 ? loss / cap : 0;
  const realisticGoal = plan.settings.monthlyGoal ?? 0;
  const [goalInput, setGoal] = useState<number | ''>(state.profile ? s.monthlyGoal : '');
  const goal = goalInput;
  // Start the goal at the realistic (40% win rate) figure the first time the plan opens.
  useEffect(() => {
    if (step === 3 && goalInput === '') setGoal(realisticGoal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  const goalWR = winRateFor(goal === '' ? 0 : goal, plan.tradesPerMonth, plan.avgWin, plan.avgLoss);
  const goalDiff = winRateDifficulty(goalWR);
  const roundTo = (n: number) => Math.max(500, Math.round(n / 500) * 500);
  const goalPicks = [...new Set([0.4, 0.45, 0.5].map((wr) => roundTo((wr * plan.avgWin - (1 - wr) * plan.avgLoss) * plan.tradesPerMonth)))];
  const lossTone = lossPct > 0.05 ? 'stop' : lossPct > 0.04 ? 'wait' : 'go';

  function finish() {
    setState((st) => ({
      ...st,
      settings: { ...st.settings, ...plan.settings, monthlyGoal: goal === '' ? 0 : goal },
      profile: { capital: cap, dailyLoss: loss, tradesPerDay, onboardedAt: new Date().toISOString() },
    }));
    onDone();
  }

  return (
    <div className="onboard">
      <div className="onboard-top">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <button className="back-btn" onClick={() => setStep(step - 1)} disabled={step === 0} aria-label="Back to the previous step">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" />
            </svg>
            Back
          </button>
          {switcher}
        </div>
        <nav className="steps" aria-label={`Step ${step + 1} of 4`}>
          {['Capital', 'Daily loss', 'Trades', 'Your plan'].map((l, i) =>
            i < step ? (
              <button key={l} className="done" onClick={() => setStep(i)} aria-label={`Go back to ${l}`}>
                {l}
              </button>
            ) : (
              <div key={l} className={i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}>
                {l}
              </div>
            ),
          )}
        </nav>
      </div>

      {step === 0 && (
        <div className="onboard-body">
          <h1 className="onboard-q">How much capital do you trade {equity ? 'stocks' : 'F&O'} with?</h1>
          <p className="lede">
            {equity
              ? 'Only the money you trade stocks with: intraday, swing and delivery. Your F&O capital is set up separately.'
              : 'Only the money you trade NIFTY options with. Your equity capital is set up separately.'}{' '}
            Every limit in this journal is worked out from this.
          </p>
          <NumField label="Capital" value={capital} onChange={setCapital} big autoFocus placeholder="60000" hint={cap > 0 ? rupees(cap) : ' '} />
          <div className="chips">
            {CAPITAL_PICKS.map((c) => (
              <button key={c} className={`chip ${cap === c ? 'on' : ''}`} onClick={() => setCapital(c)}>
                {rupees(c)}
              </button>
            ))}
          </div>
          <div className="onboard-foot">
            <button className="btn primary block" disabled={cap <= 0} onClick={() => setStep(1)}>
              Continue
            </button>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="onboard-body">
          <h1 className="onboard-q">How much can you afford to lose in one day?</h1>
          <p className="lede">When your losses for the day reach this, the app tells you to stop. Pick a number you could lose three days in a row and still sleep.</p>
          <NumField
            label="Daily loss limit"
            value={dailyLoss}
            onChange={setDailyLoss}
            big
            autoFocus
            placeholder={String(Math.round(cap * 0.04))}
            hint={loss > 0 ? <span className={lossTone}>{pct(lossPct, 1)} of your capital</span> : ' '}
          />
          <div className="chips">
            {LOSS_PCTS.map((p) => {
              const v = Math.round((cap * p) / 100);
              return (
                <button key={p} className={`chip ${loss === v ? 'on' : ''}`} onClick={() => setDailyLoss(v)}>
                  {rupees(v)} ({p}%)
                </button>
              );
            })}
          </div>
          {plan.warnings
            .filter((w) => w.includes('of capital in a day') || w.includes('larger than your capital'))
            .map((w) => (
              <p key={w} className="callout stop">
                {w}
              </p>
            ))}
          <div className="onboard-foot">
            <button className="btn primary block" disabled={loss <= 0 || loss > cap} onClick={() => setStep(2)}>
              Continue
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="onboard-body">
          <h1 className="onboard-q">How many trades do you take in a day?</h1>
          <p className="lede">Your daily loss is split across these trades, so losing all of them lands exactly on your limit. The app stops you after this many.</p>
          <div className="seg" role="radiogroup" aria-label="Trades a day">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={n === tradesPerDay} className={n === tradesPerDay ? 'on' : ''} style={{ minHeight: 56, fontSize: 20 }} onClick={() => setTradesPerDay(n)}>
                {n}
              </button>
            ))}
          </div>
          <table className="kv">
            <tbody>
              <tr>
                <td>Risk per trade<span className="note">{rupees(loss)} ÷ {tradesPerDay} trade{tradesPerDay > 1 ? 's' : ''}</span></td>
                <td>{rupees(plan.riskPerTrade)}</td>
              </tr>
              {equity
                ? plan.positions.map((p) => (
                    <tr key={p.stopPct}>
                      <td>
                        Position at a {p.stopPct}% stop<span className="note">how much stock this risk lets you hold</span>
                      </td>
                      <td>{rupees(p.value)}</td>
                    </tr>
                  ))
                : plan.maxStopPts.map((m) => (
                    <tr key={m.lots}>
                      <td>
                        Widest stop at {m.lots} lot{m.lots > 1 ? 's' : ''}<span className="note">at delta 0.5</span>
                      </td>
                      <td className={m.points < 10 ? 'stop' : ''}>{m.points.toFixed(0)} NIFTY pts</td>
                    </tr>
                  ))}
              <tr>
                <td>Trades a month<span className="note">about 21 trading days</span></td>
                <td>{plan.tradesPerMonth}</td>
              </tr>
            </tbody>
          </table>
          {plan.warnings
            .filter((w) => !w.includes('of capital in a day'))
            .map((w) => (
              <p key={w} className="callout stop">
                {w}
              </p>
            ))}
          <div className="onboard-foot">
            <button className="btn primary block" onClick={() => setStep(3)}>
              See my plan
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="onboard-body">
          <h1 className="onboard-q">Your plan</h1>

          <div className="pair">
            <div>
              <span className="label">Most you can lose a trade</span>
              <span className="readout xl">{rupees(plan.riskPerTrade)}</span>
              <span className="tiny ink-3">Every stop must fit inside this. The Sizer blocks trades that don't.</span>
            </div>
            <div>
              <span className="label">Win rate to break even</span>
              <span className="readout xl">{pct(plan.breakevenWR)}</span>
              <span className="tiny ink-3">At 1:{s.minRR} after charges. Below this you lose money.</span>
            </div>
          </div>

          <Section title="Your monthly goal">
            <NumField label="Profit you want a month" value={goal} onChange={setGoal} hint={goal !== '' && goal > 0 ? `${rupees(goal / plan.tradesPerMonth)} a trade on average, over ${plan.tradesPerMonth} trades` : ' '} />
            <div className="chips">
              {goalPicks.map((g) => (
                <button key={g} className={`chip ${goal === g ? 'on' : ''}`} onClick={() => setGoal(g)}>
                  {rupees(g)}
                </button>
              ))}
            </div>
            <div className={`focus ${goalDiff.tone}`}>
              <span className="label">Win rate you need to hold</span>
              <p className="readout lg">{Number.isFinite(goalWR) ? pct(goalWR) : '–'}</p>
              <p className="small ink-2">
                {goalDiff.label}. That's {Number.isFinite(goalWR) ? Math.ceil(goalWR * 10 - 1e-9) : '–'} wins in every 10 trades, each win about {rupees(plan.avgWin)}, each loss {rupees(plan.avgLoss)}.
              </p>
            </div>
            <p className="tiny ink-3">
              The worst month your rules allow is <b className="stop">−{rupees(plan.monthlyLimit)}</b>. These are estimates; after 20 trades the app uses your real win rate and payoff.
            </p>
          </Section>

          <Section title="Your path to profitable">
            <ol className="path" style={{ margin: 0, padding: 0 }}>
              {pathFor(s.stage1Length).map((p) => (
                <li key={p.stage}>
                  <span className="n">{p.stage}</span>
                  <span className="nm">{p.name}</span>
                  <span className="small ink-2">{p.job}</span>
                  <span className="gt">Move on after: {p.gate}</span>
                </li>
              ))}
            </ol>
          </Section>

          <More title="Your rules" summary={`${tradesPerDay} trade${tradesPerDay > 1 ? 's' : ''} a day, stop at −${rupees(loss)}`}>
            <table className="kv">
              <tbody>
                <tr>
                  <td>Trades a day</td>
                  <td>{tradesPerDay}</td>
                </tr>
                <tr>
                  <td>Stop for the day at</td>
                  <td className="stop">−{rupees(loss)}</td>
                </tr>
                <tr>
                  <td>Stop for the week at</td>
                  <td className="stop">−{rupees(plan.weeklyLimit)}</td>
                </tr>
                <tr>
                  <td>Stop live trading and review at<span className="note">for the month</span></td>
                  <td className="stop">−{rupees(plan.monthlyLimit)}</td>
                </tr>
                {equity
                  ? plan.positions.slice(0, 2).map((p) => (
                      <tr key={p.stopPct}>
                        <td>Position at a {p.stopPct}% stop</td>
                        <td>{rupees(p.value)}</td>
                      </tr>
                    ))
                  : plan.maxStopPts.map((m) => (
                      <tr key={m.lots}>
                        <td>
                          Widest stop at {m.lots} lot{m.lots > 1 ? 's' : ''}<span className="note">at delta 0.5</span>
                        </td>
                        <td>{m.points.toFixed(0)} NIFTY pts</td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </More>

          <div className="onboard-foot">
            <button className="btn primary block" disabled={goal === '' || goal < 0} onClick={finish}>
              {state.profile ? 'Save my plan' : 'Start Stage 1'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
