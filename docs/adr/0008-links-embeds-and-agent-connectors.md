# ADR 0008 — Link cards, embeds and agent connectors

Status: Accepted by the user, 2026-12-14. Not shipped yet; covers the LK tasks. Partly reverses the lean mention setup measured in [RS-01](../reviews/RS-01.md): a host can let mentions load chosen connectors.

## Context

People keep work outside the board: Google Docs, Figma files, videos, issues. The board has no way to hold a link, and a URL in a note is plain text. People also want to ask an agent to act on what a link points to, such as "@Claude Code tighten the intro of this doc".

Claude Code mentions run with `--strict-mcp-config --setting-sources project,local`, so they load only the board tools and the project's settings, never the host's personal MCP servers, plugins or claude.ai connectors. That saves about 25k tokens per turn (RS-01), but it also means a mention cannot use the host's Google Drive connector. Agents use the host's login, and anyone with the Share link can mention them ([README](../../README.md#share-the-board)).

## Decision

### Link cards

A **link** is a new object type that holds a URL and a saved preview. People add one by pasting a URL on the canvas, by dropping a link, or with the **Link** tool. A URL typed in a note stays text and becomes clickable.

The **host fetches the preview once**, when the link is added, and saves it with the board: title, site name, description and image, the image as a board asset. A refresh action fetches it again. Guests see the saved preview and never contact the site. A page that needs sign-in, such as a private Google Doc, returns no usable preview: the card shows the site's icon and a type recognized from the URL, such as "Google Doc".

The host never fetches from loopback, link-local or private network addresses, so a pasted link cannot make the host probe its own network. Fetches have a short timeout. A blocked or failed fetch still leaves a card with the URL.

### Live embeds

Links from an allowlist of providers can run live in their card: YouTube, Vimeo, Loom, Figma, Google Docs, Sheets and Slides, Google Maps and Miro. The card shows the saved preview until someone presses **Open live**, which loads the provider's own embed in that viewer's browser, signed in as that viewer. FRAMES never passes one person's access to another. Every other site stays a preview card.

### Agents and links

A mention on a link card includes its URL, title and type in the context ([ADR 0003](0003-agent-context-selection.md) still applies). Agents can create link cards and update their titles. FRAMES never fetches page contents for an agent: the agent uses its own web tools or connectors.

### Agent connectors

Each agent's settings have a general switch for its connectors: **Off** (the default, as lean as today), **All**, or **Choose**, which lists the connectors that agent actually has, each with its own box. A second switch decides whether **guests** may use them: off by default, with **All** or **Choose** in the same way. Requests from the host use the allowed connectors. Requests from guests use only those allowed for guests.

Claude Code lists its connectors with `claude mcp list`. Whether it can load only the chosen claude.ai connectors while staying lean is not yet known. If it cannot, a mention loads all connectors whenever any is allowed, and permits only the allowed ones' tools. A board with connectors off stays as lean as today.

When a request needs a connector that is off, not allowed for that requester, or missing from that agent, the agent says what is missing and who can enable it. It never works around the missing connector.

### Changes outside the board

Agents do not ask for confirmation before changing something outside the board: a confirmation for a large edit would be too much to read. Instead, the agent's reply names every outside change, with a link to what changed, and says nothing about outside changes when there were none. The outside service keeps its own version history. Anything an agent creates outside the board, such as a document or issues, comes back as link cards near the request, credited to it.

## Consequences

- The board can hold and preview links without any viewer visiting the site, and a guest never sees content through someone else's login.
- Hosts choose exactly which connectors mentions may use, and whether guests may trigger them.
- An agent's outside changes cannot be undone from FRAMES; the reply and the service's history are the record.
- Turning connectors on costs tokens on that board, and costs most if selective loading proves impossible.
- Embedding a provider outside the allowlist, fetching previews from private addresses, or confirming outside writes needs a new decision.
