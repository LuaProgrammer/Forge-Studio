import { alignControls } from '../aligncontrols';
import { arrangeForm } from '../arrangedialog';
import { Dropdown } from '../components/dropdown';
import { refWorld, transformBlock } from '../transformblock';
import type { Editor } from '../../core/editor';
import type { BlendMode, BooleanOp, VNode } from '../../core/model/types';
import { bakeSelection, breakApart, combine, createBoolean, offsetSelection } from '../../core/commands';
import { cutPath, division, flatten, fracture, pathfinder, splitPath, strokeToPath, type PathfinderOp } from '../../core/pathfinder';
import { applyWorld, numericMatrix } from '../../core/tools/edit-tools';
import { h, svgIcon } from '../dom';
import { ICONS, type IconName } from '../icons';
import { activeStyle, Panel, setStyle, styleTargets } from '../widgets';

import { MARKERS, markerD, type MarkerKind } from '../../core/geometry/markers';

/** Stroke panel (Ctrl+F10): weight, caps, corners, miter limit, dashes, markers, stroke to path. */
export class StrokePanel extends Panel {
  constructor(ed: Editor) { super(ed, 'stroke'); this.rebuild(); }
  build() {
    const ed = this.ed, st = () => activeStyle(ed);
    const set = (p: Parameters<typeof setStyle>[1], f: boolean, l = 'Stroke') => setStyle(ed, p, f ? l : false);
    const weight = () => this.row(this.num('Weight', () => st().strokeWidth, (v, f) => set({ strokeWidth: Math.max(0, v) }, f, 'Stroke weight'), { min: 0, step: 0.5, suffix: 'px' }));
    if (!styleTargets(ed).length) {
      if (ed.keepStrokeWidth) this.el.append(weight(), this.hint('New objects get this stroke width, in the stroke color. Select objects to set the rest of their stroke.'));
      else this.el.append(this.hint('Select objects to set their stroke. New objects get a plain 1 px stroke in the stroke color.'));
      return;
    }
    const seg = <T extends string>(opts: [T, IconName | string, string][], get: () => T, put: (v: T) => void) => h('div', { class: 'seg' }, ...opts.map(([v, ic, title]) => {
      const b = h('button', { class: `icon-btn${get() === v ? ' active' : ''}`, title }, ic in ICONS ? svgIcon(ICONS[ic as IconName]) : ic);
      b.onclick = () => { put(v); this.schedule(); };
      return b;
    }));
    const dash = st().dash;
    const dashed = dash.length > 0;
    const dashFields: HTMLElement[] = [];
    for (let i = 0; i < 3; i++) for (const k of [0, 1]) {
      const idx = i * 2 + k;
      const inp = h('input', { type: 'number', min: '0', step: '1', placeholder: k ? 'gap' : 'dash', value: dash[idx] !== undefined ? String(dash[idx]) : '' });
      inp.onkeydown = (e) => e.stopPropagation();
      // Live while dragging or typing; one undo step when it's done.
      const upd = (fin: boolean) => {
        const vals = Array.from(inp.closest('.dash-grid')!.querySelectorAll('input')).map((x) => (x as HTMLInputElement).value).map((v) => parseFloat(v)).filter((v) => !Number.isNaN(v) && v >= 0);
        set({ dash: vals.length % 2 ? [...vals, ...vals] : vals }, fin, 'Dashes');
      };
      inp.oninput = () => upd(false);
      inp.onchange = () => upd(true);
      inp.classList.add('nb-in');
      dashFields.push(h('div', { class: 'nb no-lab', title: k ? 'Gap length' : 'Dash length' }, inp));
    }
    // Rows that don't apply are left out (a null used to be appended as the text “null”).
    this.el.append(...([
      weight(),
      this.row(h('span', { class: 'row-label' }, 'Cap'), seg([['butt', 'capButt', 'Butt cap'], ['round', 'capRound', 'Round cap'], ['square', 'capSquare', 'Projecting cap']], () => st().lineCap, (v) => set({ lineCap: v as CanvasLineCap }, true, 'Cap'))),
      this.row(h('span', { class: 'row-label' }, 'Align'), seg([['center', 'alignStrokeC', 'Align stroke to center'], ['inside', 'alignStrokeI', 'Align stroke to inside'], ['outside', 'alignStrokeO', 'Align stroke to outside']], () => st().strokeAlign ?? 'center', (v) => set({ strokeAlign: v as 'center' }, true, 'Stroke alignment'))),
      this.row(h('span', { class: 'row-label' }, 'Corner'), seg([['miter', 'joinMiter', 'Miter join'], ['round', 'joinRound', 'Round join'], ['bevel', 'joinBevel', 'Bevel join']], () => st().lineJoin, (v) => set({ lineJoin: v as CanvasLineJoin }, true, 'Join')),
        this.num('Limit', () => st().miterLimit, (v, f) => set({ miterLimit: Math.max(1, v) }, f, 'Miter limit'), { min: 1, step: 0.5, title: 'Miter limit', reset: 4 })),
      this.check('Dashed line', () => st().dash.length > 0, (v) => { set({ dash: v ? [6, 4] : [] }, true, 'Dashes'); this.schedule(); }),
      dashed ? h('div', { class: 'dash-grid' }, ...dashFields) : null,
      this.row(h('span', { class: 'row-label' }, 'Markers'), this.markerPick('markerStart', 'Start'), this.markerPick('markerMid', 'Middle nodes'), this.markerPick('markerEnd', 'End')),
      st().markerStart || st().markerMid || st().markerEnd ? this.row(this.num('Marker size', () => (st().markerScale ?? 1) * 100, (v, f) => set({ markerScale: Math.max(0.1, v / 100) }, f, 'Marker size'), { min: 10, step: 10, suffix: '%', reset: 100 })) : null,
      this.row(this.btn('Stroke to path', () => strokeToPath(ed.store), '', 'Ctrl+Alt+C — the stroke becomes a filled shape'), this.btn('Outline object', () => pathfinder(ed.store, 'outline'))),
    ] as (HTMLElement | null)[]).filter((x): x is HTMLElement => !!x));
  }

