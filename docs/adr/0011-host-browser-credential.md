# ADR 0011 — The host opens the board with a one-time link

Status: Accepted for LK-23.

FRAMES used the local address to identify the Host. Agents run on the same PC and could reach that address with ordinary HTTP clients. A Share-link guest could also ask Codex to use a Windows network path through its patch tool, even with web access off. The [LK-22 measurements](../measurements/lk-22.md) describe both limits.

## The credential and the link

Each start creates a random host credential in memory. It is sent only in a request header and is never part of an address. A **host link** carries a different random code in its fragment. The page trades the code for the credential (`POST /api/host-session`), and the code stops working.

The code has to be one-time because an address does not stay private. The browser writes the address it was opened with, fragment included, to its history database on disk, where any command running as the same user can read it, and `history.replaceState` does not remove it. The launcher's command line keeps it too.

- `frames` opens the browser with a link, so the host's everyday flow has no extra step. That link also expires after 2 minutes, so one the page never traded does not wait in the history.
- With `--no-open`, or when no browser was opened, the printed line is the link.
- Pressing Enter in the terminal prints a new one, for a restarted browser or a second one. Running `frames` again cannot: whatever a second launcher could read to authenticate, an agent could read too.

The browser keeps the credential in memory in a shared worker, so reloads and other tabs of the same browser keep access without saving it in browser storage. The browser ends that worker some time after the last board tab closes (in Edge, access was still there after 100 seconds and gone after 6 minutes), and the host then needs a new link. Saving the credential instead would put it on disk, where an agent can read it. The ordinary browser cookie identifies Share-link participants and grants no host access. A browser cookie on `127.0.0.1` can be set by any local server, on any port, so the Host adopts only participants that were on the board before the local address began to act as Host.

## Requests

The server checks the exact loopback Host, respects the request Origin and refuses host privileges on forwarded requests. For an HTML card frame or a board download, which cannot send a header, an authenticated page can get a short-lived read pass bound to the path and its browser cookie.

The existing per-start MCP credential still grants agent tools and attribution. Direct task dispatch takes both credentials, since it accepts a caller-supplied payload for a saved message. Saving an authenticated browser mention dispatches the saved request as before.

## Codex

The host can use Codex. A guest request for Codex receives a short refusal before the adapter starts, because no Codex setting turns off the patch tool that opens network paths. This also applies to handoffs and debate turns started for guests.

## What this does not cover

The boundary covers HTTP calls to the local address. It does not cover software that attacks the host's own processes:

- A command already running while `frames` opens the browser could read the link from the process list and trade it first. The host's page would then ask for a new link instead of opening.
- A program running as the same user can read another process's memory, the running host's included.
- A link printed but not yet opened works for whoever reads the terminal, including a terminal that saves its output to disk.
- A command that can write to the project can still edit `.frames` directly. This change is about the local address.
