// 3D and Materials (Effect › 3D and Materials): Illustrator's panel for the 3D effects: the 3D type (Plane, Extrude,
// Revolve, Inflate), then the tabs Object (shape, depth, bevel, rotation), Materials (shading, highlight) and
// Lighting (lights, ambient). A solid is a live group: every change rebuilds its faces (core/solid3d.ts); one undo step
// when the change is done. Every field is the shared NumberBox / Slider / Dropdown / ColorInput component.
import type { Editor } from '../../core/editor';
import type { GroupNode, VNode } from '../../core/model/types';
import { makeSolid3D, releaseSolid3D, removeSolid3D, solidGeometry, solidOf, updateSolid3D } from '../../core/solid3d';
import { BEVEL_SHAPES, defaultBevel, defaultLight, MAX_LIGHTS, type BevelShape, type Light3D, type Solid3DKind, type Solid3DParams } from '../../core/geometry/solid3d';
import { colorHost } from '../components/painthost';
import { rgbToHex, hexToRgb } from '../../core/renderer/paint';
import { h, svgIcon, toast } from '../dom';
import { ICONS, type IconName } from '../icons';
import { topLevelSelection } from '../../core/commands';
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

  /** Change a setting: the faces are rebuilt now; `final` ends the undo step. */
  private set(change: (p: Solid3DParams) => void, final: boolean, label = '3D effect') {
    const g = this.solid();
    if (!g) return;
    const s = this.ed.store;
    this.locked++;
    try {
      const err = updateSolid3D(s, g.id, change);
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
    this.el.append(h('div', { class: 's3-head' }, h('div', { class: 's3-title' }, 'Type'), types, tabs));
    if (!g) {
      this.sub('3D and Materials', this.hint(sh ? 'Pick a 3D type above to give the selected shape a 3D effect. You can change it any time; the original art is kept inside.' : 'Select a shape or text, then pick a 3D type. A 3D object stays live: its settings can be changed here until you release it.'));
      return;
    }
    if (this.tab === 'object') this.objectTab(g);
    else if (this.tab === 'materials') this.materialsTab();
    else this.lightingTab();
    this.sub('3D object', this.row(
      this.btn('Release 3D', () => { releaseSolid3D(this.ed.store, g.id); this.ed.store.commit('Release 3D'); this.schedule(); }, '', 'Keep the faces as ordinary shapes (no longer editable here)'),
      this.btn('Remove 3D', () => { const id = removeSolid3D(this.ed.store, g.id); if (id) { this.ed.store.setSelection([id]); this.ed.store.commit('Remove 3D'); } }, '', 'Put the original art back')));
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
    this.sub('Surface',
      this.row(this.check('Shading', () => this.p().shade, (v) => this.set((p) => { p.shade = v; }, true), 'Light the faces; off paints every face in the art\'s own color')),
      this.row(this.num('Highlight', () => Math.round(this.p().specular * 100), (v, f) => this.set((p) => { p.specular = v / 100; }, f), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'The shine where a face turns straight to the light', prop: null }),
        this.num('Shininess', () => this.p().shininess, (v, f) => this.set((p) => { p.shininess = v; }, f), { min: 1, max: 200, step: 1, decimals: 0, title: 'How tight the highlight is', prop: null })));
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
    this.sub('Lights', list,
      this.row(this.num('Rotation', () => Math.round(cur().rotation * 10) / 10, edit((l, v) => { l.rotation = v; }), { min: -180, max: 180, step: 1, suffix: '°', decimals: 1, title: 'Round the object on the page: 0° on its right, counterclockwise', prop: null }),
        this.num('Height', () => cur().height, edit((l, v) => { l.height = v; }), { min: 0, max: 90, step: 1, suffix: '°', decimals: 0, title: 'From beside the object (0°) to straight in front of it (90°)', prop: null })),
      this.row(this.check('Light behind the object', () => cur().behind, (v) => this.set((p) => { p.lights[Math.min(this.light, p.lights.length - 1)].behind = v; }, true, 'Light'), 'Move the light to the back of the object')),
      this.row(this.color(host, { noOpacity: true, cls: 's3-lcolor' })),
      this.row(this.num('Intensity', () => Math.round(cur().intensity * 100), edit((l, v) => { l.intensity = v / 100; }), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'How strong the light is', prop: null }),
        this.num('Softness', () => Math.round(cur().softness * 100), edit((l, v) => { l.softness = v / 100; }), { min: 0, max: 100, step: 1, suffix: '%', decimals: 0, title: 'How far round the object the light reaches', prop: null })));
    this.sub('Ambient light', this.row(this.num('Ambient', () => Math.round(this.p().ambient * 100), (v, f) => this.set((p) => { p.ambient = v / 100; }, f), { min: 0, max: 200, step: 1, suffix: '%', decimals: 0, title: 'Light that reaches every face, from every side', prop: null })));
  }
}
