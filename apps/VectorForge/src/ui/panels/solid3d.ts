// 3D and Materials (Effect › 3D and Materials): Illustrator's panel for the 3D effects: the 3D type (Plane, Extrude,
// Revolve, Inflate), then the tabs Object (shape, depth, bevel, rotation), Materials (shading, highlight) and
// Lighting (lights, ambient). A solid is a live group: every change rebuilds its faces (core/solid3d.ts); one undo step
// when the change is done. Every field is the shared NumberBox / Slider / Dropdown / ColorInput component.
import type { Editor } from '../../core/editor';
import type { GroupNode, VNode } from '@forge/drawing/model/types';
import { makeSolid3D, rasterMode, releaseSolid3D, removeSolid3D, solidGeometry, solidOf, updateSolid3D } from '@forge/drawing/solid3d';
import { BEVEL_SHAPES, defaultBevel, defaultLight, lightDirection, MAX_LIGHTS, type BevelShape, type Light3D, type Solid3DKind, type Solid3DParams } from '@forge/drawing/geometry/solid3d';
import { defaultRender3D, defaultShadow3D, type Render3D, type Shadow3D } from '@forge/drawing/geometry/render3d';
import { encodeMesh, solidMesh, type Mesh3DFormat } from '../../core/geometry/export3d';
import { contextMenu } from '../ctxmenu';
import { saveDialog } from '../../io/files';
import { paintColor } from '@forge/drawing/renderer/paint';
import { colorHost } from '../components/painthost';
import { rgbToHex, hexToRgb } from '@forge/drawing/renderer/paint';
import { h, svgIcon, toast } from '../dom';
import { ICONS, type IconName } from '../icons';
import { topLevelSelection } from '@forge/drawing/commands';
import { Panel } from '../widgets';

type Tab = 'object' | 'materials' | 'lighting';
const TYPES: [Solid3DKind, IconName, string, string][] = [
  ['plane', 'solidPlane', 'Plane', 'Rotate: the flat shape turned in 3D'],
  ['extrude', 'solidExtrude', 'Extrude', 'Extrude & Bevel: the shape pushed back, with optional bevels, twist and taper'],
  ['revolve', 'solidRevolve', 'Revolve', 'Revolve: the shape (as a profile) swept round a vertical axis'],
  ['inflate', 'solidInflate', 'Inflate', 'Inflate: the shape puffed out like a cushion'],
];
/** Rotation presets (X, Y, Z), like Illustrator's. */
const VIEWS: [string, [number, number, number]][] = [
  ['Off-axis front', [-25, -30, 0]], ['Off-axis back', [-25, 150, 0]], ['Off-axis top', [-65, -30, 0]], ['Off-axis bottom', [65, -30, 0]],
  ['Off-axis left', [-25, 30, 0]], ['Off-axis right', [-25, -30, 0]], ['Isometric left', [-35.26, 45, 0]], ['Isometric right', [-35.26, -45, 0]],
  ['Isometric top', [-90, 0, 45]], ['Front', [0, 0, 0]], ['Left', [0, 90, 0]], ['Right', [0, -90, 0]], ['Top', [-90, 0, 0]], ['Bottom', [90, 0, 0]], ['Back', [0, 180, 0]],
];

