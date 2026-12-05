import { expect, it } from 'vitest';
import { host } from './board-host';
import { cleanup, project } from './helpers';

const say = (id: string) => ({ id: 'save-' + id, commands: [{ type: 'discuss', discussion: { id: 'thread-' + id, objectId: null, message: { id, text: 'Hello', mentions: [] } } }] });

it('remembers the mentions each browser read, apart from what it cleared, across restarts', async () => {
  const folder = await project('Read mentions ');
  let running = await host(folder);
  try {
    const me = await running.join(), other = await running.join();
    expect((await me.post('/api/commands', say('m1'))).status).toBe(200);
    expect((await me.post('/api/commands', say('m2'))).status).toBe(200);
    const before = await me.get('/api/board');

    const [first, second] = await Promise.all([me.post('/api/read-mentions', ['m1']), me.post('/api/read-mentions', ['m2', 'unknown'])]);
    expect([first.status, second.status]).toEqual([200, 200]);

    expect(await me.get('/api/read-mentions')).toEqual(['m1', 'm2']);
    expect(await me.get('/api/cleared')).toEqual([]);
    expect(await other.get('/api/read-mentions')).toEqual([]);
    expect(await me.get('/api/board')).toEqual(before);

    await running.stop();
    running = await host(folder);
    expect(await (await running.join(me.cookie)).get('/api/read-mentions')).toEqual(['m1', 'm2']);
  } finally {
    await running.stop();
    await cleanup(folder);
  }
});
