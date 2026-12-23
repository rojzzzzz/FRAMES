import { expect, test } from './fixtures';
import { boardWithProviders, link, open } from './live-embed';

test('a live frame has nothing around it that headed browsers lose its clicks to: no clip, no transform, no stacking context, and it sits above its own handles', async ({ page }) => {
  const board = await boardWithProviders(page);
  try {
    await open(page, 'film'); await open(page, 'tube');
    const problems = await page.evaluate(() => {
      const found: string[] = [];
      for (const frame of document.querySelectorAll<HTMLElement>('.link-live-embed iframe')) {
        const name = frame.title;
        const own = getComputedStyle(frame);
        if (own.borderRadius !== '0px' || own.clipPath !== 'none' || own.transform !== 'none' || own.maskImage !== 'none') found.push(`${name}: the frame is rounded, clipped or transformed`);
        if (Number(own.zIndex) !== Number(own.getPropertyValue('--layer')) + 1) found.push(`${name}: the frame is not one layer above its card (z-index ${own.zIndex}, layer ${own.getPropertyValue('--layer')})`);
        for (let element = frame.parentElement; element && !element.classList.contains('react-flow__nodes'); element = element.parentElement) {
          const style = getComputedStyle(element), label = `${name}: ${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]}`;
          if (style.transform !== 'none') found.push(`${label} has a transform`);
          if (style.overflow !== 'visible' && style.borderRadius !== '0px') found.push(`${label} clips with rounded corners`);
          if (style.clipPath !== 'none' || style.maskImage !== 'none' || style.filter !== 'none' || style.opacity !== '1' || style.willChange !== 'auto' || style.isolation !== 'auto' || style.contain !== 'none') found.push(`${label} clips, masks or composites its content`);
          if (style.zIndex !== 'auto') found.push(`${label} makes a stacking context (z-index ${style.zIndex})`);
        }
      }
      return found;
    });
    expect(problems).toEqual([]);
  } finally { await board.finish(); }
});

test('a card stacked in front of a live card still covers it, and one stacked behind it still lies under it', async ({ page }) => {
  const note = (id: string, x: number) => ({ type: 'create', object: { id, type: 'note', content: { text: id }, geometry: { x, y: 200, width: 160, height: 120, rotation: 0 }, style: { fill: '#fff3a3', stroke: 'transparent', color: '#16171a' } } });
  // The board order is film, front, tube, back: the front note is over the Vimeo card and the back one under the YouTube card, both over the middle of their video.
  const board = await boardWithProviders(page, [link('film', 'https://vimeo.com/76979871', 100), note('front', 180), link('tube', 'https://youtu.be/Z2d9kRYwPqQ', 600), note('back', 680)]);
  try {
    await open(page, 'film'); await open(page, 'tube');
    const reached = await page.evaluate(() => {
      const at = (id: string) => { const box = document.querySelector(`.react-flow__node[data-id="${id}"] .link-live-embed iframe`)!.getBoundingClientRect(); return document.elementFromPoint(box.left + box.width * .3, box.top + box.height * .35); };
      return { film: at('film')?.closest('.react-flow__node')?.getAttribute('data-id'), tube: at('tube')?.closest('.react-flow__node')?.getAttribute('data-id') };
    });
    expect(reached).toEqual({ film: 'front', tube: 'tube' });
  } finally { await board.finish(); }
});
