import { deg360 } from '../../core/units';
import { movePivot } from '../../core/math/matrix';
import type { Editor } from '../../core/editor';
import type { BooleanOp, CornerStyle, ImageNode, PathNode, RadialNode, RadialParams, RectNode, StarNode, TextNode, VNode } from '../../core/model/types';
import { localBounds, selectionBounds, worldBounds } from '../../core/geometry/compute';
import { bakeSelection, createBoolean, flip, releaseClip, setPivotRelative, translateWorld } from '../../core/commands';
import { cornerName, hasLiveCorners, keepCornerInDoc, rectCorner } from '../../core/geometry/corners';
import { cornerChoices, cornerIcon, customCornerDialog } from '../cornerdialog';
import { contextMenu } from '../ctxmenu';
import { paintPreview } from '../../core/renderer/paint';
import { fontButton } from '../fontpicker';
import { alignControls } from '../aligncontrols';
import { h, svgIcon } from '../dom';
import { ICONS, type IconName } from '../icons';
import { activeStyle, getPaint, Panel, setPaint, setStyle } from '../widgets';

/**
 * Properties (Illustrator's main panel): only what applies to the current selection — Transform, the shape's own
 * settings (corners, live polygon/star, text, radial, image), Appearance and quick actions. With nothing selected
 * it shows the document and the style for new objects.
 */
export class PropertiesPanel extends Panel {
  private lockAspect = false;
  onExportPNG: (scales: number[], bleed: boolean, ids?: string[]) => void = () => {};
  onExportSVG: (ids?: string[]) => void = () => {};
  onSlicePreview: (id: string) => void = () => {};
  onExportDialog: () => void = () => {};
  onOpenPanel: (id: string) => void = () => {};
  constructor(ed: Editor) { super(ed, 'properties'); this.rebuild(); }

  private get nodes(): VNode[] { return this.ids.map((id) => this.ed.store.get(id)!).filter(Boolean); }

  build() {
    const nodes = this.nodes;
    if (!nodes.length) { this.documentPanel(); return; }
    const n = nodes[0];
    this.transformSection(nodes);
    if (nodes.length === 1) {
      if (n.type === 'rect') this.rectSection(n);
      if (n.type === 'star') this.starSection(n);
      if (n.type === 'path' && hasLiveCorners(n.d)) this.pathCornersSection(n);
      if (n.type === 'text') this.textSection(n);
      if (n.type === 'boolean') this.booleanSection(n.op);
      if (n.type === 'radial') this.radialSection(n);
      if (n.type === 'image') this.imageSection(n);
      if (n.type === 'offset') this.offsetSection(n);
      if (n.type === 'ellipse') this.ellipseSection(n);
      if (n.type === 'group' && n.clip) this.sub(n.clip === 'clip' ? 'Clip group' : 'Mask group', this.hint(`The top object ${n.clip === 'clip' ? 'clips' : 'masks'} the others. Double-click to edit inside.`), this.row(this.btn(n.clip === 'clip' ? 'Release Clip' : 'Release Mask', () => releaseClip(this.ed.store, n.clip!))));
    }
    this.appearanceSection();
    if (nodes.length >= 2) this.booleanSection(null);
    this.alignSection();
    this.exportSection(this.ids);
  }

