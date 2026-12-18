// The decal bar: a small row of buttons beside the selected decal's frame (in the 3D or the 2D view), for what is done to a
// decal most: flip it, give it back its picture's proportions, copy it, bake it, delete it. It steps aside while the
// decal is dragged, and Preferences › Editing › Decal bar turns it off.
import { h, bus } from '../util';
import { S } from '../core/state';
import { PREFS } from '../core/prefs';
import { icon } from './icons';
import { DEC, decalDrag, decalHomeOf, deleteDecal, duplicateDecal, fitDecalToPicture } from '../decals/decals';
import { decalScreenBox } from '../decals/decaltool';
import { flipDecal } from '../decals/decalgizmo';
import { rects } from '../viewport/viewport';
import * as C from './commands';

let bar: HTMLElement; let raf = 0; let shownFor: unknown = null;
const btn = (ic: string, title: string, run: () => void, on?: boolean) => {
  const b = h('button.ib.mini', { type: 'button', title, html: icon(ic, 14) });
  b.addEventListener('pointerdown', (e) => e.stopPropagation()); b.addEventListener('click', (e) => { e.stopPropagation(); run(); fill(); });
  if (on !== undefined) b.setAttribute('aria-pressed', String(on)); return b;
};
function fill() {
  const d = DEC.sel; if (!d) return; shownFor = d;
  const inMask = !!decalHomeOf(d)?.e;
  bar.replaceChildren(
    btn('flipU', 'Flip horizontal (U): turns the picture over left to right, where it is', () => flipDecal(false), !!d.flipX),
    btn('flipV', 'Flip vertical (V): turns the picture over top to bottom, where it is', () => flipDecal(true), !!d.flipY),
    d.keepAspect ? '' : btn('frame', 'Fit to the picture: give the frame the picture’s own proportions again', () => fitDecalToPicture(d)),
    h('span.db-sep'),
    btn('duplicate', 'Duplicate: a copy beside it', () => duplicateDecal(d)),
    btn('bake', inMask ? 'Bake into the mask: it stops being a decal and becomes paint' : 'Bake into the layer: it stops being a decal and becomes paint', () => C.bakeDecals([d])),
    btn('trash', 'Delete this decal (Delete)', () => deleteDecal(d)));
}
function place() {
  raf = 0;
  const d = DEC.sel, box = PREFS.decalBar !== false && d && S.mode === 'paint' && !decalDrag.on ? decalScreenBox() : null;
  if (!box) { bar.hidden = true; return; }
  if (shownFor !== d) fill();
  const R = rects(), vr = box.two ? R.r2 : R.r3; if (!vr) { bar.hidden = true; return; }
  bar.hidden = false;
  const w = bar.offsetWidth || 200, hgt = bar.offsetHeight || 28, cx = (box.l + box.r) / 2;
  let y = box.b + 14; if (y + hgt > vr.bottom - 8) y = box.t - hgt - 14;
  const x = Math.max(vr.left + 6, Math.min(vr.right - w - 6, cx - w / 2)); y = Math.max(vr.top + 40, Math.min(vr.bottom - hgt - 6, y));
  // gone off the view: no bar
  if (box.r < vr.left || box.l > vr.right || box.b < vr.top || box.t > vr.bottom) { bar.hidden = true; } else { bar.style.left = x + 'px'; bar.style.top = y + 'px'; }
  raf = requestAnimationFrame(place);   // follows the camera while a decal is selected
}
const wake = () => { if (!raf) raf = requestAnimationFrame(place); };
export function mountDecalBar() {
  bar = h('div.decal-bar', { hidden: true, role: 'toolbar', 'aria-label': 'Decal' });
  document.body.appendChild(bar);
  for (const ev of ['decal-sel', 'tool', 'layers', 'mode', 'viewrects', 'prefs', 'decal-moved']) bus.on(ev, () => { shownFor = null; wake(); });
  wake();
}
