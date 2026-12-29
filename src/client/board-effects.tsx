import { boardFetch } from './host-access';
﻿import { useEffect, useRef, useState } from 'react';
import type { BoardEffect } from '../domain/board-effect';

const watchers = new Set<(effect: BoardEffect) => void>();
let last: string | undefined;
export function announceEffect(header: string | null) {
  if (!header) return;
  try {
    const parsed = JSON.parse(decodeURIComponent(header)) as { id?: unknown; kind?: unknown } | null;
    if (!parsed || typeof parsed.id !== 'string' || parsed.id === last || (parsed.kind !== 'confetti' && parsed.kind !== 'rain')) return;
    const effect = parsed as BoardEffect;
    last = effect.id;
    for (const watcher of watchers) watcher(effect);
  } catch { /* A malformed announcement must not interrupt the board poll. */ }
}
export async function triggerEffect(boardId: string, kind: BoardEffect['kind']) {
  await boardFetch('/api/effects', { method: 'POST', headers: { 'X-Frames-Board': boardId, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }) }).catch(() => { /* Transient effects are best effort and never retried. */ });
}
export function BoardEffectOverlay() {
  const [effect, setEffect] = useState<BoardEffect>();
  useEffect(() => { watchers.add(setEffect); return () => { watchers.delete(setEffect); }; }, []);
  return effect ? <Effect key={effect.id} effect={effect}/> : null;
}
function Effect({ effect }: { effect: BoardEffect }) {
  const canvas = useRef<HTMLCanvasElement>(null), cloud = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(false);
  const [alive, setAlive] = useState(true);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  useEffect(() => {
    const appear = requestAnimationFrame(() => setShown(true));
    const hide = setTimeout(() => setShown(false), effect.kind === 'rain' ? 2800 : 2400);
    const end = setTimeout(() => setAlive(false), 4000);
    const stop = !reduced && canvas.current && cloud.current ? animate(canvas.current, cloud.current, effect.kind) : undefined;
    return () => { cancelAnimationFrame(appear); clearTimeout(hide); clearTimeout(end); stop?.(); };
  }, [effect, reduced]);
  if (!alive) return null;
  const text = effect.name + (reduced ? effect.kind === 'rain' ? ' sends a hug' : ' is celebrating' : '') + (effect.card ? ' · ' + effect.card : '');
  return <div className="board-effect" aria-live="polite">
    {!reduced && <canvas ref={canvas} aria-hidden="true"/>}
    <span ref={cloud} className="board-effect-cloud" aria-hidden="true">🌧️</span>
    <div className={`board-effect-pill${shown ? ' on' : ''}`} role="status"><span className="board-effect-avatar" aria-hidden="true">{effect.name.slice(0, 1)}</span><span className="board-effect-emoji" aria-hidden="true">{effect.kind === 'rain' ? '🫂' : '🎉'}</span><span>{text}</span></div>
  </div>;
}

type Particle = { x: number; y: number; vx: number; vy: number; w: number; h: number; r: number; vr: number; c: string; round: boolean };
type Drop = { x: number; y: number; v: number; len: number; floor: number; a: number; dead?: boolean };
type Splash = { x: number; y: number; r: number; a: number };
/** Particle constants, physics and drawing follow the approved IX-09 HTML references. */
function animate(cv: HTMLCanvasElement, cloud: HTMLSpanElement, kind: BoardEffect['kind']) {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const rect = cv.getBoundingClientRect(), w = rect.width, h = rect.height, d = devicePixelRatio || 1;
  cv.width = w * d; cv.height = h * d; ctx.setTransform(d, 0, 0, d, 0, 0);
  const colors = ['#88F4B3', '#A491F7', '#FFD27C', '#0A0A0A', '#5EDB8F', '#C4B5FF'];
  const parts: Particle[] = [];
  const newDrop = (anywhere: boolean): Drop => ({ x: Math.random() * (w + 60) - 30, y: anywhere ? Math.random() * h : -20 - Math.random() * 80,
    v: 5 + Math.random() * 4, len: 10 + Math.random() * 10, floor: h * (0.6 + Math.random() * 0.4), a: 0.35 + Math.random() * 0.4 });
  const drops = kind === 'rain' ? Array.from({ length: 140 }, () => newDrop(false)) : [];
  let splashes: Splash[] = [], raf = 0;
  if (kind === 'confetti') for (const side of [0, 1]) for (let i = 0; i < 110; i++) {
    const dir = side ? -1 : 1;
    parts.push({ x: side ? w + 4 : -4, y: h * (0.55 + Math.random() * 0.4), vx: dir * (3 + Math.random() * 10), vy: -(6 + Math.random() * 12),
      w: 6 + Math.random() * 5, h: 9 + Math.random() * 6, r: Math.random() * 6, vr: (Math.random() - .5) * .35,
      c: colors[(Math.random() * colors.length) | 0]!, round: Math.random() < .25 });
  }
  const start = performance.now(), duration = kind === 'rain' ? 3800 : 3200;
  function frame(now: number) {
    if (!ctx) return;
    const t = now - start;
    ctx.clearRect(0, 0, w, h);
    if (kind === 'confetti') {
      const fade = Math.max(0, Math.min(1, (3200 - t) / 700));
      for (const p of parts) {
        p.vy += 0.28; p.vx *= 0.985; p.vy *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.globalAlpha = fade; ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
        if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2); ctx.fill(); }
        else ctx.fillRect(-p.w / 2, -p.h / 2 * Math.abs(Math.cos(p.r * 1.7)), p.w, p.h * Math.abs(Math.cos(p.r * 1.7)) + 1);
        ctx.restore();
      }
    } else {
      for (const drop of drops) {
        drop.y += drop.v; drop.x -= drop.v * 0.18;
        if (drop.y > drop.floor) { splashes.push({ x: drop.x, y: drop.floor, r: 1, a: 0.5 }); Object.assign(drop, newDrop(false)); drop.dead = t > duration - 900; }
      }
      for (const s of splashes) { s.r += 0.6; s.a -= 0.03; }
      splashes = splashes.filter(s => s.a > 0);
      const fade = Math.min(1, t / 400, Math.max(0, (duration - t) / 700));
      ctx.fillStyle = `rgba(60, 72, 96, ${0.12 * fade})`; ctx.fillRect(0, 0, w, h);
      ctx.lineCap = 'round'; ctx.lineWidth = 2;
      for (const drop of drops) {
        if (drop.dead) continue;
        ctx.strokeStyle = `rgba(92, 118, 168, ${drop.a * fade})`;
        ctx.beginPath(); ctx.moveTo(drop.x, drop.y); ctx.lineTo(drop.x + drop.len * 0.18, drop.y - drop.len); ctx.stroke();
      }
      ctx.lineWidth = 1.2;
      for (const s of splashes) {
        ctx.strokeStyle = `rgba(92, 118, 168, ${s.a * fade})`;
        ctx.beginPath(); ctx.ellipse(s.x, s.y, s.r * 2, s.r * 0.6, 0, Math.PI, Math.PI * 2); ctx.stroke();
      }
      cloud.style.left = -60 + (w + 120) * (t / duration) + 'px'; cloud.style.opacity = String(fade);
    }
    if (t < duration) raf = requestAnimationFrame(frame);
    else { ctx.clearRect(0, 0, w, h); cloud.style.opacity = '0'; }
  }
  frame(start);
  return () => { cancelAnimationFrame(raf); ctx.clearRect(0, 0, w, h); };
}
