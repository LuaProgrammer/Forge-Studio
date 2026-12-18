// The line a layer travels along, drawn on the canvas: white and thick with a dark edge, so it shows on any artwork.
import { followTarget } from '../anim/follow-path';
import { evalLayer, isAnimated } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { P } from '@forge/motion/core/model/project';
import { parentWorld } from '@forge/motion/render/geometry';
import { EPS, S, frames, tf } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { drawKey } from '../ui/timeline/key-look';
import { View } from './viewport';

/** How the line is drawn (the motion path tool's bar sets these). */
export interface PathLook { line?: number; dots?: boolean; around?: number; always?: boolean }
export const pathLook = (): Required<PathLook> => ({ line: 3, dots: true, around: 0, always: true, ...(Prefs.motionPath ?? {}) });

/** Where the layer's position is on screen at a time. */
export function pathPoint(L, t: number): [number, number] {
  const p = followTarget(L) ? evalLayer(L, t).position : evalProp(L, 'position', t), q = parentWorld(L, t).transformPoint(new DOMPoint(p[0], p[1]));
  return View.c2s(q.x, q.y) as [number, number];
}
export function drawMotionPath(x: CanvasRenderingContext2D, L: any, force = false) {
  const follows = !!followTarget(L);
  if (!follows && !isAnimated(L, 'position')) return;
  const o = pathLook(); if (!o.always && !force && S.tool !== 'motion') return;
  // The whole way, or only the part around the playhead.
  const F = frames(), here = S.t * P.fps, a = o.around ? Math.max(0, Math.floor(here - o.around)) : 0, b = o.around ? Math.min(F, Math.ceil(here + o.around)) : F;
  const step = Math.max(1, Math.ceil((b - a) / 900)), sub = b - a < 90 ? 3 : 1, pts: [number, number][] = [];
  for (let f = a; f <= b; f += step / sub) pts.push(pathPoint(L, tf(f)));
  if (pts.length < 2) return;
  x.save(); x.lineJoin = x.lineCap = 'round';
  const run = () => { x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.stroke(); };
  x.strokeStyle = 'rgba(0,0,0,.6)'; x.lineWidth = o.line + 2.4; run();
  x.strokeStyle = '#fff'; x.lineWidth = o.line; run();
  // A dot per frame, as in After Effects: close together is slow, far apart is fast.
  if (o.dots && b - a <= 400) {
    x.fillStyle = '#111'; let last: [number, number] | null = null;
    for (let f = a; f <= b; f++) { const p = pathPoint(L, tf(f)); if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 4) continue; last = p; x.beginPath(); x.arc(p[0], p[1], Math.max(0.9, o.line * 0.36), 0, 7); x.fill(); }
  }
  if (!follows && S.tool !== 'motion') for (const k of L.props.position.k) { const s = pathPoint(L, k.t); drawKey(x, s[0], s[1], 4.5, 'square', Math.abs(k.t - S.t) < EPS()); }
  x.restore();
}
