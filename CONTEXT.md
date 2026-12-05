# FRAMES

FRAMES is a project-local whiteboard hosted on a Windows PC. The confirmed scope and domain vocabulary live in [docs/PRD.md](docs/PRD.md). Work is tracked on Kanvas; implementation tickets are linked in [the ticket index](docs/planning/frames-v1/index.md).

Domain terms: a **board** is the persistent shared canvas; a **board object** is an addressable canvas item; an **artifact** is attached/generated content; a **collaborator** is a browser participant; an **agent task** is a request plus its attributed changes; an **agent session** is dedicated to one board/agent pair; a **discussion** is a conversation of attributed **messages** about the board as a whole or started from a board object, whose `@Name` **mentions** address participants. Use the PRD glossary for the full vocabulary.

Production source is at the repository root: `src/domain` owns the semantic document and command/history rules, `src/server` owns project storage and the local host, and `src/client` adapts the board to React Flow. [README.md](README.md) documents setup and the `frames` Windows command. [docs/board-format.md](docs/board-format.md) defines the versioned `.frames/board.json` working document.

The client entry point composes [object rendering](src/client/canvas-object.tsx), [canvas mapping](src/client/canvas-adapter.ts), [the toolbar](src/client/board-toolbar.tsx), and [asset access](src/client/board-assets.ts). [The agent runtime session](src/server/agent-runtime-session.ts) runs mentions and smoke tests for every agent; each adapter ([Codex](src/server/codex.ts), [Claude Code](src/server/claude-code.ts)) supplies one turn in its native session. [Codex's App Server transport](src/server/codex-app-server.ts) owns process discovery and the native protocol. Shared boundary guards live in [domain validation](src/domain/validation.ts). [The agent task module](src/domain/agent-task.ts) reads each agent task from the board: its request, saved answer, writes, created objects and proposer.

[Agent reviews](src/domain/agent-review.ts) owns review keys, comparison views, navigation destinations and keep/apply/restore requests. The editor sends its requests and the board authority validates through the same module. The agent task module supplies saved request/discussion associations; agent changes with arbitrary task IDs still have reviews.

[Discussions](src/client/discussion.ts) computes what a collaborator sees of a discussion with `discussionThread`: cleared messages left out, replies nested and counted, each request's agent answer and progress, and which messages `/clear` may clear. The discussion panel only draws it.

[The agent board view](src/server/agent-board-view.ts) is everything an agent reads of the board: the one-line hint, outline entries, object bodies with capped document sources, paged reads and search. The agent tool router and the mention context both read through it, and a missing document source is marked `missingSource` on the body.

[Agent mentions](src/domain/agent-mentions.ts) selects mentions from the created messages reported by a saved change. [Agent sessions](src/server/agent-sessions.ts) start each one through the typed `start`; the HTTP `dispatch` only validates its input and calls it.

The code under [proofs/canvas](proofs/canvas/README.md) remains a disposable feasibility proof. Accepted FN-01 demonstrated rendering/fidelity, and accepted FN-02 demonstrated convergence, field-revision conflicts and selective compensating task undo. [The production decision](docs/adr/0002-production-board-and-startup.md) carries those findings into F04 / FN-03. Subsequent features extend the same semantic board and authority rather than persisting canvas-library state.

Agent context selection (Q13) was resolved by the user in [ADR 0003: agent context](docs/adr/0003-agent-context-selection.md). Context payloads stay minimal and further content is fetched on demand. Exact budgets/caps remain F16 work. [ADR 0005](docs/adr/0005-html-cards-run-scripts.md) keeps HTML cards able to run their scripts. [ADR 0004](docs/adr/0004-agent-tool-contract.md) records how agents connect, and [the agent tool reference](docs/agent-tools.md) specifies their tools. Public sharing, runtime adapters, production agent conflict/undo, recovery and capacity validation remain later tickets.

[Object defaults](src/domain/object-defaults.ts) owns initial object content, styles, dimensions and placement, plus connector style defaults for both the editor and agent writes. The Editor owns drag settling and table edits; browser handlers supply user intent.

The board authority and agent review module deliberately retain a runtime import cycle: the authority enforces review decisions, while review builders share board value/revision helpers, field vocabulary and errors. Neither module calls the other during initialization. Splitting these primitives solely to remove the cycle would spread this cohesive domain contract across modules; keep calls deferred and revisit if either module needs initialization-time review work.

`applyRequestWithResult` and `ProjectStore.change` report newly created messages alongside the board. Mention dispatch consumes that report after durable save; it does not look up change IDs in history. `applyRequest` retains the board-only interface for domain consumers. Receipt replays report no new messages.
