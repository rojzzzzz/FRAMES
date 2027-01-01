import { must } from './helpers';
import { describe, expect, it } from 'vitest';
import { applyRequest, createBoard, type Actor } from '../src/domain/board';
import { admit, agentName, nameFormatProblem, nameKey, nameProblem, namesOf, sameName, withIcon, withName } from '../src/domain/participants';

const NFC = 'José', NFD = 'José';
const people = (...names: string[]): Record<string, Actor> =>
  Object.fromEntries(names.map((name, i) => [`p${i}`, { id: `p${i}`, name, kind: 'human' as const }]));

describe('participant names', () => {
  it.each([
    [null, 'Enter a name.'],
    ['   ', 'Enter a name.'],
    [' Ann', 'Names cannot start or end with a space.'],
    ['Ann ', 'Names cannot start or end with a space.'],
    ['@Ann', 'Names have up to 40 characters and no @ or line breaks.'],
    ['A\nB', 'Names have up to 40 characters and no @ or line breaks.'],
    ['x'.repeat(41), 'Names have up to 40 characters and no @ or line breaks.'],
    ['x'.repeat(40), undefined],
  ])('explains whether %j can be used as a name', (name, problem) => {
    expect(nameFormatProblem(name)).toBe(problem);
    expect(nameProblem({ participants: {} }, 'guest', name)).toBe(problem);
  });

  it('counts a name written two ways, or in another case, as the same name', () => {
    expect(NFC).not.toBe(NFD);
    expect(nameKey(NFD)).toBe('josé');
    expect(sameName(NFC, NFD)).toBe(true);
    expect(sameName('JOSÉ', NFC)).toBe(true);
    expect(sameName('Jose', NFC)).toBe(false);
  });

  it('refuses a name another participant has under another Unicode form', () => {
    expect(nameProblem({ participants: people(NFC) }, 'p9', NFD)).toBe('Someone on this board already has that name.');
    expect(nameProblem({ participants: people(NFC) }, 'p0', NFD)).toBeUndefined();
  });

  it('refuses the rename through the board authority', () => {
    const board = createBoard('b', { id: 'host', name: 'Host', kind: 'human' });
    must(board.participants['host'], 'board.participants.host').name = NFC;
    board.participants['guest'] = { id: 'guest', name: 'Guest', kind: 'human' };
    expect(() => applyRequest(board, { id: 'r', commands: [{ type: 'rename', participantId: 'guest', name: NFD }] }, 'guest')).toThrow('already has that name');
  });
});

describe('agent names', () => {
  it('trims a space exposed when shortening a name to leave room for the agent mark', () => {
    const stem = 'x'.repeat(31), name = stem + ' Smith';
    expect(agentName(people(name), 'agent', name)).toBe(stem + ' (agent)');
  });

  it('keeps a free name and marks one a person has', () => {
    expect(agentName(people('Ana'), 'agent', 'Planner')).toBe('Planner');
    expect(agentName(people('Planner'), 'agent', 'planner')).toBe('planner (agent)');
    expect(agentName(people(NFC), 'agent', NFD)).toBe(`${NFD} (agent)`);
  });

  it('still joins when the marked name is taken too', () => {
    const name = agentName(people('Planner', 'planner (agent)'), 'agent', 'planner');
    expect(name).toBe('planner (agent 2)');
    expect(nameProblem({ participants: people('Planner', 'planner (agent)') }, 'agent', name)).toBeUndefined();
  });

  it('stays within the name length for a long name', () => {
    const long = 'A'.repeat(40), name = agentName(people(long, `${'A'.repeat(32)} (agent)`), 'agent', long);
    expect(name.length).toBeLessThanOrEqual(40);
    expect(nameProblem({ participants: people(long, `${'A'.repeat(32)} (agent)`) }, 'agent', name)).toBeUndefined();
  });

  it('keeps the name an agent already joined with', () => {
    const participants = { agent: { id: 'agent', name: 'Planner', kind: 'agent' as const }, ...people('x') };
    expect(agentName(participants, 'agent', 'planner')).toBe('Planner');
  });
});

