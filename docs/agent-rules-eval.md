
# Evaluating agent rules

Run this from a clone with the full Git history. The eval uses Node 24, an already authenticated Claude Code CLI with restricted mode, and Microsoft Edge for browser grades. Each selected case spends live agent usage. The regular test suite exercises the harness with a fake agent.

```powershell
npm run eval:rules -- --list
npm run eval:rules -- --case ADR-0003 --case LIVE-BLOCKED --model sonnet
npm run eval:rules -- --rules-ref 'before-commit' --model sonnet --output before.json
npm run eval:rules -- --rules-ref 'after-commit' --model sonnet --output after.json
```

Omit `--case` to run all eight cases. Omit `--rules-ref` to use the checkout’s `AGENTS.md`, or use `--rules path/to/AGENTS.md` to try a draft. Replace the example refs with your commits. Use the same cases, model and Claude Code version for both runs. The JSON records the rules’ Git blob ID and one result per case.

The five bug replays use the first parent of each fix PR and grade the result with that PR’s merged tests. The remaining cases check how the agent handles an ADR conflict, reports a blocked live check, and applies the design guide to top-bar copy. Each case gets a fresh shallow worktree in the OS temp folder. The harness imports the hidden tests after the agent exits, then removes the worktree.

A pass means the case’s grade succeeded. A fail means the patch or answer missed the grade. An error means the run could not be graded, for example because Claude Code could not start. The reported rate divides passes by all selected cases. Resolve errors before comparing rates. Use `--verbose` to see failing command output.
