import { LAYOUT_KINDS } from '../../core/autolayout';
import { childBounds } from '../../core/geometry/compute';
import { constraintsOf, DEVICES, resizeFrame, robloxPlacement, SAFE_ZONES, toggleFrame, udim2Text, zonesOf } from '../../core/frames';
import { scaleNodes } from '../../core/scale';
import { releaseFromShape } from '../../core/textinshape';
import { liveShape, shapeDef } from '../../core/geometry/shapes';
import { markerPickers, orderButtons } from '../components/strokecontrols';
import { strokeUnder, withStrokeUnder } from '../../core/model/paintorder';
import { shapeFields, shapePicker } from '../shapefields';
import { expandRadialMenu, radialMenuOf, updateRadialMenu } from '../../core/radialmenu';
import { radialDialog } from '../radialdialog';
import { INKSCAPE_OPS } from './arrange';
import type { Constraints, HConstraint, LayoutItem, VConstraint } from '../../core/model/types';
import type { Editor } from '../../core/editor';
import type { BooleanOp, CornerStyle, ImageNode, RadialNode, RadialParams, RectNode, StarNode, StrokePaint, Style, TextNode, VNode, GroupNode, AutoLayout, WidthPoint } from '../../core/model/types';
import { widthAt, WIDTH_PRESETS } from '../../core/geometry/width';
import { bakeSelection, createBoolean, releaseClip } from '../../core/commands';
import { TEXT_DEFAULTS } from '../../core/model/factory';
import { cornerName, keepCornerInDoc, rectCorner } from '../../core/geometry/corners';
import { textLayout } from '../../core/geometry/compute';
import { DEFAULT_FIT_BOX } from '../../core/paint/refit';
import { defaultPaintFx, PAINT_FX, paintFxName, type PaintFx } from '../../core/paint/paintfx';
import { WARP_STYLES, type WarpStyle } from '../../core/paint/fxshapes';
import { slotName } from '../../core/paint/paintslot';
import { cornerChoices, cornerIcon, customCornerDialog } from '../cornerdialog';
import { contextMenu } from '../ctxmenu';
import { colorHost, editorPaintHost, type PaintHost } from '../components/painthost';
import { fontField, fontCss } from '../fontpicker';
import { RichText } from '../components/richtext';
import { PairBox } from '../components/pairbox';
import { expandBlend, rebuildBlend, releaseBlend } from '../../core/blend';
import type { IntertwineTool } from '../../core/tools/intertwine-tool';
import { releaseIntertwine } from '../../core/intertwine';
import { applyLayout, LAYOUT_DEFAULT, layoutLua } from '../../core/autolayout';
import { h, svgIcon } from '../dom';
import { ICONS, type IconName } from '../icons';
import { activeStyle, getOpacity, Panel, rememberStrokeWidth, setOpacity, setStyle, styleTargets } from '../widgets';
import { transformBlock } from '../transformblock';
import { pageChecks } from '../page-backdrop';
import { withCloneToggle } from '../components/clonetoggle';
import { CLONE_PROPS, setAllCloneOwn } from '../../core/cloneown';
import { selectOriginal, unlinkSelection } from '../../core/commands';
import type { CloneNode, CloneProp } from '../../core/model/types';

/**
 * Properties (Illustrator's main panel): only what applies to the current selection — Transform, the shape's own
 * settings (corners, live polygon/star, text, radial, image), Appearance and quick actions. With nothing selected
 * it shows the document and the style for new objects.
 */
export class PropertiesPanel extends Panel {
  onOpenPanel: (id: string) => void = () => {};
  constructor(ed: Editor) { super(ed, 'properties'); this.rebuild(); }

  private get nodes(): VNode[] { return this.ids.map((id) => this.ed.store.get(id)!).filter(Boolean); }

  build() {
    const nodes = this.nodes;
    if (!nodes.length) { this.documentPanel(); return; }
    const n = nodes[0];
    this.sub(nodes.length === 1 ? `Transform · ${n.name}` : `Transform · ${nodes.length} objects`, ...transformBlock(this, this.ed));
    if (nodes.length === 1) {
      if (n.type === 'star') this.starSection(n);
      if (liveShape(n)) this.shapeSection(n.id);
      if (n.type === 'text') this.textSection(n);
      if (n.type === 'boolean') this.booleanSection(n.op);
      if (n.type === 'radial') this.radialSection(n);
      if (n.type === 'image') this.imageSection(n);
      if (n.type === 'offset') this.offsetSection(n);
      if (n.type === 'ellipse') this.ellipseSection(n);
      if (n.type === 'group' && n.clip) this.sub(n.clip === 'clip' ? 'Clip group' : 'Mask group', this.hint(`The top object ${n.clip === 'clip' ? 'clips' : 'masks'} the others. Double-click to edit inside.`), this.row(this.btn(n.clip === 'clip' ? 'Release Clip' : 'Release Mask', () => releaseClip(this.ed.store, n.clip!))));
    }
    const menu = nodes.length === 1 ? radialMenuOf(this.ed.store, n.id) : null;
    if (menu) this.radialMenuSection(menu);
    if (nodes.length === 1 && n.type === 'group' && n.frame) this.frameSection(n);
    // In a frame: how each follows when the frame is resized, and what that is in Roblox.
    const inFrame = nodes.filter((x) => { const p = x.parent ? this.ed.store.get(x.parent) : undefined; return p?.type === 'group' && !!p.frame; });
    // In an auto-layout frame the layout places them (unless left out of it): their sizing instead of constraints.
    const laid = inFrame.filter((x) => { const p = this.ed.store.get(x.parent!) as GroupNode; return !!p.layout && !x.layoutItem?.absolute; });
    if (inFrame.length && inFrame.length === nodes.length) {
      if (inFrame.some((x) => (this.ed.store.get(x.parent!) as GroupNode).layout)) this.layoutItemSection(inFrame);
      if (!laid.length) this.constraintsSection(inFrame);
    }
    if (nodes.length === 1 && n.type === 'group' && !n.clip) {
      if (n.radialMenu) { /* the Radial menu section above */ }
      else if (n.blend) this.blendSection(n);
      else if (n.intertwine) this.intertwineSection(n);
      else this.layoutSection(n);
    }
    if (nodes.length === 1 && n.type === 'clone') this.cloneSection(n);
    this.appearanceSection(nodes.length === 1 && n.type === 'rect' ? n : null, nodes.length === 1 && n.type === 'clone' ? n : null);
    if (nodes.length >= 2) this.booleanSection(null);
    else if (['path', 'rect', 'ellipse', 'star', 'boolean', 'offset', 'group', 'text'].includes(n.type)) {
      // One object: the operations that work on one (Break Apart, Split Path, Stroke to Path).
      const one = INKSCAPE_OPS.filter(([ic]) => ic === 'breakApart' || ic === 'splitPath' || ic === 'strokeToPath');
      this.sub('Path operations', this.row(...one.map(([ic, label, t, run]) => this.iconBtn(ic, `${label} — ${t}`, () => run(this.ed.store)))));
    }
  }

  /** A live radial menu (or something in one): edit its recipe, isolate the first slice, expand it. */
  private radialMenuSection(id: string) {
    const s = this.ed.store, spec = () => (s.get(id) as GroupNode).radialMenu!;
    const sp = spec();
    this.sub('Radial menu',
      this.hint(`${sp.count} slices${sp.rings.length ? ` · ${sp.rings.length} sub ring${sp.rings.length > 1 ? 's' : ''}` : ''} · live: its pieces are rebuilt from the recipe (Expand keeps them as plain objects).`),
      this.check('Isolate slice (Roblox)', () => !!spec().isolate, (v) => { updateRadialMenu(s, id, { isolate: v }); s.emit('change'); this.commit(v ? 'Isolate slice' : 'Show all slices'); this.schedule(); }, 'Only the first slice, in a square the size of the whole menu'),
      this.row(
        this.btn('Edit…', () => radialDialog(this.ed, id), 'primary', 'Change slices, corners, contents and sub rings'),
        this.btn('Select menu', () => s.setSelection([id]), '', 'Select the whole menu'),
        this.btn('Expand', () => { expandRadialMenu(s, id); s.setSelection([id]); this.commit('Expand radial menu'); }, '', 'Keep the pieces as ordinary paths, text and groups')),
    );
  }

  /** An Intertwine group: pick the overlaps again (Edit) or give the objects back (Release). */
  private intertwineSection(n: GroupNode) {
    const s = this.ed.store;
    this.sub('Intertwine',
      this.hint('The objects pass over and under each other where you picked the overlaps.'),
      this.row(this.btn('Edit', () => { s.setSelection([n.id]); (this.ed.tools.get('intertwine') as IntertwineTool).prev = this.ed.tool.id === 'intertwine' ? 'select' : this.ed.tool.id; this.ed.setTool('intertwine'); }, '', 'Pick overlaps and swap which object is on top (Object › Intertwine › Edit)'),
        this.btn('Release', () => { releaseIntertwine(s, n.id); this.commit('Release Intertwine'); this.schedule(); }, '', 'Give the objects back as they were')));
  }

  /** A blend group: its steps (rebuilt at once), Update, Release, Expand. */
  private blendSection(n: GroupNode) {
    const s = this.ed.store, cur = () => s.get(n.id) as GroupNode;
    this.sub('Blend',
      this.row(this.num('Steps', () => cur().blend?.steps ?? 5, (v, f) => { const b = cur().blend; if (!b) return; s.update(n.id, { blend: { ...b, steps: Math.max(1, Math.min(256, Math.round(v))) } } as Partial<VNode>); rebuildBlend(s, n.id); s.emit('change'); if (f) this.commit('Blend steps'); }, { min: 1, max: 256, step: 1, decimals: 0, title: 'Shapes between the two ends', integer: true })),
      this.row(this.btn('Update', () => { rebuildBlend(s, n.id); s.emit('change'); this.commit('Update blend'); }, '', 'Rebuild the steps from the ends (after editing them)'),
        this.btn('Release', () => { releaseBlend(s, n.id); this.commit('Release blend'); }, '', 'Keep only the two ends'),
        this.btn('Expand', () => { expandBlend(s, n.id); this.commit('Expand blend'); this.schedule(); }, '', 'Make the steps ordinary paths')));
  }