describe('joining', () => {
  it('lets a newcomer choose either profile field first without losing the other', () => {
    const named = withName({}, 'me', 'Ana'), pictured = withIcon({}, 'me', 'faces/wink');
    expect(named).toEqual({ me: { id: 'me', name: 'Ana', kind: 'human' } });
    expect(pictured).toEqual({ me: { id: 'me', name: '', kind: 'human', icon: 'faces/wink' } });
    expect(withName(pictured, 'me', 'Ana')).toEqual(withIcon(named, 'me', 'faces/wink'));
  });

  it('lists the current name first, then unique past names, excluding icon changes and other people', () => {
    const initial = createBoard('Room', { id: 'me', name: 'Ana', kind: 'human', icon: 'stamps/star' });
    initial.participants['other'] = { id: 'other', name: 'Bo', kind: 'human' };
    const renamed = applyRequest(initial, { id: 'rename', commands: [
      { type: 'rename', participantId: 'me', name: 'Abby' }, { type: 'icon', participantId: 'me', icon: 'faces/wink' },
    ] }, 'me');
    const shared = applyRequest(renamed, { id: 'other', commands: [{ type: 'rename', participantId: 'other', name: 'Rob' }] }, 'other');
    expect(namesOf(shared, 'me')).toEqual(['Abby', 'Ana']);
    const back = applyRequest(shared, { id: 'back', commands: [{ type: 'rename', participantId: 'me', name: 'Ana' }] }, 'me');
    expect(namesOf(back, 'me')).toEqual(['Ana', 'Abby']);
    expect(namesOf(back, 'missing')).toEqual([]);
  });

  it('reads the history once however many people are asked about, and again after it grows', () => {
    const board = createBoard('Room', { id: 'me', name: 'Ana', kind: 'human' });
    board.participants['other'] = { id: 'other', name: 'Bo', kind: 'human' };
    let reads = 0;
    const renamed = (participantId: string, from: string) => ({ id: from, actorId: participantId, revision: 1, timestamp: board.createdAt, kind: 'change' as const,
      get effects() { reads++; return [{ target: 'participant' as const, participantId, before: { exists: true, value: from }, after: { exists: true, value: 'new' }, beforeVersion: 0 }]; } });
    board.history.push(renamed('me', 'Annie'), renamed('other', 'Bobby'));
    expect([namesOf(board, 'me'), namesOf(board, 'other'), namesOf(board, 'me')]).toEqual([['Ana', 'Annie'], ['Bo', 'Bobby'], ['Ana', 'Annie']]);
    expect(reads).toBe(2);
    board.history.push(renamed('me', 'Nan'));
    expect(namesOf(board, 'me')).toEqual(['Ana', 'Annie', 'Nan']);
  });

  it('ignores non-name history values and participant metadata on unrelated effects', () => {
    const board = createBoard('Room', { id: 'me', name: 'Ana', kind: 'human' });
    const values = { beforeVersion: 0, after: { exists: true, value: 'Ana' } };
    const title = { ...values, target: 'title' as const, participantId: 'me', before: { exists: true, value: 'Room' } };
    board.history.push({ id: 'old', actorId: 'me', revision: 1, timestamp: board.createdAt, kind: 'change', effects: [
      title, { ...values, target: 'participant', participantId: 'me', before: { exists: true, value: 7 } },
    ] });
    expect(namesOf(board, 'me')).toEqual(['Ana']);
  });

  it('names a newcomer after the next free Collaborator number and gives them the first free icon', () => {
    const joined = admit({ ...people('Ana'), p1: { id: 'p1', name: 'Bo', kind: 'human', icon: 'stamps/star' } }, 'new');
    expect(joined).toMatchObject({ id: 'new', name: 'Collaborator 2', kind: 'human', icon: 'stamps/bolt' });
  });

  it('skips a Collaborator number already taken, whichever way it is written', () => {
    expect(admit(people('collaborator 1'), 'new').name).toBe('Collaborator 2');
  });

  it('joins an agent under the name given', () => {
    expect(admit({}, 'a', { name: 'Planner', kind: 'agent' })).toMatchObject({ name: 'Planner', kind: 'agent', icon: 'stamps/star' });
  });
});
