// Arranging in a grid or on a circle (Inkscape's Arrange, in the Align and Distribute panel's Grid and Circular
// modes, and in Object › Arrange…). One form for both: the panel arranges when you press Arrange; the window shows
// it live on the canvas and OK keeps it, Cancel puts things back.
import { NumberBox } from '@forge/controls/numbox';
import type { Editor } from '../core/editor';
import { arrangeCircle, arrangeGrid, type CircleArrange, type GridArrange } from '../core/arrange';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import { topLevelSelection } from '@forge/drawing/commands';
import { modal } from './dialogs';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';

type Tab = 'grid' | 'circle';
let lastGrid: Partial<GridArrange> | null = null, lastCircle: Omit<CircleArrange, 'cx' | 'cy'> | null = null, lastTab: Tab = 'grid';

function settings(ed: Editor) {
  const s = ed.store, n = Math.max(1, topLevelSelection(s).length);
  const b = selectionBounds(s) ?? { x: 0, y: 0, w: 100, h: 100 };
  const cols0 = Math.ceil(Math.sqrt(n));
  const g: GridArrange = { rows: Math.ceil(n / cols0), cols: cols0, gapX: 10, gapY: 10, alignX: 0.5, alignY: 0.5, equalSize: false, byRows: true, ...(lastGrid ?? {}) };
  g.cols = Math.max(1, Math.min(g.cols, n)); g.rows = Math.ceil(n / g.cols);
  const c: CircleArrange = { rx: Math.round(Math.max(b.w, b.h) / 2), ry: Math.round(Math.max(b.w, b.h) / 2), start: -90, end: 270, rotate: false, ...(lastCircle ?? {}) };
  return { g, c, n };
}
const remember = (g: GridArrange, c: CircleArrange) => { lastGrid = { cols: g.cols, gapX: g.gapX, gapY: g.gapY, alignX: g.alignX, alignY: g.alignY, equalSize: g.equalSize, byRows: g.byRows }; lastCircle = { rx: c.rx, ry: c.ry, start: c.start, end: c.end, rotate: c.rotate }; };

/**
 * The Grid or Circle settings. `panel`: an Arrange button applies them (one undo step). `dialog`: `onChange` runs
 * after every change (the live preview); the caller keeps or reverts.
 */
