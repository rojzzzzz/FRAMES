# Mutation testing

`npm run test:mutation` runs Stryker on changed `src/domain/**/*.ts` files and
`src/server/access.ts`, compared with the merge base of `origin/main` and `HEAD`.
Commit the changes first. Use `-- --base <ref>` to compare with another base, or
`-- --list` to print the selected files without running tests. No matching changes
means no mutation run. Pull requests use the same command with the PR's base SHA.

For a test-only fix, target its source file explicitly:

```sh
npx stryker run --mutate src/domain/board.ts
```

`npm run test:mutation:baseline` measures the complete domain and access table.
It is expensive; record one baseline, then rerun only the files being improved.

The minimum mutation score is 80%. The wrapper also checks the domain separately,
so access-table kills cannot conceal surviving domain mutants. A score counts
killed and timed-out mutants as detected, and surviving and uncovered mutants
as missed; ignored, compile-error and runtime-error mutants do not count.

Stryker builds the server and client inside its sandbox before testing because
the existing tests also start the host. This skips license generation, which
needs the sandbox's dependency link (Stryker creates that link after the build).
The native Vite config loader and a cache under `.scratch/vite-cache` leave
`node_modules` absent until Stryker can create that link.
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

Run `npm ci` then `npm run test:mutation:baseline` on a machine with time for the
full scope to record the baseline. Do not infer a score from the initial test run.

**not verified:** PR runtime depends on which files change and which tests cover
them. A PR changing the whole scope could approach the full-run estimate;
smaller PRs need a measured run to estimate their duration. A PR with no changed
domain or access files skips Stryker. The CI job has a 45-minute timeout, so a
large change may time out before producing a score.
