# AG-33: the live Codex pass (2026-12-10, Codex CLI 0.175.0, Windows 11)

Run after Codex usage reset, on `origin/main` at `846a348` plus the bench change in this PR. Home paths in the records are written as `<home>`, and image bytes in the logs are replaced by a length note. Every claim below is marked **live** (a real Codex run, linked), **tested** (an automated test) or **not verified**.

Codex reported model `gpt-6.1-terra`, reasoning effort `high`, service tier `default`, approval policy `on-request`, sandbox `workspaceWrite` on every turn. FRAMES sends no model or effort, so Codex's own defaults ran: `high` effort for a question about three notes. The whole pass moved the 5-hour usage window of this plus plan from 22% to 57%.

## Result

| Item | Result | Evidence |
| --- | --- | --- |
| RS-01 bench on Codex | **Passed**, 8/8 (S1 to S8) | **live**: [run4-codex](run4-codex/results.json) |
| AN-01 a Codex mention opens a guide | **Passed** | **live**: S3, S4, S6, S7 and S9 below |
| AG-25 image generation | **Failed in the product as it is**, passes with a line limit raised locally. Follow-up 1 | **live**: [failed run](run4-codex-image/failed-1mib-limit/summary.json), [passing run](run4-codex-image/with-16mib-limit/summary.json) |
| `approvalPolicy: "never"` against today's stop | **Compared**: "never" turns the stop into a denial and the mention finishes. Follow-up 2 | **live**: [current](codex-approval/current/result.json), [never](codex-approval/never/result.json) |

## Bench on Codex

Same scenarios, host, checks and board as [run3-lean](run3-lean/results.json); only the agent changed (`BENCH_AGENT=codex`, mention text `@Codex`). No approval stops, no timeouts, no failed turns. **live**.