  /** A marker picker: the current shape drawn on a little line; click for the choices. */
  private markerPick(k: 'markerStart' | 'markerMid' | 'markerEnd', title: string) {
    const ed = this.ed, cur = activeStyle(ed)[k];
    const pv = (kind: MarkerKind | undefined) => {
      const flip = k === 'markerStart';
      const svg = `<svg viewBox="0 0 30 14" width="30" height="14"><path d="M${flip ? 9 : 2} 7H${flip ? 28 : 21}" stroke="currentColor" stroke-width="1.6" opacity=".55"/>${kind ? `<path d="${markerD(kind)}" transform="translate(${flip ? 8 : 22} 7) scale(${flip ? -1.6 : 1.6} 1.6)" fill="currentColor"/>` : ''}</svg>`;
      const el = h('span', { class: 'mk-pv' }); el.innerHTML = svg; return el;
    };
    const b = h('button', { class: 'mk-btn', title: `${title} marker` }, pv(cur), svgIcon(ICONS.chevronDown, 9));
    b.onclick = () => {
      const r = b.getBoundingClientRect();
      const pop = h('div', { class: 'cm mk-pop', style: { left: `${r.left}px`, top: `${r.bottom + 2}px` } }, ...[undefined, ...MARKERS.map((m) => m[0])].map((kind) => {
        const it = h('button', { class: `mk-it${kind === cur ? ' on' : ''}`, title: kind ? MARKERS.find((m) => m[0] === kind)![1] : 'None' }, pv(kind));
        it.onclick = () => { pop.remove(); setStyle(ed, { [k]: kind } as never, 'Marker'); this.schedule(); };
        return it;
      }));
      document.body.append(pop);
      setTimeout(() => document.addEventListener('pointerdown', (e) => { if (!pop.contains(e.target as Node)) pop.remove(); }, { once: true }));
    };
    return b;
  }
}

