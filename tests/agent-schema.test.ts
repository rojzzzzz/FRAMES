import { expect, it } from 'vitest';
import { findProblem, object, string } from '../src/server/agent-schema';

it('rejects a selected argument without a declared schema instead of crashing', () => {
  expect(findProblem({ ...object({ known: string(10) }), additionalProperties: true }, { missing: 'value' }, 'arguments', {
    order: 'declared', only: ['missing'],
  })).toEqual({ path: 'arguments/missing', say: 'remove this unknown argument' });
});
