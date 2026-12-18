// VectorForge's live corner widgets (Illustrator's), for MotionForge layers: a small circle inside every corner of
// the selected shape. Drag one to round every corner; click one to pick it (Shift+click adds or removes), then
// dragging a picked one changes all the picked corners by the same amount. Ctrl+click cycles round → inverted →
// chamfer; a double-click opens the Corners window. Select tool: rectangles, polygons, stars and box shapes.
// Node tool: those, and the corner nodes of paths.
import { setValue } from '../anim/keyframes';
import { commit } from '../core/history';
import { CORNER_LABELS, CORNER_STYLES, cornerStyleIndex, toVF } from '@forge/motion/core/geometry/corners';
import { roundable } from '@forge/motion/core/geometry/live-shapes';
import { evalLayer } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { deep } from '@forge/motion/core/util';
import { cornerCount, cornerRadius, layerWorld, shapeNodes } from '@forge/motion/render/geometry';
import { S } from '../state/app-state';
import { cssVar } from '../ui/theme';
import { cornerInfo } from '@forge/drawing/geometry/corners';
import { View } from './viewport';

export interface Widget {
  id: string;
  /** Path sub-path (−1 for a live shape) and corner (live shape) or node (path) index. */
  sub: number; i: number;
  /** Composition space. */
  world: number[]; corner: number[]; bis: number[];
  theta: number; r: number; maxR: number;
  /** Layer → composition length factor. */
  scale: number;
}

const MIN_OFFSET = 16; // screen px from the corner when not rounded
const round1 = (v: number) => Math.round(v * 10) / 10;
export const hasLiveCorners = (L: any) => L?.type === 'shape' && (L.kind === 'rect' || L.kind === 'polygon' || L.kind === 'star' || roundable(L.kind));

/** The sharp outline of a live shape with each corner's radius on its node (VectorForge's path form). */
function sharp(L: any, ev: any) {
  if (roundable(L.kind)) {
    // The recipe says which nodes are corners: a hair of radius marks them.
    const tiny = { ...ev, radius: Math.max(0.02, ev.radius), cornerR: (ev.cornerR || []).length ? ev.cornerR.map((r: number) => Math.max(0.02, r)) : [] };
    let k = 0;
    return toVF(shapeNodes(L, tiny)).map((sp) => ({ ...sp, nodes: sp.nodes.map((a: any) => { if (!a.r) return a; const r = cornerRadius(L, ev, k++); return { ...a, r }; }) }));
  }
  const subs = shapeNodes(L, ev);
  return toVF(subs).map((sp) => ({ ...sp, nodes: sp.nodes.map((a: any, i: number) => ({ ...a, r: Math.max(0, cornerRadius(L, ev, i)) })) }));
}

/** The widgets of a layer. `only` limits a path's to these nodes ("si:vi"). */
export function cornerWidgets(L: any, only?: Set<string>): Widget[] {
  if (!L || L.locked || !L.visible) return [];
  const isPath = L.type === 'path';
  if (!isPath && !hasLiveCorners(L)) return [];
  const ev = evalLayer(L, S.t), M = layerWorld(L, S.t, ev), zoom = S.zoom;
  const scale = Math.sqrt(Math.abs(M.a * M.d - M.b * M.c)) || 1;
  const subs: any[] = isPath ? toVF(ev.path || []) : sharp(L, ev);
  // As in VectorForge, a star or polygon has one shared radius: one widget on its first point is enough.
  const limit = L.kind === 'star' || L.kind === 'polygon' ? 1 : Infinity;
  const out: Widget[] = [];
  let corner = 0;
  subs.forEach((sp, si) => {
    for (let i = 0; i < sp.nodes.length && out.length < limit; i++) {
      // A box shape's corners are the nodes its recipe rounds, numbered across its outlines.
      let k = i;
      if (!isPath && roundable(L.kind)) { if (sp.nodes[i].r === undefined) continue; k = corner++; }
      if (isPath && only && !only.has(`${si}:${i}`)) continue;
      const info = cornerInfo(sp, i);
      if (!info || info.maxR * scale * zoom < 4) continue;
      const c = M.transformPoint(new DOMPoint(info.p.x, info.p.y));
      const bx = M.a * info.bis.x + M.c * info.bis.y, by = M.b * info.bis.x + M.d * info.bis.y, bl = Math.hypot(bx, by) || 1;
      const bis = [bx / bl, by / bl];
      // The widget sits at the arc's center once rounded, else a fixed distance inside the corner.
      const dist = Math.max(info.r > 0 ? (info.r / Math.sin(info.theta / 2)) * scale : 0, MIN_OFFSET / zoom);
      out.push({ id: L.id, sub: isPath ? si : -1, i: k, world: [c.x + bis[0] * dist, c.y + bis[1] * dist], corner: [c.x, c.y], bis, theta: info.theta, r: info.r, maxR: info.maxR, scale });
    }
  });
  return out;
}

