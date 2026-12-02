import type { BoardObject } from './board.ts';

export const OBJECT_DEFAULTS: Record<string, Pick<BoardObject, 'style'> & { text: string }> = {
  note: { text: '', style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } },
  text: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: '#26382f' } },
  shape: { text: '', style: { fill: '#e2eee6', stroke: '#8ba593', color: '#26382f' } },
  image: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: '#26382f' } },
  document: { text: '', style: { fill: '#ffffff', stroke: '#c9d2c6', color: '#26382f' } },
  sticker: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: '#26382f' } },
  group: { text: '', style: { fill: 'transparent', stroke: '#9aa79f', color: '#4f6357' } },
  section: { text: 'Section', style: { fill: '#f3f5f1', stroke: '#c9d2c6', color: '#26382f' } }
};
