import type { Rect } from '../../core/math/matrix';
import type { Editor } from '../../core/editor';
import type { BlendMode, BooleanOp, VNode } from '../../core/model/types';
import { selectionBounds, worldBounds } from '../../core/geometry/compute';
import { bakeSelection, createBoolean, flip, offsetSelection, topLevelSelection, translateWorld } from '../../core/commands';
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
        const vals = Array.from(inp.parentElement!.querySelectorAll('input')).map((x) => (x as HTMLInputElement).value).map((v) => parseFloat(v)).filter((v) => !Number.isNaN(v) && v >= 0);
        set({ dash: vals.length % 2 ? [...vals, ...vals] : vals }, true, 'Dashes');
      };
      dashFields.push(inp);
    }
    this.el.append(
      this.row(this.num('Weight', () => st().strokeWidth, (v, f) => set({ strokeWidth: Math.max(0, v) }, f, 'Stroke weight'), { min: 0, step: 0.5, suffix: 'px' })),
      this.row(h('span', { class: 'row-label' }, 'Cap'), seg([['butt', 'capButt', 'Butt cap'], ['round', 'capRound', 'Round cap'], ['square', 'capSquare', 'Projecting cap']], () => st().lineCap, (v) => set({ lineCap: v as CanvasLineCap }, true, 'Cap'))),
      this.row(h('span', { class: 'row-label' }, 'Corner'), seg([['miter', 'joinMiter', 'Miter join'], ['round', 'joinRound', 'Round join'], ['bevel', 'joinBevel', 'Bevel join']], () => st().lineJoin, (v) => set({ lineJoin: v as CanvasLineJoin }, true, 'Join')),
        this.num('Limit', () => st().miterLimit, (v, f) => set({ miterLimit: Math.max(1, v) }, f, 'Miter limit'), { min: 1, step: 0.5, title: 'Miter limit' })),
      this.check('Dashed line', () => st().dash.length > 0, (v) => { set({ dash: v ? [6, 4] : [] }, true, 'Dashes'); this.schedule(); }),
      dashed ? h('div', { class: 'dash-grid' }, ...dashFields) : null as unknown as HTMLElement,
      this.row(h('span', { class: 'row-label' }, 'Markers'), this.markerPick('markerStart', 'Start'), this.markerPick('markerMid', 'Middle nodes'), this.markerPick('markerEnd', 'End')),
      st().markerStart || st().markerMid || st().markerEnd ? this.row(this.num('Marker size', () => (st().markerScale ?? 1) * 100, (v, f) => set({ markerScale: Math.max(0.1, v / 100) }, f, 'Marker size'), { min: 10, step: 10, suffix: '%' })) : null as unknown as HTMLElement,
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
  build() {
    const ed = this.ed, st = () => activeStyle(ed);
    const blends: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
    const title = (b: string) => b.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    this.el.append(
      this.select('Blend', blends.map((b) => [b, title(b)] as [BlendMode, string]), () => st().blendMode, (v) => setStyle(ed, { blendMode: v }, 'Blend mode')),
      this.slider('Opacity', () => Math.round(st().opacity * 100), (v, f) => setStyle(ed, { opacity: v / 100 }, f ? 'Opacity' : false), 0, 100, 1, '%'),
      ...this.blurRows(),
      this.hint('Group opacity, blur and blend modes composite the group as one, like Illustrator and Inkscape.'),
    );
  }
}

