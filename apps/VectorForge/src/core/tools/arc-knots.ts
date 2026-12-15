// Inkscape's ellipse knots (src/ui/shape-editor-knotholders.cpp, ArcKnotHolder), 1:1, shown by the Ellipse tool and
// the Node tool on selected ellipses:
//   • start / end (circles): drag around the ellipse. With the pointer well inside (under 0.75 of the radius) the
//     shape becomes an open arc, well outside (over 1.25) a slice (pie); in between it keeps what it is, so it
//     doesn't flicker. Ctrl: 15° steps (12 per half turn). Alt: the other end moves with it (keeps the gap).
//     Shift+click: a whole ellipse again.
//   • rx / ry (squares): the radii, around the center. Ctrl: a circle (both radii the same).
//   • center (×): moves the ellipse.
import { held } from '../bindings';
import { apply, invert, multiply, transformToMatrix, type Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo } from '../editor';
import type { EllipseNode } from '@forge/drawing/model/types';
import { COLORS, drawNode } from './draw';

export type ArcKnot = 'start' | 'end' | 'rx' | 'ry' | 'center';
export interface ArcDrag { id: string; which: ArcKnot; moved: boolean; grab?: Vec; t0?: EllipseNode['transform'] }

const ell = (ed: Editor, id: string) => ed.store.get(id) as EllipseNode | undefined;
/** Selected ellipses (they show their knots). */
export const knotEllipses = (ed: Editor): string[] => ed.store.selection.filter((id) => ed.store.get(id)?.type === 'ellipse');

/** A knot's place in the ellipse's own coordinates. */
export function knotPoint(n: EllipseNode, which: ArcKnot): Vec {
  const rx = n.w / 2, ry = n.h / 2;
  if (which === 'center') return { x: rx, y: ry };
  if (which === 'rx') return { x: n.w, y: ry };
  if (which === 'ry') return { x: rx, y: 0 };
  const a = (((which === 'start' ? n.start : n.end) ?? 0) * Math.PI) / 180;
  return { x: rx + rx * Math.cos(a), y: ry + ry * Math.sin(a) };
}
const toScreen = (ed: Editor, id: string, p: Vec) => ed.viewport.toScreen(apply(ed.store.worldMatrix(id), p));

/** The knot under the pointer (start and end first, as Inkscape stacks them on top). */
export function hitArcKnot(ed: Editor, screen: Vec, which: ArcKnot[] = ['start', 'end', 'rx', 'ry', 'center']): { id: string; which: ArcKnot } | null {
  for (const id of knotEllipses(ed)) {
    const n = ell(ed, id)!;
    for (const w of which) { const p = toScreen(ed, id, knotPoint(n, w)); if (Math.hypot(p.x - screen.x, p.y - screen.y) <= 7) return { id, which: w }; }
  }
  return null;
}

/** Inkscape's sp_genericellipse_side: 1 well inside, −1 well outside, 0 near the outline. */
function side(n: EllipseNode, q: Vec): number {
  const dx = (q.x - n.w / 2) / (n.w / 2 || 1), dy = (q.y - n.h / 2) / (n.h / 2 || 1), s = dx * dx + dy * dy;
  return s < 0.75 ? 1 : s > 1.25 ? -1 : 0;
}

/** Start (start, end) normalized like Inkscape's SPGenericEllipse::normalize: start in 0…360, end after it. */
function normalize(start: number, end: number): [number, number] {
  let s = ((start % 360) + 360) % 360, e = ((end % 360) + 360) % 360;
  if (Math.abs(s - e) < 1e-9 && start !== end) e = s; // a full turn apart: whole
  if (s === 360) s = 0;
  return [s, e];
}

