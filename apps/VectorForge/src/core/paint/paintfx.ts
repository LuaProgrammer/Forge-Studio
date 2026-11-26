// Effects of one fill or stroke (VectorCraft's / Illustrator's Appearance panel): each fill and each stroke can carry
// its own live effects, applied to that paint only — the object's own outline stays as it is. The geometry ones
// (Offset Path, Transform, Roughen, Bend) change the outline that paint is drawn on; Gaussian Blur softens that paint.
import type { PathData } from '../model/types';
import type { Vec } from '../math/matrix';
import { flattenPath, pathBounds } from '../geometry/path';
import { fitRing } from '../geometry/fit';
import { engine } from '../geometry/boolean';
import { runEffect } from '../geometry/effects';

export type PaintFxKind = 'offset' | 'transform' | 'roughen' | 'bend' | 'blur';
export interface PaintFx {
  id: string;
  kind: PaintFxKind;
  on: boolean;
  /** Offset Path: how far out (negative: in), px. */
  distance?: number;
  /** Transform: move (px), scale (%), rotate (°), around the outline's middle. */
  dx?: number; dy?: number; scale?: number; rotate?: number;
  /** Roughen: displacement and segment length (px), seed. */
  amp?: number; seg?: number; seed?: number;
  /** Bend: −100…100, and which way. */
  amount?: number; vertical?: boolean;
  /** Gaussian Blur: radius, px. */
  radius?: number;
}

export const PAINT_FX: [PaintFxKind, string, string][] = [
  ['offset', 'Offset Path', 'Grows (or shrinks) the outline this paint is drawn on'],
  ['transform', 'Transform', 'Moves, scales and turns this paint’s outline'],
  ['roughen', 'Roughen', 'Makes this paint’s outline rough and hand-drawn'],
  ['bend', 'Bend', 'Curves this paint’s outline like an arc'],
  ['blur', 'Gaussian Blur', 'Softens this paint only'],
];
export const paintFxName = (k: PaintFxKind) => PAINT_FX.find((x) => x[0] === k)?.[1] ?? k;

export function defaultPaintFx(kind: PaintFxKind, id: string): PaintFx {
  switch (kind) {
    case 'offset': return { id, kind, on: true, distance: 6 };
    case 'transform': return { id, kind, on: true, dx: 6, dy: 6, scale: 100, rotate: 0 };
    case 'roughen': return { id, kind, on: true, amp: 3, seg: 6, seed: 1 };
    case 'bend': return { id, kind, on: true, amount: 30, vertical: false };
    case 'blur': return { id, kind, on: true, radius: 4 };
  }
}

/** Does this list change the outline (not just blur)? */
export const fxChangesGeometry = (list?: PaintFx[]) => !!list?.some((f) => f.on && f.kind !== 'blur');
/** The total blur of the list (px). */
export const fxBlur = (list?: PaintFx[]) => (list ?? []).reduce((s, f) => s + (f.on && f.kind === 'blur' ? Math.max(0, f.radius ?? 0) : 0), 0);
/** How far past the object's outline a paint with these effects may reach (for bounds and exports). */
export function fxReach(list?: PaintFx[], size = 0): number {
  let r = 0;
  for (const f of list ?? []) {
    if (!f.on) continue;
    if (f.kind === 'offset') r += Math.max(0, f.distance ?? 0);
    else if (f.kind === 'transform') r += Math.hypot(f.dx ?? 0, f.dy ?? 0) + Math.max(0, ((f.scale ?? 100) / 100 - 1) * size / 2) + (f.rotate ? size * 0.21 : 0);
    else if (f.kind === 'roughen') r += Math.abs(f.amp ?? 0) * 1.5;
    else if (f.kind === 'bend') r += size * Math.abs(f.amount ?? 0) / 200;
    else if (f.kind === 'blur') r += Math.max(0, f.radius ?? 0) * 3;
  }
  return r;
}

const ringsOf = (d: PathData): Vec[][] => flattenPath(d, 0.1).filter((r) => r.closed && r.pts.length >= 3).map((r) => r.pts);

/** The outline a paint is drawn on: the object's own (`d`, its own coordinates) run through the paint's effects. */
export function fxGeometry(d: PathData, list: PaintFx[] | undefined, evenOdd = false): PathData {
  let out = d;
  for (const f of list ?? []) {
    if (!f.on || !out.length) continue;
    switch (f.kind) {
      case 'offset': {
        const dist = f.distance ?? 0;
        if (Math.abs(dist) < 1e-6) break;
        let rings = engine().normalize(ringsOf(out), evenOdd ? 1 : 0).map((r) => engine().simplify(r, 0.02)).filter((r) => r.length >= 3);
        if (!rings.length) break;
        rings = engine().offset(rings, 1, dist);
        out = rings.filter((r) => r.length >= 3).map((r) => fitRing(engine().simplify(r, 0.04), true, 0.3));
        break;
      }
      case 'transform': {
        const b = pathBounds(out);
        if (!b) break;
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2, k = (f.scale ?? 100) / 100, a = ((f.rotate ?? 0) * Math.PI) / 180;
        const c = Math.cos(a) * k, s = Math.sin(a) * k, dx = f.dx ?? 0, dy = f.dy ?? 0;
        const mx = (x: number, y: number) => cx + (x - cx) * c - (y - cy) * s + dx, my = (x: number, y: number) => cy + (x - cx) * s + (y - cy) * c + dy;
        out = out.map((sp) => ({ ...sp, nodes: sp.nodes.map((n) => ({ ...n, x: mx(n.x, n.y), y: my(n.x, n.y), ix: mx(n.ix, n.iy), iy: my(n.ix, n.iy), ox: mx(n.ox, n.oy), oy: my(n.ox, n.oy) })) }));
        break;
      }
      case 'roughen': out = runEffect(out, { id: f.id, kind: 'roughen', on: true, amp: f.amp, seg: f.seg, seed: f.seed }); break;
      case 'bend': out = runEffect(out, { id: f.id, kind: 'bend', on: true, amount: f.amount, vertical: f.vertical }); break;
      case 'blur': break;
    }
  }
  return out;
}
