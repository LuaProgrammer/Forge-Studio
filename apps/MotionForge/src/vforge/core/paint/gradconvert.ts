// Copied from VectorForge (src/core/paint/gradconvert.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Switching a paint between every gradient kind the fill editor offers (linear and its kinds, radial, mesh), keeping
// what it looks like as far as the new kind allows: stops become color points and back, and a new mesh takes its
// colors from the gradient under each of its points.
import type { GradientStop, MeshPaint, Paint } from '../model/types';
import { createMesh, meshColorAt } from './mesh';
import { isPointKind, sampler, stopsOfPoints, toKind, type GradKind, type LinearPaint } from './gradx';

type Box = { x: number; y: number; w: number; h: number };
const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

/** The stops a paint can hand on (a mesh: its top row, left to right). */
export function stopsOf(p: Paint): GradientStop[] {
  if (p.type === 'mesh') { const row = p.colors.slice(0, p.cols + 1); return row.map((c, i) => ({ offset: i / Math.max(1, row.length - 1), color: c, alpha: p.alphas[i] ?? 1 })); }
  if (p.type === 'linear' && isPointKind(p)) return stopsOfPoints(p);
  if (p.type === 'linear' || p.type === 'radial') return p.stops;
  if (p.type === 'solid') return [{ offset: 0, color: p.color, alpha: p.alpha }, { offset: 1, color: p.color, alpha: p.alpha }];
  return [{ offset: 0, color: '#000000', alpha: 1 }, { offset: 1, color: '#ffffff', alpha: 1 }];
}

/** The color of any gradient paint at a local point. */
export function colorAtPoint(p: Paint, x: number, y: number, b: Box): { color: string; alpha: number } {
  if (p.type === 'mesh') return meshColorAt(p, (x - b.x) / (b.w || 1), (y - b.y) / (b.h || 1));
  if (p.type === 'linear') { const c = sampler(p)(x, y, 0, 0); return { color: hex(c[0], c[1], c[2]), alpha: c[3] / 255 }; }
  if (p.type === 'radial') {
    const t = Math.hypot(x - p.cx, y - p.cy) / (p.r || 1);
    const lin: LinearPaint = { type: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, stops: p.stops };
    const c = sampler(lin)(Math.max(0, Math.min(1, t)), 0, 0, 0);
    return { color: hex(c[0], c[1], c[2]), alpha: c[3] / 255 };
  }
  if (p.type === 'solid') return { color: p.color, alpha: p.alpha };
  return { color: '#808080', alpha: 1 };
}

export function convertGradient(p: Paint, kind: GradKind | 'radial' | 'mesh', b: Box): Paint {
  const op = 'opacity' in p ? p.opacity : undefined;
  if (kind === 'mesh') {
    if (p.type === 'mesh') return p;
    const m: MeshPaint = createMesh(2, 2, '#808080');
    m.pts.forEach(([u, v], k) => { const c = colorAtPoint(p, b.x + u * b.w, b.y + v * b.h, b); m.colors[k] = c.color; m.alphas[k] = c.alpha; });
    return op !== undefined ? { ...m, opacity: op } : m;
  }
  const stops = stopsOf(p);
  if (kind === 'radial') return { type: 'radial', cx: b.x + b.w / 2, cy: b.y + b.h / 2, fx: b.x + b.w / 2, fy: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2, stops, ...(op !== undefined ? { opacity: op } : {}) };
  const src: Extract<Paint, { type: 'linear' | 'radial' }> = p.type === 'linear' || p.type === 'radial' ? (p.type === 'linear' && isPointKind(p) && !['freeform', 'diffusion', 'aurora'].includes(kind) ? { ...p, stops, kind: undefined, pts: undefined } : p) : { type: 'linear', x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2, stops };
  return toKind(src, kind, b);
}