/** Base materials (the Materials tab's presets): highlight strength, tightness and how metallic. */
const MATERIALS: { id: string; name: string; tip: string; specular: number; shininess: number; metallic: number; swatch: string }[] = [
  { id: 'default', name: 'Default', tip: 'Plain shading, no highlight', specular: 0, shininess: 20, metallic: 0, swatch: 'radial-gradient(circle at 35% 30%, #d8d8d8, #6a6a6a 70%)' },
  { id: 'matte', name: 'Matte', tip: 'A soft, wide sheen (paper, clay)', specular: 0.12, shininess: 6, metallic: 0, swatch: 'radial-gradient(circle at 35% 30%, #cfcfcf, #707070 75%)' },
  { id: 'plastic', name: 'Plastic', tip: 'A crisp white highlight', specular: 0.55, shininess: 40, metallic: 0, swatch: 'radial-gradient(circle at 35% 30%, #fff 0 8%, #d0d0d0 14%, #555 72%)' },
  { id: 'glossy', name: 'Glossy', tip: 'Lacquer: a small, bright highlight', specular: 0.9, shininess: 110, metallic: 0, swatch: 'radial-gradient(circle at 35% 30%, #fff 0 5%, #c8c8c8 9%, #4a4a4a 70%)' },
  { id: 'rubber', name: 'Rubber', tip: 'Dull, almost no shine', specular: 0.05, shininess: 3, metallic: 0, swatch: 'radial-gradient(circle at 35% 30%, #9a9a9a, #3a3a3a 75%)' },
  { id: 'metal', name: 'Metal', tip: 'Brushed metal: highlights in the object’s own color', specular: 0.7, shininess: 25, metallic: 0.8, swatch: 'radial-gradient(circle at 35% 30%, #f1e3b0 0 10%, #b8964a 30%, #4b3a14 75%)' },
  { id: 'chrome', name: 'Chrome', tip: 'Polished metal', specular: 1, shininess: 160, metallic: 1, swatch: 'radial-gradient(circle at 35% 30%, #fff 0 6%, #9aa4ad 18%, #2a3036 72%)' },
];
/** Lighting presets (Illustrator's Standard, Diffuse, Top Left, Right). */
const LIGHT_PRESETS: { name: string; tip: string; ambient: number; ball: string; lights: Partial<Light3D>[] }[] = [
  { name: 'Standard', tip: 'One light to the upper left, in front', ambient: 0.25, ball: 'radial-gradient(circle at 30% 30%, #fff, #777 60%, #333)', lights: [{ rotation: 125.26, height: 30, intensity: 0.8, softness: 0 }] },
  { name: 'Diffuse', tip: 'Soft light from the front: little contrast', ambient: 0.5, ball: 'radial-gradient(circle at 45% 40%, #eee, #999 70%)', lights: [{ rotation: 100, height: 70, intensity: 0.55, softness: 0.8 }] },
  { name: 'Top Left', tip: 'A strong light from the top left', ambient: 0.2, ball: 'radial-gradient(circle at 22% 18%, #fff, #666 55%, #222)', lights: [{ rotation: 135, height: 45, intensity: 0.95, softness: 0.15 }] },
  { name: 'Right', tip: 'A strong light from the right', ambient: 0.2, ball: 'radial-gradient(circle at 85% 50%, #fff, #666 55%, #222)', lights: [{ rotation: 0, height: 25, intensity: 0.95, softness: 0.15 }] },
];

export class Solid3DPanel extends Panel {
  private tab: Tab = 'object';
  private light = 0;
  /** While a setting rebuilds the faces (they are added and removed), the panel keeps its fields. */
  private locked = 0;
  constructor(ed: Editor) { super(ed, 'solid3d'); this.rebuild(); }

  override schedule() { if (this.locked) return; super.schedule(); }

  /** The solid being edited: the selected 3D group (or a face of one). */
  private solid(): GroupNode | null {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (ids.length !== 1) return null;
    const id = solidOf(s, ids[0]);
    return id ? s.get<GroupNode>(id) ?? null : null;
  }
  /** A selected shape a solid can be made from. */
  private shape(): VNode | null {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (ids.length !== 1) return null;
    return solidGeometry(s, ids[0]) ? s.get(ids[0]) ?? null : null;
  }
  private p(): Solid3DParams { return this.solid()!.solid3d!.p; }