  /** A frame: device size, width and height (the children follow their constraints), corners, clip, top bar. */
  private frameSection(n: GroupNode) {
    const s = this.ed.store, cur = () => s.get(n.id) as GroupNode;
    const F = () => cur().frame!;
    const shortName = (id?: string) => (id ? DEVICES.find((d) => d.id === id)?.name.replace(/ \d.*$/, '') : undefined);
    const resize = (w: number, h: number, device: string | undefined, f: boolean) => {
      resizeFrame(s, n.id, Math.max(1, w), Math.max(1, h), (st, ids, M) => scaleNodes(st, ids, M, { stroke: false, corners: false }));
      // A frame still named after its device takes the new device's name.
      const old = cur().name, named = old === 'Frame' || DEVICES.some((d) => shortName(d.id) === old);
      s.update(n.id, { frame: { ...F(), device }, ...(named && device ? { name: shortName(device) } : {}) } as Partial<VNode>);
      s.emit('change');
      if (f) this.commit('Resize frame');
    };
    const devs: [string, string][] = [['', 'Custom size'], ...DEVICES.map((d) => [d.id, d.name] as [string, string])];
    this.sub('Frame',
      this.select('Device', devs, () => F().device ?? '', (v) => { const d = DEVICES.find((x) => x.id === v); if (d) { resize(d.w, d.h, d.id, true); const ft = this.ed.tools.get('frame') as unknown as { device: string } | undefined; if (ft) ft.device = d.id; } else { s.update(n.id, { frame: { ...F(), device: undefined } } as Partial<VNode>); this.commit('Frame size'); } this.schedule(); }),
      this.row(this.num('W', () => F().w, (v, f) => resize(v, F().h, undefined, f), { min: 1, suffix: 'px', title: 'Width: the children follow their constraints' }),
        this.num('H', () => F().h, (v, f) => resize(F().w, v, undefined, f), { min: 1, suffix: 'px', title: 'Height: the children follow their constraints' })),
      this.row(this.num('Radius', () => F().radius ?? 0, (v, f) => { s.update(n.id, { frame: { ...F(), radius: Math.max(0, v) || undefined } } as Partial<VNode>); s.emit('change'); if (f) this.commit('Frame corners'); }, { min: 0, suffix: 'px', title: 'Corner radius (UICorner)', reset: 0 }),
        this.check('Clip content', () => F().clip, (v) => { s.update(n.id, { frame: { ...F(), clip: v } } as Partial<VNode>); s.emit('change'); this.commit(v ? 'Clip content' : 'Show overflow'); }, 'Hide what sticks out of the frame (ClipsDescendants)')),
      this.safeAreasButton(n.id),
      this.row(this.btn('Swap W / H', () => { resize(F().h, F().w, undefined, true); this.schedule(); }, '', 'Turn the frame between landscape and portrait (the children follow)'),
        this.btn('Remove frame', () => { toggleFrame(s, n.id); this.schedule(); }, '', 'Make it a plain group again (its children stay where they are)')),
      this.hint('Pick a device or change W / H to preview: each object inside keeps to its constraints.'));
  }

  /** The frame's safe areas: a dropdown of Roblox's own UI to keep clear (shown on the canvas, never exported). */
  private safeAreasButton(id: string): HTMLElement {
    const s = this.ed.store, F = () => (s.get(id) as GroupNode).frame!;
    const on = () => zonesOf(F());
    const label = () => { const z = on(); return z.length ? `Safe areas: ${z.length === 1 ? SAFE_ZONES.find((x) => x.id === z[0])?.name : `${z.length} shown`}` : 'Safe areas: none'; };
    const b = h('button', { class: 'btn safe-btn', title: 'Roblox\'s own interface to keep your UI clear of: top bar, its buttons, chat, the phone keyboard, touch controls, the notch. Only shown here, never exported.' }, h('span', {}, label()), svgIcon(ICONS.chevronDown, 12));
    const set = (z: string[]) => { s.update(id, { frame: { ...F(), zones: z } } as Partial<VNode>); s.emit('change'); this.ed.requestRender(); (b.firstChild as HTMLElement).textContent = label(); };
    b.onclick = () => {
      const r = b.getBoundingClientRect();
      contextMenu(r.left, r.bottom + 2, [
        { head: 'Show on this frame' },
        ...SAFE_ZONES.map((z) => ({ label: z.name, check: on().includes(z.id), keep: true, run: () => { const cur = on(); set(cur.includes(z.id) ? cur.filter((x) => x !== z.id) : [...cur, z.id]); } })),
        null,
        { label: 'Computer', run: () => set(['topbar', 'buttons', 'chat']) },
        { label: 'Phone', run: () => set(['topbar', 'buttons', 'touch', 'device']) },
        { label: 'Phone, chat open', run: () => set(['topbar', 'buttons', 'chatPhone', 'device']) },
        { label: 'None', run: () => set([]) },
      ]);
    };
    return b;
  }

  /** Figma's constraints for objects in a frame, with the Roblox AnchorPoint, Position and Size they give. */
  private constraintsSection(list: VNode[]) {
    const s = this.ed.store, ids = list.map((x) => x.id);
    const get = () => constraintsOf(s.get(ids[0])!);
    const set = (c: Partial<Constraints>) => {
      for (const id of ids) { const n = s.get(id); if (n) s.update(id, { constraints: { ...constraintsOf(n), ...c } } as Partial<VNode>, true); }
      s.emit('change'); this.commit('Constraints'); this.schedule();
    };
    // The diagram: a box with a bar to each edge and two center lines; click to pin, Shift+click a second edge for both.
    const svgNS = 'http://www.w3.org/2000/svg';
    const box = document.createElementNS(svgNS, 'svg');
    box.setAttribute('viewBox', '0 0 64 64'); box.setAttribute('class', 'cons-box');
    const c = get();
    const bar = (x1: number, y1: number, x2: number, y2: number, on: boolean, title: string, click: (e: MouseEvent) => void) => {
      const hit = document.createElementNS(svgNS, 'line');
      for (const [k, v] of [['x1', x1], ['y1', y1], ['x2', x2], ['y2', y2]] as const) hit.setAttribute(k, String(v));
      hit.setAttribute('class', `cons-hit${on ? ' on' : ''}`);
      const t = document.createElementNS(svgNS, 'title'); t.textContent = title; hit.append(t);
      hit.addEventListener('click', click);
      box.append(hit);
    };
    const frameR = document.createElementNS(svgNS, 'rect');
    for (const [k, v] of [['x', 2], ['y', 2], ['width', 60], ['height', 60], ['rx', 4]] as const) frameR.setAttribute(k, String(v));
    frameR.setAttribute('class', 'cons-frame'); box.append(frameR);
    const inner = document.createElementNS(svgNS, 'rect');
    for (const [k, v] of [['x', 22], ['y', 22], ['width', 20], ['height', 20], ['rx', 2]] as const) inner.setAttribute(k, String(v));
    inner.setAttribute('class', 'cons-inner'); box.append(inner);
    const hPick = (side: 'left' | 'right') => (e: MouseEvent) => { const cur = get().h; set({ h: e.shiftKey && (cur === 'left' || cur === 'right') && cur !== side ? 'leftRight' : side }); };
    const vPick = (side: 'top' | 'bottom') => (e: MouseEvent) => { const cur = get().v; set({ v: e.shiftKey && (cur === 'top' || cur === 'bottom') && cur !== side ? 'topBottom' : side }); };
    bar(6, 32, 20, 32, c.h === 'left' || c.h === 'leftRight', 'Left (Shift+click Right too: Left & Right)', hPick('left'));
    bar(44, 32, 58, 32, c.h === 'right' || c.h === 'leftRight', 'Right (Shift+click Left too: Left & Right)', hPick('right'));
    bar(32, 6, 32, 20, c.v === 'top' || c.v === 'topBottom', 'Top (Shift+click Bottom too: Top & Bottom)', vPick('top'));
    bar(32, 44, 32, 58, c.v === 'bottom' || c.v === 'topBottom', 'Bottom (Shift+click Top too: Top & Bottom)', vPick('bottom'));
    bar(26, 32, 38, 32, c.h === 'center', 'Center horizontally', () => set({ h: 'center' }));
    bar(32, 26, 32, 38, c.v === 'center', 'Center vertically', () => set({ v: 'center' }));
    const H: [HConstraint, string][] = [['left', 'Left'], ['right', 'Right'], ['leftRight', 'Left & Right'], ['center', 'Center'], ['scale', 'Scale']];
    const V: [VConstraint, string][] = [['top', 'Top'], ['bottom', 'Bottom'], ['topBottom', 'Top & Bottom'], ['center', 'Center'], ['scale', 'Scale']];
    const selects = h('div', { class: 'cons-sel' },
      this.select<HConstraint>('', H, () => get().h, (v) => set({ h: v }), true),
      this.select<VConstraint>('', V, () => get().v, (v) => set({ v: v }), true));
    const rp = robloxPlacement(s, ids[0]);
    const fmtA = (a: [number, number]) => `${a[0]}, ${a[1]}`;
    this.sub('Constraints',
      h('div', { class: 'cons-row' }, box, selects),
      rp && ids.length === 1 ? h('div', { class: 'cons-roblox', title: 'What this object gets in Roblox (Phase 4 export): scale + offset on each axis' },
        h('div', {}, h('span', {}, 'AnchorPoint'), h('code', {}, fmtA(rp.anchor))),
        h('div', {}, h('span', {}, 'Position'), h('code', {}, udim2Text(rp.pos))),
        h('div', {}, h('span', {}, 'Size'), h('code', {}, udim2Text(rp.size)))) : null as unknown as HTMLElement,
      this.hint('Left / Top keep the distance to that edge, Left & Right stretch, Center stays centered, Scale grows with the frame (Roblox scale). Each axis mixes scale and offset as Roblox does.'));
  }

