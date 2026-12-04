// Copied from VectorForge (src/core/paint/paintfx.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Effects of one fill or stroke (VectorCraft's / Illustrator's Appearance panel): each fill and each stroke can carry
// its own live effects, applied to that paint only — the object's own outline stays as it is. The geometry ones
// (Offset Path, Transform, Roughen, Bend) change the outline that paint is drawn on; Gaussian Blur softens that paint.
import type { PathData } from '../model/types';
import type { Vec } from '../math/matrix';
import { anchor, flattenPath, pathBounds } from '../geometry/path';
import { densify, fitRing } from '../geometry/fit';
import { engine } from '../geometry/boolean';
import { runEffect } from '../geometry/effects';
import { puckerBloat, roundCorners, tweak, twist, warp, zigZag, type WarpStyle } from './fxshapes';

export type PaintFxKind = 'offset' | 'transform' | 'roughen' | 'bend' | 'blur'
  // Ported from VectorCraft:
  | 'pucker' | 'zigzag' | 'twist' | 'tweak' | 'roundCorners' | 'warp' | 'shadow' | 'glow';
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
  /** Gaussian Blur: radius, px. Round Corners: radius, px. Drop Shadow / Outer Glow: blur, px. */
  radius?: number;
  /** Zig Zag: size (px) and ridges per segment; smooth: waves instead of points. */
  size?: number; ridges?: number; smooth?: boolean;
  /** Tweak: horizontal / vertical shake (% of the size); Twist: angle (°). */
  h?: number; v?: number; angle?: number;
  /** Warp: style, horizontal / vertical distortion (%); `amount` is the bend, `vertical` the orientation. */
  style?: WarpStyle; dh?: number; dv?: number;
  /** Drop Shadow / Outer Glow: color and opacity (0…1); the shadow's offset is dx, dy. */
  color?: string; alpha?: number;
}

export const PAINT_FX: [PaintFxKind, string, string][] = [
  ['offset', 'Offset Path', 'Grows (or shrinks) the outline this paint is drawn on'],
  ['transform', 'Transform', 'Moves, scales and turns this paint’s outline'],
  ['roughen', 'Roughen', 'Makes this paint’s outline rough and hand-drawn'],
  ['bend', 'Bend', 'Curves this paint’s outline like an arc'],
  ['blur', 'Gaussian Blur', 'Softens this paint only'],
  ['pucker', 'Pucker & Bloat', 'Pulls the points in and pushes the curves out (or the other way)'],
  ['zigzag', 'Zig Zag', 'Turns the outline into zig zags or waves'],
  ['twist', 'Twist', 'Swirls the outline around its middle'],
  ['tweak', 'Tweak', 'Shakes every point a little, at random'],
  ['roundCorners', 'Round Corners', 'Rounds every sharp corner of this paint’s outline'],
  ['warp', 'Warp', 'Arc, Arch, Bulge, Flag, Wave, Fish, Rise, Fisheye, Inflate, Squeeze, Twist…'],
  ['shadow', 'Drop Shadow', 'A soft shadow under this paint'],
  ['glow', 'Outer Glow', 'A soft glow around this paint'],
];
/** Effects that only change how a paint is drawn (not its outline). */
const PIXEL_FX = new Set<PaintFxKind>(['blur', 'shadow', 'glow']);
export const paintFxName = (k: PaintFxKind) => PAINT_FX.find((x) => x[0] === k)?.[1] ?? k;

export function defaultPaintFx(kind: PaintFxKind, id: string): PaintFx {
  switch (kind) {
    case 'offset': return { id, kind, on: true, distance: 6 };
    case 'transform': return { id, kind, on: true, dx: 6, dy: 6, scale: 100, rotate: 0 };
    case 'roughen': return { id, kind, on: true, amp: 3, seg: 6, seed: 1 };
    case 'bend': return { id, kind, on: true, amount: 30, vertical: false };
    case 'blur': return { id, kind, on: true, radius: 4 };
    case 'pucker': return { id, kind, on: true, amount: 30 };
    case 'zigzag': return { id, kind, on: true, size: 6, ridges: 4, smooth: false };
    case 'twist': return { id, kind, on: true, angle: 45 };
    case 'tweak': return { id, kind, on: true, h: 5, v: 5, seed: 1 };
    case 'roundCorners': return { id, kind, on: true, radius: 10 };
    case 'warp': return { id, kind, on: true, style: 'arc', amount: 50, dh: 0, dv: 0, vertical: false };
    case 'shadow': return { id, kind, on: true, dx: 6, dy: 6, radius: 6, color: '#000000', alpha: 0.5 };
    case 'glow': return { id, kind, on: true, radius: 10, color: '#ffd84a', alpha: 0.8 };
  }
}

