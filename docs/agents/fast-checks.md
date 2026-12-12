# Fast checks

`npm run test:unit` runs pure domain tests without building the app or starting
a host or browser. The explicit list in `vitest.unit.config.mjs` covers board
commands, saved files, drafts, undo, agent tasks and reviews, mentions,
participants, object defaults, and images. Add new pure domain tests there.
The [full board mutation check](../mutation-testing.md) uses the same list.
Keep host, browser, filesystem integration, and long property tests in `npm test`.

Claude Code's project settings run `scripts/edit-check.mjs` after Edit, Write,
and MultiEdit. It reads `tool_input.file_path` from JSON on stdin, resolves it
against this checkout, and ignores non-TypeScript paths and paths outside
`src/` and `tests/`. It runs the repository typecheck with an incremental cache
under `.scratch/`, then `vitest related <file> --run`. There is no build step.
Related integration tests that use `dist/` need an earlier `npm run build`;
missing or stale build output can produce failures and still needs the full gate.

Success is silent. A failed check exits 2 and writes its diagnostics to stderr,
so Claude receives the failure. The two commands share a 20-second deadline;
related tests use threads so terminating the Vitest process also stops workers.
The Claude hook has a 30-second outer timeout. The command uses Node directly,
with the documented `CLAUDE_PROJECT_DIR` path expansion in Claude's hook shell
(Git Bash on Windows); no bash script or npm shell command is required.

Run the stdin integration tests with `npm run test:edit-check`. `npm test` also
runs them. They exercise actual TypeScript and Vitest processes in isolated
temporary projects and check passing edits, literal type/assertion diagnostics,
ignored paths, and termination of a hung child.

Protocol source: [Claude Code hooks reference](https://code.claude.com/docs/en/hooks),
PostToolUse input and exit-code behavior.

## Measurements

**tested** on Windows, Node 24.20.0, on this checkout:

| Command | Cold wall time | Warm wall time |
| --- | ---: | ---: |
| `npm run test:unit` (7 files, 59 tests) | 2.353 s | 2.132 s |
| Edit hook on `tests/image-placement.test.ts` | 5.059 s | 3.093 s |

The unit cold run removed `node_modules/.vite/vitest` before starting a fresh
process; the warm run immediately repeated it. This is a cache-cold run, not an
OS disk-cache reset. Both include npm startup and use a single Vitest worker.
The hook cold run removed `.scratch/edit-check.tsbuildinfo`; its
warm run repeated the same stdin input. Both hook invocations exited 0 silently.
The timeout test also starts a descendant process and checks that it cannot write
after the deadline.

**not verified**: automatic hook dispatch in a real Claude Code session. Start
Claude Code in this checkout, confirm the PostToolUse entry with `/hooks`, then
edit a TypeScript file through Edit/Write/MultiEdit: a type error or failing
related assertion must appear in Claude's context; fixing it must stay quiet.
Keep WR-05 in review until that live check has a session record.
