# GR-25 process creation time

**live** — Recorded locally on 2026-12-11 UTC, Windows 11 Home 10.0.26300, Node v24.20.0, x64. These are local measurements, not a CI performance guarantee.

**live** — Each sample queried the measuring Node process's PID. Ten sequential calls used the previous PowerShell command with its 10,000 ms timeout. The next call dynamically imported `src/server/windows-process.ts` and queried the same PID; this cold measurement includes TypeScript loading, Koffi loading and binding the Windows functions. Then 1,000 sequential calls reused the native binding, checking that every result matched the first. The successful PowerShell results and native result matched exactly in both runs.

**live** — Without a concurrent full test run:

```text
PowerShell milliseconds (10 successes):
2260.5968, 1860.8498, 2026.3533, 2549.0312, 2067.1863,
2049.6130, 2093.0680, 2143.3330, 2171.6701, 2309.2625
Both sources' epoch milliseconds: 1796957177214
Native cold: 125.1501 ms
Native warm median / p95 / max: 0.0134 / 0.0323 / 1.5715 ms
```

**live** — During the first post-fix, default-parallel `npm test` run (static checks also ran concurrently):

```text
PowerShell milliseconds (9 successes, then 1 timeout):
9540.1150, 4802.7684, 3591.5589, 3027.8587, 7659.4456,
6677.2155, 7532.0285, 5859.9976, 5770.0463, 10497.4891 (killed)
Both sources' epoch milliseconds: 1796957643501
Native cold: 493.0793 ms
Native warm median / p95 / max: 0.0170 / 0.0563 / 1.5213 ms
```

**live** — The old and native loops ran sequentially, so the exact system load was not controlled between them. The 1/10 PowerShell timeout reproduced the old failure; the native timings show that the replacement did not incur a shell's startup cost in these runs.

**live** — A separate run used the compiled host, with a temporary user profile and project. It saved a note containing `GR-25 saved work`, stopped the host, wrote an unguarded legacy lock naming the still-running measuring process, and set the lock's timestamp to 60 seconds before that process's native creation time. Launching again without a fake lookup produced:

```json
{
  "nativeLegacyRecoveryMs": 532.6351999999999,
  "savedBoardReopened": true,
  "lockReplaced": true,
  "pidStillAlive": true
}
```

**live** — `npm pack --pack-destination .scratch` completed, including its normal prepack build: 412 files, 3.1 MB packed, 6.9 MB unpacked (before adding this measurement record). Koffi's installed Windows x64 binary is 1,357,312 bytes and was loaded without a native compiler.

**not verified** — Native loading on Windows ARM64/ia32 was not exercised on this x64 machine. Koffi pins optional prebuilt packages for those architectures. Run `npm ci`, `npm test`, and the real Windows creation-time test on each target to check them. Missing native support falls back to PowerShell; missing/invalid/timed-out fallback output is covered with fakes.

**live** — Measurement loop, run from the repository with Node 24 (output redirected to an ignored `.scratch` log):

```js
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
const run = promisify(execFile);
const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
for (let n = 0; n < 10; n++) {
  const before = performance.now();
  try {
    const { stdout } = await run(powershell, [
      '-NoProfile', '-NonInteractive', '-Command',
      `([DateTimeOffset](Get-Process -Id ${process.pid} -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds()`,
    ], { windowsHide: true, timeout: 10000 });
    console.log(performance.now() - before, Number(stdout.trim()));
  } catch (error) { console.log(performance.now() - before, error.message); }
}
const before = performance.now();
const { windowsProcessStartedAt } = await import('./src/server/windows-process.ts');
const startedAt = await windowsProcessStartedAt(process.pid);
console.log('cold', performance.now() - before, startedAt);
const warm = [];
for (let n = 0; n < 1000; n++) {
  const before = performance.now();
  if (await windowsProcessStartedAt(process.pid) !== startedAt) throw Error('creation time changed');
  warm.push(performance.now() - before);
}
warm.sort((a, b) => a - b);
console.log('median / p95 / max', warm[500], warm[950], warm[999]);
```