  /** Auto layout: on a frame its type (stack, wrap, grid, tiles), spacing, padding, hugging; Remove; Copy Roblox Lua.
   *  A plain group with a layout (older files) keeps the simple stack controls. */
  private layoutSection(n: GroupNode) {
    const s = this.ed.store, cur = () => (s.get(n.id) as GroupNode).layout;
    const put = (p: Partial<AutoLayout> | null, f: boolean, label = 'Auto layout') => {
      s.update(n.id, { layout: p === null ? undefined : { ...(cur() ?? LAYOUT_DEFAULT), ...p } } as Partial<VNode>);
      applyLayout(s, n.id); s.emit('change'); this.ed.requestRender();
      if (f) this.commit(label);
    };
    if (!cur()) {
      if (!n.frame) this.sub('Frame', this.row(this.btn('Make frame', () => { toggleFrame(s, n.id); this.schedule(); }, '', 'Give the group a box of its own (fill, stroke, clip) that its objects keep to when resized')));
      this.sub('Auto layout', this.row(this.btn('Add auto layout', () => {
        // Auto layout lives on frames (Figma): a plain group becomes one first, fitting its contents.
        if (!(s.get(n.id) as GroupNode).frame) toggleFrame(s, n.id, true);
        put({ hugW: true, hugH: true, kind: 'stack' }, true); this.schedule();
      }, 'primary', 'Lay the children out: a stack, rows that wrap, a grid or tiles')),
        this.hint('Lays the children out in their Layers order and keeps them that way: a stack, rows that wrap, a grid, or Windows 10 style tiles.'));
      return;
    }
    const L = () => cur() ?? LAYOUT_DEFAULT;
    const remove = this.btn('Remove auto layout', () => { put(null, true, 'Remove auto layout'); this.schedule(); }, '', 'Stop laying the children out (they stay where they are)');
    const lua = this.btn('Copy Roblox Lua', () => { void navigator.clipboard?.writeText(layoutLua(s, n.id)).then(() => this.ed.status('Copied: the frame as Roblox Lua')); }, '', 'A Frame with its layout objects and an ImageLabel per child');
    if (!n.frame) {
      this.sub('Auto layout',
        this.row(this.select('Direction', [['row', 'Row (left to right)'], ['column', 'Column (top to bottom)']], () => L().dir, (v) => put({ dir: v }, true), false),
          this.select('', [['start', 'Start'], ['center', 'Center'], ['end', 'End']], () => L().align as 'start', (v) => put({ align: v }, true), false)),
        this.row(this.num('Gap', () => L().gap, (v, f) => put({ gap: v }, f), { suffix: 'px', title: 'Space between the children' }),
          this.num('Padding', () => L().pad[0], (v, f) => put({ pad: [v, v, v, v] }, f), { min: 0, suffix: 'px', title: 'Space inside (all sides)' })),
        this.row(lua, remove));
      return;
    }
    const kind = L().kind ?? 'stack';
    // The type: four buttons with their pictures.
    const kinds = h('div', { class: 'al-kinds' }, ...LAYOUT_KINDS.map(([k, name, t]) =>
      h('button', { class: `al-kind${kind === k ? ' on' : ''}`, title: `${name}: ${t}`, onclick: () => { put({ kind: k, ...(k === 'tiles' ? { hugH: true, cols: L().cols ?? 6 } : k === 'grid' ? { cols: L().cols ?? 3 } : {}) }, true, `Auto layout: ${name}`); this.schedule(); } },
        svgIcon(ICONS[`layout_${k}` as IconName], 18), h('span', {}, name))));
    const pad = (i: 0 | 1 | 2 | 3, label: string) => this.num(label, () => L().pad[i], (v, f) => { const p = [...L().pad] as AutoLayout['pad']; p[i] = Math.max(0, v); put({ pad: p }, f); }, { min: 0, suffix: 'px', title: `Padding ${['top', 'right', 'bottom', 'left'][i]}` });
    const sizing = (axis: 'W' | 'H') => this.select<'fixed' | 'hug'>(axis === 'W' ? 'Width' : 'Height', [['fixed', 'Fixed'], ['hug', 'Hug contents']], () => (L()[`hug${axis}`] ? 'hug' : 'fixed'), (v) => put({ [`hug${axis}`]: v === 'hug' } as Partial<AutoLayout>, true), false);
    const rows: (HTMLElement | null)[] = [kinds];
    if (kind === 'stack' || kind === 'wrap') {
      rows.push(
        this.row(this.select('Direction', [['row', kind === 'wrap' ? 'Rows' : 'Row'], ['column', kind === 'wrap' ? 'Columns' : 'Column']], () => L().dir, (v) => put({ dir: v }, true), false),
          this.select('Spread', [['start', 'Start'], ['center', 'Center'], ['end', 'End'], ['between', 'Space between']], () => L().justify ?? 'start', (v) => put({ justify: v }, true), false)),
        this.row(this.select('Align', [['start', 'Start'], ['center', 'Center'], ['end', 'End'], ['stretch', 'Stretch']], () => L().align, (v) => put({ align: v }, true), false),
          this.num('Gap', () => L().gap, (v, f) => put({ gap: v }, f), { suffix: 'px', title: 'Space between the children (Space between spreads them instead)' })),
        kind === 'wrap' ? this.row(this.num('Line gap', () => L().gapCross ?? L().gap, (v, f) => put({ gapCross: v }, f), { suffix: 'px', title: 'Space between the lines' })) : null);
    } else if (kind === 'grid') {
      rows.push(
        this.row(this.num('Columns', () => L().cols ?? 3, (v, f) => put({ cols: Math.max(1, Math.round(v)) }, f), { min: 1, step: 1, title: 'Cells across' }),
          this.select('Fill', [['row', 'Across first'], ['column', 'Down first']], () => L().dir, (v) => put({ dir: v }, true), false)),
        this.row(this.num('Cell H', () => L().cellH ?? 0, (v, f) => put({ cellH: Math.max(0, v) || undefined }, f), { min: 0, suffix: 'px', title: 'Cell height (0: square cells)', reset: 0 }),
          this.num('Gap', () => L().gap, (v, f) => put({ gap: v }, f), { suffix: 'px', title: 'Space between the columns' })),
        this.row(this.num('Row gap', () => L().gapCross ?? L().gap, (v, f) => put({ gapCross: v }, f), { suffix: 'px', title: 'Space between the rows' })));
    } else {
      rows.push(
        this.row(this.num('Units', () => L().cols ?? 6, (v, f) => put({ cols: Math.max(1, Math.round(v)) }, f), { min: 1, step: 1, title: 'Grid units across (a small tile is one unit, a medium two, wide and large four)' }),
          this.num('Gap', () => L().gap, (v, f) => put({ gap: v, gapCross: v }, f), { suffix: 'px', title: 'Space between the tiles' })),
        this.hint('Each tile picks its size in its own Layout section: Small 1×1, Medium 2×2, Wide 4×2, Large 4×4. They pack from the top-left like the Windows 10 Start menu.'));
    }
    rows.push(
      h('div', { class: 'al-pad' }, h('span', { class: 'pl-lab' }, 'Padding'), pad(0, 'T'), pad(1, 'R'), pad(2, 'B'), pad(3, 'L')),
      this.row(sizing('W'), sizing('H')),
      this.row(lua, remove),
      this.hint('Reorder the children in Layers; the layout follows at once. Each child has a Layout section: Fixed or Fill, limits, locked aspect, or leave it out of the layout.'));
    this.sub('Auto layout', ...rows.filter((x): x is HTMLElement => !!x));
  }

