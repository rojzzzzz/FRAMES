# ADR 0006 — Guides agents open when the work calls for them

Status: Proposed by the agent, 2026-12-07. Covers AN-01.

## Context

The mention prompt carried workflow advice for every request, such as how to read and edit a large document, although most requests never need it. Each new tool added more. Claude Code and Codex already solve this with skills: a name and one line always visible, the body read on demand. Other MCP agents have no skills.

FRAMES must not edit a project's own `AGENTS.md` or `CLAUDE.md`, and it does not change the host's agent configuration ([ADR 0004](0004-agent-tool-contract.md)).

## Decision

### One guide, three ways in

A guide is one Markdown file with `name` and `description` frontmatter, shipped in `src/server/guides/<name>/SKILL.md` with the FRAMES package. Each is reached three ways:

| Way | For |
| --- | --- |
| A skill the agent discovers itself | Claude Code and Codex |
| `read_guide` on the board tools; without a name it lists the guides | Any MCP agent |
| A name and one line in the mention prompt | Every agent that receives a mention |

The prompt keeps the rules that always hold: who the agent is, board tools rather than project files, `taskId` and `basedOn` on writes. Workflow detail moves into guides.

### Installed in `.frames`

On start FRAMES copies the guides to `.frames/guides/skills/<name>/SKILL.md`, adds a plugin manifest at `.frames/guides/.claude-plugin/plugin.json`, and writes `.frames/AGENTS.md` listing the guides. `guides/` and `AGENTS.md` are added to `.frames/.gitignore`, so the copies are never committed. FRAMES never writes the project's own instruction files.

### How each agent finds them

Verified against Claude Code 2.1.334 and Codex 0.174.0.

- Claude Code: `--plugin-dir <project>/.frames/guides` on mention runs. It loads for that session only, adds the skills as `frames-guides:<name>`, and grants no file access beyond the project. `--add-dir .frames` also works but would open `.frames/agent-secret` to the agent.
- Codex: a `skills/extraRoots/set` request to its App Server with `.frames/guides/skills`, before the thread starts. It applies to that process only and leaves `~/.codex` alone. Codex's `AGENTS.md` loading is off for mentions (`project_doc_max_bytes: 0`), so `.frames/AGENTS.md` serves agents started in that folder, not the mention run.
- Any other agent: `read_guide` and the prompt listing.

A Codex that rejects the request still starts its thread; its agent uses `read_guide`.

## Consequences

- The prompt shrinks as workflow text moves into guides, and a guide can grow without costing every request.
- Guides are served from the package, so `read_guide` is always current; the `.frames` copies refresh on each start.
- A new guide is a folder in `src/server/guides` and needs no code.
- Skill discovery by a live model is not covered by tests that use fake agents; the wiring is.
