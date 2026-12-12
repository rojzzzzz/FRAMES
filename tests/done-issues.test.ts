import { expect, test } from 'vitest';
import { syncDoneIssues } from '../scripts/done-issues.ts';

test('only closes explicit same-repository issues of done tasks; reruns are idempotent', async () => {
  const tasks = [
    { id: 'G-01', state: 'done', desc: 'GitHub issue: [#1](https://github.com/owner/repo/issues/1)\nBlocked by https://github.com/owner/repo/issues/2' },
    { id: 'G-02', state: 'review', desc: 'GitHub issue: #2' },
    { id: 'G-03', state: 'done', desc: 'GitHub issue: https://github.com/other/repo/issues/3' },
    { id: 'G-04', state: 'done', desc: 'GitHub issue: #1' },
    { id: 'G-05', state: 'done', desc: 'GitHub issue: #5' },
    { id: 'G-06', state: 'done', desc: 'GitHub issue: #6' },
  ];
  const issues = new Map([
    [1, { state: 'open', labels: [{ name: 'needs-info' }, { name: 'bug' }] }],
    [5, { state: 'closed', labels: [{ name: 'needs-info' }] }],
    [6, { state: 'open', labels: [], pull_request: {} }],
  ]);
  const writes: unknown[] = [];
  const api = async (path: string, init?: RequestInit) => {
    const issue = issues.get(Number(path.split('/').at(-1)))!;
    if (init) {
      const body = JSON.parse(String(init.body)) as { state: string; labels: string[] };
      writes.push(body); issue.state = body.state; issue.labels = body.labels.map(name => ({ name }));
    }
    return issue;
  };
  await syncDoneIssues({ tasks }, 'owner/repo', api, true);
  expect(writes).toEqual([]);
  await syncDoneIssues({ tasks }, 'owner/repo', api, false);
  expect(writes).toEqual([{ state: 'closed', labels: ['bug'] }, { state: 'closed', labels: [] }]);
  await syncDoneIssues({ tasks }, 'owner/repo', api, false);
  expect(writes).toHaveLength(2);
});

test('API failures stop the job', async () => {
  await expect(syncDoneIssues({ tasks: [{ id: 'G-01', state: 'done', desc: 'GitHub issue: #1' }] },
    'owner/repo', () => Promise.reject(new Error('API denied')), false)).rejects.toThrow('API denied');
});
