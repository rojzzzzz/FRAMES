import { afterEach, expect, it } from 'vitest';
import { BoardEffects } from '../src/server/board-effects';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';
let folders: string[] = [];
afterEach(async () => { for (const folder of folders) await cleanup(folder); folders = []; });
it('shares one ten second limit between confetti and rain, drops card repeats and expires events', () => {
  let now = 1000;
  const effects = new BoardEffects(() => now);
  expect(effects.play('confetti', 'Grace', 'Roulette', 'card')).toMatchObject({ played: true });
  const first = effects.current();
  expect(first).toMatchObject({ kind: 'confetti', name: 'Grace', card: 'Roulette' });
  expect(effects.play('confetti', 'Bob', 'Roulette', 'card')).toEqual({ played: false });
  expect(effects.play('rain', 'Claude Code')).toEqual({ played: false });
  now += 4000;
  expect(effects.current()).toBeUndefined();
  now += 6000;
  expect(effects.play('rain', 'Claude Code')).toEqual({ played: true });
  expect(effects.current()).toMatchObject({ kind: 'rain', name: 'Claude Code' });
});
it('agent tools celebrate and commiserate without changing the board or saving effects', async () => {
  const folder = await project(); folders.push(folder);
  const store = await ProjectStore.open(folder), before = store.read();
  const result = await callAgentTool(store, 'Claude Code', { requestId: 'yay', tool: 'celebrate', arguments: {} });
  expect(result).toEqual({ status: 200, body: { revision: before.revision, played: true } });
  expect(store.effects.current()).toMatchObject({ kind: 'confetti', name: 'Claude Code' });
  expect(await callAgentTool(store, 'Claude Code', { requestId: 'sad', tool: 'commiserate', arguments: {} })).toEqual({ status: 200, body: { revision: before.revision, played: false } });
  expect(store.read()).toEqual(before);
  expect((await ProjectStore.open(folder)).effects.current()).toBeUndefined();
});

it('replays an agent effect request without changing its result or playing it again after the limit', () => {
  let now = 0;
  const effects = new BoardEffects(() => now);
  expect(effects.play('confetti', 'Claude Code', undefined, undefined, 'agent:request')).toEqual({ played: true });
  const first = effects.current();
  expect(effects.play('confetti', 'Claude Code', undefined, undefined, 'agent:request')).toEqual({ played: true });
  now = 11000;
  expect(effects.play('confetti', 'Claude Code', undefined, undefined, 'agent:request')).toEqual({ played: true });
  expect(effects.current()).toBeUndefined();
  expect(first?.name).toBe('Claude Code');
});
it('says when the effect showing now ends, and nothing when none shows', () => {
  let now = 1000;
  const effects = new BoardEffects(() => now);
  expect(effects.nextChange()).toBeUndefined();
  effects.play('confetti', 'Grace');
  now += 1500;
  expect(effects.nextChange()).toBe(5000);
  now = 5000;
  expect(effects.nextChange()).toBeUndefined();
});