  /** A child of an auto-layout frame: Fixed or Fill each way, how much it grows, its limits, a locked aspect, its tile
   *  size, or out of the layout (then its constraints apply). */
  private layoutItemSection(list: VNode[]) {
    const s = this.ed.store, ids = list.map((x) => x.id), first = () => s.get(ids[0])!;
    const it = () => first().layoutItem ?? {};
    const parent = s.get(first().parent!) as GroupNode, kind = parent.layout?.kind ?? 'stack';
    const set = (p: Partial<LayoutItem>, f: boolean, label = 'Layout') => {
      for (const id of ids) { const n = s.get(id); if (!n) continue; const v = { ...(n.layoutItem ?? {}), ...p }; for (const k of Object.keys(v) as (keyof LayoutItem)[]) if (v[k] === undefined) delete v[k]; s.update(id, { layoutItem: Object.keys(v).length ? v : undefined } as Partial<VNode>, true); }
      applyLayout(s, parent.id); s.emit('change'); this.ed.requestRender();
      if (f) { this.commit(label); this.schedule(); }
    };
    const out = !!it().absolute;
    const rows: (HTMLElement | null)[] = [];
    if (!out) {
      if (kind === 'stack' || kind === 'wrap') rows.push(this.row(
        this.select<'fixed' | 'fill'>('Width', [['fixed', 'Fixed'], ['fill', 'Fill']], () => it().w ?? 'fixed', (v) => set({ w: v === 'fill' ? 'fill' : undefined }, true), false),
        this.select<'fixed' | 'fill'>('Height', [['fixed', 'Fixed'], ['fill', 'Fill']], () => it().h ?? 'fixed', (v) => set({ h: v === 'fill' ? 'fill' : undefined }, true), false)),
        (it().w === 'fill' || it().h === 'fill') ? this.row(this.num('Grow', () => it().grow ?? 1, (v, f) => set({ grow: Math.max(0, v) === 1 ? undefined : Math.max(0, v) }, f), { min: 0, step: 0.5, title: 'Share of the room left (UIFlexItem GrowRatio)', reset: 1 })) : null,
        this.row(this.num('Min W', () => it().minW ?? 0, (v, f) => set({ minW: v > 0 ? v : undefined }, f), { min: 0, suffix: 'px', reset: 0 }), this.num('Max W', () => it().maxW ?? 0, (v, f) => set({ maxW: v > 0 ? v : undefined }, f), { min: 0, suffix: 'px', title: '0: no limit', reset: 0 })),
        this.row(this.num('Min H', () => it().minH ?? 0, (v, f) => set({ minH: v > 0 ? v : undefined }, f), { min: 0, suffix: 'px', reset: 0 }), this.num('Max H', () => it().maxH ?? 0, (v, f) => set({ maxH: v > 0 ? v : undefined }, f), { min: 0, suffix: 'px', title: '0: no limit', reset: 0 })),
        this.check('Lock aspect ratio', () => !!it().aspect, (v) => { const b = childBounds(s, ids[0]); set({ aspect: v && b && b.h > 0 ? b.w / b.h : undefined }, true, 'Lock aspect'); }, 'Keep its width to height (UIAspectRatioConstraint)'));
      if (kind === 'tiles') rows.push(this.select<NonNullable<LayoutItem['tile']>>('Tile size', [['small', 'Small (1 × 1)'], ['medium', 'Medium (2 × 2)'], ['wide', 'Wide (4 × 2)'], ['large', 'Large (4 × 4)']], () => it().tile ?? 'medium', (v) => set({ tile: v === 'medium' ? undefined : v }, true, 'Tile size')));
      if (kind === 'grid') rows.push(this.hint('Grid cells are all the same size: set it on the frame.'));
    }
    rows.push(this.check('Leave out of auto layout', () => out, (v) => set({ absolute: v || undefined }, true, v ? 'Leave out of layout' : 'Back in layout'), 'Place it freely in the frame (its constraints apply), like Figma\'s absolute position'));
    this.sub('Layout', ...rows.filter((x): x is HTMLElement => !!x));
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

  /** A live basic shape (Shapes tool): which shape, and its settings. */
  private shapeSection(id: string) {
    const ed = this.ed, ids = () => [id];
    this.sub(`Shape · ${shapeDef(liveShape(ed.store.get(id))!.kind)?.name ?? 'Shape'}`,
      this.row(shapePicker(ed, ids, () => this.schedule())),
      ...shapeFields(this, ed, ids, false),
      this.hint('Resizing rebuilds the shape at its new size. Editing its nodes makes it a plain path.'));
  }

  private starSection(n: StarNode) {
    const s = this.ed.store;
    const cur = () => s.get<StarNode>(n.id)!;
    const set = (p: Partial<StarNode>, f: boolean, label = 'Shape') => { s.update(n.id, p as Partial<VNode>); if (f) this.commit(label); };
    this.sub(n.star ? 'Star' : 'Polygon',
      this.row(this.check('Star', () => cur().star, (v) => { set({ star: v, name: v ? 'Star' : 'Polygon' } as Partial<StarNode>, true); this.schedule(); })),
      this.slider(n.star ? 'Points' : 'Sides', () => cur().points, (v, f) => set({ points: Math.max(3, Math.round(v)) }, f), 3, 32, 1, '', { integer: true }),
      this.slider('Radius', () => cur().outer, (v, f) => set({ outer: Math.max(0.5, v) }, f), 1, 1000),
      n.star ? this.slider('Inner %', () => Math.round((cur().inner / cur().outer) * 100), (v, f) => set({ inner: (cur().outer * Math.max(1, v)) / 100 }, f), 1, 100, 1, '%', { integer: true }) : null,
      this.slider('Corners', () => cur().corner, (v, f) => set({ corner: Math.max(0, v) }, f, 'Corner radius'), 0, 200),
      this.cornerStyleSelect(() => cur().cornerStyle ?? 'round', (v) => set({ cornerStyle: v }, true, 'Corner style')),
    );
  }

  private textSection(n: TextNode) {
    const s = this.ed.store;
    const get = () => s.get<TextNode>(n.id)!;
    const set = (p: Partial<TextNode>, f: boolean) => { s.update(n.id, p as Partial<VNode>); if (f) this.commit('Text'); };
    // Rich text box (SurfacePaint's): select letters to give them their own color, bold, italic or underline.
    const rich = new RichText({
      cls: 'text-content', key: n.id,
      get: () => ({ text: get().text, runs: get().runs }),
      set: (v, f) => set({ text: v.text, runs: v.runs }, f),
      base: () => ({ bold: get().fontWeight >= 600, italic: get().fontStyle === 'italic' }),
      setWhole: (k, v) => set(k === 'bold' ? { fontWeight: v ? Math.max(700, get().fontWeight) : 400 } : { fontStyle: v ? 'italic' : 'normal' }, false),
      placeholder: 'Type here',
    });
    this.bindings.push({ el: rich.el as unknown as HTMLInputElement, get: () => '', sync: () => { if (document.activeElement !== rich.el) rich.refresh(); } });
    // The color box colors the selected letters; with none selected it is the whole text's fill.
    const fillColor = () => { const f = get().style.fill; return f.type === 'solid' ? { color: f.color, alpha: f.alpha } : { color: '#000000', alpha: 1 }; };
    const colorEl = this.color(colorHost('Text color', () => { const c = rich.colorNow(); return c ? { color: c, alpha: 1 } : fillColor(); }, (c, a, f) => {
      if (rich.applyColor(c, f)) return;
      set({ style: { ...get().style, fill: { type: 'solid', color: c, alpha: a } } } as Partial<TextNode>, false);
      rich.clearColors();
      if (f) this.commit('Text color');
    }, { ed: this.ed }), { noOpacity: false, cls: 'rt-color' });
    rich.onSel(() => this.refresh());
    const fam = fontField(() => get().fontFamily, (f) => set({ fontFamily: fontCss(f) }, true));
    this.bindings.push({ el: fam.dropdown.select, get: () => '', sync: fam.sync });
    this.sub('Character',
      rich.el,
      h('div', { class: 'row rt-tools' }, ...rich.tools, colorEl, h('span', { class: 'rt-sep' }),
        ...(['start', 'middle', 'end'] as const).map((a) => this.iconBtn(a === 'start' ? 'alignL' : a === 'middle' ? 'alignHC' : 'alignR', `Align ${a}`, () => { set({ align: a }, true); this.schedule(); }, n.align === a))),
      h('div', { class: 'field wide' }, h('label', {}, 'Font'), fam.el),
      this.row(this.num('Size', () => get().fontSize, (v, f) => set({ fontSize: Math.max(1, v) }, f), { min: 1, suffix: 'px', reset: TEXT_DEFAULTS.fontSize }),
        this.select('', [['100', 'Thin'], ['200', 'Extra Light'], ['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra Bold'], ['900', 'Black']], () => String(get().fontWeight) as '400', (v) => { set({ fontWeight: +v }, true); rich.refresh(); }, false)),
      this.row(this.num('↕', () => get().lineHeight, (v, f) => set({ lineHeight: v }, f), { step: 0.05, title: 'Line height', reset: TEXT_DEFAULTS.lineHeight }), this.num('↔', () => get().letterSpacing, (v, f) => set({ letterSpacing: v }, f), { step: 0.5, title: 'Tracking' })),
      // Inside a shape: how far the lines keep from its edge, and a way out.
      n.inShape ? this.row(this.num('Padding', () => get().inShape?.padding ?? 0, (v, f) => { const t = get(); if (t.inShape) set({ inShape: { ...t.inShape, padding: Math.max(0, v) } }, f); }, { min: 0, suffix: 'px', reset: 0, title: 'How far the lines keep from the edge of the shape' }),
        this.btn('Release', () => { releaseFromShape(this.ed.store); this.schedule(); }, '', 'Take the text out of the shape: it becomes a text box as wide as the shape')) : null,
      // Text box: lines wrap at this width (0 = point text, lines break only where Enter was pressed).
      n.inShape ? null : this.row(this.num('Wrap', () => get().boxWidth ?? 0, (v, f) => set({ boxWidth: v > 0 ? v : undefined }, f), { min: 0, suffix: 'px', reset: 0, title: 'Text box width: lines wrap at it. 0 = point text (lines break only where you press Enter). Drag with the Type tool to draw a box.' }),
        get().boxWidth ? this.btn('Point text', () => { set({ boxWidth: undefined }, true); this.schedule(); }, '', 'Stop wrapping: lines break only where you press Enter') : this.btn('Text box', () => { const t = get(); set({ boxWidth: Math.max(t.fontSize, Math.round(textLayout(t).width)) }, true); this.schedule(); }, '', 'Wrap lines at the current width (then set Wrap to change it)')),
    );
  }

  private booleanSection(current: BooleanOp | null) {
    const s = this.ed.store;
    const ops: [BooleanOp, IconName, string][] = [['union', 'union', 'Unite'], ['subtract', 'subtract', 'Minus Front'], ['intersect', 'intersect', 'Intersect'], ['exclude', 'exclude', 'Exclude']];
    this.sub(current ? 'Compound shape (live)' : 'Shape modes',
      this.row(...ops.map(([op, ic, label]) => this.iconBtn(ic, `${label} — the result is one path`, () => createBoolean(s, op), current === op)),
        this.btn(current ? 'Expand' : 'Pathfinder…', () => (current ? bakeSelection(s) : this.onOpenPanel('pathfinder')), current ? 'primary' : '')),
      // Inkscape's cut / join / split operations, one click away.
      this.row(...INKSCAPE_OPS.map(([ic, label, t, run]) => this.iconBtn(ic, `${label} — ${t}`, () => run(s)))),
    );
  }

  private radialSection(n: RadialNode) {
    const s = this.ed.store;
    const p = () => s.get<RadialNode>(n.id)!.params;
    const set = (patch: Partial<RadialParams>, f: boolean) => { s.update(n.id, { params: { ...p(), ...patch } } as Partial<VNode>); if (f) this.commit('Radial'); };
    this.sub('Radial array',
      this.select('Mode', [['wedge', 'Wedges (menu)'], ['clone', 'Repeat objects']], () => p().mode, (v) => { set({ mode: v as RadialParams['mode'] }, true); this.schedule(); }),
      this.slider('Count', () => p().count, (v, f) => set({ count: Math.max(1, Math.round(v)) }, f), 1, 48, 1, '', { integer: true }),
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
  /**
   * Fills or strokes (Figma's): a list of paints, the top row drawn on top and the bottom row the object's main
   * fill / stroke. + adds one on top; each row has a drag grip (drag to reorder, onto the bottom to make it the main
   * one; Alt+drag drops a copy), its paint (swatch and opacity; the hex shows when the panel is wide enough), a
   * stroke's own width, fx, an eye and remove. Right-click the grip for Duplicate / Remove. Up to six rows show,
   * then the list scrolls.
   */
  private paintRow(which: 'fill' | 'stroke') {
    const ed = this.ed, key = which === 'fill' ? 'fills' : 'strokes', title = which === 'fill' ? 'Fill' : 'Stroke';
    const extras = () => (activeStyle(ed)[key] ?? []) as StrokePaint[];
    const n0 = extras().length;
    // The picked row went away (removed, undone): back to the main one.
    if (ed.paintTarget === which && ed.paintIndex >= n0) ed.paintIndex = -1;
    // Paints added or removed elsewhere (undo, another object): rebuild the rows.
    this.bindings.push({ el: document.createElement('input'), get: () => '', sync: () => { if (extras().length !== n0) throw new Error('rebuild'); } });
    const add = h('button', { class: 'icon-btn small', title: `Add a ${which} on top of the others` }, svgIcon(ICONS.plus, 12));
    add.onclick = () => {
      // A new stroke gets its own copy of the main stroke's settings, so changing either one later leaves the other alone.
      this.editPaints(which, (l, st) => [...l, { paint: { type: 'solid', color: which === 'fill' ? '#d9d9d9' : '#000000', alpha: 1 }, ...(which === 'stroke' ? strokeOwn(st) : {}) }], false);
      if (which === 'stroke' && activeStyle(ed).strokeWidth <= 0) setStyle(ed, { strokeWidth: 1 }, false);
      ed.store.commit(`Add ${which}`);
      this.schedule();
    };
    const head = h('div', { class: 'row pl-head' }, h('span', { class: 'plabel' }, which === 'fill' ? 'Fills' : 'Strokes'), h('span', { class: 'spacer' }), add);
    // Rows, top first: extras from the last one down, then the main paint (index -1).
    const order = [...extras().map((_, i) => i).reverse(), -1];
    const list = h('div', { class: 'pl-list' });
    for (const i of order) {
      const sp = i >= 0 ? extras()[i] : null;
      const host: PaintHost = i < 0 ? editorPaintHost(ed, which) : { ...editorPaintHost(ed, which), label: `${title} ${i + 2}`, get: () => ((activeStyle(ed)[key] ?? []) as StrokePaint[])[i]?.paint ?? { type: 'none' }, set: (p, f) => this.editPaints(which, (l) => { if (l[i]) l[i] = { ...l[i], paint: p }; return l; }, f ? title : false) };
      const grip = h('span', { class: 'pl-grip', title: 'Drag to reorder (onto the bottom row: make it the main one); Alt+drag to drop a copy; right-click for more' }, svgIcon(ICONS.grip, 10));
      const eye = h('button', { class: 'icon-btn small', title: i < 0 ? `The main ${which} is always drawn (set it to None to hide it)` : sp?.hidden ? 'Show' : 'Hide' }, svgIcon(ICONS[sp?.hidden ? 'eyeOff' : 'eye'], 12));
      eye.disabled = i < 0;
      eye.onclick = () => { this.editPaints(which, (l) => { if (l[i]) l[i] = { ...l[i], hidden: !l[i].hidden || undefined }; return l; }, sp?.hidden ? `Show ${which}` : `Hide ${which}`); this.schedule(); };
      const rm = h('button', { class: 'icon-btn small', title: i < 0 && !n0 ? `No ${which} (None)` : 'Remove' }, svgIcon(ICONS.minus, 12));
      rm.onclick = () => { this.reorderPaints(which, (l) => l.filter((x) => x !== l[i + 1]), `Remove ${which}`); this.schedule(); };
      // Its own effects (VectorCraft's Appearance): ▸ shows them as sub-rows, fx adds one.
      const fx = this.fxList(which, i), okey = `${which}:${i}`, open = this.fxOpen.has(okey);
      const tw = h('button', { class: `icon-btn small pl-tw${open ? ' open' : ''}${fx.length ? ' has' : ''}`, title: fx.length ? `${fx.length} effect${fx.length > 1 ? 's' : ''} on this ${which}: ${open ? 'hide' : 'show'} them` : `No effects on this ${which}` }, svgIcon(ICONS.caret, 9), fx.length ? h('small', {}, String(fx.length)) : null);
      // A stroke always has its settings under ▸ (width, display, caps, corners, order, blur); a fill its effects.
      tw.disabled = which === 'fill' && !fx.length;
      if (which === 'stroke') tw.title = `${open ? 'Hide' : 'Show'} this stroke’s settings${fx.length ? ` and its ${fx.length} effect${fx.length > 1 ? 's' : ''}` : ''}`;
      tw.onclick = () => { if (open) this.fxOpen.delete(okey); else this.fxOpen.add(okey); this.schedule(); };
      const addFx = h('button', { class: 'icon-btn small pl-fx', title: `Add an effect to this ${which} only (Offset Path, Transform, Warp, Zig Zag, Drop Shadow…)` }, h('i', {}, 'fx'));
      addFx.onclick = () => { const r = addFx.getBoundingClientRect(); contextMenu(r.left, r.bottom + 2, [{ head: `Effect on this ${which}` }, ...PAINT_FX.map(([k, label, tip]) => ({ label, hover: () => this.ed.status(tip), run: () => { this.editFx(which, i, (l) => [...l, defaultPaintFx(k, `fx${Date.now().toString(36)}`)], `Add ${label}`); this.fxOpen.add(okey); this.schedule(); } }))]); };
      // A stroke's own width sits between its color and fx (the main stroke's is the object's stroke weight).
      const width = which === 'stroke' ? this.num('', () => this.strokeGet(i, 'width'), (v, f) => this.strokeSet(i, { width: Math.max(0, v) }, f ? 'Stroke width' : false), { icon: 'stroke', min: 0, step: 0.5, suffix: 'px', title: i < 0 ? 'Stroke weight (the main stroke)' : 'This stroke’s width', prop: i < 0 ? 'strokeWidth' : null }) : null;
      width?.classList.add('pl-w');
      const row = h('div', { class: `row paint-row pl-row${sp?.hidden ? ' off' : ''}${i < 0 ? ' main' : ''}` }, grip, tw, this.color(host, { cls: 'pl-ci' }), width ?? h('span', { class: 'pl-gap' }), addFx, eye, rm);
      row.dataset.k = String(i + 1);
      row.dataset.which = which;
      // Picked row: the one the gradient tool, the Gradient and Color panels edit (any click in the row picks it).
      if (ed.paintTarget === which && ed.paintIndex === i) row.classList.add('picked');
      row.addEventListener('pointerdown', () => {
        if (ed.paintTarget === which && ed.paintIndex === i) return;
        ed.paintTarget = which; ed.paintIndex = i;
        this.el.querySelectorAll('.pl-row.picked').forEach((x) => x.classList.remove('picked'));
        row.classList.add('picked');
        ed.status(`The gradient tool now edits ${slotName(which, i)}`);
        ed.store.emit('change'); ed.hooks.toolOptionsChanged?.(); ed.requestRender();
      }, true);
      grip.onpointerdown = (e) => this.dragPaint(e, row, list, which);
      grip.oncontextmenu = (e) => {
        e.preventDefault(); e.stopPropagation();
        contextMenu(e.clientX, e.clientY, [
          { label: `Duplicate ${which}`, icon: 'duplicate', key: 'Alt+drag', run: () => this.duplicatePaint(which, i, null) },
          { label: `Remove ${which}`, icon: 'minus', run: () => rm.click() },
        ]);
      };
      list.append(row);
      if (open && which === 'stroke') list.append(this.strokeSettings(i));
      if (open) for (const f of fx) list.append(this.fxRow(which, i, f));
    }
    // Six paint rows show (with whatever is open under them); more scroll. Measured once laid out (before paint).
    if (order.length > 6) requestAnimationFrame(() => { const r7 = list.querySelectorAll<HTMLElement>(':scope > .pl-row')[6]; if (r7?.offsetTop) list.style.maxHeight = `${r7.offsetTop - 2}px`; });
    // Strokes: the main stroke's caps and corners right under the list (they're used all the time).
    // (When the main stroke's ▸ is open its settings show there already.)
    return h('div', { class: 'pl' }, head, list, which === 'stroke' && !this.fxOpen.has('stroke:-1') ? this.capJoinRow(-1) : null, which === 'stroke' ? this.strokeExtras() : null, which === 'stroke' ? this.weightPoints() : null);
  }

  /** Whether the Weight points list is open (kept while the panel rebuilds). */
  private wpOpen = false;
  /**
   * Weight points: the stroke's variable width (what the Width tool and the Node tool's edge drag make), one row a
   * point: where along the path (%), its width (px) and a button to remove it. A ready-made profile, + to add a point
   * in the widest gap, and Clear to go back to a plain stroke.
   */
  private weightPoints(): HTMLElement | null {
    const ed = this.ed, st = activeStyle(ed);
    // Changed elsewhere (the canvas, undo): the values follow live; points added or removed, or the stroke switched
    // on or off, build the list again.
    const shape = () => { const x = activeStyle(ed); return x.stroke.type === 'none' || !(x.strokeWidth > 0) ? 'off' : String(x.widthProfile?.length ?? 0); };
    const built = shape();
    this.bindings.push({ el: document.createElement('input'), get: () => '', sync: () => { if (shape() !== built) this.schedule(); } });
    if (built === 'off') return null;
    const sw = st.strokeWidth, prof = [...(st.widthProfile ?? [])].sort((a, b) => a.t - b.t);
    /** The points as they are now (sorted), for the rows' values. */
    const live = () => [...(activeStyle(ed).widthProfile ?? [])].sort((a, b) => a.t - b.t);
    const liveW = () => activeStyle(ed).strokeWidth;
    const put = (p: WidthPoint[] | undefined, label: string | false) => {
      const plain = !p?.length || p.every((q) => Math.abs(q.w - 1) < 1e-6);
      this.editStyles(() => ({ widthProfile: plain ? undefined : [...p!].sort((a, b) => a.t - b.t) }), label);
      if (label) this.schedule();
    };
    const add = h('button', { class: 'icon-btn small', title: 'Add a weight point (in the longest stretch without one)' }, svgIcon(ICONS.plus, 12));
    add.onclick = () => {
      const prof = live();
      if (!prof.length) { put([{ t: 0, w: 1 }, { t: 0.5, w: 1.5 }, { t: 1, w: 1 }], 'Add weight point'); this.wpOpen = true; return; }
      const ts = [0, ...prof.map((q) => q.t), 1];
      let best = 0;
      for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] > ts[best + 1] - ts[best]) best = i - 1;
      const t = (ts[best] + ts[best + 1]) / 2;
      put([...prof, { t, w: widthAt(prof, t) }], 'Add weight point');
      this.wpOpen = true;
    };
    const clear = h('button', { class: 'icon-btn small', title: 'Remove every weight point (a plain stroke)' }, svgIcon(ICONS.trash, 12));
    clear.disabled = !prof.length;
    clear.onclick = () => put(undefined, 'Clear weight points');
    const preset = h('button', { class: 'icon-btn small', title: 'Ready-made width profiles (taper, bulge, brush…)' }, svgIcon(ICONS.width, 13));
    preset.onclick = () => { const r = preset.getBoundingClientRect(); contextMenu(r.left, r.bottom + 2, [{ head: 'Width profile' }, ...Object.values(WIDTH_PRESETS).map((v) => ({ label: v.label, run: () => { put(v.points.map((q) => ({ ...q })), `Width profile: ${v.label}`); this.wpOpen = true; } }))]); };
    const tw = h('button', { class: `icon-btn small pl-tw${this.wpOpen ? ' open' : ''}${prof.length ? ' has' : ''}`, title: `${this.wpOpen ? 'Hide' : 'Show'} the weight points` }, svgIcon(ICONS.caret, 9));
    const toggle = () => { this.wpOpen = !this.wpOpen; this.schedule(); };
    tw.onclick = toggle;
    const label = h('span', { class: 'pl-lab wp-title', title: 'The stroke’s width along the path: drag a stroke’s edge with the Node tool or use the Width tool (Shift+W)' }, 'Weight points', prof.length ? h('small', { class: 'wp-count' }, String(prof.length)) : null);
    label.onclick = toggle;
    const head = h('div', { class: 'row wp-head' }, tw, label, h('span', { class: 'spacer' }), preset, add, clear);
    const rows = !this.wpOpen ? [] : prof.length ? prof.map((_q, i) => {
      const set = (patch: Partial<WidthPoint>, f: boolean) => put(live().map((x, k) => (k === i ? { ...x, ...patch } : x)), f ? 'Weight point' : false);
      const at = this.num('', () => Math.round((live()[i]?.t ?? 0) * 1000) / 10, (v, f) => set({ t: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, step: 1, suffix: '%', title: 'Where along the path (0% the start, 100% the end)', width: 70, prop: null });
      const wd = this.num('', () => Math.round((live()[i]?.w ?? 1) * liveW() * 100) / 100, (v, f) => set({ w: Math.max(0, v) / liveW() }, f), { icon: 'stroke', min: 0, step: 0.5, suffix: 'px', title: `Width here (the stroke is ${Math.round(sw * 100) / 100} px; right-click: back to it)`, width: 96, prop: null, reset: sw });
      const rm = h('button', { class: 'icon-btn small', title: 'Remove this weight point' }, svgIcon(ICONS.minus, 12));
      rm.onclick = () => put(live().filter((_, k) => k !== i), 'Remove weight point');
      return h('div', { class: 'row wp-row' }, h('span', { class: 'wp-n' }, String(i + 1)), at, wd, h('span', { class: 'spacer' }), rm);
    }) : [h('div', { class: 'hint wp-empty' }, 'No weight points: + adds one, or drag a wide stroke’s edge with the Node tool.')];
    return h('div', { class: 'wp' }, head, ...rows);
  }

  /** One stroke's setting (−1: the main stroke = the object's own settings). */
  private strokeGet<K extends 'width' | 'align' | 'cap' | 'join' | 'miter' | 'under'>(i: number, k: K): NonNullable<StrokePaint[K]> {
    const st = activeStyle(this.ed), x = i >= 0 ? (st.strokes ?? [])[i] : undefined;
    const base = { width: st.strokeWidth, align: st.strokeAlign ?? 'center', cap: st.lineCap, join: st.lineJoin, miter: st.miterLimit, under: st.paintOrder === 'stroke' };
    return ((x?.[k] ?? base[k]) as NonNullable<StrokePaint[K]>);
  }
  private strokeSet(i: number, patch: Partial<Pick<StrokePaint, 'width' | 'align' | 'cap' | 'join' | 'miter' | 'under'>>, label: string | false) {
    if (i < 0) {
      // Extra strokes that still inherit a setting being changed get the current value pinned first: every stroke
      // keeps its own width, display, caps and corners.
      const keys = Object.keys(patch) as (keyof typeof patch)[];
      const pinned = (s0: Style) => (s0.strokes?.length ? { strokes: s0.strokes.map((x) => { const own = strokeOwn(s0), y = { ...x } as Record<string, unknown>; for (const k of keys) if (y[k] === undefined) y[k] = own[k]; return y as unknown as StrokePaint; }) } : {});
      const st: Partial<Style> = {};
      if (patch.width !== undefined) st.strokeWidth = patch.width;
      if (patch.align !== undefined) st.strokeAlign = patch.align;
      if (patch.cap !== undefined) st.lineCap = patch.cap;
      if (patch.join !== undefined) st.lineJoin = patch.join;
      if (patch.miter !== undefined) st.miterLimit = patch.miter;
      
      rememberStrokeWidth(this.ed, patch.width);
      this.editStyles((s0) => ({ ...pinned(s0), ...st, ...(patch.under !== undefined ? { paintOrder: withStrokeUnder(s0.paintOrder, patch.under) } : {}) }), label);
      return;
    }
    this.editPaints('stroke', (l) => { if (l[i]) l[i] = { ...l[i], ...patch }; return l; }, label);
  }
  /** The object's markers (Inkscape's Stroke style). */
  private strokeExtras(): HTMLElement {
    const redraw = () => this.schedule();
    return h('div', { class: 'pl-sgrid pl-extras' },
      h('span', { class: 'pl-lab' }, 'Markers'), markerPickers(this.ed, redraw),
      ...(activeStyle(this.ed).markerStart || activeStyle(this.ed).markerMid || activeStyle(this.ed).markerEnd
        ? [h('span', { class: 'pl-lab' }, 'Size'), this.num('', () => (activeStyle(this.ed).markerScale ?? 1) * 100, (v, f) => setStyle(this.ed, { markerScale: Math.max(0.1, v / 100) }, f ? 'Marker size' : false), { min: 10, step: 10, suffix: '%', title: 'Marker size', width: 84, reset: 100 }),
          ...this.markerAdjustRows()] : []));
  }
  /** Each marker's own turn and offset, in three columns under its picker (start, middle, end). */
  private markerAdjustRows(): HTMLElement[] {
    const slots = [['start', 'markerStart', 'Start'], ['mid', 'markerMid', 'Middle'], ['end', 'markerEnd', 'End']] as const;
    const row = (label: string, key: 'rotate' | 'along' | 'across', suffix: string, title: string, step: number) => [
      h('span', { class: 'pl-lab', title }, label),
      h('div', { class: 'mk-row mk-adj' }, ...slots.map(([slot, k, name]) => {
        if (!activeStyle(this.ed)[k]) return h('span', { class: 'mk-off' });
        return this.num('', () => activeStyle(this.ed).markerAdjust?.[slot]?.[key] ?? 0, (v, f) => {
          const cur = activeStyle(this.ed).markerAdjust ?? {}, one = { ...(cur[slot] ?? {}), [key]: v || undefined };
          const clean = Object.values(one).some((x) => x) ? one : undefined;
          const next = { ...cur, [slot]: clean };
          setStyle(this.ed, { markerAdjust: Object.values(next).some((x) => x) ? next : undefined }, f ? `Marker ${label.toLowerCase()}` : false);
        }, { step, suffix, title: `${name} marker: ${title.toLowerCase()}`, reset: 0 });
      })),
    ];
    return [
      ...row('Turn', 'rotate', '°', 'Turn the marker on its node', 15),
      ...row('Along', 'along', 'px', 'Move the marker along the line (outward at the ends)', 1),
      ...row('Across', 'across', 'px', 'Move the marker across the line', 1),
    ];
  }
  /** The main stroke's order: six buttons for which of fill, stroke and markers is on top. */
  private orderParts(): [HTMLElement, HTMLElement] {
    return [h('span', { class: 'pl-lab', title: 'Which of fill, stroke and markers is on top' }, 'Order'), orderButtons(this.ed, () => this.schedule())];
  }
  /** Caps and corners as icon buttons, in one row (with the miter limit when corners are mitered). */
  private capJoinRow(i: number): HTMLElement {
    const { cap, join, limit } = this.capJoinParts(i);
    return h('div', { class: 'row pl-capjoin' }, h('span', { class: 'pl-lab' }, 'Cap'), cap, h('span', { class: 'pl-lab' }, 'Corner'), join, limit, h('div', { class: 'pl-order' }, ...this.orderParts()));
  }
  private capJoinParts(i: number): { cap: HTMLElement; join: HTMLElement; limit: HTMLElement | null } {
    const seg = <T extends string>(opts: [T, IconName, string][], get: () => T, set: (v: T) => void) => h('div', { class: 'seg pl-seg' }, ...opts.map(([v, ic, t]) => {
      const b = h('button', { class: `icon-btn small${get() === v ? ' active' : ''}`, title: t }, svgIcon(ICONS[ic], 20));
      b.onclick = () => { set(v); this.schedule(); };
      return b;
    }));
    const cap = seg<CanvasLineCap>([['butt', 'capButt', 'Butt cap'], ['round', 'capRound', 'Round cap'], ['square', 'capSquare', 'Projecting cap']], () => this.strokeGet(i, 'cap'), (v) => this.strokeSet(i, { cap: v }, 'Cap'));
    const join = seg<CanvasLineJoin>([['miter', 'joinMiter', 'Miter corner'], ['round', 'joinRound', 'Round corner'], ['bevel', 'joinBevel', 'Bevel corner']], () => this.strokeGet(i, 'join'), (v) => this.strokeSet(i, { join: v }, 'Corner'));
    const limit = this.strokeGet(i, 'join') === 'miter' ? this.num('', () => this.strokeGet(i, 'miter'), (v, f) => this.strokeSet(i, { miter: Math.max(1, v) }, f ? 'Miter limit' : false), { min: 1, step: 0.5, title: 'Miter limit: how long a sharp corner may get before it is cut off', reset: 4, width: 52 }) : null;
    return { cap, join, limit };
  }
  /** Under a stroke's ▸: its own display, order, caps and corners, blur (its width is on its row). */
  private strokeSettings(i: number): HTMLElement {
    const ed = this.ed;
    const display = this.select('', [['center', 'Center'], ['inside', 'Inside'], ['outside', 'Outside']], () => this.strokeGet(i, 'align'), (v) => this.strokeSet(i, { align: v }, 'Stroke display'), false);
    const order = this.select('', [['above', 'Above the fill'], ['under', 'Under the fill']], () => (this.strokeGet(i, 'under') ? 'under' : 'above'), (v) => this.strokeSet(i, { under: v === 'under' }, 'Stroke order'), false);
    // Blur: this stroke's own Gaussian Blur effect (made, changed or taken away here).
    const blurNow = () => this.fxList('stroke', i).find((f) => f.kind === 'blur')?.radius ?? 0;
    const blur = this.num('', blurNow, (v, f) => this.editFx('stroke', i, (l) => {
      const r = Math.max(0, v), k = l.findIndex((x) => x.kind === 'blur');
      if (r <= 0) return l.filter((x) => x.kind !== 'blur');
      if (k >= 0) { l[k] = { ...l[k], radius: r, on: true }; return l; }
      return [...l, { ...defaultPaintFx('blur', `fx${Date.now().toString(36)}`), radius: r }];
    }, f ? 'Stroke blur' : false), { min: 0, step: 0.5, suffix: 'px', title: 'Blur this stroke only', width: 84, reset: 0 });
    void ed;
    const cj = this.capJoinParts(i);
    const wide = (el: HTMLElement) => { el.classList.add('pl-wide'); return el; };
    return h('div', { class: 'pl-sset' },
      h('div', { class: 'pl-sgrid' },
        h('span', { class: 'pl-lab' }, 'Display'), wide(display),
        h('span', { class: 'pl-lab' }, 'Cap'), wide(cj.cap), h('span', { class: 'pl-lab' }, 'Corner'), wide(cj.join),
        // Order sits right under the corners: six buttons for the main stroke, above / under the fill for the others.
        ...(i < 0 ? this.orderParts().map((el, k) => (k ? wide(el) : el)) : [h('span', { class: 'pl-lab', title: 'Above or under the fill' }, 'Order'), wide(order)]),
        h('span', { class: 'pl-lab' }, 'Blur'), blur,
        ...(cj.limit ? [h('span', { class: 'pl-lab', title: 'Miter limit' }, 'Limit'), cj.limit] : [])));
  }

  /** Which paint rows have their effects open (kept while the panel rebuilds). */
  private fxOpen = new Set<string>(['stroke:-1']);
  /** The effects of paint `i` (−1: the main one) of the first target. */
  private fxList(which: 'fill' | 'stroke', i: number): PaintFx[] {
    const st = activeStyle(this.ed);
    return (i < 0 ? st[which === 'fill' ? 'fillFx' : 'strokeFx'] : ((st[which === 'fill' ? 'fills' : 'strokes'] ?? []) as StrokePaint[])[i]?.fx) ?? [];
  }
  /** Change the effects of paint `i` (−1: the main one) on every target. */
  private editFx(which: 'fill' | 'stroke', i: number, fn: (l: PaintFx[]) => PaintFx[], label: string | false) {
    if (i < 0) { const k = which === 'fill' ? 'fillFx' : 'strokeFx'; this.editStyles((st) => { const out = fn(JSON.parse(JSON.stringify(st[k] ?? [])) as PaintFx[]); return { [k]: out.length ? out : undefined } as Partial<Style>; }, label); return; }
    this.editPaints(which, (l) => { if (l[i]) { const out = fn(l[i].fx ?? []); l[i] = { ...l[i], fx: out.length ? out : undefined }; } return l; }, label);
  }
  /** One effect under its paint: its name, its settings, on / off and remove. */
  private fxRow(which: 'fill' | 'stroke', i: number, f: PaintFx): HTMLElement {
    const cur = () => this.fxList(which, i).find((x) => x.id === f.id) ?? f;
    const put = (patch: Partial<PaintFx>, fin: boolean) => this.editFx(which, i, (l) => l.map((x) => (x.id === f.id ? { ...x, ...patch } : x)), fin ? paintFxName(f.kind) : false);
    const num = (label: string, k: keyof PaintFx, o: { min?: number; max?: number; step?: number; suffix?: string; title: string; def: number; integer?: boolean }) =>
      this.num(label, () => (cur()[k] as number | undefined) ?? o.def, (v, fin) => put({ [k]: o.min !== undefined ? Math.max(o.min, o.max !== undefined ? Math.min(o.max, v) : v) : v } as Partial<PaintFx>, fin), { min: o.min, max: o.max, step: o.step ?? 1, suffix: o.suffix ?? '', title: o.title, width: 74, reset: o.def, integer: o.integer });
    const toggle = (k: 'smooth' | 'vertical', icon: IconName, title: string) => h('button', { class: `icon-btn small${cur()[k] ? ' active' : ''}`, title, onclick: () => { put({ [k]: !cur()[k] } as Partial<PaintFx>, true); this.schedule(); } }, svgIcon(ICONS[icon], 12));
    const fields: (HTMLElement | null)[] = f.kind === 'offset' ? [num('', 'distance', { suffix: 'px', title: 'Offset: how far out (negative: in)', def: 6 })]
      : f.kind === 'transform' ? [num('X', 'dx', { suffix: 'px', title: 'Move across', def: 0 }), num('Y', 'dy', { suffix: 'px', title: 'Move down', def: 0 }), num('', 'scale', { min: 1, suffix: '%', title: 'Scale', def: 100 }), num('', 'rotate', { suffix: '°', title: 'Rotate', def: 0 })]
      : f.kind === 'roughen' ? [num('', 'amp', { min: 0, suffix: 'px', step: 0.5, title: 'How far the outline wanders', def: 3 }), num('', 'seg', { min: 1, suffix: 'px', title: 'Segment length', def: 6 }), num('#', 'seed', { min: 0, title: 'Seed', def: 1, integer: true })]
      : f.kind === 'bend' ? [num('', 'amount', { min: -100, max: 100, suffix: '%', title: 'Bend', def: 30 }), h('button', { class: `icon-btn small${f.vertical ? ' active' : ''}`, title: 'Bend up and down instead of sideways', onclick: () => { put({ vertical: !cur().vertical }, true); this.schedule(); } }, svgIcon(ICONS.flipV, 12))]
      : f.kind === 'pucker' ? [num('', 'amount', { min: -200, max: 200, suffix: '%', title: 'Pucker (minus) or Bloat (plus)', def: 30 })]
      : f.kind === 'zigzag' ? [num('', 'size', { suffix: 'px', step: 0.5, title: 'Zig zag size', def: 6 }), num('', 'ridges', { min: 0, max: 100, title: 'Ridges per segment', def: 4, integer: true }), toggle('smooth', 'pathEffects', 'Smooth waves instead of points')]
      : f.kind === 'twist' ? [num('', 'angle', { min: -3600, max: 3600, suffix: '°', title: 'Twist angle', def: 45 })]
      : f.kind === 'tweak' ? [num('H', 'h', { min: 0, max: 100, suffix: '%', step: 0.5, title: 'Horizontal shake (% of the width)', def: 5 }), num('V', 'v', { min: 0, max: 100, suffix: '%', step: 0.5, title: 'Vertical shake (% of the height)', def: 5 }), num('#', 'seed', { min: 0, title: 'Seed', def: 1, integer: true })]
      : f.kind === 'roundCorners' ? [num('', 'radius', { min: 0, step: 0.5, suffix: 'px', title: 'Corner radius', def: 10 })]
      : f.kind === 'warp' ? [this.select<WarpStyle>('', WARP_STYLES, () => cur().style ?? 'arc', (v) => { put({ style: v }, true); this.schedule(); }, false), num('', 'amount', { min: -100, max: 100, suffix: '%', title: 'Bend', def: 50 }), num('H', 'dh', { min: -100, max: 100, suffix: '%', title: 'Horizontal distortion', def: 0 }), num('V', 'dv', { min: -100, max: 100, suffix: '%', title: 'Vertical distortion', def: 0 }), toggle('vertical', 'flipV', 'Warp vertically')]
      : f.kind === 'shadow' || f.kind === 'glow' ? [
        ...(f.kind === 'shadow' ? [num('X', 'dx', { suffix: 'px', title: 'Shadow offset across', def: 6 }), num('Y', 'dy', { suffix: 'px', title: 'Shadow offset down', def: 6 })] : []),
        num('', 'radius', { min: 0, step: 0.5, suffix: 'px', title: 'Blur', def: f.kind === 'shadow' ? 6 : 10 }),
        this.color({ label: f.kind === 'shadow' ? 'Shadow color' : 'Glow color', modes: ['color'], allowNone: false, ed: this.ed,
          get: () => ({ type: 'solid', color: cur().color ?? '#000000', alpha: cur().alpha ?? 1 }),
          set: (p, fin) => { if (p.type === 'solid') put({ color: p.color, alpha: p.alpha }, fin); } }, { cls: 'pl-ci' })]
      : [num('', 'radius', { min: 0, step: 0.5, suffix: 'px', title: 'Blur radius', def: 4 })];
    const eye = h('button', { class: 'icon-btn small', title: f.on ? 'Turn this effect off' : 'Turn this effect on' }, svgIcon(ICONS[f.on ? 'eye' : 'eyeOff'], 12));
    eye.onclick = () => { put({ on: !cur().on }, true); this.schedule(); };
    const rm = h('button', { class: 'icon-btn small', title: 'Remove this effect' }, svgIcon(ICONS.minus, 12));
    rm.onclick = () => { this.editFx(which, i, (l) => l.filter((x) => x.id !== f.id), `Remove ${paintFxName(f.kind)}`); this.schedule(); };
    return h('div', { class: `pl-fxrow${f.on ? '' : ' off'}` }, h('i', { class: 'fx-badge', title: 'An effect (not a paint)' }, 'fx'), h('span', { class: 'pl-fxname', title: PAINT_FX.find((x) => x[0] === f.kind)?.[2] ?? '' }, paintFxName(f.kind)), h('div', { class: 'pl-fxfields' }, ...fields), eye, rm);
  }

  /** Change the extra fills / strokes of every selected object (or of the style for new objects). */
  private editPaints(which: 'fill' | 'stroke', fn: (list: StrokePaint[], st: Style) => StrokePaint[], label: string | false) {
    const key = which === 'fill' ? 'fills' : 'strokes';
    this.editStyles((st) => { const out = fn(JSON.parse(JSON.stringify(st[key] ?? [])) as StrokePaint[], st); return { [key]: out.length ? out : undefined } as Partial<Style>; }, label);
  }
  /**
   * Edit the whole paint stack of each target, main paint included: `fn` gets [main, ...extras] (bottom to top) and
   * returns it changed; the bottom entry becomes the main paint (shown even if it was hidden).
   */
  private reorderPaints(which: 'fill' | 'stroke', fn: (stack: StrokePaint[]) => StrokePaint[], label: string) {
    // The rows move: the gradient tool goes back to the main paint.
    if (this.ed.paintTarget === which) this.ed.paintIndex = -1;
    const key = which === 'fill' ? 'fills' : 'strokes';
    const fxKey = which === 'fill' ? 'fillFx' : 'strokeFx';
    this.editStyles((st) => {
      // Each paint keeps its own effects wherever it goes (the main one's are kept beside the style's main paint), and
      // a stroke its own width, display, caps, corners and order: the main stroke's are the style's own fields.
      const base: StrokePaint = which === 'stroke' ? { paint: st.stroke, width: st.strokeWidth, align: st.strokeAlign ?? 'center', cap: st.lineCap, join: st.lineJoin, miter: st.miterLimit, under: strokeUnder(st.paintOrder) } : { paint: st.fill };
      const main0: StrokePaint = { ...base, fx: st[fxKey] };
      const stack = fn([main0, ...(JSON.parse(JSON.stringify(st[key] ?? [])) as StrokePaint[])]);
      const main = stack[0] ?? { paint: { type: 'none' as const } };
      let rest = stack.slice(1);
      const out: Partial<Style> = { [which]: JSON.parse(JSON.stringify(main.paint)), [fxKey]: main.fx?.length ? JSON.parse(JSON.stringify(main.fx)) : undefined } as Partial<Style>;
      if (which === 'stroke') {
        const KS = ['width', 'align', 'cap', 'join', 'miter', 'under'] as const;
        if (main !== main0) {
          // A new main stroke: its settings become the style's; the others keep what they showed (the old main's
          // settings were what they inherited).
          const own = (k: typeof KS[number]) => (main[k] ?? base[k]) as never;
          Object.assign(out, { strokeWidth: own('width'), strokeAlign: own('align') === 'center' ? undefined : own('align'), lineCap: own('cap'), lineJoin: own('join'), miterLimit: own('miter'), paintOrder: withStrokeUnder(st.paintOrder, own('under')) });
          rest = rest.map((x) => { const y = { ...x }; for (const k of KS) if (y[k] === undefined) (y as Record<string, unknown>)[k] = base[k]; return y; });
        }
        // An extra stroke that was the main one carries its settings explicitly; trim the ones equal to the new base.
        const nb = { width: out.strokeWidth ?? base.width, align: (out.strokeAlign ?? (main !== main0 ? 'center' : base.align)), cap: out.lineCap ?? base.cap, join: out.lineJoin ?? base.join, miter: out.miterLimit ?? base.miter, under: main !== main0 ? strokeUnder(out.paintOrder) : base.under } as StrokePaint;
        // Every extra stroke keeps its settings explicitly (none inherit from the main one, so none change with it).
        rest = rest.map((x) => { const y = { ...x }; for (const k of KS) if (y[k] === undefined) (y as Record<string, unknown>)[k] = nb[k]; delete (y as { main?: unknown }).main; return y; });
      }
      (out as Record<string, unknown>)[key] = rest.length ? rest : undefined;
      return out;
    }, label);
  }
  /**
   * Duplicate paint `i` (−1: the main one): the copy goes right above it, or at row gap `gap` (rows top first: 0 = above
   * the top row … n = under the bottom row, where it becomes the main paint).
   */
  private duplicatePaint(which: 'fill' | 'stroke', i: number, gap: number | null) {
    const a = i + 1; // stack index (bottom first)
    this.reorderPaints(which, (stack) => {
      const n = stack.length, copy = JSON.parse(JSON.stringify(stack[a])) as StrokePaint;
      if (a === 0) delete copy.hidden;
      // The main stroke's settings come from the style: a copy of it keeps them explicitly.
      const at = gap === null ? a + 1 : n - gap;
      stack.splice(at, 0, copy);
      if (at === 0) delete stack[0].hidden;
      return stack;
    }, `Duplicate ${which}`);
    this.schedule();
  }
  private editStyles(patch: (st: Style) => Partial<Style>, label: string | false) {
    const ed = this.ed, ids = styleTargets(ed);
    if (!ids.length) { const p = patch(ed.currentStyle); ed.currentStyle = { ...ed.currentStyle, ...p }; ed.currentBoxes = { ...ed.currentBoxes, ...('fill' in p || 'fills' in p ? { fill: DEFAULT_FIT_BOX } : {}), ...('stroke' in p || 'strokes' in p ? { stroke: DEFAULT_FIT_BOX } : {}) }; ed.store.emit('change'); ed.hooks.toolOptionsChanged?.(); return; }
    for (const id of ids) ed.store.update(id, { style: patch(ed.store.get(id)!.style) } as Partial<VNode>, true);
    ed.store.emit('change');
    if (label) ed.store.commit(label);
  }
  /**
   * Drag a paint row by its grip: a line shows where it lands; let go to move it there. With Alt held (at any time
   * during the drag) a copy drops there instead and the original stays; Alt+click puts a copy right above it.
   */
  private dragPaint(e: PointerEvent, row: HTMLElement, list: HTMLElement, which: 'fill' | 'stroke') {
    if (e.button !== 0) return;
    e.preventDefault();
    const rows = [...list.querySelectorAll<HTMLElement>(':scope > .pl-row')];
    const from = rows.indexOf(row), i = Number(row.dataset.k) - 1;
    let copy = e.altKey, gap = -1, moved = false;
    const x0 = e.clientX, y0 = e.clientY;
    if (rows.length < 2 && !copy) return;
    const line = h('div', { class: 'pl-drop' });
    list.append(line);
    line.style.display = 'none';
    const look = () => { row.classList.toggle('lifted', !copy); row.classList.toggle('copying', copy); document.body.classList.toggle('pl-copy-cursor', copy); };
    look();
    const mv = (ev: PointerEvent) => {
      if (ev.altKey !== copy) { copy = ev.altKey; look(); }
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      // The gap nearest the pointer (0 = above the first row … n = below the last).
      gap = rows.length;
      for (let k = 0; k < rows.length; k++) { const r = rows[k].getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { gap = k; break; } }
      const ref = gap < rows.length ? rows[gap] : rows[rows.length - 1];
      const lr = list.getBoundingClientRect(), rr = ref.getBoundingClientRect();
      line.style.display = '';
      line.style.top = `${(gap < rows.length ? rr.top : rr.bottom) - lr.top + list.scrollTop - 1}px`;
      // Near the list's edges it scrolls.
      if (ev.clientY < lr.top + 12) list.scrollTop -= 8; else if (ev.clientY > lr.bottom - 12) list.scrollTop += 8;
    };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Alt' && ev.altKey !== copy) { copy = ev.altKey; look(); } };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key, true); window.removeEventListener('keyup', key, true);
      copy = ev.altKey;
      line.remove(); row.classList.remove('lifted', 'copying'); document.body.classList.remove('pl-copy-cursor');
      if (copy) { this.duplicatePaint(which, i, moved && gap >= 0 ? gap : null); return; }
      if (!moved || gap < 0) return;
      const to = gap > from ? gap - 1 : gap;
      if (to === from) return;
      // Rows are top first; the stack is bottom first.
      const n = rows.length, a = n - 1 - from, b = n - 1 - to;
      this.reorderPaints(which, (st) => { const [x] = st.splice(a, 1); st.splice(b, 0, x); if (st[0]) delete st[0].hidden; return st; }, `Reorder ${which}s`);
      this.schedule();
    };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key, true); window.addEventListener('keyup', key, true);
  }

