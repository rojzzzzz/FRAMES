import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

async function publishExample(project) {
  const lock = JSON.parse(await readFile(join(project, '.frames', 'server.lock'), 'utf8'));
  const base = new URL(lock.url);
  assert.match(base.href, /^http:\/\/127\.0\.0\.1:\d+\/$/, 'Expected a local FRAMES host');

  function request(path, options) {
    return fetch(new URL(path, base), {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  }

  const hostResponse = await request('api/host');
  assert.ok(hostResponse.ok, 'Could not reach the project host');
  const host = await hostResponse.json();
  assert.equal(host.app, 'frames');
  assert.ok(lock.instanceId && host.instanceId === lock.instanceId, 'The project host has changed');

  const secret = (await readFile(join(project, '.frames', 'agent-secret'), 'utf8')).trim();
  const headers = {
    Authorization: 'Bearer ' + secret,
    'X-Frames-Agent': encodeURIComponent('HTTP example'),
    'Content-Type': 'application/json',
  };
  const taskId = 'delivery-' + randomUUID();
  const requestIds = {
    diagram: taskId + ':diagram',
    update: taskId + ':update',
    document: taskId + ':document',
  };

  async function call(tool, args, requestId = randomUUID(), expectedStatus = 200) {
    const response = await request('api/agent/call', {
      method: 'POST',
      headers,
      body: JSON.stringify({ requestId, taskId, tool, arguments: args }),
    });
    const result = await response.json();
    assert.equal(response.status, expectedStatus, `${tool}: ${JSON.stringify(result)}`);
    return result;
  }

  const toolsResponse = await request('api/agent/tools', { headers });
  assert.ok(toolsResponse.ok, 'Could not discover the agent tools');
  const { tools } = await toolsResponse.json();
  for (const name of ['board_info', 'create_diagram', 'update_objects', 'attach_asset', 'read_objects']) {
    assert.ok(tools.some(tool => tool.name === name), `Missing agent tool: ${name}`);
  }

  const info = await call('board_info', {});
  assert.equal(info.boardId, host.boardId);
  const diagram = await call('create_diagram', {
    basedOn: info.revision,
    section: 'Delivery',
    nodes: [{ ref: 'plan', text: 'Plan' }, { ref: 'ship', text: 'Ship' }],
    edges: [{ from: 'plan', to: 'ship' }],
  }, requestIds.diagram);

  const shipId = diagram.created.ship;
  const updated = await call('update_objects', {
    basedOn: diagram.revision,
    objects: [{ id: shipId, text: 'Ready to ship' }],
  }, requestIds.update);
  const { error: rejected } = await call('update_objects', {
    basedOn: diagram.revision,
    objects: [{ id: shipId, text: 'Outdated status' }],
  }, taskId + ':stale', 409);
  assert.equal(rejected.code, 'stale');

  const source = '# Delivery notes\n\nReview the plan before shipping.\n';
  const document = await call('attach_asset', {
    basedOn: updated.revision, name: 'delivery.md', text: source,
  }, requestIds.document);
  const { items } = await call('read_objects', { ids: [shipId, document.objectId] });
  assert.equal(items[0].id, shipId);
  assert.equal(items[0].content.text, 'Ready to ship');
  assert.equal(items[1].id, document.objectId);
  assert.equal(items[1].content.assetId, document.assetId);
  assert.equal(items[1].source, source);

  return {
    boardId: info.boardId, participantId: info.you.participantId, taskId, requestIds, shipId,
    documentId: document.objectId, assetId: document.assetId, revision: document.revision, rejected,
  };
}

try {
  const result = await publishExample(process.argv[2] ?? process.cwd());
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
