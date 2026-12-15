// The Transform block (Illustrator's): a 3 × 3 reference point, X / Y / W / H with a proportion link, rotation with
// preset angles and the flips. Properties and the Transform panel both show this one block.
//
// The reference point is a point of the object's own frame (its box turned with it) for one object, or of the
// selection's bounds for several. X / Y are where that point is; resizing and rotating keep it where it is.
import type { Editor } from '../core/editor';
import { apply, movePivot, type Vec } from '@forge/drawing/math/matrix';
import { localBounds, selectionBounds } from '@forge/drawing/geometry/compute';
import { flip, topLevelSelection, translateWorld } from '@forge/drawing/commands';
import { applyWorld, numericMatrix } from '../core/tools/edit-tools';
import { deg360 } from '@forge/drawing/units';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { PREFS, setPrefs } from './prefs';
import { resizeSelection, scaleRules, selectionSize } from './controlbar';
import type { Panel } from './widgets';

const NAMES = ['Top left', 'Top', 'Top right', 'Left', 'Center', 'Right', 'Bottom left', 'Bottom', 'Bottom right'];
const ROTATIONS = [0, 45, 90, 135, 180, 225, 270, 315];
let linked = false;

/** The chosen reference point as fractions of the box (0, 0.5 or 1 on each axis). */
export function refPoint() { const i = PREFS.transformRef ?? 0; return { u: (i % 3) / 2, v: Math.floor(i / 3) / 2 }; }

/** World position of the reference point of the selection. */
export function refWorld(ed: Editor, ids = topLevelSelection(ed.store)): Vec {
  const s = ed.store, { u, v } = refPoint();
  if (ids.length === 1) {
    const b = localBounds(s, ids[0]);
    if (b) return apply(s.worldMatrix(ids[0]), { x: b.x + b.w * u, y: b.y + b.h * v });
  }
  const b = selectionBounds(s, ids) ?? { x: 0, y: 0, w: 0, h: 0 };
  return { x: b.x + b.w * u, y: b.y + b.h * v };
}

/** Keep the reference point where it was across a change. */
function pinned(ed: Editor, ids: string[], change: () => void) {
  const a = refWorld(ed, ids);
  change();
  const b = refWorld(ed, ids);
  for (const id of ids) translateWorld(ed.store, id, a.x - b.x, a.y - b.y);
}

export function transformBlock(p: Panel, ed: Editor): HTMLElement[] {
  const s = ed.store, ids = topLevelSelection(s);
  const single = ids.length === 1 ? s.get(ids[0])! : null;
  const done = (label: string, f: boolean) => { s.emit('change'); if (f) s.commit(label); };

  const grid = h('div', { class: 'ref-grid', title: 'Reference point: X / Y show it; resizing and rotating keep it in place' });
  const paintGrid = () => grid.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === (PREFS.transformRef ?? 0)));
  // A dot is the reference point (X / Y, resize, rotate) and puts the rotation center ◎ there too.
  NAMES.forEach((n, i) => grid.append(h('button', { class: 'ref-dot', title: `${n}: reference point and rotation center`, onclick: () => { setPrefs({ transformRef: i }); paintGrid(); pivotTo((i % 3) / 2, Math.floor(i / 3) / 2); p.refresh(); } }, h('i'))));
  paintGrid();
  /** Move the rotation center to a point of the box (fractions u, v): one object's own pivot, or the selection's. */
  const pivotTo = (u: number, v: number) => {
    if (!ids.length) return;
    if (ids.length === 1) {
      const n = s.get(ids[0]), b = localBounds(s, ids[0]);
      if (!n || !b) return;
      s.update(n.id, { transform: movePivot(n.transform, b.x + b.w * u, b.y + b.h * v) });
      s.emit('change'); s.commit('Move rotation center');
    } else {
      const b = selectionBounds(s, ids);
      if (b) ed.selectionPivot = { x: b.x + b.w * u, y: b.y + b.h * v };
    }
    ed.requestRender();
  };
  const reset = h('button', { class: 'xf-reset', title: 'Put the rotation center back in the middle (and the reference point too)' }, 'Reset');
  reset.onclick = () => { setPrefs({ transformRef: 4 }); paintGrid(); pivotTo(0.5, 0.5); p.refresh(); };

  const move = (axis: 'x' | 'y', v: number, f: boolean) => {
    const r = refWorld(ed, ids), d = v - (axis === 'x' ? r.x : r.y);
    for (const id of ids) translateWorld(s, id, axis === 'x' ? d : 0, axis === 'y' ? d : 0);
    done('Move', f);
  };
  const size = (axis: 'w' | 'h', v: number, f: boolean) => { if (v <= 0) return; pinned(ed, ids, () => resizeSelection(s, ids, axis, v, linked, scaleRules(ed))); done('Resize', f); };
  const link = h('button', { class: `icon-btn xf-link${linked ? ' active' : ''}`, title: 'Constrain width and height proportions' }, svgIcon(linked ? ICONS.link : ICONS.unlink, 15));
  link.onclick = () => { linked = !linked; link.classList.toggle('active', linked); link.replaceChildren(svgIcon(linked ? ICONS.link : ICONS.unlink, 15)); };

  // One object: its own rotation. Several: rotate them all by the typed angle around the reference point.
  let multiRot = 0;
  const rotation = p.num('', () => (single ? deg360(s.get(single.id)!.transform.rotation) : multiRot), (v, f) => {
    if (single) { pinned(ed, ids, () => s.update(single.id, { transform: { rotation: deg360(v) } })); done('Rotate', f); return; }
    if (!f) { multiRot = v; return; }
    applyWorld(ed, ids, numericMatrix('rotate', refWorld(ed, ids), { angle: -deg360(v) }), true);
    multiRot = 0; s.commit('Rotate');
  }, { title: single ? 'Rotation (0–360°, clockwise: drag right to turn right)' : 'Rotate the selection clockwise by (°) around the reference point', suffix: '°', icon: 'rotateT', prop: 'rotation', decimals: 2, presets: ROTATIONS });

  const wrap = h('div', { class: 'xf' },
    h('div', { class: 'xf-ref' }, grid, reset),
    h('div', { class: 'xf-fields' },
      p.unum('X', () => refWorld(ed, ids).x, (v, f) => move('x', v, f), { prop: 'x' }),
      p.unum('W', () => selectionSize(s, ids, 'w'), (v, f) => size('w', v, f), { min: 0.01, prop: 'w' }),
      p.unum('Y', () => refWorld(ed, ids).y, (v, f) => move('y', v, f), { prop: 'y' }),
      p.unum('H', () => selectionSize(s, ids, 'h'), (v, f) => size('h', v, f), { min: 0.01, prop: 'h' })),
    link);
  return [
    wrap,
    h('div', { class: 'row xf-rot' }, rotation, p.unitSelect(),
      p.iconBtn('flipH', 'Flip horizontal (H)', () => flip(s, 'x')), p.iconBtn('flipV', 'Flip vertical (V)', () => flip(s, 'y'))),
  ];
}
