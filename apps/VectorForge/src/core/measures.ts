// Kept measurements (the Measure tool's dimension lines): stored in `doc.measures`, drawn over the art by the canvas,
// listed under Measurements in the Layers panel, never printed or exported. Any tool that grabs guides can drag one
// (its ends, or the whole line), Delete removes the one picked, and things snap to them (see snapper.prepare).
//
// Also the readouts the Measure tool shows: lengths in the document's unit, the angle (counter-clockwise from the
// x axis, like Inkscape and VectorCraft), the offsets, where the line crosses outlines (Inkscape's measure segments)
// and, hovering a path, Measure & Inspect's numbers (VectorCraft): open or closed, nodes, segment and path length,
// enclosed area.
import type { Editor } from './editor';
import type { Measure, PathData } from '@forge/drawing/model/types';
import type { Mat, Vec } from '@forge/drawing/math/matrix';
import { apply } from '@forge/drawing/math/matrix';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { cubicAt, flattenPath, forEachSegment, isLine, polygonArea } from '@forge/drawing/geometry/path';
import { toUnit, type Unit } from '@forge/drawing/units';
import { COLORS, label } from './tools/draw';
import { uid } from '@forge/drawing/model/factory';
import { clipLineToRect } from './snapping/snapper';

export const MEASURE_COLOR = '#ff8a1f';
/** Shared picking state: which kept measurement is picked (Delete removes it) and which one the pointer is over. */
export const measureState = { sel: null as string | null, hot: null as string | null };

export const measuresOf = (ed: Editor): Measure[] => ed.store.doc.measures ?? [];

/** A length in the document's unit, with the unit (`12.5 mm`). */
export function lenText(ed: Editor, px: number): string {
  const u = (ed.store.doc.unit as Unit) ?? ed.unit ?? 'px';
  const v = toUnit(px, u);
  return `${trim(v, u === 'px' || u === 'pt' ? 2 : 3)} ${u}`;
}
export function areaText(ed: Editor, px2: number): string {
  const u = (ed.store.doc.unit as Unit) ?? ed.unit ?? 'px';
  const k = toUnit(1, u);
  return `${trim(px2 * k * k, 2)} ${u}²`;
}
const trim = (v: number, d: number) => String(Math.round(v * 10 ** d) / 10 ** d);
/** Counter-clockwise from the x axis, 0…360 (page y points down). */
export const angleOf = (a: Vec, b: Vec) => { let d = (-Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI; if (d < 0) d += 360; return Math.round(d * 100) / 100; };

/**
 * Keep a measurement. With `legs`, its Δx and Δy legs are kept too (a right triangle of three lines); with `guide`,
 * each runs on as a guide line. One undo step.
 */
export function addMeasure(ed: Editor, a: Vec, b: Vec, o: { legs?: boolean; guide?: boolean } = {}): Measure {
  const d = ed.store.doc;
  d.measures ??= [];
  const n = nextNumber(d.measures);
  const g = o.guide ? { guide: true } : {};
  const m: Measure = { id: uid('ms'), name: `Measurement ${n}`, a: { ...a }, b: { ...b }, ...g };
  d.measures.push(m);
  if (o.legs) {
    const c = { x: b.x, y: a.y };
    if (Math.abs(b.x - a.x) > 1e-6 && Math.abs(b.y - a.y) > 1e-6) {
      d.measures.push({ id: uid('ms'), name: `Measurement ${n} · Δx`, a: { ...a }, b: { ...c }, ...g });
      d.measures.push({ id: uid('ms'), name: `Measurement ${n} · Δy`, a: { ...c }, b: { ...b }, ...g });
    }
  }
  measureState.sel = m.id;
  ed.store.emit('change');
  ed.store.commit(o.legs ? 'Add measurement and legs' : 'Add measurement');
  return m;
}
const nextNumber = (list: Measure[]) => 1 + list.reduce((k, m) => Math.max(k, Number(/^Measurement (\d+)/.exec(m.name)?.[1] ?? 0)), 0);
/** Turn measurements into guide lines (or back), one undo step. */
export function setMeasureGuides(ed: Editor, ids: string[] | null, on: boolean) {
  for (const m of measuresOf(ed)) if (!ids || ids.includes(m.id)) m.guide = on || undefined;
  ed.store.emit('change'); ed.store.commit(on ? 'Measurements as guides' : 'Measurements not guides');
  ed.requestRender();
}
export function removeMeasure(ed: Editor, id: string) {
  const d = ed.store.doc;
  d.measures = (d.measures ?? []).filter((m) => m.id !== id);
  if (measureState.sel === id) measureState.sel = null;
  if (measureState.hot === id) measureState.hot = null;
  ed.store.emit('change'); ed.store.commit('Delete measurement');
  ed.requestRender();
}
export function clearMeasures(ed: Editor) {
  if (!ed.store.doc.measures?.length) return;
  ed.store.doc.measures = [];
  measureState.sel = measureState.hot = null;
  ed.store.emit('change'); ed.store.commit('Delete all measurements');
  ed.requestRender();
}

/** The part of a kept measurement under a screen point: an end, or the line. */
export function hitMeasure(ed: Editor, screen: Vec): { m: Measure; part: 'a' | 'b' | 'line' } | null {
  const vp = ed.viewport, list = measuresOf(ed);
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m.hidden || m.locked) continue;
    const A = vp.toScreen(m.a), B = vp.toScreen(m.b);
    if (Math.hypot(A.x - screen.x, A.y - screen.y) <= 7) return { m, part: 'a' };
    if (Math.hypot(B.x - screen.x, B.y - screen.y) <= 7) return { m, part: 'b' };
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m.hidden || m.locked) continue;
    const A = vp.toScreen(m.a), B = vp.toScreen(m.b), dx = B.x - A.x, dy = B.y - A.y, L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((screen.x - A.x) * dx + (screen.y - A.y) * dy) / L));
    if (Math.hypot(A.x + dx * t - screen.x, A.y + dy * t - screen.y) <= 4) return { m, part: 'line' };
  }
  return null;
}

