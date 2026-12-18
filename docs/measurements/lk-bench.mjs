// Helpers shared by lk-08.mjs and lk-10.mjs: the wheel-driven pan and zoom samplers and the browser's private bytes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

/** Frames per second of the board while wheel input pans it, one wheel event per animation frame. */
export async function pan(page, ms = 2000) { return drive(page, ms, count => ({ deltaX: count % 40 < 20 ? 4 : -4 })); }
/** The same, zooming in and out around the middle of the board with ctrl + wheel. */
export async function zoom(page, ms = 2000) { return drive(page, ms, count => ({ ctrlKey: true, deltaY: count % 60 < 30 ? -6 : 6, clientX: 700, clientY: 450 })); }

async function drive(page, ms, wheel) {
  return page.evaluate(async ([ms, source]) => {
    const wheel = new Function('return ' + source)();
    const pane = document.querySelector('.react-flow__pane');
    const view = document.querySelector('.react-flow__viewport');
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const start = await frame(), initial = view.style.transform;
    let now = start, count = 0, moved = false;
    while (now - start < ms) {
      pane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...wheel(count) }));
      now = await frame();
      moved ||= initial !== view.style.transform;
      count++;
    }
    if (!moved) throw Error('Canvas did not move');
    return Math.round(10000 * count / (now - start)) / 10;
  }, [ms, wheel.toString()]);
}

// Include cross-origin frames and compositor memory in the isolated browser's private bytes.
export async function privateBytes(browser) {
  if (process.platform !== 'win32') return undefined;
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  await session.detach();
  const ids = processInfo.map(p => p.id);
  assert(ids.every(Number.isSafeInteger));
  const total = Number(execFileSync('powershell.exe', ['-NoProfile', '-Command',
    `(Get-Process -Id ${ids.join(',')} -ErrorAction Stop | Measure-Object PrivateMemorySize64 -Sum).Sum`], { windowsHide: true }));
  assert(total > 0);
  return total;
}
