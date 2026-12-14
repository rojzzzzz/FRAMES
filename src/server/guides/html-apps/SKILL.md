---
name: html-apps
description: Use when building an interactive HTML app on the board.
---

# HTML apps

Send a self-contained HTML page inline. Never write project or scratch files to create or change a board app.

1. Build HTML with embedded CSS and JavaScript. Put the initial interface in the HTML so the static preview is useful before Run.
2. `attach_asset` with `name: "timer.html"`, the full source as `text`, no `path`, and your `taskId` and latest `basedOn`. The extension decides the type. Set `width` and `height` to fit the app; a new document defaults to 560 × 720 board units. Width accepts 64–8192 and height 48–8192. The frame fills the card below its title bar; use responsive CSS and allow scrolling.
3. Save the returned `objectId` and `revision`. For changes, use `edit_document` with that ID, `basedOn` and small, unique `{ old, new }` pairs. Use its revision for the next write. Follow the `large-documents` guide to find a part.
4. Before saying it is done, `view_object` with `id: objectId` and inspect the image for missing content or clipping. It shows the static preview and does not run JavaScript. Fix what you see; never claim a live interaction check from this image. Only Run, chosen by a collaborator, runs the app.

## Runtime and limits

- Cards open as static previews with scripts blocked. Run starts the app; Stop returns to the preview. Unsupported browsers show an update message.
- The running iframe has an opaque origin and allows scripts and forms, but no form submissions. It cannot read the board, host files, cookies or other cards. Network requests, WebRTC and workers are blocked. Embed dependencies; no CDN scripts, remote fonts or API calls. Inline scripts/styles and data/blob resources work in Run. Previews keep inline styles and data images.
- `localStorage` is provided per participant, card and source version. It survives reloads and host restarts but is not shared or in history; use `shared` for anything others should see. Editing the source changes the storage scope. The JSON-encoded key/value entries may use at most 48 KiB (49,152 UTF-8 bytes); exceeding it throws `QuotaExceededError`. Do not rely on other browser storage.
- `shared` is one live store for everyone running the card; it survives source edits. `shared.get(key)` reads a key; `shared.get()` returns `{ keys, owned }`, where `owned` maps participant IDs to the value each set. `shared.set(key, value)` and `shared.mine.set(value)` return promises; the last write wins, and `mine` writes only your own value. `shared.onChange(listener)` gets `{ keys, owned }` after each change. `shared.me` is `{ id, name, icon }`, or `null` for a guest who has not joined, whose writes reject; `shared.people` maps IDs to `{ name, icon }`. Values are JSON: 64 KiB per card, 10 writes a second per participant; a write past either rejects with the reason.
- Inline `text` is limited to 1,000,000 UTF-16 code units; the whole tool request must fit 2,000,000 bytes of JSON. Assets are limited to 25,000,000 bytes. Escaping and non-ASCII text add bytes.
- For pictures, follow the `images` guide: attach the image to the document, then reference its name in the HTML. Downloads keep the original source.

## Group polls and games

Games celebrate their winners: call `frames.celebrate()` from only the action that decides the winner, after its shared write succeeds. Never fire effects from shared.onChange, redraws or page load. `frames.rain()` sends a hug. Effects name the person and card for everyone, save nothing, and share one 10-second board limit; the host drops card repeats. Guests who have not joined cannot trigger them.

Build them on `shared`. Votes and scores show only after Run, so put the question and options in the static preview, with a prompt such as "Run to vote". Render the options from the HTML, not the store, and redraw from `shared.onChange`.

- Poll: one vote in each participant's own value. Vote with `shared.mine.set(option)`; count with `Object.values(shared.get().owned)`; name voters with `shared.people[id].name`.
- Decision wheel: the person who spins picks once and writes it for everyone: `shared.set('spin', { by: shared.me?.name, pick })`. Every copy animates to `keys.spin.pick`.
- Scoreboard: each player's score is their own value, `shared.mine.set(score)`; sort `Object.entries(owned)`. Concurrent writes to one key lose all but the last, so never keep a score in a shared key.
- Agents read the result with `read_objects`: the card's `shared` with `keys` and `owned` lists each voter's `name` and `value`. Agents never write the store.

```html
<ul id="list"><li><button value="Atlas">Atlas</button> <output></output></li><li><button value="Beacon">Beacon</button> <output></output></li></ul>
<script>
  const draw = ({ owned }) => {
    const votes = Object.values(owned);
    for (const li of list.children) li.querySelector('output').value = votes.filter(v => v === li.querySelector('button').value).length;
  };
  shared.onChange(draw); draw(shared.get());
  for (const b of list.querySelectorAll('button')) b.onclick = () => shared.mine.set(b.value);
</script>
```

## Style and starter

Use DESIGN.md's FRAMES tokens; the frame does not inherit board CSS. Segoe UI for controls, Consolas for technical values; flat surfaces, solid borders, 6 px control corners and 4/8/12/16/24/32/48 px spacing. Mint #88F4B3 with dark ink for primary actions; lilac for accents. Provide keyboard focus, readable contrast and light/dark colors. Cut taglines, helper text and secondary labels.

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Timer</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 24px; font: 14px/20px "Segoe UI", sans-serif;
    color: light-dark(#16171A, #F4F3F7); background: light-dark(#FFFFFF, #22242B); }
  main { display: grid; gap: 16px; }
  output { font: 32px/48px Consolas, monospace; }
  button { min-height: 44px; padding: 8px 16px; border: 1px solid #0A0A0A;
    border-radius: 6px; background: #88F4B3; color: #0A0A0A; font: inherit; }
  button:focus-visible { outline: 2px solid light-dark(#5233AA, #C4B5FF); outline-offset: 3px; }
</style>
<main><output id="time" aria-label="Seconds remaining">60</output><button id="start">Start</button></main>
<script>
  const time = document.getElementById('time');
  const start = document.getElementById('start');
  start.onclick = () => {
    start.disabled = true;
    const end = Date.now() + 60000;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      time.value = String(left);
      if (!left) { clearInterval(timer); start.disabled = false; }
    }, 200);
  };
</script>
</html>
```