/** Where the segment a→b crosses the outlines of visible objects, as 0…1 along it (sorted, ends excluded). */
export function crossings(ed: Editor, a: Vec, b: Vec): number[] {
  const s = ed.store, out: number[] = [];
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x), minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
  const rx = b.x - a.x, ry = b.y - a.y;
  const tol = Math.max(0.05, 0.5 / Math.max(0.01, ed.viewport.zoom));
  let budget = 60000;
  for (const id of s.orderedIds()) {
    const n = s.get(id);
    if (!n || n.type === 'layer' || n.type === 'group' || n.type === 'text' || n.type === 'image' || !s.isVisible(id)) continue;
    const geo = nodeGeometry(s, id);
    if (!geo) continue;
    for (const ring of flattenPath(geo, tol, s.worldMatrix(id))) {
      const P = ring.pts, N = P.length;
      const cnt = ring.closed ? N : N - 1;
      for (let i = 0; i < cnt; i++) {
        if (--budget < 0) return out.sort((x, y) => x - y);
        const c = P[i], d = P[(i + 1) % N];
        if (Math.max(c.x, d.x) < minX || Math.min(c.x, d.x) > maxX || Math.max(c.y, d.y) < minY || Math.min(c.y, d.y) > maxY) continue;
        const sx = d.x - c.x, sy = d.y - c.y, den = rx * sy - ry * sx;
        if (Math.abs(den) < 1e-12) continue;
        const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den, u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
        if (t > 1e-6 && t < 1 - 1e-6 && u >= 0 && u <= 1) out.push(t);
      }
    }
  }
  out.sort((x, y) => x - y);
  return out.filter((t, i) => i === 0 || t - out[i - 1] > 1e-6);
}

