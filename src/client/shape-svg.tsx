import type { ShapeKind } from '../domain/board';
import { shapeOutline } from './shapes';

export function ShapeSvg({ kind, width, height, className, fill, stroke, strokeWidth }: { kind: ShapeKind; width: number; height: number; className?: string; fill: string; stroke: string; strokeWidth: number }) {
  const outline = shapeOutline(kind, width, height);
  return <svg className={className} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round">
    <path d={outline.body}/>{outline.details && <path d={outline.details} fill="none"/>}
  </svg>;
}
