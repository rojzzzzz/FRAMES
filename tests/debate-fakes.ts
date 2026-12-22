import type { AgentAdapter, AgentOutcome } from '../src/server/agent-sessions';
import { isDebatePayload, type DebatePayload } from '../src/server/debate-prompt';

/** Fake agents that argue a debate from a script, for the host and browser tests. */
export type Seen = { agent: string; turn: DebatePayload['debate'] };
export type Script = (agent: string, debate: DebatePayload['debate']) => AgentOutcome | Promise<AgentOutcome>;
export const done = (value: unknown): AgentOutcome => ({ status: 'completed', explanation: '```json\n' + JSON.stringify(value) + '\n```' });

/** A fake agent that answers debate turns from a script and any other request with one word. */
export function player(name: string, seen: Seen[], script: Script, ordinary: string[] = []): AgentAdapter {
  return { async open() { return { async run(payload) {
    if (!isDebatePayload(payload)) { ordinary.push(name); return { status: 'completed', explanation: `${name} answered.` }; }
    seen.push({ agent: name, turn: payload.debate });
    return script(name, payload.debate);
  } }; } };
}
export const jokeScript: Script = (_, d) => {
  switch (d.turn) {
    case 0: return done({ tone: 'joke', title: 'Egg or chicken?', sides: ['The egg', 'The chicken'], say: ['Dinosaurs laid eggs. Case closed.', 'Something that was almost a chicken laid it.'] });
    case 1: return done({ say: ['Who kept that first egg warm? Exactly.', 'An egg can’t cross the road.'], reply: { to: 'p2', text: 'So you admit the parent came first.' }, sticker: { on: 'p1', emoji: '🤨' } });
    case 2: return done({ reply: { to: 'p4', text: 'It can roll. It’s faster.' }, sticker: { on: 'p3', emoji: '🥱' }, draw: { emoji: '🦖➜🥚➜🐔', caption: 'The family tree' } });
    default: return done({ draw: { emoji: '🐔➜🥚➜🍳', caption: 'How your story ends' } });
  }
};
export const seriousScript: Script = (_, d) => {
  switch (d.turn) {
    case 0: return done({ tone: 'serious', title: 'Launch in March or May?', sides: ['March', 'May'],
      argument: { title: 'Launch in March, to a small group.', text: 'Nine people asked for this since October.', sources: ['requests'] },
      evidence: { kind: 'chart', title: 'Requests per month', source: 'requests', rows: [{ label: 'Oct', value: 1 }, { label: 'Nov', value: 3 }, { label: 'Dec', value: 5 }] } });
    case 1: return done({ argument: { title: 'Wait until May, and launch once.', text: 'Two of five parts still fail.', sources: ['made-up-object'] },
      evidence: { kind: 'table', title: 'What passes today', source: 'tests', rows: [{ label: 'Sign in', value: 'Fails' }, { label: 'Edit', value: 'Passes' }] } });
    case 2: return done({ replies: [{ to: 'p3', text: 'Sign in is one bug with a known cause.' }, { to: 'p4', text: 'Edit already passes.' }] });
    case 3: return done({ replies: [{ to: 'p1', text: 'Three customers use import.' }, { to: 'p2', text: 'Nine requests come from five companies.' }] });
    case 4: return done({ fair: 'p8', plan: { title: 'If we choose March', steps: ['Fix sign-in by January 30.', 'Import the data ourselves.'] } });
    default: return done({ fair: 'p5', plan: { title: 'If we choose May', steps: ['Fix both parts by March 1.'] } });
  }
};
