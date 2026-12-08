import { describe, it, expect } from 'vitest';
import { checkBoardRules, simulate } from './simulation';
import { createBoard, applyRequest } from '../src/domain/board';

/**
 * Several browsers and an agent save to one board through a lossy network and a busy disk.
 * Replay one failing run:  FRAMES_SIM_SEED=7 npx vitest run tests/simulation.test.ts
 * Go deeper:               FRAMES_SIM_RUNS=500 FRAMES_SIM_STEPS=300 npx vitest run tests/simulation.test.ts
 */
const steps = Math.max(1, Number(process.env.FRAMES_SIM_STEPS) || 80);
const only = process.env.FRAMES_SIM_SEED === undefined ? undefined : Number(process.env.FRAMES_SIM_SEED);
const runs = Math.max(1, Number(process.env.FRAMES_SIM_RUNS) || 30);
const seeds = only === undefined ? Array.from({ length: runs }, (_, i) => i + 1) : [only];

describe('Collaborators and an agent on one board', () => {
  it('replays a seed exactly', async () => {
    const a = await simulate(4242, 60), b = await simulate(4242, 60);
    expect(b.trace).toEqual(a.trace); expect(b.digest).toBe(a.digest);
    expect((await simulate(4243, 60)).trace).not.toEqual(a.trace);
  }, 60_000);

  it('names the seed and the way to replay it when a rule breaks', () => {
    const host = { id: 'host', name: 'Host', kind: 'human' as const, icon: 'stamps/star' };
    const board = createBoard('B', host);
    const twins = { ...board, participants: { ...board.participants, other: { id: 'other', name: 'Other', kind: 'human' as const, icon: 'stamps/star' } } };
    expect(() => checkBoardRules(twins)).toThrow('host and other both hold the icon stamps/star.');
    const orphan = applyRequest(board, { id: 'r', commands: [{ type: 'create', object: { id: 'a', type: 'note', content: { text: '' }, geometry: { x: 0, y: 0, width: 240, height: 180, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } } }] }, 'host');
    expect(() => checkBoardRules({ ...orphan, objects: orphan.objects.map(o => ({ ...o, parent: 'gone' })) })).toThrow('Objects can only be placed in an existing group or section.');
    expect(() => checkBoardRules({ ...orphan, revision: 5 })).toThrow();
  });

  it('reaches the faults it is meant to: busy disks, lost and doubled requests, late arrivals', async () => {
    const outcomes = [];
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) outcomes.push(await simulate(seed, 80));
    const trace = outcomes.flatMap(o => o.trace).join(' | ');
    expect(outcomes.reduce((sum, o) => sum + o.diskFailures, 0)).toBeGreaterThan(0);
    for (const seen of ['lose-request:', 'lose-response:', 'duplicate:', 'late arrival', 'agent create', 'reloads the board', 'joins as']) expect(trace).toContain(seen);
  }, 60_000);

  // QUESTION (open): someone deletes a section while an agent or another person adds something inside it. The host keeps the new
  // object, and the deleter's browser then shows it inside a section that is gone, so the next move of that object crashes the Editor
  // (canvasGeometry reads the missing parent). The default runs reload such a browser; this pins the behaviour as it is today.
  // When it is decided and fixed, this test fails: delete it and drop the reload in Simulation.check.
  it('known: a browser can show an object inside a section someone else deleted (seed 22)', async () => {
    await expect(simulate(22, 80, { strict: true })).rejects.toThrow(/editor 1 shows a broken board. Board rule broken: agent-1 sits in seed-3, which is missing./);
  }, 60_000);

  it.each(seeds)('keeps the board valid and ends in agreement (seed %i)', async seed => {
    const outcome = await simulate(seed, steps);
    expect(outcome.trace.length).toBeGreaterThan(0);
  }, 60_000);
});
