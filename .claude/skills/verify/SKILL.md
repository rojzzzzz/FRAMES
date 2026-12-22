---
name: verify
description: Verify a FRAMES change in the running app, headless, on a throwaway board. Use after changing what the app does or shows, and before labelling a claim "live".
---

# Verify in the running app

1. **Build.** Run `npm ci` in a fresh checkout, then `npm run build`. The app runs from `dist`, so build again after every edit to `src`.
2. **Write a scenario** in `.scratch/` (ignored by git). It uses the changed part the way a person would, then tries something the change must refuse or leave alone. Throw when either goes wrong.

   ```js
   // .scratch/note.mjs
   export default async ({ page, send, shot }) => {
     await page.getByRole('button', { name: 'Note', exact: true }).click();
     await page.keyboard.type('Ship on Friday');
     await page.keyboard.press('Escape');
     await page.getByText('Ship on Friday').first().waitFor();

     const refused = await send({ type: 'nope' });
     if (refused.status !== 400) throw new Error(`Expected 400, got ${refused.status}`);
     await shot('.scratch/note.png');
   };
   ```

   `page` is a Playwright page on the open board, signed in as the Host. `send(...commands)` posts board commands and returns `{ status, body }`, which is also the quick way to seed objects; `docs/board-format.md` describes them.
3. **Run it:** `npm run verify:board -- .scratch/note.mjs`. It starts a local board in a temporary folder, opens it in headless Edge, and stops and deletes everything afterwards. A thrown error, a page error or 60 seconds without finishing fails it. Done when it prints `PASS`, every `CONSOLE ERROR` line is one your refused step caused, and you have opened the screenshot and seen the change in it.
4. **Report** the output and the screenshot under **live**. `kanvas.py attach` puts the screenshot on the task.

## What the board run leaves out

- **Agents.** `npm run test:live -- claude` (or `codex`) runs the real, signed-in CLI and spends the human's usage, so run only the agent you changed. Its log is `.scratch/live/test-live.log`.
- **The Share link and guests.** The run is local and you are the Host. Label these **not verified** and say how to check them with a second browser on the Share link.
- **Existing browser flows.** `npx playwright test tests/browser/<name>.spec.ts` runs the specs for the area you changed.
