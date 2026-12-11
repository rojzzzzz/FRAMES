import type { BoardObject, ImageCrop } from '../domain/board';
import { imagePlacement } from '../domain/image-placement';
import { boardPaint, fillPaint } from './theme';
import './theme.css';
import './style.css';

/** A visual read needs image pixels and the board's paints and crop layout, not the interactive application. */
async function showImage() {
  const { objects } = await (await fetch('/api/board')).json() as { objects: BoardObject[] };
  const object = objects[0];
  if (!object) throw new Error('Image preview has no board object.');
  const { width, height } = object.geometry;
  const crop = (object.content.crop ?? { x: 0, y: 0, width: 1, height: 1 }) as ImageCrop;
  const image = new Image();
  image.src = '/api/assets/' + String(object.content.assetId);
  image.alt = object.content.text;
  await image.decode();
  const layout = imagePlacement(width, height, { width: image.naturalWidth, height: image.naturalHeight }, crop);
  const card = document.createElement('div'), body = document.createElement('div'), clipped = document.createElement('div');
  card.className = 'canvas-object image'; body.className = 'image-body'; clipped.className = 'cropped-image';
  Object.assign(card.style, { width: width + 'px', height: height + 'px', background: fillPaint(object.style), borderColor: boardPaint(object.style.stroke, 'outline') });
  Object.assign(clipped.style, { position: 'absolute', left: layout.insetX + 'px', top: layout.insetY + 'px', width: layout.shownWidth + 'px', height: layout.shownHeight + 'px' });
  Object.assign(image.style, { position: 'absolute', width: layout.fullWidth + 'px', height: layout.fullHeight + 'px', left: -crop.x * layout.fullWidth + 'px', top: -crop.y * layout.fullHeight + 'px' });
  clipped.append(image); body.append(clipped); card.append(body); document.getElementById('root')!.append(card);
}

void showImage();