/** Draw a dimension line with its readouts (device pixels). */
export function drawDimension(ctx: CanvasRenderingContext2D, ed: Editor, a: Vec, b: Vec, o: { color?: string; hot?: boolean; picked?: boolean; live?: boolean; segments?: boolean; name?: string } = {}) {
  const k = ed.dpr, vp = ed.viewport, A = vp.toScreen(a), B = vp.toScreen(b);
  const col = o.color ?? (o.live ? COLORS.snap : MEASURE_COLOR);
  const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
  ctx.save();
  ctx.lineCap = 'round';
  // A dark edge so it reads on any color.
  ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = (o.hot || o.picked ? 4 : 3) * k;
  ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke();
  ctx.strokeStyle = col; ctx.lineWidth = (o.hot || o.picked ? 2 : 1.25) * k;
  ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke();
  // End ticks across the line (a dimension line's), and the ends as dots.
  ctx.lineWidth = 1.25 * k;
  for (const P of [A, B]) { ctx.beginPath(); ctx.moveTo((P.x - nx * 7) * k, (P.y - ny * 7) * k); ctx.lineTo((P.x + nx * 7) * k, (P.y + ny * 7) * k); ctx.stroke(); }
  for (const P of [A, B]) { ctx.beginPath(); ctx.arc(P.x * k, P.y * k, (o.picked ? 4 : 3) * k, 0, Math.PI * 2); ctx.fillStyle = o.picked ? col : '#fff'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = k; ctx.stroke(); }
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (o.live) {
    // The offsets as a dashed right triangle and the angle as an arc from the x axis.
    ctx.setLineDash([3 * k, 3 * k]); ctx.strokeStyle = col; ctx.lineWidth = k;
    ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke(); ctx.setLineDash([]);
    const ang = Math.atan2(dy, dx), r = Math.min(40, L / 2);
    if (r > 8) { ctx.beginPath(); ctx.arc(A.x * k, A.y * k, r * k, Math.min(0, ang), Math.max(0, ang)); ctx.stroke(); }
    label(ctx, `Δx ${lenText(ed, b.x - a.x)}  Δy ${lenText(ed, b.y - a.y)}`, { x: B.x * k + 70 * k * Math.sign(dx || 1), y: B.y * k + 16 * k }, k, '#333');
  }
  // The pieces between the outlines it crosses (Inkscape), each with its length.
  if (o.segments !== false) {
    const ts = crossings(ed, a, b);
    if (ts.length && ts.length < 40) {
      const all = [0, ...ts, 1];
      for (const t of ts) { const P = { x: A.x + dx * t, y: A.y + dy * t }; ctx.beginPath(); ctx.arc(P.x * k, P.y * k, 3 * k, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); }
      if (L > 60) for (let i = 0; i + 1 < all.length; i++) {
        const t0 = all[i], t1 = all[i + 1];
        if ((t1 - t0) * L < 34) continue;
        const m = (t0 + t1) / 2, P = { x: A.x + dx * m - nx * 14, y: A.y + dy * m - ny * 14 };
        label(ctx, lenText(ed, len * (t1 - t0)), { x: P.x * k, y: P.y * k }, k, 'rgba(40,40,40,.9)');
      }
    }
  }
  const main = `${o.name ? o.name + ' · ' : ''}${lenText(ed, len)} · ${angleOf(a, b)}°`;
  label(ctx, main, { x: ((A.x + B.x) / 2 + nx * 16) * k, y: ((A.y + B.y) / 2 + ny * 16) * k }, k, col);
  ctx.restore();
}

/** Every kept measurement (called by the canvas every frame). */
export function drawMeasures(ctx: CanvasRenderingContext2D, ed: Editor) {
  // Guide lines first, faint and dashed across the whole view, under every dimension.
  const vw = ed.viewport.visibleWorld(), k = ed.dpr;
  for (const m of measuresOf(ed)) {
    if (m.hidden || !m.guide) continue;
    const ln = clipLineToRect(m.a, m.b, vw);
    if (!ln) continue;
    const A = ed.viewport.toScreen(ln[0]), B = ed.viewport.toScreen(ln[1]);
    ctx.save();
    ctx.strokeStyle = m.color ?? MEASURE_COLOR; ctx.globalAlpha = measureState.hot === m.id || measureState.sel === m.id ? 0.95 : 0.6;
    ctx.lineWidth = k; ctx.setLineDash([7 * k, 4 * k]);
    ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke();
    ctx.restore();
  }
  for (const m of measuresOf(ed)) {
    if (m.hidden) continue;
    drawDimension(ctx, ed, m.a, m.b, { color: m.color, hot: measureState.hot === m.id, picked: measureState.sel === m.id, segments: measureState.sel === m.id || measureState.hot === m.id, name: measureState.sel === m.id ? m.name : undefined });
  }
}

