// npm run verify:board -- docs/measurements/lk-22-app.mjs
// The host turns Web for guests on for an agent in the running app; it survives a reload; a value that is not on or off is refused.
export default async ({ page, shot }) => {
  const read = () => page.evaluate(async () => (await fetch('/api/agent-settings')).json());
  const first = await read();
  console.log('before', JSON.stringify(first.agents.map(agent => [agent.id, agent.enabled, agent.guestWeb])));
  if (first.agents.some(agent => agent.guestWeb !== false)) throw new Error('Web for guests is not off to start with.');

  const open = async () => {
    await page.getByRole('button', { name: 'Host: edit name and icon' }).click();
    const menu = page.getByRole('dialog', { name: 'Edit name and icon' });
    await menu.getByRole('button', { name: 'Next' }).click();
    const tile = menu.getByRole('group', { name: 'Claude Code' });
    return { menu, tile, web: tile.getByRole('switch', { name: 'Web for guests' }) };
  };
  let ui = await open();
  if (!await ui.web.isDisabled()) throw new Error('The switch is usable while its agent is off.');
  await ui.tile.getByRole('switch', { name: 'Enable Claude Code' }).click();
  await ui.web.click();
  await shot('.scratch/guest-web.png');
  await ui.menu.getByRole('button', { name: 'Save' }).click();
  await ui.menu.waitFor({ state: 'hidden' });
  await page.reload();
  const saved = await read();
  console.log('saved', JSON.stringify(saved.agents.map(agent => [agent.id, agent.enabled, agent.guestWeb])));
  if (saved.agents.find(agent => agent.id === 'claude-code').guestWeb !== true) throw new Error('The switch was not saved.');

  const refused = await page.evaluate(async () => {
    const host = await (await fetch('/api/host')).json();
    const { agents } = await (await fetch('/api/agent-settings')).json();
    const body = { agents: agents.filter(agent => agent.id === 'claude-code').map(({ id, enabled, name, model, effort, speed }) => ({ id, enabled, name, model, effort, speed, guestWeb: 'yes' })) };
    const response = await fetch('/api/agent-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': host.boardId }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.text() };
  });
  console.log('refused', refused.status, refused.body);
  if (refused.status !== 400 || !refused.body.includes('Turn web for guests on or off.')) throw new Error('A value that is not on or off was accepted.');
};