  // ───────────── transform ─────────────
  private transformSection(nodes: VNode[]) {
    const s = this.ed.store, ids = this.ids;
    const single = nodes.length === 1 ? nodes[0] : null;
    const wb = () => selectionBounds(s, ids) ?? { x: 0, y: 0, w: 0, h: 0 };
    const moveTo = (axis: 'x' | 'y', v: number, final: boolean) => {
      const b = wb(), d = v - (axis === 'x' ? b.x : b.y);
      for (const id of ids) translateWorld(s, id, axis === 'x' ? d : 0, axis === 'y' ? d : 0);
      s.emit('change'); if (final) this.commit('Move');
    };
    const size = (axis: 'w' | 'h') => {
      if (single) { const b = localBounds(s, single.id); return b ? (axis === 'w' ? b.w * Math.abs(single.transform.scaleX) : b.h * Math.abs(single.transform.scaleY)) : 0; }
      return axis === 'w' ? wb().w : wb().h;
    };
    const setSize = (axis: 'w' | 'h', v: number, final: boolean) => {
      if (v <= 0) return;
      const before = wb(), ratio = v / (size(axis) || 1);
      const rx = axis === 'w' || this.lockAspect ? ratio : 1, ry = axis === 'h' || this.lockAspect ? ratio : 1;
      for (const id of ids) {
        const n = s.get(id)!, b0 = worldBounds(s, id);
        if (n.type === 'rect' || n.type === 'ellipse' || n.type === 'image') s.update(id, { w: n.w * rx, h: n.h * ry, transform: { pivotX: n.transform.pivotX * rx, pivotY: n.transform.pivotY * ry } } as Partial<VNode>, true);
        else s.update(id, { transform: { scaleX: n.transform.scaleX * rx, scaleY: n.transform.scaleY * ry } }, true);
        const b1 = worldBounds(s, id);
        if (b0 && b1) translateWorld(s, id, (single ? before.x : before.x + (b0.x - before.x) * rx) - b1.x, (single ? before.y : before.y + (b0.y - before.y) * ry) - b1.y);
      }
      s.emit('change'); if (final) this.commit('Resize');
    };
    const lock = h('button', { class: `icon-btn small${this.lockAspect ? ' active' : ''}`, title: 'Constrain width and height proportions' }, svgIcon(this.lockAspect ? ICONS.link : ICONS.unlink));
    lock.onclick = () => { this.lockAspect = !this.lockAspect; lock.classList.toggle('active', this.lockAspect); lock.replaceChildren(svgIcon(this.lockAspect ? ICONS.link : ICONS.unlink)); };
    const body: HTMLElement[] = [
      this.row(this.unum('X', () => wb().x, (v, f) => moveTo('x', v, f)), this.unum('Y', () => wb().y, (v, f) => moveTo('y', v, f)), this.unitSelect()),
      this.row(this.unum('W', () => size('w'), (v, f) => setSize('w', v, f), { min: 0.01 }), this.unum('H', () => size('h'), (v, f) => setSize('h', v, f), { min: 0.01 }), lock),
    ];
    if (single) {
      body.push(this.row(
        this.num('∠', () => deg360(-single.transform.rotation), (v, f) => { s.update(single.id, { transform: { rotation: -deg360(v) } }); if (f) this.commit('Rotate'); }, { title: 'Rotation (0–360°, counter-clockwise, like Inkscape)', suffix: '°' }),
        this.iconBtn('flipH', 'Flip horizontal (H)', () => flip(s, 'x')),
        this.iconBtn('flipV', 'Flip vertical (V)', () => flip(s, 'y')),
      ));
      const grid = h('div', { class: 'pivot-grid', title: 'Rotation center (pivot)' });
      for (const v of [0, 0.5, 1]) for (const u of [0, 0.5, 1]) grid.append(h('button', { class: 'pivot-dot', title: `Pivot ${u * 100}% / ${v * 100}%`, onclick: () => { setPivotRelative(s, single.id, u, v); this.commit('Set pivot'); } }));
      const pv = (axis: 'x' | 'y') => this.num(axis === 'x' ? 'PX' : 'PY', () => (axis === 'x' ? s.get(single.id)!.transform.pivotX : s.get(single.id)!.transform.pivotY), (v, f) => {
        const t = s.get(single.id)!.transform;
        s.update(single.id, { transform: movePivot(t, axis === 'x' ? v : t.pivotX, axis === 'y' ? v : t.pivotY) });
        if (f) this.commit('Move pivot');
      }, { title: `Pivot ${axis.toUpperCase()} (local)` });
      body.push(h('div', { class: 'row pivot-row' }, grid, h('div', { class: 'col' }, pv('x'), pv('y'))));
    } else body.push(this.row(this.iconBtn('flipH', 'Flip horizontal', () => flip(s, 'x')), this.iconBtn('flipV', 'Flip vertical', () => flip(s, 'y')), this.btn('More…', () => this.onOpenPanel('transform'))));
    this.sub(single ? `Transform · ${single.name}` : `Transform · ${nodes.length} objects`, ...body);
  }

