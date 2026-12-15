import { expect, it } from 'vitest';
import { EMBED_ORIGINS, linkEmbedUrl, linkOpenUrl } from '../src/domain/link-embed';

it.each([
  ['http://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
  ['https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'https://www.youtube.com/embed/dQw4w9WgXcQ?start=42'],
  ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
  ['https://youtu.be/dQw4w9WgXcQ?t=90', 'https://www.youtube.com/embed/dQw4w9WgXcQ?start=90'],
  ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
  ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
  ['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'],
  ['https://vimeo.com/76979871/a1b2c3d4e5', 'https://player.vimeo.com/video/76979871?h=a1b2c3d4e5'],
  ['https://player.vimeo.com/video/76979871', 'https://player.vimeo.com/video/76979871'],
  ['https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184', 'https://www.loom.com/embed/0281766fa2d04bb788eaf19e65135184'],
  ['https://www.figma.com/design/abc123/Onboarding?node-id=1-2', 'https://embed.figma.com/design/abc123/Onboarding?node-id=1-2&embed-host=frames'],
  ['https://figma.com/board/abc123/Retro', 'https://embed.figma.com/board/abc123/Retro?embed-host=frames'],
  ['https://www.google.com/maps/place/Eiffel+Tower/@48.8584,2.2945,17z', 'https://www.google.com/maps?q=Eiffel+Tower&output=embed'],
  ['https://www.google.com/maps/@48.8584,2.2945,15z', 'https://www.google.com/maps?q=48.8584%2C2.2945&z=15&output=embed'],
  ['https://maps.google.com/?q=Paris', 'https://www.google.com/maps?q=Paris&output=embed'],
  ['https://miro.com/app/board/uXjVOabc123=/?share_link_id=1', 'https://miro.com/app/live-embed/uXjVOabc123=/'],
])('opens %s live as %s', (address, embed) => {
  expect(linkEmbedUrl(address)).toBe(embed);
});

it.each([
  'https://example.com/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com/',
  'https://www.youtube.com/@channel',
  'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com/watch?v=not%20an%20id',
  'https://vimeo.com/channels/staffpicks',
  'https://docs.google.com/forms/d/1Qx/edit',
  'https://docs.google.com/document/d/1Qx_a-9/edit?usp=sharing',
  'https://docs.google.com/spreadsheets/d/1Qx/edit#gid=12',
  'https://docs.google.com/presentation/d/1Qx/edit#slide=id.p',
  'https://drive.google.com/file/d/1Qx/view',
  'https://www.notion.so/Roadmap-123',
  'https://maps.app.goo.gl/abc',
  'https://miro.com/pricing/',
  'https://www.youtube.com/playlist?list=PL1',
  'not a link',
  'https://www.google.com/maps/place/100%/x',
  'https://www.google.com/mapsfoo?q=a',
  'https://vimeo.com.evil.example/76979871',
  'https://www.loom.com.evil.example/share/0281766fa2d04bb788eaf19e65135184',
  'https://www.figma.com.evil.example/design/abc123/Onboarding',
  'https://miro.com.evil.example/app/board/uXjVOabc123=/',
  'https://docs.google.com.evil.example/document/d/1Qx/edit',
  'https://www.google.com.evil.example/maps?q=Paris',
  'https://evil.example/https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://user:pw@www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
  'ftp://www.youtube.com/watch?v=dQw4w9WgXcQ',
])('keeps %s a preview card', address => {
  expect(linkEmbedUrl(address)).toBeUndefined();
});

it('only ever frames the listed provider origins', () => {
  const samples = ['https://youtu.be/dQw4w9WgXcQ', 'https://vimeo.com/1', 'https://www.loom.com/share/ab12', 'https://www.figma.com/file/a/b',
    'https://www.google.com/maps/@1,2,3z', 'https://miro.com/app/board/x=/'];
  for (const address of samples) expect(EMBED_ORIGINS).toContain(new URL(linkEmbedUrl(address)!).origin);
});

it('never frames Google Docs, Sheets or Slides', () => {
  expect(EMBED_ORIGINS).not.toContain('https://docs.google.com');
});

it.each([
  'https://docs.google.com/document/d/1Qx_a-9/edit?usp=sharing',
  'https://docs.google.com/spreadsheets/d/1Qx/edit#gid=12',
  'https://docs.google.com/presentation/d/1Qx/edit#slide=id.p',
  'https://docs.google.com/document/u/1/d/1Qx/edit',
  'http://docs.google.com/document/d/1Qx/edit',
])('opens %s in a new tab at its own address', address => {
  expect(linkOpenUrl(address)).toBe(address);
});

it.each([
  'https://docs.google.com/forms/d/1Qx/edit',
  'https://docs.google.com/document/',
  'https://drive.google.com/file/d/1Qx/view',
  'https://docs.google.com.evil.example/document/d/1Qx/edit',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://example.com/',
  'javascript:alert(1)//docs.google.com/document/d/1/edit',
  'not a link',
])('has no Open button for %s', address => {
  expect(linkOpenUrl(address)).toBeUndefined();
});
