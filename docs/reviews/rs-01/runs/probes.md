# RS-01 probes run by hand (2026-12-08, Claude Code 2.1.334, Codex CLI 0.174.0, Windows 11)

Each block is the command and its output, trimmed to the fields that matter. Claude runs used the host's own sign-in.

## Claude Code: what one trivial reply costs under different flags

`echo "Reply with only OK." | claude --print --output-format json --permission-prompts none <flags>` from an empty folder.
FRAMES today sends none of these flags.

| Flags | Input | Cache write | Cache read | Cost |
| --- | --- | --- | --- | --- |
| (none, as FRAMES runs today) | 2 | 26,552 | 28,106 | $0.2183 |
| `--strict-mcp-config` | 2 | 15,004 | 30,678 | $0.1264 |
| `--strict-mcp-config --safe-mode` | 2 | 7,203 | 28,106 | $0.0633 |
| `--strict-mcp-config --setting-sources project` | 2 | 5,525 | 30,678 | $0.0505 |

The ~28k cached tokens are Claude Code's own system prompt and tools. The rest (up to 26.5k) is this host's user-level MCP servers, plugins and skills, which every FRAMES mention loads today.

## Claude Code: guides under the lean flags

Prompt: "List only the names of skills you have whose name starts with frames-guides. No tools.", with `--plugin-dir <project>/.frames/guides`.

- `--strict-mcp-config --setting-sources project`: `frames-guides:images`, `frames-guides:large-documents`.
- `--strict-mcp-config --safe-mode`: "I don't have any skills whose names start with `frames-guides`." Safe mode drops `--plugin-dir`, so it is not an option for FRAMES.

## Claude Code: effort and Fast are they applied?

- `--model sonnet --effort low` → transcript entries carry `"perTurnEffort":"low"`, `"requestedModel":"claude-sonnet-5-5"`.
- `--model sonnet --effort xhigh` → `"perTurnEffort":"xhigh"`.
- No `--effort` (every bench run) → `"perTurnEffort":"medium"`.
- `--model opus --settings '{"fastMode":true}'` (exactly what FRAMES sends for Fast) → result `fast_mode_state: "off"`, `fast_mode_disabled_reason: "extra_usage_disabled"`. Fast was requested and not applied, and FRAMES does not read this field.

## Codex: sandbox check (AG-21), re-run through `codexSandboxProblem` from `dist/server/codex-app-server.js`

| Install | Path length | Result | Time |
| --- | --- | --- | --- |
| `C:\tools\npm\…\codex.exe` | 120 | no problem | 10.3 s |
| WinGet Node `…\node_modules\@openai\codex\…\codex.exe` | 240 | "Codex\uFFFDs sandbox cannot start because its install path is too long. Reinstall Codex at a shorter path: npm config set prefix C:\<TAB>ools\<LF>pm" | 0.7 s |

`JSON.stringify` of the returned text shows `C:\tools\npm` as the escapes `\t` and `\n`: the source string `'…C:\tools\npm'` turns `\t` into a tab and `\n` into a line break. The `’` is U+FFFD in the source file (4 such characters in `src/server/codex-app-server.ts`), and `tests/codex.test.ts:83` asserts the same broken text.

## Codex: usage

`codex exec --skip-git-repo-check "Reply with only OK"` → "You've hit your usage limit … try again at Dec 10th, 2026 8:50 AM." No Codex model turn could run for RS-01. See `codex-probe/` for what was verified without one.