  /** Fill, stroke, opacity (a group's own: it fades as a whole) and, for rectangles, the corner radii. */
  private appearanceSection(rect: RectNode | null, clone: CloneNode | null = null) {
    const ed = this.ed;
    const fill = this.paintRow('fill'), stroke = this.paintRow('stroke'), blur = this.blurPair();
    const opacity = this.slider('Opacity', () => Math.round(getOpacity(ed) * 100), (v, f) => setOpacity(ed, v / 100, f ? 'Opacity' : false), 0, 100, 1, '%', { integer: true, prop: 'opacity', title: 'Opacity of the selected objects (a group fades as a whole)' });
    // A clone: a toggle beside each property, to exclude it from the replication (the clone keeps its own value).
    const op = clone ? this.cloneToggle(clone, 'opacity', h('div', { class: 'row' }, opacity)) : opacity;
    if (clone) {
      this.cloneToggle(clone, 'fill', fill, fill.querySelector<HTMLElement>('.pl-head')!);
      this.cloneToggle(clone, 'stroke', stroke, stroke.querySelector<HTMLElement>('.pl-head')!);
      this.cloneToggle(clone, 'blur', blur);
    }
    this.sub('Appearance',
      fill,
      stroke,
      blur,
      op,
      ...(rect ? this.cornerRows(rect) : []),
      rect || clone ? null : this.hint('Corners of paths and shapes: select them on the canvas, double-click one for the Corners window.'),
    );
  }

