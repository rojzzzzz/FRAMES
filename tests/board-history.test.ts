import { expect, it } from 'vitest';
import { parseBoard } from '../src/domain/board';
import { room, time } from './board-fixtures';

const cell = { exists: true, value: 'Before' };
const change = { before: cell, after: { exists: true, value: 'After' }, beforeVersion: 1 };
const text = { ...change, target: 'field', objectId: 'a', field: 'text', incarnation: 1 };
const entry = { id: 'entry', actorId: 'bot', kind: 'change', timestamp: time, revision: 1, effects: [text] };
const open = (patch: object) => parseBoard(JSON.stringify({ ...room(), revision: 1, history: [{ ...entry, ...patch }] }));
const effectError = 'Invalid structured history change.';

it('requires the identity specific to each kind of recorded effect', () => {
  const records = [
    ['object', { objectId: 'obj' }], ['field', { objectId: 'obj' }],
    ['connection', { connectionId: 'link' }], ['connection-field', { connectionId: 'link' }],
    ['discussion', { discussionId: 'thread' }], ['participant', { participantId: 'host' }],
    ['message', { discussionId: 'thread', messageId: 'msg' }],
    ['reaction', { discussionId: 'thread', messageId: 'msg', participantId: 'guest' }],
  ] as const;
  for (const [target, ids] of records) {
    const effect = { ...change, target, ...ids, emoji: '👍', incarnation: 1, field: target === 'connection-field' ? 'label' : 'text' };
    expect(open({ effects: [effect] }).history[0]?.effects).toEqual([effect]);
    for (const id of Object.keys(ids)) expect(() => open({ effects: [{ ...effect, [id]: 'bad id' }] })).toThrow(effectError);
  }
  const reaction = { ...change, target: 'reaction', discussionId: 't', messageId: 'm', participantId: 'host', emoji: '👀' };
  for (const effect of [
    null, { ...change, target: 'other' }, { ...reaction, emoji: 'other' }, { ...reaction, participantId: 'absent' },
    { ...change, target: 'participant', participantId: ['host'] },
    { ...change, target: 'participant', participantId: 'absent' }, { ...change, target: 'asset', assetId: ['a'.repeat(64)] },
    { ...change, target: 'asset', assetId: 'bad' }, { ...text, field: 'label' }, { ...text, field: null },
    { ...text, incarnation: -1 }, { ...text, target: 'connection-field', connectionId: 'link' },
  ]) expect(() => open({ effects: [effect] })).toThrow(effectError);
});

it('validates both sides of a change and bounds its prior revision', () => {
  for (const field of ['before', 'after']) {
    for (const value of [null, { exists: 1, value: 'A' }, { exists: true }]) {
      expect(() => open({ effects: [{ ...text, [field]: value }] })).toThrow(effectError);
    }
    const effect = { ...text, [field]: { exists: false } };
    expect(open({ effects: [effect] }).history[0]?.effects).toEqual([effect]);
  }
  for (const beforeVersion of [-1, 2]) expect(() => open({ effects: [{ ...text, beforeVersion }] })).toThrow(effectError);
});

it('only marks changed agent text as reviewable', () => {
  const effect = { ...text, reviewText: true };
  expect(open({ effects: [effect] }).history[0]?.effects).toEqual([effect]);
  const reason = 'Invalid agent text review.';
  expect(() => open({ actorId: 'host', effects: [effect] })).toThrow(reason);
  for (const patch of [
    { reviewText: false }, { target: 'object' }, { field: 'name' }, { before: { exists: true, value: 1 } },
    { after: { exists: true, value: 1 } }, { after: cell },
  ]) expect(() => open({ effects: [{ ...effect, ...patch }] })).toThrow(reason);
});

const receipt = { fingerprint: 'receipt', result: {} };
const agent = { basedOn: 0, agentReceipt: receipt };
const conflict = { id: 'a', field: 'text', reason: 'changed', basedOn: 0, changedAt: 0, current: null, proposed: 'new' };

it('requires agent receipts to name an earlier revision and contain the fingerprint and result', () => {
  expect(open(agent).history[0]).toMatchObject(agent);
  for (const patch of [
    { basedOn: -1 }, { basedOn: 1 }, { actorId: 'guest' }, { agentReceipt: null },
    { agentReceipt: { ...receipt, fingerprint: 1 } }, { agentReceipt: { ...receipt, result: [] } },
  ]) expect(() => open({ ...agent, ...patch })).toThrow('Invalid agent history receipt.');
});

it('binds each conflict to the saved request and validates its values, revision and batch flag', () => {
  const reason = 'Invalid agent history conflict.';
  const conflicts = [conflict, { ...conflict, reason: 'removed', expected: 0 }, { ...conflict, reason: 'incarnation', requiresBatch: true }];
  expect(open({ ...agent, conflicts }).history[0]?.conflicts).toEqual(conflicts);
  expect(() => open({ conflicts })).toThrow(reason);
  for (const invalid of [null, [], [null]]) expect(() => open({ ...agent, conflicts: invalid })).toThrow(reason);
  for (const patch of [
    { id: '' }, { field: 1 }, { basedOn: 1 }, { changedAt: -1 }, { changedAt: 1 }, { reason: 'unknown' },
    { current: undefined }, { proposed: undefined }, { expected: -1 }, { requiresBatch: false },
  ]) expect(() => open({ ...agent, conflicts: [conflict, { ...conflict, ...patch }] })).toThrow(reason);
});
