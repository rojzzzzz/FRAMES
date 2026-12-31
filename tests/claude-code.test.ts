import { join } from 'node:path';
import { expect, test } from 'vitest';
import { claudeCodeAgent } from '../src/server/claude-code';
import { cleanup, project } from './helpers';

test('a missing Claude Code CLI fails as unavailable', async () => {
  const folder = await project();
  try {
    const session = await claudeCodeAgent(folder, join(folder, 'missing-claude.exe')).open({ boardId: 'board', agentId: 'agent', name: 'Claude' });
    const context = { requestId: 'save', taskId: 'ask', call: () => { throw new Error('Unexpected board tool call.'); } };
    expect(await session.run({ scenario: 'discussion' }, context)).toEqual({
      status: 'failed', code: 'runtime_unavailable', explanation: 'Claude could not start. Install Claude Code and make claude available on the host PATH.',
    });
  } finally { await cleanup(folder); }
});
