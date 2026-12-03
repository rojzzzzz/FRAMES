# F07: public board sharing

`frames` starts a foreground Tailscale Funnel route to the loopback HTTP host and prints its HTTPS URL. `--local` skips it. Host prerequisites and failures leave a usable local board with an actionable terminal result. One-time setup is in README.md.

The host accepts its exact configured public hostname and checks writes against that HTTPS origin. Public agent endpoints are refused even with an agent secret. Static files remain rooted at the built client directory; only registered board assets can be downloaded. The project directory is never mounted.

Collaboration uses bounded HTTP polling (750 ms between polls, 3 second request timeout), rather than a long-lived connection. The existing disconnected state and pending-save recovery apply unchanged over HTTPS. An IPC-bound worker removes the foreground route even after forced host termination; a live lifecycle test verifies this. Funnel exits are reported and retried automatically. Stopping the host removes its foreground Funnel route; restarting can use the same public origin even with a new loopback port.

Verification: unit startup and HTTP integration tests, the browser suite, and an opt-in live test (`$env:FRAMES_TEST_FUNNEL='1'; npx playwright test tests/browser/funnel.spec.ts`). The live test resolves the hostname through public DNS over HTTPS and maps Edge to the public IP, bypassing tailnet MagicDNS. It creates a note without sign-in, observes local convergence, polls for one minute, checks private routes are refused, stops the service, observes Disconnected, restarts and observes recovery without reloading.

Physical sleep/network disconnection is represented by stopping the service in automation; no separate device or physical sleep cycle was exercised.