/** Transform panel (Shift+F8 / Ctrl+Shift+M): reference point, X/Y/W/H, rotate, shear, scale %, flip. */
export class TransformPanel extends Panel {
  private ref = { u: 0, v: 0 };
  constructor(ed: Editor) { super(ed, 'transform'); this.rebuild(); }
  private b(): Rect { return selectionBounds(this.ed.store, this.ids) ?? { x: 0, y: 0, w: 0, h: 0 }; }
  private origin() { const b = this.b(); return { x: b.x + b.w * this.ref.u, y: b.y + b.h * this.ref.v }; }
  build() {
    const ed = this.ed, s = ed.store, ids = this.ids;
    if (!ids.length) { this.el.append(this.hint('Select objects to transform them.')); return; }
    const grid = h('div', { class: 'pivot-grid ref', title: 'Reference point' });
    for (const v of [0, 0.5, 1]) for (const u of [0, 0.5, 1]) {
      const d = h('button', { class: `pivot-dot${this.ref.u === u && this.ref.v === v ? ' on' : ''}` });
      d.onclick = () => { this.ref = { u, v }; this.rebuild(); };
      grid.append(d);
    }
    const moveTo = (axis: 'x' | 'y', val: number, f: boolean) => {
      const o = this.origin(), d = val - (axis === 'x' ? o.x : o.y);
      for (const id of ids) translateWorld(s, id, axis === 'x' ? d : 0, axis === 'y' ? d : 0);
      s.emit('change'); if (f) this.commit('Move');
    };
    const resize = (axis: 'w' | 'h', val: number, f: boolean) => {
      const b = this.b(), cur = axis === 'w' ? b.w : b.h;
      if (val <= 0 || cur <= 0) return;
      const k = val / cur;
      this.applyM(numericMatrix('scale', this.origin(), { sx: axis === 'w' ? k * 100 : 100, sy: axis === 'h' ? k * 100 : 100 }), f, 'Resize');
    };
    let rot = 0, shear = 0, sc = 100;
    this.el.append(
      h('div', { class: 'row pivot-row' }, grid, h('div', { class: 'col' },
        this.row(this.unum('X', () => this.origin().x, (v, f) => moveTo('x', v, f)), this.unum('Y', () => this.origin().y, (v, f) => moveTo('y', v, f)), this.unitSelect()),
        this.row(this.unum('W', () => this.b().w, (v, f) => resize('w', v, f), { min: 0.01 }), this.unum('H', () => this.b().h, (v, f) => resize('h', v, f), { min: 0.01 })))),
      this.row(
        this.num('∠', () => rot, (v, f) => { if (f) { this.applyM(numericMatrix('rotate', this.origin(), { angle: v }), true, 'Rotate'); rot = 0; } else rot = v; }, { suffix: '°', title: 'Rotate by (° counter-clockwise) — Enter to apply' }),
        this.num('⧄', () => shear, (v, f) => { if (f) { this.applyM(numericMatrix('shear', this.origin(), { shear: v, shearAxis: 'h' }), true, 'Shear'); shear = 0; } else shear = v; }, { suffix: '°', title: 'Shear horizontally by (°) — Enter to apply' }),
      ),
      this.row(this.num('%', () => sc, (v, f) => { if (f) { this.applyM(numericMatrix('scale', this.origin(), { sx: v, sy: v }), true, 'Scale'); sc = 100; } else sc = v; }, { min: 1, suffix: '%', title: 'Scale uniformly by — Enter to apply' }),
        this.iconBtn('flipH', 'Flip horizontal', () => flip(s, 'x')), this.iconBtn('flipV', 'Flip vertical', () => flip(s, 'y'))),
      this.hint('Rotation, shear and scale fields apply when you press Enter, around the reference point.'),
    );
  }
  private applyM(M: Parameters<typeof applyWorld>[2], final: boolean, label: string) {
    if (!final) return;
    applyWorld(this.ed, this.ids, M, false);
    this.commit(label);
  }
}

