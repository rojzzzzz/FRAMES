# Mutation testing

`npm run test:mutation` runs Stryker on added and edited lines in
`src/domain/**/*.ts` and `src/server/access.ts`, compared with the merge base of
`origin/main` and `HEAD`. It reads the new-line ranges from `git diff -U0` and
passes `file:startLine-endLine` selectors to Stryker. Unchanged lines and
deletion-only hunks produce no mutants.
Commit the changes first. Use `-- --base <ref>` to compare with another base, or
`-- --list` to print the selected files without running tests. No matching changes
means no mutation run. Pull requests use the same command with the PR's base SHA.

For a test-only fix, target its source file explicitly:

```sh
npx stryker run --mutate src/domain/board.ts:42-48
```

`npm run test:mutation:baseline` measures the complete domain and access table
locally. It is expensive; use the weekly workflow for the shared baseline and
avoid additional full runs within the same week.

## Change budgets

Up to 50 added or edited target lines is a minor change (30 minutes); larger
changes get 45 minutes. The clock starts when the command starts, including
instrumentation, building and the initial test run. Deletion-only hunks do not
increase the budget because they produce no mutants.

After the initial run, the budget reporter uses Stryker's per-mutant timeouts
(including runner overhead), plus one second per dispatch. It reserves two
minutes for reports and selects as many mutants as would fit even if they all
took the slowest timeout, running serially. Stryker still uses two workers.
When sampling is needed, a SHA-256 ordering seeded by the source commit makes
the selection reproducible without favoring cheap or non-static mutants.
Omitted mutants appear as `Ignored` with reason `Outside time-budget sample`.
They never count as killed or surviving. Known early results remain in the report.

`budget.json`, `result.json` and the GitHub job summary identify sampled runs,
their selected/eligible counts, budget, elapsed time and domain score. A sample
score is evidence for the selection, not a complete domain baseline. If setup
leaves no time for a scored mutant, the command explicitly reports no measured
domain score. Build and runner errors still fail. CI's 50-minute job timeout
is an emergency ceiling including dependency installation and artifact upload;
it is separate from the mutation command's 30/45-minute budget.

**not verified:** The timeout-based estimate includes reporting slack but has
not been measured on minor and bigger GitHub PR runs. Worker startup, process
restarts and machine load can consume extra time. Keep GR-24 in review until
both real PR sizes finish within their budgets with a score.

## Weekly baseline

`Weekly mutation baseline` is scheduled Mondays at 06:00 UTC and also supports
manual dispatch. A repository-wide gate permits at most one successfully
completed baseline in a rolling seven days, measured from completion. Failed,
cancelled and gate-only skipped attempts can be retried immediately. Earlier
successful baseline jobs still count when their workflow is manually rerun.
Workflow concurrency serializes the gate across branches.

Every domain source file and `src/server/access.ts` is split into 100-line
ownership ranges, with at most 12 jobs running in parallel and a six-hour limit
per job. Each job instruments its complete file and assigns mutants by their
starting line. This includes blocks and expressions spanning range boundaries;
using Stryker's bounded line selectors would omit those mutants.

The `budget` reporter adapts Stryker 10.1.1's plan objects synchronously before
execution, converting out-of-shard or out-of-sample plans to ignored early
results. A real-core integration test with a fake test runner checks this
behavior. Run that test when upgrading Stryker.

Each successful shard retains `incremental.json` as a separate 90-day artifact
and restores its most recent nonexpired artifact next time. This avoids
Actions cache eviction after seven days. Stryker decides whether prior mutant
results remain reusable after source/test changes; the initial test run still
runs. Each shard has its own incremental file.

Only after all jobs succeed does the final job aggregate their owned mutants,
reject missing/duplicate shards, duplicate mutants, mixed commits, samples or
unfinished/error results, and calculate `src/domain`'s score independently of
the access table. `mutation-domain-baseline` contains the score, commit, mutant
count and run link in `baseline.json`; the run summary records the same evidence.
Scores stay report-only until that complete baseline has been reviewed.

The target mutation score is 80%. Until the baseline is recorded, scores are
report-only: a low score exits successfully and CI uploads its report. Actual
runner, build and configuration errors still fail the command and the PR job.
Once the baseline is recorded, the threshold becomes blocking: add `--enforce`
to the PR workflow command (and use that flag locally). That enables Stryker's
80% threshold and the wrapper's separate domain threshold, so access-table kills
cannot conceal surviving domain mutants. A score counts
killed and timed-out mutants as detected, and surviving and uncovered mutants
as missed; ignored, compile-error and runtime-error mutants do not count.

Stryker builds the server from instrumented sandbox source before testing
because the existing tests also start the host. The client is built from the
original checkout into the sandbox's `dist/client`: browser pages run outside
Stryker's test-runner realm and cannot activate its mutants. Instrumentation
would only add tracking code to those pages and inflate their bundle sizes.
`stryker.config.mjs` records that original source root before Stryker enters its
sandbox, including direct CLI runs. Both build outputs stay inside the sandbox.
This skips license generation, which needs the sandbox's dependency link
(Stryker creates that link after the build). The native Vite config loader and
a cache under the sandbox's `.scratch/vite-cache` leave `node_modules` absent
until Stryker can create that link.
Vitest's related-test selection and per-test coverage
limit which tests run for each mutant. Two workers bound local resource use.
The initial run has a 15-minute limit because it runs the related tests serially
with coverage instrumentation, including property and HTTP tests.
`tsconfigFile` is empty because Stryker's optional config-rewriting step uses a
compiler API removed in TypeScript 7. The normal build still typechecks source
and tests; mutation testing uses Vitest's TypeScript transform.

Reports are written to `reports/mutation/mutation.html` and
`reports/mutation/mutation.json`. The PR job uploads these as `mutation-report`,
including when the score misses the threshold. Reports and sandboxes are ignored
by Git and lint.

## Baseline attempt (2026-12-10)

**tested:** On source commit `846a348a0e490420a931933b5a399b0bc212ef50`,
Stryker 10.1.1 instrumented 4,874 mutants across 11 domain files and the access
table. Its initial run passed 615 related tests in 6m15s.

**not verified:** The mutation baseline and the domain's 80% minimum have not
been measured. The orchestrator stopped the full run after Stryker estimated
25h54m at two workers. Its 1,598 static mutants (33% of all mutants) accounted
for an estimated 82% of the work. These are planner estimates, not measured completion times or
mutation scores. No static mutants or source files have been excluded.

Run the weekly workflow to record the baseline. Do not infer a score from the
initial test run.

**not verified:** PR runtime depends on the changed line ranges and which tests
cover their files. The measured 6m15s initial run gives context for setup cost
when related tests span the full scope; mutation execution adds time for the
selected ranges. This is not a measured PR duration. Even a one-line edit may
need many related tests, but it no longer mutates the rest of a large file.
A PR with no added or edited target lines skips Stryker.