/** Transparency panel: blend mode, opacity, blur (horizontal and vertical, linked by default like Inkscape's). */
export class TransparencyPanel extends Panel {
  private linked = true;
  constructor(ed: Editor) { super(ed, 'transparency'); this.rebuild(); }
  /** Blur X, a link toggle, Blur Y: linked keeps them equal; unlinked is a directional blur. */
  blurRows(): HTMLElement[] {
    const ed = this.ed, st = () => activeStyle(ed);
    const cur = st();
    if (cur.blurY !== undefined && cur.blurY !== cur.blur) this.linked = false;
    const setX = (v: number, f: boolean) => setStyle(ed, this.linked ? { blur: Math.max(0, v), blurY: undefined } : { blur: Math.max(0, v), blurY: st().blurY ?? st().blur }, f ? 'Blur' : false);
    const setY = (v: number, f: boolean) => setStyle(ed, this.linked ? { blur: Math.max(0, v), blurY: undefined } : { blurY: Math.max(0, v) }, f ? 'Blur' : false);
    const link = h('button', { class: `icon-btn small blur-link${this.linked ? ' active' : ''}`, title: this.linked ? 'Blur linked — click for a directional blur (X and Y apart)' : 'Directional blur — click to link X and Y' }, svgIcon(this.linked ? ICONS.link : ICONS.unlink, 14));
    link.onclick = () => { this.linked = !this.linked; if (this.linked) setStyle(ed, { blurY: undefined }, 'Blur'); this.rebuild(); };
    const x = this.slider('Blur X', () => st().blur, setX, 0, 50, 0.5, 'px');
    const y = this.slider('Blur Y', () => st().blurY ?? st().blur, setY, 0, 50, 0.5, 'px');
    return [h('div', { class: 'blur-pair' }, h('div', { class: 'col' }, x, y), link)];
  }
  build() {
    const ed = this.ed, st = () => activeStyle(ed);
    if (!styleTargets(ed).length) { this.el.append(this.hint('Select objects to set their blending, opacity and blur.')); return; }
    const blends: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
    const title = (b: string) => b.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    this.el.append(
      this.select('Blend', blends.map((b) => [b, title(b)] as [BlendMode, string]), () => st().blendMode, (v) => setStyle(ed, { blendMode: v }, 'Blend mode')),
      this.slider('Opacity', () => Math.round(st().opacity * 100), (v, f) => setStyle(ed, { opacity: v / 100 }, f ? 'Opacity' : false), 0, 100, 1, '%', { integer: true }),
      ...this.blurRows(),
      this.hint('Group opacity, blur and blend modes composite the group as one.'),
    );
  }
}

/** Transform panel (Shift+F8 / Ctrl+Shift+M): the Transform block (as in Properties), plus shear and scale by. */
export class TransformPanel extends Panel {
  constructor(ed: Editor) { super(ed, 'transform'); this.rebuild(); }
  build() {
    const ed = this.ed, ids = this.ids;
    if (!ids.length) { this.el.append(this.hint('Select objects to transform them.')); return; }
    let shear = 0, sc = 100;
    const at = () => refWorld(ed, ids);
    this.el.append(...transformBlock(this, ed),
      this.row(
        this.num('', () => shear, (v, f) => { if (f) { applyWorld(ed, ids, numericMatrix('shear', at(), { shear: v, shearAxis: 'h' }), false); this.commit('Shear'); shear = 0; } else shear = v; }, { suffix: '°', title: 'Shear horizontally by (°) — Enter applies, around the reference point', icon: 'shear', prop: null }),
        this.num('', () => sc, (v, f) => { if (f) { applyWorld(ed, ids, numericMatrix('scale', at(), { sx: v, sy: v }), false); this.commit('Scale'); sc = 100; } else sc = v; }, { min: 1, suffix: '%', title: 'Scale uniformly by — Enter applies, around the reference point', icon: 'scaleT', prop: null })));
  }
}

type AlignMode = 'align' | 'grid' | 'circular';
let alignMode: AlignMode = 'align';

/** Align and Distribute (Shift+F7 / Ctrl+Shift+A), Inkscape's: Align, Grid or Circular, picked in the dropdown. */
export class AlignPanel extends Panel {
  constructor(ed: Editor) { super(ed, 'align'); this.rebuild(); }
  build() {
    const mode = new Dropdown({ options: [{ value: 'align', label: 'Align', icon: 'align' }, { value: 'grid', label: 'Grid', icon: 'grid' }, { value: 'circular', label: 'Circular', icon: 'radial' }],
      value: alignMode, icon: alignMode === 'align' ? 'align' : alignMode === 'grid' ? 'grid' : 'radial', cls: 'al-mode', title: 'Align, arrange in a grid or on a circle', onChange: (v) => { alignMode = v as AlignMode; this.rebuild(); } });
    this.el.append(mode.el, alignMode === 'align' ? alignControls(this.ed) : arrangeForm(this.ed, alignMode === 'grid' ? 'grid' : 'circle', 'panel'));
  }
}

