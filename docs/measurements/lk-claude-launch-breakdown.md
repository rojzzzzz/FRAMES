# Claude Code launch tokens: what the rest is made of

**Live** — Claude Code 2.1.346, claude-opus-5-5, Windows 11, a scratch project in `%TEMP%` with a real FRAMES host on a loopback port, 2026-12-18. Same method as [lk-claude-off-tokens.md](lk-claude-off-tokens.md): `claude --print --output-format stream-json --verbose` with the arguments FRAMES builds (board tools, guides plugin, `--setting-sources project,local`), the prompt `reply with just: ok`, total prompt tokens = input + cache read + cache write. No connector tool was called. Raw `init` fields and `usage` of every run: [lk-claude-launch-breakdown.json](lk-claude-launch-breakdown.json).

## Result

Three alternating runs per launch, before and after this change:

| Launch | Before | After |
| --- | ---: | ---: |
| Off | 32,146 / 32,149 / 32,148 | 26,580 / 26,587 / 26,585 |
| On (Claude Docs pages MCP + Google Slides allowed) | 34,075 / 34,079 / 34,080 | 28,518 / 28,516 / 28,518 |

Off drops by about 5,564 tokens (17.3%) and on by about 5,561. Both still list the same 18 `mcp__frames__*` tools in `init`, and on keeps Claude Docs and Google Slides `connected`. **Live** — A run with the trimmed launch opened the guide `frames-guides:voice` through the `Skill` tool and called `board_info`.

## What the 32.1k was made of

These runs predate the `start_debate` board tool (PR 291): they list 18 board tools, and the host now exposes 19.

Each row is one probe of the launch before this change with one thing changed, so the rows are measured differences, not a partition.

| Part | Tokens | How measured |
| --- | ---: | --- |
| Everything except Claude Code's built-in tools (`--tools ""`): its system prompt, the 18 board tool schemas, the skill list, the guides plugin | 12,344 | one run |
| Built-in tool schemas | about 19,800 | 32,147 - 12,344 |
| 18 board tool schemas | about 8,500 | the same launch with no host running (so no board tools) was 8.5k smaller; this pair is from the earlier lk-claude-off-tokens runs and not in the JSON |
| System prompt, environment, the one appended line | about 3,800 | 12,344 - 8,500 |
| Skill list and `Skill` tool, with all slash commands off (`--disable-slash-commands`) | 3,875 | one run |
| Bundled skills only (`disableBundledSkills`) | 2,919 | one run; the five guide skills and three built-in plugin skills stay |
| `PowerShell` | 3,922 | `--disallowedTools` |
| `Task` (it also lists the 7 agent types) | 3,023 | `--disallowedTools` |
| `CronCreate`, `CronDelete`, `CronList`, `ScheduleWakeup`, `RemoteTrigger`, `PushNotification`, `Monitor` | 1,732 | `--disallowedTools` |
| `EnterWorktree`, `ExitWorktree`, `DesignSync`, `ReportFindings`, `NotebookEdit` | 937 | `--disallowedTools` |
| `ListAgents`, `SendMessage`, `TaskStop` | 680 | `--disallowedTools` |
| `ToolSearch` denied | +16,998 | Claude Code then loads every deferred schema |

## What changed, and what was kept

Every board launch now also passes `--settings` with `disableBundledSkills: true` (the settings overlay already used for Fast mode and the connector allowlist) and denies `CronCreate`, `CronDelete`, `CronList`, `ScheduleWakeup`, `RemoteTrigger`, `PushNotification`, `DesignSync` and `ReportFindings`. **Tested** — The arguments are pinned in `tests/mention-connectors.test.ts` and `tests/mention-adapters.test.ts`; a turn without board tools gets neither.

- **Removed:** the bundled skills (design, slides, loop, schedule, claude-api and the rest) and the eight tools above. They schedule, notify or call outside the session, or serve Claude Code's own development. No guide, `docs/agent-tools.md` or run-record scenario uses them.
- **Kept:** `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash`, `PowerShell`, `WebSearch`, `Skill`, `ToolSearch`, `Task` and the rest. Run records in [RS-01](../reviews/RS-01.md) show agents calling `Write`, `Bash`, `Read`, `Glob`, `Skill` and `ToolSearch`, and the repo's guidance names `PowerShell`. The five guides stay reachable by `Skill` and `read_guide`.
- **`--tools` and `--disable-slash-commands` were measured and not adopted.** `--disable-slash-commands` saves 956 more tokens than `disableBundledSkills` but removes the `Skill` tool and the guides' skill route, which the mention prompt offers next to `read_guide`. `--tools` is an allowlist: it would hide any tool a later Claude Code adds, and the safe list is not obvious.

**Not verified** — Whether an agent in a user's project relied on a bundled skill such as `verify` or `code-review`. They were never guides or board tools, and `--setting-sources project,local` already hid the user's own skills. Check by watching `Skill` entries in `nativeTools` of run records after this ships.

## Left for a later task

**Not verified** — Candidates without evidence either way: `PowerShell` (3.9k, hosts may use it), `Task` and the agent list (3.0k), `Monitor`, `NotebookEdit`, `EnterWorktree`, `ExitWorktree`, `ListAgents`, `SendMessage`, `TaskStop` (together about 9k), and the board tool descriptions (about 8.5k, FRAMES's own text). Proposed as a Kanvas task: record which native tools agents call over a week of real runs, then trim what none called.

## Repeat the run

Start a host with `node bin/frames.mjs <scratch-folder> --no-open --local --port 0`, then run `claude` in that folder with the arguments in `tests/mention-connectors.test.ts` and compare `usage` in the `result` event, with and without the settings and denials above. Run it against a scratch folder, not a board you use.
