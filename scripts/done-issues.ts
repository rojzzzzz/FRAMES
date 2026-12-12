interface Task { id: string; state: string; desc?: string }
interface Issue { state: string; labels: { name: string }[]; pull_request?: unknown }
type Api = (path: string, init?: RequestInit) => Promise<Issue>;

/** Only the explicit ticket line names ownership; dependency links do not. */
export async function syncDoneIssues(board: { tasks: Task[] }, repository: string, api: Api, dryRun: boolean) {
  const numbers = new Set<number>();
  for (const task of board.tasks) {
    if (task.state !== 'done') continue;
    for (const line of (task.desc ?? '').split('\n')) {
      const reference = /^GitHub issue:\s*(?:\[#\d+\]\()?https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)\)?\s*$/i.exec(line);
      const local = /^GitHub issue:\s*#(\d+)\s*$/i.exec(line);
      if (reference?.[1]?.toLowerCase() === repository.toLowerCase()) numbers.add(Number(reference[2]));
      if (local) numbers.add(Number(local[1]));
    }
  }
  for (const number of numbers) {
    const path = `/repos/${repository}/issues/${number}`;
    const issue = await api(path);
    if (issue.pull_request) continue;
    const labels = issue.labels.map(label => label.name);
    if (issue.state === 'closed' && !labels.includes('needs-info')) continue;
    console.log(`${dryRun ? 'Would close' : 'Closing'} ${repository}#${number} and remove needs-info`);
    if (!dryRun) await api(path, { method: 'PATCH', body: JSON.stringify({ state: 'closed', labels: labels.filter(label => label !== 'needs-info') }) });
  }
}
