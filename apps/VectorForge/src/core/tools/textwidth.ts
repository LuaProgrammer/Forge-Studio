// The text width handle (Type tool, and any text being typed into; like Illustrator's area-type handle): a small handle on the right
// edge of the selected text. Drag it sideways to make the line longer or shorter: the text becomes a text box
// (`boxWidth`) and its words flow onto more or fewer lines. The left edge stays where it is. Alt+click it to go back
// to point text (lines break only where Enter was pressed).
import type { Editor } from '../editor';
import type { TextNode } from '@forge/drawing/model/types';
import { apply, invert, type Vec } from '@forge/drawing/math/matrix';
import { localBounds } from '@forge/drawing/geometry/compute';
import { COLORS } from './draw';

/** The text open for typing (set by the canvas): its handle shows whatever the tool. */
export const textWidthState = { editing: null as string | null };

/** The selected text (one, not on a path) the handle belongs to, with its handle's page point. */
export function textWidthTarget(ed: Editor): { id: string; n: TextNode; at: Vec } | null {
  const s = ed.store;
  const id = textWidthState.editing ?? (ed.tool?.id === 'text' && s.selection.length === 1 ? s.selection[0] : null);
  if (!id) return null;
  const n = s.get<TextNode>(id);
  if (!n || n.type !== 'text' || n.onPath || n.inShape || n.locked || s.isLocked?.(id)) return null;
  const b = localBounds(s, id);
  if (!b) return null;
  return { id, n, at: apply(s.worldMatrix(id), { x: b.x + b.w, y: b.y + b.h / 2 }) };
}

/** True when the screen point is on the handle. */
export function hitTextWidth(ed: Editor, screen: Vec): ReturnType<typeof textWidthTarget> {
  const t = textWidthTarget(ed);
  if (!t) return null;
  const p = ed.viewport.toScreen(t.at);
  return Math.abs(p.x - screen.x) <= 7 && Math.abs(p.y - screen.y) <= 9 ? t : null;
}

export interface TextWidthDrag { id: string; left: number; startW: number }
export function beginTextWidth(ed: Editor, id: string): TextWidthDrag | null {
  const b = localBounds(ed.store, id);
  return b ? { id, left: b.x, startW: b.w } : null;
}

/** Drag to `world`: the box is as wide as from its left edge to the pointer (at least one letter wide). */
export function moveTextWidth(ed: Editor, d: TextWidthDrag, world: Vec, shift = false) {
  const s = ed.store, n = s.get<TextNode>(d.id);
  if (!n) return 0;
  const q = apply(invert(s.worldMatrix(d.id)), world);
  let w = Math.max(n.fontSize * 0.6, q.x - d.left);
  if (shift) w = Math.round(w / 10) * 10;
  w = Math.round(w * 100) / 100;
  s.update(d.id, { boxWidth: w } as Partial<TextNode>, true);
  keepLeft(ed, d);
  s.emit('change');
  return w;
}

/** A box can start somewhere else than the point text did (centered or right-aligned text): move it back. */
function keepLeft(ed: Editor, d: TextWidthDrag) {
  const s = ed.store, b = localBounds(s, d.id), n = s.get<TextNode>(d.id);
  if (!b || !n || Math.abs(b.x - d.left) < 1e-6) return;
  const m = s.worldMatrix(d.id), pm = invert(s.parentWorld(d.id));
  // The shift in the text's own space, through its placement, into the parent's space.
  const a = apply(m, { x: b.x, y: 0 }), c = apply(m, { x: d.left, y: 0 });
  const pa = apply(pm, a), pc = apply(pm, c);
  s.update(d.id, { transform: { ...n.transform, x: n.transform.x + pc.x - pa.x, y: n.transform.y + pc.y - pa.y } }, true);
}

/** Back to point text. */
export function pointText(ed: Editor, id: string) {
  const s = ed.store, d = beginTextWidth(ed, id);
  s.update(id, { boxWidth: undefined } as Partial<TextNode>, true);
  if (d) keepLeft(ed, d);
  s.emit('change'); s.commit('Point text');
}

/** The handle: a small bar with arrows on the right edge (filled when the text is a box). */
export function drawTextWidth(ctx: CanvasRenderingContext2D, ed: Editor, hot: boolean) {
  const t = textWidthTarget(ed);
  if (!t) return;
  const k = ed.dpr, p = ed.viewport.toScreen(t.at), x = p.x * k, y = p.y * k;
  const m = ed.store.worldMatrix(t.id), ang = Math.atan2(m[1], m[0]);
  ctx.save();
  ctx.translate(x, y); ctx.rotate(ang);
  const w = 5 * k, hh = 14 * k;
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(-w / 2 - k, -hh / 2 - k, w + 2 * k, hh + 2 * k);
  ctx.fillStyle = t.n.boxWidth ? COLORS.accent : '#ffffff';
  ctx.strokeStyle = t.n.boxWidth ? '#ffffff' : COLORS.accent; ctx.lineWidth = k;
  ctx.fillRect(-w / 2, -hh / 2, w, hh); ctx.strokeRect(-w / 2 + 0.5, -hh / 2 + 0.5, w - 1, hh - 1);
  if (hot) {
    // Little arrows either side: it moves sideways.
    ctx.fillStyle = COLORS.accent;
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * 7 * k, -3.5 * k); ctx.lineTo(s * 11 * k, 0); ctx.lineTo(s * 7 * k, 3.5 * k); ctx.closePath(); ctx.fill(); }
  }
  ctx.restore();
}
