# FRAMES

<img src="docs/brand/frames-logo.png" alt="FRAMES Overlapping Sections logo" width="360">

A project-local whiteboard for Windows. Notes, text and shapes are saved with the project in `.frames/board.json`.

## Set up

Install **Node.js 24 LTS or newer** with npm. Then, in the FRAMES Git checkout:

```powershell
npm ci
npm run build
npm install --global .
```

Open a new terminal if the `frames` command is not on your PATH yet. The source checkout also includes `frames.cmd`, which works without global installation.

## Open a project board

Run this inside any existing project folder:

```powershell
frames
```

The local server starts and opens the board in your default browser. Run it again to reopen the same board. While the original host is running, another invocation opens that host instead of starting a second writer.

From a source checkout without global installation:

```powershell
& "C:\path\to\FRAMES\frames.cmd"
```

Run that command with your terminal's current directory set to the project you want to use. An explicit project path also works:

```powershell
frames "C:\Projects\My project"
```

The terminal prints the local URL. Keep that terminal running; **Ctrl+C** stops the host. A free local port is chosen automatically. `frames --port 5300` requests a fixed port, and `frames --no-open` starts without opening a browser.

## Share the board

On the host PC, install Tailscale, sign in, and run `tailscale funnel 3000` once. Follow its setup link to enable HTTPS and Funnel, then press Ctrl+C. See [Tailscale Funnel setup](https://tailscale.com/kb/1223/funnel).

Normal `frames` startup prints a `Share https://...` link. Copy it to teammates; they open it in a browser without installing Tailscale or signing in. Keep the terminal and PC running. Stopping FRAMES removes its Funnel route, including after forced host termination. If Funnel disconnects, FRAMES retries automatically and prints the restored link. Restarting uses the same public address when its port is available, and open browsers reconnect automatically.

FRAMES chooses an unused Funnel port (443, 8443, then 10000) and leaves other services alone. If sharing cannot start, the terminal reports the prerequisite and the board stays available locally. `frames --local` skips sharing. Run it again to reopen an existing host and print its current sharing link.

The link grants access to the board and attached files, with no project directory browser. Only share boards whose content may be public.

With an agent enabled, a guest with the link can also start agent runs on your PC:

- **A guest can** mention an enabled agent in a discussion. It runs in your project, with your login and usage, and replies on the board. It can use the board tools and whatever its own settings already allow without asking, but it cannot search the web, open a page, run a command or change your files. It can still read your project files (Claude Code), which it may quote or attach where guests see them.
- **A guest cannot** call the agent tools or connect `frames mcp` through the link, start an agent you did not enable, or approve a permission request. A step that needs approval fails.
- **A guest can use the web only if you allow it.** Each agent's **Web for guests** switch in the host menu is off by default. With it on, a guest's request can search the web, open pages, and run the commands and edit the files your settings allow, so it, or a page it reads, could try to send project content to an outside site. With it off, the agent says why it cannot. Codex reads files only by running commands, so with the switch off it cannot read your project for a guest; its patch tool still opens Windows network paths (`\\server\share`), which can tell that server something.
- **A guest can use connectors only if you allow it.** Each agent's **Guests** switch in the host menu is off by default. With it on, a guest's request acts through your account on the connectors you ticked, such as Google Docs, with no confirmation; the agent's reply links every outside change. With it off, the agent says what is missing and that you can enable it.

Enable an agent on a shared board only if you trust everyone who has the link, or add `--local` to skip sharing.

## Use the board

- Drag empty canvas in **Select** (V) to box-select objects. Switch to **Hand** (H) to pan with a drag, or hold Space to pan temporarily.
- **Note** (N) creates a note at the canvas center. With **Text** (T), drag out a box and type. With a keyboard, use the arrow keys to size the box and Enter to place it. Use the side panel to format the next box or a selected text box. **Shape** (R) opens a grid of 13 shapes. Start typing directly in the new object. **Section** (S) creates a section or wraps the selected objects. **File** (F) adds images, Markdown, and HTML. You can also drop or paste files. Markdown shows named images uploaded with it. HTML shows a static preview with embedded styles. Drag its file name to move it. Right-click an image, a Markdown document, or an HTML file name to **Download** the file.
- Select **Run** on an HTML card to interact with its embedded app. **Stop** returns to the preview. Running requires a browser that enforces Connection Allowlist, such as a current version of Edge or Chrome. Apps can use embedded resources offline. Each card gets up to 48 KiB of app state for the current browser profile. The host stores it under `.frames/app-storage`, and the board cookie restores access after a restart. Everyone running a card also shares one live store (up to 64 KiB) that joined collaborators write and guests who have not joined only read; it lives in `.frames/shared-state` beside the board.
- **Ctrl+C** and **Ctrl+V** copy and paste the selected objects, with everything inside them and the connectors between them. **Ctrl+D** duplicates them. A copied image pastes as the same image; a picture copied in another app pastes as a new image.
- Double-click a note, shape or text, or a section title, to type in it. Selecting a focused object and pressing Enter does the same. Escape or clicking away ends typing.
- Press anywhere on an object and drag to move it. Select it to show corner resize controls and the rotation handle. Rotated resizing keeps the opposite corner fixed. Hold Shift while rotating to snap to 15 degrees.
- Right-click an object or a selection for **Bring to front**, **Bring forward**, **Send backward**, **Send to back**, **Copy**, **Paste**, **Duplicate**, **Group** / **Ungroup**, colour and **Delete**. Its creator and last editor show at the bottom. Right-click a connector for its arrow ends, colour, label and **Delete**. On a focused object, Shift+F10 or the menu key opens the same menu.
- A table shape has a cell grid: double-click a cell to type, Tab moves to the next one. Right-click a cell to insert or delete rows and columns. The table is saved as a Markdown table in the shape's text.
- **Fit board** includes the visual bounds of rotated objects. Zoom controls and canvas panning keep large layouts reachable.
- Changes save automatically after editing pauses or a gesture ends. **Ctrl+S** saves them immediately. The top bar shows **Not saved** only when a save fails. Failed saves retain the local edits; use **Retry**. Closing with unconfirmed changes triggers the browser's native warning.
- Select your avatar at the top right to change your name and icon. The host also chooses agents there.
- **Link** (L) takes a web address and adds a link card at the center of the view. You can also paste an address on the canvas or drop one on it. The host fetches the page once, when the link is added, and saves its title, site, description, picture and icon with the board, so guests see the card without their browsers fetching anything. A page that needs sign-in shows its kind, such as **Google Doc**, with a lock. A page that cannot be read shows its host and address. The host never fetches loopback, link-local or private-network addresses, and gives up after a few seconds. Right-click a link card to **Refresh** the preview or **Open link**.
- Press **?** to list every keyboard shortcut.
- Whoever opens the local address is the **Host**, with or without a cookie, including after a restart and in a second browser on the host PC.
- A guest opens the **Share** link and picks a name and icon in the join menu. The menu stays until the board accepts the name, which must be free (case and Unicode form ignored). Until then a guest can't edit. A guest whose browser blocks cookies sees "Enable cookies to open this board."
- The board cookie remembers a guest: returning skips the menu. After clearing cookies, join again with a free name.
- Agents join under their own name, shown as "Name (agent)" or "Name (agent 2)" when taken.
- Pack icons belong to one person; uploaded images may repeat.
- An object's right-click menu shows its creator and last editor.
- If the host becomes unreachable, **Disconnected** appears in the top bar. Keep the tab open to retain local edits. When the host returns at the same URL, FRAMES retries pending saves and catches up with the board. Use the same `frames --port <number>` across restarts to keep that URL. An edit to a field that changed in the meantime remains a local draft until you reload the saved board.

Starting after a stop reads the same project file and preserves content, object identities, layout, rotation, layers, attribution, timestamps and unfamiliar extension metadata. A corrupt or unsupported saved file stops startup with an actionable error instead of creating an empty replacement.

The board listens on localhost and is shared through Tailscale Funnel while FRAMES runs. Anyone with its public link can participate, including [mentioning enabled agents](#share-the-board). Calling the agent tools directly works only on the local address. The project folder determines board storage. With the board open, start `frames mcp` from that folder to connect an MCP client under its existing runtime permissions. See the [agent tool reference](docs/agent-tools.md) for configuration.

In a trusted project, run `frames` and turn agents on in the **Agents** step of your join menu, where you also choose their names and models. Reopen it any time from your icon in the top bar; changes apply without a restart. Collaborators then type `@Claude Code` or `@Codex` (or the names you chose) in a discussion, and the agent answers there and puts its work on the board, using the host's existing login. To ask about part of the board, press the circle button beside **@** and drag a loop around it. See [mentioning agents](docs/agent-tools.md#mentioning-agents) and the Windows setup for [Claude Code](docs/agent-tools.md#claude-code-on-windows) and [Codex](docs/agent-tools.md#codex-on-windows).

## Storage and decisions

- [Versioned working document](docs/board-format.md)
- [Portable `.frames` archive](docs/archive-format.md): `frames export` and `frames import` move a board to another project folder
- [Production canvas, history and startup decision](docs/adr/0002-production-board-and-startup.md)
- [F04 delivery and verification](docs/planning/frames-v1/F04-production-board.md)
- [Product requirements](docs/PRD.md)

The disposable [canvas proofs](proofs/canvas/README.md) remain separate from the production source. They demonstrated the rendering/fidelity and collaboration/selective-undo approach used to choose the production boundaries. Future collaboration and agent features extend the same semantic board, rather than persisting canvas-library state.

## Verify and distribute

```powershell
npm run test:all
```

This builds the application, runs domain/storage/editor/Windows-launcher tests and drives the running product in Microsoft Edge. Browser tests create projects under `.scratch/product-tests`, use automatically assigned ports and stop their own hosts. They cover object editing and geometry, metadata preservation, real process restart, two-browser convergence, participant attribution, reconnect and conflicting drafts. They save desktop and mobile screenshots and a saved board under `test-results/`.

On Windows, the launcher tests run the repository's `frames.cmd` and verify object attribution and timestamps through the host across a restart. The default-browser check runs only with `FRAMES_TEST_BROWSER=1`, because it opens your own browser profile. It needs an interactive Windows desktop and a browser that exposes its tabs through Windows UI Automation, such as Chrome or Edge. It opens and closes the tab for its temporary board.

```powershell
npm pack
```

This builds a source distribution with the CLI, complete production client/server/domain source, build scripts, compiled server JavaScript, bundled client, schema documentation, MIT license and original upstream notices. Installed packages run JavaScript; TypeScript and source maps remain available for development. The distribution excludes project boards, host locks, temporary test projects and the disposable proof implementation. Install the resulting local `.tgz` with `npm install --global <file>`; no registry publishing is needed. To rebuild an unpacked npm package, first run `npm install --include=dev` (npm omits the Git checkout's lockfile), then `npm run build`.

FRAMES code is [MIT licensed](LICENSE). Bundled third-party code retains its [original notices](THIRD_PARTY_NOTICES.txt), also included in the built client. The initial foundation is the public MIT-licensed React Flow core; no production license key or hosted canvas service is required.
