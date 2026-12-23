# ADR 0008 — Link cards, embeds and agent connectors

Status: Accepted by the user, 2026-12-14. Shipped through LK-07 (mentions load the allowed connectors); covers LK-01 to LK-08. Partly supersedes [ADR 0004](0004-agent-tool-contract.md): mentions also load and approve the tools of connectors the host allows. Everything else ADR 0004 approves or denies stands.

## Context

People keep work outside the board: Google Docs, Figma files, videos, issues. The board has no way to hold a link, and a URL in a note is plain text. People also want to ask an agent to act on what a link points to, such as "@Claude Code tighten the intro of this doc".

Claude Code mentions run with `--strict-mcp-config --setting-sources project,local`, so they load only the board tools and the project's settings, never the host's personal MCP servers, plugins or skills, and approve only the board tools ([ADR 0004](0004-agent-tool-contract.md); web search was added later, in LK-21). That saves about 25k tokens per turn (RS-01), but it also means a mention cannot use the host's Google Drive connector. Agents use the host's login, and anyone with the Share link can mention them ([README](../../README.md#share-the-board)).

## Decision

### Link cards

A **link** is a new object type that holds a URL and a saved preview. People add one by pasting a URL on the canvas, by dropping a link, or with the **Link** tool. A URL typed in a note stays text and becomes clickable.

The **host fetches the preview once**, when the link is added, and saves it with the board: title, site name, description and image, the image as a board asset. A refresh action fetches it again. Guests see the saved preview; their browsers don't fetch it. A page that needs sign-in, such as a private Google Doc, returns no usable preview: the card shows the site's icon and a type recognized from the URL, such as "Google Doc".

The host does not fetch a pasted address that is loopback, link-local or private, and fetches have a short timeout. For now, redirects are followed unchecked, and responses have no size or image-type limit. A blocked or failed fetch still leaves a card with the URL.

### Live embeds

Links from an allowlist of providers can run live in their card: YouTube, Vimeo, Loom, Figma, Google Maps and Miro. The card shows the saved preview until someone presses **Open live**, which loads the provider's own embed in that viewer's browser, signed in as that viewer. FRAMES never passes one person's access to another. Every other site stays a preview card.

Whether a card is live belongs to the viewer; its size does not. A live card is one box: the board draws the selection frame, the four corner handles, the rotation handle and the connector handles on the box the card shows, and the card fills it. A live video is 16:9 under its own bar. A live card narrower than 320 (or, for an embed that is not a video, shorter than 200) opens at 500 wide without saving anything. Resizing, by the ordinary corner handles or the arrow keys on them, saves the card's `geometry` as one undoable change, so everyone sees the new size. This replaces the size that each browser used to remember for itself. When the page is not in use, a transparent cover lets the card be dragged from anywhere on it; a click without movement puts the page back in use.

While the board pans or zooms with three or more live views on screen, their pages rest behind the card's saved cover and show again when it stops. They are hidden, never unmounted or moved, because an iframe that is reparented or leaves the screen reloads and loses its page, typed text and focus. For the same reason the board must not use `onlyRenderVisibleElements`. The measurements are in [lk-10.md](measurements/lk-10.md).

Google Docs, Sheets and Slides are not on the list. Their editors are whole applications, not players, so the card of a Google file (a `docs.google.com` address for a document, spreadsheet or presentation) has an **Open** button in the place of Open live. It opens the card's own address in a new tab, with `noopener,noreferrer`, and the card is never a live embed. `docs.google.com` is not in the page's `frame-src`; Google Maps frames only `www.google.com`. A private file still shows its sign-in state. The first release allowed these files live; this supersedes that.

### Agents and links

A mention on a link card includes its URL, title and type in the context ([ADR 0003](0003-agent-context-selection.md) still applies). Agents can create link cards and update their titles; `docs/agent-tools.md` gains the `link` type. FRAMES never fetches page contents for an agent: the agent uses its own web tools or connectors.

### Agent connectors

Each agent's settings have a general switch for its connectors: **Off** (the default, as lean as today), **All**, or **Choose**, which lists the connectors that agent actually has, each with its own box. A second switch decides whether **guests** may use them: off by default, with **All** or **Choose** in the same way, offering only connectors the general switch allows. Requests from the host use the allowed connectors. Requests from guests use only those allowed for guests. A mention adds the tools of the connectors it may use to the approved tools and leaves every other connector's tools unapproved.

Claude Code lists its connectors with `claude mcp list`. Whether it can load only the chosen claude.ai connectors while staying lean is not yet known; LK-01 finds out. If it cannot, a mention loads all connectors whenever any is allowed, and permits only the allowed ones' tools. A board with connectors off stays as lean as today.

When a request needs a connector that is off, not allowed for that requester, or missing from that agent, the agent says what is missing and who can enable it. It never works around the missing connector.

### Changes outside the board

Agents do not ask for confirmation before changing something outside the board: a confirmation for a large edit would be too much to read. Instead, the agent's reply names every outside change, with a link to what changed, and says nothing about outside changes when there were none. The outside service keeps its own version history. Anything an agent creates outside the board, such as a document or issues, comes back as link cards near the request, credited to it.

## Consequences

- The board can hold and preview links without any viewer's browser fetching them. Previews and live embeds never show a guest content through someone else's login.
- A guest allowed a connector acts through the host's account.
- Hosts choose exactly which connectors mentions may use, and whether guests may trigger them.
- An agent's outside changes cannot be undone from FRAMES; the reply and the service's history are the record.
- Turning connectors on costs tokens on that board, and costs most if selective loading proves impossible.
- When this ships, the mention flags in `docs/agent-tools.md` and the guest warning in the README change.
- Embedding a provider outside the allowlist, fetching previews from private addresses, adding redirect, size or type checks, or confirming outside writes needs a new decision.
