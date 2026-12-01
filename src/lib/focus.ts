import type { Derived } from './derive';
import { LEAK_PHRASE, LEAK_RULE } from './leaks';
import { computeStats } from './stats';

const rs = (n: number) => `₹${Math.round(Math.abs(n)).toLocaleString('en-IN')}`;
const pc = (n: number) => `${Math.round(n * 100)}%`;

export interface Focus {
  tone: 'go' | 'wait' | 'stop';
  title: string;
  detail: string;
}

/**
 * The one thing to work on right now. Today's state (breakers, streak) comes first,
 * then the job of the current journey stage, using the trader's real numbers.
 */
export function nextFocus(d: Derived, stageStartedOn: string): Focus {
  const b = d.breakers;
  if (b.reasons.some((r) => r.code === 'monthly'))
    return { tone: 'stop', title: 'Stop live trading and review', detail: `You hit the ${rs(d.lim.monthlyLimit)} monthly limit. Go through every losing trade this month before you trade again.` };
  if (b.reasons.some((r) => r.code === 'weekly'))
    return { tone: 'stop', title: 'Stop for the week', detail: 'Use the time to review your trades and screenshots. Fresh start on Monday.' };
  if (b.reasons.length)
    return { tone: 'stop', title: 'Done for today', detail: 'Protecting capital is the job now. Close the app, review your trades after 3:30.' };
  if (b.streak.active)
    return { tone: 'wait', title: `Losing streak: ${d.segment === 'equity' ? 'half size' : '1 lot'} until your next win`, detail: 'Streaks are normal. Smaller size keeps one bad run from becoming a bad month.' };

  const inStage = d.closed.filter((t) => t.entryTime >= stageStartedOn);
  const g = d.gate;
  const left = Math.max(0, g.needed - g.stageTrades);
  const top = d.topLeaks[0];

  if (d.stage === 1) {
    if (d.all.n === 0)
      return { tone: 'go', title: 'Log your first trade', detail: 'Size it in the Sizer, take it if it says TRADE, and close it here. Honest records are step one.' };
    return {
      tone: 'go',
      title: `Keep logging: ${left} more trade${left === 1 ? '' : 's'} to your baseline`,
      detail: top
        ? `So far your most expensive habit is ${LEAK_PHRASE[top.mistake].toLowerCase()} (${rs(top.cost)}). Don't change anything yet; just tag it honestly.`
        : 'Tag every mistake and emotion, even small ones. That list becomes your plan in Stage 2.',
    };
  }

  if (d.stage === 2) {
    const last = inStage.slice(-20);
    const followed = last.filter((t) => t.rulesFollowed).length;
    return {
      tone: 'wait',
      title: top ? `Fix this first: ${LEAK_PHRASE[top.mistake].toLowerCase()}` : 'Follow every rule on every trade',
      detail: `${top ? `${LEAK_RULE[top.mistake]} ` : ''}${last.length ? `Rules followed on ${followed} of ${last.length} trades in this stage. ` : ''}The gate needs 18 of 20.`,
    };
  }

  if (d.stage === 3) {
    const st = computeStats(inStage.slice(-60));
    if (st.n >= 10 && st.payoff < 1.8)
      return { tone: 'wait', title: 'Let winners run to target', detail: `Your payoff is ${st.payoff.toFixed(2)}; you need 1.8 or more. Exit early only on a time exit.` };
    if (st.n >= 10 && st.expectancy <= 0)
      return { tone: 'wait', title: 'No edge yet after charges', detail: `You lose about ${rs(st.expectancy)} a trade after charges. Check in Stats which setup is losing, and trade only the one that works.` };
    return {
      tone: 'go',
      title: `Same size, rules only: ${left} trade${left === 1 ? '' : 's'} to prove it`,
      detail: st.n ? `Expectancy so far ${st.expectancy >= 0 ? '+' : '−'}${rs(st.expectancy)} a trade, rules followed on ${pc(st.ruleRate)}.` : 'Every trade the same size, every rule followed.',
    };
  }

  const inside = d.month.net > -d.lim.monthlyLimit;
  return {
    tone: inside ? 'go' : 'stop',
    title: inside ? 'You have an edge. Scale one step at a time' : 'Back inside the monthly limit first',
    detail: inside ? `You may raise size one step in Settings (${d.segment === 'equity' ? 'risk per trade' : 'one lot'}). Hold it for a full month before the next step.` : 'Size increases pause until the month is back inside its loss limit.',
  };
}