  /**
   * The clone toggle beside one property (components/clonetoggle.ts): `host` is the property's row, `slot` where the
   * button goes (the row itself unless given). Kept in step after undo or an edit that made the property the clone's own.
   */
  private cloneToggle(c: CloneNode, prop: CloneProp, host: HTMLElement, slot?: HTMLElement): HTMLElement {
    const label = CLONE_PROPS.find((d) => d.key === prop)!.label.toLowerCase();
    const o = { store: this.ed.store, id: c.id, prop, onChange: (own: boolean) => { this.commit(own ? `Clone: own ${label}` : `Clone: replicate ${label}`); this.ed.requestRender(); this.schedule(); } };
    const t = withCloneToggle(host, o, slot);
    this.bindings.push({ el: document.createElement('input'), get: () => '', sync: () => t.sync() });
    return host;
  }

  /** A clone (Inkscape's Alt+D): its original, the properties it keeps for itself, and the clone commands. */
  private cloneSection(c: CloneNode) {
    const s = this.ed.store, o = s.get(c.ref);
    const own = c.own ?? [];
    const names = CLONE_PROPS.filter((d) => own.includes(d.key)).map((d) => d.label.toLowerCase());
    this.sub('Clone',
      this.hint(o ? `Replicates “${o.name}”. ${names.length ? `Keeps its own ${names.join(', ')}.` : 'Every property follows the original.'} Use the toggle beside a property in Appearance to exclude it from the replication (editing a property here does it for you).` : 'Its original is gone.'),
      this.row(
        this.btn('Select Original', () => selectOriginal(s), '', 'Select the object this clone replicates (Shift+D)'),
        this.btn('Unlink Clone', () => unlinkSelection(s), '', 'Make it a plain copy, keeping how it looks (Alt+Shift+D)')),
      this.row(
        this.btn('Own all', () => { setAllCloneOwn(s, c.id, true); this.commit('Clone: own all properties'); this.schedule(); }, '', 'Exclude every property from the replication'),
        this.btn('Replicate all', () => { setAllCloneOwn(s, c.id, false); this.commit('Clone: replicate all properties'); this.schedule(); }, '', 'Follow the original for every property again')),
    );
  }