/** Measure & Inspect (VectorCraft): what a path reads at a page point, a line each; null when no path is there. */
export function inspectAt(ed: Editor, world: Vec): { id: string; lines: string[]; seg: Vec[] } | null {
  const s = ed.store, id = ed.hitLeaf(world);
  if (!id) return null;
  const n = s.get(id);
  if (!n || n.type === 'text' || n.type === 'image') return null;
  const geo = nodeGeometry(s, id);
  if (!geo?.length) return null;
  const m = s.worldMatrix(id);
  const w = transformed(geo, m);
  let total = 0, nodes = 0, area = 0, open = 0;
  let near: { d: number; len: number; pts: Vec[] } | null = null;
  for (const sp of w) {
    nodes += sp.nodes.length;
    if (!sp.closed) open++;
    forEachSegment(sp, (p0, c1, c2, p3) => {
      const pts: Vec[] = [p0];
      if (isLine(p0, c1, c2, p3)) pts.push(p3); else for (let i = 1; i <= 32; i++) pts.push(cubicAt(p0, c1, c2, p3, i / 32));
      let len = 0, d = Infinity;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        len += Math.hypot(b.x - a.x, b.y - a.y);
        const ex = b.x - a.x, ey = b.y - a.y, L2 = ex * ex + ey * ey || 1, t = Math.max(0, Math.min(1, ((world.x - a.x) * ex + (world.y - a.y) * ey) / L2));
        d = Math.min(d, Math.hypot(a.x + ex * t - world.x, a.y + ey * t - world.y));
      }
      total += len;
      if (!near || d < near.d) near = { d, len, pts };
    });
  }
  for (const r of flattenPath(w, 0.25)) if (r.closed) area += polygonArea(r.pts);
  const nn = near as { d: number; len: number; pts: Vec[] } | null;
  const lines = [
    `${n.name} · ${open ? (open === w.length ? 'open' : 'mixed') : 'closed'} · ${nodes} node${nodes === 1 ? '' : 's'}`,
    `Path length ${lenText(ed, total)}`,
    ...(nn ? [`Segment ${lenText(ed, nn.len)}`] : []),
    ...(area > 1e-6 ? [`Area ${areaText(ed, Math.abs(area))}`] : []),
  ];
  return { id, lines, seg: nn?.pts ?? [] };
}
function transformed(d: PathData, m: Mat): PathData {
  return d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => { const p = apply(m, a), i = apply(m, { x: a.ix, y: a.iy }), o = apply(m, { x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) }));
}

/** Shift: keep `p` at 15° steps around `from`. */
export function constrainAngle(from: Vec, p: Vec, stepDeg = 15): Vec {
  const st = (stepDeg * Math.PI) / 180, ang = Math.round(Math.atan2(p.y - from.y, p.x - from.x) / st) * st, L = Math.hypot(p.x - from.x, p.y - from.y);
  return { x: from.x + Math.cos(ang) * L, y: from.y + Math.sin(ang) * L };
}

