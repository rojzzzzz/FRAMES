import { describe, it, expect } from 'vitest';
import { applyRequest, ASSET_ID_PATTERN, COMMAND_TYPES, createBoard, DIFF_EMITS, EFFECT_TARGETS, parseBoard, serializeBoard } from '../src/domain/board';
import { object } from './helpers';

const actor = { id: 'host-1', name: 'Host', kind: 'human' as const };
const withNote = () => applyRequest(createBoard('Board', actor), { id: 'create', commands: [{ type: 'create', object: object('note') }] }, actor.id);

describe('lists of change types', () => {
  it('rejects a command type this version does not know', () => {
    const unknown = { type: 'teleport', objectId: 'note', field: 'text', value: 'x', expected: 1, incarnation: 1 };
    expect(() => applyRequest(withNote(), { id: 'x', commands: [unknown as never] }, actor.id)).toThrow('Unsupported board operation.');
  });
  it('rejects saved history that changes an unknown kind of thing', () => {
    const board = JSON.parse(serializeBoard(withNote()));
    board.history[0].effects[0].target = 'teleport';
    expect(() => parseBoard(JSON.stringify(board))).toThrow('Invalid structured history change.');
  });
  it('names every command type once, and diff accounts for each', () => {
    expect(new Set(COMMAND_TYPES).size).toBe(COMMAND_TYPES.length);
    expect(Object.keys(DIFF_EMITS).sort()).toEqual([...COMMAND_TYPES].sort());
    expect(new Set(EFFECT_TARGETS).size).toBe(EFFECT_TARGETS.length);
  });
  it('recognizes asset identities as 64 lowercase hex characters', () => {
    expect(ASSET_ID_PATTERN.test('a'.repeat(64))).toBe(true);
    expect(ASSET_ID_PATTERN.test('A'.repeat(64))).toBe(false);
    expect(ASSET_ID_PATTERN.test('a'.repeat(63))).toBe(false);
    expect(ASSET_ID_PATTERN.test('!' + 'a'.repeat(64))).toBe(false);
    expect(ASSET_ID_PATTERN.test('a'.repeat(64) + '!')).toBe(false);
  });
});
