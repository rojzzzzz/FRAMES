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

/** Finger travel before a press becomes a move, so a tap or a hold may waver. */
const MOVE_DISTANCE = 10;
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

/** How long a finger rests on an object to open its menu. */
const HOLD_TIME = 500;
/** What keeps a hold for itself: text being typed, and a picture being cropped. A page that runs in a frame keeps all its touches anyway. */
const TYPED = '.is-typed', CROPPED = '.image-body.nopan';
/** What follows the finger at once, so it has to wait until the finger is clearly not holding still. */
const HANDLES = '.resize, .rotate, .connector-handle';
/**
 * Reports a finger held still on the canvas, whatever it landed on: a link, a button or a handle too. `onHold` says whether that did
 * something; if so, the finger does nothing more until it lifts. Safari on an iPhone sends no context menu for a hold, only the touches.
 */
export function useLongPress({ canvas, active, onHold }: { canvas: RefObject<HTMLElement | null>; active: boolean; onHold: (at: { x: number; y: number }, target: Element) => boolean }) {
  const hold = useEffectEvent(onHold);
  useEffect(() => {
    if (!active) return;
    /** The finger that may be holding, and the one that did, by its touch identifier. It is always the first one down. */
    let press: { id: number; x: number; y: number; target: Element; timer: number } | undefined, held: number | undefined;
    const isHeld = (e: TouchEvent) => [...e.changedTouches].some(touch => touch.identifier === held);
    const onHandle = () => !!press?.target.closest(HANDLES);
    function stop() { clearTimeout(press?.timer); press = undefined; }
    function open() {
      if (!press) return;
      const { id, x, y, target } = press;
      stop();
      if (hold({ x, y }, target)) held = id;
    }
    function start(e: TouchEvent) {
      stop();
      const touch = e.touches[0], target = e.target as Element;
      if (e.touches.length > 1 || !touch) return;
      held = undefined;
      if (!canvas.current?.contains(target) || target.closest(`${TYPED}, ${CROPPED}`)) return;
      press = { id: touch.identifier, x: touch.clientX, y: touch.clientY, target, timer: window.setTimeout(open, HOLD_TIME) };
    }
    function move(e: TouchEvent) {
      const touch = e.touches[0];
      if (isHeld(e)) { if (e.cancelable) e.preventDefault(); e.stopPropagation(); return; }
      if (!press || !touch) return;
      if (Math.hypot(touch.clientX - press.x, touch.clientY - press.y) >= MOVE_DISTANCE) stop();
      else if (onHandle()) e.stopPropagation();
    }
    // A resize or rotate handle follows the pointer, not the touch. The first finger down is the primary one.
    function point(e: PointerEvent) { if (e.pointerType === 'touch' && e.isPrimary && (held !== undefined || onHandle())) e.stopPropagation(); }
    function end(e: TouchEvent) {
      stop();
      if (!isHeld(e)) return;
      // The finger already did its work, so lifting it is not a tap as well.
      if (e.type === 'touchend' && e.cancelable) e.preventDefault();
      held = undefined;
    }
    // Android reports the hold itself as well, a little before or after.
    function report(e: MouseEvent) {
      open();
      if (held === undefined && !(e.target as Element).closest(CROPPED)) return;
      e.preventDefault(); e.stopPropagation();
    }
    // On the window, to come before everything else that follows the finger.
    const options = { capture: true, passive: false };
    addEventListener('touchstart', start, options); addEventListener('touchmove', move, options);
    addEventListener('touchend', end, options); addEventListener('touchcancel', end, options);
    addEventListener('pointermove', point, true); addEventListener('contextmenu', report, true);
    return () => {
      removeEventListener('touchstart', start, true); removeEventListener('touchmove', move, true);
      removeEventListener('touchend', end, true); removeEventListener('touchcancel', end, true);
      removeEventListener('pointermove', point, true); removeEventListener('contextmenu', report, true);
      stop();
    };
  }, [canvas, active]);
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