  /**
   * Change a setting. While it is being dragged the changes are gathered and the solid redrawn once a frame (a quick
   * picture); `final` redraws it fully and ends the undo step.
   */
  private pending: ((p: Solid3DParams) => void)[] = [];
  private frame = 0;
  private set(change: (p: Solid3DParams) => void, final: boolean, label = '3D effect') {
    this.pending.push(change);
    if (!final) { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.apply(false, label); }); return; }
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; }
    this.apply(true, label);
  }
  private apply(final: boolean, label: string) {
    const g = this.solid(), changes = this.pending;
    this.pending = [];
    if (!g || !changes.length) return;
    const s = this.ed.store;
    this.locked++;
    try {
      const err = updateSolid3D(s, g.id, (p) => { for (const c of changes) c(p); }, !final);
      s.emit('change');
      if (err) { toast(err); this.ed.status(err); } else if (final) s.commit(label);
    } finally { this.locked--; }
    if (final) this.schedule();
    this.ed.requestRender();
  }
  private pick(kind: Solid3DKind) {
    const s = this.ed.store, g = this.solid();
    if (g) {
      if (g.solid3d!.p.kind === kind) return;
      this.set((p) => { p.kind = kind; }, true, `3D ${kind}`);
      return;
    }
    const sh = this.shape();
    if (!sh) { toast('Select a shape or text to give it a 3D effect'); return; }
    const r = makeSolid3D(s, sh.id, kind);
    if ('error' in r) { toast(r.error); return; }
    s.setSelection([r.id]);
    s.commit(`3D ${kind}`);
  }

  build() {
    const g = this.solid(), sh = g ? null : this.shape();
    const kind = g?.solid3d?.p.kind;
    // The 3D type: four big buttons.
    const types = h('div', { class: 's3-types' }, ...TYPES.map(([k, ic, name, tip]) => {
      const b = h('button', { class: `s3-type${kind === k ? ' on' : ''}`, title: tip, onclick: () => this.pick(k) }, svgIcon(ICONS[ic], 26), h('span', {}, name));
      if (!g && !sh) b.classList.add('idle');
      return b;
    }));
    const tabs = h('div', { class: 's3-tabs' }, ...(['object', 'materials', 'lighting'] as Tab[]).map((t) =>
      h('button', { class: `s3-tab${this.tab === t ? ' on' : ''}`, onclick: () => { this.tab = t; this.rebuild(); } }, { object: 'Object', materials: 'Materials', lighting: 'Lighting' }[t])));
    const renderBtn = g ? h('button', { class: `icon-btn s3-render${rasterMode(g.solid3d!.p) || g.solid3d!.p.render?.wireframe ? ' active' : ''}`, title: 'Render settings — wireframe, ray tracing, quality' }, svgIcon(ICONS.settings, 15)) : null;
    if (renderBtn) renderBtn.onclick = () => this.renderMenu(renderBtn);
    this.el.append(h('div', { class: 's3-head' }, h('div', { class: 's3-title' }, 'Type', renderBtn), types, tabs));
    if (!g) {
      this.sub('3D and Materials', this.hint(sh ? 'Pick a 3D type above to give the selected shape a 3D effect. You can change it any time; the original art is kept inside.' : 'Select a shape or text, then pick a 3D type. A 3D object stays live: its settings can be changed here until you release it.'));
      return;
    }
    if (this.tab === 'object') this.objectTab(g);
    else if (this.tab === 'materials') this.materialsTab();
    else this.lightingTab();
    this.sub('Quick actions', this.row(
      this.btn('Expand as wireframes', () => this.expandWireframes(g.id), '', 'Release the solid as its edges only: every face (the hidden ones too) as an outline'),
      this.btn('Export 3D object…', () => this.exportMenu(g), 's3-export', 'Save the solid as a 3D model: OBJ, glTF or STL')));
    this.sub('3D object', this.row(
      this.btn('Release 3D', () => { releaseSolid3D(this.ed.store, g.id); this.ed.store.commit('Release 3D'); this.schedule(); }, '', 'Keep the faces as ordinary shapes (no longer editable here)'),
      this.btn('Remove 3D', () => { const id = removeSolid3D(this.ed.store, g.id); if (id) { this.ed.store.setSelection([id]); this.ed.store.commit('Remove 3D'); } }, '', 'Put the original art back')));
  }

  // ───── Render settings, quick actions ─────
  /** Render settings (Illustrator's pop-up beside the tabs): wireframe, ray tracing, quality, noise, vector or raster, Render. */
  private renderMenu(anchor: HTMLElement) {
    document.querySelector('.s3-renderpop')?.remove();
    const r = () => this.p().render ?? defaultRender3D();
    const put = (change: (x: Render3D) => void) => { this.set((p) => { const x = { ...(p.render ?? defaultRender3D()) }; change(x); p.render = x; }, true, '3D render settings'); draw(); };
    const toggle = (label: string, title: string, get: () => boolean, set: (v: boolean) => void, disabled = false) => {
      const c = h('input', { type: 'checkbox', disabled }); c.checked = get(); c.onchange = () => set(c.checked);
      return h('label', { class: `s3r-row${disabled ? ' off' : ''}`, title }, h('span', {}, label), c);
    };
    const pop = h('div', { class: 'cb-pop s3-renderpop' });
    const draw = () => {
      const q = r();
      pop.replaceChildren(
        toggle('Wireframe', 'Show only the edges of every face', () => q.wireframe, (v) => put((x) => { x.wireframe = v; })),
        toggle('Ray Tracing', 'Shadows the solid casts on itself, soft light and occlusion in its creases (a raster picture)', () => q.raytrace, (v) => put((x) => { x.raytrace = v; if (v) x.vector = false; }), q.wireframe),
        h('div', { class: 's3r-q' }, h('span', {}, 'Quality'), ...(['low', 'medium', 'high'] as const).map((v) => { const b = h('label', { class: 'check' }, (() => { const i = h('input', { type: 'radio', name: 's3q', disabled: q.wireframe }); i.checked = q.quality === v; i.onchange = () => put((x) => { x.quality = v; }); return i; })(), h('span', {}, v[0].toUpperCase() + v.slice(1))); return b; })),
        toggle('Reduce noise', 'Smooth the occlusion and the soft shadows', () => q.denoise, (v) => put((x) => { x.denoise = v; }), q.wireframe || !q.raytrace),
        toggle('Render as vector', 'Shaded vector faces (editable shapes) instead of a smooth picture. Ray Tracing always renders a picture.', () => q.vector && !q.raytrace, (v) => put((x) => { x.vector = v; if (v) x.raytrace = false; }), q.wireframe),
        h('div', { class: 'row end' }, h('button', { class: 'btn primary small', title: 'Render the picture again now', onclick: () => { this.set(() => {}, true, '3D render'); } }, 'Render')));
    };
    draw();
    const a = anchor.getBoundingClientRect();
    pop.style.left = `${Math.max(4, Math.min(a.left - 180, innerWidth - 240))}px`; pop.style.top = `${a.bottom + 4}px`;
    document.body.append(pop);
    const away = (e: Event) => { if (!pop.contains(e.target as Node) && e.target !== anchor) { pop.remove(); document.removeEventListener('pointerdown', away, true); } };
    setTimeout(() => document.addEventListener('pointerdown', away, true));
  }
  /** Expand as wireframes: the solid's edges (every face, hidden ones too) become a plain path, the solid goes. */
  private expandWireframes(id: string) {
    const s = this.ed.store;
    const err = updateSolid3D(s, id, (p) => { p.render = { ...(p.render ?? defaultRender3D()), wireframe: true }; });
    if (err) { toast(err); return; }
    releaseSolid3D(s, id);
    s.commit('Expand as wireframes');
    this.schedule();
  }
  /** Export 3D object: OBJ, glTF or STL. */
  private exportMenu(g: GroupNode) {
    const st = g.solid3d!;
    const go = async (f: Mesh3DFormat) => {
      const base = hexToRgb(paintColor(st.src.fill.type !== 'none' ? st.src.fill : st.src.stroke)).map((c) => c / 255) as [number, number, number];
      const blob = encodeMesh(solidMesh(st.src.d, st.p, base), f, st.src.name);
      const ext = f === 'gltf' ? 'gltf' : f;
      const path = await saveDialog('Export 3D object', `${st.src.name.replace(/[\\/:*?"<>|]+/g, '_') || 'Solid'}.${ext}`, blob, [{ name: { obj: 'Wavefront OBJ', gltf: 'glTF 2.0', stl: 'STL (binary)' }[f], ext: [ext], mime: blob.type }]);
      if (path) toast(`Exported ${path.split(/[\\/]/).pop()}`);
    };
    const b = this.el.querySelector<HTMLElement>('.s3-export') ?? this.el;
    const r = b.getBoundingClientRect();
    contextMenu(r.left, r.bottom, [{ head: 'Export 3D object' },
      { label: 'OBJ (with colors)…', icon: 'download', run: () => void go('obj') },
      { label: 'glTF 2.0…', icon: 'download', run: () => void go('gltf') },
      { label: 'STL (3D printing)…', icon: 'download', run: () => void go('stl') }]);
  }
  /**
   * The light sphere (Illustrator's): a shaded ball with a dot for every light. Drag a dot round the ball to aim that
   * light; the front half is in front of the object, a dot past the rim goes behind it.
   */
  private lightSphere(): HTMLElement {
    const S = 132, cv = h('canvas', { class: 's3-sphere', width: S * 2, height: S * 2, title: 'Drag a light round the ball to aim it' }) as HTMLCanvasElement;
    cv.style.width = cv.style.height = `${S}px`;
    const paint = () => {
      const ctx = cv.getContext('2d'); if (!ctx) return;
      const p = this.p(), N = S * 2, R = N / 2 - 10, img = ctx.createImageData(N, N);
      const ls = p.lights.map((l) => ({ l, d: lightDirection(l) })), amb = p.ambientOff ? 0 : p.ambient;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const nx = (x - N / 2) / R, ny = (y - N / 2) / R, r2 = nx * nx + ny * ny, i = (y * N + x) * 4;
        if (r2 > 1) continue;
        const nz = Math.sqrt(1 - r2);
        let v = amb;
        for (const { l, d } of ls) v += l.intensity * Math.max(0, (nx * d[0] + ny * d[1] + nz * d[2] + l.softness) / (1 + l.softness));
        const c = Math.round(Math.min(1, v) * 210 + 20);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = c; img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      ls.forEach(({ l, d }, k) => {
        const x = N / 2 + d[0] * R, y = N / 2 + d[1] * R;
        ctx.beginPath(); ctx.arc(x, y, k === this.light ? 9 : 7, 0, Math.PI * 2);
        ctx.fillStyle = l.behind ? 'rgba(255,255,255,.35)' : rgbToHex(...(l.color.map((c) => Math.round(c * 255)) as [number, number, number]));
        ctx.fill(); ctx.lineWidth = k === this.light ? 3 : 2; ctx.strokeStyle = k === this.light ? '#2d8ceb' : '#000'; ctx.stroke();
      });
    };
    const aim = (e: PointerEvent, final: boolean) => {
      const b = cv.getBoundingClientRect(), R = b.width / 2 - 5;
      let x = (e.clientX - b.left - b.width / 2) / R, y = (e.clientY - b.top - b.height / 2) / R;
      const r = Math.hypot(x, y);
      // Past the rim: the light goes behind the object.
      const behind = r > 1;
      if (r > 1) { x /= r; y /= r; }
      const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
      const rot = (Math.atan2(-y, x) * 180) / Math.PI, height = (Math.asin(Math.min(1, z)) * 180) / Math.PI;
      this.set((p) => { const l = p.lights[Math.min(this.light, p.lights.length - 1)]; l.rotation = Math.round(rot * 10) / 10; l.height = Math.round(height * 10) / 10; l.behind = behind; }, final, 'Light');
      requestAnimationFrame(() => requestAnimationFrame(paint));
    };
    cv.onpointerdown = (e) => {
      // A press near another light's dot picks that light first.
      const b = cv.getBoundingClientRect(), R = b.width / 2 - 5;
      const hit = this.p().lights.findIndex((l) => { const d = lightDirection(l); return Math.hypot(b.left + b.width / 2 + d[0] * R - e.clientX, b.top + b.height / 2 + d[1] * R - e.clientY) < 9; });
      if (hit >= 0) this.light = hit;
      cv.setPointerCapture(e.pointerId);
      aim(e, false);
      cv.onpointermove = (ev) => aim(ev, false);
      cv.onpointerup = (ev) => { cv.onpointermove = cv.onpointerup = null; aim(ev, true); };
    };
    requestAnimationFrame(paint);
    return h('div', { class: 's3-sphere-wrap' }, cv);
  }

  // ───── Object ─────
  private objectTab(g: GroupNode) {
    const kind = g.solid3d!.p.kind;
    const deg = (label: string, get: () => number, set: (p: Solid3DParams, v: number) => void, min: number, max: number, title: string) =>
      this.num(label, get, (v, f) => this.set((p) => set(p, v), f), { min, max, step: 1, suffix: '°', decimals: 1, title, prop: null });
    const unit = (label: string, get: () => number, set: (p: Solid3DParams, v: number) => void, title: string, min = 0) =>
      this.unum(label, get, (v, f) => this.set((p) => set(p, v), f), { min, title, prop: null });
    const pct = (label: string, get: () => number, set: (p: Solid3DParams, v: number) => void, title: string, min = 1, max = 100) =>
      this.num(label, () => Math.round(get() * 100), (v, f) => this.set((p) => set(p, v / 100), f), { min, max, step: 1, suffix: '%', decimals: 0, title, prop: null });
    const check = (label: string, get: () => boolean, set: (p: Solid3DParams, v: boolean) => void, title?: string) =>
      this.check(label, get, (v) => this.set((p) => set(p, v), true), title);

    if (kind === 'extrude') {
      const e = () => this.p().extrude;
      this.sub('Extrude', this.row(unit('Depth', () => e().depth, (p, v) => { p.extrude.depth = v; }, 'How far the shape is extruded back')),
        this.row(deg('Twist', () => e().twist, (p, v) => { p.extrude.twist = v; }, 0, 360, 'The turn of the back against the front'), pct('Taper', () => e().taper, (p, v) => { p.extrude.taper = v; }, 'The size of the back as a share of the front')),
        this.row(check('Caps', () => e().cap, (p, v) => { p.extrude.cap = v; }, 'Closed ends (a solid) or open (a hollow tube)'), check('Draw hidden faces', () => e().hidden, (p, v) => { p.extrude.hidden = v; }, 'Keep the faces turned away from the viewer, behind the others')));
      const bv = () => e().bevel;
      const shapeSel = this.select<'none' | BevelShape>('Bevel', [['none', 'None'], ...BEVEL_SHAPES], () => bv()?.shape ?? 'none', (v) => this.set((p) => { p.extrude.bevel = v === 'none' ? null : { ...(p.extrude.bevel ?? defaultBevel()), shape: v }; }, true, '3D bevel'));
      const bevelRows = bv() ? [
        this.row(unit('Width', () => bv()!.width, (p, v) => { p.extrude.bevel!.width = v; }, 'How far the bevel reaches across the face'), unit('Height', () => bv()!.height, (p, v) => { p.extrude.bevel!.height = v; }, 'How deep it reaches along the extrusion')),
        this.row(this.num('Repeat', () => bv()!.repeat, (v, f) => this.set((p) => { p.extrude.bevel!.repeat = Math.round(v); }, f), { min: 1, max: 32, step: 1, decimals: 0, title: 'How many times the cross-section repeats', prop: null }), pct('Space', () => bv()!.space, (p, v) => { p.extrude.bevel!.space = Math.min(0.9, v); }, 'The flat share left between repeats', 0, 90)),
        this.row(check('Bevel inside', () => bv()!.inside, (p, v) => { p.extrude.bevel!.inside = v; }, 'Carved into the shape (on) or added around it (off)'), check('Both sides', () => bv()!.bothSides, (p, v) => { p.extrude.bevel!.bothSides = v; }, 'Bevel the back edge too')),
      ] : [];
      this.sub('Bevel', this.row(shapeSel), ...bevelRows);
    } else if (kind === 'inflate') {
      const i = () => this.p().inflate;
      this.sub('Inflate', this.row(this.num('Volume', () => i().volume, (v, f) => this.set((p) => { p.inflate.volume = v; }, f), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'How far the surface puffs out (50 % rounds a circle into a half sphere)', prop: null })),
        this.row(unit('Depth', () => i().depth, (p, v) => { p.inflate.depth = v; }, 'The flat depth between the front and the back')),
        this.row(deg('Twist', () => i().twist, (p, v) => { p.inflate.twist = v; }, 0, 360, 'The turn of the back against the front'), pct('Taper', () => i().taper, (p, v) => { p.inflate.taper = v; }, 'The size of the back as a share of the front')),
        this.row(check('Caps', () => i().cap, (p, v) => { p.inflate.cap = v; }, 'A closed back (a solid), or none (a shell open behind)'), check('Both sides', () => i().bothSides, (p, v) => { p.inflate.bothSides = v; }, 'Puff the back out too')));
    } else if (kind === 'revolve') {
      const r = () => this.p().revolve;
      this.sub('Revolve', this.row(deg('Angle', () => r().angle, (p, v) => { p.revolve.angle = v; }, 0, 360, 'How far round the axis the shape is swept')),
        this.row(this.select<'left' | 'right'>('From', [['left', 'Left edge'], ['right', 'Right edge']], () => r().edge, (v) => this.set((p) => { p.revolve.edge = v; }, true), true),
          unit('Offset', () => r().offset, (p, v) => { p.revolve.offset = v; }, 'How far the vertical axis is from the selected edge of the shape')),
        this.row(this.num('Segments', () => r().segments, (v, f) => this.set((p) => { p.revolve.segments = Math.round(v); }, f), { min: 8, max: 128, step: 1, decimals: 0, title: 'Radial subdivisions for a full turn', prop: null }),
          check('Cap ends', () => r().capEnds, (p, v) => { p.revolve.capEnds = v; }, 'Close the circular ends of an open profile')));
    } else {
      this.sub('Rotate', this.hint('The flat shape is turned in 3D about its centre. Set the rotation below.'));
    }
    // Rotation: always shown, with its three angles (Illustrator's X, Y, Z) and the presets.
    const view = this.select<string>('Rotation', [['', 'Custom…'], ...VIEWS.map(([n]): [string, string] => [n, n])], () => VIEWS.find(([, v]) => v[0] === this.p().rotX && v[1] === this.p().rotY && v[2] === this.p().rotZ)?.[0] ?? '',
      (n) => { const v = VIEWS.find(([name]) => name === n)?.[1]; if (v) this.set((p) => { [p.rotX, p.rotY, p.rotZ] = v; }, true, '3D rotation'); });
    this.sub('Rotation', this.row(view),
      this.row(deg('X', () => this.p().rotX, (p, v) => { p.rotX = v; }, -360, 360, 'Rotation round the horizontal axis'), deg('Y', () => this.p().rotY, (p, v) => { p.rotY = v; }, -360, 360, 'Rotation round the vertical axis'), deg('Z', () => this.p().rotZ, (p, v) => { p.rotZ = v; }, -360, 360, 'Rotation in the screen plane')),
      this.row(this.num('Perspective', () => this.p().perspective, (v, f) => this.set((p) => { p.perspective = v; }, f), { min: 0, max: 160, step: 1, suffix: '°', decimals: 0, title: 'How strongly near parts look larger than far ones (0: none)', prop: null })));
  }

  // ───── Materials ─────
  private materialsTab() {
    const presets = h('div', { class: 's3-mats' }, ...MATERIALS.map((m) => {
      const b = h('button', { class: `s3-mat${(this.p().material ?? 'default') === m.id ? ' on' : ''}`, title: m.tip, onclick: () => { this.set((p) => { p.material = m.id; p.specular = m.specular; p.shininess = m.shininess; p.metallic = m.metallic; p.shade = true; }, true, `Material: ${m.name}`); this.schedule(); } }, h('i', { class: 's3-mat-ball', style: { background: m.swatch } }), h('span', {}, m.name));
      return b;
    }));
    this.sub('Base materials', presets);
    this.sub('Surface',
      this.row(this.check('Shading', () => this.p().shade, (v) => this.set((p) => { p.shade = v; }, true), 'Light the faces; off paints every face in the art\'s own color')),
      this.row(this.num('Highlight', () => Math.round(this.p().specular * 100), (v, f) => this.set((p) => { p.specular = v / 100; p.material = undefined; }, f), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'The shine where a face turns straight to the light', prop: null }),
        this.num('Shininess', () => this.p().shininess, (v, f) => this.set((p) => { p.shininess = v; p.material = undefined; }, f), { min: 1, max: 200, step: 1, decimals: 0, title: 'How tight the highlight is (low: rough, high: polished)', prop: null })),
      this.row(this.num('Metallic', () => Math.round((this.p().metallic ?? 0) * 100), (v, f) => this.set((p) => { p.metallic = v / 100; p.material = undefined; }, f), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'Highlights in the object\'s own color (metal) rather than white (plastic). Shows in the raster render.', prop: null })));
    this.sub('Color', this.hint('Faces take the color of the art\'s fill (its stroke when it has no fill) and are shaded by the lights. The front keeps gradients and patterns as they are.'));
  }

  // ───── Lighting ─────
  private lightingTab() {
    const lights = () => this.p().lights, cur = () => lights()[Math.min(this.light, lights().length - 1)];
    this.light = Math.min(this.light, lights().length - 1);
    const list = h('div', { class: 's3-lights' }, ...lights().map((l, i) => h('button', { class: `s3-light${i === this.light ? ' on' : ''}`, title: `Light ${i + 1}`, style: { color: rgbToHex(...(l.color.map((c) => Math.round(c * 255)) as [number, number, number])) }, onclick: () => { this.light = i; this.rebuild(); } }, svgIcon(ICONS.solidLighting, 18))),
      h('button', { class: 'icon-btn small', title: 'Add a light', disabled: lights().length >= MAX_LIGHTS, onclick: () => { this.set((p) => { p.lights.push({ ...defaultLight(), rotation: -45, intensity: 0.5 }); }, true, 'Add light'); this.light = lights().length - 1; this.schedule(); } }, svgIcon(ICONS.plus, 14)),
      h('button', { class: 'icon-btn small', title: 'Remove this light', disabled: lights().length <= 1, onclick: () => { this.set((p) => { p.lights.splice(this.light, 1); }, true, 'Remove light'); this.light = 0; this.schedule(); } }, svgIcon(ICONS.minus, 14)));
    const edit = (change: (l: Light3D, v: number) => void) => (v: number, f: boolean) => this.set((p) => change(p.lights[Math.min(this.light, p.lights.length - 1)], v), f, 'Light');
    const host = colorHost('Light color', () => ({ color: rgbToHex(...(cur().color.map((c) => Math.round(c * 255)) as [number, number, number])), alpha: 1 }),
      (color, _a, f) => this.set((p) => { p.lights[Math.min(this.light, p.lights.length - 1)].color = hexToRgb(color).map((c) => c / 255) as [number, number, number]; }, f, 'Light color'), { ed: this.ed });
    const presetRow = h('div', { class: 's3-lpresets' }, ...LIGHT_PRESETS.map((lp) => h('button', { class: 's3-lpreset', title: lp.tip, onclick: () => { this.set((p) => { p.lights = lp.lights.map((l) => ({ ...defaultLight(), ...l })); p.ambient = lp.ambient; p.ambientOff = false; }, true, `Lighting: ${lp.name}`); this.light = 0; this.schedule(); } }, h('i', { class: 's3-lp-ball', style: { background: lp.ball } }), h('span', {}, lp.name))));
    this.sub('Presets', presetRow, this.lightSphere());
    this.sub('Lights', list,
      this.row(this.num('Rotation', () => Math.round(cur().rotation * 10) / 10, edit((l, v) => { l.rotation = v; }), { min: -180, max: 180, step: 1, suffix: '°', decimals: 1, title: 'Round the object on the page: 0° on its right, counterclockwise', prop: null }),
        this.num('Height', () => cur().height, edit((l, v) => { l.height = v; }), { min: 0, max: 90, step: 1, suffix: '°', decimals: 0, title: 'From beside the object (0°) to straight in front of it (90°)', prop: null })),
      this.row(this.check('Light behind the object', () => cur().behind, (v) => this.set((p) => { p.lights[Math.min(this.light, p.lights.length - 1)].behind = v; }, true, 'Light'), 'Move the light to the back of the object')),
      this.row(this.color(host, { noOpacity: true, cls: 's3-lcolor' })),
      this.row(this.num('Intensity', () => Math.round(cur().intensity * 100), edit((l, v) => { l.intensity = v / 100; }), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'How strong the light is', prop: null }),
        this.num('Softness', () => Math.round(cur().softness * 100), edit((l, v) => { l.softness = v / 100; }), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'How far round the object the light reaches', prop: null })));
    this.sub('Ambient light', this.row(this.check('Ambient light', () => !this.p().ambientOff, (v) => this.set((p) => { p.ambientOff = !v; }, true, 'Ambient light'), 'Light that reaches every face from every side'),
      this.num('Intensity', () => Math.round(this.p().ambient * 100), (v, f) => this.set((p) => { p.ambient = v / 100; }, f), { min: 0, max: 200, step: 1, suffix: '%', decimals: 0, title: 'How strong the ambient light is', prop: null })));
    const sh = () => this.p().shadow ?? defaultShadow3D();
    const setSh = (change: (x: Shadow3D) => void, f: boolean) => this.set((p) => { const x = { ...(p.shadow ?? defaultShadow3D()) }; change(x); p.shadow = x; }, f, '3D shadow');
    this.sub('Shadows',
      this.row(this.check('Shadow', () => sh().on, (v) => { setSh((x) => { x.on = v; }, true); this.schedule(); }, 'The solid casts a shadow, along the first light, on a wall behind it or the floor below it')),
      ...(sh().on ? [
        this.row(this.select<'behind' | 'below'>('Position', [['below', 'Below object'], ['behind', 'Behind object']], () => sh().position, (v) => setSh((x) => { x.position = v; }, true), true),
          this.unum('Distance', () => sh().distance, (v, f) => setSh((x) => { x.distance = Math.max(0, v); }, f), { min: 0, title: 'How far the floor or wall is from the object', prop: null })),
        this.row(this.num('Opacity', () => Math.round(sh().opacity * 100), (v, f) => setSh((x) => { x.opacity = v / 100; }, f), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'How dark the shadow is', prop: null }),
          this.num('Softness', () => Math.round(sh().softness * 100), (v, f) => setSh((x) => { x.softness = v / 100; }, f), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'How soft its edge is', prop: null })),
      ] : []));
  }
}