/** Dragging a kept measurement: an end, or the whole line by the spot it was grabbed. */
export interface MeasureDrag { id: string; part: 'a' | 'b' | 'line'; start: Vec; a0: Vec; b0: Vec; moved: boolean }
export function beginMeasureDrag(ed: Editor, m: Measure, part: 'a' | 'b' | 'line', world: Vec): MeasureDrag {
  ed.snapper.prepare([`__ms:${m.id}`], ed.viewport.visibleWorld());
  measureState.sel = m.id;
  // Picking a measurement leaves the objects alone: Delete then removes the measurement.
  if (ed.store.selection.length) ed.store.setSelection([]); else ed.store.emit('selection');
  return { id: m.id, part, start: { ...world }, a0: { ...m.a }, b0: { ...m.b }, moved: false };
}
export function moveMeasureDrag(ed: Editor, d: MeasureDrag, world: Vec, alt: boolean, shift: boolean) {
  const m = measuresOf(ed).find((x) => x.id === d.id);
  if (!m) return;
  if (!d.moved && Math.hypot(world.x - d.start.x, world.y - d.start.y) * ed.viewport.zoom < 3) return;
  d.moved = true;
  const zoom = ed.viewport.zoom;
  if (d.part === 'line') {
    // The grabbed spot follows the pointer and snaps; the ends then snap too when one of them is nearer a target.
    let dx = world.x - d.start.x, dy = world.y - d.start.y;
    if (shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    const a = { x: d.a0.x + dx, y: d.a0.y + dy }, b = { x: d.b0.x + dx, y: d.b0.y + dy };
    const sa = ed.snapper.snapDrag(a, zoom, { bypass: alt, what: 'measure' });
    const sb = ed.snapper.snapDrag(b, zoom, { bypass: alt, what: 'measure' });
    const da = Math.hypot(sa.p.x - a.x, sa.p.y - a.y), db = Math.hypot(sb.p.x - b.x, sb.p.y - b.y);
    const useA = sa.hint && (!sb.hint || da <= db);
    const off = useA ? { x: sa.p.x - a.x, y: sa.p.y - a.y } : sb.hint ? { x: sb.p.x - b.x, y: sb.p.y - b.y } : { x: 0, y: 0 };
    ed.snapper.hint = useA ? sa.hint ?? null : sb.hint ?? null;
    ed.overlay.lines = useA ? sa.lines : sb.lines;
    m.a = { x: a.x + off.x, y: a.y + off.y }; m.b = { x: b.x + off.x, y: b.y + off.y };
  } else {
    const other = d.part === 'a' ? m.b : m.a;
    let p = shift ? constrainAngle(other, world) : world;
    const sp = ed.snapper.snapDrag(p, zoom, { bypass: alt || shift, what: 'measure', from: other });
    p = sp.p;
    ed.overlay.lines = sp.lines;
    m[d.part] = { ...p };
  }
  ed.store.metaChanged();
  ed.status(`${m.name}: ${lenText(ed, Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y))} · ${angleOf(m.a, m.b)}°${ed.snapper.hint ? ' · ' + ed.snapper.hint.text : ''} · Shift: 15° steps · Alt: no snapping`);
  ed.requestRender();
}
export function endMeasureDrag(ed: Editor, d: MeasureDrag) {
  ed.overlay.lines = []; ed.snapper.hint = null;
  if (d.moved) { ed.store.emit('change'); ed.store.commit('Move measurement'); }
  ed.requestRender();
}

/** A kept measurement's right-click menu items (canvas and Layers panel). */
export function measureMenu(ed: Editor, m: Measure, rename: (m: Measure) => void): import('../ui/ctxmenu').CtxItem[] {
  const s = ed.store;
  const done = (lbl: string) => { s.emit('change'); s.commit(lbl); ed.requestRender(); };
  return [
    { head: m.name },
    { label: 'Rename…', icon: 'edit', run: () => rename(m) },
    { label: m.locked ? 'Unlock' : 'Lock', icon: m.locked ? 'unlock' : 'lock', run: () => { m.locked = !m.locked; done(m.locked ? 'Lock measurement' : 'Unlock measurement'); } },
    { label: m.hidden ? 'Show' : 'Hide', icon: m.hidden ? 'eye' : 'eyeOff', run: () => { m.hidden = !m.hidden; done(m.hidden ? 'Hide measurement' : 'Show measurement'); } },
    { label: m.guide ? 'Stop being a guide line' : 'Make it a guide line', icon: 'guides', check: !!m.guide, run: () => setMeasureGuides(ed, [m.id], !m.guide) },
    { label: 'Swap ends', icon: 'reverse', run: () => { const a = m.a; m.a = m.b; m.b = a; done('Swap measurement ends'); } },
    { label: 'Make a guide line…', icon: 'guides', sub: [
      { label: 'Vertical guide at the start', run: () => { s.doc.guides.push({ id: uid('g'), axis: 'x', pos: m.a.x }); done('Add guide'); } },
      { label: 'Horizontal guide at the start', run: () => { s.doc.guides.push({ id: uid('g'), axis: 'y', pos: m.a.y }); done('Add guide'); } },
      { label: 'Vertical guide at the end', run: () => { s.doc.guides.push({ id: uid('g'), axis: 'x', pos: m.b.x }); done('Add guide'); } },
      { label: 'Horizontal guide at the end', run: () => { s.doc.guides.push({ id: uid('g'), axis: 'y', pos: m.b.y }); done('Add guide'); } },
    ] },
    { label: 'Copy length', icon: 'copy', run: () => { void navigator.clipboard?.writeText(lenText(ed, Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y))); } },
    null,
    { label: 'Delete measurement', icon: 'trash', run: () => removeMeasure(ed, m.id) },
    { label: 'Delete all measurements', icon: 'trash', run: () => clearMeasures(ed) },
    { label: 'Make every measurement a guide line', icon: 'guides', run: () => setMeasureGuides(ed, null, true) },
  ];
}
