# ADR 0011 — The host opens a private browser link

Status: Accepted for LK-23.

FRAMES used the local address to identify the Host. Agents run on the same PC and could reach that address with ordinary HTTP clients. A Share-link guest could also ask Codex to use a Windows network path through its patch tool, even with web access off. The [LK-22 measurements](../measurements/lk-22.md) describe both limits.

Each start creates a random host credential in memory. The launching terminal prints a private link with the credential in its fragment. Open that link to manage the board. The browser removes the fragment and keeps the credential in memory in a shared worker, so a reload can keep access without saving the credential in browser storage. After a server restart, open the fresh link. The ordinary browser launcher gets the bare address so the private link stays out of browser command lines. The project lock and the Share link carry their respective public addresses.

The browser sends the credential in a request header. The server checks the exact loopback Host, respects the request Origin and refuses host privileges on forwarded requests. The regular browser cookie identifies Share-link participants. For an HTML card frame or a board download, an authenticated page can get a short-lived read pass bound to the path and its browser cookie. These navigations carry no general host credential.

The existing per-start MCP credential still grants agent tools and attribution. Direct task dispatch takes both credentials, since it accepts a caller-supplied payload for a saved message. Saving an authenticated browser mention dispatches the saved request as before. The host can use Codex. A guest request for Codex receives a short refusal before the adapter starts. This also applies to handoffs and debate turns started for guests.

The HTTP boundary covers local requests, guests and other web origins. The host terminal and browser profile remain trusted on the host PC. OS-level access to those processes or their session data is outside that boundary.
