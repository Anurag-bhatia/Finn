import type { Derived } from '../lib/derive';
import { STAGE_NAMES } from '../lib/journey';
import { nextFocus } from '../lib/focus';
import { LEAK_PHRASE, LEAK_RULE } from '../lib/leaks';
import type { AppState } from '../lib/types';
import { Meter, Section } from './common';

const WHAT: Record<number, string> = {
  1: 'Log every trade honestly. Nothing is judged yet: this builds your baseline and your list of leaks.',
  2: 'Your three most expensive leaks are now hard rules. The app enforces them with blocks, cooldowns and a checklist before entry.',
  3: 'Same size, rules only. This stage proves whether there is an edge after charges.',
  4: 'Size goes up only by rule, one step at a time, while you stay inside the monthly loss limit.',
};

function Steps({ stage }: { stage: number }) {
  return (
    <div className="steps" aria-label={`Stage ${stage} of 4`}>
      {([1, 2, 3, 4] as const).map((s) => (
        <div key={s} className={s === stage ? 'on' : s < stage ? 'done' : ''}>
          {STAGE_NAMES[s]}
        </div>
      ))}
    </div>
  );
}

/** The journey as a guide on the Today screen: where you are and the one thing to do next. */
export function YourPath({ state, d, onOpen }: { state: AppState; d: Derived; onOpen: () => void }) {
  const j = state.journey;
  const g = d.gate;
  const f = nextFocus(d, j.stageStartedOn);
  return (
    <Section title="Your path to profitable" aside={<button className="text-btn" onClick={onOpen}>Details</button>}>
      <Steps stage={j.currentStage} />
      <div className={`focus ${f.tone}`}>
        <span className="label">Focus now</span>
        <p className="focus-title">{f.title}</p>
        <p className="small ink-2">{f.detail}</p>
      </div>
      {g.needed > 0 && (
        <Meter
          used={g.stageTrades}
          max={g.needed}
          caption={`${Math.min(g.stageTrades, g.needed)} of ${g.needed} trades toward ${j.currentStage < 4 ? STAGE_NAMES[(j.currentStage + 1) as 2 | 3 | 4] : 'scaling'}`}
        />
      )}
    </Section>
  );
}

/** The whole path, shown once during onboarding so the trader sees where it goes. */
export const pathFor = (stage1Length: number) => [
  { stage: 1, name: STAGE_NAMES[1], job: 'Log every trade honestly. The app finds what is costing you money.', gate: `Your first ${stage1Length} trades` },
  { stage: 2, name: STAGE_NAMES[2], job: 'Your 3 most expensive mistakes become hard rules the app enforces.', gate: 'Rules followed on 18 of 20 trades' },
  { stage: 3, name: STAGE_NAMES[3], job: 'Same size, rules only. Prove the setup makes money after charges.', gate: '60 trades with positive expectancy, payoff 1.8+, rules 95%+' },
  { stage: 4, name: STAGE_NAMES[4], job: 'Add size one step at a time, only while inside your monthly limit.', gate: 'Ongoing' },
];

export function JourneyCard({ state, d }: { state: AppState; d: Derived }) {
  const j = state.journey;
  const g = d.gate;
  return (
    <Section title={`Stage ${j.currentStage}: ${STAGE_NAMES[j.currentStage]}`}>
      <Steps stage={j.currentStage} />
      <p className="lede">{WHAT[j.currentStage]}</p>
      {g.needed > 0 && <Meter used={g.stageTrades} max={g.needed} caption={`${Math.min(g.stageTrades, g.needed)} of ${g.needed} trades in this stage`} />}
      <div>
        {g.checks.map((c) => (
          <div key={c.label} className={`gate ${c.pass ? 'pass' : ''}`}>
            <span className="mark">{c.pass ? '✓' : ''}</span>
            <span>{c.label}</span>
            <span className={c.pass ? 'go' : 'ink-2'}>{c.value}</span>
          </div>
        ))}
      </div>
      {j.currentStage >= 2 && d.topLeaks.length > 0 && (
        <div className="list">
          {d.topLeaks.map((l) => (
            <div key={l.mistake} style={{ padding: '10px 0' }}>
              <div className="strong">{LEAK_PHRASE[l.mistake]}</div>
              <div className="small ink-2">{LEAK_RULE[l.mistake]}</div>
            </div>
          ))}
        </div>
      )}
      <p className="tiny ink-3">
        You drop back a stage if you hit the monthly loss limit, or follow your rules on fewer than 8 of 10 trades.
      </p>
      {j.history.length > 0 && (
        <div className="tiny ink-3">
          {j.history.slice(-4).reverse().map((h, i) => (
            <div key={i}>
              {h.at.slice(0, 10)}: Stage {h.from} to {h.to}, {h.reason.toLowerCase()}
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}
