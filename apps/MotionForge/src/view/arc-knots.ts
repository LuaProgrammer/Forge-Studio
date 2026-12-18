// VectorForge's ellipse knots (Inkscape's), shown by the Ellipse tool and the Node tool on a selected ellipse:
//   • start / end (circles): drag around the ellipse. Well inside it (under 0.75 of the radius) the shape becomes an
//     open arc, well outside (over 1.25) a slice (pie); in between it keeps what it is. Ctrl: 15° steps. Alt: the
//     other end moves with it. Shift+click: a whole ellipse again.
//   • rx / ry (squares): the radii, around the center. Ctrl: a circle.
//   • center (×): moves the ellipse.
// The angles are ordinary properties, so they keyframe like any other.
import { setValue } from '../anim/keyframes';
import { commit } from '../core/history';
import { evalLayer, isAnimated } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { layerWorld } from '@forge/motion/render/geometry';
import { S } from '../state/app-state';
import { cssVar } from '../ui/theme';
import { View } from './viewport';

export type ArcKnot = 'start' | 'end' | 'rx' | 'ry' | 'center';
export interface ArcDrag { L: any; which: ArcKnot; moved: boolean; c0: number[]; pos0: number[]; inv: DOMMatrix }
const round1 = (v: number) => Math.round(v * 10) / 10;
export const isEllipse = (L: any) => L?.type === 'shape' && L.kind === 'ellipse' && !L.locked && L.visible;

/** A knot's place in the layer's own coordinates (the ellipse is centered on the origin). */
function knotPoint(ev: any, which: ArcKnot): number[] {
  const rx = ev.size[0] / 2, ry = ev.size[1] / 2;
  if (which === 'center') return [0, 0];
  if (which === 'rx') return [rx, 0];
  if (which === 'ry') return [0, -ry];
  const a = ((which === 'start' ? ev.arcStart : ev.arcEnd) || 0) * Math.PI / 180;
  return [rx * Math.cos(a), ry * Math.sin(a)];
}
function screen(L: any, ev: any, which: ArcKnot) {
  const p = knotPoint(ev, which), q = layerWorld(L, S.t, ev).transformPoint(new DOMPoint(p[0], p[1]));
  return View.c2s(q.x, q.y);
}

/** The knot under the pointer (start and end first, as Inkscape stacks them on top). */
export function hitArcKnot(L: any, sx: number, sy: number): ArcKnot | null {
  if (!isEllipse(L)) return null;
  const ev = evalLayer(L, S.t);
  for (const w of ['start', 'end', 'rx', 'ry', 'center'] as ArcKnot[]) { const p = screen(L, ev, w); if (Math.hypot(p[0] - sx, p[1] - sy) <= 7) return w; }
  return null;
}

/** Press on a knot: the drag (Shift+click on start / end makes it whole at once). */
export function pressArcKnot(L: any, which: ArcKnot, c: number[], shift: boolean): ArcDrag | null {
  if (shift && (which === 'start' || which === 'end')) {
    setValue(L, 'arcStart', 0); setValue(L, 'arcEnd', 0);
    commit('Whole ellipse');
    return null;
  }
  const ev = evalLayer(L, S.t);
  return { L, which, moved: false, c0: c, pos0: [...ev.position], inv: layerWorld(L, S.t, ev).inverse() };
}

const norm = (a: number) => ((a % 360) + 360) % 360;

