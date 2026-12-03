import { expect, it } from 'vitest';
import { launch } from '../src/server/host';
import { cleanup, project } from './helpers';

it('keeps the local board usable and reports the prerequisite when public sharing fails', async () => {
  const folder = await project(); const warnings: string[] = [];
  const host = await launch(folder, { noOpen: true, share: true, warn: message => warnings.push(message), funnel: async () => { throw new Error('Sign in to Tailscale.'); } });
  try {
    expect(host.publicUrl).toBeUndefined();
    expect(warnings.join(' ')).toContain('Sign in to Tailscale.');
    expect((await fetch(host.url + 'api/board')).status).toBe(200);
  } finally { await host.stop(); await cleanup(folder); }
});
