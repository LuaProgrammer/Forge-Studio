// Shared by the Width tool and the Node tool's stroke-edge drag: an object's width points (its variable-width stroke,
// or its Power Stroke effect's knots), where they sit on screen, and changing them on the canvas.
import type { Editor } from '../editor';
import { apply, applyVec, invert, type Vec } from '@forge/drawing/math/matrix';
import type { PathData, Style, VNode, WidthPoint } from '@forge/drawing/model/types';
import { effectInput, inkGeometry } from '@forge/drawing/geometry/compute';
import { psPoints, withPoints, type PathEffect } from '@forge/drawing/geometry/effects';
import { nearestT, pointAtT, widthAt } from '@forge/drawing/geometry/width';
import { COLORS } from './draw';

export const WIDTH_SHAPES = new Set(['path', 'rect', 'ellipse', 'star', 'offset', 'boolean', 'text']);

export const widthOk = (ed: Editor, id: string) => { const n = ed.store.get(id); return !!n && WIDTH_SHAPES.has(n.type); };
/** The object's Power Stroke, when it has one that's on: its width points are the ones edited. */
export const widthFx = (ed: Editor, id: string): PathEffect | null => ed.store.get(id)?.effects?.find((e) => e.kind === 'powerstroke' && e.on) ?? null;
/** The width points, sorted along the path (copies: change them, then `setWidthProfile`). */
export function widthProfile(ed: Editor, id: string): WidthPoint[] {
  const e = widthFx(ed, id);
  return (e ? psPoints(e).map((p) => ({ ...p })) : (ed.store.get(id)?.style.widthProfile ?? []).map((p) => ({ ...p }))).sort((a, b) => a.t - b.t);
}
/** What a width of 1 is: the power stroke's width, or the stroke width. */
export const widthUnit = (ed: Editor, id: string) => { const e = widthFx(ed, id); return e ? e.width ?? 6 : ed.store.get(id)!.style.strokeWidth; };
/**
 * The centre line the widths sit on. Kept while the object's shape is the same (a width edit only changes its style,
 * which would otherwise rebuild the outline on every pointer move), so measuring along it is done once per shape.
 */
const geomKeep = new Map<string, { sig: unknown[]; d: PathData }>();
const SHAPE_KEYS = ['d', 'w', 'h', 'radius', 'cornerStyle', 'cornerStyles', 'points', 'outer', 'inner', 'star', 'corner', 'start', 'end', 'arc', 'distance', 'effects'] as const;
function pathHash(d: PathData | undefined): number {
  if (!d) return 0;
  let h = d.length;
  for (const sp of d) { h = (h * 31 + (sp.closed ? 1 : 2)) | 0; for (const a of sp.nodes) h = (h * 31 + ((a.x * 1013 + a.y * 7919 + a.ix * 31 + a.iy * 17 + a.ox * 13 + a.oy * 11 + (a.r ?? 0) * 3) * 1000 | 0)) | 0; }
  return h;
}
export const widthGeom = (ed: Editor, id: string): PathData => {
  const n = ed.store.get(id) as (VNode & Record<string, unknown>) | undefined;
  if (!n) return [];
  // Booleans and offsets of other objects depend on more than their own fields: never kept.
  // Paths can be edited in place: their nodes' numbers are part of the signature too (cheap next to measuring).
  // Text is traced (and that is cached by its letters), so it is asked for each time too.
  const sig = n.type === 'boolean' || n.type === 'text' || (n.type === 'offset' && n.source) ? null : [...SHAPE_KEYS.map((k) => n[k]), pathHash(n.d as PathData | undefined)];
  const hit = geomKeep.get(id);
  if (sig && hit && hit.sig.length === sig.length && hit.sig.every((v, i) => v === sig[i])) return hit.d;
  const e = widthFx(ed, id);
  const d = (e ? effectInput(ed.store, id, e.id) : inkGeometry(ed.store, id)) ?? [];
  if (sig) { if (geomKeep.size > 64) geomKeep.clear(); geomKeep.set(id, { sig, d }); }
  return d;
};
/** The object's scale on screen (screen px per unit of its own). */
export const screenScale = (ed: Editor, id: string) => { const m = ed.store.worldMatrix(id); return (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1) * ed.viewport.zoom; };
/** Flattening detail: about half a screen pixel. */
export const widthTol = (ed: Editor, id: string) => Math.max(0.02, 0.4 / screenScale(ed, id));
export const toLocal = (ed: Editor, id: string, world: Vec) => apply(invert(ed.store.worldMatrix(id)), world);
/** The object has a width to change: a painted stroke, or a Power Stroke. */
export function hasWidth(ed: Editor, id: string) {
  const n = ed.store.get(id);
  if (!n || !WIDTH_SHAPES.has(n.type)) return false;
  return !!widthFx(ed, id) || (n.style.stroke.type !== 'none' && n.style.strokeWidth > 0);
}

export function setWidthProfile(ed: Editor, id: string, p: WidthPoint[] | undefined, commit?: string) {
  const s = ed.store, n = s.get(id) as VNode, e = widthFx(ed, id);
  if (e) s.update(id, { effects: n.effects!.map((x) => (x.id === e.id ? { ...withPoints(x), points: p ?? [] } : x)) } as Partial<VNode>, true);
  else s.update(id, { style: { ...n.style, widthProfile: p?.length ? p : undefined } as Style }, true);
  s.emit('change');
  if (commit) s.commit(commit);
  ed.requestRender();
}

