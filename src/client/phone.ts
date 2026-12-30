import { useEffect, useEffectEvent, useMemo, useSyncExternalStore, type RefObject } from 'react';
import type { ReactFlowInstance, Viewport } from '@xyflow/react';
import { bounds, drawnGeometry } from '../domain/board-region';
import { CONTAINER_TYPES } from '../domain/board';
import type { Editor } from './editor';
import type { ObjectNode } from './canvas-object';
import { snapPosition } from './geometry';
import { inReadingOrder, objectView, openingView, sectionView, showsWell } from './phone-view';
import { preferences } from './preferences';

/** Whether a media query matches, kept up to date. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(changed => {
    const media = matchMedia(query);
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, () => matchMedia(query).matches);
}
/** A touch screen as small as a phone, upright or on its side. A narrow desktop window keeps the desktop layout. */
const PHONE = '(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (max-height: 500px)';
export const usePhone = () => useMedia(PHONE);

/** Keeps the app in the part of the page a phone's keyboard leaves visible, which the page itself is not told about. */
export function useKeyboardRoom(phone: boolean) {
  useEffect(() => {
    const visible = window.visualViewport, { style } = document.documentElement;
    if (!phone || !visible) return;
    function fit() {
      // Zoomed in, the visible part is a piece of the page the person picked, not what a keyboard left.
      if (visible!.scale > 1.01) return;
      style.setProperty('--visible-height', `${visible!.height}px`); style.setProperty('--visible-top', `${visible!.offsetTop}px`);
    }
    fit();
    visible.addEventListener('resize', fit); visible.addEventListener('scroll', fit);
    return () => {
      visible.removeEventListener('resize', fit); visible.removeEventListener('scroll', fit);
      style.removeProperty('--visible-height'); style.removeProperty('--visible-top');
    };
  }, [phone]);
}

/** Finger travel before a press on the selected object becomes a move, so a tap stays a tap. */
const MOVE_DISTANCE = 8;
/**
 * On a phone a finger moves the board, so only the object already selected can be dragged. The first finger on it is kept from the
 * canvas; a second finger hands both to the canvas, which zooms.
 */
export function useTouchMove({ surface, flow, editor, movable }: {
  surface: RefObject<HTMLElement | null>; flow: RefObject<ReactFlowInstance<ObjectNode> | null>; editor: Editor; movable: string | undefined;
}) {
  useEffect(() => {
    const canvas = surface.current;
    if (!canvas || !movable) return;
    const id = movable;
    let press: { x: number; y: number; from: { x: number; y: number }; moving: boolean } | undefined;
    function finish() {
      const moved = press?.moving;
      press = undefined;
      if (moved) { editor.settle([id]); editor.endGesture(); }
    }
    function start(e: TouchEvent) {
      const target = e.target as Element, touch = e.touches[0];
      if (e.touches.length > 1 || !touch) { finish(); return; }
      if (target.closest('.react-flow__node')?.getAttribute('data-id') !== id || target.closest('.nopan, button, a')) return;
      const object = editor.getSnapshot().board.objects.find(o => o.id === id);
      if (!object) return;
      e.stopPropagation();
      press = { x: touch.clientX, y: touch.clientY, from: { x: object.geometry.x, y: object.geometry.y }, moving: false };
    }
    function move(e: TouchEvent) {
      const touch = e.touches[0], zoom = flow.current?.getZoom();
      if (!press || !touch || !zoom) return;
      const dx = touch.clientX - press.x, dy = touch.clientY - press.y;
      if (!press.moving) {
        if (Math.hypot(dx, dy) < MOVE_DISTANCE) return;
        press.moving = true; editor.beginGesture();
      }
      if (e.cancelable) e.preventDefault();
      const at = { x: press.from.x + dx / zoom, y: press.from.y + dy / zoom }, { board } = editor.getSnapshot();
      const parent = board.objects.find(o => o.id === id)?.parent;
      editor.update(id, 'geometry', preferences().snapToGrid ? snapPosition(at, parent ? editor.absolute(parent) : undefined) : at);
    }
    canvas.addEventListener('touchstart', start, true);
    canvas.addEventListener('touchmove', move, { capture: true, passive: false });
    canvas.addEventListener('touchend', finish, true);
    canvas.addEventListener('touchcancel', finish, true);
    return () => {
      canvas.removeEventListener('touchstart', start, true);
      canvas.removeEventListener('touchmove', move, true);
      canvas.removeEventListener('touchend', finish, true);
      canvas.removeEventListener('touchcancel', finish, true);
      finish();
    };
  }, [surface, flow, editor, movable]);
}