  /** Ellipse arc (Inkscape): start and end angles, slice / arc / chord, make whole. Also the diamonds in the Node tool. */
  private ellipseSection(n: Extract<VNode, { type: 'ellipse' }>) {
    const s = this.ed.store, cur = () => s.get(n.id) as Extract<VNode, { type: 'ellipse' }>;
    const set = (p: Partial<Extract<VNode, { type: 'ellipse' }>>, f: boolean) => { s.update(n.id, { start: cur().start ?? 0, end: cur().end ?? 0, ...p } as Partial<VNode>); if (f) this.commit('Arc'); };
    const seg = h('div', { class: 'seg' }, ...([['slice', 'Slice (pie)'], ['arc', 'Open arc'], ['chord', 'Chord']] as const).map(([k, t]) =>
      h('button', { class: `btn small${(cur().arc ?? 'slice') === k ? ' active' : ''}`, title: t, onclick: () => set({ arc: k }, true) }, t.split(' ')[0])));
    this.sub('Arc',
      this.row(this.num('Start', () => cur().start ?? 0, (v, f) => set({ start: ((v % 360) + 360) % 360 }, f), { suffix: '°' }), this.num('End', () => cur().end ?? 0, (v, f) => set({ end: ((v % 360) + 360) % 360 }, f), { suffix: '°' })),
      this.row(seg, this.btn('Whole', () => { s.update(n.id, { start: undefined, end: undefined } as Partial<VNode>); this.commit('Whole ellipse'); }, '', 'Make it a whole ellipse again')),
      this.hint('In the Node tool (N), drag the diamonds: inside the ellipse makes a chord, outside a slice. Ctrl: 15° steps.'));
  }

  /** Dynamic / linked offset: the distance (also the diamond on the canvas), and turning it into a plain path. */
  private offsetSection(n: Extract<VNode, { type: 'offset' }>) {
    const s = this.ed.store, cur = () => s.get(n.id) as Extract<VNode, { type: 'offset' }>;
    const src = n.source ? s.get(n.source) : null;
    this.sub(n.source ? 'Linked offset' : 'Dynamic offset',
      this.num('Distance', () => cur().distance, (v, f) => { s.update(n.id, { distance: v } as Partial<VNode>); if (f) this.commit('Offset'); }, { step: 0.5, suffix: 'px', title: 'Offset distance (negative shrinks) — or drag the diamond on the canvas' }),
      n.source ? this.hint(src ? `Follows “${src.name}”: edit that object and this one updates.` : 'Its source was deleted; it keeps the last outline.') : null,
      this.row(this.btn('Object to Path', () => bakeSelection(s), '', 'Make it a plain, editable path'), n.source && src ? this.btn('Select source', () => s.setSelection([src.id])) : null));
  }

  // ───────────── shape settings ─────────────
  /** Corner style for every corner (custom corners included), with the Custom Corners window beside it. */
  private cornerStyleSelect(get: () => CornerStyle | 'mixed', set: (v: CornerStyle) => void) {
    const opts = cornerChoices().map(([v, t]) => [v, t] as [string, string]);
    if (get() === 'mixed') opts.unshift(['mixed', 'Mixed']);
    const pick = (v: CornerStyle) => { keepCornerInDoc(this.ed.store, v); set(v); };
    const f = this.select<string>('Style', opts, get, (v) => { if (v !== 'mixed') pick(v as CornerStyle); });
    f.append(h('button', { class: 'icon-btn small', title: 'Custom corners… (paste an SVG as a corner)', onclick: () => customCornerDialog((v) => { pick(v); this.schedule(); }) }, svgIcon(ICONS.cornerCustTL, 14)));
    return f;
  }

