import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';
import { findDocsImages } from './docs-images';

test('flags every image format under docs/, at any depth and in any case', () => {
  const images = ['docs/a.png', 'docs/evidence/F04/b.jpg', 'docs/validation/c.JPEG', 'docs/reviews/x/runs/d.webp', 'docs/testing/e.GIF', 'docs/brand/other-logo.png'];
  expect(findDocsImages(images)).toEqual(images);
});

test('leaves the logo, images outside docs/ and text files alone', () => {
  expect(findDocsImages([
    'docs/brand/frames-logo.png', 'src/client/assets/participant-icons/stamps/star.png', 'public/icon.png', 'scripts/fixtures/heart.png',
    'docs/validation/ix-13/preview.html', 'docs/validation/ix-13.md', 'docs/notes-about.png.md',
  ])).toEqual([]);
});

// Untracked files count too, so a new screenshot fails before it is committed.
test('the repository has no image under docs/', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0');
  expect(files.length).toBeGreaterThan(100);
  expect(findDocsImages(files), 'Keep screenshots out of the repository (AGENTS.md).').toEqual([]);
});