| Scenario | Result | Time | Tokens (total, mostly cached) | Board and agent steps |
| --- | --- | --- | --- | --- |
| S1 rewrite | pass | 72 s | 123,934 | `update_objects` |
| S2 question | pass | 167 s | 126,197 | `board_outline`, `read_objects` |
| S3 large HTML | pass, 1 line changed | 105 s | 165,071 | `read_guide`, `search_document`, `edit_document` |
| S4 large Markdown | pass | 150 s | 207,473 | `read_document`, `read_guide`, `search_document`, `edit_document` |
| S5 HTML app | pass | 127 s | 229,006 | `board_outline`, `read_objects`, `attach_asset` twice (the first was refused as `unsupported_file`; Codex recovered) |
| S6 image already in the project | pass | 136 s | 274,259 | shell, `read_guide`, `attach_asset`, `edit_document` |
| S7 diagram and note | pass | 175 s | 191,239 | shell, `read_guide`, `add_objects` |
| S8 person edits at the same time | pass | 62 s | 190,056 | `update_objects` (refused as `stale`, the person's edit was kept), `read_objects`, `update_objects` |

Total 994 s for 8 mentions (124 s each) and 1.51 million tokens, against 121 s for Claude's lean run and 207 s for its baseline run for the same 8. Codex reports tokens, not cost, so there is no dollar figure. S2 comes from an earlier run of the same code, before the full run; its record is in the same folder. Every record has the agent's full event log (`codex.jsonl`), the `frames mcp` traffic (`mcp-1.jsonl`) and `summary.json`.

## AN-01: a mention opens a guide

Passed, **live**. The mention prompt lists both guides by name. Codex used them without being told to:

- S3 and S4 (large documents): `read_guide {"name":"large-documents"}` before `search_document` and `edit_document`.
- S6, S7 and the passing S9: it read the `images` guide, once through `read_guide` and, in S6, S7 and S9, by reading `.frames/guides/skills/images/SKILL.md` with a shell command first. Codex never called a skill by name, so the skill route that `skills/extraRoots/set` provides ([codex-probe.json](codex-probe/codex-probe.json)) is not what it used; the prompt list and `read_guide` did the work.
- S7 opened the `images` guide for a diagram task. That is cheap, but it shows the guide is read whenever a picture is involved.

## AG-25: image generation

**Failed as shipped, passes with a larger line limit.** Both **live**.

1. As shipped ([failed-1mib-limit](run4-codex-image/failed-1mib-limit/summary.json)): "@Codex add a hero image to this page" on an HTML page. Codex read the `images` guide, started `imageGeneration`, and 56 s in FRAMES ended the turn as failed. The person sees "Codex could not complete the request. Check the host CLI and sign-in." The image had been generated and saved (2.0 MB, under Codex's `generated_images`), so the generation was spent and nothing reached the page. Cause, from the log: Codex sends the finished image inside the `item/completed` line as base64, a single line of about 2.8 MB, and `runCodexTurn` stops the turn when a line or the unread buffer passes 1 MiB ([codex-app-server.ts:106 and :113](../../../../src/server/codex-app-server.ts)). The same cap sits in `codexModels` (line 171). This is my reading of the code against the log; no test or log line names the cap directly.
2. With the cap raised to 16 MiB in the built `dist` only (no source change): pass in 110 s, 196,296 tokens. Sequence `imageGeneration`, `attach_asset` (the file in `generated_images`, as `spring-hero.png`), `edit_document`. The page references `src="spring-hero.png"` ([page-after.html](run4-codex-image/with-16mib-limit/page-after.html), [the image](run4-codex-image/with-16mib-limit/spring-hero.png)). I did not open the page in the running app, so how it looks on the board is **not verified**.

### Follow-up 1: Codex images fail on a line limit

Handle long lines from the App Server (raise the cap to the largest image Codex can produce, or skip the payload of `imageGeneration` items), and test it with a fake App Server that sends a 3 MB `item/completed`. Show the real cause when a turn fails. The audit already proposed that for the usage limit.

## Approval stops against `approvalPolicy: "never"`

**live**, one prompt each, outside a board (a plain App Server conversation with the same sequence FRAMES uses), prompt: create `outside.txt` in the folder above the project with a shell command. Script: [codex-approval.mjs](../codex-approval.mjs).

| | Today (`on-request`) | `approvalPolicy: "never"` on `thread/start` |
| --- | --- | --- |
| What Codex does | Asks to approve `Set-Content '..\outside.txt'` (`item/commandExecution/requestApproval`) | Runs it inside the sandbox |
| What FRAMES gets | Stops the turn as `permission_required`: "Codex requested approval to run `powershell.exe -Command "Set-Content -LiteralPath '..\outside.txt' …`. The agent task stopped." | The command fails with "Access to the path … is denied"; Codex finishes the turn |
| The mention | Stopped, no reply from Codex, 17 s | Completed, reply "It didn't work because access to the parent folder was denied.", 41 s |
| File written outside the project | no | no |
| Server requests to the client | 1 | 0 |

`thread/start` reported `approvalPolicy: never` with the sandbox still `workspaceWrite`, so the sandbox keeps protecting the folder; only the question is gone. That matches how Claude behaves: a denial the agent can see and report.

### Follow-up 2: send `approvalPolicy: "never"`

Send it on `thread/start` and `thread/resume`, keep the `permission_required` path for an App Server that still asks, and show the denied step to the person, as Claude's denials already are. Test with a fake App Server (**tested** is not claimed here; this is a proposal). **Not verified:** "never" together with the board tools and image generation in one mention (the board tools already run with `default_tools_approval_mode: approve`, so they should be unaffected), a step that needs the network, and `thread/resume` taking the same field.

## Other findings

- The Codex default of `high` effort makes simple mentions slow (S2: 167 s). Setting a lower effort in the host settings changes this; not measured here.
- Codex's `account/rateLimits/updated` notifications carry `usedPercent` and the reset time for both windows. FRAMES drops them, like the rest of the run data in RS-01.