/** Align panel (Shift+F7 / Ctrl+Shift+A): align to selection, artboard or key object; distribute objects and spacing. */
export class AlignPanel extends Panel {
  private to: 'selection' | 'artboard' | 'key' = 'selection';
  private gap = 10;
  constructor(ed: Editor) { super(ed, 'align'); this.rebuild(); }
  build() {
    const s = this.ed.store;
    const target = (ids: string[]): Rect | null => {
      if (this.to === 'artboard' || ids.length === 1) return { x: 0, y: 0, w: s.doc.width, h: s.doc.height };
      if (this.to === 'key') return worldBounds(s, ids[ids.length - 1]);
      return selectionBounds(s, ids);
    };
    const al = (mode: 'l' | 'hc' | 'r' | 't' | 'vc' | 'b') => {
      const ids = topLevelSelection(s), t = target(ids); if (!t) return;
      for (const id of ids) {
        if (this.to === 'key' && id === ids[ids.length - 1]) continue;
        const b = worldBounds(s, id); if (!b) continue;
        const dx = mode === 'l' ? t.x - b.x : mode === 'hc' ? t.x + t.w / 2 - b.x - b.w / 2 : mode === 'r' ? t.x + t.w - b.x - b.w : 0;
        const dy = mode === 't' ? t.y - b.y : mode === 'vc' ? t.y + t.h / 2 - b.y - b.h / 2 : mode === 'b' ? t.y + t.h - b.y - b.h : 0;
        translateWorld(s, id, dx, dy);
      }
      s.emit('change'); this.commit('Align');
    };
    const dist = (axis: 'x' | 'y', by: 'start' | 'center' | 'end' | 'gap') => {
      const ids = topLevelSelection(s);
      const items = ids.map((id) => ({ id, b: worldBounds(s, id)! })).filter((i) => i.b).sort((a, b) => (axis === 'x' ? a.b.x - b.b.x : a.b.y - b.b.y));
      if (items.length < (by === 'gap' ? 2 : 3)) return;
      const pos = (b: Rect) => (axis === 'x' ? [b.x, b.x + b.w / 2, b.x + b.w][by === 'start' ? 0 : by === 'center' ? 1 : 2] : [b.y, b.y + b.h / 2, b.y + b.h][by === 'start' ? 0 : by === 'center' ? 1 : 2]);
      if (by === 'gap') {
        let cur = axis === 'x' ? items[0].b.x + items[0].b.w + this.gap : items[0].b.y + items[0].b.h + this.gap;
        for (const it of items.slice(1)) { const p = axis === 'x' ? it.b.x : it.b.y; translateWorld(s, it.id, axis === 'x' ? cur - p : 0, axis === 'y' ? cur - p : 0); cur += (axis === 'x' ? it.b.w : it.b.h) + this.gap; }
      } else {
        const a = pos(items[0].b), z = pos(items[items.length - 1].b);
        items.forEach((it, i) => { const want = a + ((z - a) * i) / (items.length - 1), d = want - pos(it.b); translateWorld(s, it.id, axis === 'x' ? d : 0, axis === 'y' ? d : 0); });
      }
      s.emit('change'); this.commit('Distribute');
    };
    const b = (ic: IconName, t: string, fn: () => void) => this.iconBtn(ic, t, fn);
    this.el.append(
      h('div', { class: 'plabel' }, 'Align objects'),
      this.row(b('alignL', 'Horizontal align left', () => al('l')), b('alignHC', 'Horizontal align center', () => al('hc')), b('alignR', 'Horizontal align right', () => al('r')),
        b('alignT', 'Vertical align top', () => al('t')), b('alignVC', 'Vertical align center', () => al('vc')), b('alignB', 'Vertical align bottom', () => al('b'))),
      h('div', { class: 'plabel' }, 'Distribute objects'),
      this.row(b('alignL', 'Distribute left edges', () => dist('x', 'start')), b('distH', 'Distribute horizontal centers', () => dist('x', 'center')), b('alignR', 'Distribute right edges', () => dist('x', 'end')),
        b('alignT', 'Distribute top edges', () => dist('y', 'start')), b('distV', 'Distribute vertical centers', () => dist('y', 'center')), b('alignB', 'Distribute bottom edges', () => dist('y', 'end'))),
      h('div', { class: 'plabel' }, 'Distribute spacing'),
      this.row(b('distH', 'Horizontal spacing', () => dist('x', 'gap')), b('distV', 'Vertical spacing', () => dist('y', 'gap')), this.num('Gap', () => this.gap, (v) => { this.gap = v; }, { suffix: 'px' })),
      this.select('Align to', [['selection', 'Selection'], ['artboard', 'Artboard'], ['key', 'Key object (last selected)']], () => this.to, (v) => { this.to = v; }),
    );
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