  /** One button per rectangle corner: shows its style, click for the style menu. */
  private cornerButtons(n: RectNode) {
    const s = this.ed.store, cur = () => s.get<RectNode>(n.id)!;
    const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'], rot = [0, 90, 180, 270];
    const set = (i: number, v: CornerStyle) => {
      keepCornerInDoc(s, v);
      const cs = [0, 1, 2, 3].map((k) => rectCorner(cur(), k)) as NonNullable<RectNode['cornerStyles']>;
      cs[i] = v;
      s.update(n.id, { cornerStyles: cs } as Partial<VNode>); this.commit('Corner style'); this.schedule();
    };
    const btn = (i: number) => {
      const st = rectCorner(cur(), i);
      const ic = svgIcon(ICONS[cornerIcon(st)], 15);
      ic.style.transform = `rotate(${rot[i]}deg)`;
      const b = h('button', { class: 'icon-btn corner-st', title: `${names[i]} corner: ${cornerName(st)} — click to change` }, ic);
      b.onclick = () => {
        const r = b.getBoundingClientRect();
        contextMenu(r.left, r.bottom + 2, [{ head: `${names[i]} corner` }, ...cornerChoices().map(([v, t, icon]) => ({ label: t, icon, check: v === rectCorner(cur(), i), run: () => set(i, v) })), null,
          { label: 'Custom corners…', icon: 'cornerCustTL' as const, run: () => customCornerDialog((v) => set(i, v)) }]);
      };
      return b;
    };
    return h('div', { class: 'row corner-sts', title: 'Each corner can have its own style' }, h('span', { class: 'row-label' }, 'Corners'), btn(0), btn(1), btn(3), btn(2));
  }

  private rectSection(n: RectNode) {
    const s = this.ed.store;
    const cur = () => s.get<RectNode>(n.id)!;
    const setAll = (v: number, f: boolean) => { s.update(n.id, { radius: [v, v, v, v] } as Partial<VNode>); if (f) this.commit('Corner radius'); };
    const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
    const one = (i: number, _l: string, rot: number) => { const f0 = this.num('', () => cur().radius[i], (v, f) => { const r = [...cur().radius] as RectNode['radius']; r[i] = Math.max(0, v); s.update(n.id, { radius: r } as Partial<VNode>); if (f) this.commit('Corner radius'); }, { min: 0, title: `${names[i]} corner radius`, icon: 'cornerTL' }); const ic = f0.querySelector('svg'); if (ic) ic.style.transform = `rotate(${rot}deg)`; return f0; };
    this.sub('Rectangle · corners',
      this.slider('All', () => cur().radius[0], setAll, 0, Math.round(Math.min(n.w, n.h) / 2)),
      this.row(one(0, '', 0), one(1, '', 90)), this.row(one(3, '', 270), one(2, '', 180)),
      this.cornerStyleSelect(() => { const c = [0, 1, 2, 3].map((i) => rectCorner(cur(), i)); return c.every((x) => x === c[0]) ? c[0] : 'mixed'; }, (v) => { s.update(n.id, { cornerStyle: v, cornerStyles: undefined } as Partial<VNode>); this.commit('Corner style'); this.schedule(); }),
      this.cornerButtons(n),
      this.hint('Tip: drag the circles inside the corners on the canvas. Shift+drag rounds one corner.'),
    );
  }

  private starSection(n: StarNode) {
    const s = this.ed.store;
    const cur = () => s.get<StarNode>(n.id)!;
    const set = (p: Partial<StarNode>, f: boolean, label = 'Shape') => { s.update(n.id, p as Partial<VNode>); if (f) this.commit(label); };
    this.sub(n.star ? 'Star' : 'Polygon',
      this.row(this.check('Star', () => cur().star, (v) => { set({ star: v, name: v ? 'Star' : 'Polygon' } as Partial<StarNode>, true); this.schedule(); })),
      this.slider(n.star ? 'Points' : 'Sides', () => cur().points, (v, f) => set({ points: Math.max(3, Math.round(v)) }, f), 3, 32),
      this.slider('Radius', () => cur().outer, (v, f) => set({ outer: Math.max(0.5, v) }, f), 1, 1000),
      n.star ? this.slider('Inner %', () => Math.round((cur().inner / cur().outer) * 100), (v, f) => set({ inner: (cur().outer * Math.max(1, v)) / 100 }, f), 1, 100) : null,
      this.slider('Corners', () => cur().corner, (v, f) => set({ corner: Math.max(0, v) }, f, 'Corner radius'), 0, 200),
      this.cornerStyleSelect(() => cur().cornerStyle ?? 'round', (v) => set({ cornerStyle: v }, true, 'Corner style')),
    );
  }

