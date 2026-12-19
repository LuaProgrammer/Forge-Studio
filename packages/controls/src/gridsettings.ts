// The settings of the canvas grid and of the checkerboard, the same rows everywhere they show: VectorForge's and
// MotionForge's document properties, their Document / Composition windows, the snapping pop-up and Preferences › Canvas.
// The grid itself (kinds, math, drawing) is packages/drawing/src/grid.ts.
import { GRID_BASE, GRID_TYPES, gridUses, type FullGrid, type GridType } from '../../drawing/src/grid';
import type { DocGrid } from '../../drawing/src/model/types';
import { h } from './dom';
import { Dropdown } from './dropdown';
import { NumberBox } from './numbox';

/** The app's own color box: a color (hex) with its strength. */
export type ColorBox = (title: string, get: () => { color: string; alpha: number }, set: (color: string, alpha: number, final: boolean) => void, o?: { noAlpha?: boolean }) => HTMLElement;

export interface GridSettingsOptions {
  get: () => FullGrid;
  /** `final`: the change is done (for undo and saving). */
  set: (patch: Partial<DocGrid>, final: boolean) => void;
  color: ColorBox;
  /** What each setting's reset arrow goes back to (the app's own starting grid). */
  base?: FullGrid;
  /** Preferences: these are the settings new grids start with, so there is nothing to show or hide. */
  defaults?: boolean;
  /** Snap to the grid, and how hard it catches. */
  snap?: { on: () => boolean; set: (on: boolean) => void; always: () => boolean; setAlways: (on: boolean) => void };
  /** Keep this grid as the one new documents start with. */
  keep?: () => void;
  reset?: () => void;
  resetTitle?: string;
}

const row = (label: string, title: string, ...kids: (Node | null)[]) => h('div', { class: 'gset-row', title }, h('span', { class: 'gset-lab' }, label), h('div', { class: 'gset-ctl' }, ...kids));
const note = (t: string) => h('span', { class: 'gset-unit' }, t);