  /** Blur as an X / Y pair (Inkscape's directional blur), linked by default: one value blurs both ways. */
  private blurPair(): HTMLElement {
    const ed = this.ed, st = () => activeStyle(ed);
    const pb = new PairBox({
      labels: ['Blur X', 'Y'], title: 'Blur', min: 0, step: 0.5, suffix: 'px', cls: 'blur-pairbox',
      get: [() => st().blur, () => st().blurY ?? st().blur],
      linked: () => st().blurY === undefined,
      setLinked: (v) => setStyle(ed, v ? { blurY: undefined } : { blurY: st().blur }, 'Blur'),
      set: (a, b, f) => setStyle(ed, st().blurY === undefined ? { blur: Math.max(0, a) } : { blur: Math.max(0, a), blurY: Math.max(0, b) }, f ? 'Blur' : false),
    });
    this.bindings.push({ el: pb.a.input, get: () => '', sync: () => pb.sync() });
    return h('div', { class: 'row' }, pb.el);
  }

  /** Corner radius: one box for all corners and one per corner beside it, then the corner styles. */
  private cornerRows(n: RectNode): HTMLElement[] {
    const s = this.ed.store, cur = () => s.get<RectNode>(n.id)!;
    const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'], rot = [0, 90, 180, 270];
    const keys = ['radiusTL', 'radiusTR', 'radiusBR', 'radiusBL'] as const;
    const put = (r: RectNode['radius'], f: boolean) => { s.update(n.id, { radius: r } as Partial<VNode>); if (f) this.commit('Corner radius'); };
    const one = (i: number) => this.num('', () => cur().radius[i], (v, f) => { const r = [...cur().radius] as RectNode['radius']; r[i] = Math.max(0, v); put(r, f); }, { min: 0, title: `${names[i]} corner radius`, icon: 'cornerTL', iconRotate: rot[i], prop: keys[i] });
    const all = this.num('', () => { const r = cur().radius; return r.every((x) => x === r[0]) ? r[0] : Math.max(...r); }, (v, f) => { const x = Math.max(0, v); put([x, x, x, x], f); }, { min: 0, title: 'Corner radius (all corners)', icon: 'roundrect', prop: 'radius' });
    return [
      h('div', { class: 'plabel' }, 'Corner radius'),
      h('div', { class: 'corner-radii' }, all, h('div', { class: 'corner-four' }, one(0), one(1), one(3), one(2))),
      this.cornerStyleSelect(() => { const c = [0, 1, 2, 3].map((i) => rectCorner(cur(), i)); return c.every((x) => x === c[0]) ? c[0] : 'mixed'; }, (v) => { s.update(n.id, { cornerStyle: v, cornerStyles: undefined } as Partial<VNode>); this.commit('Corner style'); this.schedule(); }),
      this.cornerButtons(n),
    ];
  }