  private pathCornersSection(n: PathNode) {
    const s = this.ed.store;
    const radii = () => s.get<PathNode>(n.id)!.d.flatMap((sp) => sp.nodes.map((a) => a.r ?? 0)).filter((r) => r > 0);
    this.sub('Live corners',
      this.num('Radius', () => Math.max(0, ...radii()), (v, f) => {
        const p = s.get<PathNode>(n.id)!;
        p.d = p.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ((a.r ?? 0) > 0 ? { ...a, r: Math.max(0.0001, v) } : a)) }));
        s.changed(n.id); if (f) this.commit('Corner radius');
      }, { min: 0, title: 'Radius of every rounded corner on this path' }),
      this.row(this.btn('Expand corners', () => bakeSelection(s), '', 'Turn the rounded corners into real anchor points')),
      this.hint('Select anchors with the Node tool (N) and drag the corner circles to round more corners.'),
    );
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
    const fam = fontButton(() => get().fontFamily, (f) => set({ fontFamily: `"${f}", sans-serif` }, true));
    this.sub('Character',
      ta,
      h('div', { class: 'field wide' }, h('label', {}, 'Font'), fam),
      this.row(this.num('Size', () => get().fontSize, (v, f) => set({ fontSize: Math.max(1, v) }, f), { min: 1, suffix: 'px' }),
        this.select('', [['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra Bold'], ['900', 'Black']], () => String(get().fontWeight) as '400', (v) => set({ fontWeight: +v }, true), false)),
      this.row(this.num('↕', () => get().lineHeight, (v, f) => set({ lineHeight: v }, f), { step: 0.05, title: 'Line height' }), this.num('↔', () => get().letterSpacing, (v, f) => set({ letterSpacing: v }, f), { step: 0.5, title: 'Tracking' })),
      this.row(
        ...(['start', 'middle', 'end'] as const).map((a) => this.iconBtn(a === 'start' ? 'alignL' : a === 'middle' ? 'alignHC' : 'alignR', `Align ${a}`, () => { set({ align: a }, true); this.schedule(); }, n.align === a)),
        this.check('Italic', () => get().fontStyle === 'italic', (v) => set({ fontStyle: v ? 'italic' : 'normal' }, true)),
      ),
    );
  }

  private booleanSection(current: BooleanOp | null) {
    const s = this.ed.store;
    const ops: [BooleanOp, IconName, string][] = [['union', 'union', 'Unite'], ['subtract', 'subtract', 'Minus Front'], ['intersect', 'intersect', 'Intersect'], ['exclude', 'exclude', 'Exclude']];
    this.sub(current ? 'Compound shape (live)' : 'Shape modes',
      this.row(...ops.map(([op, ic, label]) => this.iconBtn(ic, `${label} — the result is one path, like Inkscape`, () => createBoolean(s, op), current === op)),
        this.btn(current ? 'Expand' : 'Pathfinder…', () => (current ? bakeSelection(s) : this.onOpenPanel('pathfinder')), current ? 'primary' : '')),
    );
  }

  private radialSection(n: RadialNode) {
    const s = this.ed.store;
    const p = () => s.get<RadialNode>(n.id)!.params;
    const set = (patch: Partial<RadialParams>, f: boolean) => { s.update(n.id, { params: { ...p(), ...patch } } as Partial<VNode>); if (f) this.commit('Radial'); };
    this.sub('Radial array',
      this.select('Mode', [['wedge', 'Wedges (menu)'], ['clone', 'Repeat objects']], () => p().mode, (v) => { set({ mode: v as RadialParams['mode'] }, true); this.schedule(); }),
      this.slider('Count', () => p().count, (v, f) => set({ count: Math.max(1, Math.round(v)) }, f), 1, 48),
      p().mode === 'clone' ? this.slider('Radius', () => p().radius, (v, f) => set({ radius: v }, f), 0, 1000) : null,
      this.slider('Start°', () => p().startAngle, (v, f) => set({ startAngle: v }, f), -180, 180),
      this.slider('Sweep°', () => p().sweep, (v, f) => set({ sweep: v }, f), 1, 360),
      p().mode === 'wedge' ? this.slider('Inner R', () => p().innerRadius, (v, f) => set({ innerRadius: v }, f), 0, 1000) : null,
      p().mode === 'wedge' ? this.slider('Outer R', () => p().outerRadius, (v, f) => set({ outerRadius: v }, f), 1, 1200) : null,
      p().mode === 'wedge' ? this.slider('Gap', () => p().gap, (v, f) => set({ gap: v }, f), 0, 60, 0.5) : null,
      p().mode === 'clone' ? this.check('Rotate elements', () => p().autoRotate, (v) => set({ autoRotate: v }, true)) : null,
      this.row(this.btn(p().mode === 'clone' ? 'Expand to group' : 'Expand to path', () => bakeSelection(s), 'primary')),
    );
  }

  private imageSection(n: ImageNode) {
    const s = this.ed.store;
    this.sub('Image',
      this.check('Pixelated (nearest neighbor)', () => !s.get<ImageNode>(n.id)!.smoothing, (v) => { s.update(n.id, { smoothing: !v } as Partial<VNode>); this.commit('Image smoothing'); }),
      this.row(this.btn('Original size', () => {
        const img = this.ed.renderer.image(n.asset);
        if (img) { s.update(n.id, { w: img.naturalWidth, h: img.naturalHeight, transform: { scaleX: 1, scaleY: 1, pivotX: img.naturalWidth / 2, pivotY: img.naturalHeight / 2 } } as Partial<VNode>); this.commit('Original size'); }
      })),
    );
  }

  // ───────────── appearance ─────────────
  private paintRow(which: 'fill' | 'stroke') {
    const ed = this.ed;
    const sw = h('button', { class: `swatch-btn${ed.paintTarget === which ? ' active' : ''}`, title: `${which === 'fill' ? 'Fill' : 'Stroke'}: click to edit in the Color panel` });
    const paint = () => { const p = getPaint(ed, which); sw.style.background = p.type === 'none' ? '' : paintPreview(p); sw.classList.toggle('none', p.type === 'none'); };
    paint();
    this.bindings.push({ el: Object.assign(document.createElement('input'), { type: 'hidden' }), get: () => { paint(); return ''; } });
    sw.onclick = () => { ed.paintTarget = which; ed.store.emit('change'); this.onOpenPanel(getPaint(ed, which).type === 'linear' || getPaint(ed, which).type === 'radial' ? 'gradient' : 'color'); this.schedule(); };
    const color = h('input', { type: 'color' });
    const cur = getPaint(ed, which);
    color.value = cur.type === 'solid' ? cur.color : '#000000';
    color.oninput = () => setPaint(ed, { type: 'solid', color: color.value, alpha: (() => { const c = getPaint(ed, which); return c.type === 'solid' ? c.alpha : 1; })() }, false, which);
    color.onchange = () => ed.store.commit(which === 'fill' ? 'Fill' : 'Stroke');
    const none = h('button', { class: 'icon-btn small', title: 'None' }, svgIcon(ICONS.none, 14));
    none.onclick = () => setPaint(ed, { type: 'none' }, which === 'fill' ? 'No fill' : 'No stroke', which);
    return h('div', { class: 'row paint-row' }, h('span', { class: 'row-label' }, which === 'fill' ? 'Fill' : 'Stroke'), sw, color, none,
      which === 'stroke' ? this.num('', () => activeStyle(ed).strokeWidth, (v, f) => setStyle(ed, { strokeWidth: Math.max(0, v) }, f ? 'Stroke weight' : false), { min: 0, step: 0.5, suffix: 'px', title: 'Stroke weight' }) : null);
  }

  private appearanceSection() {
    const ed = this.ed;
    this.sub('Appearance',
      this.paintRow('fill'),
      this.paintRow('stroke'),
      this.slider('Opacity', () => Math.round(activeStyle(ed).opacity * 100), (v, f) => setStyle(ed, { opacity: v / 100 }, f ? 'Opacity' : false), 0, 100, 1, '%'),
      this.row(this.btn('Stroke…', () => this.onOpenPanel('stroke')), this.btn('Gradient…', () => this.onOpenPanel('gradient')), this.btn('Effects…', () => this.onOpenPanel('transparency'))),
    );
  }

  /** Align & Distribute, all of Inkscape's dialog (the same settings as the menu commands and task-bar buttons). */
  private alignSection() {
    this.sub('Align', alignControls(this.ed));
  }

  exportSection(ids?: string[]) {
    const scales = new Set<number>([1]);
    let bleed = true;
    const chips = h('div', { class: 'chips' }, ...[1, 2, 3, 4].map((sc) => {
      const c = h('button', { class: `chip${scales.has(sc) ? ' active' : ''}` }, `${sc}x`);
      c.onclick = () => { if (scales.has(sc) && scales.size > 1) scales.delete(sc); else scales.add(sc); c.classList.toggle('active', scales.has(sc)); };
      return c;
    }));
    const bleedCb = h('input', { type: 'checkbox' }); bleedCb.checked = bleed;
    bleedCb.onchange = () => { bleed = bleedCb.checked; };
    this.sub(ids?.length ? 'Export selection' : 'Export artboard',
      chips,
      h('label', { class: 'check', title: 'Pixelfix-style edge padding — no dark halos when Roblox scales ImageLabels' }, bleedCb, h('span', {}, 'Alpha edge bleed (Roblox)')),
      this.row(this.btn('PNG', () => this.onExportPNG([...scales].sort(), bleed, ids?.length ? ids : undefined), 'primary'), this.btn('SVG', () => this.onExportSVG(ids?.length ? ids : undefined)), this.btn('Export…', () => this.onExportDialog(), '', 'Areas, sizes, formats, batch and presets')),
    );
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
    this.sub('Document',
      h('div', { class: 'field wide' }, h('label', {}, 'Name'), name),
      this.row(
        this.num('W', () => d().width, (v, f) => { s.doc.width = Math.max(1, Math.round(v)); s.emit('change'); if (f) this.commit('Artboard size'); }, { min: 1 }),
        this.num('H', () => d().height, (v, f) => { s.doc.height = Math.max(1, Math.round(v)); s.emit('change'); if (f) this.commit('Artboard size'); }, { min: 1 }),
      ),
      h('div', { class: 'field wide' }, h('label', {}, 'Size'), preset),
      this.row(h('span', { class: 'row-label' }, 'Background'), bg, this.num('α', () => Math.round(d().background.alpha * 100), (v, f) => { s.doc.background = { ...s.doc.background, alpha: Math.max(0, Math.min(100, v)) / 100 }; s.emit('change'); if (f) this.commit('Background'); }, { min: 0, max: 100, suffix: '%', title: 'Background opacity (0 = transparent)' })),
      d().guides.length ? this.row(this.btn(`Clear ${d().guides.length} guide${d().guides.length > 1 ? 's' : ''}`, () => { s.doc.guides = []; s.emit('change'); this.commit('Clear guides'); this.schedule(); })) : this.hint('Drag from the rulers to add guides.'),
    );
    this.sub('Style for new objects', this.paintRow('fill'), this.paintRow('stroke'));
    this.exportSection();
  }
}
