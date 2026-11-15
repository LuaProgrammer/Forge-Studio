import { DEG, movePivot, multiply } from '../core/math/matrix';
import type { Editor } from '../core/editor';
import { stop as mkStop } from '../core/model/factory';
import type { BlendMode, BooleanOp, ImageNode, Paint, RadialNode, RadialParams, RectNode, Style, TextNode, VNode } from '../core/model/types';
import { localBounds, paintOverflow, selectionBounds, worldBounds } from '../core/geometry/compute';
import { align, bakeSelection, createBoolean, distribute, flip, offsetSelection, setPivotRelative, topLevelSelection, translateWorld, type AlignMode } from '../core/commands';
import { paintPreview } from '../core/renderer/paint';
import { clear, h, svgIcon, toast } from './dom';
import { ICONS, type IconName } from './icons';

type Binding = { el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement; get: () => string | number | boolean };
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Context-aware inspector: only shows properties relevant to the current selection. */
export class Inspector {
  readonly el: HTMLDivElement;
  private bindings: Binding[] = [];
  private lockAspect = false;
  onExportPNG: (scales: number[], bleed: boolean, ids?: string[]) => void = () => {};
  onExportSVG: (ids?: string[]) => void = () => {};
  onSlicePreview: (id: string) => void = () => {};

