# FRAMES

FRAMES is a project-local whiteboard hosted on a Windows PC. The confirmed scope and domain vocabulary live in [docs/PRD.md](docs/PRD.md). Work is tracked on Kanvas; implementation tickets are linked in [the ticket index](docs/planning/frames-v1/index.md).

Domain terms: a **board** is the persistent shared canvas; a **board object** is an addressable canvas item; an **artifact** is attached/generated content; a **collaborator** is a browser participant; an **agent task** is a request plus its attributed changes; an **agent session** is dedicated to one board/agent pair; a **discussion** is a conversation of attributed **messages** started from a board object, whose `@Name` **mentions** address participants. Use the PRD glossary for the full vocabulary.

Production source is at the repository root: `src/domain` owns the semantic document and command/history rules, `src/server` owns project storage and the local host, and `src/client` adapts the board to React Flow. [README.md](README.md) documents setup and the `frames` Windows command. [docs/board-format.md](docs/board-format.md) defines the versioned `.frames/board.json` working document.

The code under [proofs/canvas](proofs/canvas/README.md) remains a disposable feasibility proof. Accepted FN-01 demonstrated rendering/fidelity, and accepted FN-02 demonstrated convergence, field-revision conflicts and selective compensating task undo. [The production decision](docs/adr/0002-production-board-and-startup.md) carries those findings into F04 / FN-03. Subsequent features extend the same semantic board and authority rather than persisting canvas-library state.

Agent context selection (Q13) was resolved by the user in [ADR 0003: agent context](docs/adr/0003-agent-context-selection.md). Context payloads stay minimal and further content is fetched on demand. Exact budgets/caps remain F16 work. [ADR 0004](docs/adr/0004-agent-tool-contract.md) records how agents connect, and [the agent tool reference](docs/agent-tools.md) specifies their tools. Public sharing, runtime adapters, production agent conflict/undo, recovery and capacity validation remain later tickets.
