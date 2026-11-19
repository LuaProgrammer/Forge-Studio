import { HALFTONE_DEFAULT } from '../../core/paint/halftone';
import { alignControls } from '../aligncontrols';
import { arrangeForm } from '../arrangedialog';
import { Dropdown } from '../components/dropdown';
import { refWorld, transformBlock } from '../transformblock';
import type { Editor } from '../../core/editor';
import type { BlendMode, BooleanOp, VNode } from '../../core/model/types';
import { bakeSelection, createBoolean, offsetSelection } from '../../core/commands';
import { pathfinder, strokeToPath, type PathfinderOp } from '../../core/pathfinder';
import { applyWorld, numericMatrix } from '../../core/tools/edit-tools';
import { h, svgIcon } from '../dom';
import { ICONS, type IconName } from '../icons';
import { activeStyle, Panel, setStyle } from '../widgets';

import { MARKERS, markerD, type MarkerKind } from '../../core/geometry/markers';

/** Stroke panel (Ctrl+F10): weight, caps, corners, miter limit, dashes, markers, stroke to path. */
export class StrokePanel extends Panel {
  constructor(ed: Editor) { super(ed, 'stroke'); this.rebuild(); }
  build() {
    const ed = this.ed, st = () => activeStyle(ed);
    const set = (p: Parameters<typeof setStyle>[1], f: boolean, l = 'Stroke') => setStyle(ed, p, f ? l : false);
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
      inp.onchange = () => {
        const vals = Array.from(inp.closest('.dash-grid')!.querySelectorAll('input')).map((x) => (x as HTMLInputElement).value).map((v) => parseFloat(v)).filter((v) => !Number.isNaN(v) && v >= 0);
        set({ dash: vals.length % 2 ? [...vals, ...vals] : vals }, true, 'Dashes');
      };
      inp.classList.add('nb-in');
      dashFields.push(h('div', { class: 'nb no-lab', title: k ? 'Gap length' : 'Dash length' }, inp));
    }
    this.el.append(
      this.row(this.num('Weight', () => st().strokeWidth, (v, f) => set({ strokeWidth: Math.max(0, v) }, f, 'Stroke weight'), { min: 0, step: 0.5, suffix: 'px' })),
      this.row(h('span', { class: 'row-label' }, 'Cap'), seg([['butt', 'capButt', 'Butt cap'], ['round', 'capRound', 'Round cap'], ['square', 'capSquare', 'Projecting cap']], () => st().lineCap, (v) => set({ lineCap: v as CanvasLineCap }, true, 'Cap'))),
      this.row(h('span', { class: 'row-label' }, 'Align'), seg([['center', 'alignStrokeC', 'Align stroke to center'], ['inside', 'alignStrokeI', 'Align stroke to inside'], ['outside', 'alignStrokeO', 'Align stroke to outside']], () => st().strokeAlign ?? 'center', (v) => set({ strokeAlign: v as 'center' }, true, 'Stroke alignment'))),
      this.row(h('span', { class: 'row-label' }, 'Corner'), seg([['miter', 'joinMiter', 'Miter join'], ['round', 'joinRound', 'Round join'], ['bevel', 'joinBevel', 'Bevel join']], () => st().lineJoin, (v) => set({ lineJoin: v as CanvasLineJoin }, true, 'Join')),
        this.num('Limit', () => st().miterLimit, (v, f) => set({ miterLimit: Math.max(1, v) }, f, 'Miter limit'), { min: 1, step: 0.5, title: 'Miter limit', reset: 4 })),
      this.check('Dashed line', () => st().dash.length > 0, (v) => { set({ dash: v ? [6, 4] : [] }, true, 'Dashes'); this.schedule(); }),
      dashed ? h('div', { class: 'dash-grid' }, ...dashFields) : null as unknown as HTMLElement,
      this.row(h('span', { class: 'row-label' }, 'Markers'), this.markerPick('markerStart', 'Start'), this.markerPick('markerMid', 'Middle nodes'), this.markerPick('markerEnd', 'End')),
      st().markerStart || st().markerMid || st().markerEnd ? this.row(this.num('Marker size', () => (st().markerScale ?? 1) * 100, (v, f) => set({ markerScale: Math.max(0.1, v / 100) }, f, 'Marker size'), { min: 10, step: 10, suffix: '%', reset: 100 })) : null as unknown as HTMLElement,
      this.row(this.btn('Stroke to path', () => strokeToPath(ed.store), '', 'Ctrl+Alt+C — the stroke becomes a filled shape'), this.btn('Outline object', () => pathfinder(ed.store, 'outline'))),
    );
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
  /** Effect › Pixelate › Color Halftone: on / off, the largest dot, the inks, the dot shape and each screen angle. */
  halftoneRows(): HTMLElement[] {
    const ed = this.ed, ht = () => activeStyle(ed).halftone;
    const cur = () => ({ ...HALFTONE_DEFAULT, on: false, ...(ht() ?? {}) });
    const put = (p: Partial<NonNullable<ReturnType<typeof ht>>>, f: boolean) => setStyle(ed, { halftone: { ...cur(), ...p } }, f ? 'Color halftone' : false);
    const on = h('input', { type: 'checkbox' });
    on.checked = !!ht()?.on;
    on.onchange = () => { put({ on: on.checked }, true); this.rebuild(); };
    const rows: HTMLElement[] = [h('div', { class: 'plabel fx-head' }, 'Pixelate'), h('label', { class: 'check' }, on, h('span', {}, 'Color Halftone'))];
    if (!ht()?.on) return rows;
    const c = cur();
    const names = c.mode === 'cmyk' ? ['Cyan', 'Magenta', 'Yellow', 'Black'] : c.mode === 'rgb' ? ['Red', 'Green', 'Blue'] : ['Dots'];
    const defs = c.mode === 'cmyk' ? [108, 162, 90, 45] : c.mode === 'rgb' ? [108, 162, 90] : [45];
    rows.push(
      this.slider('Max. radius', () => cur().radius, (v, f) => put({ radius: Math.max(1, v) }, f), 1, 64, 0.5, 'px'),
      this.select('Inks', [['cmyk', 'CMYK (print, on white)'], ['rgb', 'RGB (light, on black)'], ['mono', 'Mono (black dots)']], () => cur().mode, (v) => { put({ mode: v, angles: v === 'cmyk' ? [108, 162, 90, 45] : v === 'rgb' ? [108, 162, 90] : [45] }, true); this.rebuild(); }),
      this.select('Dot', [['round', 'Round'], ['square', 'Square'], ['line', 'Line']], () => cur().shape ?? 'round', (v) => put({ shape: v }, true)),
      h('div', { class: 'ht-angles' }, ...names.map((nm, i) => this.num(nm, () => cur().angles[i] ?? defs[i], (v, f) => { const a = [...cur().angles]; a[i] = ((v % 360) + 360) % 360; put({ angles: a }, f); }, { suffix: '°', title: `${nm} screen angle`, prop: null }))),
      this.row(this.btn('Default angles', () => put({ angles: defs }, true))),
    );
    return rows;
  }

