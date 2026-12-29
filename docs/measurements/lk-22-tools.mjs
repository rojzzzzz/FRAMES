// Which tools Claude Code offers a board launch without the web: the tools its first stream event lists, under the flags
// FRAMES adds for such a request, and under the same flags for one with the web. One tiny request each.
// node lk-22-tools.mjs <out.json>
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const unused = ['Artifact', 'ArtifactComments', 'ArtifactData', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'RemoteTrigger',
  'PushNotification', 'DesignSync', 'ReportFindings', 'Task', 'ListAgents', 'SendMessage', 'PowerShell'];
const offline = ['WebSearch', 'WebFetch', 'Bash', 'PowerShell', 'Monitor', 'Edit', 'Write', 'NotebookEdit', 'SavePlugin', 'EnterWorktree'];

const folder = await mkdtemp(join(tmpdir(), 'frames-lk22-tools-'));
const results = [];
for (const [launch, denied] of [['with the web', unused], ['without the web', [...new Set([...unused, ...offline])]]]) {
  const run = spawnSync('claude', ['--print', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none', '--model', 'opus',
    '--strict-mcp-config', '--setting-sources', 'project,local', '--disallowedTools', denied.join(','), ...(launch === 'without the web' ? ['--tools', 'Read,Glob,Grep,Skill,ToolSearch'] : [])],
  { cwd: folder, input: 'reply with just: ok', encoding: 'utf8', timeout: 90_000 });
  const init = run.stdout.split('\n').filter(Boolean).map(line => JSON.parse(line)).find(event => event.subtype === 'init');
  results.push({ launch, claudeCode: init.claude_code_version, tools: init.tools, mcpServers: init.mcp_servers });
}
await writeFile(process.argv[2], JSON.stringify(results, null, 2) + '\n');
console.log(results.map(result => `${result.launch}: ${result.tools.join(', ')}`).join('\n'));
await rm(folder, { recursive: true, force: true }).catch(() => {});
