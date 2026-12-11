import type { ImageCrop } from './board.ts';

/** The board's contained, cropped image, in card-local coordinates. Shared by editing and visual reads. */
export function imagePlacement(width: number, height: number, natural: { width: number; height: number }, crop: ImageCrop) {
  const scale = natural.width && natural.height ? Math.min(width / (natural.width * crop.width), height / (natural.height * crop.height)) : 1;
  const shownWidth = natural.width ? natural.width * crop.width * scale : width;
  const shownHeight = natural.height ? natural.height * crop.height * scale : height;
  return { shownWidth, shownHeight, fullWidth: shownWidth / crop.width, fullHeight: shownHeight / crop.height,
    insetX: (width - shownWidth) / 2, insetY: (height - shownHeight) / 2 };
}