export function dragArcKnot(d: ArcDrag, c: number[], mods: { ctrl: boolean; alt: boolean }): string {
  const L = d.L;
  d.moved = true;
  if (d.which === 'center') {
    const move = View.toParentDelta(L, [c[0] - d.c0[0], c[1] - d.c0[1]]);
    setValue(L, 'position', [Math.round((d.pos0[0] + move[0]) * 100) / 100, Math.round((d.pos0[1] + move[1]) * 100) / 100]);
    return 'Move the ellipse';
  }
  const m = d.inv.transformPoint(new DOMPoint(c[0], c[1])), ev = evalLayer(L, S.t);
  let rx = ev.size[0] / 2, ry = ev.size[1] / 2;
  if (d.which === 'rx' || d.which === 'ry') {
    if (d.which === 'rx') rx = Math.max(0.5, Math.abs(m.x)); else ry = Math.max(0.5, Math.abs(m.y));
    if (mods.ctrl) { if (d.which === 'rx') ry = rx; else rx = ry; }
    setValue(L, 'size', [round1(rx * 2), round1(ry * 2)]);
    return `Rx ${round1(rx)} · Ry ${round1(ry)}${mods.ctrl ? ' · circle' : ' · Ctrl: circle'}`;
  }
  // Start / end: where the pointer is (inside / outside) decides open arc or slice.
  const ux = m.x / (rx || 1), uy = m.y / (ry || 1), s = ux * ux + uy * uy;
  const arc = s < 0.75 ? 'arc' : s > 1.25 ? 'slice' : L.arcType ?? 'slice';
  let ang = Math.atan2(uy, ux) * 180 / Math.PI;
  if (mods.ctrl) ang = Math.round(ang / 15) * 15;
  const me = d.which === 'start' ? 'arcStart' : 'arcEnd', other = d.which === 'start' ? 'arcEnd' : 'arcStart';
  const was = evalProp(L, me, S.t) || 0, oth = evalProp(L, other, S.t) || 0;
  // A keyframed angle keeps turning the way it was going; a plain one reads 0…360 like Inkscape.
  const near = (a: number, ref: number) => a + Math.round((ref - a) / 360) * 360;
  const value = isAnimated(L, me) ? near(ang, was) : norm(ang);
  setValue(L, me, round1(value));
  if (mods.alt) setValue(L, other, round1(isAnimated(L, other) ? oth + (value - was) : norm(oth + (value - was))));
  L.arcType = arc;
  return `${d.which === 'start' ? 'Start' : 'End'} ${round1(value)}° · ${arc === 'arc' ? 'open arc (pointer inside)' : arc === 'slice' ? 'slice (pointer outside)' : 'chord'} · Ctrl: 15° steps · Alt: keep the gap · Shift+click: whole`;
}

export function releaseArcKnot(d: ArcDrag) {
  if (!d.moved) return;
  commit(d.which === 'center' ? 'Move ellipse' : d.which === 'rx' || d.which === 'ry' ? 'Ellipse radius' : 'Arc');
}

/** Inkscape's knots: circles for start / end, squares for the radii, a cross at the center. */
export function drawArcKnots(x: CanvasRenderingContext2D, L: any, hot: ArcKnot | null) {
  if (!isEllipse(L)) return;
  const ev = evalLayer(L, S.t), acc = cssVar('accent');
  const paint = (w: ArcKnot, round: boolean) => {
    const [px, py] = screen(L, ev, w);
    x.beginPath(); if (round) x.arc(px, py, 4.5, 0, Math.PI * 2); else x.rect(px - 4, py - 4, 8, 8);
    x.fillStyle = hot === w ? acc : '#ffffff'; x.fill(); x.strokeStyle = hot === w ? '#ffffff' : acc; x.lineWidth = 1.5; x.stroke();
  };
  x.save();
  paint('rx', false); paint('ry', false);
  const [cx, cy] = screen(L, ev, 'center');
  x.beginPath(); x.moveTo(cx - 4, cy - 4); x.lineTo(cx + 4, cy + 4); x.moveTo(cx + 4, cy - 4); x.lineTo(cx - 4, cy + 4);
  x.strokeStyle = hot === 'center' ? acc : '#000000'; x.lineWidth = 3; x.stroke(); x.strokeStyle = '#ffffff'; x.lineWidth = 1.2; x.stroke();
  paint('end', true); paint('start', true);
  x.restore();
}
