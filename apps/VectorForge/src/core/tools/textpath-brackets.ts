// The start and end brackets of a text along a path (Illustrator's): with one such text selected, the Selection tool
// shows them on the path; drag one along the path to move where the text starts or ends.
import type { Editor } from '../editor';
import type { TextNode, VNode } from '@forge/drawing/model/types';
import { apply, applyVec, invert, type Vec } from '@forge/drawing/math/matrix';
import { topLevelSelection } from '@forge/drawing/commands';
import { frameAt, nearestArc, pathFrame } from '@forge/drawing/geometry/textpath';
import { COLORS } from './draw';

export interface Bracket { id: string; which: 'start' | 'end'; world: Vec; up: Vec; along: Vec }

/** The brackets of the selected text on a path (none unless exactly one such text is selected). */
export function textBrackets(ed: Editor): Bracket[] {
  const s = ed.store, ids = topLevelSelection(s);
  if (ids.length !== 1) return [];
  const t = s.get(ids[0]);
  if (t?.type !== 'text' || !t.onPath) return [];
  const f = pathFrame(s, t);
  if (!f) return [];
  const m = s.worldMatrix(t.id), out: Bracket[] = [];
  for (const which of ['start', 'end'] as const) {
    const { p, t: tg } = frameAt(f, ((which === 'start' ? t.onPath.start : t.onPath.end) / 100) * f.L);
    const up = applyVec(m, { x: tg.y, y: -tg.x }), along = applyVec(m, tg);
    const lu = Math.hypot(up.x, up.y) || 1, la = Math.hypot(along.x, along.y) || 1;
    out.push({ id: t.id, which, world: apply(m, p), up: { x: up.x / lu, y: up.y / lu }, along: { x: along.x / la, y: along.y / la } });
  }
  return out;
}

export function hitBracket(ed: Editor, screen: Vec): Bracket | null {
  for (const b of textBrackets(ed)) {
    // The bracket is a short bar across the path: hit anywhere along it.
    const z = ed.viewport.zoom;
    for (let k = -1; k <= 1; k += 0.25) {
      const q = ed.viewport.toScreen({ x: b.world.x + b.up.x * k * 12 / z, y: b.world.y + b.up.y * k * 12 / z });
      if (Math.hypot(q.x - screen.x, q.y - screen.y) <= 6) return b;
    }
  }
  return null;
}

/** Move a bracket to the path point nearest the pointer (the start stays before the end). */
export function dragBracket(ed: Editor, b: Bracket, world: Vec) {
  const s = ed.store, t = s.get<TextNode>(b.id);
  if (!t?.onPath) return;
  const f = pathFrame(s, t);
  if (!f) return;
  const pct = (nearestArc(f, apply(invert(s.worldMatrix(t.id)), world)) / f.L) * 100;
  const op = t.onPath;
  const next = b.which === 'start' ? { start: Math.max(0, Math.min(op.end - 0.5, pct)) } : { end: Math.min(100, Math.max(op.start + 0.5, pct)) };
  s.update(t.id, { onPath: { ...op, ...next } } as Partial<VNode>);
  ed.status(`${b.which === 'start' ? 'Start' : 'End'} ${Math.round((b.which === 'start' ? next.start! : next.end!) * 10) / 10}%`);
}

export function drawBrackets(ed: Editor, ctx: CanvasRenderingContext2D, active?: 'start' | 'end') {
  const k = ed.dpr;
  for (const b of textBrackets(ed)) {
    const c = ed.viewport.toScreen(b.world), L = 12, F = 6;
    // A ⌐-shaped bracket: a bar across the path with its foot pointing at the text.
    const dir = b.which === 'start' ? 1 : -1;
    const A = { x: c.x + b.up.x * L, y: c.y + b.up.y * L }, B = { x: c.x - b.up.x * L * 0.5, y: c.y - b.up.y * L * 0.5 };
    ctx.beginPath();
    ctx.moveTo(A.x * k + b.along.x * F * dir * k, A.y * k + b.along.y * F * dir * k);
    ctx.lineTo(A.x * k, A.y * k);
    ctx.lineTo(B.x * k, B.y * k);
    ctx.lineTo(B.x * k + b.along.x * F * dir * k, B.y * k + b.along.y * F * dir * k);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4 * k; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = active === b.which ? COLORS.accent : COLORS.accent; ctx.lineWidth = (active === b.which ? 2.6 : 2) * k; ctx.stroke();
    ctx.beginPath(); ctx.arc(c.x * k, c.y * k, 2.6 * k, 0, Math.PI * 2); ctx.fillStyle = COLORS.accent; ctx.fill();
  }
}
