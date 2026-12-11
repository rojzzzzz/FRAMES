import { isRecord as record } from '../src/domain/validation';
import type { AgentAdapter, AgentOutcome } from '../src/server/agent-sessions';

const unavailable: AgentOutcome = {
  status: 'failed', code: 'capability_unavailable', explanation: 'The requested capability is unavailable.',
};

/** Fixed inputs for the adapter lifecycle test. This adapter has no native tools or credentials. */
export const deterministicAgent: AgentAdapter = {
  async open() {
    return {
      async run(payload, context) {
        if (!record(payload)) return unavailable;
        switch (payload['outcome']) {
          case 'interrupted': return { status: 'interrupted', explanation: 'The agent was interrupted.' };
          case 'permission_denied': return { status: 'failed', code: 'permission_denied', explanation: 'Permission denied.' };
          case 'runtime_error': throw new Error('Deterministic runtime failure');
          case 'completed': {
            if (payload['output'] === undefined) return { status: 'completed', explanation: 'Finished the request.' };
            if (!record(payload['output'])) return unavailable;
            const { basedOn, text, x, y } = payload['output'];
            const reply = await context.call('add_objects', { basedOn, objects: [{ type: 'note', text, x, y }] });
            if (reply.status === 200) return { status: 'completed', explanation: 'Created a note.' };
            const error = (reply.body as { error: { code: string; message: string } }).error;
            return { status: 'failed', code: error.code, explanation: error.message };
          }
          default: return unavailable;
        }
      },
    };
  },
};
