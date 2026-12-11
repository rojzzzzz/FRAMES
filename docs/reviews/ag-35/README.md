# AG-35 live check

- **live**: Signed-in Codex generated a PNG in its native per-thread folder. That mention ended with `runtime_error` before attachment ([first run](live-generation.json)).
- **live**: After restarting the host on the same temporary board, a second Codex mention attached that PNG with `attach_asset` (HTTP 200) and read back the image card. The saved board association matches the board ID, and the generated file's SHA-256 matches the attached asset ID ([run records and image evidence](live.json)).
- **not verified**: Generation and attachment in one uninterrupted mention; the first run failed after writing the image. To check, mention @Codex on a board and request a new image card in one turn.
- **not verified**: Browser rendering. The focused Playwright image test could not launch Edge: `DevTools remote debugging requires a non-default data directory`. Rerun `npx playwright test tests/browser/agent-images.spec.ts` on a host where Edge automation launches.