export type WidthHandle = { mid: Vec; a: Vec; b: Vec } | null;
/** Each width point's middle and its two handles, in screen space. */
export function widthHandles(ed: Editor, id: string): WidthHandle[] {
  const s = ed.store, d = widthGeom(ed, id), W = s.worldMatrix(id), sw = widthUnit(ed, id), vp = ed.viewport, tol = widthTol(ed, id);
  return widthProfile(ed, id).map((p) => {
    const at = pointAtT(d, p.t, tol);
    if (!at) return null;
    const h = (sw / 2) * p.w;
    const S = (q: Vec) => vp.toScreen(apply(W, q));
    return { mid: S(at.at), a: S({ x: at.at.x + at.normal.x * h, y: at.at.y + at.normal.y * h }), b: S({ x: at.at.x - at.normal.x * h, y: at.at.y - at.normal.y * h }) };
  });
}

/** A width point whose side handle is under the pointer (screen px): its index in the sorted profile. */
export function hitWidthHandle(ed: Editor, id: string, screen: Vec, r = 7): number {
  const hs = widthHandles(ed, id);
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i]; if (!h) continue;
    if (Math.hypot(h.a.x - screen.x, h.a.y - screen.y) <= r || Math.hypot(h.b.x - screen.x, h.b.y - screen.y) <= r) return i;
  }
  return -1;
}

/**
 * The pointer is on the edge of the stroke (not its middle, where the path itself is grabbed): where along the path,
 * and the angle (degrees, on screen) the edge moves in, for a resize cursor. Only on strokes wide enough on screen
 * that edge and middle are apart.
 */
export function strokeEdgeAt(ed: Editor, id: string, world: Vec, r = 5): { t: number; angle: number } | null {
  if (!hasWidth(ed, id)) return null;
  const k = screenScale(ed, id), near = nearestT(widthGeom(ed, id), toLocal(ed, id, world), widthTol(ed, id));
  if (!near) return null;
  const half = (widthUnit(ed, id) / 2) * widthAt(widthProfile(ed, id), near.t) * k, dist = near.dist * k;
  if (half < 6 || dist < 7 || Math.abs(dist - half) > r) return null;
  const nv = applyVec(ed.store.worldMatrix(id), near.normal);
  return { t: near.t, angle: (Math.atan2(nv.y, nv.x) * 180) / Math.PI };
}

/**
 * A new width point at t, at the width the stroke has there. A stroke that was uniform gets its ends pinned at 1, so
 * the new point only changes the stroke around it. Returns its index in the sorted profile.
 */
export function addWidthPoint(ed: Editor, id: string, t: number): number {
  const prof = widthProfile(ed, id), p = { t, w: widthAt(prof, t) };
  const next = prof.length || widthFx(ed, id) ? [...prof, p] : [{ t: 0, w: 1 }, p, { t: 1, w: 1 }];
  next.sort((a, b) => a.t - b.t);
  setWidthProfile(ed, id, next);
  return next.indexOf(p);
}

/** Drag width point i: its width follows the pointer's distance from the path (Alt-style `slide`: its place along it). */
export function dragWidthPoint(ed: Editor, id: string, i: number, world: Vec, slide = false): number {
  const d = widthGeom(ed, id), prof = widthProfile(ed, id), p = prof[i], tol = widthTol(ed, id);
  if (!p) return i;
  const q = toLocal(ed, id, world), sw = widthUnit(ed, id);
  if (slide) {
    const near = nearestT(d, q, tol);
    if (near) p.t = Math.max(0, Math.min(1, near.t));
  } else {
    const at = pointAtT(d, p.t, tol);
    if (!at) return i;
    const off = Math.abs((q.x - at.at.x) * at.normal.x + (q.y - at.at.y) * at.normal.y);
    p.w = Math.max(0, Math.min(40, (off * 2) / Math.max(1e-6, sw)));
    ed.status(`Width ${Math.round(p.w * sw * 100) / 100} px (${Math.round(p.w * 100)} %)`);
  }
  const sorted = [...prof].sort((a, b) => a.t - b.t);
  setWidthProfile(ed, id, sorted);
  return sorted.indexOf(p);
}

/** Remove width point i; a stroke left with only full-width ends goes back to a plain one. */
export function removeWidthPoint(ed: Editor, id: string, i: number) {
  const prof = widthProfile(ed, id);
  prof.splice(i, 1);
  const plain = !widthFx(ed, id) && prof.every((p) => Math.abs(p.w - 1) < 1e-6);
  setWidthProfile(ed, id, plain ? undefined : prof, 'Remove width point');
}

/** The width points: a line across the stroke with a diamond at each side and a dot in the middle. */
export function drawWidthHandles(ed: Editor, ctx: CanvasRenderingContext2D, id: string, picked = -1, mid = true) {
  const k = ed.dpr;
  ctx.save();
  widthHandles(ed, id).forEach((h, i) => {
    if (!h) return;
    const on = i === picked;
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
    ctx.beginPath(); ctx.moveTo(h.a.x * k, h.a.y * k); ctx.lineTo(h.b.x * k, h.b.y * k); ctx.stroke();
    for (const p of [h.a, h.b]) {
      ctx.beginPath(); const r = 4 * k;
      ctx.moveTo(p.x * k, p.y * k - r); ctx.lineTo(p.x * k + r, p.y * k); ctx.lineTo(p.x * k, p.y * k + r); ctx.lineTo(p.x * k - r, p.y * k); ctx.closePath();
      ctx.fillStyle = on ? COLORS.accent : '#ffffff'; ctx.fill(); ctx.stroke();
    }
    if (mid) { ctx.beginPath(); ctx.arc(h.mid.x * k, h.mid.y * k, 3 * k, 0, Math.PI * 2); ctx.fillStyle = on ? COLORS.accent : '#ffffff'; ctx.fill(); ctx.stroke(); }
  });
  ctx.restore();
}