/** How long a finger rests on an object to open its actions. */
const HOLD_TIME = 500;
/** Reports a finger held still on an object. Safari on an iPhone sends no context menu for that, only the touches. */
export function useLongPress({ surface, active, onHold }: { surface: RefObject<HTMLElement | null>; active: boolean; onHold: (id: string) => void }) {
  const hold = useEffectEvent(onHold);
  useEffect(() => {
    const canvas = surface.current;
    if (!canvas || !active) return;
    let press: { x: number; y: number; timer: number } | undefined, held = false;
    function stop() { clearTimeout(press?.timer); press = undefined; }
    function end(e: TouchEvent) {
      stop();
      // The finger already did its work, so lifting it is not a tap as well.
      if (held && e.cancelable) e.preventDefault();
      held = false;
    }
    function start(e: TouchEvent) {
      stop(); held = false;
      const touch = e.touches[0], id = (e.target as Element).closest('.react-flow__node')?.getAttribute('data-id');
      if (e.touches.length > 1 || !touch || !id || (e.target as Element).closest('.nopan, button, a')) return;
      press = { x: touch.clientX, y: touch.clientY, timer: window.setTimeout(() => { press = undefined; held = true; hold(id); }, HOLD_TIME) };
    }
    function move(e: TouchEvent) {
      const touch = e.touches[0];
      if (press && touch && Math.hypot(touch.clientX - press.x, touch.clientY - press.y) >= MOVE_DISTANCE) stop();
    }
    const options = { capture: true, passive: true };
    canvas.addEventListener('touchstart', start, options); canvas.addEventListener('touchmove', move, options);
    canvas.addEventListener('touchend', end, { capture: true, passive: false }); canvas.addEventListener('touchcancel', stop, options);
    return () => {
      canvas.removeEventListener('touchstart', start, options); canvas.removeEventListener('touchmove', move, options);
      canvas.removeEventListener('touchend', end, true); canvas.removeEventListener('touchcancel', stop, options);
      stop();
    };
  }, [surface, active]);
}

/** Where the board's sections are, in the order they are read. */
export function sectionsToRead(editor: Editor) {
  const sections = editor.getSnapshot().board.objects.filter(o => o.type === 'section' && !o.parent);
  return inReadingOrder(sections, section => editor.absolute(section.id));
}

type Moving = { surface: RefObject<HTMLElement | null>; flow: RefObject<ReactFlowInstance<ObjectNode> | null>; editor: Editor; duration: () => number };
/** Moves the phone's view to something worth reading. */
export function usePhoneView({ surface, flow, editor, duration }: Moving) {
  return useMemo(() => {
    const stage = () => { const { width, height } = surface.current!.getBoundingClientRect(); return { width, height, onSide: matchMedia('(max-height: 500px)').matches }; };
    const go = (view: Viewport, animate = true) => { void flow.current?.setViewport(view, { duration: animate ? duration() : 0 }); };
    const place = (id: string) => {
      const object = editor.getSnapshot().board.objects.find(o => o.id === id);
      return object && { object, box: bounds([{ geometry: drawnGeometry(object, editor.absolute(id)) }]) };
    };
    return {
      /** The first view of the board: its first section, or without sections all of it when that can be read. */
      open() {
        const { objects } = editor.getSnapshot().board, section = sectionsToRead(editor)[0];
        if (section) { go(sectionView(editor.absolute(section.id), stage()), false); return; }
        const boxes = objects.filter(o => !o.parent).flatMap(o => place(o.id)?.box ?? []);
        if (boxes.length) go(openingView(boxes, stage()), false);
      },
      section(id: string) { if (place(id)) go(sectionView(editor.absolute(id), stage())); },
      /** Brings an object up to reading size, unless it shows well already. A container keeps the view, since its contents are what is read. */
      bringUp(id: string, typing = false) {
        const at = place(id), current = flow.current?.getViewport();
        if (!at || !current) return;
        if (typing && at.object.type === 'section') { go(sectionView(at.box, stage())); return; }
        if (CONTAINER_TYPES.includes(at.object.type)) return;
        if (typing || !showsWell(at.box, stage(), current)) go(objectView(at.box, stage(), current.zoom, typing));
      },
    };
  }, [surface, flow, editor, duration]);
}
