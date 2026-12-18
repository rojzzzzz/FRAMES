# Claude Code launch tokens: why connectors off was not the leanest

**Live** — Claude Code 2.1.346, claude-opus-5-5, Windows 11, a scratch project in `%TEMP%` with a real FRAMES host on a loopback port, 2026-12-18. Each run is `claude --print --output-format stream-json --verbose` with the arguments FRAMES builds (board tools, the guides plugin, `--setting-sources project,local`) and the prompt `reply with just: ok`. The raw stream-json outputs were kept only in `%TEMP%` and deleted, so the figures here are the record. Total prompt tokens are `input + cache read + cache write` from the `result` event. Runs alternated, three per variant. No connector tool was called.

| Launch | Run 1 | Run 2 | Run 3 | Tools in `init` |
| --- | ---: | ---: | ---: | ---: |
| Off, before (`--strict-mcp-config`) | 45,159 | 45,155 | 45,158 | 47 |
| Off, after (+ `--disallowedTools Artifact,ArtifactComments,ArtifactData`) | 32,141 | 32,136 | 32,139 | 44 |
| On, before (Claude Docs pages MCP + Google Slides allowed) | 41,345 | 41,341 | 41,344 | 80 |
| On, after (same, + the same denial) | 34,064 | 34,063 | 34,060 | 38 |

Off drops by 13,019 tokens (28.8%) and on by 7,280 (17.6%). After the change off is leaner than on, as it should be. The `init` message of the off launch lists the same 18 `mcp__frames__*` tools before and after (add_objects, apply_changes, attach_asset, board_info, board_outline, celebrate, commiserate, create_diagram, edit_document, react, read_document, read_guide, read_objects, search_board, search_document, suggest_replies, update_objects, view_object), and the agent named the same 18 when asked. The on launch shares the arguments but its `init` was not compared tool by tool. Without a running host, `init` lists none of them (29 tools), which is why the comparison below the table uses the 29-tool figures.

## Cause

**Live** — Strict mode was not the cause. Three variants with the same board server and no connector tools were compared by their `system/init` message:

- Strict, with and without `alwaysLoad`: 29 tools, no MCP tools, 23 skills. The totals of the two differ by 1.1k, a difference not explained.
- Not strict, `disableClaudeAiConnectors: true`: 26 built-in tools plus 43 `mcp__claude-artifacts__*` tools from a built-in `claude-artifacts` server (source `dynamic` in `mcp_servers`, where claude.ai connectors say `claudeai`; `disableClaudeAiConnectors` did not remove it), 21 skills.
- The only built-in differences between strict and not strict were the tools `Artifact`, `ArtifactComments`, `ArtifactData` and the skills `artifact-diagramming`, `artifact-capabilities`. Claude Code adds them when the `claude-artifacts` server is not loaded.

Denying those three tools with `--disallowedTools` removed both the built-in tools and the `claude-artifacts` server (tools 80 to 38 with connectors on) and saved the tokens above. The two skills stay listed (a `Skill(...)` denial left them listed in `init` and the total unchanged).

So the off launch was not carrying useful extra context: the 13k tokens were the schemas of Claude's own claude.ai publishing tools, which no board task uses and which an agent should only reach as a connector the person allowed. The on launch carried the same cost through the built-in server, which the allowlist does not govern; the denial narrows what on can reach and the allowed Claude Docs and Slides connectors stayed `connected` in `init` (their tools were not called).

## What is still not trimmed

**Not verified** — These figures come from `init` and the totals, not a breakdown by component. The remaining 32k in the off launch is Claude Code's own system prompt, built-in tools (Cron*, Monitor, PowerShell, NotebookEdit, and others), 23 skills and 7 agents, about 9k of FRAMES's 18 board tool schemas, and the guides plugin. Whether `--tools` or `--disable-slash-commands` could trim more without removing capabilities agents use today was not tried. Check by comparing `init` and `usage` for a launch with the flag added.

## Repeat the run

Start a host with `node bin/frames.mjs <scratch-folder> --no-open --local --port 0`, then run `claude` in that folder with the arguments in `tests/mention-connectors.test.ts` (the off launch) with and without `--disallowedTools Artifact,ArtifactComments,ArtifactData`, `--mcp-config` pointing at `bin/frames.mjs mcp --project <scratch-folder>`, and compare `usage` in the `result` event. The earlier two-connector measurement (about 3.9k fewer tokens on than off, before this change) used the same method through run records.