export function arrangeForm(ed: Editor, tab: Tab, where: 'panel' | 'dialog', onChange: () => void = () => {}, state = settings(ed)) {
  const s = ed.store, { g, c, n } = state;
  const body = h('div', { class: where === 'panel' ? 'ar in-panel' : 'ar' });
  const changed = () => { remember(g, c); draw(); onChange(); };
  // The shared number box, live: dragging or typing shows the value (and previews it in the dialog) at once; the form is
  // only redrawn when the change is done (redrawing mid-drag would replace the box being dragged). Angles run
  // −360…360° so a whole turn (0 → 360) can be typed or dragged.
  const num = (label: string, get: () => number, set: (v: number) => void, unit = '', integer = false) => {
    const deg = unit === '°';
    return new NumberBox({ integer, label, get, set: (v, f) => { set(v); if (f) changed(); else { remember(g, c); onChange(); } }, suffix: unit ? (deg ? '°' : ` ${unit}`) : '', cls: 'ar-num', prop: deg ? 'rotation' : null,
      ...(deg ? { min: -360, max: 360, step: 1 } : {}) }).el;
  };
  const draw = () => {
    const align = (axis: 'alignX' | 'alignY') => h('div', { class: 'seg' }, ...([0, 0.5, 1] as const).map((v) => h('button', { class: `icon-btn small${g[axis] === v ? ' active' : ''}`, title: axis === 'alignX' ? ['Left', 'Center', 'Right'][v * 2] : ['Top', 'Middle', 'Bottom'][v * 2], onclick: () => { g[axis] = v; changed(); } },
      svgIcon(ICONS[axis === 'alignX' ? (['alignL', 'alignHC', 'alignR'] as const)[v * 2] : (['alignT', 'alignVC', 'alignB'] as const)[v * 2]], 14))));
    const check = (label: string, get: () => boolean, set: (v: boolean) => void) => { const i = h('input', { type: 'checkbox' }); i.checked = get(); i.onchange = () => { set(i.checked); changed(); }; return h('label', { class: 'check' }, i, h('span', {}, label)); };
    const rows = tab === 'grid' ? [
      h('div', { class: 'ar-row' }, num('Rows', () => g.rows, (v) => { g.rows = Math.max(1, Math.round(v)); g.cols = Math.max(1, Math.ceil(n / g.rows)); }, '', true), num('Columns', () => g.cols, (v) => { g.cols = Math.max(1, Math.min(n, Math.round(v))); g.rows = Math.ceil(n / g.cols); }, '', true)),
      h('div', { class: 'ar-row' }, num('Gap X', () => g.gapX, (v) => { g.gapX = v; }, 'px'), num('Gap Y', () => g.gapY, (v) => { g.gapY = v; }, 'px')),
      h('div', { class: 'ar-row' }, h('span', { class: 'ar-l' }, 'Align in cell'), align('alignX'), align('alignY')),
      check('Equal cell size (the largest object)', () => g.equalSize, (v) => { g.equalSize = v; }),
      check('Fill row by row (off: column by column)', () => g.byRows, (v) => { g.byRows = v; }),
    ] : [
      h('div', { class: 'ar-row' }, num('Radius X', () => c.rx, (v) => { c.rx = v; }, 'px'), num('Radius Y', () => c.ry, (v) => { c.ry = v; }, 'px')),
      h('div', { class: 'ar-row' }, num('Start', () => c.start, (v) => { c.start = v; }, '°'), num('End', () => c.end, (v) => { c.end = v; }, '°')),
      check('Rotate objects to follow the circle', () => c.rotate, (v) => { c.rotate = v; }),
      h('p', { class: 'hint' }, 'Centered on the selection. 0° is 3 o’clock, angles go clockwise; start −90° and end 270° is a full circle from the top.'),
    ];
    const go = where === 'panel' ? h('div', { class: 'row' }, h('button', {
      class: 'btn primary', disabled: n < 2, title: n < 2 ? 'Select two or more objects' : '',
      onclick: () => { if (tab === 'grid') arrangeGrid(s, g, false); else arrangeCircle(s, c, false); s.commit(tab === 'grid' ? 'Arrange in grid' : 'Arrange on circle'); ed.requestRender(); },
    }, svgIcon(ICONS[tab === 'grid' ? 'grid' : 'radial'], 14), h('span', {}, 'Arrange'))) : null;
    body.replaceChildren(...rows, ...(go ? [go] : []), ...(where === 'panel' && n < 2 ? [h('p', { class: 'hint' }, 'Select two or more objects to arrange them.')] : []));
  };
  draw();
  return body;
}

export function arrangeDialog(ed: Editor) {
  const s = ed.store, n = topLevelSelection(s).length;
  if (n < 2) return;
  const state = settings(ed);
  let tab = lastTab, kept = false;
  const apply = () => { s.revert(); if (tab === 'grid') arrangeGrid(s, state.g, false); else arrangeCircle(s, state.c, false); ed.requestRender(); };
  const body = h('div', { class: 'ar' });
  const draw = () => {
    const tabs = h('div', { class: 'seg' }, ...(['grid', 'circle'] as const).map((t) => h('button', { class: `btn small${tab === t ? ' active' : ''}`, onclick: () => { tab = lastTab = t; draw(); apply(); } }, t === 'grid' ? 'Rectangular grid' : 'Circle')));
    body.replaceChildren(tabs, arrangeForm(ed, tab, 'dialog', apply, state), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => { kept = true; remember(state.g, state.c); s.commit(tab === 'grid' ? 'Arrange in grid' : 'Arrange on circle'); close(); } }, 'OK')));
  };
  draw();
  const close = modal(`Arrange — ${n} objects`, body, { onClose: () => { if (!kept) { s.revert(); ed.requestRender(); } }, preview: { pause: () => { s.revert(); ed.requestRender(); }, resume: () => apply() } });
  apply();
}
