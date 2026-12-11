import { must } from './helpers';
import { describe, expect, it } from 'vitest';
import { applyRequest, createBoard, type Actor } from '../src/domain/board';
import { admit, agentName, nameProblem, sameName } from '../src/domain/participants';

const NFC = 'José', NFD = 'José';
const people = (...names: string[]): Record<string, Actor> =>
  Object.fromEntries(names.map((name, i) => [`p${i}`, { id: `p${i}`, name, kind: 'human' as const }]));

describe('participant names', () => {
  it('counts a name written two ways, or in another case, as the same name', () => {
    expect(NFC).not.toBe(NFD);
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
