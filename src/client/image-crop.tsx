import { createContext, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { FULL_IMAGE, OBJECT_SIZE_LIMITS, type BoardObject, type ImageCrop } from '../domain/board';
import type { Editor } from './editor';
import { imagePlacement } from '../domain/image-placement';

export type ImageSize = { width: number; height: number };
/** Natural dimensions are transient renderer state, never board edits. */
export const ImageSizeContext = createContext<(assetId: string, size: ImageSize) => void>(() => {});

const handles = [
  ['left', -1, 0], ['right', 1, 0], ['top', 0, -1], ['bottom', 0, 1],
  ['left top', -1, -1], ['right top', 1, -1], ['left bottom', -1, 1], ['right bottom', 1, 1],
] as const;

export function ImageBody({ object, url, editor, active, close }: {
  object: BoardObject; url: string; editor: Editor; active: boolean; close: () => void;
}) {
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const imageLoaded = useContext(ImageSizeContext);
  const saved = (object.content.crop ?? FULL_IMAGE) as ImageCrop;
  const [draft, setDraft] = useState(saved), root = useRef<HTMLDivElement>(null);
  const baseline = useRef(object);
  const gesture = useRef<{ x: number; y: number; crop: ImageCrop; sx: number; sy: number } | null>(null);
  const { width, height, rotation } = object.geometry;
  const { shownWidth, shownHeight, fullWidth, fullHeight, insetX, insetY } = imagePlacement(width, height, natural, saved);
  const angle = rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  useEffect(() => { if (active) { baseline.current = object; setDraft(saved); } }, [active]);
  useEffect(() => {
    if (active && (object.incarnation !== baseline.current.incarnation || object.versions.geometry !== baseline.current.versions.geometry || object.versions.crop !== baseline.current.versions.crop)) close();
  }, [active, object, close]);
  useEffect(() => {
    if (!active) return;
    const commit = () => {
      // A collaborator's edit wins over an open local preview.
      const current = editor.getSnapshot().board.objects.find(o => o.id === object.id);
      if (current && current.incarnation === baseline.current.incarnation && current.versions.geometry === baseline.current.versions.geometry &&
          current.versions.crop === baseline.current.versions.crop && JSON.stringify(draft) !== JSON.stringify(saved)) {
        const cropWidth = fullWidth * draft.width, cropHeight = fullHeight * draft.height;
        const fit = Math.min(1, OBJECT_SIZE_LIMITS.width.max / cropWidth, OBJECT_SIZE_LIMITS.height.max / cropHeight);
        const w = Math.max(OBJECT_SIZE_LIMITS.width.min, cropWidth * fit), h = Math.max(OBJECT_SIZE_LIMITS.height.min, cropHeight * fit);
        const dx = fullWidth * (draft.x + draft.width / 2 - saved.x - saved.width / 2);
        const dy = fullHeight * (draft.y + draft.height / 2 - saved.y - saved.height / 2);
        editor.beginGesture();
        editor.update(object.id, 'crop', draft);
        editor.update(object.id, 'geometry', { ...object.geometry, width: w, height: h,
          x: object.geometry.x + (width - w) / 2 + c * dx - s * dy,
          y: object.geometry.y + (height - h) / 2 + s * dx + c * dy });
        editor.endGesture();
      }
      close();
    };
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) commit(); };
    const keys = (event: KeyboardEvent) => {
      event.stopImmediatePropagation();
      if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); if (event.key === 'Enter') commit(); else close(); }
    };
    window.addEventListener('pointerdown', outside, true); window.addEventListener('keydown', keys, true);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', keys, true); };
  }, [active, draft, object, editor, close, fullWidth, fullHeight]);
  function move(event: ReactPointerEvent) {
    const g = gesture.current; if (!g) return;
    const zoom = root.current!.getBoundingClientRect().width / (Math.abs(c) * width + Math.abs(s) * height);
    const dx = (event.clientX - g.x) / zoom, dy = (event.clientY - g.y) / zoom;
    const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
    let { x, y, width: w, height: h } = g.crop;
    const minW = Math.min(OBJECT_SIZE_LIMITS.width.min / fullWidth, w), minH = Math.min(OBJECT_SIZE_LIMITS.height.min / fullHeight, h);
    if (g.sx < 0) { x = clamp(x + (c * dx + s * dy) / fullWidth, 0, x + w - minW); w += g.crop.x - x; }
    if (g.sx > 0) w = clamp(w + (c * dx + s * dy) / fullWidth, minW, 1 - x);
    if (g.sy < 0) { y = clamp(y + (-s * dx + c * dy) / fullHeight, 0, y + h - minH); h += g.crop.y - y; }
    if (g.sy > 0) h = clamp(h + (-s * dx + c * dy) / fullHeight, minH, 1 - y);
    setDraft({ x, y, width: w, height: h });
  }
  return <div ref={root} className={`image-body ${active ? 'nodrag nopan nowheel' : ''}`}>
    <div className="cropped-image" data-crop={`${saved.x} ${saved.y} ${saved.width} ${saved.height}`}
      style={{ position: 'absolute', left: insetX, top: insetY, width: shownWidth, height: shownHeight }}>
      <img src={url} alt={object.content.text} draggable={false}
        onLoad={e => {
          const size = { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight };
          setNatural(size); imageLoaded(String(object.content.assetId), size);
        }}
        onError={() => imageLoaded(String(object.content.assetId), { width: 0, height: 0 })}
        style={{ position: 'absolute', width: fullWidth, height: fullHeight, left: -saved.x * fullWidth, top: -saved.y * fullHeight }}/>
    </div>
    {active && <div className="crop-original" style={{ left: insetX - saved.x * fullWidth, top: insetY - saved.y * fullHeight, width: fullWidth, height: fullHeight }}>
      <img src={url} alt="" draggable={false}/>
      <div className="crop-window" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.width * 100}%`, height: `${draft.height * 100}%`, backgroundImage: `url("${url}")`, backgroundSize: `${fullWidth}px ${fullHeight}px`, backgroundPosition: `${-draft.x * fullWidth}px ${-draft.y * fullHeight}px` }}>
        {handles.map(([name, sx, sy]) => <button key={name} aria-label={`Crop ${name}`} className="crop-handle" data-axis={sx === 0 ? 'horizontal' : sy === 0 ? 'vertical' : 'corner'}
          style={{ left: `${(sx + 1) * 50}%`, top: `${(sy + 1) * 50}%`, cursor: sx === 0 ? 'ns-resize' : sy === 0 ? 'ew-resize' : sx === sy ? 'nwse-resize' : 'nesw-resize' }}
          onPointerDown={e => { e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); gesture.current = { x: e.clientX, y: e.clientY, crop: draft, sx, sy }; }}
          onPointerMove={move} onPointerUp={() => { gesture.current = null; }} onPointerCancel={() => { gesture.current = null; }}/>) }
      </div>
    </div>}
  </div>;
}
