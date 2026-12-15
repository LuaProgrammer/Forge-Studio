import { css } from '../core/color';
import { $, $$, MODK, h } from '../core/util';
import { Prefs, savePrefs } from '../state/prefs';
import { pickColor } from './components/color-popup';
import { dd } from './components/dropdown-field';
import { numInput } from './components/number-input';
import { toast } from './components/toast';
import { iconEl, icon } from './icons';
import { UI } from './ui';
import { GRID_DEFAULTS, ONION_DEFAULTS, SNAP_DEFAULTS, gridO, onionO, snapO } from '../view/aids-settings';
import { ANGLE_STEPS, type SnapSettings } from '../view/snapper';
import { Grid } from '../view/grid';
import { View } from '../view/viewport';


/* ---- anchored pop-up panel (opens upward from the status bar) ---- */
export const Pop = {
  el: null, anchor: null, kind: null as any,
  toggle(anchor, build) { if (this.el && this.anchor === anchor) return this.close(); this.open(anchor, build); },
  open(anchor, build) {
    this.close(); this.anchor = anchor; this.build = build;
    const el = this.el = h('div', { class: 'spop' }); el.append(build()); document.body.append(el); this.place();
    this.off = e => { if (!el.contains(e.target) && !this.anchor.contains(e.target) && !e.target.closest('.chiparrow') && !e.target.closest('.cpop') && !e.target.closest('.combolist')) this.close(); };
    this.kh = e => { if (e.key === 'Escape') this.close(); };
    setTimeout(() => { document.addEventListener('pointerdown', this.off, true); document.addEventListener('keydown', this.kh); }, 0);
  },
  rebuild() { if (!this.el) return; const st = this.el.scrollTop; this.el.innerHTML = ''; this.el.append(this.build()); this.place(); this.el.scrollTop = st; },
  place() { if (!this.anchor.isConnected && this.kind) { const a = $(`.chiparrow[data-pop="${this.kind}"]`); if (a) { this.anchor = a; a.classList.add('open'); } } if (!this.anchor.isConnected) return; const r = this.anchor.getBoundingClientRect(), el = this.el; const hgt = Math.min(el.scrollHeight, innerHeight - 20); el.style.maxHeight = (innerHeight - 20) + 'px'; el.style.left = Math.max(6, Math.min(r.left, innerWidth - el.offsetWidth - 6)) + 'px'; el.style.top = Math.max(6, r.top - hgt - 6) + 'px'; },
  close() { if (!this.el) return; $$('.chiparrow.open').forEach(a => a.classList.remove('open')); this.el.remove(); this.el = null; this.anchor = null; document.removeEventListener('pointerdown', this.off, true); document.removeEventListener('keydown', this.kh); },
};
export const popCheck = (label, get, set, ic?: any, indent?: any, tip?: any) => { const cb = h('input', { type: 'checkbox', checked: !!get() }); cb.onchange = () => { set(cb.checked); savePrefs(); View.request(); UI.statusChips(); Pop.rebuild(); }; const l = h('label', { class: 'spchk' + (indent ? ' ind' : '') }, cb, h('span', null, label), h('span', { style: 'flex:1' }), ic ? h('span', { class: 'spic', html: ic }) : null); if (tip) l.title = tip; return l; };
export const popRow = (label, ...kids) => h('div', { class: 'sprow' }, h('span', { class: 'splab' }, label), ...kids);
/** The snapping options, row for row as in VectorForge. */
export function snapPopBody() {
  const o = snapO();
  const apply = () => { savePrefs(); View.request(); UI.statusChips(); };
  const row = (k: keyof SnapSettings, ic: string, label: string, hint: string) => {
    const cb = h('input', { type: 'checkbox', checked: !!o[k] });
    cb.onchange = () => { (o as any)[k] = cb.checked; apply(); };
    return h('label', { class: 'snap-row', title: hint }, cb, h('span', { class: 'snap-ic', html: icon(ic, 16) }), h('span', null, label));
  };
  const head = (t: string) => h('div', { class: 'snap-head' }, t);
  const master = h('input', { type: 'checkbox', checked: Prefs.snap });
  master.onchange = () => { Prefs.snap = master.checked; apply(); };
  const g = gridO();
  const grid = numInput({ value: g.size, min: 1, max: 1024, width: 56, dec: 1, onChange: (v) => { Prefs.gridO = Object.assign(gridO(), { size: Math.max(1, v), unit: 'px' }); apply(); } });
  const gtype = dd(Grid.TYPES, g.type, (v) => { Prefs.gridO = Object.assign(gridO(), { type: v }); apply(); Pop.rebuild(); }, { style: 'flex:1' });
  const gshow = h('input', { type: 'checkbox', checked: !!Prefs.grid });
  gshow.onchange = () => { Prefs.grid = gshow.checked; apply(); };
  const tol = numInput({ value: o.threshold, min: 1, max: 30, int: true, width: 46, dec: 0, onChange: (v) => { o.threshold = Math.max(1, Math.min(30, v || 6)); apply(); } });
  const angle = dd(ANGLE_STEPS.map((a) => [String(a), a + '°']), String(o.angleStep), (v) => { o.angleStep = Number(v) || 15; apply(); }, { style: 'width:70px' });
  return h('div', { class: 'snap-pop' },
    h('label', { class: 'snap-row master' }, master, h('span', { class: 'snap-ic', html: icon('magnet', 16) }), h('b', null, 'Snapping')),
    head('Smart guides'),
    row('smart', 'snapSmart', 'Alignment guides', 'Edges and centers of other layers'),
    row('spacing', 'snapSpacing', 'Spacing guides', 'Equal gaps between neighbors, and gap labels'),
    head('Nodes'),
    row('point', 'snapNodes', 'Cusp nodes', 'Corners and sharp nodes, of what you move and of everything else'),
    row('smooth', 'snapSmooth', 'Smooth nodes', 'Nodes where the curve runs through smoothly'),
    row('midpoints', 'snapMid', 'Line midpoints', 'The middle of straight segments'),
    row('paths', 'snapPath', 'Paths', 'Anywhere along another layer’s outline'),
    row('intersections', 'snapIntersection', 'Path intersections', 'Where two outlines cross'),
    head('Bounding boxes'),
    row('bboxCorners', 'snapBBox', 'Corners', 'Corners of the bounding boxes'),
    row('bboxMidpoints', 'snapBBoxMid', 'Edge midpoints', 'The middle of each side of the bounding boxes'),
    row('centers', 'snapCenter', 'Object centers', 'The centers of the bounding boxes'),
    row('shapeCenters', 'snapShapeCenter', 'Shape & rotation centers', 'The true center of shapes, and each layer’s anchor (rotation center)'),
    head('Canvas & guides'),
    row('guides', 'guides', 'Ruler guides', 'Guides dragged from the rulers'),
    row('artboard', 'snapArtboard', 'Canvas', 'Edges, corners and center of the composition'),
    h('div', { class: 'snap-line' }, row('grid', 'snapGrid', 'Grid', 'Snap to the grid'), grid),
    h('div', { class: 'snap-line snap-sub' }, gtype, h('label', { class: 'chkl' }, gshow, h('span', null, 'Show'))),
    row('pixel', 'snapPixel', 'Pixel', 'Whole pixels when nothing else snaps'),
    head('Handles & dragged points'),
    row('handles', 'snapHandles', 'Handles', 'Gradient ends, Bézier handles, warp points and other on-canvas handles snap like nodes'),
    h('div', { class: 'snap-line' }, row('angles', 'snapAngle', 'Construction guides', 'A dragged point lands on rays at fixed angles through the point it leaves from, and slides along them to edges and guides'), angle),
    row('perpendicular', 'snapPerp', 'Perpendicular & tangent', 'A line from its start lands square to a path, or just grazing a curve'),
    row('stops', 'snapStops', 'Gradient stops', 'Stops snap to the other stops, the quarters of the line and halfway between two stops'),
    row('pivot', 'rotateT', 'Rotation center', 'The anchor snaps to the box’s corners, edge midpoints and center and to the layer’s nodes'),
    h('div', { class: 'snap-line' }, h('span', { class: 'snap-tol' }, 'Snap distance'), tol, h('span', { class: 'unit' }, 'px')),
    h('p', { class: 'snap-hint' }, 'Hold Alt while dragging to ignore snapping.'),
    h('div', { class: 'spfoot' }, h('a', { onclick: () => { Prefs.snapO = { ...SNAP_DEFAULTS, v: 2 }; Prefs.snap = true; apply(); Pop.rebuild(); toast('Snapping reset to defaults'); } }, 'Reset to defaults')));
}
export function gridPopBody() {
  const g = gridO(), set = (k, v, re = true) => { Prefs.gridO = Object.assign(gridO(), { [k]: v }); savePrefs(); View.request(); if (re) Pop.rebuild(); };
  const num = (k, o: any = {}) => numInput(Object.assign({ value: g[k], width: 52, dec: 1, live: v => { Prefs.gridO = Object.assign(gridO(), { [k]: v }); View.request(); }, onChange: v => set(k, v, false) }, o));
  const sw = h('div', { class: 'cswatch' }, h('i', { style: 'background:' + css(g.color) })); sw.onclick = () => pickColor(g.color, c => { Prefs.gridO = Object.assign(gridO(), { color: c }); sw.firstChild.style.background = css(c); View.request(); }, () => savePrefs());
  const t = g.type, sized = !['pixel', 'thirds', 'golden'].includes(t);
  const rows = [
    h('div', { class: 'sphead' }, iconEl('gridI', 14), h('b', null, 'Grid'), h('span', { style: 'flex:1' }), h('span', { class: 'unit' }, MODK + "+' toggles")),
    popCheck('Show grid', () => Prefs.grid, v => { Prefs.grid = v; }),
    popRow('Type', dd(Grid.TYPES, t, v => set('type', v), { style: 'flex:1' })),
  ];
  if (sized && t !== 'polar') rows.push(popRow('Size by', dd([['px', 'Pixels'], ['div', 'Divisions across the canvas']], g.unit, v => set('unit', v), { style: 'flex:1' })), g.unit === 'div' ? popRow('Divisions', num('divX', { int: true, dec: 0, min: 1, max: 256, width: 46 }), h('span', { class: 'unit' }, '×'), num('divY', { int: true, dec: 0, min: 1, max: 256, width: 46 }), h('span', { class: 'unit' }, t === 'iso' || t === 'tri' ? '(columns)' : '')) : popRow('Cell size', num('size', { min: 1, max: 2048 }), h('span', { class: 'unit' }, 'px')));
  if (t === 'lines' || t === 'dots') rows.push(popRow('Major every', num('major', { int: true, dec: 0, min: 0, max: 64, width: 46 }), h('span', { class: 'unit' }, 'cells (0 = off)')));
  if (t === 'polar') rows.push(popRow('Rings', num('rings', { int: true, dec: 0, min: 1, max: 64, width: 46 })), popRow('Spokes', num('spokes', { int: true, dec: 0, min: 1, max: 360, width: 46 })));
  if (t === 'golden') rows.push(popCheck('Golden spiral', () => g.spiral, v => set('spiral', v)), popRow('Spiral from', dd([['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']], g.corner, v => set('corner', v), { style: 'flex:1' })));
  rows.push(popRow('Color', sw, h('span', { class: 'unit' }, 'alpha sets the strength')), popCheck('Snap to the grid', () => snapO().grid, v => { snapO().grid = v; }), popCheck('Always snap drawing tools to it', () => g.always !== false, v => set('always', v), null, true, 'Pen, pencil, line, shapes and nodes always land on the grid (no snap distance). Objects you move still snap by distance.'));
  const tips = { lines: 'A classic square grid. 8 or 16 px keeps Roblox UI edges on clean pixels.', dots: 'Same as lines but lighter — dots sit at the crossings.', pixel: 'Shows every pixel once you zoom in to 600 % or more. Snaps to whole pixels.', iso: '2 : 1 isometric lines (pixel-art style). Snaps to the line crossings.', tri: 'Equilateral triangles — handy for hexagon and gem shapes.', polar: 'Rings and spokes from the canvas center — perfect for dials, wheels and spinners.', thirds: 'Rule of thirds: place important things on the lines or crossings for a balanced look.', golden: 'The golden ratio (1 : 1.618) splits the canvas into “naturally pleasing” proportions — like thirds, but a bit tighter. The spiral shows where the eye tends to travel.' };
  rows.push(h('div', { class: 'tipline' }, h('b', null, Grid.TYPES.find(x => x[0] === t)[1] + ':'), ' ', tips[t]));
  rows.push(h('div', { class: 'spfoot' }, h('a', { onclick: () => { Prefs.gridO = Object.assign({}, GRID_DEFAULTS); savePrefs(); View.request(); Pop.rebuild(); toast('Grid reset to defaults'); } }, 'Reset to defaults')));
  return h('div', null, ...rows);
}
export function onionPopBody() {
  const o = onionO(), set = (k, v, re?: any) => { Prefs.onionO = Object.assign(onionO(), { [k]: v }); savePrefs(); View.request(); if (re) Pop.rebuild(); };
  const num = (k, op: any = {}) => numInput(Object.assign({ value: o[k], width: 46, dec: 0, int: true, live: v => { Prefs.onionO = Object.assign(onionO(), { [k]: v }); View.request(); }, onChange: v => set(k, v) }, op));
  return h('div', null, h('div', { class: 'sphead' }, iconEl('onion', 14), h('b', null, 'Onion skin'), h('span', { style: 'flex:1' }), h('span', { class: 'unit' }, 'hidden while playing')),
    popCheck('Show onion skin', () => o.on, v => { Prefs.onionO = Object.assign(onionO(), { on: v }); }),
    popRow('Frames before', num('before', { min: 0, max: 8 }), h('span', { class: 'unit', style: 'color:#ff4f7a' }, '● red')), popRow('Frames after', num('after', { min: 0, max: 8 }), h('span', { class: 'unit', style: 'color:#3ddc97' }, '● green')),
    popRow('Every', num('step', { min: 1, max: 30 }), h('span', { class: 'unit' }, 'frames')),
    popRow('Opacity', num('opacity', { int: false, dec: 2, min: 0.05, max: 1, step: 0.05 })),
    popCheck('Tint ghosts (red = before, green = after)', () => o.tint, v => { Prefs.onionO = Object.assign(onionO(), { tint: v }); }),
    h('div', { class: 'spfoot' }, h('a', { onclick: () => { Prefs.onionO = Object.assign({}, ONION_DEFAULTS, { on: o.on }); savePrefs(); View.request(); Pop.rebuild(); } }, 'Reset to defaults')));
}