export const wkey = (w: Pick<Widget, 'id' | 'sub' | 'i'>) => `${w.id}|${w.sub}|${w.i}`;
export const cornerSel = new Set<string>();
export interface CornerDrag { L: any; w: Widget; targets: Widget[]; r0: number[]; relative: boolean; r: number; moved: boolean; selectOnClick: boolean }

export function hitWidget(widgets: Widget[], sx: number, sy: number): Widget | null {
  for (const w of widgets) { const p = View.c2s(w.world[0], w.world[1]); if (Math.hypot(p[0] - sx, p[1] - sy) <= 6) return w; }
  return null;
}

/* ---------- writing radii and styles ---------- */
const shapeAll = (L: any) => cornerCount(L, evalLayer(L, S.t));
/** One widget of a star or polygon stands for all its corners. */
const shared = (L: any) => L.kind === 'star' || L.kind === 'polygon';

function setBase(L: any, r: number) {
  if (L.kind === 'rect' || roundable(L.kind)) setValue(L, 'radius', r);
  else { setValue(L, 'roundness', r); if (L.kind === 'star') setValue(L, 'iroundness', r); }
  if ((evalProp(L, 'cornerR', S.t) || []).length) setValue(L, 'cornerR', []);
}

/** Each target its own radius (layer units), in the same order. `all` = every corner of the shape is a target. */
export function setCornerRadii(L: any, targets: Widget[], rs: number[]) {
  const vals = rs.map((r) => round1(Math.max(0, r)));
  if (L.type === 'path') {
    const path = deep(evalProp(L, 'path', S.t));
    targets.forEach((w, i) => { const v = path[w.sub]?.p[w.i]; if (!v) return; while (v.length < 8) v.push(0); v[6] = vals[i]; });
    setValue(L, 'path', path);
    return;
  }
  const n = shapeAll(L), same = vals.every((v) => v === vals[0]);
  if (same && (shared(L) || targets.length >= n)) { setBase(L, vals[0]); return; }
  const ev = evalLayer(L, S.t), arr = Array.from({ length: n }, (_, k) => round1(cornerRadius(L, ev, k)));
  targets.forEach((w, i) => { if (shared(L)) arr.fill(vals[i]); else arr[w.i] = vals[i]; });
  setValue(L, 'cornerR', arr);
}

export const cornerStyleOf = (L: any, w: Widget): string => {
  if (L.type === 'path') return CORNER_STYLES[Math.round(evalProp(L, 'path', S.t)[w.sub]?.p[w.i]?.[7] || 0)] || 'round';
  return L.cornerStyles?.[w.i] ?? L.cornerStyle ?? 'round';
};

/** Round, inverted or chamfer on the targets (a path's style goes into every keyframe). */
export function setCornerStyle(L: any, targets: Widget[], style: string) {
  if (L.type === 'path') {
    const put = (path: any[]) => { for (const w of targets) { const v = path[w.sub]?.p[w.i]; if (!v) continue; while (v.length < 8) v.push(0); v[7] = cornerStyleIndex(style); } };
    const p = L.props.path;
    put(p.v); if (p.k) for (const k of p.k) put(k.v);
    return;
  }
  const n = shapeAll(L);
  const arr = Array.from({ length: n }, (_, k) => L.cornerStyles?.[k] ?? L.cornerStyle ?? 'round');
  for (const w of targets) { if (shared(L)) arr.fill(style); else arr[w.i] = style; }
  if (arr.every((s) => s === arr[0])) { delete L.cornerStyles; if (arr[0] === 'round') delete L.cornerStyle; else L.cornerStyle = arr[0]; }
  else L.cornerStyles = arr;
}

/* ---------- press, drag, release ---------- */
/** A press on widget `w` (all = every widget on screen): what the drag will change. */
export function cornerPress(L: any, w: Widget, all: Widget[], shift: boolean): CornerDrag | null {
  const k = wkey(w), picked = () => all.filter((x) => cornerSel.has(wkey(x)));
  const drag = (targets: Widget[], relative: boolean, selectOnClick: boolean): CornerDrag => ({ L, w, targets, r0: targets.map((x) => x.r), relative, r: w.r, moved: false, selectOnClick });
  if (shift) {
    if (cornerSel.has(k)) { cornerSel.delete(k); return null; }
    cornerSel.add(k);
    return drag(picked(), true, false);
  }
  if (cornerSel.has(k)) { const t = picked(); return drag(t, t.length > 1, true); }
  if (cornerSel.size) { cornerSel.clear(); cornerSel.add(k); return drag([w], false, false); }
  return drag(all, false, true);
}

/** Radius (layer units) for a pointer position while dragging widget w. */
export function radiusFromPointer(w: Widget, world: number[]) {
  const t = (world[0] - w.corner[0]) * w.bis[0] + (world[1] - w.corner[1]) * w.bis[1];
  return Math.max(0, Math.min(w.maxR, (t / w.scale) * Math.sin(w.theta / 2)));
}

