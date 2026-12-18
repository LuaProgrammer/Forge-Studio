// Quick mask (like Substance's): paint where something should go before it exists. Turning it on puts a see-through red
// layer on top of the stack, its black mask selected; the brush paints white into it. Turning it off keeps that mask, and
// the next layer, fill, material, smart material or folder you add takes it as its mask. It is never saved or exported.
import { S, Layer, Mask, FillLayer, findLayer } from '../core/state';
import { TS } from './sets';
import { bus, h } from '../util';
import { newFillLayer, newMask, disposeLayer, disposeMask, deleteLayerSilently, quickHooks } from './layers';
import { markAll, view } from '../core/core';
import { toast } from '../ui/toast';
import { icon } from '../ui/icons';

export const QM = { L: null as FillLayer | null, mask: null as Mask | null, set: -1, prev: null as null | { a: number | null; t: typeof S.target; e: number | null; tool: string | null; mv: number } };
export const quickOn = () => !!QM.L;
export const quickWaiting = () => !QM.L && !!QM.mask;
const PAINTS = ['brush', 'eraser', 'path', 'poly', 'gradient', 'cfill', 'particle'];

/** On: the red layer with the mask (the one kept from before, or a new black one). Off: the mask is kept for the next layer. */
export function toggleQuickMask(setTool: (t: string) => void, select: (L: Layer | null, t?: 'content' | 'mask', e?: number | null) => void) {
  if (QM.L) { quickOff(select, setTool); return; }
  if (QM.mask && QM.set !== TS.cur) { disposeMask(QM.mask); QM.mask = null; }
  const L = newFillLayer('Quick mask');
  (L as any).quick = true;
  const ch = L.fill.ch; ch.color.v = '#ff2d3c'; ch.color.useMap = false; ch.rough.on = false; ch.metal.on = false;
  L.cho.color = 0.5;
  L.mask = QM.mask ?? newMask(0); L.mask.dirty = true; QM.mask = null;
  const tool = PAINTS.includes(S.tool) ? null : S.tool;   // the tool to go back to
  QM.prev = { a: S.active, t: S.target, e: S.effect, tool, mv: S.brush.maskValue };
  S.layers.push(L); QM.L = L; QM.set = TS.cur;
  if (tool) setTool('brush');
  S.brush.maskValue = 1; bus.emit('brush-material');
  select(L, 'mask', L.mask.effects.find((e) => e.type === 'paint')?.id ?? null);
  markAll(); bus.emit('layers'); bus.emit('quickmask');
  toast('Quick mask: paint where the next layer should show (X paints black). Shift+Q again when done.', 'ok', undefined, 4500);
}
function quickOff(select: (L: Layer | null, t?: 'content' | 'mask', e?: number | null) => void, setTool?: (t: string) => void) {
  const L = QM.L!; const m = L.mask; L.mask = null;
  deleteLayerSilently(L); disposeLayer(L); QM.L = null;
  const painted = !!m && m.effects.length > 0;
  if (painted) QM.mask = m; else disposeMask(m);
  const p = QM.prev; QM.prev = null;
  if (p) { S.brush.maskValue = p.mv; if (p.tool && setTool) setTool(p.tool); const back = p.a != null ? findLayer(p.a)?.L ?? null : null; select(back, back ? p.t : 'content', back ? p.e : null); }
  markAll(); bus.emit('layers'); bus.emit('layer-props'); bus.emit('quickmask');
  if (painted) toast('Quick mask kept: the next layer, fill, material or smart material you add gets it as its mask.', 'ok', undefined, 4500);
}
/** Forget it (the chip's ×, a project closing). */
export function dropQuickMask(select?: (L: Layer | null) => void) {
  if (QM.L) { const L = QM.L; deleteLayerSilently(L); disposeLayer(L); QM.L = null; QM.prev = null; select?.(null); markAll(); bus.emit('layers'); }
  if (QM.mask) { disposeMask(QM.mask); QM.mask = null; }
  bus.emit('quickmask');
}
// a layer being added: the red one goes first, then the new layer takes the mask
quickHooks.before = (L) => { if (QM.L && L !== QM.L) quickOff(() => {}); };
quickHooks.take = (L) => {
  if (!QM.mask || (L as any).quick || QM.set !== TS.cur) return;
  if (L.mask) disposeMask(L.mask);
  L.mask = QM.mask; L.mask.dirty = true; QM.mask = null; markAll(); bus.emit('quickmask');
  toast(`${L.name} took the quick mask`, 'ok');
};
bus.on('sets-cleared', () => { QM.L = null; QM.mask = null; QM.prev = null; bus.emit('quickmask'); });

/** The chip at the top of the 3D view while it is on, or waiting for a layer. */
export function mountQuickChip(toggle: () => void) {
  const chip = h('div.qm-chip', { hidden: true });
  document.body.appendChild(chip);
  const upd = () => {
    const on = quickOn(), wait = quickWaiting(); chip.hidden = !(on || wait) || S.mode !== 'paint'; if (chip.hidden) return;
    chip.replaceChildren(h('span.qm-dot'), h('span', { text: on ? 'Quick mask: paint where it goes' : 'Quick mask ready for the next layer' }),
      h('button.ib.mini', { type: 'button', title: on ? 'Done painting (Shift+Q): keep the mask for the next layer you add' : 'Show and paint it again (Shift+Q)', html: icon(on ? 'check' : 'brush', 12), onclick: toggle }),
      h('button.ib.mini', { type: 'button', title: 'Throw the quick mask away', html: icon('close', 12), onclick: () => dropQuickMask() }));
    const r = view.rect3D(); chip.style.left = r.left + r.width / 2 + 'px'; chip.style.top = r.top + 44 + 'px';
  };
  for (const ev of ['quickmask', 'mode', 'viewrects', 'workspace', 'layers']) bus.on(ev, upd);
  addEventListener('resize', upd); upd();
}