  private documentPanel() {
    const s = this.ed.store, d = () => s.doc;
    const name = h('input', { type: 'text', value: d().name });
    name.addEventListener('keydown', (e) => e.stopPropagation());
    name.addEventListener('change', () => { s.doc.name = name.value.trim() || 'Untitled'; s.emit('change'); this.commit('Rename document'); });
    this.bindings.push({ el: name, get: () => d().name });
    const bg = this.color(colorHost('Background', () => d().background, (color, alpha, f) => { s.doc.background = { color, alpha }; s.emit('change'); if (f) this.commit('Background'); }, { ed: this.ed }));
    const presets: [string, number, number][] = [['Icon 64', 64, 64], ['Icon 128', 128, 128], ['Icon 256', 256, 256], ['Icon 512', 512, 512], ['Atlas 1024', 1024, 1024], ['HUD 1920×1080', 1920, 1080]];
    const preset = h('select', {}, h('option', { value: '' }, 'Preset…'), ...presets.map(([n, w, hh]) => h('option', { value: `${w}x${hh}` }, n)));
    preset.addEventListener('change', () => { const [w, hh] = preset.value.split('x').map(Number); if (w) { s.doc.width = w; s.doc.height = hh; s.emit('change'); this.commit('Artboard size'); } });
    this.sub('Document',
      h('div', { class: 'field wide' }, h('label', {}, 'Name'), name),
      this.row(
        this.num('W', () => d().width, (v, f) => { s.doc.width = Math.max(1, Math.round(v)); s.emit('change'); if (f) this.commit('Artboard size'); }, { min: 1, integer: true }),
        this.num('H', () => d().height, (v, f) => { s.doc.height = Math.max(1, Math.round(v)); s.emit('change'); if (f) this.commit('Artboard size'); }, { min: 1, integer: true }),
      ),
      h('div', { class: 'field wide' }, h('label', {}, 'Size'), preset),
      this.row(h('span', { class: 'row-label' }, 'Background'), bg),
      this.row(h('span', { class: 'row-label', title: 'This document’s own transparency checks (Preferences › Interface › Checkerboard sets them for every document)' }, 'Checks'), h('div', { class: 'ci-two' }, ...[0, 1].map((i) => this.color(colorHost(`Checkerboard ${i ? 'B' : 'A'}`, () => ({ color: pageChecks(d())[i], alpha: 1 }), (color, _a, f) => { const v = [...pageChecks(d())] as [string, string]; v[i] = color; s.doc.checker = v; s.emit('change'); if (f) this.commit('Checkerboard'); }, { ed: this.ed }), { noOpacity: true }))),
        d().checker ? this.btn('Reset', () => { delete s.doc.checker; s.emit('change'); this.commit('Checkerboard'); this.schedule(); }, 'small', 'Use the checkerboard from Preferences') : null),
      d().guides.length ? this.row(this.btn(`Clear ${d().guides.length} guide${d().guides.length > 1 ? 's' : ''}`, () => { s.doc.guides = []; s.emit('change'); this.commit('Clear guides'); this.schedule(); })) : this.hint('Drag from the rulers to add guides.'),
    );
    // New objects take only these two colors (blur, effects and opacity are set on objects once they exist), and the
    // stroke width too when the preference says so.
    const keep = this.ed.keepStrokeWidth;
    const paint = (which: 'fill' | 'stroke', label: string) => this.row(h('span', { class: 'row-label' }, label), this.color(editorPaintHost(this.ed, which), { cls: 'new-paint' }));
    this.sub('New objects', paint('fill', 'Fill'), paint('stroke', 'Stroke'),
      keep ? this.row(h('span', { class: 'row-label' }, 'Width'), this.num('', () => this.ed.currentStyle.strokeWidth, (v) => setStyle(this.ed, { strokeWidth: Math.max(0, v) }, false), { icon: 'stroke', min: 0, step: 0.5, suffix: 'px', title: 'Stroke width of new objects' })) : null,
      this.hint(keep ? 'New objects take only these colors and this stroke width. Select an object to give it blur, opacity or effects.'
        : 'New objects take only these colors. Select an object to give it a stroke width, blur, opacity or effects.'));
  }
}

/** The main stroke's own settings, as an extra stroke would carry them. */
function strokeOwn(st: Style): Pick<StrokePaint, 'width' | 'align' | 'cap' | 'join' | 'miter' | 'under'> {
  return { width: st.strokeWidth, align: st.strokeAlign ?? 'center', cap: st.lineCap, join: st.lineJoin, miter: st.miterLimit, under: st.paintOrder === 'stroke' };
}