/** Pathfinder (Ctrl+Shift+F9): Inkscape's shape modes (one path right away), then Illustrator's pathfinders and the
 *  Path menu's cut / join / split / convert operations in one grid. */
export class PathfinderPanel extends Panel {
  constructor(ed: Editor) { super(ed, 'pathfinder'); this.rebuild(); }
  build() {
    const s = this.ed.store;
    const one = s.selection.length === 1 && s.get(s.selection[0])?.type === 'boolean';
    const mode = (op: BooleanOp, ic: IconName, t: string) => this.iconBtn(ic, `${t} — the result is one path`, () => createBoolean(s, op), one && (s.get(s.selection[0]) as VNode & { op?: string }).op === op);
    const pf = (op: PathfinderOp, label: string, t: string) => h('button', { class: 'pf-btn', title: t, onclick: () => pathfinder(s, op) }, pfIcon(op), h('span', {}, label));
    this.el.append(
      h('div', { class: 'plabel' }, 'Shape modes'),
      this.row(mode('union', 'union', 'Union'), mode('subtract', 'subtract', 'Difference'), mode('intersect', 'intersect', 'Intersection'), mode('exclude', 'exclude', 'Exclusion'),
        h('span', { class: 'spacer' }), one ? this.btn('Expand', () => bakeSelection(s), 'primary', 'Turn this live compound shape (from an older file) into one path') : null),
      h('div', { class: 'plabel' }, 'Pathfinders'),
      h('div', { class: 'pf-grid' },
        pf('divide', 'Divide', 'Every overlap becomes its own piece'), pf('trim', 'Trim', 'Removes hidden parts, keeps colors'), pf('merge', 'Merge', 'Trim and unite pieces with the same fill'),
        pf('crop', 'Crop', 'The top shape crops the others'), pf('outline', 'Outline', 'Each shape becomes its outline'), pf('minusBack', 'Minus Back', 'Shapes behind are cut from the top shape'),
        ...INKSCAPE_OPS.map(([ic, label, t, run]) => h('button', { class: 'pf-btn', title: t, onclick: () => run(s) }, svgIcon(ICONS[ic], 20), h('span', {}, label)))),
      h('div', { class: 'plabel' }, 'Offset'),
      this.row(this.btn('Inset 1px', () => offsetSelection(s, -1)), this.btn('Outset 1px', () => offsetSelection(s, 1))),
    );
  }
}

/** Inkscape's Path menu operations that cut, join and split (Pathfinder panel and Properties' Shape modes). */
export const INKSCAPE_OPS: [IconName, string, string, (s: Editor['store']) => unknown][] = [
  ['division', 'Division', 'The top path cuts the ones under it into pieces (Ctrl+/)', division],
  ['cutPath', 'Cut Path', 'The top path cuts the outlines under it, leaving open pieces (Ctrl+Alt+/)', cutPath],
  ['combine', 'Combine', 'The selected paths become one path (Ctrl+K)', combine],
  ['breakApart', 'Break Apart', 'Each separate part of a path becomes its own path (Shift+Ctrl+K)', breakApart],
  ['splitPath', 'Split Path', 'Each part becomes its own path, holes staying with their outline', splitPath],
  ['fracture', 'Fracture', 'Every overlap becomes its own piece, whole objects kept (Shift+Alt+F)', fracture],
  ['flatten', 'Flatten', 'Removes what is hidden under the objects above (Shift+F)', flatten],
  ['toPath', 'Object to Path', 'Shapes, stars and live effects become plain editable paths (Shift+Ctrl+C)', bakeSelection],
  ['strokeToPath', 'Stroke to Path', 'Strokes become filled shapes, with their display, effects and extra strokes (Ctrl+Alt+C)', strokeToPath],
];

function pfIcon(op: PathfinderOp) {
  const m: Record<PathfinderOp, IconName> = { divide: 'pfDivide', trim: 'pfTrim', merge: 'pfMerge', crop: 'pfCrop', outline: 'pfOutline', minusBack: 'pfMinusBack' };
  return svgIcon(ICONS[m[op]], 20);
}