/** Does this list change the outline (not just blur)? */
export const fxChangesGeometry = (list?: PaintFx[]) => !!list?.some((f) => f.on && !PIXEL_FX.has(f.kind));
/** The (last) drop shadow or outer glow of the list, as a canvas / SVG shadow. */
export function fxShadow(list?: PaintFx[]): { dx: number; dy: number; blur: number; color: string; alpha: number } | null {
  let out: ReturnType<typeof fxShadow> = null;
  for (const f of list ?? []) if (f.on && (f.kind === 'shadow' || f.kind === 'glow')) out = { dx: f.kind === 'shadow' ? f.dx ?? 0 : 0, dy: f.kind === 'shadow' ? f.dy ?? 0 : 0, blur: Math.max(0, f.radius ?? 0), color: f.color ?? '#000000', alpha: Math.max(0, Math.min(1, f.alpha ?? 1)) };
  return out;
}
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
    else if (f.kind === 'pucker') r += size * Math.abs(f.amount ?? 0) / 150;
    else if (f.kind === 'zigzag') r += Math.abs(f.size ?? 0);
    else if (f.kind === 'twist') r += size * 0.21;
    else if (f.kind === 'tweak') r += size * Math.max(Math.abs(f.h ?? 0), Math.abs(f.v ?? 0)) / 100;
    else if (f.kind === 'warp') r += size * (Math.abs(f.amount ?? 0) + Math.abs(f.dh ?? 0) + Math.abs(f.dv ?? 0)) / 100;
    else if (f.kind === 'shadow') r += Math.hypot(f.dx ?? 0, f.dy ?? 0) + Math.max(0, f.radius ?? 0) * 2;
    else if (f.kind === 'glow') r += Math.max(0, f.radius ?? 0) * 2;
  }
  return r;
}

const ringsOf = (d: PathData): Vec[][] => flattenPath(d, 0.1).filter((r) => r.closed && r.pts.length >= 3).map((r) => r.pts);

/** A cheap fingerprint of a path's numbers (the memo below is keyed on what the shape is, not which object holds it:
 * a stroke width or color change makes a new object revision but leaves the outline, and its effects, as they were). */
export function pathHash(d: PathData): string {
  let h1 = 2166136261, h2 = 5381, n = 0;
  const mix = (v: number) => { const q = Math.round(v * 4096) | 0; h1 = Math.imul(h1 ^ q, 16777619); h2 = (Math.imul(h2, 33) + q) | 0; };
  for (const sp of d) {
    mix(sp.closed ? 1 : 2);
    for (const a of sp.nodes) { mix(a.x); mix(a.y); mix(a.ix); mix(a.iy); mix(a.ox); mix(a.oy); n++; }
  }
  return `${n}:${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}
const fxMemo = new Map<string, PathData>();
const FX_MEMO_MAX = 96;

export interface FxGeometryOptions {
  /** Fit Bézier curves to computed outlines (Offset): fewer, editable nodes for export and Expand. Off for drawing on
   * screen, where the exact polygon is both faster and truer. Default true. */
  fit?: boolean;
}

/** The outline a paint is drawn on: the object's own (`d`, its own coordinates) run through the paint's effects.
 * Results are remembered by the shape's content and the effect settings, so repeated draws (canvas, thumbnails,
 * live edits of anything but the shape) cost nothing. */
export function fxGeometry(d: PathData, list: PaintFx[] | undefined, evenOdd = false, opts: FxGeometryOptions = {}): PathData {
  const active = (list ?? []).filter((f) => f.on);
  if (!active.length || !d.length) return d;
  const key = `${pathHash(d)}|${evenOdd ? 1 : 0}|${opts.fit === false ? 0 : 1}|${JSON.stringify(active, (k, v) => (k === 'id' ? undefined : v))}`;
  const hit = fxMemo.get(key);
  if (hit) { fxMemo.delete(key); fxMemo.set(key, hit); return hit; }
  const out = fxGeometryNow(d, active, evenOdd, opts.fit !== false);
  fxMemo.set(key, out);
  if (fxMemo.size > FX_MEMO_MAX) fxMemo.delete(fxMemo.keys().next().value!);
  return out;
}

function fxGeometryNow(d: PathData, list: PaintFx[], evenOdd: boolean, fit: boolean): PathData {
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
        // Fit curves to the result with points kept along its straight edges (without them the fit bows the sides
        // out and the paint looks swollen), and a tight error so straight stays straight.
        const step = Math.max(1, Math.min(6, Math.abs(dist)));
        out = fit
          ? rings.filter((r) => r.length >= 3).map((r) => fitRing(densify(engine().simplify(r, 0.02), true, step), true, 0.08, 35))
          : rings.filter((r) => r.length >= 3).map((r) => ({ closed: true, nodes: engine().simplify(r, 0.02).map((p) => anchor(p.x, p.y)) }));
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
      case 'blur': case 'shadow': case 'glow': break;
      default: {
        const b = pathBounds(out);
        if (!b) break;
        if (f.kind === 'pucker') out = puckerBloat(out, b, f.amount ?? 0);
        else if (f.kind === 'zigzag') out = zigZag(out, f.size ?? 0, f.ridges ?? 4, !!f.smooth);
        else if (f.kind === 'twist') out = twist(out, b, f.angle ?? 0);
        else if (f.kind === 'tweak') out = tweak(out, b, { h: f.h ?? 0, v: f.v ?? 0, relative: true, anchors: true, handles: true, seed: f.seed ?? 1 });
        else if (f.kind === 'roundCorners') out = roundCorners(out, f.radius ?? 0);
        else if (f.kind === 'warp') out = warp(out, b, f.style ?? 'arc', f.amount ?? 0, f.dh ?? 0, f.dv ?? 0, !!f.vertical);
      }
    }
  }
  return out;
}