/** Every setting of the grid. The element redraws itself when the kind of grid changes what there is to set. */
export function gridSettings(o: GridSettingsOptions): HTMLElement {
  const el = h('div', { class: 'gset' });
  const g = o.get, base = o.base ?? GRID_BASE;
  const num = (title: string, k: keyof DocGrid, p: { min?: number; max?: number; step?: number; suffix?: string; integer?: boolean; label?: string; def?: number; of?: () => number; decimals?: number } = {}) =>
    new NumberBox({ title, label: p.label, get: p.of ?? (() => g()[k] as number), set: (v, f) => o.set({ [k]: v } as Partial<DocGrid>, f), min: p.min, max: p.max, step: p.step ?? 1, suffix: p.suffix, integer: p.integer, decimals: p.decimals, prop: null, cls: 'gset-num', reset: p.def ?? (base[k as keyof FullGrid] as number | undefined) }).el;
  const check = (label: string, title: string, get: () => boolean, set: (v: boolean) => void) => {
    const box = h('input', { type: 'checkbox' }); box.checked = get();
    box.onchange = () => set(box.checked);
    return h('label', { class: 'gset-check', title }, box, h('span', {}, label));
  };
  /** Widths or heights as a list: "10, 20, 30". */
  const list = (k: 'cols' | 'rows', title: string) => {
    const i = h('input', { type: 'text', class: 'gset-list', title, value: g()[k].join(', '), spellcheck: false });
    i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); };
    i.onchange = () => {
      const l = i.value.split(/[\s,;]+/).map(Number).filter((v) => Number.isFinite(v) && v > 0).slice(0, 64);
      if (l.length) o.set({ [k]: l }, true);
      i.value = g()[k].join(', ');
    };
    return i;
  };
  const draw = () => {
    const t = g().type, u = gridUses(t);
    const kind = new Dropdown({ options: GRID_TYPES.map(([value, label]) => ({ value, label })), value: t, title: 'The kind of grid', cls: 'gset-kind', listWidth: 210, onChange: (v) => { o.set({ type: v as GridType }, true); draw(); } });
    const marks = new Dropdown({ options: [{ value: 'lines', label: 'Lines' }, { value: 'dots', label: 'Dots where lines cross' }, { value: 'both', label: 'Lines and dots' }], value: g().marks, editable: false, title: 'What the grid is drawn with', cls: 'gset-kind', onChange: (v) => o.set({ marks: v as 'lines' | 'dots' | 'both' }, true) });
    const line = (label: string, color: 'color' | 'majorColor', alpha: 'alpha' | 'majorAlpha', width: 'width' | 'majorWidth') => row(label, `Color, strength and thickness of the ${label.toLowerCase()}`,
      o.color(label, () => ({ color: g()[color] ?? g().color, alpha: g()[alpha] }), (c, a, f) => o.set({ [color]: c, [alpha]: a }, f)), num('Thickness in screen pixels (it stays the same at every zoom)', width, { min: 0.25, max: 12, step: 0.25, suffix: ' px', decimals: 2 }));
    const extra: (HTMLElement | null)[] = [
      u.spacing ? row(u.spacingY ? 'Cell' : t === 'polar' ? 'Ring gap' : t === 'spiral' ? 'Turn gap' : t === 'hex' ? 'Side' : 'Cell size', 'How big one cell is, in px',
        num(u.spacingY ? 'Width of a cell' : 'Size of a cell', 'spacing', { min: 0.1, max: 100000, suffix: ' px', decimals: 3, label: u.spacingY ? 'W' : undefined }),
        u.spacingY ? num('Height of a cell', 'spacingY', { min: 0.1, max: 100000, suffix: ' px', decimals: 3, label: 'H', of: () => g().spacingY ?? g().spacing, def: g().spacing }) : null) : null,
      u.lists ? row('Columns', 'Column widths in px, left to right; they repeat', list('cols', 'Column widths in px, separated by commas')) : null,
      u.lists ? row('Rows', 'Row heights in px, top to bottom; they repeat', list('rows', 'Row heights in px, separated by commas')) : null,
      u.angle ? row(u.angle2 ? 'Angles' : 'Slant', 'The way the lines run, in degrees from level', num(u.angle2 ? 'First direction' : 'Angle of the slanted lines', 'angle', { min: -180, max: 180, suffix: '°', decimals: 2 }), u.angle2 ? num('Second direction', 'angle2', { min: -180, max: 180, suffix: '°', decimals: 2 }) : null) : null,
      u.spokes ? row('Spokes', 'Lines from the middle out', num('How many spokes', 'spokes', { min: 3, max: 360, integer: true })) : null,
      u.nest ? row('Fine part', 'How many cells in the middle are fine, and how many parts each side of them is cut into', num('Cells across the fine part', 'nest', { min: 1, max: 1000, integer: true, label: '#' }), num('Parts each cell side is cut into', 'cut', { min: 2, max: 16, integer: true, label: '÷' })) : null,
      u.major ? row('Major line', 'A stronger line every so many lines (0: none)', note('every'), num('A major line every so many lines (0: none)', 'major', { min: 0, max: 1000, integer: true }), note('lines')) : null,
      u.golden ? row('Spiral', 'The golden spiral, and the corner it starts from', check('Show', 'Draw the golden spiral', () => g().spiral, (v) => o.set({ spiral: v }, true)),
        new Dropdown({ options: [{ value: 'tl', label: 'Top left' }, { value: 'tr', label: 'Top right' }, { value: 'bl', label: 'Bottom left' }, { value: 'br', label: 'Bottom right' }], value: g().corner, editable: false, title: 'The corner the spiral starts from', onChange: (v) => o.set({ corner: v as 'tl' }, true) }).el) : null,
      u.place ? row('Start', 'Where the grid starts: from the page’s top left corner (rings and spirals: from its middle)', num('Move the grid across', 'x', { suffix: ' px', decimals: 3, label: 'X' }), num('Move the grid down', 'y', { suffix: ' px', decimals: 3, label: 'Y' })) : null,
      u.place ? row('Turn', 'Turn the whole grid', num('Turn the whole grid', 'rotation', { min: -360, max: 360, suffix: '°', decimals: 2 })) : null,
      line('Minor lines', 'color', 'alpha', 'width'),
      u.major || u.lists || u.golden || t === 'thirds' ? line('Major lines', 'majorColor', 'majorAlpha', 'majorWidth') : null,
      u.place ? row('Draw as', 'Lines, dots where they cross, or both', marks.el) : null,
      row('Stacking', 'Whether the grid is drawn under the objects (the default) or over them', new Dropdown({ options: [{ value: 'below', label: 'Under the objects' }, { value: 'above', label: 'Over the objects' }], value: g().above ? 'above' : 'below', editable: false, title: 'Whether the grid is drawn under the objects (the default) or over them', cls: 'gset-kind', onChange: (v) => o.set({ above: v === 'above' }, true) }).el),
      u.place ? check('Over the page only', 'Draw the grid on the page instead of the whole canvas', () => g().pageOnly, (v) => o.set({ pageOnly: v }, true)) : null,
    ];
    const s = o.snap;
    el.replaceChildren(...[
      o.defaults ? null : check('Show the grid', 'Show or hide the grid (#)', () => g().show, (v) => { o.set({ show: v }, true); draw(); }),
      row('Kind', GRID_TYPES.find((x) => x[0] === t)![2], kind.el),
      h('p', { class: 'hint gset-hint' }, GRID_TYPES.find((x) => x[0] === t)![2]),
      ...extra,
      s ? check('Snap to the grid', 'Nodes, handles, shapes, guides and the pointer land on the grid while it shows', s.on, (v) => { s.set(v); draw(); }) : null,
      s?.on() ? row('Catch', 'How hard the grid holds on to what you draw and drag', new Dropdown({ options: [{ value: 'always', label: 'Always: the nearest crossing' }, { value: 'near', label: 'Nearby: crossings and lines' }], value: s.always() ? 'always' : 'near', editable: false, title: 'Always: points land on a crossing however far it is. Nearby: only within the snap distance, on crossings first and then anywhere along a line.', cls: 'gset-kind', onChange: (v) => s.setAlways(v === 'always') }).el) : null,
      o.keep || o.reset ? h('div', { class: 'gset-end' },
        o.keep ? h('button', { class: 'btn small sm', type: 'button', title: 'New documents start with this grid (Preferences › Canvas)', onclick: o.keep }, 'Use for new documents') : null,
        o.reset ? h('button', { class: 'btn small sm', type: 'button', title: o.resetTitle ?? 'Back to the grid from Preferences', onclick: () => { o.reset!(); draw(); } }, 'Reset') : null) : null,
    ].filter((x): x is HTMLElement => !!x));
  };
  draw();
  return el;
}

/** A checkerboard: two colors and the size of a check (screen px). */
export interface Checks { a: string; b: string; size: number }
export function checkRow(label: string, title: string, o: { get: () => Checks; set: (c: Checks, final: boolean) => void; color: ColorBox; reset?: () => void; isSet?: () => boolean }): HTMLElement {
  const box = (k: 'a' | 'b') => o.color(`${label} ${k.toUpperCase()}`, () => ({ color: o.get()[k], alpha: 1 }), (c, _a, f) => o.set({ ...o.get(), [k]: c }, f), { noAlpha: true });
  const size = new NumberBox({ title: 'Size of one check (screen px)', get: () => o.get().size, set: (v, f) => o.set({ ...o.get(), size: v }, f), min: 2, max: 128, step: 1, integer: true, suffix: ' px', prop: null, cls: 'gset-num', reset: 8 });
  const el = row(label, title, box('a'), box('b'), size.el);
  if (o.reset) { const b = h('button', { class: 'btn small sm gset-re', type: 'button', title: 'Back to the checks from Preferences', onclick: () => o.reset!() }, 'Reset'); b.hidden = !(o.isSet?.() ?? true); el.append(b); }
  return el;
}