  build() {
    const ed = this.ed, st = () => activeStyle(ed);
    const blends: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
    const title = (b: string) => b.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    this.el.append(
      this.select('Blend', blends.map((b) => [b, title(b)] as [BlendMode, string]), () => st().blendMode, (v) => setStyle(ed, { blendMode: v }, 'Blend mode')),
      this.slider('Opacity', () => Math.round(st().opacity * 100), (v, f) => setStyle(ed, { opacity: v / 100 }, f ? 'Opacity' : false), 0, 100, 1, '%'),
      ...this.blurRows(),
      ...this.halftoneRows(),
      this.hint('Group opacity, blur and blend modes composite the group as one, like Illustrator and Inkscape.'),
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

/** Pathfinder (Ctrl+Shift+F9): Inkscape's shape modes (one path right away) + Illustrator's pathfinders. */
export class PathfinderPanel extends Panel {
  constructor(ed: Editor) { super(ed, 'pathfinder'); this.rebuild(); }
  build() {
    const s = this.ed.store;
    const one = s.selection.length === 1 && s.get(s.selection[0])?.type === 'boolean';
    const mode = (op: BooleanOp, ic: IconName, t: string) => this.iconBtn(ic, `${t} — the result is one path, like Inkscape`, () => createBoolean(s, op), one && (s.get(s.selection[0]) as VNode & { op?: string }).op === op);
    const pf = (op: PathfinderOp, label: string, t: string) => h('button', { class: 'pf-btn', title: t, onclick: () => pathfinder(s, op) }, pfIcon(op), h('span', {}, label));
    this.el.append(
      h('div', { class: 'plabel' }, 'Shape modes'),
      this.row(mode('union', 'union', 'Union'), mode('subtract', 'subtract', 'Difference'), mode('intersect', 'intersect', 'Intersection'), mode('exclude', 'exclude', 'Exclusion'),
        h('span', { class: 'spacer' }), one ? this.btn('Expand', () => bakeSelection(s), 'primary', 'Turn this live compound shape (from an older file) into one path') : null),
      h('div', { class: 'plabel' }, 'Pathfinders'),
      h('div', { class: 'pf-grid' },
        pf('divide', 'Divide', 'Every overlap becomes its own piece'), pf('trim', 'Trim', 'Removes hidden parts, keeps colors'), pf('merge', 'Merge', 'Trim and unite pieces with the same fill'),
        pf('crop', 'Crop', 'The top shape crops the others'), pf('outline', 'Outline', 'Each shape becomes its outline'), pf('minusBack', 'Minus Back', 'Shapes behind are cut from the top shape')),
      h('div', { class: 'plabel' }, 'Offset'),
      this.row(this.btn('Inset 1px', () => offsetSelection(s, -1)), this.btn('Outset 1px', () => offsetSelection(s, 1))),
    );
  }
}

function pfIcon(op: PathfinderOp) {
  const m: Record<PathfinderOp, IconName> = { divide: 'pfDivide', trim: 'pfTrim', merge: 'pfMerge', crop: 'pfCrop', outline: 'pfOutline', minusBack: 'pfMinusBack' };
  return svgIcon(ICONS[m[op]], 20);
}
