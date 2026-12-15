// VectorForge's effects on MotionForge layers, drawn by VectorForge's own code (packages/drawing): the effects of one fill
// or stroke (Offset Path, Transform, Roughen, blur, shadow…), the path effects of a whole object (Power Stroke, Bend,
// Roughen…) and its fills that MotionForge has no kind of its own for (patterns, pictures, mesh and special gradients).
import { Assets } from '../core/model/project';
import { runEffects, type PathEffect } from '@forge/drawing/geometry/effects';
import { fxBlur, fxChangesGeometry, fxGeometry, fxShadow, pathHash, type PaintFx } from '@forge/drawing/paint/paintfx';
import { paintOpacity, paintStyle } from '@forge/drawing/renderer/paint';
import type { PathData } from '@forge/drawing/model/types';

/* A MotionForge outline is [{c, p: [[x, y, inDx, inDy, outDx, outDy], …]}]; VectorForge's has absolute handles. */
export function toPathData(subs: any[]): PathData {
  return subs.filter((s) => s.p.length).map((s) => ({
    closed: !!s.c,
    nodes: s.p.map((v) => ({ x: v[0], y: v[1], ix: v[0] + (v[2] || 0), iy: v[1] + (v[3] || 0), ox: v[0] + (v[4] || 0), oy: v[1] + (v[5] || 0) })),
  }));
}
export function fromPathData(d: PathData): any[] {
  return d.filter((s) => s.nodes.length).map((s) => ({ c: s.closed, p: s.nodes.map((a) => [a.x, a.y, a.ix - a.x, a.iy - a.y, a.ox - a.x, a.oy - a.y]) }));
}

export const paintGeometryChanges = (fx?: PaintFx[]) => fxChangesGeometry(fx);
/** The outline one fill or stroke is drawn on: the layer's own, run through that paint's effects. */
export function paintSubs(subs: any[], fx: PaintFx[] | undefined, evenOdd: boolean): any[] {
  return fxChangesGeometry(fx) ? fromPathData(fxGeometry(toPathData(subs), fx, evenOdd, { fit: false })) : subs;
}

/** A paint's blur, drop shadow or outer glow on the context (in screen pixels). The caller saves and restores. */
export function applyPaintPixels(ctx: CanvasRenderingContext2D, fx?: PaintFx[]) {
  if (!fx?.length) return;
  const blur = fxBlur(fx), sh = fxShadow(fx);
  if (!blur && !sh) return;
  const m = ctx.getTransform(), k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  if (blur > 0) ctx.filter = ctx.filter && ctx.filter !== 'none' ? `${ctx.filter} blur(${blur * k}px)` : `blur(${blur * k}px)`;
  if (sh) {
    const c = sh.color.replace('#', ''), full = c.length === 3 ? c.split('').map((x) => x + x).join('') : c.slice(0, 6), v = parseInt(full, 16) || 0;
    ctx.shadowColor = `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${sh.alpha})`;
    ctx.shadowBlur = sh.blur * k;
    ctx.shadowOffsetX = m.a * sh.dx + m.c * sh.dy;
    ctx.shadowOffsetY = m.b * sh.dx + m.d * sh.dy;
  }
}

/* ---------- path effects (the whole object's) ---------- */
const memo = new Map<string, any[]>();
export const pathFxOn = (L: any) => !!L.pathFx?.some((e: PathEffect) => e.on);
/** The layer's outline run through its path effects, top of the list first. */
export function pathEffects(subs: any[], list: (PathEffect & { srcPath?: PathData })[], outlineOf?: (id: string) => any[] | null): any[] {
  // The other layers some effects repeat or run along (Pattern Along Path, Stitch, Von Koch), as they are right now.
  const sources = new Map<string, PathData>();
  if (outlineOf) for (const e of list) if (e.on && e.source && !sources.has(e.source)) { const o = outlineOf(e.source); if (o?.length) sources.set(e.source, toPathData(o)); }
  const d = toPathData(subs), key = pathHash(d) + JSON.stringify(list) + [...sources.values()].map((s) => pathHash(s)).join();
  let out = memo.get(key);
  if (!out) {
    // An imported drawing's Pattern Along Path carries the outline it repeats with it (the object stays in VectorForge).
    out = fromPathData(runEffects(d, list, (src) => sources.get(src) ?? list.find((e) => e.source === src)?.srcPath ?? null));
    if (memo.size > 96) memo.delete(memo.keys().next().value!);
    memo.set(key, out);
  }
  return out;
}

/* ---------- VectorForge's own kinds of fill ---------- */
const assetData = new Proxy({} as Record<string, string>, { get: (_t, id) => Assets[id as string]?.data });
export function vfStyle(ctx: CanvasRenderingContext2D, paint: any, bounds: any) {
  return paintStyle(ctx, paint.vf, { bounds, assets: assetData });
}
/** A pattern's, picture's or special gradient's own opacity (MotionForge's other paints keep it in their colors). */
export const paintAlpha = (paint: any) => (paint?.type === 'vf' ? paintOpacity(paint.vf) : 1);