export function cornerDragTo(d: CornerDrag, world: number[]) {
  d.moved = true;
  d.r = round1(radiusFromPointer(d.w, world));
  if (!d.relative) { setCornerRadii(d.L, d.targets, d.targets.map((x) => Math.min(x.maxR, d.r))); return; }
  const delta = d.r - d.w.r;
  setCornerRadii(d.L, d.targets, d.targets.map((x, i) => Math.max(0, Math.min(x.maxR, d.r0[i] + delta))));
}

let collapsed: { keys: string[]; k: string; t: number } | null = null;
/** Let go: a click that didn't drag selects just that corner. */
export function cornerRelease(d: CornerDrag) {
  if (d.moved) { commit('Corner radius'); return; }
  if (!d.selectOnClick) return;
  // Kept for a moment: the click may be the first of a double-click, which works on all the picked corners.
  collapsed = { keys: [...cornerSel], k: wkey(d.w), t: performance.now() };
  cornerSel.clear(); cornerSel.add(wkey(d.w));
}

let lastDown: { k: string; t: number; x: number; y: number } | null = null;
/** True on the second press of a double-click on the same widget. */
export function isDoubleClick(w: Widget, sx: number, sy: number) {
  const k = wkey(w), t = performance.now(), l = lastDown;
  if (l && l.k === k && t - l.t < 450 && Math.hypot(sx - l.x, sy - l.y) <= 5) { lastDown = null; return true; }
  lastDown = { k, t, x: sx, y: sy };
  return false;
}

/** The corners a double-click works on: the picked ones (as before its first click), else this one, else all. */
export function cornerDoubleTargets(w: Widget, all: Widget[]): Widget[] {
  const k = wkey(w);
  if (collapsed && collapsed.k === k && performance.now() - collapsed.t < 1500) { cornerSel.clear(); for (const x of collapsed.keys) cornerSel.add(x); }
  collapsed = null;
  const picked = all.filter((x) => cornerSel.has(wkey(x)));
  return picked.length > 1 && cornerSel.has(k) ? picked : cornerTargets(all);
}
/** The corners Ctrl+click works on: the picked ones, else every one. */
export function cornerTargets(all: Widget[]) {
  const t = all.filter((x) => cornerSel.has(wkey(x)));
  return t.length ? t : all;
}

/** Ctrl+click: the next corner style, round → inverted → chamfer. Returns its name. */
export function cycleCornerStyle(L: any, targets: Widget[]) {
  const cur = cornerStyleOf(L, targets[0]);
  const next = CORNER_STYLES[(CORNER_STYLES.indexOf(cur as 'round') + 1) % CORNER_STYLES.length];
  setCornerStyle(L, targets, next);
  commit('Corner style');
  return CORNER_LABELS[CORNER_STYLES.indexOf(next)];
}

/* ---------- drawing ---------- */
/** Picked corners (and the one being dragged) are filled with the theme color. */
export function drawWidgets(x: CanvasRenderingContext2D, widgets: Widget[], active?: Widget | null) {
  const acc = cssVar('accent');
  for (const w of widgets) {
    const [px, py] = View.c2s(w.world[0], w.world[1]);
    const picked = cornerSel.has(wkey(w)), on = picked || (!!active && wkey(active) === wkey(w));
    x.beginPath(); x.arc(px, py, picked ? 4.2 : 3.6, 0, Math.PI * 2);
    x.fillStyle = on ? acc : '#ffffff'; x.fill();
    x.strokeStyle = picked ? '#ffffff' : acc; x.lineWidth = 1; x.stroke();
    if (picked) continue;
    x.beginPath(); x.arc(px, py, 1.4, 0, Math.PI * 2); x.fillStyle = on ? '#ffffff' : acc; x.fill();
  }
}
/** The dashed circle of the corner being dragged. */
export function drawCornerArc(x: CanvasRenderingContext2D, w: Widget, r: number) {
  if (r <= 0) return;
  const cd = (r / Math.sin(w.theta / 2)) * w.scale;
  const [cx, cy] = View.c2s(w.corner[0] + w.bis[0] * cd, w.corner[1] + w.bis[1] * cd);
  x.save();
  x.beginPath(); x.arc(cx, cy, r * w.scale * S.zoom, 0, Math.PI * 2);
  x.setLineDash([3, 3]); x.strokeStyle = 'rgba(255,79,94,.8)'; x.lineWidth = 1; x.stroke();
  x.restore();
}

/** Properties and the control bar: corner i's radius, or every corner's with `all`. */
export function setCornerRadius(L: any, i: number, r: number, all: boolean) {
  const ev = evalLayer(L, S.t), box = L.kind === 'rect' || roundable(L.kind);
  const lim = (v: number) => box ? Math.min(v, Math.min(ev.size[0], ev.size[1]) / 2) : v;
  if (all) { setBase(L, lim(r)); return; }
  const arr = Array.from({ length: cornerCount(L, ev) }, (_, k) => round1(cornerRadius(L, ev, k)));
  arr[i] = lim(r);
  setValue(L, 'cornerR', arr);
}