  constructor(private ed: Editor) {
    this.el = h('div', { class: 'inspector' });
    const s = ed.store;
    let queued = false;
    const rebuild = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; this.build(); }); };
    s.on('selection', rebuild);
    s.on('structure', rebuild);
    s.on('load', rebuild);
    s.on('change', () => this.refresh());
    this.build();
  }

  private get ids() { return topLevelSelection(this.ed.store); }
  private get nodes(): VNode[] { return this.ids.map((id) => this.ed.store.get(id)!).filter(Boolean); }

  private boundIds: string[] = [];
  private rebuildQueued = false;

  refresh() {
    // Bindings point at specific nodes; if any vanished (delete, bake, shape builder) rebuild instead.
    if (this.boundIds.some((id) => !this.ed.store.get(id))) {
      if (!this.rebuildQueued) { this.rebuildQueued = true; requestAnimationFrame(() => { this.rebuildQueued = false; this.build(); }); }
      return;
    }
    for (const b of this.bindings) {
      if (document.activeElement === b.el) continue;
      let v: string | number | boolean;
      try { v = b.get(); } catch { continue; }
      if (b.el instanceof HTMLInputElement && b.el.type === 'checkbox') b.el.checked = !!v;
      else if (String(b.el.value) !== String(v)) b.el.value = String(v);
    }
  }

  build() {
    clear(this.el);
    this.bindings = [];
    this.boundIds = this.ids;
    const nodes = this.nodes;
    if (!nodes.length) { this.documentPanel(); return; }
    if (nodes.length > 1 || nodes[0]) this.section('Align', this.alignRow(), true);
    this.transformSection(nodes);
    const n = nodes[0];
    if (nodes.length === 1) {
      if (n.type === 'rect') this.rectSection(n);
      if (n.type === 'text') this.textSection(n);
      if (n.type === 'boolean') this.booleanSection(n.op);
      if (n.type === 'radial') this.radialSection(n);
      if (n.type === 'image') this.imageSection(n);
    } else if (nodes.length >= 2 && nodes.every((x) => x.type !== 'layer')) {
      this.booleanSection(null);
    }
    this.appearanceSection(nodes);
    const shapeLike = nodes.some((x) => x.type !== 'group' && x.type !== 'layer' && x.type !== 'image' && !(x.type === 'radial' && x.params.mode === 'clone'));
    if (shapeLike) { this.paintSection('Fill', 'fill'); this.strokeSection(); }
    if (nodes.length === 1 && n.type !== 'layer') this.sliceSection(n);
    this.exportSection(this.ids);
  }

  // ───────────── building blocks ─────────────
  private section(title: string, body: HTMLElement | HTMLElement[], compact = false, actions?: HTMLElement) {
    const sec = h('section', { class: `insp-section${compact ? ' compact' : ''}` }, h('header', {}, h('span', {}, title), actions ?? null), ...(Array.isArray(body) ? body : [body]));
    this.el.append(sec);
    return sec;
  }

  private num(label: string, get: () => number, set: (v: number, final: boolean) => void, o: { step?: number; min?: number; max?: number; suffix?: string; title?: string } = {}) {
    const input = h('input', { type: 'number', step: String(o.step ?? 1), value: String(r2(get())), title: o.title ?? label });
    if (o.min !== undefined) input.min = String(o.min);
    if (o.max !== undefined) input.max = String(o.max);
    const clampv = (v: number) => Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v));
    input.addEventListener('input', () => { const v = parseFloat(input.value); if (!Number.isNaN(v)) set(clampv(v), false); });
    input.addEventListener('change', () => { const v = parseFloat(input.value); if (!Number.isNaN(v)) set(clampv(v), true); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); e.stopPropagation(); });
    const lab = h('label', { class: 'scrub', title: `${o.title ?? label} — drag to scrub` }, label);
    // Figma-style label scrubbing.
    lab.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      lab.setPointerCapture(e.pointerId);
      let v = get();
      const mv = (ev: PointerEvent) => { v = clampv(v + ev.movementX * (o.step ?? 1) * (ev.shiftKey ? 10 : 1)); set(r2(v), false); input.value = String(r2(v)); };
      const up = () => { lab.removeEventListener('pointermove', mv); lab.removeEventListener('pointerup', up); set(r2(v), true); };
      lab.addEventListener('pointermove', mv);
      lab.addEventListener('pointerup', up);
    });
    this.bindings.push({ el: input, get: () => r2(get()) });
    return h('div', { class: 'field' }, lab, input, o.suffix ? h('span', { class: 'suffix' }, o.suffix) : null);
  }

  private slider(label: string, get: () => number, set: (v: number, final: boolean) => void, min: number, max: number, step = 1) {
    const range = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(get()) });
    const box = h('input', { type: 'number', min: String(min), step: String(step), value: String(r2(get())) });
    range.addEventListener('input', () => { set(+range.value, false); box.value = range.value; });
    range.addEventListener('change', () => set(+range.value, true));
    box.addEventListener('change', () => { const v = parseFloat(box.value); if (!Number.isNaN(v)) set(v, true); });
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') box.blur(); });
    this.bindings.push({ el: range, get: () => get() }, { el: box, get: () => r2(get()) });
    return h('div', { class: 'slider-row' }, h('label', {}, label), range, box);
  }

  private select<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void) {
    const sel = h('select', { title: label }, ...options.map(([v, t]) => h('option', { value: v }, t)));
    sel.value = get();
    sel.addEventListener('change', () => set(sel.value as T));
    sel.addEventListener('keydown', (e) => e.stopPropagation());
    this.bindings.push({ el: sel, get });
    return h('div', { class: 'field wide' }, h('label', {}, label), sel);
  }

  private check(label: string, get: () => boolean, set: (v: boolean) => void) {
    const cb = h('input', { type: 'checkbox' });
    cb.checked = get();
    cb.addEventListener('change', () => set(cb.checked));
    this.bindings.push({ el: cb, get });
    return h('label', { class: 'check' }, cb, h('span', {}, label));
  }

  private iconBtn(icon: IconName, title: string, onclick: () => void, active = false) {
    return h('button', { class: `icon-btn${active ? ' active' : ''}`, title, onclick }, svgIcon(ICONS[icon]));
  }

  private btn(text: string, onclick: () => void, cls = '') { return h('button', { class: `btn ${cls}`, onclick }, text); }

  private row(...els: (HTMLElement | null)[]) { return h('div', { class: 'row' }, ...els); }

  private commit(label: string) { this.ed.store.commit(label); }

  // ───────────── sections ─────────────
  private alignRow() {
    const s = this.ed.store;
    const a = (m: AlignMode, i: IconName, t: string) => this.iconBtn(i, t, () => align(s, m));
    return this.row(
      a('left', 'alignL', 'Align left'), a('hcenter', 'alignHC', 'Align horizontal centres'), a('right', 'alignR', 'Align right'),
      a('top', 'alignT', 'Align top'), a('vcenter', 'alignVC', 'Align vertical centres'), a('bottom', 'alignB', 'Align bottom'),
      this.iconBtn('distH', 'Distribute horizontally', () => distribute(s, 'x')), this.iconBtn('distV', 'Distribute vertically', () => distribute(s, 'y')),
    );
  }

  private transformSection(nodes: VNode[]) {
    const s = this.ed.store;
    const ids = this.ids;
    const single = nodes.length === 1 ? nodes[0] : null;
    const wb = () => selectionBounds(s, ids) ?? { x: 0, y: 0, w: 0, h: 0 };
    const moveTo = (axis: 'x' | 'y', v: number, final: boolean) => {
      const b = wb();
      const d = v - (axis === 'x' ? b.x : b.y);
      for (const id of ids) translateWorld(s, id, axis === 'x' ? d : 0, axis === 'y' ? d : 0);
      s.emit('change');
      if (final) this.commit('Move');
    };
    const size = (axis: 'w' | 'h') => {
      if (single) { const b = localBounds(s, single.id); return b ? (axis === 'w' ? b.w * Math.abs(single.transform.scaleX) : b.h * Math.abs(single.transform.scaleY)) : 0; }
      return axis === 'w' ? wb().w : wb().h;
    };
    const setSize = (axis: 'w' | 'h', v: number, final: boolean) => {
      if (v <= 0) return;
      const before = wb();
      const ratio = v / (size(axis) || 1);
      const apply = (id: string, rx: number, ry: number) => {
        const n = s.get(id)!;
        if (n.type === 'rect' || n.type === 'ellipse' || n.type === 'image') {
          s.update(id, { w: n.w * rx, h: n.h * ry, transform: { pivotX: n.transform.pivotX * rx, pivotY: n.transform.pivotY * ry } } as Partial<VNode>, true);
        } else s.update(id, { transform: { scaleX: n.transform.scaleX * rx, scaleY: n.transform.scaleY * ry } }, true);
      };
      const rx = axis === 'w' || this.lockAspect ? ratio : 1, ry = axis === 'h' || this.lockAspect ? ratio : 1;
      for (const id of ids) {
        const b0 = worldBounds(s, id);
        apply(id, rx, ry);
        // Multi: scale positions relative to the selection's top-left.
        const b1 = worldBounds(s, id);
        if (b0 && b1) {
          const tx = single ? before.x : before.x + (b0.x - before.x) * rx, ty = single ? before.y : before.y + (b0.y - before.y) * ry;
          translateWorld(s, id, tx - b1.x, ty - b1.y);
        }
      }
      s.emit('change');
      if (final) this.commit('Resize');
    };
    const lockBtn = h('button', { class: `icon-btn small${this.lockAspect ? ' active' : ''}`, title: 'Lock aspect ratio' }, svgIcon(this.lockAspect ? ICONS.lock : ICONS.unlock));
    lockBtn.onclick = () => { this.lockAspect = !this.lockAspect; lockBtn.classList.toggle('active', this.lockAspect); lockBtn.replaceChildren(svgIcon(this.lockAspect ? ICONS.lock : ICONS.unlock)); };
    const body: HTMLElement[] = [
      this.row(this.num('X', () => wb().x, (v, f) => moveTo('x', v, f)), this.num('Y', () => wb().y, (v, f) => moveTo('y', v, f))),
      this.row(this.num('W', () => size('w'), (v, f) => setSize('w', v, f), { min: 0.01 }), this.num('H', () => size('h'), (v, f) => setSize('h', v, f), { min: 0.01 }), lockBtn),
    ];
    if (single) {
      body.push(this.row(
        this.num('↻', () => single.transform.rotation, (v, f) => { s.update(single.id, { transform: { rotation: v } }); if (f) this.commit('Rotate'); }, { title: 'Rotation (°)', suffix: '°' }),
        this.iconBtn('flipH', 'Flip horizontal', () => flip(s, 'x')),
        this.iconBtn('flipV', 'Flip vertical', () => flip(s, 'y')),
      ));
      // Pivot: 3×3 presets + exact local coordinates.
      const grid = h('div', { class: 'pivot-grid', title: 'Pivot presets' });
      for (const v of [0, 0.5, 1]) for (const u of [0, 0.5, 1]) {
        grid.append(h('button', { class: 'pivot-dot', title: `Pivot ${u * 100}% / ${v * 100}%`, onclick: () => { setPivotRelative(s, single.id, u, v); this.commit('Set pivot'); } }));
      }
      const pv = (axis: 'x' | 'y') => this.num(axis === 'x' ? 'PX' : 'PY', () => (axis === 'x' ? s.get(single.id)!.transform.pivotX : s.get(single.id)!.transform.pivotY), (v, f) => {
        const t = s.get(single.id)!.transform;
        s.update(single.id, { transform: movePivot(t, axis === 'x' ? v : t.pivotX, axis === 'y' ? v : t.pivotY) });
        if (f) this.commit('Move pivot');
      }, { title: `Pivot ${axis.toUpperCase()} (local)` });
      body.push(h('div', { class: 'row pivot-row' }, grid, h('div', { class: 'col' }, pv('x'), pv('y'))));
    } else {
      body.push(this.row(this.num('↻', () => 0, (v, f) => {
        if (!f) return;
        // Rotate the whole selection around its centre.
        const b = wb(), c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        const cos = Math.cos(v * DEG), sin = Math.sin(v * DEG);
        const R: [number, number, number, number, number, number] = [cos, sin, -sin, cos, c.x - cos * c.x + sin * c.y, c.y - sin * c.x - cos * c.y];
        for (const id of ids) s.setWorldMatrix(id, multiply(R, s.worldMatrix(id)));
        s.emit('change'); this.commit('Rotate');
      }, { title: 'Rotate selection by (°)', suffix: '°' }), this.iconBtn('flipH', 'Flip horizontal', () => flip(s, 'x')), this.iconBtn('flipV', 'Flip vertical', () => flip(s, 'y'))));
    }
    this.section(single ? `${single.name}` : `${nodes.length} objects`, body, false, h('span', { class: 'type-tag' }, single ? single.type : 'mixed'));
  }

  private rectSection(n: RectNode) {
    const s = this.ed.store;
    const setAll = (v: number, f: boolean) => { s.update(n.id, { radius: [v, v, v, v] } as Partial<VNode>); if (f) this.commit('Corner radius'); };
    const one = (i: number, l: string) => this.num(l, () => s.get<RectNode>(n.id)!.radius[i], (v, f) => {
      const r = [...s.get<RectNode>(n.id)!.radius] as RectNode['radius']; r[i] = Math.max(0, v);
      s.update(n.id, { radius: r } as Partial<VNode>); if (f) this.commit('Corner radius');
    }, { min: 0, title: `${l} corner radius` });
    this.section('Corners', [
      this.slider('Radius', () => s.get<RectNode>(n.id)!.radius[0], setAll, 0, Math.round(Math.min(n.w, n.h) / 2)),
      this.row(one(0, '◜'), one(1, '◝')), this.row(one(3, '◟'), one(2, '◞')),
    ]);
  }

  private textSection(n: TextNode) {
    const s = this.ed.store;
    const get = () => s.get<TextNode>(n.id)!;
    const set = (p: Partial<TextNode>, f: boolean) => { s.update(n.id, p as Partial<VNode>); if (f) this.commit('Text'); };
    const ta = h('textarea', { class: 'text-content', rows: 2 });
    ta.value = n.text;
    ta.addEventListener('input', () => set({ text: ta.value }, false));
    ta.addEventListener('change', () => set({ text: ta.value }, true));
    ta.addEventListener('keydown', (e) => e.stopPropagation());
    this.bindings.push({ el: ta, get: () => get().text });
    const fam = h('input', { type: 'text', list: 'vf-fonts', value: n.fontFamily });
    fam.addEventListener('change', () => set({ fontFamily: fam.value }, true));
    fam.addEventListener('keydown', (e) => e.stopPropagation());
    this.bindings.push({ el: fam, get: () => get().fontFamily });
    const fonts = h('datalist', { id: 'vf-fonts' }, ...['Inter, system-ui, sans-serif', 'Gotham, Montserrat, sans-serif', 'Arial, sans-serif', 'Georgia, serif', 'Impact, sans-serif', 'monospace', 'Fredoka One, cursive', 'Luckiest Guy, cursive'].map((f) => h('option', { value: f })));
    this.section('Text', [
      ta,
      h('div', { class: 'field wide' }, h('label', {}, 'Font'), fam, fonts),
      this.row(this.num('Size', () => get().fontSize, (v, f) => set({ fontSize: Math.max(1, v) }, f), { min: 1 }),
        this.select('Weight', [['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra'], ['900', 'Black']], () => String(get().fontWeight) as '400', (v) => set({ fontWeight: +v }, true))),
      this.row(this.num('LH', () => get().lineHeight, (v, f) => set({ lineHeight: v }, f), { step: 0.05, title: 'Line height' }), this.num('LS', () => get().letterSpacing, (v, f) => set({ letterSpacing: v }, f), { step: 0.5, title: 'Letter spacing' })),
      this.row(
        ...(['start', 'middle', 'end'] as const).map((a) => this.iconBtn(a === 'start' ? 'alignL' : a === 'middle' ? 'alignHC' : 'alignR', `Align ${a}`, () => set({ align: a }, true), n.align === a)),
        this.check('Italic', () => get().fontStyle === 'italic', (v) => set({ fontStyle: v ? 'italic' : 'normal' }, true)),
      ),
    ]);
  }

  private booleanSection(current: BooleanOp | null) {
    const s = this.ed.store;
    const ops: [BooleanOp, IconName][] = [['union', 'union'], ['subtract', 'subtract'], ['intersect', 'intersect'], ['exclude', 'exclude']];
    this.section('Boolean', [
      this.row(...ops.map(([op, ic]) => this.iconBtn(ic, op[0].toUpperCase() + op.slice(1), () => createBoolean(s, op), current === op))),
      current ? this.row(this.btn('Bake to Path', () => bakeSelection(s), 'primary')) : h('p', { class: 'hint' }, 'Combines the selection non-destructively — children stay live.'),
    ]);
  }

  private radialSection(n: RadialNode) {
    const s = this.ed.store;
    const p = () => s.get<RadialNode>(n.id)!.params;
    const set = (patch: Partial<RadialParams>, f: boolean) => { s.update(n.id, { params: { ...p(), ...patch } } as Partial<VNode>); if (f) this.commit('Radial'); };
    const body = [
      this.select('Mode', [['wedge', 'Wedges (menu)'], ['clone', 'Clone children']], () => p().mode, (v) => { set({ mode: v as RadialParams['mode'] }, true); this.build(); }),
      this.slider('Count', () => p().count, (v, f) => set({ count: Math.max(1, Math.round(v)) }, f), 1, 48),
      p().mode === 'clone' ? this.slider('Radius', () => p().radius, (v, f) => set({ radius: v }, f), 0, 1000) : null,
      this.slider('Start°', () => p().startAngle, (v, f) => set({ startAngle: v }, f), -180, 180),
      this.slider('Sweep°', () => p().sweep, (v, f) => set({ sweep: v }, f), 1, 360),
      p().mode === 'wedge' ? this.slider('Inner R', () => p().innerRadius, (v, f) => set({ innerRadius: v }, f), 0, 1000) : null,
      p().mode === 'wedge' ? this.slider('Outer R', () => p().outerRadius, (v, f) => set({ outerRadius: v }, f), 1, 1200) : null,
      p().mode === 'wedge' ? this.slider('Gap', () => p().gap, (v, f) => set({ gap: v }, f), 0, 60, 0.5) : null,
      p().mode === 'clone' ? this.check('Auto-rotate elements', () => p().autoRotate, (v) => set({ autoRotate: v }, true)) : null,
      this.row(this.btn(p().mode === 'clone' ? 'Expand to Group' : 'Bake to Path', () => bakeSelection(s), 'primary')),
    ].filter(Boolean) as HTMLElement[];
    this.section('Radial Array', body);
  }

  private imageSection(n: ImageNode) {
    const s = this.ed.store;
    this.section('Image', [
      this.check('Pixelated (nearest-neighbour)', () => !s.get<ImageNode>(n.id)!.smoothing, (v) => { s.update(n.id, { smoothing: !v } as Partial<VNode>); this.commit('Image smoothing'); }),
      this.row(this.btn('Natural size', () => {
        const img = this.ed.renderer.image(n.asset);
        if (img) { s.update(n.id, { w: img.naturalWidth, h: img.naturalHeight, transform: { scaleX: 1, scaleY: 1, pivotX: img.naturalWidth / 2, pivotY: img.naturalHeight / 2 } } as Partial<VNode>); this.commit('Natural size'); }
      })),
    ]);
  }

  private appearanceSection(nodes: VNode[]) {
    const s = this.ed.store;
    const first = () => s.get(nodes[0].id)!.style;
    const setAll = (p: Partial<Style>, f: boolean, label: string) => { for (const n of nodes) s.update(n.id, { style: p }, true); s.emit('change'); if (f) this.commit(label); };
    const blends: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
    this.section('Layer', [
      this.slider('Opacity', () => Math.round(first().opacity * 100), (v, f) => setAll({ opacity: v / 100 }, f, 'Opacity'), 0, 100),
      this.row(
        this.select('Blend', blends.map((b) => [b, b[0].toUpperCase() + b.slice(1)] as [BlendMode, string]), () => first().blendMode, (v) => setAll({ blendMode: v }, true, 'Blend mode')),
        this.num('Blur', () => first().blur, (v, f) => setAll({ blur: Math.max(0, v) }, f, 'Blur'), { min: 0, step: 0.5, title: 'Gaussian blur (px)' }),
      ),
    ]);
  }

  private paintSection(title: string, key: 'fill' | 'stroke', extra: HTMLElement[] = []) {
    const s = this.ed.store;
    const ids = this.ids;
    const get = (): Paint => s.get(ids[0])!.style[key];
    const set = (p: Paint, f: boolean) => { for (const id of ids) s.update(id, { style: { [key]: p } as Partial<Style> }, true); s.emit('change'); if (f) this.commit(title); };
    const paint = get();
    const body: HTMLElement[] = [];
    const swatch = h('span', { class: 'swatch', style: { background: paintPreview(paint) } });
    const type = h('select', { class: 'paint-type' }, ...[['none', 'None'], ['solid', 'Solid'], ['linear', 'Linear'], ['radial', 'Radial']].map(([v, t]) => h('option', { value: v }, t)));
    type.value = paint.type;
    type.addEventListener('keydown', (e) => e.stopPropagation());
    type.addEventListener('change', () => {
      const cur = get();
      const base = cur.type === 'solid' ? cur : cur.type === 'none' ? { color: key === 'fill' ? '#4c8dff' : '#ffffff', alpha: 1 } : { color: cur.stops[0]?.color ?? '#ffffff', alpha: cur.stops[0]?.alpha ?? 1 };
      const b = localBounds(s, ids[0]) ?? { x: 0, y: 0, w: 100, h: 100 };
      const stops = cur.type === 'linear' || cur.type === 'radial' ? cur.stops : [mkStop(0, base.color, base.alpha), mkStop(1, '#000000', base.alpha)];
      let next: Paint;
      switch (type.value) {
        case 'none': next = { type: 'none' }; break;
        case 'solid': next = { type: 'solid', color: base.color, alpha: base.alpha }; break;
        case 'linear': next = { type: 'linear', x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2, stops }; break;
        default: next = { type: 'radial', cx: b.x + b.w / 2, cy: b.y + b.h / 2, fx: b.x + b.w / 2, fy: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2, stops };
      }
      set(next, true);
      this.build();
    });
    body.push(h('div', { class: 'row paint-head' }, swatch, type));
    if (paint.type === 'solid') {
      const color = h('input', { type: 'color', value: paint.color });
      color.addEventListener('input', () => { set({ ...(get() as Extract<Paint, { type: 'solid' }>), color: color.value }, false); swatch.style.background = paintPreview(get()); });
      color.addEventListener('change', () => set({ ...(get() as Extract<Paint, { type: 'solid' }>), color: color.value }, true));
      const hex = h('input', { type: 'text', class: 'hex', value: paint.color.toUpperCase() });
      hex.addEventListener('keydown', (e) => e.stopPropagation());
      hex.addEventListener('change', () => { const v = hex.value.trim().replace(/^#?/, '#'); if (/^#[0-9a-f]{6}$/i.test(v)) set({ ...(get() as Extract<Paint, { type: 'solid' }>), color: v.toLowerCase() }, true); });
      this.bindings.push({ el: color, get: () => (get() as Extract<Paint, { type: 'solid' }>).color ?? '#000000' }, { el: hex, get: () => ((get() as Extract<Paint, { type: 'solid' }>).color ?? '').toUpperCase() });
      body.push(this.row(color, hex, this.num('α', () => Math.round(((get() as Extract<Paint, { type: 'solid' }>).alpha ?? 1) * 100), (v, f) => set({ ...(get() as Extract<Paint, { type: 'solid' }>), alpha: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, suffix: '%', title: 'Alpha' })));
    }
    if (paint.type === 'linear' || paint.type === 'radial') {
      const grad = () => get() as Extract<Paint, { type: 'linear' | 'radial' }>;
      const stopsEl = h('div', { class: 'stops' });
      grad().stops.forEach((st, i) => {
        const c = h('input', { type: 'color', value: st.color });
        const upd = (patch: Partial<typeof st>, f: boolean) => { const g = grad(); const stops = g.stops.map((x, j) => (j === i ? { ...x, ...patch } : x)); set({ ...g, stops } as Paint, f); swatch.style.background = paintPreview(get()); };
        c.addEventListener('input', () => upd({ color: c.value }, false));
        c.addEventListener('change', () => upd({ color: c.value }, true));
        stopsEl.append(h('div', { class: 'row stop-row' }, c,
          this.num('@', () => Math.round((grad().stops[i]?.offset ?? 0) * 100), (v, f) => upd({ offset: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, suffix: '%', title: 'Stop position' }),
          this.num('α', () => Math.round((grad().stops[i]?.alpha ?? 1) * 100), (v, f) => upd({ alpha: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, suffix: '%', title: 'Stop alpha' }),
          grad().stops.length > 2 ? this.iconBtn('trash', 'Remove stop', () => { const g = grad(); set({ ...g, stops: g.stops.filter((_, j) => j !== i) } as Paint, true); this.build(); }) : null,
        ));
      });
      body.push(stopsEl, this.row(this.btn('+ Stop', () => {
        const g = grad(); const last = g.stops[g.stops.length - 1];
        set({ ...g, stops: [...g.stops, mkStop(1, last?.color ?? '#ffffff', last?.alpha ?? 1)].sort((a, b) => a.offset - b.offset) } as Paint, true); this.build();
      })));
      if (paint.type === 'linear') {
        const angle = () => { const g = grad() as Extract<Paint, { type: 'linear' }>; return Math.round(Math.atan2(g.y2 - g.y1, g.x2 - g.x1) / DEG); };
        body.push(this.slider('Angle', angle, (v, f) => {
          const g = grad() as Extract<Paint, { type: 'linear' }>;
          const b = localBounds(s, ids[0]) ?? { x: 0, y: 0, w: 100, h: 100 };
          const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
          const len = (Math.abs(Math.cos(v * DEG)) * b.w + Math.abs(Math.sin(v * DEG)) * b.h) / 2;
          set({ ...g, x1: c.x - Math.cos(v * DEG) * len, y1: c.y - Math.sin(v * DEG) * len, x2: c.x + Math.cos(v * DEG) * len, y2: c.y + Math.sin(v * DEG) * len }, f);
        }, -180, 180));
      } else {
        body.push(this.slider('Radius', () => Math.round((grad() as Extract<Paint, { type: 'radial' }>).r), (v, f) => set({ ...(grad() as Extract<Paint, { type: 'radial' }>), r: Math.max(0.1, v) }, f), 1, 1000));
      }
    }
    if (key === 'fill') body.push(this.select('Rule', [['nonzero', 'Non-zero'], ['evenodd', 'Even-odd']], () => s.get(ids[0])!.style.fillRule as 'nonzero', (v) => { for (const id of ids) s.update(id, { style: { fillRule: v } }, true); s.emit('change'); this.commit('Fill rule'); }));
    body.push(...extra);
    this.section(title, body);
  }

  private strokeSection() {
    const s = this.ed.store, ids = this.ids;
    const st = () => s.get(ids[0])!.style;
    const setAll = (p: Partial<Style>, f: boolean) => { for (const id of ids) s.update(id, { style: p }, true); s.emit('change'); if (f) this.commit('Stroke'); };
    const dash = h('input', { type: 'text', placeholder: 'dash e.g. 4 2', value: st().dash.join(' ') });
    dash.addEventListener('keydown', (e) => e.stopPropagation());
    dash.addEventListener('change', () => setAll({ dash: dash.value.split(/[\s,]+/).map(Number).filter((x) => x >= 0 && !Number.isNaN(x)) }, true));
    this.paintSection('Stroke', 'stroke', st().stroke.type === 'none' ? [] : [
      this.row(this.num('Width', () => st().strokeWidth, (v, f) => setAll({ strokeWidth: Math.max(0, v) }, f), { min: 0, step: 0.5 }), dash),
      this.row(
        this.select('Cap', [['butt', 'Butt'], ['round', 'Round'], ['square', 'Square']], () => st().lineCap as 'butt', (v) => setAll({ lineCap: v }, true)),
        this.select('Join', [['miter', 'Miter'], ['round', 'Round'], ['bevel', 'Bevel']], () => st().lineJoin as 'miter', (v) => setAll({ lineJoin: v }, true)),
      ),
      this.row(this.btn('Outset 1px', () => offsetSelection(s, 1)), this.btn('Inset 1px', () => offsetSelection(s, -1))),
    ]);
  }

  private sliceSection(n: VNode) {
    const s = this.ed.store, ed = this.ed;
    const sl = () => s.get(n.id)!.slice ?? { enabled: false, left: 0, top: 0, right: 0, bottom: 0 };
    const set = (patch: Partial<NonNullable<VNode['slice']>>, f: boolean) => { s.update(n.id, { slice: { ...sl(), ...patch } }); if (f) this.commit('9-slice'); };
    const body: HTMLElement[] = [this.check('Enable 9-slice', () => sl().enabled, (v) => {
      const b = localBounds(s, n.id);
      const def = b ? Math.round(Math.min(b.w, b.h) / 4) : 8;
      set(v && !sl().left && !sl().right && !sl().top && !sl().bottom ? { enabled: true, left: def, right: def, top: def, bottom: def } : { enabled: v }, true);
      ed.sliceEditing = v;
      this.build();
      ed.requestRender();
    })];
    if (sl().enabled) {
      body.push(
        this.row(this.num('L', () => sl().left, (v, f) => set({ left: Math.max(0, v) }, f), { min: 0 }), this.num('T', () => sl().top, (v, f) => set({ top: Math.max(0, v) }, f), { min: 0 })),
        this.row(this.num('R', () => sl().right, (v, f) => set({ right: Math.max(0, v) }, f), { min: 0 }), this.num('B', () => sl().bottom, (v, f) => set({ bottom: Math.max(0, v) }, f), { min: 0 })),
        this.row(
          this.btn(ed.sliceEditing ? 'Hide guides' : 'Edit guides', () => { ed.sliceEditing = !ed.sliceEditing; this.build(); ed.requestRender(); }),
          this.btn('Preview', () => this.onSlicePreview(n.id), 'primary'),
        ),
        this.row(this.btn('Copy Roblox SliceCenter', async () => {
          const b = localBounds(s, n.id); if (!b) return;
          // Exported PNGs are padded for strokes/blur, so offset the centre rect by that padding.
          const pad = paintOverflow(s, [n.id], true);
          const v = sl(), w = Math.round(b.w) + pad * 2, hh = Math.round(b.h) + pad * 2;
          const lua = `ScaleType = Enum.ScaleType.Slice\nSliceCenter = Rect.new(${Math.round(v.left) + pad}, ${Math.round(v.top) + pad}, ${w - Math.round(v.right) - pad}, ${hh - Math.round(v.bottom) - pad})`;
          try { await navigator.clipboard.writeText(lua); toast('SliceCenter copied'); } catch { toast(lua); }
        })),
      );
    }
    this.section('9-Slice', body);
  }

  private exportSection(ids?: string[]) {
    const scales = new Set<number>([1]);
    let bleed = true;
    const chips = h('div', { class: 'chips' }, ...[1, 2, 3, 4].map((sc) => {
      const c = h('button', { class: `chip${scales.has(sc) ? ' active' : ''}` }, `${sc}x`);
      c.onclick = () => { if (scales.has(sc) && scales.size > 1) scales.delete(sc); else scales.add(sc); c.classList.toggle('active', scales.has(sc)); };
      return c;
    }));
    const bleedCb = h('input', { type: 'checkbox' }); bleedCb.checked = bleed;
    bleedCb.onchange = () => { bleed = bleedCb.checked; };
    this.section(ids?.length ? 'Export selection' : 'Export artboard', [
      chips,
      h('label', { class: 'check', title: 'Pixelfix-style edge padding — prevents dark halos when Roblox scales ImageLabels' }, bleedCb, h('span', {}, 'Alpha edge-bleed (Roblox)')),
      this.row(this.btn('PNG', () => this.onExportPNG([...scales].sort(), bleed, ids?.length ? ids : undefined), 'primary'), this.btn('SVG', () => this.onExportSVG(ids?.length ? ids : undefined))),
    ]);
  }

  private documentPanel() {
    const s = this.ed.store, d = () => s.doc;
    const name = h('input', { type: 'text', value: d().name });
    name.addEventListener('keydown', (e) => e.stopPropagation());
    name.addEventListener('change', () => { s.doc.name = name.value.trim() || 'Untitled'; s.emit('change'); this.commit('Rename document'); });
    this.bindings.push({ el: name, get: () => d().name });
    const bg = h('input', { type: 'color', value: d().background.color });
    bg.addEventListener('input', () => { s.doc.background = { ...s.doc.background, color: bg.value, alpha: s.doc.background.alpha || 1 }; s.emit('change'); });
    bg.addEventListener('change', () => this.commit('Background'));
    const presets: [string, number, number][] = [['Icon 64', 64, 64], ['Icon 128', 128, 128], ['Icon 256', 256, 256], ['Icon 512', 512, 512], ['Atlas 1024', 1024, 1024], ['HUD 1920×1080', 1920, 1080]];
    const preset = h('select', {}, h('option', { value: '' }, 'Preset…'), ...presets.map(([n, w, hh]) => h('option', { value: `${w}x${hh}` }, n)));
    preset.addEventListener('change', () => { const [w, hh] = preset.value.split('x').map(Number); if (w) { s.doc.width = w; s.doc.height = hh; s.emit('change'); this.commit('Artboard size'); } });
    this.section('Document', [
      h('div', { class: 'field wide' }, h('label', {}, 'Name'), name),
      this.row(
        this.num('W', () => d().width, (v, f) => { s.doc.width = Math.max(1, Math.round(v)); s.emit('change'); if (f) this.commit('Artboard size'); }, { min: 1 }),
        this.num('H', () => d().height, (v, f) => { s.doc.height = Math.max(1, Math.round(v)); s.emit('change'); if (f) this.commit('Artboard size'); }, { min: 1 }),
      ),
      h('div', { class: 'field wide' }, h('label', {}, 'Size'), preset),
      this.row(bg, this.num('α', () => Math.round(d().background.alpha * 100), (v, f) => { s.doc.background = { ...s.doc.background, alpha: Math.max(0, Math.min(100, v)) / 100 }; s.emit('change'); if (f) this.commit('Background'); }, { min: 0, max: 100, suffix: '%', title: 'Background alpha (0 = transparent)' })),
      d().guides.length ? this.row(this.btn(`Clear ${d().guides.length} guide${d().guides.length > 1 ? 's' : ''}`, () => { s.doc.guides = []; s.emit('change'); this.commit('Clear guides'); this.build(); })) : h('p', { class: 'hint' }, 'Drag from the rulers to add guides.'),
    ]);
    this.exportSection();
    this.section('Tips', [h('p', { class: 'hint' }, 'V select · A nodes · P pen · R rect · O ellipse · T text · G radial · X shape builder · ? all shortcuts')]);
  }
}

