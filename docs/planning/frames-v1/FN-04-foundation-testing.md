# FN-04 Foundation testing

Verified on Windows 11 (build 26200) with Node.js 24.20.0 and Microsoft Edge 158.0.4370.45. The test worktree started at `5b09b9d` with Git's Windows line-ending conversion enabled.

| Check | Result |
| --- | --- |
| Production `npm run test:all` | TypeScript and build passed. 29 Vitest tests and 5 Edge end-to-end tests passed. |
| Canvas proof `npm test` | 17 document, collaboration and HTTP tests passed. |
| Canvas proof `npm run test:browser` | TypeScript and build passed. 4 Edge end-to-end tests passed. |
| Installed package | Installed the built tarball into an isolated prefix. The installed CLI saved a note and served the identical board after restart. The tarball included the MIT license and upstream notices. |
| Windows asset checkout | The canvas proof's original SVG matched its Git blob byte for byte. |
| Decision records | The three foundation ADRs record the accepted decisions. The Q13 and F16 issues link to ADR 0003. [History ADR](../../adr/0001-authoritative-board-history.md), [startup ADR](../../adr/0002-production-board-and-startup.md), [context ADR](../../adr/0003-agent-context-selection.md), [Q13 issue](https://github.com/rojzzzzz/FRAMES/issues/3), [F16 issue](https://github.com/rojzzzzz/FRAMES/issues/16) |

Production checks covered the real `frames.cmd` launch, Windows default-browser opening, attribution and timestamps after restart, board editing and geometry, failed and rejected saves, stale locks, simultaneous startup, minimum object dimensions, malformed page addresses and the exact HTTP save-size limit. The canvas proof covered Markdown and asset round trips, stale edits, selective undo and two-browser convergence after reopen.

Vite reported dependency directive warnings in both builds and a chunk-size warning for the canvas proof. Both builds completed. No behavior changes or new regression tests were needed.
