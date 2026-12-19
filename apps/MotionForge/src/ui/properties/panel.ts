import { checksSettings, compGridSettings } from '../canvas-settings';
import { ControlBar } from '../control-bar';
import { setValue } from '../../anim/keyframes';
import { setTime } from '../../anim/playback';
import { runCmd } from '../../app/commands';
import { ancestorsOf, descendantsOf } from '@forge/motion/core/groups';
import { commit } from '../../core/history';
import { centerAnchor, setTool } from '../../core/layer-ops';
import { isAnimated } from '@forge/motion/core/model/interp';
import { MOD_DEFS, evalProp } from '@forge/motion/core/model/motion';
import { Assets, P } from '@forge/motion/core/model/project';
import { BOX_SHAPES, roundable } from '@forge/motion/core/geometry/live-shapes';
import { ARC_TYPES, BLENDS, IMAGE_ADJUST, IMAGE_CROP, KIND_PROPS, PD, SHAPE_KINDS, TEXT_ANIM, TRANSFORM, layerPropNames } from '@forge/motion/core/model/schema';
import { FX_SPECS } from '@forge/drawing/paint/imagefx';
import { clamp, $, deep, fmtNum, h, store } from '@forge/motion/core/util';
import { SYSTEM_UI, FontList } from '../../io/fonts';
import { fontField } from '../components/font-field';
import { Importer } from '../../io/importer';
import { soundSpan } from '../../audio/sound';
import { ARROW_TYPES, arrowType } from '@forge/motion/render/draw';
import { BEZ_LEN, WARP_TYPES } from '@forge/motion/render/warp';
import { EPS, S, frames, layerById, selLayer, selLayers } from '../../state/app-state';
import { Prefs, savePrefs } from '../../state/prefs';
import { bakeWarp } from '../../tools/bake-warp';
import { enterNodeEdit } from '../../tools/node-editor';
import { Pick } from '../../tools/pick';
import { TextEdit, richOptions } from '../../tools/text-edit';
import { setLayerText } from '@forge/motion/core/text';
import { RichText } from '@forge/controls/richtext';
import { LetterStyle } from '../text-style';
import { textToShapesDialog } from '../../tools/text-shapes';
import { ColorPop } from '../components/color-popup';
import { draggingStop } from '../components/gradient-stops';
import { paintFxRows, pathFxSection } from './vf-effects';
import { paintEditor } from './paint-editor';
import { animateWhole, followPath, followTarget, pathCandidates, stopFollowing } from '../../anim/follow-path';
import { ownTrims, trimProps, addPaint, extras, movePaint, paintProp, parseDash, removePaint, widthProp } from '@forge/motion/core/model/paints';
import { dd } from '../components/dropdown-field';
import { FACES, faceAngles } from '../../model3d/orient';
import { ModelGizmo, faceNow, glideTo } from '../../model3d/gizmo';
import { secMotionBlur } from './section-motion-blur';
import { linkMenu, secLinks } from './section-links';
import { Menu } from '../components/menu';
import { numInput, numScrubbing } from '../components/number-input';
import { makeScrub } from '../components/scrub';
import { toast } from '../components/toast';
import { compSettingsDialog } from '../dialogs/composition';
import { LAYER_ICON, icon } from '../icons';
import { pickAssetFor } from './asset-pickers';
import { secCorners } from './corners';
import { addHelper } from './section-helpers';
import { KdPaint, MIXED, keyState, normFor, normOn, setKeyState, sig } from './state';
import { applyTextPreset, importPathDialog } from './text-presets';
import { Timeline } from '../timeline/timeline';
import { applyOrder, foldSection, openSection } from '../sortsections';
import { sectionTabs } from '@forge/controls/filterbar';
import { UI } from '../ui';
import { View } from '../../view/viewport';
import { KINDS } from '../../io/files';
import { importFiles } from '../../app/import-files';
import { dragBlock } from './drag-block';


