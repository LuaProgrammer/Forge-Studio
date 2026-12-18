// VectorForge's text width handle (the Type tool, and any text being typed into): a small bar on the right edge of the
// selected text. Drag it sideways to make the lines longer or shorter: the text becomes a text box and its words flow
// onto more or fewer lines, the left edge staying where it is. Alt+click it to go back to point text.
import { setValue } from '../anim/keyframes';
import { commit } from '../core/history';
import { evalLayer } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { layerWorld, textLayout } from '@forge/motion/render/geometry';
import { S, layerById, selLayer, selLayers } from '../state/app-state';
import { cssVar } from '../ui/theme';
import { View } from '../view/viewport';

/** The text the handle belongs to: the one being typed into, or the one selected with the Type tool. */
export function widthTarget() {
  const L = S.textEdit ? layerById(S.textEdit) : S.tool === 'text' && selLayers().length === 1 ? selLayer() : null;
  return L && L.type === 'text' && !L.locked && L.visible ? L : null;
}
/** Where the handle sits (screen), a little outside the right edge so typing never covers it. */
function at(L: any) {
  const ev = evalLayer(L, S.t), tl = textLayout(L, ev), M = layerWorld(L, S.t, ev);
  const q = M.transformPoint(new DOMPoint(tl.x + tl.W, tl.y + tl.H / 2)), [x, y] = View.c2s(q.x, q.y);
  const ang = Math.atan2(M.b, M.a);
  return { x: x + Math.cos(ang) * 7, y: y + Math.sin(ang) * 7, ang };
}
export function hitTextWidth(sx: number, sy: number) {
  const L = widthTarget();
  if (!L) return null;
  const p = at(L);
  return Math.hypot(p.x - sx, p.y - sy) <= 8 ? L : null;
}

export interface WidthDrag { L: any; left: number; top: number; M0: DOMMatrix; pos0: number[]; moved: boolean }
export function beginTextWidth(L: any): WidthDrag {
  const ev = evalLayer(L, S.t), tl = textLayout(L, ev);
  return { L, left: tl.x, top: tl.y, M0: layerWorld(L, S.t, ev), pos0: [...ev.position], moved: false };
}
/** Put the layer so the left edge (and the first line) are where they were before the box changed. */
function keepLeft(d: WidthDrag) {
  setValue(d.L, 'position', d.pos0);
  const ev = evalLayer(d.L, S.t), tl = textLayout(d.L, ev), M = layerWorld(d.L, S.t, ev);
  const was = d.M0.transformPoint(new DOMPoint(d.left, d.top)), now = M.transformPoint(new DOMPoint(tl.x, tl.y));
  const move = View.toParentDelta(d.L, [was.x - now.x, was.y - now.y]);
  setValue(d.L, 'position', [Math.round((d.pos0[0] + move[0]) * 100) / 100, Math.round((d.pos0[1] + move[1]) * 100) / 100]);
}

export function moveTextWidth(d: WidthDrag, c: number[], shift: boolean) {
  d.moved = true;
  const q = d.M0.inverse().transformPoint(new DOMPoint(c[0], c[1]));
  let w = Math.max(evalProp(d.L, 'fontSize', S.t) * 0.6, q.x - d.left);
  if (shift) w = Math.round(w / 10) * 10;
  w = Math.round(w * 100) / 100;
  d.L.boxWidth = w;
  if (!d.L.boxHeight) d.L.boxHeight = textLayout(d.L, evalLayer(d.L, S.t)).H;
  keepLeft(d);
  return w;
}
export function releaseTextWidth(d: WidthDrag) { if (d.moved) commit('Text box width'); }

/** Back to point text: lines break only where Enter was pressed. */
export function pointText(L: any) {
  const d = beginTextWidth(L);
  delete L.boxWidth; delete L.boxHeight;
  L.flow = 'down';
  keepLeft(d);
  commit('Point text');
}

export function drawTextWidth(x: CanvasRenderingContext2D, hot: boolean) {
  const L = widthTarget();
  if (!L) return;
  const p = at(L), acc = cssVar('accent');
  x.save();
  x.translate(p.x, p.y); x.rotate(p.ang);
  x.fillStyle = L.boxWidth ? acc : '#ffffff'; x.strokeStyle = L.boxWidth ? '#ffffff' : acc; x.lineWidth = 1;
  x.fillRect(-2.5, -7, 5, 14); x.strokeRect(-2.5, -7, 5, 14);
  if (hot) { x.fillStyle = acc; for (const s of [-1, 1]) { x.beginPath(); x.moveTo(s * 7, -3.5); x.lineTo(s * 11, 0); x.lineTo(s * 7, 3.5); x.closePath(); x.fill(); } }
  x.restore();
}