/** Move a knot to the pointer. */
export function dragArcKnot(ed: Editor, d: ArcDrag, e: PointerInfo) {
  const s = ed.store, n = ell(ed, d.id);
  if (!n) return;
  d.moved = true;
  if (d.which === 'center') {
    // Pointer movement in the parent's space (the node's world matrix without its own transform).
    const g = d.grab!, t0 = d.t0!, inv = invert(multiply(s.worldMatrix(d.id), invert(transformToMatrix(n.transform))));
    const a = apply(inv, g), b = apply(inv, ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free).p);
    s.update(d.id, { transform: { ...t0, x: t0.x + b.x - a.x, y: t0.y + b.y - a.y } } as never);
    ed.status('Move the ellipse');
    return;
  }
  const q = apply(invert(s.worldMatrix(d.id)), e.world);
  if (d.which === 'rx' || d.which === 'ry') {
    // Radii around the center: the center stays where it is in the parent.
    const M = transformToMatrix(n.transform), C = apply(M, { x: n.w / 2, y: n.h / 2 });
    let rx = n.w / 2, ry = n.h / 2;
    if (d.which === 'rx') rx = Math.max(0.01, Math.abs(q.x - n.w / 2)); else ry = Math.max(0.01, Math.abs(q.y - n.h / 2));
    if (e.constrain) { if (d.which === 'rx') ry = rx; else rx = ry; }
    const W = rx * 2, H = ry * 2;
    s.update(d.id, { w: W, h: H, transform: { ...n.transform, x: C.x - W / 2, y: C.y - H / 2, pivotX: W / 2, pivotY: H / 2 } } as never);
    ed.status(`Rx ${Math.round(rx * 100) / 100} · Ry ${Math.round(ry * 100) / 100}${e.constrain ? ' · circle' : ' · Ctrl: circle'}`);
    return;
  }
  // Start / end: Inkscape sets the open / closed type from where the pointer is.
  const sd = side(n, q);
  const arc = sd === 1 ? 'arc' : sd === -1 ? 'slice' : n.arc ?? 'slice';
  const ux = (q.x - n.w / 2) / (n.w / 2 || 1), uy = (q.y - n.h / 2) / (n.h / 2 || 1);
  let ang = (Math.atan2(uy, ux) * 180) / Math.PI;
  const was = (d.which === 'start' ? n.start : n.end) ?? 0, other = (d.which === 'start' ? n.end : n.start) ?? 0;
  if (e.constrain) ang = Math.round(ang / 15) * 15;
  const offset = was - ang;
  // Maintain the gap (Alt): the other end follows.
  const otherNew = held('arc.gap', e) ? other - offset : other;
  const [a0, a1] = normalize(d.which === 'start' ? ang : otherNew, d.which === 'start' ? otherNew : ang);
  s.update(d.id, { start: a0, end: a1, arc } as never);
  const typeName = arc === 'arc' ? 'open arc (pointer inside)' : arc === 'slice' ? 'slice (pointer outside)' : 'chord';
  ed.status(`${d.which === 'start' ? 'Start' : 'End'} ${Math.round((d.which === 'start' ? a0 : a1) * 10) / 10}° · ${typeName} · Ctrl: 15° steps · Alt: keep the gap · Shift+click: whole`);
}

/** Press on a knot: returns the drag (Shift+click on start / end makes it whole at once). */
export function pressArcKnot(ed: Editor, hit: { id: string; which: ArcKnot }, e: PointerInfo): ArcDrag | null {
  const n = ell(ed, hit.id);
  if (!n) return null;
  if (held('arc.whole', e) && (hit.which === 'start' || hit.which === 'end')) {
    ed.store.update(hit.id, { start: undefined, end: undefined } as never);
    ed.store.commit('Whole ellipse');
    return null;
  }
  return { ...hit, moved: false, grab: e.world, t0: { ...n.transform } };
}

export function releaseArcKnot(ed: Editor, d: ArcDrag) {
  if (!d.moved) return;
  const n = ell(ed, d.id);
  // Start and end on the same angle: a whole ellipse again (Inkscape draws it closed).
  if (n && n.start !== undefined && n.end !== undefined && Math.abs(n.start - n.end) < 0.01) ed.store.update(d.id, { start: undefined, end: undefined } as never);
  ed.store.commit(d.which === 'center' ? 'Move ellipse' : d.which === 'rx' || d.which === 'ry' ? 'Ellipse radius' : 'Arc');
}

/** Inkscape's knots: circles for start / end, squares for the radii, a cross at the center. */
export function drawArcKnots(ed: Editor, ctx: CanvasRenderingContext2D, hover: { id: string; which: ArcKnot } | null, active: ArcDrag | null) {
  const k = ed.dpr, s = ed.cues.handleSize;
  for (const id of knotEllipses(ed)) {
    const n = ell(ed, id)!;
    const D = (p: Vec) => { const q = toScreen(ed, id, p); return { x: q.x * k, y: q.y * k }; };
    const hot = (w: ArcKnot) => (hover?.id === id && hover.which === w) || (active?.id === id && active.which === w);
    drawNode(ctx, D(knotPoint(n, 'rx')), 'square', hot('rx'), k * s);
    drawNode(ctx, D(knotPoint(n, 'ry')), 'square', hot('ry'), k * s);
    const c = D(knotPoint(n, 'center')), r = 4 * k * s;
    ctx.save(); ctx.strokeStyle = hot('center') ? COLORS.accent : '#000000'; ctx.lineWidth = 1.5 * k;
    ctx.beginPath(); ctx.moveTo(c.x - r, c.y - r); ctx.lineTo(c.x + r, c.y + r); ctx.moveTo(c.x + r, c.y - r); ctx.lineTo(c.x - r, c.y + r); ctx.stroke();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.6 * k; ctx.stroke(); ctx.restore();
    drawNode(ctx, D(knotPoint(n, 'end')), 'circle', hot('end'), k * s);
    drawNode(ctx, D(knotPoint(n, 'start')), 'circle', hot('start'), k * s);
  }
}

