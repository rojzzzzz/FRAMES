import { describe, it, expect, vi, afterEach } from 'vitest';
import { checkBoardRules, simulate, type Outcome } from './simulation';
import { createBoard, applyRequest } from '../src/domain/board';
import * as participantIcons from '../src/domain/participant-icons';

/**
 * Several browsers and an agent save to one board through a lossy network and a busy disk.
 * Replay one failing run:  FRAMES_SIM_SEED=7 npx vitest run tests/simulation.test.ts
 * Go deeper:               FRAMES_SIM_RUNS=500 FRAMES_SIM_STEPS=300 npx vitest run tests/simulation.test.ts
 */
const steps = Math.max(1, Number(process.env.FRAMES_SIM_STEPS) || 80);
const only = process.env.FRAMES_SIM_SEED === undefined ? undefined : Number(process.env.FRAMES_SIM_SEED);
const runs = Math.max(1, Number(process.env.FRAMES_SIM_RUNS) || 30);
const seeds = only === undefined ? Array.from({ length: runs }, (_, i) => i + 1) : [only];
const outcomes: Outcome[] = [];

afterEach(() => { vi.restoreAllMocks(); });

describe('Collaborators and an agent on one board', () => {
  it('replays a seed exactly, down to the saved board', async () => {
    const a = await simulate(4242, 60), b = await simulate(4242, 60);
    expect(b.trace).toEqual(a.trace); expect(b.digest).toBe(a.digest);
    expect((await simulate(4243, 60, { orphans: 'tag' })).digest).not.toBe(a.digest);
  }, 60_000);

  it('names the rule that broke', () => {
    const host = { id: 'host', name: 'Host', kind: 'human' as const, icon: 'stamps/star' };
    const board = createBoard('B', host);
    const twins = { ...board, participants: { ...board.participants, other: { id: 'other', name: 'Other', kind: 'human' as const, icon: 'stamps/star' } } };
    expect(() => checkBoardRules(twins)).toThrow('host and other both hold the icon stamps/star.');
    const orphan = applyRequest(board, { id: 'r', commands: [{ type: 'create', object: { id: 'a', type: 'note', content: { text: '' }, geometry: { x: 0, y: 0, width: 240, height: 180, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } } }] }, 'host');
    expect(() => checkBoardRules({ ...orphan, objects: orphan.objects.map(o => ({ ...o, parent: 'gone' })) })).toThrow('Objects can only be placed in an existing group or section.');
    expect(() => checkBoardRules({ ...orphan, revision: 5 })).toThrow();
  });

  // The harness must catch the bug it exists for: two people ending up with the same icon (CR-21).
  // Here the host hands every newcomer the same "free" icon, as if it did not look at who holds one.
  it('catches two people holding one icon when the host gives newcomers the same icon', async () => {
    vi.spyOn(participantIcons, 'freeIcon').mockReturnValue('stamps/star');
    await expect(simulate(3, steps)).rejects.toThrow(/Board rule broken: \S+ and \S+ both hold the icon stamps\/star\./);
  }, 60_000);

  // QUESTION (open, tracked on the Kanvas board as "Deleting a section while someone adds into it"): someone deletes a section (or
  // any object) while an agent or another person adds something inside it, or connects to it. The host keeps the new object or
  // connector, and the deleter's browser then shows it inside a section that is gone, or ending at an object that is gone; moving
  // that object next crashes the Editor (canvasGeometry reads the missing parent).
  // These pin the behaviour as it is today. When it is decided and fixed, they fail: delete them and the `orphans: 'tag'` option.
  it.each([
    [71, /editor 1 shows a broken board\. Board rule broken: seed-2 sits in seed-9, which is missing\./],
    [22, /editor 1 shows a broken board\. Board rule broken: connector \S+ ends at seed-6, which is missing\./],
  ])('known: a browser can show a board with something in or on a deleted object (seed %i)', async (seed, message) => {
    await expect(simulate(seed, 80)).rejects.toThrow(message);
    expect((await simulate(seed, 80, { orphans: 'tag' })).knownOrphan).toBe(true);
  }, 60_000);

  it.each(seeds)('keeps the board valid and ends in agreement (seed %i)', async seed => {
    outcomes.push(await simulate(seed, steps, { orphans: 'tag' }));
  }, 60_000);

  it.skipIf(only !== undefined)('converges on its own: browsers rarely reload, and reaching the faults is not luck', () => {
    const sum = (pick: (o: Outcome) => number) => outcomes.reduce((total, o) => total + pick(o), 0);
    const finished = outcomes.filter(o => !o.knownOrphan);
    // A person reloads only after a conflict or a refusal that resending cannot fix; a busy disk or a lost response must save on its own.
    // So at most half of all browsers may end up reloaded, and some runs must end with nobody reloaded.
    const reloaded = sum(o => o.reloads.action + o.reloads.conflict + o.reloads.rejected);
    // Longer runs pile up more conflicts, so the budget grows with the steps, up to everyone.
    expect(reloaded).toBeLessThanOrEqual(outcomes.length * Math.min(3, 1.5 * steps / 80));
    expect(sum(o => o.reloads.rejected)).toBeLessThanOrEqual(outcomes.length / 5);
    if (steps <= 100) expect(finished.filter(o => o.reloads.action + o.reloads.conflict + o.reloads.rejected === 0)).not.toHaveLength(0);
    expect(finished.length).toBeGreaterThan(outcomes.length / 2);
    expect(sum(o => o.diskFailures)).toBeGreaterThan(0);
    const trace = outcomes.flatMap(o => o.trace).join(' | ');
    for (const seen of ['lose-request:', 'lose-response:', 'duplicate:', 'late arrival', 'agent create', 'joins as', '(action)']) expect(trace).toContain(seen);
  });
});