/** Properties with a natural default to go back to (a shape's own measurements and 0 have none, as in VectorForge). */
const NO_RESET = new Set(Object.values(KIND_PROPS).flat().concat('size', 'fontSize', 'modelSize', 'strokeWidth'));
const resettable = (n: string) => PD[n].def !== 0 && !NO_RESET.has(n) && !/^strokeWidth/.test(n);
const CORNER_HINT = 'Drag a ○ corner widget to round every corner. Click one to pick it (Shift adds), Ctrl+click changes its style, double-click opens the Corners window.';
/** Properties' filter tabs: which tab each section (by id) belongs to. */
const TABS = [
  { k: 'motion', label: 'Motion', icon: 'transform', title: 'Show only Transform, warp and motion' },
  { k: 'layer', label: 'Layer', icon: 'layers', title: 'Show only the layer and its links' },
  { k: 'object', label: 'Contents', icon: 'star', title: 'Show only what the layer holds: shape, path, text, image, 3D model, particles' },
  { k: 'look', label: 'Appearance', icon: 'color', title: 'Show only fills, strokes, effects and motion blur' },
  { k: 'comp', label: 'Composition', icon: 'docSetup', title: 'Show only the composition' },
  { k: 'grid', label: 'Grid', icon: 'grid', title: 'Show only the grid and checkerboard' },
];
const TAB_OF: Record<string, string> = { transform: 'motion', warp: 'motion', motionpath: 'motion', helpers: 'motion', layer: 'layer', links: 'layer', stroke: 'look', effects: 'look', mblur: 'look', comp: 'comp', compgrid: 'grid', compchecks: 'grid' };
const tabOf = (id: string) => TAB_OF[id] ?? (/^fill/.test(id) ? 'look' : 'object');
/** What the main sections are for (the ? in their header). */
const HELP: Record<string, string> = {
  sound: 'A sound effect that plays with the animation and goes into MP4, MOV, MKV and WebM exports. Its Volume and Pan take keyframes.',
  transform: 'Where the layer is, its size, turn and opacity over time. Click a ◆ to keyframe a value at the playhead.',
  layer: 'The layer’s name, blend mode, parent and mask (matte).',
  stroke: 'The layer’s strokes: color, width, dashes and trim, each with its own keyframes.',
  effects: 'Effects drawn on the layer, top to bottom: blur, glow, shadow and more.',
  mblur: 'Blurs moving layers along their motion, like a camera shutter.',
  comp: 'The composition’s size, frame rate and length.',
  compgrid: 'The grid: what kind, how far apart its lines are and whether things snap to it.',
  compchecks: 'The pattern that shows where the composition is transparent.',
};
/** Opens the Properties panel where it lives (set by app/panels.ts). */
export const propsPanel = { open: () => {} };
export const Props = {
  updaters: [], pane: null,
  // filled in by the section modules (setup functions called from main.ts)
  alignBar: null as any, colorRow: null as any, anyRow: null as any, secEffects: null as any, fieldDDDeep: null as any, secHelpers: null as any, secParticles: null as any,
  build() {
    // A dropdown being stepped with the wheel or the arrows keeps the focus through the rebuild its change causes
    // (the same box in the new panel takes it), so the next step changes it again instead of scrolling the panel.
    const old = $('#pane-props'), act = document.activeElement as HTMLElement | null;
    const focusAt = old && act && act.classList.contains('dd-in') && old.contains(act) ? [...old.querySelectorAll('.dd-in')].indexOf(act) : -1;
    try { this.buildPane(); } finally { if (focusAt >= 0) (this.pane.querySelectorAll('.dd-in')[focusAt] as HTMLInputElement | undefined)?.focus({ preventScroll: true }); }
  },
  buildPane() {
    ControlBar.refresh();
    const pane = this.pane = $('#pane-props'); pane.innerHTML = ''; this.updaters = [];
    const L0 = selLayer(); if (!L0) { pane.append(this.emptyState()); this.tabs('none'); return; }
    const Ls = [L0, ...selLayers().filter(l => l !== L0)], multi = Ls.length > 1, all = f => Ls.every(f);
    if (multi) pane.append(h('div', { class: 'multihead' }, h('b', null, `${Ls.length} layers selected`), h('span', { class: 'unit' }, ' — edits apply to all · ', h('span', { class: 'mixdot' }, '≠'), ' marks values that differ')));
    if (all(l => l.type === 'sound')) { pane.append(this.secSound(Ls)); applyOrder(pane, 'props'); this.tabs('sound'); this.update(); this.markCur(); return; }
    pane.append(this.alignBar(Ls));
    pane.append(this.secLayer(Ls));
    const units = dd([['norm', '0 – 1'], ['px', 'Pixels']], Prefs.units === 'px' ? 'px' : 'norm', v => { Prefs.units = v; savePrefs(); Props.build(); Timeline.build(); }, { title: 'Show position, anchor, scale and opacity as 0–1 values (like DaVinci Resolve) or as pixels / percent', style: 'height:19px;font-size:11px;width:68px;flex:none;min-width:0' });
    units.onclick = e => e.stopPropagation();
    const models = all(l => l.type === 'model');
    // A 3D model turns on all three axes: its Rotation is Z.
    const transform = TRANSFORM.flatMap(n => models && n === 'rotation' ? [this.row(Ls, 'rotX'), this.row(Ls, 'rotY'), this.row(Ls, 'rotation', 'Rotation Z')] : [this.row(Ls, n)]);
    pane.append(this.section('Transform', 'transform', transform, h('span', { class: 'act' }, units, h('button', { class: 'btn sm', title: 'Move the anchor to the center of the layer', onclick: e => { e.stopPropagation(); Ls.forEach(centerAnchor); commit('Center anchor'); UI.live(); } }, 'Center'))));
    if (!multi && WARP_TYPES.includes(L0.type)) {
      const len = L0.warpOn && L0.props.warp ? (L0.props.warp.v || []).length : 0, bez = len === BEZ_LEN, tool = bez ? 'envelope' : 'warp';
      const rows = len >= 8 ? [h('div', { class: 'prow' }, this.kd(L0, 'warp'), h('div', { class: 'pl' }, len === 8 ? 'Corners' : 'Grid'), h('div', { class: 'pv', style: 'gap:4px;flex-wrap:wrap' }, h('button', { class: 'btn sm primary', onclick: () => setTool(tool) }, bez ? 'Edit' : 'Edit (W)'), h('button', { class: 'btn sm', onclick: () => { L0.warpOn = false; delete L0.props.warp; delete L0.warpMode; commit('Remove warp'); UI.refreshAll(); View.request(); } }, 'Remove'), (L0.type === 'shape' || L0.type === 'path') ? h('button', { class: 'btn sm', onclick: () => bakeWarp(L0) }, 'Bake') : null)), h('div', { class: 'unit', style: 'padding:2px 0 4px 40px;line-height:1.4' }, 'Click ◆ to keyframe the warp — it animates between keys.')]
        : [h('div', { style: 'padding:2px 0 4px 40px;display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, h('button', { class: 'btn sm', onclick: () => setTool('warp') }, 'Perspective warp (W)'), h('button', { class: 'btn sm', onclick: () => setTool('envelope') }, 'Envelope warp'))];
      pane.append(this.section(len > 8 ? 'Warp (envelope)' : len ? 'Warp (perspective)' : 'Warp', 'warp', rows));
    }
    if (all(l => l.type === 'shape' && l.kind === L0.kind)) pane.append(this.secShape(Ls));
    else if (multi && all(l => l.type === 'shape')) pane.append(h('div', { class: 'empty', style: 'padding:10px' }, 'Shapes of different types — shape settings are hidden.'));
    if (!multi && L0.type === 'path') pane.append(this.secPath(L0));
    const corners = secCorners(Ls);
    if (corners) pane.append(corners);
    if (all(l => l.type === 'text')) pane.append(...this.secText(Ls));
    if (!multi && L0.type === 'image') pane.append(this.secImage(L0));
    if (models) pane.append(this.secModel(Ls));
    if (!multi && L0.type === 'particles') pane.append(this.secParticles(L0));
    if (all(l => l.type !== 'image' && l.type !== 'model' && l.type !== 'null' && l.type !== 'particles')) { pane.append(this.secPaint(Ls, 'fill', 'Fill')); pane.append(this.secStroke(Ls)); }
    if (!multi && (L0.type === 'shape' || L0.type === 'path' || L0.type === 'null')) pane.append(pathFxSection(L0));
    pane.append(secMotionBlur(Ls));
    pane.append(this.secEffects(Ls));
    pane.append(this.secHelpers(Ls));
    pane.append(secLinks(Ls));
    if (!multi) pane.append(this.secMotionPath(L0));
    if (!multi && L0.type === 'null') pane.append(h('div', { class: 'empty' }, 'A group (folder). Moving, rotating, scaling or fading it changes everything inside. Drag layers onto it in the Layers panel to put them inside, or drag one layer onto another to make a new group (Alt+G groups the selection).'));
    applyOrder(pane, 'props');
    this.tabs([...new Set(Ls.map((l) => l.type))].sort().join('+'));
    this.update(); this.markCur();
  },
  /** The filter tabs over the sections; each kind of selection remembers its tab. */
  tabs(kind: string) {
    const box = (this.pane.querySelector('.vsec') as HTMLElement | null)?.parentElement; if (!box) return;
    box.classList.add('sec-cols-in');
    sectionTabs(box, { tabs: TABS, kind, allIcon: 'menu', memory: { get: (k) => Prefs.propTabs?.[k], set: (k, v) => { Prefs.propTabs = { ...(Prefs.propTabs || {}), [k]: v }; savePrefs(); } } });
  },
  update() { ControlBar.refresh(); for (const f of this.updaters) try { f(); } catch (e) { console.error(e); } },
  /** The row of a property in the panel. */
  rowOf(name: string): HTMLElement | null { const kd = this.pane?.querySelector(`.kdw[data-prop="${CSS.escape(name)}"]`); return kd ? (kd.closest('.prow') ?? kd.parentElement) : null; },
  /** Light up the property picked in the timeline. */
  markCur() {
    const c = Timeline.cur, L = selLayer(), row = c && L && c.id === L.id ? this.rowOf(c.n) : null;
    this.pane?.querySelectorAll('.prop-cur').forEach((r) => { if (r !== row) r.classList.remove('prop-cur'); });
    row?.classList.add('prop-cur');
    return row;
  },
  /** Bring a property into view: open the panel and its section, scroll there and flash the section. */
  reveal(name: string) {
    propsPanel.open();
    const row = this.markCur(); if (!row) return;
    openSection(row);
    requestAnimationFrame(() => {
      const r = this.rowOf(name); if (!r) return;
      r.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const sec = r.closest('.vsec') as HTMLElement | null; if (!sec) return;
      sec.classList.remove('sec-flash'); void sec.offsetWidth; sec.classList.add('sec-flash');
      sec.addEventListener('animationend', () => sec.classList.remove('sec-flash'), { once: true });
    });
  },
  emptyState() {
    return h('div', null,
      this.section('Composition', 'comp', [
        h('div', { class: 'empty', style: 'padding:6px 0 4px;text-align:left' },
          h('div', null, `${P.w} × ${P.h} px · ${P.fps} fps · ${fmtNum(P.duration, 2)} s (${frames()} frames)`),
          h('div', null, `${P.layers.length} layer${P.layers.length === 1 ? '' : 's'}`)),
        h('button', { class: 'btn sm', onclick: () => compSettingsDialog() }, 'Composition settings…')]),
      this.section('Grid', 'compgrid', [compGridSettings()]),
      this.section('Checkerboard', 'compchecks', [checksSettings(true)]),
      h('div', { class: 'empty' }, 'Pick a tool on the left and drag on the canvas to create a layer, or select a layer to edit it here. Shift+click or drag a box to select several.', h('br'), h('br'),
        h('b', null, 'Double-click'), ' a path or shape (or press ', h('b', null, 'N'), ') to edit its nodes. Double-click text to type on the canvas.', h('br'), h('br'),
        h('b', null, 'Auto-key'), ' (Ctrl+K) records every change as a keyframe at the playhead. Click a ◆ to add a keyframe — keep the mouse down and sweep over other ◆ to set them the same way.'));
  },
  /** A section of the panel: VectorForge's card, folded by its header and moved by its grip (ui/sortsections.ts). */
  section(title, id, kids, act?: any, key = 'props') {
    const wasClosed = !!(store.get('secClosed', {}))[id]; // folds saved by older versions
    return foldSection({ key, sk: id, title, body: [].concat(kids).flat(), open: !wasClosed, actions: act ? [act] : [], tab: key === 'props' ? tabOf(id) : undefined, help: HELP[id] });
  },
  mixedOf(Ls, name) { if (Ls.length < 2) return false; const a = sig(evalProp(Ls[0], name, S.t)); return Ls.some(l => sig(evalProp(l, name, S.t)) !== a); },
  /* keyframe diamond with prev/next arrows (acts on every selected layer) */
  kd(Ls, name) {
    Ls = [].concat(Ls); const L = Ls[0];
    const wrap = h('div', { class: 'kdw', 'data-prop': name, style: 'display:flex;align-items:center;margin-left:-6px' });
    const prev = h('div', { class: 'kd', style: 'width:10px', title: 'Previous keyframe', html: icon('kprev', 9) });
    const dia = h('div', { class: 'kd', title: 'Add / remove keyframe at the playhead — drag across others to set them too' });
    const next = h('div', { class: 'kd', style: 'width:10px', title: 'Next keyframe', html: icon('knext', 9) });
    KdPaint.bind(dia, () => Ls.every(l => keyState(l, name)), on => Ls.forEach(l => setKeyState(l, name, on)));
    const jump = d => { const ts = Ls.flatMap(l => (l.props[name] && l.props[name].k || []).map(k => k.t)).sort((a, b) => a - b); const t = d < 0 ? [...ts].reverse().find(t => t < S.t - EPS()) : ts.find(t => t > S.t + EPS()); if (t != null) setTime(t); };
    prev.onclick = () => jump(-1); next.onclick = () => jump(1);
    wrap.append(prev, dia, next);
    this.updaters.push(() => {
      const an = Ls.some(l => isAnimated(l, name)), on = Ls.every(l => keyState(l, name)), some = !on && Ls.some(l => keyState(l, name));
      dia.className = 'kd' + (on ? ' on' : some ? ' some' : an ? ' anim' : ' none'); dia.innerHTML = icon(on ? 'diamond' : 'diamondO', 11);
      prev.style.visibility = next.style.visibility = an ? 'visible' : 'hidden';
      wrap.closest('.prow') && wrap.closest('.prow').classList.toggle('anim', an);
    });
    return wrap;
  },
  row(Ls, name, labelOverride?: string) {
    Ls = [].concat(Ls); const L = Ls[0];
    const d = PD[name], label = labelOverride || d.label;
    const pl = h('div', { class: 'pl', title: label }, label), pv = h('div', { class: 'pv' });
    const r = h('div', { class: 'prow' }, this.kd(Ls, name), pl, pv);
    if (d.type === 'num' || d.type === 'vec2') { pl.oncontextmenu = e => { e.preventDefault(); Menu.context([{ header: label + ' — motion helpers' }, ...Object.entries(MOD_DEFS).map(([k, md]) => ({ label: 'Add ' + md.label.toLowerCase(), run: () => addHelper(Ls, name, k) })), ...linkMenu(Ls, name)], e); }; if (Ls.some(l => l.mods && l.mods[name] && l.mods[name].length)) pl.append(h('span', { class: 'modtag', title: 'Has a motion helper (see Motion helpers below)', html: icon('wiggle', 10) })); }
    if (Ls.some(l => l.links?.[name])) { pl.append(h('span', { class: 'modtag', title: 'Follows another property (see Links)', html: icon('link', 11) })); if (Ls.every(l => l.links?.[name] && !l.links[name].off && l.links[name].mode !== 'add')) r.classList.add('linked'); }
    const cur = (l = L) => evalProp(l, name, S.t);
    const commitL = () => commit(label);
    const nm = normOn(name), N = normFor(name);
    if (d.type === 'num' && d.toggle) {
      const cb = h('input', { type: 'checkbox' });
      cb.onchange = () => { for (const l of Ls) setValue(l, name, cb.checked ? 1 : 0); commitL(); UI.live(); };
      pv.append(cb);
      this.updaters.push(() => { cb.checked = cur() > 0.5; cb.indeterminate = this.mixedOf(Ls, name); });
    } else if (d.type === 'num') {
      const toRaw = u => nm ? N.f(0, u, L) : u, toDisp = v => nm ? N.c(0, v, L) : v;
      const setAll = u => { const v = toRaw(u); for (const l of Ls) setValue(l, name, v); UI.live(); };
      const inp = numInput({ prop: name, refUnit: toDisp, unit: d.unit && !nm ? (/^[%°]/.test(d.unit) ? d.unit : ' ' + d.unit) : undefined, title: d.tip || label, reset: resettable(name) ? toDisp(d.def) : undefined, value: toDisp(cur()), min: d.min != null ? toDisp(d.min) : null, max: d.max != null ? toDisp(d.max) : null, int: d.int && !nm, step: nm ? 0.01 : 1, dec: nm ? 3 : 2, live: setAll, onChange: v => { setAll(v); commitL(); } });
      pv.append(inp);
      makeScrub(pl, { get: () => cur(), set: v => { if (d.min != null) v = Math.max(d.min, v); if (d.max != null) v = Math.min(d.max, v); if (d.int) v = Math.round(v); for (const l of Ls) setValue(l, name, v); UI.live(); }, done: commitL, step: d.int ? 0.1 : 1 });
      this.updaters.push(() => { const mx = this.mixedOf(Ls, name); r.classList.toggle('mixed', mx); if (!inp.active) { inp.value = mx ? '' : fmtNum(toDisp(cur()), nm ? 3 : 2); inp.placeholder = mx ? '—' : ''; } });
    } else if (d.type === 'vec2') {
      const lockKey = 'link_' + name, locked = () => name === 'scale' ? L.linkScale !== false : !!L[lockKey];
      const apply = (l, i, v) => { const c = cur(l).slice(); if (locked() && c[i]) { const f = v / c[i]; c[1 - i] = Math.round(c[1 - i] * f * 100) / 100; } c[i] = v; if (d.min != null) { c[0] = Math.max(d.min, c[0]); c[1] = Math.max(d.min, c[1]); } return c; };
      const setAll = (i, u) => { for (const l of Ls) setValue(l, name, apply(l, i, nm ? N.f(i, u, l) : u)); UI.live(); };
      const mk = (i) => {
        const disp = l => nm ? N.c(i, cur(l)[i], l) : cur(l)[i];
        const wh = name === 'size' || name === 'scale';
        const inp = numInput({ label: wh ? 'WH'[i] : 'XY'[i], title: `${label}: ${wh ? ['width', 'height'][i] : 'XY'[i]}`, prop: name + 'XY'[i], refUnit: v => (nm ? N.c(i, v, L) : v), unit: d.unit && !nm ? d.unit : undefined, reset: name === 'scale' ? (nm ? 1 : 100) : undefined, value: disp(L), min: nm ? null : d.min, step: nm ? 0.01 : 1, dec: nm ? 3 : 2, live: u => setAll(i, u), onChange: u => { setAll(i, u); commitL(); } });
        this.updaters.push(() => { const mx = Ls.length > 1 && Ls.some(l => Math.abs(cur(l)[i] - cur()[i]) > 1e-6); inp.classList.toggle('mixedinp', mx); if (!inp.active) { inp.value = mx ? '' : fmtNum(disp(L), nm ? 3 : 2); inp.placeholder = mx ? '—' : ''; } });
        return inp;
      };
      if (name === 'size' || name === 'scale') {
        const lk = h('div', { class: 'linkbtn' + (locked() ? ' on' : ''), title: 'Lock aspect ratio', html: icon('link', 13) });
        lk.onclick = () => { const v = !locked(); for (const l of Ls) { if (name === 'scale') l.linkScale = v; else l[lockKey] = v; } lk.classList.toggle('on', v); commit('Aspect lock'); };
        pv.append(mk(0), lk, mk(1));
      } else pv.append(mk(0), mk(1));
      this.updaters.push(() => r.classList.toggle('mixed', this.mixedOf(Ls, name)));
    }
    return r;
  },
  /* static (non-keyframed) layer field shared by all selected layers, as a dropdown */
  fieldDD(Ls, key, opts, label, after) {
    const vals = new Set(Ls.map(l => String(l[key] ?? ''))), mixed = vals.size > 1;
    const sel = dd(mixed ? [[MIXED, '— mixed —'], ...opts] : opts, mixed ? MIXED : String(Ls[0][key] ?? ''), v => { if (v === MIXED) return; for (const l of Ls) l[key] = v; commit(label); after ? after() : (Props.build(), View.request()); });
    return sel;
  },
  prow(label, kids, cls?: string, icn?: string) { return h('div', { class: 'prow' + (cls || '') }, icn ? h('span', { class: 'lt', html: icon(icn, 13), style: 'color:var(--dim)' }) : h('span'), h('div', { class: 'pl', title: label }, label), h('div', { class: 'pv' }, kids)); },
  secLayer(Ls) {
    const L = Ls[0], multi = Ls.length > 1, ids = new Set(Ls.map(l => l.id));
    const kids: any[] = [];
    if (!multi) { const name = h('input', { class: 'inp', value: L.name, style: 'flex:1', spellcheck: 'true' }); name.onchange = () => { L.name = name.value.trim() || L.name; commit('Rename layer'); UI.refreshTimeline(); }; kids.push(h('div', { class: 'prow' }, h('span', { class: 'lt', html: icon(LAYER_ICON(L), 13) }), h('div', { class: 'pl' }, 'Name'), h('div', { class: 'pv' }, name))); }
    // group membership (groups replace parenting)
    const par = !multi && L.parent ? layerById(L.parent) : null;
    if (par) kids.push(this.prow('In group', [h('span', { class: 'unit', style: 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text)', title: par.name, html: '' + par.name.replace(/</g, '&lt;') }), h('button', { class: 'btn sm', onclick: () => runCmd('layer.unparent') }, 'Move out')], '', 'folder'));
    {
      kids.push(this.prow('Blend', [this.fieldDD(Ls, 'blend', Object.keys(BLENDS).map(b => [b, b[0].toUpperCase() + b.slice(1)]), 'Blend mode')], new Set(Ls.map(l => l.blend)).size > 1 ? ' mixed' : ''));
      const mOpts = [['', 'None'], ['__below', '↓ Layer below'], ['-'], ...P.layers.filter(l => !ids.has(l.id) && !Ls.some(s => l.matte === s.id || ancestorsOf(s).includes(l) || ancestorsOf(l).includes(s))).map(l => [l.id, (l.type === 'null' ? 'Group: ' : '') + l.name])];
      const mvals = new Set(Ls.map(l => l.matte || '')), mmixed = mvals.size > 1;
      const mask = dd(mmixed ? [[MIXED, '— mixed —'], ...mOpts] : mOpts, mmixed ? MIXED : (L.matte || ''), v => {
        if (v === MIXED) return;
        for (const l of Ls) {
          let id = v || null; if (v === '__below') { const below = P.layers[P.layers.indexOf(l) + 1 + descendantsOf(l).length]; id = below && below.id !== l.id && !ids.has(below.id) ? below.id : null; if (!id) { toast(`“${l.name}” has no layer below it`); continue; } }
          l.matte = id; if (id) { const src = layerById(id); if (src && src.visible) { src.visible = false; toast(`“${src.name}” hidden — it now works as a mask`); } }
        }
        commit('Mask'); UI.refreshAll();
      }, { title: 'Show this layer only where another layer is (alpha mask)' });
      const mdrop = h('div', { class: 'ibtn pickbtn', title: 'Pick the mask layer on the canvas or timeline', html: icon('drop', 13) }); mdrop.onclick = () => Pick.start('mask', Ls);
      kids.push(this.prow('Mask', [mask, mdrop], mmixed ? ' mixed' : '', 'matte'));
      if (Ls.some(l => l.matte)) kids.push(this.prow('Mask mode', [this.fieldDD(Ls.filter(l => l.matte), 'matteMode', [['alpha', 'Show inside the mask'], ['inverted', 'Show outside the mask'], ['luma', 'Show where the mask is bright'], ['lumaInv', 'Show where the mask is dark']], 'Mask mode')]));
    }
    if (!multi) {
      const users = P.layers.filter(l => l.matte === L.id), kids0 = P.layers.filter(l => l.parent === L.id);
      if (users.length) kids.push(h('div', { class: 'unit', style: 'padding:4px 0 0 40px' }, 'Used as mask by: ' + users.map(u => u.name).join(', ')));
      if (kids0.length) kids.push(h('div', { class: 'unit', style: 'padding:4px 0 0 40px' }, 'Children: ' + kids0.map(u => u.name).join(', ')));
    }
    return this.section(multi ? `Layers (${Ls.length})` : 'Layer', 'layer', kids);
  },
  secShape(Ls) {
    const L = Ls[0];
    const kind = this.fieldDD(Ls, 'kind', Object.entries(SHAPE_KINDS), 'Shape type', () => { for (const l of Ls) for (const n of layerPropNames(l)) if (!l.props[n]) l.props[n] = { v: deep(PD[n].def) }; UI.refreshAll(); });
    const rows = [this.prow('Type', [kind]), ...KIND_PROPS[L.kind].filter(n => !PD[n].hidden && !['radius', 'roundness', 'iroundness'].includes(n)).map(n => { const r = this.row(Ls, n); if (PD[n].tip) r.title = PD[n].tip; return r; })];
    if (L.kind === 'burst') rows.push(this.prow('Ray tips', [this.fieldDD(Ls, 'rayTip', [['flat', 'Flat'], ['round', 'Rounded'], ['point', 'Pointed']], 'Ray tips')]));
    if (L.kind === 'ellipse') rows.push(this.prow('Arc type', [dd(Object.entries(ARC_TYPES), L.arcType || 'slice', (v) => { for (const l of Ls) l.arcType = v; commit('Arc type'); UI.live(); View.request(); }, {})]));
    if (Ls.length === 1) rows.push(h('div', { style: 'padding:6px 0 0 40px;display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, h('button', { class: 'btn sm', onclick: () => runCmd('layer.toPath'), title: 'Make the outline editable node by node (the shape’s keyframes become path keyframes)' }, 'Object to Path')));
    rows.push(h('div', { class: 'unit', style: 'padding:6px 0 0 40px;line-height:1.4' }, BOX_SHAPES[L.kind] ? (roundable(L.kind) ? CORNER_HINT : 'Every setting here can be keyframed.') : L.kind === 'wave' ? 'Drag the ◆ handles on the canvas. Keyframe Phase 0 → 360° (×N) for a seamless loop, and Position Y to fill or drain.' : ['rect', 'polygon', 'star'].includes(L.kind) ? CORNER_HINT + (L.kind === 'rect' ? '' : ' ◆ handles change size.') : L.kind === 'ellipse' ? 'With the Ellipse or Node tool: drag the round knots for a pie or arc, the square ones for the radii.' : 'Drag the ◆ handles on the canvas.'));
    return this.section(SHAPE_KINDS[L.kind] + (Ls.length > 1 ? ` (${Ls.length})` : ''), 'shape', rows);
  },
  secPath(L) {
    const info = h('div', { class: 'unit', style: 'padding:2px 0 6px 40px' });
    this.updaters.push(() => { const v = evalProp(L, 'path', S.t); info.textContent = v.length ? v.map((s, i) => `${v.length > 1 ? 'Shape ' + (i + 1) + ': ' : ''}${s.p.length} nodes, ${s.c ? 'closed (filled)' : 'open (stroke only)'}`).join(' · ') : 'Empty'; });
    const edit = h('button', { class: 'btn sm primary', onclick: () => enterNodeEdit(L) }, 'Edit nodes (N)');
    const imp = h('button', { class: 'btn sm', onclick: () => importPathDialog(L) }, 'Paste SVG path…');
    return this.section('Path', 'path', [h('div', { class: 'prow' }, this.kd(L, 'path'), h('div', { class: 'pl' }, 'Path'), h('div', { class: 'pv', style: 'flex-wrap:wrap' }, edit)), info, h('div', { style: 'padding-left:40px;display:flex;gap:6px' }, imp),
      h('div', { class: 'unit', style: 'padding:8px 0 0 40px;line-height:1.45' }, 'Keyframing the Path animates every node. Adding or deleting nodes updates all keyframes so they stay matched.')]);
  },
  secText(Ls) {
    const L = Ls[0], multi = Ls.length > 1, kids: any[] = [];
    if (!multi) {
      // The same rich text box as on the canvas: select letters here and style them.
      const rich = new RichText({
        ...richOptions(() => L.id), id: 'textedit', key: L.id, placeholder: 'Text',
        set: (v, final) => { const l = layerById(L.id); if (!l) return; setLayerText(l, v.text, v.runs ?? null); View.request(); if (final) { commit('Edit text'); UI.refreshTimeline(); } },
        onKey: (e) => { if (e.key !== 'Escape') return false; e.preventDefault(); rich.el.blur(); return true; },
      });
      LetterStyle.panel = { id: L.id, rich };
      rich.onSel(() => this.update());
      const seen = () => JSON.stringify([L.text, L.runs, L.weight, L.italic, L.props.fill.v]);
      let last = seen();
      this.updaters.push(() => { const l = layerById(L.id); if (!l) return; const now = seen(); if (now !== last) { last = now; if (document.activeElement !== rich.el) rich.refresh(); } });
      kids.push(h('div', { style: 'padding:2px 0 6px' }, rich.el), h('div', { style: 'display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap' }, h('button', { class: 'btn sm', onclick: () => TextEdit.start(L) }, 'Edit on canvas'), h('button', { class: 'btn sm primary', onclick: () => textToShapesDialog(L) }, 'Text to shapes…')));
    }
    const fam = fontField({
      get: () => (new Set(Ls.map(l => l.font || SYSTEM_UI)).size > 1 ? null : L.font || SYSTEM_UI),
      set: (v) => { for (const l of Ls) { l.font = v; FontList.fitWeight(l); } commit('Font'); UI.refreshProps(); UI.live(); TextEdit.position(); View.request(); },
    });
    this.updaters.push(() => fam.sync());
    const wsel = this.fieldDD(Ls, 'weight', FontList.weightChoices(Ls), 'Font weight', () => { for (const l of Ls) l.weight = +l.weight; View.request(); Props.build(); });
    const letters = LetterStyle.controls(Ls, 'ibtn');
    this.updaters.push(letters.sync);
    const al = this.fieldDD(Ls, 'align', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']], 'Align');
    kids.push(this.prow('Font', [fam.el]), this.prow('Weight', [wsel]), this.prow('Style', letters.els), this.prow('Align', [al]), this.row(Ls, 'fontSize'), this.row(Ls, 'tracking'),
      this.prow('Line spacing', [numInput({ unit: '%', value: Math.round((L.lineHeight || 1.2) * 100), min: 50, max: 500, step: 1, dec: 0, width: 56, live: (v) => { for (const l of Ls) l.lineHeight = v / 100; TextEdit.position(); View.request(); }, onChange: (v) => { for (const l of Ls) l.lineHeight = v / 100; commit('Line spacing'); TextEdit.position(); View.request(); ControlBar.refresh(); } })]));
    const out = [this.section('Text', 'text', kids)];
    if (!multi) out.push(this.secTextAnim(L));
    return out;
  },
  secTextAnim(L) {
    const ta = L.textAnim, kids: any[] = [];
    const preset = dd([['', ta ? 'Apply a preset…' : 'Add an animator…'], ['typewriter', 'Typewriter'], ['fade', 'Fade in letters'], ['slide', 'Slide up letters'], ['pop', 'Pop in letters'], ['drop', 'Drop in letters'], ['wave', 'Wave (loop)'], ['spin', 'Spin in letters'], ['blank', 'Empty animator']], '', v => { if (v) { applyTextPreset(L, v); } });
    kids.push(h('div', { style: 'display:flex;gap:6px;align-items:center;margin:2px 0 6px' }, preset, ta ? h('button', { class: 'btn sm', onclick: () => { delete L.textAnim; for (const n of TEXT_ANIM) delete L.props[n]; commit('Remove text animator'); UI.refreshAll(); } }, 'Remove') : null));
    if (!ta) { kids.push(h('div', { class: 'unit', style: 'line-height:1.45' }, 'Animate the text one character at a time — typewriter, fade, slide, pop, wave… A range selects which letters are affected; keyframe the range to sweep across the text.')); return this.section('Text animator', 'textanim', kids); }
    const on = h('input', { type: 'checkbox', checked: ta.on !== false }); on.onchange = () => { ta.on = on.checked; commit('Text animator'); View.request(); };
    kids.push(this.prow('', [h('label', { class: 'chkl' }, on, 'Enabled')]),
      this.prow('Shape', [dd([['square', 'Square (on / off)'], ['smooth', 'Smooth'], ['soft', 'Soft leading edge'], ['ramp', 'Ramp'], ['bump', 'Bump (wave)']], ta.shape || 'square', v => { ta.shape = v; commit('Range shape'); View.request(); })]),
      this.prow('Order', [dd([['forward', 'Left to right'], ['reverse', 'Right to left'], ['random', 'Random']], ta.order || 'forward', v => { ta.order = v; commit('Range order'); View.request(); })]),
      this.prow('Letter easing', [dd([['linear', 'Linear'], ['easeIn', 'Ease in'], ['easeOut', 'Ease out'], ['easeInOut', 'Ease in-out'], ['overshoot', 'Overshoot (bounce past)'], ['anticipate', 'Anticipate (dip first)'], ['custom', 'Custom (ease high / low)']], ta.ease || 'linear', v => { ta.ease = v; commit('Letter easing'); Props.build(); View.request(); }, { title: 'How each letter moves as the range passes over it (like After Effects ease high / low)' })]),
      ta.ease === 'custom' ? this.prow('Ease low / high', [numInput({ value: ta.easeLow ?? 50, min: 0, max: 100, int: true, width: 46, dec: 0, live: v => { ta.easeLow = v; View.request(); }, onChange: v => { ta.easeLow = v; commit('Ease low'); } }), numInput({ unit: '%', value: ta.easeHigh ?? 50, min: 0, max: 100, int: true, width: 46, dec: 0, live: v => { ta.easeHigh = v; View.request(); }, onChange: v => { ta.easeHigh = v; commit('Ease high'); } })]) : null,
      h('div', { class: 'unit', style: 'padding:6px 0 2px 40px' }, 'Range (which letters)'), this.row(L, 'taStart'), this.row(L, 'taEnd'), this.row(L, 'taOffset'),
      h('div', { class: 'unit', style: 'padding:6px 0 2px 40px' }, 'Applied to the selected letters'), this.row(L, 'taOpacity'), this.row(L, 'taPos'), this.row(L, 'taScale'), this.row(L, 'taRot'));
    return this.section('Text animator', 'textanim', kids);
  },
  /** Move along path: the layer's anchor rides another layer's outline (anim/follow-path.ts). */
  secMotionPath(L) {
    const T = followTarget(L);
    const opts = [['', 'None'], ['-'], ...pathCandidates(L).map(l => [l.id, l.name])];
    const pick = dd(opts, T ? T.id : '', v => {
      if (!v) { stopFollowing(L, S.t); commit('Stop moving along path'); }
      else { followPath(L, layerById(v)); commit('Move along path'); }
      UI.refreshAll(); View.request();
    }, { title: 'The layer whose outline this one moves along (it can be hidden)' });
    const kids: any[] = [this.prow('Path', [pick])];
    if (T) {
      const orient = h('input', { type: 'checkbox', checked: !!L.follow.orient });
      orient.onchange = () => { L.follow.orient = orient.checked; commit('Orient along path'); View.request(); };
      kids.push(this.row(L, 'pathProgress'),
        this.prow('Orient', [h('label', { class: 'check', title: 'Turn the layer to face along the path (its Rotation is added on top)' }, orient, ' Turn along the path')]),
        h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;padding:4px 0 2px 40px' },
          h('button', { class: 'btn sm', title: 'Keyframe Path progress from 0 % at the start to 100 % at the end of the composition', onclick: () => { animateWhole(L); commit('Path timing'); UI.refreshAll(); } }, 'Whole timeline'),
          h('button', { class: 'btn sm', title: 'Travel the other way (100 % → 0 %)', onclick: () => { animateWhole(L, true); commit('Path timing'); UI.refreshAll(); } }, 'Reverse')),
        h('div', { class: 'unit', style: 'padding:4px 0 2px 40px;line-height:1.45' }, 'Its anchor point rides the path, so Position is not used while it follows. Keyframe Path progress to change the timing.'));
    } else kids.push(h('div', { class: 'unit', style: 'padding:2px 0 4px 40px;line-height:1.45' }, 'Pick a shape to move along its outline, or select two layers and right-click › Move along path.'));
    return this.section('Motion path', 'motionpath', kids);
  },
  /** A sound layer: its file, Volume and Pan (both take keyframes), and where it is in time. */
  secSound(Ls) {
    const L = Ls[0], a = Assets[L.asset], span = soundSpan(L);
    const info = Ls.length > 1 ? `${Ls.length} sounds` : !a ? 'Missing sound' : !a.buffer ? `${a.name} · this computer can’t play it (it stays in the project)` : `${a.name} · ${a.dur.toFixed(2)} s · ${a.buffer.numberOfChannels === 1 ? 'mono' : 'stereo'} · heard ${span.from.toFixed(2)} – ${span.to.toFixed(2)} s`;
    const rep = Ls.length === 1 ? h('button', { class: 'btn sm', title: 'Use another sound file here (keeps its place, Volume and Pan)', onclick: () => { void importFiles('Replace the sound', KINDS.sounds, L.id); } }, 'Replace…') : null;
    const here = h('button', { class: 'btn sm', title: 'Move the sound so it starts at the playhead', onclick: () => runCmd('layer.startHere') }, 'Start at playhead');
    const mute = h('button', { class: 'btn sm', title: L.visible ? 'Silence it (the eye in the timeline does the same)' : 'Hear it again', onclick: () => { for (const l of Ls) l.visible = !L.visible; commit(L.visible ? 'Unmute' : 'Mute'); UI.refreshAll(); } }, L.visible ? 'Mute' : 'Unmute');
    return this.section('Sound', 'sound', [
      h('div', { class: 'unit', style: 'padding:2px 0 6px;line-height:1.45' }, info),
      this.row(Ls, 'volume'), this.row(Ls, 'pan'),
      h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;padding:4px 0 2px' }, here, mute, rep),
      h('div', { class: 'unit', style: 'padding:6px 0 2px;line-height:1.45' }, 'Drag its green bar in the timeline to move it, its ends to trim it. Click ◆ to keyframe Volume or Pan: fade it in, out, or across the speakers.'),
    ]);
  },
  secImage(L) {
    const a = Assets[L.asset];
    const fitB = h('button', { class: 'btn sm', onclick: () => { if (!a) return; const f = Math.min(P.w / a.w, P.h / a.h) * 100; setValue(L, 'scale', [Math.round(f * 100) / 100, Math.round(f * 100) / 100]); setValue(L, 'position', [P.w / 2, P.h / 2]); commit('Fit image'); UI.live(); } }, 'Fit to canvas');
    const rep = h('button', { class: 'btn sm', onclick: () => { void importFiles('Replace the image', KINDS.pictures, L.id); } }, 'Replace…');
    const orig = h('button', { class: 'btn sm', title: 'Show the picture at its own pixel size (scale 100 %)', onclick: () => { setValue(L, 'scale', [100, 100]); commit('Original size'); UI.live(); } }, 'Original size');
    // Put a group of properties back to 0 (keyframes and all).
    const reset = (names, label) => h('button', { class: 'btn sm', title: `Set every ${label.toLowerCase()} value back to 0 (removes their keyframes)`, onclick: e => { e.stopPropagation(); for (const n of names) L.props[n] = { v: 0 }; commit('Reset ' + label.toLowerCase()); Props.build(); View.request(); } }, 'Reset');
    const sub = (t, act?) => h('div', { class: 'unit', style: 'padding:8px 0 2px 40px;display:flex;align-items:center;gap:8px' }, t, act || null);
    const groups = [['light', 'Light'], ['color', 'Color'], ['fun', 'Effects']].map(([g, t]) => [sub(t), ...FX_SPECS.map((s, i) => s.group === g ? this.row(L, IMAGE_ADJUST[i]) : null).filter(Boolean)]).flat();
    const info = h('div', { style: 'display:flex;gap:8px;align-items:center;padding:2px 0 6px' }, a ? h('div', { class: 'ptthumb', style: `background-image:url(${a.data})` }) : null, h('div', { class: 'unit' }, a ? `${a.name} · ${a.w} × ${a.h}px` : 'Missing image'));
    const maskTip = h('div', { class: 'unit', style: 'padding:6px 0 2px;line-height:1.45' }, 'To show it through a shape: select the image and the shape, right-click › Mask, or pick the shape under Layer › Mask.');
    return this.section('Image', 'image', [info, h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, fitB, orig, rep),
      sub('Crop', reset(IMAGE_CROP, 'Crop')), ...IMAGE_CROP.map(n => this.row(L, n)),
      sub('Adjustments', reset(IMAGE_ADJUST, 'Adjustments')), ...groups, maskTip]);
  },
  secModel(Ls) {
    const L = Ls[0], a = Assets[L.asset], info = a?.model;
    const looks = this.fieldDD(Ls, 'look', [['original', 'Its own materials'], ['clay', 'Clay'], ['toon', 'Toon']], 'Materials');
    const flat = h('input', { type: 'checkbox', checked: !!L.flat });
    flat.onchange = () => { for (const l of Ls) l.flat = flat.checked; commit('Flat shading'); View.request(); };
    const row = (n) => { const r = this.anyRow(Ls, n); if (PD[n].tip) r.title = PD[n].tip; return r; };
    const sub = (t, act?) => h('div', { class: 'unit', style: 'padding:8px 0 2px 40px;display:flex;align-items:center;gap:8px' }, t, act || null);
    // Facing: a typeable dropdown of face orientations (like VectorForge's view selector, without its balls). It shows
    // the face the model is at now, or "Custom angle"; picking one eases there the shortest way, keeping full turns.
    const CUSTOM = '__mixed';
    const facing = dd([[CUSTOM, 'Custom angle'], ...FACES.map(f => [f.id, f.label])], faceNow(L) ?? CUSTOM, v => {
      if (v === CUSTOM) return;
      const f = FACES.find(x => x.id === v); if (!f) return;
      glideTo(Ls, cur => faceAngles(v, cur), 'Face ' + f.label.toLowerCase());
    }, { title: 'Turn the model to face a way: type to find one, or pick from the list. Rotation X, Y and Z are set (keyframed at the playhead when animated).' });
    facing.style.flex = '1';
    this.updaters.push(() => { if (!facing.contains(document.activeElement)) { const f = faceNow(L) ?? CUSTOM; if (facing.value !== f) facing.value = f; } });
    // VectorForge's handles on the canvas: the turning rings over the model and the view selector in the corner.
    const handles = h('button', { class: 'btn sm' + (ModelGizmo.on ? ' primary' : ''), title: 'Turn the model on the canvas with VectorForge\'s handles: drag a ring to turn around that axis, the outer ring to turn it on screen, or inside to turn it freely. The axis balls in the corner look along an axis.', onclick: () => { ModelGizmo.toggle(); handles.classList.toggle('primary', ModelGizmo.on); handles.textContent = ModelGizmo.on ? 'Hide handles' : 'Turn with handles'; View.request(); } }, ModelGizmo.on ? 'Hide handles' : 'Turn with handles');
    const face = h('button', { class: 'btn sm', title: 'Turn the model back to face the front', onclick: () => { for (const l of Ls) for (const n of ['rotX', 'rotY', 'rotation']) setValue(l, n, 0); commit('Face front'); UI.live(); } }, 'Face front');
    const rep = h('button', { class: 'btn sm', title: 'Pick another model (and its textures); the animation stays', onclick: () => { void importFiles('Replace the 3D model', KINDS.models, L.id); } }, 'Replace…');
    const clips = info?.clips ?? [];
    const anim: any[] = [];
    if (clips.length && Ls.every(l => Assets[l.asset]?.model === info)) {
      anim.push(sub('Animation'), this.prow('Clip', [this.fieldDD(Ls, 'clip', [['', 'None (rest pose)'], ...clips.map(c => [c.name, `${c.name} · ${fmtNum(c.duration, 2)}s`])], 'Animation clip')]));
      if (Ls.some(l => l.clip)) {
        const loop = h('input', { type: 'checkbox', checked: L.clipLoop !== false });
        loop.onchange = () => { for (const l of Ls) l.clipLoop = loop.checked; commit('Loop the animation'); View.request(); };
        anim.push(this.prow('Speed', [this.fieldNum(Ls, 'clipSpeed', 100, 'Animation speed', { min: -1000, max: 1000, dec: 0 }), h('span', { class: 'unit' }, '%')]),
          row('clipOffset'), this.prow('Loop', [h('label', { class: 'chkl' }, loop, 'Repeat when it ends')]));
      }
    }
    return this.section('3D model', 'model', [
      h('div', { class: 'unit', style: 'padding:2px 0 6px;line-height:1.45' }, info ? `${a.name} · ${info.triangles.toLocaleString('en-US')} triangles · ${info.textures} texture${info.textures === 1 ? '' : 's'}${clips.length ? ` · ${clips.length} animation${clips.length === 1 ? '' : 's'}` : ''}` : 'The model could not be read'),
      info?.missing.length ? h('div', { class: 'unit', style: 'padding:0 0 6px;line-height:1.45;color:#f2b234' }, `Missing: ${info.missing.join(', ')} (pick them together with the model)`) : null,
      this.prow('Facing', [facing]),
      h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;padding:2px 0 6px 40px' }, handles, Ls.length === 1 ? face : null),
      row('modelSize'), row('fov'),
      sub('Look'), this.prow('Materials', [looks]),
      Ls.some(l => l.look === 'clay') ? row('clayColor') : null,
      Ls.some(l => l.look === 'clay') ? row('clayShine') : null,
      Ls.some(l => l.look === 'clay') ? row('clayMetal') : null,
      Ls.some(l => l.look === 'toon') ? this.prow('Toon steps', [this.fieldNum(Ls, 'toonSteps', 3, 'Toon steps', { min: 2, max: 8, int: true, dec: 0 })]) : null,
      this.prow('Flat shading', [flat]), row('modelWire'), row('modelShadow'),
      sub('Light'), row('lightYaw'), row('lightPitch'), row('light'), row('rimLight'), row('ambient'), row('reflect'), row('exposure'), row('lightColor'),
      ...anim,
      Ls.length === 1 ? h('div', { style: 'display:flex;gap:6px;padding-top:6px' }, rep) : null,
    ]);
  },
  secStroke(Ls) {
    const L = Ls[0], isShape = Ls.every(l => l.type !== 'text');
    const over = h('input', { type: 'checkbox', checked: L.strokeOver !== false }); over.onchange = () => { for (const l of Ls) l.strokeOver = over.checked; commit('Stroke order'); View.request(); };
    const kids = [...this.paintRows(Ls, 'stroke'), this.row(Ls, 'strokeWidth'),
      isShape ? this.prow('Position', [this.fieldDD(Ls, 'strokeAlign', [['', 'Center'], ['inside', 'Inside'], ['outside', 'Outside']], 'Stroke position')]) : null,
      this.prow('Corners', [this.fieldDD(Ls, 'join', [['round', 'Round'], ['miter', 'Sharp (miter)'], ['bevel', 'Bevel']], 'Line join')]),
      L.join === 'miter' ? this.prow('Miter limit', [this.fieldNum(Ls, 'miter', 4, 'Miter limit', { min: 1, max: 100 })]) : null,
      isShape ? this.prow('Ends', [this.fieldDD(Ls, 'cap', [['round', 'Round'], ['butt', 'Flat'], ['square', 'Square']], 'Line cap')]) : null,
      this.prow('Dashes', [this.dashInput(Ls.map(l => l.dash || []), d => { for (const l of Ls) { if (d.length) l.dash = d; else delete l.dash; } })]),
      Ls.some(l => (l.dash || []).length) ? this.row(Ls, 'dashOffset') : null,
    ];
    if (Ls.some(l => l.type === 'path' || (l.type === 'shape' && l.kind === 'spiral'))) {
      const opts = [['', 'None'], ...ARROW_TYPES];
      for (const [key, label] of [['arrowStart', 'Start head'], ['arrowEnd', 'End head']]) {
        const vals = new Set(Ls.map(l => arrowType(l[key]) || '')), mixed = vals.size > 1, cur = mixed ? MIXED : [...vals][0];
        const sel = dd([...(mixed ? [[MIXED, '— mixed —']] : []), ...opts], cur, v => { if (v === MIXED) return; if (v === 'image') { pickAssetFor(a => { for (const l of Ls) { l[key] = 'image'; l[key + 'Img'] = a; } commit(label); Props.build(); View.request(); }); return; } for (const l of Ls) l[key] = v || false; commit(label); Props.build(); View.request(); });
        const row = [sel]; if (cur === 'image') { const a = Assets[Ls[0][key + 'Img']]; const th = h('div', { class: 'ptthumb', title: a ? a.name + ' — click to change' : 'Choose an image', style: 'cursor:pointer' + (a ? `;background-image:url(${a.data})` : '') }); th.onclick = () => pickAssetFor(id => { for (const l of Ls) l[key + 'Img'] = id; commit(label); Props.build(); View.request(); }); row.push(th); }
        kids.push(this.prow(label, row));
        if (cur && cur !== MIXED) {
          const ok = key + 'Opt', get = k2 => ((Ls[0][ok] || {})[k2] ?? (k2 === 'o' ? 0 : 100));
          const setO = (k2, v, done?: any) => { for (const l of Ls) { l[ok] = Object.assign({ l: 100, w: 100, o: 0 }, l[ok] || {}, { [k2]: v }); } View.request(); if (done) commit(label + ' shape'); };
          const ni = (k2, o2) => numInput(Object.assign({ value: get(k2), width: 46, dec: 0, live: v => setO(k2, v), onChange: v => setO(k2, v, true) }, o2));
          kids.push(h('div', { class: 'modrow' }, h('span', { class: 'unit', title: 'Length and width of the head, in % (100 = automatic size from the stroke width)' }, 'Length'), ni('l', { min: 5, max: 2000 }), h('span', { class: 'unit' }, 'Width'), ni('w', { min: 5, max: 2000 }), h('span', { class: 'unit' }, '%')), h('div', { class: 'modrow' }, h('span', { class: 'unit', title: 'Move the head along the line: + pushes it past the end, − pulls it back onto the line' }, 'Offset'), ni('o', { min: -500, max: 500, dec: 1 }), h('span', { class: 'unit' }, 'px from the line end')));
        }
      }
      if (Ls.some(l => arrowType(l.arrowStart) || arrowType(l.arrowEnd))) kids.push(this.prow('Overall size', [numInput({ unit: '%', value: (Ls[0].arrowSize || 1) * 100, min: 10, max: 1000, width: 56, dec: 0, live: v => { for (const l of Ls) l.arrowSize = v / 100; View.request(); }, onChange: v => { for (const l of Ls) l.arrowSize = v / 100; commit('Arrow size'); View.request(); } })]));
    }
    kids.push(h('div', { class: 'prow' }, h('span'), h('div', { class: 'pl' }, ''), h('div', { class: 'pv' }, h('label', { class: 'chkl' }, over, 'Stroke above fill'))));
    if (isShape) kids.push(...this.trimRows(Ls));
    kids.push(...paintFxRows(Ls, 'stroke'), ...this.extraPaints(Ls, 'stroke'));
    return this.section('Stroke', 'stroke', kids, this.addPaintButton(Ls, 'stroke'));
  },
  secPaint(Ls, name, title) { return this.section(title, name, [...this.paintRows(Ls, name), ...paintFxRows(Ls, name), ...this.extraPaints(Ls, name)], this.addPaintButton(Ls, name)); },
  /** A number kept on the layer itself (not animated), shared by the selection. */
  fieldNum(Ls, key, def, label, o: any = {}) {
    const set = v => { for (const l of Ls) l[key] = v; View.request(); };
    return numInput({ value: Ls[0][key] ?? def, width: 56, ...o, live: set, onChange: v => { set(v); commit(label); } });
  },
  dashInput(values: number[][], set: (d: number[]) => void) {
    const texts = values.map(d => (d || []).join(' ')), mixed = new Set(texts).size > 1;
    const inp = h('input', { class: 'inp', style: 'flex:1;min-width:0', value: mixed ? '' : texts[0], placeholder: mixed ? '—' : 'Solid — e.g. 12 6', title: 'Dash and gap lengths in pixels, separated by spaces. Empty = a solid line.', spellcheck: 'false' });
    inp.onchange = () => { set(parseDash(inp.value)); commit('Dashes'); Props.build(); View.request(); };
    inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); };
    return inp;
  },
  addPaintButton(Ls, kind) {
    const label = kind === 'fill' ? 'Add another fill' : 'Add another stroke';
    const b = h('button', { class: 'btn sm', title: label + ' on top', onclick: e => { e.stopPropagation(); for (const l of Ls) addPaint(l, kind); commit(label); UI.refreshAll(); View.request(); } }, '+ ' + (kind === 'fill' ? 'Fill' : 'Stroke'));
    return h('span', { class: 'act' }, b);
  },
  /** Where one stroke starts and ends along the outline (`id`: an extra stroke): a bar with a dragger at each end, then the same as boxes with keyframes. */
  trimRows(Ls, id?: number) {
    const [a, b, o] = trimProps(id), val = (n) => evalProp(Ls[0], n, S.t);
    const set = (n, v) => { for (const l of Ls) setValue(l, n, Math.round(clamp(v, 0, 100) * 100) / 100); };
    const part = h('i', { class: 'tr-part' }), ga = h('b', { class: 'tr-grip', title: 'Start: drag to move where the stroke begins (double-click: 0 %)' }), gb = h('b', { class: 'tr-grip', title: 'End: drag to move where the stroke stops (double-click: 100 %)' });
    const bar = h('div', { class: 'tr-bar', title: 'Drag the ends, or the middle to slide the whole part along' }, part, ga, gb);
    const show = () => { const s = clamp(val(a), 0, 100), e = clamp(val(b), 0, 100); ga.style.left = s + '%'; gb.style.left = e + '%'; part.style.left = Math.min(s, e) + '%'; part.style.width = Math.abs(e - s) + '%'; };
    const drag = (ev, what: 'a' | 'b' | 'both') => {
      if (ev.button !== 0) return;
      ev.preventDefault(); ev.stopPropagation();
      const w = bar.getBoundingClientRect().width || 1, x0 = ev.clientX, s0 = val(a), e0 = val(b);
      let moved = false;
      const mv = (m) => {
        let d = (m.clientX - x0) / w * 100; if (Math.abs(m.clientX - x0) < 2 && !moved) return;
        moved = true;
        if (what === 'both') { d = clamp(d, -Math.min(s0, e0), 100 - Math.max(s0, e0)); set(a, s0 + d); set(b, e0 + d); }
        else set(what === 'a' ? a : b, (what === 'a' ? s0 : e0) + d);
        show(); UI.live();
      };
      const up = () => { removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); if (moved) commit(what === 'both' ? 'Stroke part' : what === 'a' ? 'Stroke start' : 'Stroke end'); };
      addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true);
    };
    ga.onpointerdown = e => drag(e, 'a'); gb.onpointerdown = e => drag(e, 'b'); part.onpointerdown = e => drag(e, 'both');
    ga.ondblclick = () => { set(a, 0); commit('Stroke start'); show(); UI.live(); }; gb.ondblclick = () => { set(b, 100); commit('Stroke end'); show(); UI.live(); };
    this.updaters.push(show); show();
    return [h('div', { class: 'prow tr-row' }, h('span'), h('div', { class: 'pl', title: 'The part of the outline this stroke covers. Animate it for spinners and progress rings.' }, 'Start – End'), h('div', { class: 'pv' }, bar)), this.row(Ls, a, 'Start'), this.row(Ls, b, 'End'), this.row(Ls, o, 'Offset')];
  },
  /** The extra fills or strokes, each with its own header (show/hide, order, remove) and settings. */
  extraPaints(Ls, kind) {
    const ids = l => extras(l, kind).map(x => x.id).join();
    if (Ls.some(l => ids(l) !== ids(Ls[0]))) return [h('div', { class: 'unit', style: 'padding:8px 0 2px 40px;line-height:1.4' }, `The selected layers have different extra ${kind}s — select one layer to edit them.`)];
    if (kind === 'stroke') Ls.forEach(ownTrims);
    const L = Ls[0], all: any[] = [], word = kind === 'fill' ? 'Fill' : 'Stroke';
    const redo = label => { commit(label); UI.refreshAll(); View.request(); };
    const each = (id, fn) => { for (const l of Ls) fn(extras(l, kind).find(x => x.id === id), l); };
    const mini = (ic, title, run) => { const b = h('div', { class: 'ibtn', title, html: icon(ic, 12) }); b.onclick = run; return b; };
    extras(L, kind).forEach((x, i) => {
      // One block per fill or stroke: its heading drags it among the others.
      const out: any[] = [];
      const move = (to) => { for (const l of Ls) for (let k = 0; k < Math.abs(to - i); k++) movePaint(l, kind, x.id, Math.sign(to - i)); redo(`Reorder ${word.toLowerCase()}s`); };
      out.push(h('div', { class: 'paintx' + (x.hidden ? ' off' : ''), onpointerdown: e => dragBlock(e, `${word} ${x.id}`, move) }, h('b', null, `${word} ${x.id}`),
        mini(x.hidden ? 'eyeOff' : 'eye', x.hidden ? 'Show' : 'Hide', () => { const v = !x.hidden; each(x.id, e => { e.hidden = v; }); redo(`${v ? 'Hide' : 'Show'} ${word.toLowerCase()}`); }),
        mini('mfChevronUp', 'Draw it higher', () => { for (const l of Ls) movePaint(l, kind, x.id, 1); redo(`Reorder ${word.toLowerCase()}s`); }),
        mini('chevronDown', 'Draw it lower', () => { for (const l of Ls) movePaint(l, kind, x.id, -1); redo(`Reorder ${word.toLowerCase()}s`); }),
        mini('x', `Remove this ${word.toLowerCase()}`, () => { for (const l of Ls) removePaint(l, kind, x.id); redo(`Remove ${word.toLowerCase()}`); })));
      out.push(...this.paintRows(Ls, paintProp(kind, x.id)));
      if (kind === 'stroke') {
        const opt = (key, label, opts) => {
          const vals = new Set(Ls.map(l => String(extras(l, kind).find(e => e.id === x.id)?.[key] ?? ''))), mixed = vals.size > 1;
          return this.prow(label, [dd([...(mixed ? [[MIXED, '— mixed —']] : []), ['', 'Same as main'], ...opts], mixed ? MIXED : [...vals][0], v => { if (v === MIXED) return; each(x.id, e => { if (v === '') delete e[key]; else e[key] = key === 'under' ? v === '1' : v; }); redo(label); })]);
        };
        const under = Ls.map(l => extras(l, kind).find(e => e.id === x.id));
        out.push(this.row(Ls, widthProp(x.id), 'Width'),
          Ls.every(l => l.type !== 'text') ? opt('align', 'Position', [['center', 'Center'], ['inside', 'Inside'], ['outside', 'Outside']]) : null,
          opt('join', 'Corners', [['round', 'Round'], ['miter', 'Sharp (miter)'], ['bevel', 'Bevel']]),
          Ls.every(l => l.type !== 'text') ? opt('cap', 'Ends', [['round', 'Round'], ['butt', 'Flat'], ['square', 'Square']]) : null,
          this.prow('Dashes', [this.dashInput(under.map((e, i) => e?.dash ?? Ls[i].dash ?? []), d => each(x.id, e => { e.dash = d; }))]),
          this.prow('Order', [dd([['', 'Same as main'], ['0', 'Above the fill'], ['1', 'Below the fill']], x.under == null ? '' : x.under ? '1' : '0', v => { each(x.id, e => { if (v === '') delete e.under; else e.under = v === '1'; }); redo('Stroke order'); })]),
          ...(Ls.every(l => l.type !== 'text') ? this.trimRows(Ls, x.id) : []));
      }
      out.push(...paintFxRows(Ls, kind, x.id));
      all.push(h('div', { class: 'fxblock', 'data-k': kind }, ...out.filter(Boolean)));
    });
    return all;
  },
  /** One fill or stroke: VectorForge's color selector (None · Color · Gradient · Pattern · Image), see paint-editor.ts. */
  paintRows(Ls, name) {
    Ls = [].concat(Ls); const L = Ls[0];
    const ed = paintEditor(this, Ls, name);
    const row = h('div', { class: 'prow' }, this.kd(Ls, name), h('div', { class: 'pl' }, PD[name].label), ed.head);
    let lastSig = JSON.stringify(evalProp(L, name, S.t));
    this.updaters.push(() => { row.classList.toggle('mixed', this.mixedOf(Ls, name)); const v = evalProp(L, name, S.t), sg = JSON.stringify(v); if (sg !== lastSig && !numScrubbing && !draggingStop() && !ColorPop.el) { lastSig = sg; if (!ed.body.contains(document.activeElement) && !ed.head.contains(document.activeElement)) ed.rebuild(); } });
    return [row, ed.body];
  },
};
