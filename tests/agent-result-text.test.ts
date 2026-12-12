import { expect, test } from 'vitest';
import { agentResultText } from '../src/client/discussion';

test('the viewer sees an agent limit reset in their locale and timezone', () => {
  expect(agentResultText('Codex usage limit reached, resets 2026-12-10T14:50:00.000Z', 'en-GB', 'America/Managua')).toBe('Codex usage limit reached, resets 10 Dec 2026, 08:50');
  expect(agentResultText('Claude Code usage limit reached, resets 2026-12-10T14:50:00.000Z', 'en-US', 'America/New_York')).toBe('Claude Code usage limit reached, resets Dec 10, 2026, 9:50 AM');
  expect(agentResultText('Codex usage limit reached, resets 10 Dec 08:50', 'en-GB', 'America/Managua')).toBe('Codex usage limit reached, resets 10 Dec 08:50');
});
