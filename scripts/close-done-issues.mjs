import { readFileSync } from 'node:fs';
import { syncDoneIssues } from './done-issues.ts';

const dryRun = !process.argv.includes('--apply');
const repository = process.env.GITHUB_REPOSITORY;
if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('GITHUB_REPOSITORY must name owner/repo.');
await syncDoneIssues(JSON.parse(readFileSync('kanvas.json', 'utf8')), repository, async (path, init) => {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init, headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!response.ok) throw new Error(`GitHub ${response.status}: ${path}`);
  return response.json();
}, dryRun);
