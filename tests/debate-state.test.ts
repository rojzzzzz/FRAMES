import { expect, it } from 'vitest';
import { castVote, DEBATE_TURNS, endVote, finishTurn, newDebate, startTurn, stopDebate, tally, voteLabel, type Debate } from '../src/domain/debate';

const make = (extra: Partial<Parameters<typeof newDebate>[0]> = {}) => newDebate({
  id: 'ask', discussionId: 'thread', askerId: 'asker', question: 'Egg or chicken?', agents: ['claude', 'codex'], startedAt: '2026-12-19T10:00:00.000Z', sectionId: 'section', ...extra,
});
const begin = (debate: Debate, at = '2026-12-19T10:00:01.000Z') => {
  const started = startTurn(debate, at);
  if ('problem' in started) throw new Error(started.problem);
  return started;
};
/** Plays every turn of a debate that its first answer judged to be `tone`. */
function play(tone: 'joke' | 'serious') {
  let debate = make();
  for (let n = 0; ; n++) {
    const started = startTurn(debate, 'now');
    if ('problem' in started) return { debate, turns: n };
    debate = finishTurn(started.debate, n, { ok: true, ...(n === 0 ? { tone } : {}) });
  }
}

it('starts with its first turn for the first agent, and judges nothing until that turn ends', () => {
  const { debate, turn } = begin(make());
  expect(turn).toMatchObject({ n: 0, side: 0, status: 'running' });
  expect(debate.turns).toHaveLength(1);
  expect(debate.tone).toBeUndefined();
});

it('runs exactly 4 alternating turns for a joke and 6 for a serious debate', () => {
  const joke = play('joke');
  expect(joke.turns).toBe(DEBATE_TURNS.joke);
  expect(joke.debate.turns.map(turn => turn.side)).toEqual([0, 1, 0, 1]);
  const serious = play('serious');
  expect(serious.turns).toBe(DEBATE_TURNS.serious);
  expect(serious.debate.turns.map(turn => turn.side)).toEqual([0, 1, 0, 1, 0, 1]);
  expect(joke.debate.status).toBe('voting');
  expect(serious.debate.status).toBe('voting');
});

it('takes a tone the question asked for before any agent answers', () => {
  const debate = make({ fixedTone: 'joke' });
  expect(debate.tone).toBe('joke');
  let current = debate;
  for (let n = 0; n < 4; n++) current = finishTurn(begin(current).debate, n, { ok: true });
  expect(startTurn(current, 'now')).toEqual({ problem: 'finished' });
});

it('never starts a turn while one is running, a turn twice, or one past the limit', () => {
  const first = begin(make());
  expect(startTurn(first.debate, 'again')).toEqual({ problem: 'running' });
  const done = finishTurn(first.debate, 0, { ok: true, tone: 'joke' });
  expect(startTurn(done, 'x')).toMatchObject({ turn: { n: 1 } });
  // A turn that already finished cannot be finished again, so a duplicate report starts nothing new.
  expect(finishTurn(done, 0, { ok: true, tone: 'serious' })).toEqual(done);
  expect(done.tone).toBe('joke');
});

it('does not continue without a tone after the first turn', () => {
  const first = begin(make());
  const done = finishTurn(first.debate, 0, { ok: true });
  expect(done.tone).toBe('joke');
});

it('halts at a failed turn: what was posted stays, the reason is kept, and voting opens', () => {
  const first = begin(make({ fixedTone: 'serious' }));
  const second = begin(finishTurn(first.debate, 0, { ok: true }));
  const halted = finishTurn(second.debate, 1, { ok: false, reason: 'Codex ran out of usage.' });
  expect(halted.status).toBe('voting');
  expect(halted.halted).toBe('Codex ran out of usage.');
  expect(halted.turns.map(turn => turn.status)).toEqual(['done', 'failed']);
  expect(startTurn(halted, 'now')).toEqual({ problem: 'finished' });
});

it('counts one vote for each participant and lets them change it until the vote ends', () => {
  let debate = play('joke').debate;
  expect(castVote(make(), 'guest', 0)).toEqual({ problem: 'not-voting' });
  debate = castVote(debate, 'guest', 0) as Debate;
  debate = castVote(debate, 'asker', 0) as Debate;
  expect(tally(debate)).toEqual([2, 0]);
  debate = castVote(debate, 'guest', 1) as Debate;
  expect(tally(debate)).toEqual([1, 1]);
  debate = castVote(debate, 'guest', 1) as Debate;
  expect(tally(debate)).toEqual([1, 1]);
  expect(Object.keys(debate.votes).sort()).toEqual(['asker', 'guest']);
});

it('lets only the asker end the vote, and shows the winner, or a tie when votes are equal', () => {
  let debate = play('joke').debate;
  debate = castVote(castVote(debate, 'guest', 1) as Debate, 'other', 1) as Debate;
  debate = castVote(debate, 'asker', 0) as Debate;
  expect(endVote(debate, 'guest')).toEqual({ problem: 'not-asker' });
  const ended = endVote(debate, 'asker') as Debate;
  expect(ended).toMatchObject({ status: 'closed', closed: 'ended', result: { winner: 1, counts: [1, 2] } });
  expect(castVote(ended, 'late', 0)).toEqual({ problem: 'not-voting' });
  expect(endVote(ended, 'asker')).toEqual({ problem: 'closed' });

  const tied = endVote(castVote(castVote(play('serious').debate, 'a', 0) as Debate, 'b', 1) as Debate, 'asker') as Debate;
  expect(tied.result).toEqual({ winner: null, counts: [1, 1] });
  const empty = endVote(play('serious').debate, 'asker') as Debate;
  expect(empty.result).toEqual({ winner: null, counts: [0, 0] });
});

it('cannot end a vote before the turns are over', () => {
  expect(endVote(make(), 'asker')).toEqual({ problem: 'not-voting' });
});

it('lets only the asker stop the debate, at any time, without a result', () => {
  const running = begin(make()).debate;
  expect(stopDebate(running, 'guest')).toEqual({ problem: 'not-asker' });
  const stopped = stopDebate(running, 'asker') as Debate;
  expect(stopped).toMatchObject({ status: 'closed', closed: 'stopped' });
  expect(stopped.result).toBeUndefined();
  expect(startTurn(stopped, 'now')).toEqual({ problem: 'closed' });
  // A turn that was still running when the debate stopped changes nothing when it ends.
  expect(finishTurn(stopped, 0, { ok: true, tone: 'joke' })).toEqual(stopped);
  expect(stopDebate(stopped, 'asker')).toEqual({ problem: 'closed' });
  const voting = play('joke').debate;
  expect(stopDebate(voting, 'asker')).toMatchObject({ closed: 'stopped' });
});

it('labels a vote button by the side, dropping a leading "The"', () => {
  expect(voteLabel('The egg')).toBe('Vote egg');
  expect(voteLabel('March')).toBe('Vote March');
  expect(voteLabel('the Chicken')).toBe('Vote Chicken');
});
