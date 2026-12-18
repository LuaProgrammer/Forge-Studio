import { BRAND } from '../brand';
// PROPERTIES: one panel. Its sections follow what was picked last: a layer, its mask or an effect (with the brush, alpha and
// stencil only where strokes land), a decal, or a tool with settings of its own.
import { FILTER_CTLS, CFX_DEFAULTS } from '../layers/contentfx';
import { NEW_MASK_FILTERS } from '../layers/masks';
import { levelsEditor } from './levelswidget';
import { levelsHistogram, levelsInputRev } from '../layers/levelshist';
import { procGrid, procGear } from '../painting/procpanel';
import { displayUrl } from '../painting/procbrush';
import { pickScreenColor } from './colorpicker';
import { xfOf, xfIsIdentity, XF0, type LayerXf } from '../layers/layerxf';
import { procDisplayUrl, isProc, procMaterial, procDef, procDefaults, procSize, type ProcSettings } from '../proc/procmat';
import { SEL, selectAll, deselect, invertSelection, growSelection, fillSelection } from '../painting/selection';
import { S, S0, CH, Ch, CH_LABEL, CH_DOT, FillLayer, FolderLayer, Layer, MaskEffect, BLENDS, MASK_BLEND_MENU, maskBlendValue, EFFECT_LABEL, activeLayer, activeEffect, allLayers, findLayer, type PathMode, toolLock, pick, pickTool, ownTool } from '../core/state';
import { markAll, meshMaps, G } from '../core/core';
import { bakeSelected } from '../baking/bake';
import { editLayer, commitParamEdit, channelHasMap, markMaskDirty, defaultFill, EFFECT_DEFAULTS, syncLayerTextures, channelMapUrl, colorLinkOf, fillColorHex, plainTiling } from '../layers/layers';
const FILL0 = defaultFill();
const PROJ0 = { scale: FILL0.scale, rotation: FILL0.rotation, offsetU: FILL0.offsetU, offsetV: FILL0.offsetV, sharpness: FILL0.sharpness };
import { needsMeshMap, GEN_INPUTS } from '../layers/masks';
import { applyPath, removeLastPathPoint, path, pickHook, readAt, pathSnap, commitPathEdit, REC, setRecording, clearRecording, recordedCount, replayRecording, pathCurve } from '../painting/stroke';
import { offsetPath, makeVectorMask, homeOf as homeOfPath } from '../paths/paths';
import { SL, takeView, makeSlicePath, makeSliceRings } from '../paths/slice';
import { pathEdit, canLivePath, layerPaths, selectPath, deletePath, togglePathVisible, clearOrDeletePath, finishPath, bakePaths, bakeAnyPaths, applySmudgePath, modeOf } from '../paths/paths';
import { GEN_BY_ID, migrateGen, genDefaults } from '../layers/generators';
import { arcOf, fitArc, setArc, regenArc, selectAllPoints , isShape, type ShapeKind, type Arc } from '../paths/pathshape';
import { arcPlace, sunDirection, setSunDirection } from '../viewport/viewport';
import * as THREE from 'three';
import { library, matThumb as libMatThumb } from '../io/library';
import { api } from '../io/api';
import { M } from '../core/model';
import { bus, h, hexToRgb, rgbToHex, randKey } from '../util';
import { panelSearch, filterPanel } from './panelsearch';
import { showPanel } from './dock';
import { FG, setFillGizmoTarget, sync as syncFillGizmo } from '../layers/fillgizmo';
import { filterBar, type FilterTab } from '@forge/controls/filterbar';
import { paletteStrip } from './palettes';
import { flipRow, numRow, spaceTag, sortSections, textRow, slider, colorRow, selectRow, toggleRow, seg, section, group, iconBtn, btn, note, tips, keyRows, emptyState, refreshWidgets, dial, sub, soloable, showMenu, helpTip, showMenuBeside, iconDropdown } from './widgets';
import { ASSET_MIME } from '../layers/layerspanel';
import { icon } from './icons';
import { toast } from './toast';
import * as C from './commands';
import { decalSections, textControls, decalLayerSection } from '../decals/decalpanel';
import { DEC, decalHomeOf, isDecalLayer, selectDecalQuiet, type Decal } from '../decals/decals';
import { selectedLayers } from '../layers/multi';
import { linkedInOtherSets } from '../layers/sets';
import { geoSection } from '../layers/geopanel';
import { hideSection } from './hidepanel';
import { GL, updateGradient, applyGradient, cancelGradient } from '../painting/gradlive';
import { gradientEditor } from './gradient';
import { paintToolSections, screenStencilSection, pressureCurveEditor } from '../painting/painttools';
import { cfxSections } from '../layers/cfxpanel';
import { toneOf, TONE0, type LayerTone } from '../layers/contentfx';
import { pickerButton, pickHint, openPicker, closePicker, type PickItem } from '../library/assetpicker';
import { embedBlobs, getTex } from '../core/textures';
import { PREFS, setPrefs, keepPrefs } from '../core/prefs';
import { findFxAsset, fxThumb, generatorAssets, filterAssets, generatorLabel, filterLabel, generatorParams } from '../library/fxassets';
import { hasGeoMask } from '../layers/geomask';

let root: HTMLElement; let title: HTMLElement; let preview: HTMLElement;   // title: where the selection is named
const pct = (v: number) => Math.round(v * 100) + '';
let tab = 'brush';
try { tab = localStorage.getItem('sp.ptab') || 'brush'; } catch { /* */ }

export function mountProperties(head: HTMLElement, prev: HTMLElement, body: HTMLElement) {
  root = body; title = head; preview = prev;
  // Alt+click a heading: open that section and fold all the others
  root.addEventListener('click', (e) => {
    const hd = (e.target as HTMLElement).closest('.vsec-h'); if (!e.altKey || !hd || (e.target as HTMLElement).closest('button, input, .sec-grip')) return;
    e.stopPropagation(); e.preventDefault(); const me = hd.parentElement!;
    for (const x of root.querySelectorAll<HTMLElement>(':scope > section.sec')) if (x.classList.contains('closed') === (x === me)) x.querySelector<HTMLElement>(':scope > .vsec-h')!.click();
  }, true);
  for (const ev of ['layers', 'layer-props', 'tool', 'brush', 'project', 'texset', 'mode', 'sun', 'display-panel', 'selection']) bus.on(ev, schedule);
  for (const ev of ['tex-loaded', 'library', 'mesh-maps']) bus.on(ev, scheduleIdle);
  bus.on('history', () => { refreshWidgets(); drawPreviews(); });
  bus.on('brush-material', () => { refreshWidgets(); drawPreviews(); });
  let wasArc = false;
  bus.on('path', () => {
    const c = root.querySelector('.path-count'); if (c) c.textContent = pathCount();
    // an arc made, undone or freed elsewhere swaps the Shape controls; arc drags in the viewport move the sliders
    const isArc = !!arcOf(); if (isArc !== wasArc) { wasArc = isArc; if (S.tool === 'path') schedule(); } else if (isArc) refreshWidgets();
  });
  bus.on('paths', schedule); bus.on('geo', schedule); bus.on('gradient-live', () => { if (S.tool === 'gradient' && !!GL.cur !== gradWasLive) { gradWasLive = !!GL.cur; schedule(); } }); bus.on('gradient-edit', () => { if (S.tool === 'gradient') schedule(); }); bus.on('hidden-parts', () => { if (S.tool === 'hide') schedule(); }); bus.on('texset-switch', schedule); bus.on('decal-sel', schedule); bus.on('decal-moved', () => refreshWidgets());
  bus.on('recorder', schedule);
  render();
}
/** The ≡ beside the search: fold or open every section shown, show every tab. */
export function propMenu(): HTMLElement {
  const all = (open: boolean) => { for (const x of root.querySelectorAll<HTMLElement>(':scope > section.sec:not(.ft-hide)')) if (x.classList.contains('closed') === open) x.querySelector<HTMLElement>(':scope > .vsec-h')!.click(); };
  const b = iconBtn('menu', 'Fold or open every section', () => showMenuBeside([
    { label: 'Fold all sections', icon: 'chevronDown', run: () => all(false) }, { label: 'Open all sections', icon: 'chevron', run: () => all(true) },
    { sep: true }, { label: 'Show every section (All)', icon: 'sliders', run: () => { keepPrefs({ propTabs: {} }); render(); } },
  ], b), 'mini');
  b.classList.add('prop-menu'); return b;
}
// ---------------------------------------------------------------- quick search (ui/palette.ts)
export interface SettingHit { label: string; where: string; sec: string; group?: string }
/** Every setting Properties shows for the current selection, folded or behind another tab too. */
export function settingEntries(): SettingHit[] {
  if (!root) return [];
  const out: SettingHit[] = []; const seen = new Set<string>();
  for (const sec of root.querySelectorAll<HTMLElement>(':scope > section.sec')) {
    const st = sec.querySelector(':scope > .vsec-h .vsec-t')?.textContent?.trim() || ''; if (!st) continue;
    const add = (label: string, group?: string) => { label = label.replace(/\s+/g, ' ').trim(); const k = st + '|' + label; if (!label || label.length > 60 || seen.has(k)) return; seen.add(k); out.push({ label, where: group ? st + ' › ' + group : st, sec: st, group }); };
    add(st);
    for (const el of sec.querySelectorAll<HTMLElement>('.sl-lab .sl-t, label.sl-lab, .sl-lab, .tg-lab, .numrow-lab .sl-t, .sg-t, .sub-h')) {
      const g = el.closest('.subgrp')?.querySelector(':scope > .sg-h .sg-t')?.textContent?.trim();
      add(el.matches('.sl-lab') ? (el.querySelector('.sl-t')?.textContent || el.textContent || '') : el.textContent || '', el.matches('.sg-t') ? undefined : g);
    }
  }
  return out;
}
/** Show one setting: Properties in view, every tab, its section and group open, scrolled to it and lit for a moment. */
export function revealSetting(x: SettingHit) {
  showPanel('properties');
  if (PREFS.propTabs?.[viewKind] && PREFS.propTabs[viewKind] !== 'all') { keepPrefs({ propTabs: { ...PREFS.propTabs, [viewKind]: 'all' } }); render(); }
  const sec = [...root.querySelectorAll<HTMLElement>(':scope > section.sec')].find((s) => s.querySelector(':scope > .vsec-h .vsec-t')?.textContent?.trim() === x.sec); if (!sec) return;
  if (sec.classList.contains('closed')) sec.querySelector<HTMLElement>(':scope > .vsec-h')!.click();
  const all = [...sec.querySelectorAll<HTMLElement>('.sl, .tg, .numrow, .subgrp, .sub-h, .row')];
  const row = x.label === x.sec ? sec : all.find((r) => (r.matches('.subgrp') ? r.querySelector(':scope > .sg-h .sg-t')?.textContent?.trim() : (r.querySelector('.sl-t, .tg-lab, .sl-lab') || r).textContent?.replace(/\s+/g, ' ').trim()) === x.label) ?? sec;
  for (let g = row.closest('.subgrp') as HTMLElement | null; g; g = g.parentElement?.closest('.subgrp') as HTMLElement | null) if (g.classList.contains('closed')) g.querySelector<HTMLElement>(':scope > .sg-h')!.click();
  if (row.matches('.subgrp.closed')) row.querySelector<HTMLElement>(':scope > .sg-h')!.click();
  requestAnimationFrame(() => { row.scrollIntoView({ block: 'center' }); row.classList.remove('qs-lit'); void row.offsetWidth; row.classList.add('qs-lit'); setTimeout(() => row.classList.remove('qs-lit'), 1400);
    row.querySelector<HTMLElement>('input:not([type=checkbox]), .sl-track, button')?.focus?.({ preventScroll: true }); });
}
/** The search field above the sections. */
export const propSearch = panelSearch('Search properties', () => { render(); root.scrollTop = 0; });
const TOOL_NAMES: Record<string, string> = { select: 'Select', brush: 'Paint', eraser: 'Eraser', path: 'Paint along path', poly: 'Polygon fill', gradient: 'Gradient', cfill: 'Fill by color', hide: 'Hide parts', decal: 'Decals and text', sun: 'Sun light', geo: 'Geometry mask', picker: 'Material picker' };
/** Tool option widgets call this after a change that alters what is shown. */
const renderTool = () => schedule();

let t: any = 0;
// While a control in the panels is held (a slider being dragged), rebuilding them would take the slider away from
// under the pointer: wait until it is let go.
let held = false; let pendingRender = false;
window.addEventListener('pointerdown', (e) => { const el = e.target as HTMLElement; if (el?.closest && root?.contains(el)) held = true; }, true);
const release = () => { if (!held) return; held = false; if (pendingRender) { pendingRender = false; schedule(); } };
window.addEventListener('pointerup', release, true); window.addEventListener('pointercancel', release, true);
function schedule() { idle = false; if (held) { pendingRender = true; return; } later(); }
function later() { clearTimeout(t); t = setTimeout(() => { t = 0; if (held) pendingRender = true; else if (idle && typing()) idleWait = true; else render(); }, 0); }

// Something that finished loading by itself (a picture, the Library) must not take a box away while someone types in it:
// the panels wait until the box is left.
let idleWait = false; let idle = false;   // idle: the redraw on its way is only for something that loaded
const typing = () => { const a = document.activeElement as HTMLElement | null; return !!a && a.matches('input:not([type=checkbox]):not([type=range]), textarea, [contenteditable=true]') && !!root?.contains(a); };
function scheduleIdle() { if (held || typing()) { idleWait = true; return; } if (!t) idle = true; later(); }
const idleDone = () => setTimeout(() => { if (idleWait && !held && !typing()) { idleWait = false; schedule(); } }, 0);
window.addEventListener('focusout', idleDone); window.addEventListener('pointerup', idleDone);

type Ctx = 'paint' | 'fill' | 'folder' | 'mask' | 'effect' | 'none';
function context(): Ctx {
  const L = activeLayer(); if (!L) return 'none';
  if (S.target === 'mask' && L.mask) {
    const e = activeEffect();
    if (!e) return 'mask';
    return e.type === 'paint' ? 'paint' : 'effect';
  }
  return L.type === 'paint' ? 'paint' : L.type === 'fill' ? 'fill' : 'folder';
}
const paintingMask = () => S.target === 'mask';
const rerenderAll = () => schedule();

/** Tools that paint into whatever is selected. Their own options come first; brush, alpha and stencil only where strokes land. */
const PAINTS = new Set(['brush', 'eraser', 'path', 'poly', 'gradient', 'cfill', 'stencil', 'clone', 'smudge', 'particle']);
const TOOL_ICONS: Record<string, string> = { path: 'path', poly: 'poly', gradient: 'gradtool', cfill: 'cfill', stencil: 'projection', clone: 'clone', smudge: 'smudge', particle: 'particle', sun: 'sun', hide: 'eyeOff', geo: 'geomask', select: 'sLasso', decal: 'decal', picker: 'picker' };
const LAYER_ICONS: Record<Layer['type'], string> = { paint: 'paintLayer', fill: 'fillLayer', folder: 'folder' };

type Parts = (HTMLElement | null)[];
let seen = '';
function render() {
  const scroll = root.scrollTop;
  root.innerHTML = ''; preview.hidden = true; title.replaceChildren();
  if (toolLock.on) { root.append(h('div.empty', {}, note(toolLock.why || 'Tools are off in this mode.', 'dim'))); return; }
  if (S.mode === 'bake') { root.append(note('Baking settings are in the Baking workspace. Layers are not edited while baking.', 'dim')); return; }
  // the last thing picked wins: another selection than the one a tool was picked with turns back to the layer
  const now = [S.active, S.target, S.effect].join();
  if (pick.fresh) pick.fresh = false; else if (now !== seen) pick.tool = false;
  seen = now;
  setFillGizmoTarget(null);   // a 3D fill's section sets it again
  const parts = pick.tool && ownTool() ? toolView() : layerView();
  root.append(...(parts.filter(Boolean) as HTMLElement[])); sortSections(root);
  // the filter tabs: one kind of section at a time, remembered for each kind of selection
  for (const x of root.querySelectorAll<HTMLElement>(':scope > section.sec')) x.dataset.tab = tabFor(x);
  const kind = viewKind;
  root.classList.add('sec-cols-in');
  const bar = filterBar({ tabs: TABS, box: root, allIcon: 'sliders', get: () => PREFS.propTabs?.[kind] ?? 'all', set: (k) => keepPrefs({ propTabs: { ...(PREFS.propTabs || {}), [kind]: k } }) });
  if (bar.el) root.prepend(bar.el);
  bar.apply(!!propSearch.q());
  filterPanel(root, propSearch.q());
  root.scrollTop = scroll;
  if (!preview.hidden) drawPreviews();
}

// ---------------------------------------------------------------- filter tabs (the order never changes)
const TABS: FilterTab[] = [
  { k: 'tool', label: 'Tool', icon: 'tool' }, { k: 'mask', label: 'Mask', icon: 'mask' }, { k: 'effect', label: 'Effect', icon: 'gen' },
  { k: 'brush', label: 'Brush', icon: 'brush' }, { k: 'alpha', label: 'Alpha', icon: 'alpha' }, { k: 'texture', label: 'Texture', icon: 'uv', title: 'Show only Texture / UV: the picture itself, in 2D' },
  { k: 'projection', label: 'Projection', icon: 'projection', title: 'Show only 3D Projection / Transform: where it sits on the model' }, { k: 'material', label: 'Material', icon: 'sphere' },
  { k: 'layer', label: 'Layer', icon: 'layers', title: 'Show only the layer’s own sections: color adjustments, layer effects, UV transform' }];
/** What kind of selection is shown (each remembers its own tab). */
let viewKind = 'none';
const TAB_OF: Record<string, string> = {
  'Mask': 'mask', 'Painting into the mask': 'mask', 'Mask value': 'mask',
  'Brush': 'brush', 'Alpha': 'alpha', 'Screen stencil': 'alpha',
  'Texture / UV': 'texture', '3D Projection / Transform': 'projection',
  'Material': 'material', 'Material parameters': 'material', 'Adjustments': 'material', 'Finish': 'material', 'SVG colors': 'material',
  'Color adjustments': 'layer', 'Layer effects': 'layer', 'Layer UV transform': 'layer', 'Folder': 'layer', 'Anchor point': 'layer', 'Geometry mask': 'layer', 'Decal layer': 'layer',
};
function tabFor(sec: HTMLElement): string {
  const t = sec.querySelector(':scope > .vsec-h .vsec-t')?.textContent?.trim() ?? '';
  return TAB_OF[t] ?? (viewKind === 'effect' ? 'effect' : 'tool');
}

/** The line over the sections: what they belong to (each step of the way selects itself) and what kind of thing it is. */
function headline(ic: string, path: { l: string; go?: () => void }[], kind = '') {
  title.replaceChildren(h('span.ph-ic', { html: icon(ic, 14) }), h('span.ph-path', {}, ...path.flatMap((x, i) => [i ? h('i', { text: '›' }) : null,
    i < path.length - 1 && x.go ? h('button', { type: 'button', text: x.l, title: `Select ${x.l}`, onclick: x.go }) : h('b', { text: x.l, title: x.l })]).filter(Boolean) as HTMLElement[]), kind ? h('span.ph-kind', { text: kind }) : '');
}

/** A tool whose settings don't belong to a layer. */
function toolView(): Parts {
  const L = activeLayer(), t = S.tool, name = TOOL_NAMES[t] || 'Tool';
  viewKind = 'tool-' + t;
  if (t === 'decal') {
    if (DEC.sel) return decalView(DEC.sel);
    viewKind = 'next-decal';
    headline('decal', [{ l: 'Next decal' }], S.target === 'mask' && L?.mask ? 'Goes into the mask' : 'Decals and text'); return decalSections(renderTool);
  }
  headline(TOOL_ICONS[t] || 'tool', [{ l: name }, ...(t === 'geo' && L ? [{ l: L.name }] : [])], 'Tool');
  return t === 'geo' ? [geoSection(L)] : t === 'hide' ? [hideSection()] : t === 'sun' ? [sunSection()]
    : t === 'select' ? [section('Select', selectSection(), { id: 'tool' }), paintMaterialSection()] : [note('Click the model to pick up its material.', 'dim')];
}
/** The way back to the settings of a tool like Sun light, while a layer's are shown. */
function toolLink(): HTMLElement | null {
  if (!ownTool() || S.tool === 'picker') return null;
  const b = h('button.tool-link', { type: 'button', title: 'Show the settings of the tool you are using instead of the layer’s', html: icon(TOOL_ICONS[S.tool] || 'tool', 13) + `<span>${S.tool === 'decal' ? 'Settings for the next decal' : TOOL_NAMES[S.tool] + ' settings'}</span>` });
  b.addEventListener('click', () => { pickTool(); schedule(); }); return b;
}

/** A decal: its picture, its place, its material and finish; on a layer of its own also that layer's settings. */
function decalView(d: Decal): Parts {
  viewKind = 'decal';
  const home = decalHomeOf(d), L = home?.L ?? activeLayer(), own = !!L && isDecalLayer(L) && !home?.e;
  headline(d.src.kind === 'text' ? 'text' : 'decal', [...(L && (!own || L.name !== d.name) ? [{ l: L.name, go: () => C.select(L) }] : []), ...(home?.e ? [{ l: 'Mask', go: () => C.select(L, 'mask') }] : []), { l: d.name }], home?.e ? 'Decal in the mask' : own ? 'Decal layer' : 'Decal');
  return [...decalSections(renderTool), ...(own ? [toneSection(L!), ...cfxSections(L!, schedule), decalLayerSection(L), moved(L!), ...extras(L!)] : [])];
}
/** Layer UV transform where Texture / UV already does the everyday job: only once it is in use, or when it is searched for. */
const moved = (L: Layer) => (!xfIsIdentity(xfOf(L)) || propSearch.q() ? transformSection(L) : null);
/** What a layer may also have, folded at the end: an anchor point, parts it doesn't reach. */
const extras = (L: Layer): Parts => [L.anchor ? anchorSection(L) : null, hasGeoMask(L) ? geoSection(L, false) : null];

/** What is selected in Layers. */
function layerView(): Parts {
  const L = activeLayer(); const ctx = context(); const e = activeEffect(); const inMask = paintingMask();
  viewKind = !L || ctx === 'none' ? 'none' : inMask ? (ctx === 'effect' ? 'effect' : 'mask') : ctx;
  if (!L || ctx === 'none') { headline('layers', [{ l: 'Nothing selected' }]); return [toolLink(), emptyState('paintLayer', 'No layer selected', 'Select a layer to see its settings.')]; }
  // painting tools: their own options always (they decide what the next stroke does)
  const paints = PAINTS.has(S.tool), own = paints && !(ctx === 'folder') ? toolOwn() : [];
  const parts: Parts = [toolLink(), multiNote(L)];
  if (ctx === 'paint' && !inMask && isDecalLayer(L)) {
    // its decal is selected along with it (quietly: the tool stays)
    const ds = ((L as any).decals as Decal[] | undefined) || [], d = DEC.sel && ds.includes(DEC.sel) ? DEC.sel : ds[0] ?? null;
    if (d) { selectDecalQuiet(d); return [...parts.filter((x) => x && !x.matches('.tool-link')), ...decalView(d)]; }
    headline('decal', [{ l: L.name }], 'Decal layer'); return [...parts, note('This decal layer has no decal any more.', 'dim'), decalLayerSection(L), toneSection(L), ...cfxSections(L, schedule), moved(L), ...extras(L)];
  }
  const self = { l: L.name, go: () => C.select(L) };
  if (inMask) {
    const kind = ctx === 'effect' ? (e!.name && e!.name !== EFFECT_LABEL[e!.type] ? EFFECT_LABEL[e!.type] : 'Mask effect') : 'Mask';
    headline('mask', [self, { l: 'Mask', go: () => C.select(L, 'mask') }, ...(e ? [{ l: e.name || EFFECT_LABEL[e.type] }] : [])], kind);
    if (ctx === 'effect') return [...parts, ...own, ...(own.length ? [maskValueSection()] : []), ...effectSections(L, e!)];
    return [...parts, ...(paints ? paintColumn(own, [maskSection(L, true)], []) : [maskSection(L, false)])];
  }
  headline(LAYER_ICONS[L.type], [self], ctx === 'paint' ? 'Paint layer' : ctx === 'fill' ? 'Fill layer' : 'Folder');
  if (ctx === 'paint') return [...parts, ...(paints ? paintColumn(own, [], [paintMaterialSection()]) : []), toneSection(L), ...cfxSections(L, schedule), transformSection(L), ...extras(L)];
  if (ctx === 'fill') return [...parts, ...own, ...(own.length ? [maskValueSection()] : []), ...fillSections(L as FillLayer), toneSection(L), ...cfxSections(L, schedule), moved(L), ...extras(L)];
  return [...parts, folderSection(L as FolderLayer), transformSection(L), ...extras(L)];
}
/** Several layers at once, or one that is linked to others: what a change here reaches. */
function multiNote(L: Layer): HTMLElement | null {
  const nSel = selectedLayers().length, twins = linkedInOtherSets(L).length; if (nSel < 2 && !twins) return null;
  return h('div.multibar', {}, h('b', { text: nSel > 1 ? `${nSel} layers selected` : 'Linked layer' }),
    h('span', { text: [nSel > 1 ? `Changes here reach every selected layer: blend, opacity and visibility on all of them, ${L.type === 'fill' ? 'fill settings on the fill layers' : L.type === 'folder' ? 'folder settings on the folders' : 'paint settings on the paint layers'}.` : '', twins ? 'The same layer in other texture sets changes with it.' : ''].filter(Boolean).join(' ') }));
}

/** An anchored layer's anchor point (like Substance's anchor properties): its name, and everything that reads it. */
function anchorSection(L: Layer) {
  const users = C.anchorUsers(L);
  const rows = users.map((u) => {
    const ok = C.anchorState(L.id, u.L) === 'ok';
    const r = h('button.anchor-use' + (ok ? '' : '.broken'), { type: 'button', title: ok ? 'Select it' : 'Broken: this reader is below the anchor point (anchors only feed layers above them)' },
      h('span.au-ic', { html: icon(u.e ? 'mask' : 'fillLayer', 13) }), h('span.au-name', { text: u.L.name }), h('em', { text: u.what + (u.ch ? ' · ' + CH_LABEL[u.ch as Ch] : '') + (ok ? '' : ' · broken') }));
    r.addEventListener('click', () => (u.e ? C.select(u.L, 'mask', u.e.id) : C.select(u.L)));
    return r;
  });
  return section('Anchor point', [
    textRow('Name', () => C.anchorLabel(L), (v: string) => { editLayer(L, 'rename anchor'); (L as any).anchorName = v.trim() || L.name; commitParamEdit(); bus.emit('layers'); }, 'The name references show (it starts as the layer’s name)'),
    tips([`Captures the stack as it looks ${L.type === 'folder' ? 'after everything in this folder' : 'at this layer'}: every channel, and the layer’s mask.`,
      'Layers above can read it: a fill layer’s channel, a Fill or Anchor reference mask effect, or Micro details in edge and dirt generators.',
      'A reader below the anchor gets nothing (the reference breaks until it is moved back above).']),
    sub('Used by'), users.length ? h('div.anchor-uses', {}, ...rows) : note('Nothing reads it yet.', 'dim'),
    h('div.row', {}, btn('Remove anchor point', () => C.toggleAnchor(L), 'small ghost')),
  ], { id: 'anchor', startCollapsed: true });
}
/** The active painting tool's own options (none for the brush and the eraser: theirs is the brush itself). */
function toolOwn(): HTMLElement[] {
  if (S.tool === 'path' || S.tool === 'poly' || S.tool === 'gradient' || S.tool === 'cfill') return [toolSection()];
  return ['stencil', 'clone', 'smudge', 'particle'].includes(S.tool) ? paintToolSections(render) : [];
}
/** Where strokes land: the tool's own options, the mask when that is what is painted, then brush, alpha, stencil and material. */
function paintColumn(own: HTMLElement[], mask: HTMLElement[], material: HTMLElement[]): HTMLElement[] {
  const brush = S.tool !== 'poly' && S.tool !== 'gradient' && S.tool !== 'cfill';
  if (brush) preview.hidden = false;
  return [...own, ...mask, ...(brush ? [...brushSections(), alphaSection(), screenStencilSection(render)] : []), ...material];
}

/** Color of a paint or fill layer: as it is, in grayscale or tinted, then hue, saturation and value. */
function toneSection(L: Layer) {
  const t = toneOf(L);
  const set = (label: string, fn: (x: LayerTone) => void, rerender = false) => { editLayer(L, label); const x = toneOf(L); fn(x); (L as any).tone = x; L.thumbDirty = true; markAll(); if (rerender) { commitParamEdit(); schedule(); } };
  const S1 = (label: string, k: 'hue' | 'sat' | 'val', o: { min: number; max: number; step?: number; fmt: (v: number) => string }) =>
    slider({ label, ...o, def: (TONE0 as any)[k], get: () => (toneOf(L) as any)[k], set: (v: number) => set(label.toLowerCase(), (x) => { (x as any)[k] = v; }) });
  return section('Color adjustments', [
    seg([{ v: 'original', l: 'Original', icon: 'toneOrig' }, { v: 'gray', l: 'Grayscale', icon: 'toneGray' }, { v: 'tint', l: 'Tint', icon: 'toneTint' }], () => t.mode, (v) => set('color mode', (x) => { x.mode = v as LayerTone['mode']; }, true)),
    t.mode === 'tint' ? colorRow('Tint', () => toneOf(L).tint, (v) => set('tint', (x) => { x.tint = v; }), { def: TONE0.tint }) : null,
    S1('Hue', 'hue', { min: -180, max: 180, step: 1, fmt: (v) => Math.round(v) + '°' }),
    S1('Saturation', 'sat', { min: 0, max: 2, fmt: pct }),
    S1('Value', 'val', { min: -1, max: 1, fmt: (v) => (v > 0 ? '+' : '') + Math.round(v * 100) }),
    h('div.row', {}, btn('Reset color', () => set('reset color', (x) => Object.assign(x, TONE0), true), 'small ghost')),
    note(L.type === 'fill' ? 'Changes this layer’s base color as it is blended in (works with plain colors and materials).' : 'Changes the color of everything painted on this layer, without repainting it.', 'dim'),
  ].filter(Boolean) as HTMLElement[], { id: 'tone', summary: () => { const x = toneOf(L); return x.mode === 'original' ? (x.hue || x.sat !== TONE0.sat || x.val ? 'adjusted' : 'original') : x.mode === 'gray' ? 'grayscale' : 'tint'; } });
}

function sunSection() {
  return section('Sun light', [
    keyRows([['drag the sun', 'Move it over the dome around the model'], ['click the model', 'Shine straight onto that spot'], ['Shift+right drag', 'From any tool: swing the sun (sideways turns it, up and down raises it)']]),
    slider({ label: 'Strength', min: 0, max: 4, def: S0.disp.light, get: () => S.disp.light, set: (v) => { S.disp.light = v; C.applyDisplay(); } }),
    toggleRow('Follow the camera', () => !!S.disp.sunCam, (v) => { const dir = sunDirection(); S.disp.sunCam = v; setSunDirection(dir); renderTool(); }, 'The sun keeps its angle to your view, like a light over your shoulder: whatever you look at stays lit while you orbit'),
    S.disp.sunCam
      ? slider({ label: 'Side', min: -180, max: 180, step: 1, def: 35, get: () => S.disp.sunCamAz, set: (v) => { S.disp.sunCamAz = v; C.applyDisplay(); }, fmt: (v) => (v === 0 ? 'behind you' : Math.abs(v) >= 179 ? 'in front' : (v > 0 ? 'right ' : 'left ') + Math.abs(Math.round(v)) + '°'), title: 'Where the light comes from, seen from the camera' })
      : slider({ label: 'Direction', min: -180, max: 180, step: 1, def: 34, get: () => Math.round(((THREE.MathUtils.radToDeg(S.disp.sunAz) + 540) % 360) - 180), set: (v) => { S.disp.sunAz = THREE.MathUtils.degToRad(v); C.applyDisplay(); }, fmt: (v) => v + '°' }),
    S.disp.sunCam
      ? slider({ label: 'Height', min: -85, max: 89, step: 1, def: 30, get: () => S.disp.sunCamEl, set: (v) => { S.disp.sunCamEl = v; C.applyDisplay(); }, fmt: (v) => v + '°' })
      : slider({ label: 'Height', min: -85, max: 89, step: 1, def: S0.disp.sunEl, get: () => S.disp.sunEl, set: (v) => { S.disp.sunEl = v; C.applyDisplay(); }, fmt: (v) => v + '°' }),
    S.disp.sunCam ? null : toggleRow('Turn with the environment', () => S.disp.sunFollowEnv !== false, (v) => { S.disp.sunFollowEnv = v; C.applyDisplay(); }, 'Ctrl + Shift + right-drag turns the environment'),
    toggleRow('Show the sun gizmo', () => S.disp.sunGizmo !== false, (v) => { S.disp.sunGizmo = v; C.applyDisplay(); }),
  ].filter(Boolean) as HTMLElement[], { id: 'tool-sun' });
}

// ---------------------------------------------------------------- previews (stroke + material ball)
function drawPreviews() {
  if (!preview || preview.hidden) return;
  const sc = preview.querySelector<HTMLCanvasElement>('.pv-stroke')!; const mc = preview.querySelector<HTMLCanvasElement>('.pv-mat')!;
  const B = S.brush;
  // stroke: stamp an S-curve
  { const W = sc.width = sc.clientWidth * devicePixelRatio || 260, H = sc.height = sc.clientHeight * devicePixelRatio || 120; const ctx = sc.getContext('2d')!; ctx.clearRect(0, 0, W, H);
    const rad = Math.max(3, Math.min(H * 0.22, 4 + B.size * 0.25)) * devicePixelRatio;
    const alpha = B.alpha?.tex?.image as any;
    const pts: [number, number][] = []; for (let i = 0; i <= 120; i++) { const u = i / 120; pts.push([W * (0.08 + 0.84 * u), H * (0.5 + 0.28 * Math.sin(u * Math.PI * 2.2))]); }
    let acc = 0; const step = Math.max(1, rad * 2 * B.spacing);
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; const d = Math.hypot(x1 - x0, y1 - y0); acc += d;
      if (acc < step) continue; acc = 0;
      const pr = B.pressureSize ? 0.4 + 0.6 * Math.sin((i / pts.length) * Math.PI) : 1; const r = rad * pr;
      ctx.globalAlpha = Math.min(1, B.flow * 0.85);
      ctx.save(); ctx.translate(x1, y1); ctx.rotate((-B.angle * Math.PI) / 180); ctx.transform(B.stretch ?? 1, 0, -(B.skew ?? 0), 1, 0, 0);
      if (alpha) { ctx.filter = 'invert(0)'; ctx.drawImage(alpha, -r, -r, r * 2, r * 2); }
      else { const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, '#eee'); g.addColorStop(Math.max(0.01, B.hardness * 0.98), '#eee'); g.addColorStop(1, 'rgba(238,238,238,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  // material ball
  { const W = mc.width = mc.clientWidth * devicePixelRatio || 120, H = mc.height = mc.clientHeight * devicePixelRatio || 120; const ctx = mc.getContext('2d')!; ctx.clearRect(0, 0, W, H);
    const r = Math.min(W, H) * 0.44, cx = W / 2, cy = H / 2;
    let col = S.ch.color.v, rough = S.ch.rough.v, metal = S.ch.metal.v, emis = S.ch.emis.on ? S.ch.emis.v : 0;
    if (paintingMask()) { const v = Math.round(S.brush.maskValue * 255); col = `rgb(${v},${v},${v})`; rough = 0.6; metal = 0; emis = 0; col = rgbToHex(v / 255, v / 255, v / 255); }
    const [R, G, Bc] = hexToRgb(col);
    const hi = metal > 0.5 ? '#ffffff' : rgbToHex(Math.min(1, R * 1.3 + 0.18), Math.min(1, G * 1.3 + 0.18), Math.min(1, Bc * 1.3 + 0.18));
    const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.05, cx, cy, r);
    g.addColorStop(0, hi); g.addColorStop(Math.min(0.9, 0.12 + rough * 0.6), col); g.addColorStop(1, rgbToHex(R * 0.18, G * 0.18, Bc * 0.18));
    if (emis > 0) { ctx.shadowColor = col; ctx.shadowBlur = 22 * emis * devicePixelRatio; }
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  }
}

// ---------------------------------------------------------------- paint tabs
/** Edge brush: brush / eraser strokes only land on the edges or cavities of the baked curvature. */
/** Edges only, inside Brush: its switch is on the group's heading. */
function edgeRows(): HTMLElement[] {
  const E = S.brush.edge ?? (S.brush.edge = { ...S0.brush.edge });
  const has = !!meshMaps.curvature; const off = () => !E.on;
  return [h('div.row.between', {}, h('span.dim', { text: 'Paint lands only on sharp edges or cavities.' }), helpTip(() => h('div', {},
      tips(['With <b>Edges only</b> on, the brush and eraser paint just the sharp edges (or the cavities) under them: scrub over a corner and only the corner takes paint.',
        'It reads the texture set’s baked <b>curvature</b> map. <b>Level</b> is how sharp a spot must be; <b>Softness</b> fades in the spots just below it.'])), 'Edges only', 'How to use')),
    E.on && !has ? h('div.row.between', {}, h('span.warn', { text: 'Needs a baked curvature map.' }), btn('Bake curvature', () => { void bakeSelected(['curvature']).then(() => renderTool()); }, 'small', 'Bake only the curvature map of this texture set')) : null,
    h('div.row', {}, h('label', { text: 'Where' }), seg([{ v: 'edges', l: 'Edges', title: 'Convex edges and corners' }, { v: 'cavities', l: 'Cavities', title: 'Creases and inner corners' }, { v: 'both', l: 'Both' }], () => E.mode, (v) => { E.mode = v as any; })),
    slider({ label: 'Level', min: 0, max: 100, step: 1, def: S0.brush.edge.level, get: () => E.level, set: (v) => (E.level = v), fmt: (v) => v + '%', disabled: off, title: 'How sharp an edge must be to take paint (higher: only the sharpest)' }),
    slider({ label: 'Softness', min: 0, max: 100, step: 1, def: S0.brush.edge.soft, get: () => E.soft, set: (v) => (E.soft = v), fmt: (v) => v + '%', disabled: off, title: 'Fade in the edges just below the level instead of a hard cut' }),
  ].filter(Boolean) as HTMLElement[];
}
const pctS = (v: number) => Math.round(v * 100) + ' %';
/** Brush: what most strokes change stays in view; the rest folds into groups that say what is in them. */
function brushSections() {
  const B = S.brush, E = () => S.brush.edge ?? (S.brush.edge = { ...S0.brush.edge });
  const S1 = (label: string, o: any) => slider({ label, ...o, set: (v: number) => { o.set(v); drawPreviews(); } });
  const n = () => recordedCount();
  const save = iconBtn('save', 'Save the brush, its shape, the material and the tool as a brush preset (they live in the Assets panel)', (e) => { e.stopPropagation(); C.saveBrushPreset(); }, 'mini');
  return [
    section('Brush', [
      S1('Size', { min: 2, max: 400, step: 1, def: S0.brush.size, get: () => B.size, set: (v: number) => (B.size = v), fmt: (v: number) => String(v), title: PREFS.brushSpace === 'screen' ? 'Diameter in screen pixels ([ and ]). Preferences › Brush size' : 'Brush size on the model: zooming does not change what it covers ([ and ]). Preferences › Brush size' }),
      S1('Flow', { min: 0.01, max: 1, def: S0.brush.flow, get: () => B.flow, set: (v: number) => (B.flow = v), fmt: pct }),
      S1('Stroke opacity', { min: 0.01, max: 1, def: S0.brush.opacity, get: () => B.opacity, set: (v: number) => (B.opacity = v), fmt: pct, title: 'The most one stroke can cover' }),
      S1('Spacing', { min: 0.03, max: 2, def: S0.brush.spacing, get: () => B.spacing, set: (v: number) => (B.spacing = v), fmt: pct }),
      S1('Hardness', { min: 0, max: 1, def: S0.brush.hardness, get: () => B.hardness, set: (v: number) => (B.hardness = v), fmt: pct, disabled: () => !!B.alpha }),
      dial('Angle', () => B.angle, (v) => { B.angle = v; drawPreviews(); }),
      toggleRow('Follow path', () => B.followPath, (v) => (B.followPath = v), 'Rotate the stamp with the stroke direction'),
      group('Size and flow limits', [
        S1('Minimum size (%)', { min: 0, max: 1, def: S0.brush.minSize, get: () => B.minSize, set: (v: number) => (B.minSize = v), fmt: pct, title: 'Smallest size at the lightest pen pressure' }),
        S1('Minimum flow (%)', { min: 0, max: 1, def: S0.brush.minFlow, get: () => B.minFlow, set: (v: number) => (B.minFlow = v), fmt: pct, disabled: () => !B.pressureFlow }),
      ], { summary: () => `min size ${pctS(B.minSize)}`, changed: () => B.minSize !== S0.brush.minSize || B.minFlow !== S0.brush.minFlow }),
      group('Shape and jitter', [
        S1('Stretch', { min: 0.1, max: 10, step: 0.01, def: 1, curve: 'log', get: () => B.stretch ?? 1, set: (v: number) => { B.stretch = v; drawPreviews(); }, fmt: (v: number) => (Math.abs(v - 1) < 0.005 ? 'round' : v.toFixed(2) + '×'), title: 'Squash or stretch the brush along its angle: below 1 makes it thin, above 1 long (works on round brushes and alphas)' }),
        S1('Skew', { min: -2, max: 2, step: 0.01, def: 0, get: () => B.skew ?? 0, set: (v: number) => { B.skew = v; drawPreviews(); }, fmt: (v: number) => (Math.abs(v) < 0.005 ? 'none' : (v > 0 ? '+' : '') + v.toFixed(2)), title: 'Slants the brush sideways, like italic letters' }),
        S1('Size jitter', { min: 0, max: 1, def: S0.brush.sizeJitter, get: () => B.sizeJitter, set: (v: number) => (B.sizeJitter = v), fmt: pct }),
        S1('Flow jitter', { min: 0, max: 1, def: S0.brush.flowJitter, get: () => B.flowJitter, set: (v: number) => (B.flowJitter = v), fmt: pct }),
        S1('Angle jitter', { min: 0, max: 180, step: 1, def: S0.brush.angleJitter, get: () => B.angleJitter, set: (v: number) => (B.angleJitter = v), fmt: (v: number) => v + '°' }),
        S1('Position jitter', { min: 0, max: 2, def: S0.brush.posJitter, get: () => B.posJitter, set: (v: number) => (B.posJitter = v), fmt: pct }),
      ], { summary: () => [Math.abs((B.stretch ?? 1) - 1) > 0.005 ? `stretch ${(B.stretch ?? 1).toFixed(1)}×` : '', Math.abs(B.skew ?? 0) > 0.005 ? 'skew' : '', B.sizeJitter ? `size jitter ${pctS(B.sizeJitter)}` : '', B.flowJitter ? 'flow jitter' : '', B.angleJitter ? `angle ±${B.angleJitter}°` : '', B.posJitter ? 'scatter' : ''].filter(Boolean).slice(0, 2).join(', ') || 'none',
        changed: () => Math.abs((B.stretch ?? 1) - 1) > 0.005 || Math.abs(B.skew ?? 0) > 0.005 || !!(B.sizeJitter || B.flowJitter || B.angleJitter || B.posJitter) }),
      group('Surface', [
        selectRow('Alignment', [{ v: 'wrap', l: 'Tangent | Wrap' }, { v: 'camera', l: 'Camera' }], () => (B.occlusion ? 'wrap' : 'camera'), (v) => { B.occlusion = v === 'wrap'; }, 'Wrap paints only what the camera sees and follows the surface'),
        slider({ label: 'Backface culling', min: 30, max: 180, step: 1, def: S0.brush.wrap, get: () => B.wrap, set: (v) => (B.wrap = v), fmt: (v) => v + '°', title: 'How far paint wraps around edges. Lower it to stop paint reaching the back of thin parts.' }),
      ], { summary: () => `${B.occlusion ? 'Wrap' : 'Camera'}, ${B.wrap}°`, changed: () => !B.occlusion || B.wrap !== S0.brush.wrap }),
      group('Pen pressure', [
        toggleRow('Pen pressure controls size', () => B.pressureSize, (v) => { B.pressureSize = v; drawPreviews(); }),
        toggleRow('Pen pressure controls flow', () => B.pressureFlow, (v) => { B.pressureFlow = v; refreshWidgets(); }),
        pressureCurveEditor(),
      ], { summary: () => [B.pressureSize ? 'size' : '', B.pressureFlow ? 'flow' : ''].filter(Boolean).join(', ') || 'off' }),
      group('Lazy mouse', [
        S1('Lazy distance', { min: 2, max: 200, step: 1, def: S0.brush.lazyDist, get: () => B.lazyDist, set: (v: number) => (B.lazyDist = v), fmt: (v: number) => v + ' px', disabled: () => !B.lazy, title: 'How far the cursor gets ahead of the brush' }),
      ], { toggle: { get: () => !!B.lazy || (B.smoothing || 0) > 0, set: (v) => { B.lazy = v; if (!v) B.smoothing = 0; if (v && !B.lazyDist) B.lazyDist = 40; bus.emit('brush'); refreshWidgets(); }, title: 'Lazy mouse (D): the brush trails the cursor on a string, for smooth, steady lines' },
        summary: () => `${B.lazyDist} px` }),
      group('Edges only', edgeRows(), { toggle: { get: () => E().on, set: (v) => { E().on = v; renderTool(); }, title: 'Paint only lands on edges or cavities (needs the baked curvature map)' },
        summary: () => `${E().mode === 'both' ? 'edges and cavities' : E().mode}, ${E().level} %` }),
      group('2D view', [
        selectRow('UV islands', [{ v: 'each', l: 'Stay on islands, cross seams' }, { v: 'start', l: 'Only the start island' }, { v: 'free', l: 'Anywhere' }], () => B.islands ?? 'each', (v) => { B.islands = v as any; },
        'Strokes in the 2D view: each stamp paints only the UV island under it and carries on across the seams it reaches onto the island on the other side (no hard cut at seams, no paint on islands packed next to it); or only the island the stroke began on; or anywhere in the square'),
        toggleRow('Pixel brush', () => !!B.pixel, (v) => { B.pixel = v; drawPreviews(); }, 'Hard-edged stamps covering whole texels, for pixel art (in the 2D view they also sit on texel centers). Pair it with Pixel view in the 2D view’s bar'),
        toggleRow('Paint across UV seams without gaps', () => B.seamPad, (v) => { B.seamPad = v; }, 'Carries each stroke a few pixels past the edge of its UV island, so no thin unpainted line shows where the UVs are split'),
      ], { summary: () => [B.islands === 'free' ? 'anywhere' : B.islands === 'start' ? 'start island' : 'islands', B.pixel ? 'pixels' : '', B.seamPad ? '' : 'no seam padding'].filter(Boolean).join(', '),
        changed: () => (B.islands ?? 'each') !== 'each' || !!B.pixel || !B.seamPad }),
      group('Stroke recorder', recorderRows(), { summary: () => (REC.on ? 'recording' : n() ? `${n()} stroke${n() === 1 ? '' : 's'}` : 'empty'), changed: () => REC.on }),
    ], { id: 'brush', right: save, summary: () => `size ${B.size}, flow ${pctS(B.flow)}` }),
  ];
}
function recorderRows(): HTMLElement[] {
  const n = recordedCount();
  const rec = h('button.btn.small' + (REC.on ? '.rec-on' : ''), { type: 'button', html: `<span class="rec-dot"></span>${REC.on ? 'Stop recording' : 'Record strokes'}`,
    title: REC.on ? 'Stop: the strokes so far are kept' : 'Every stroke you paint on the model from now on is recorded', onclick: () => setRecording(!REC.on) });
  return [
    note(REC.on ? `Recording… ${n} stroke${n === 1 ? '' : 's'} so far. Paint on the model as usual.` : n ? `${n} recorded stroke${n === 1 ? '' : 's'}. Replay paints them with the brush and material you have now, on the selected layer (the eraser erases them).` : 'Record strokes, then replay them on any layer or texture set, or after changing the brush. Their size follows the brush size.', 'dim'),
    h('div.row', {}, rec,
      btn('Replay', () => { if (!replayRecording()) toast('Select a paint layer (or a mask) to replay on'); else toast(`Replayed ${n} stroke${n === 1 ? '' : 's'}`, 'ok'); }, 'small' + (n ? '' : ' ghost'), 'Paint the recorded strokes again (one undo step)'),
      btn('Clear', () => clearRecording(), 'small ghost', 'Forget the recorded strokes')),
  ];
}


export { pickLibraryPicture, pictureSlot } from './picslot';
import { pickLibraryPicture, pictureSlot } from './picslot';
export function alphaGrid(onPick: (id: string) => void, activeId?: string | null) {
  const items = [...(library.index?.alphas || []), ...(library.index?.decals || [])];
  if (!items.length) return note('Put grayscale brush shapes in <span class="mono">Library\\Custom Imports\\Alphas</span>.', 'dim');
  return h('div.agrid', {}, ...items.map((a) => h('button.acell' + (activeId === a.id ? '.on' : ''), { type: 'button', title: a.name, onclick: () => onPick(a.id) }, h('img', { src: api.libUrl(a.path), alt: '', loading: 'lazy' }))));
}
/** Which list the Alpha section shows: image alphas, procedural brushes or height stamps. */
let alphaTab: 'images' | 'proc' | 'stamps' = 'images';
function alphaSection() {
  const B = S.brush; const a = B.alpha; const pb = a?.proc;
  if (pb && alphaTab === 'images') alphaTab = pb.kind === 'stamp' ? 'stamps' : 'proc';
  const kindName = pb ? (pb.kind === 'stamp' ? 'Height stamp' : 'Procedural') + (B.stamp ? ' · one per click' : '') + ' · gear for settings' : a ? 'Stamp follows the surface' : 'Click to pick a shape, or drop one from the shelf';
  const pickImg = (id: string) => { const im = [...(library.index?.alphas || []), ...(library.index?.decals || [])].find((x) => x.id === id); if (im) C.setBrushAlpha(im, id.startsWith('decal') ? 'decal' : 'alpha'); };
  const slot = h('div.slot.pick' + (a ? '' : '.empty'), { role: 'button', tabindex: 0, title: 'Click to pick a shape from the Library · drop an alpha or decal from the shelf here' },
    h('span.slot-thumb', {}, a ? h('img', { src: displayUrl(a.url), alt: '' }) : h('span.round-dot')),
    h('div.slot-text', {}, h('div.slot-name', { text: a ? a.name : 'Round (soft edge)' }), h('div.slot-sub', { text: kindName })),
    h('div.row.tight', {}, pb ? procGear() : '', a ? iconBtn('close', 'Back to the round brush', () => C.setBrushAlpha(null)) : '', h('span.slot-more', { html: icon('chevronDown', 11) })));
  slot.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('button')) return; pickLibraryPicture(slot, pickImg, a?.id, 'Brush shape'); });
  slot.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes(ASSET_MIME)) { e.preventDefault(); slot.classList.add('drop'); } });
  slot.addEventListener('dragleave', () => slot.classList.remove('drop'));
  slot.addEventListener('drop', (e) => { slot.classList.remove('drop'); const id = e.dataTransfer?.getData(ASSET_MIME) || ''; const im = [...(library.index?.alphas || []), ...(library.index?.decals || [])].find((x) => x.id === id); if (im) { e.preventDefault(); C.setBrushAlpha(im, id.startsWith('decal') ? 'decal' : 'alpha'); } });
  const tabs = seg([{ v: 'images', l: 'Images', title: 'Alphas and decals from the Library' }, { v: 'proc', l: 'Procedural', title: 'Shapes, noise and scratches drawn from settings (orange gear)' }, { v: 'stamps', l: 'Stamps', title: 'Raised or sunk detail painted into Height: rivets, bolts, screws, dents, panels' }], () => alphaTab, (v) => { alphaTab = v; render(); });
  const list = alphaTab === 'images'
    ? note('Click the shape above to pick a picture from the Library.', 'dim')
    : procGrid(alphaTab === 'stamps' ? ['stamp'] : ['shape', 'noise', 'scratch']);
  const stampRow = a ? toggleRow('Stamp mode: one per click', () => B.stamp, (v) => { B.stamp = v; bus.emit('brush'); }, 'Each click places one stamp; drag while the button is down to size and turn it') : null;
  return section('Alpha', [slot, stampRow, tabs, list], { id: 'alpha' });
}

/** The gray that strokes paint into a mask. */
const paintValueRows = () => [
  slider({ label: 'Paint value', min: 0, max: 1, def: S0.brush.maskValue, get: () => S.brush.maskValue, set: (v) => { S.brush.maskValue = v; drawPreviews(); }, fmt: pct, title: 'What painting puts into the mask: white shows the layer, black hides it. The eraser takes strokes away again' }),
  h('div.row', {}, btn('White', () => { S.brush.maskValue = 1; refreshWidgets(); drawPreviews(); }, 'small', 'Paint white: shows the layer'), btn('Black', () => { S.brush.maskValue = 0; refreshWidgets(); drawPreviews(); }, 'small', 'Paint black: hides the layer'), btn('Swap (X)', () => { S.brush.maskValue = 1 - S.brush.maskValue; refreshWidgets(); drawPreviews(); }, 'small ghost', 'Change between painting white and black')),
];
/** A layer that isn't painted itself (a fill): what this tool puts into its mask. */
const maskValueSection = () => section('Painting into the mask', [note('This layer holds no strokes: what you paint goes into its mask.', 'dim'), ...paintValueRows()], { id: 'maskvalue' });

// ---- path shape: arcs (Inkscape-style) and the transform box
const SHAPES: { k: ShapeKind; l: string; t: string }[] = [{ k: 'rect', l: 'Rectangle', t: 'Drag a box on the model (Shift: a square)' }, { k: 'ellipse', l: 'Ellipse', t: 'Drag a box (Shift: a circle)' },
  { k: 'polygon', l: 'Polygon', t: 'Drag a box: a polygon fitted in it (sides in its settings)' }, { k: 'star', l: 'Star', t: 'Drag a box: a star fitted in it (points and depth in its settings)' }];
/** Vector shapes (rectangle, ellipse, polygon, star): drawn as a box like the arc, then edited by their settings. */
function shapeButtons() {
  return h('div.row.wrap.shape-btns', {}, ...SHAPES.map((s) => btn(s.l, () => { const on = !(arcPlace.on && arcPlace.kind === s.k); arcPlace.on = on; arcPlace.kind = s.k; if (on && pathEdit.ps) selectPath(null); renderTool(); }, 'small' + (arcPlace.on && arcPlace.kind === s.k ? ' primary' : ' ghost'), s.t)));
}
function shapeControls(a: Arc): (HTMLElement | null)[] {
  const diag = M.model?.bbox ? M.model.bbox.getSize(new THREE.Vector3()).length() : 1;
  let before: any = null;
  const edit = { onStart: () => { before = pathSnap(); }, onEnd: () => { if (before) commitPathEdit(before, 'shape'); before = null; } };
  const sizeFmt = (v: number) => ((v / diag) * 100).toFixed(1) + '%';
  const setK = (fn: (x: Arc) => void) => { const x = arcOf(); if (x) { fn(x); regenArc(); } };
  const once = (label: string, fn: (x: Arc) => void) => { const b = pathSnap(); setK(fn); commitPathEdit(b, label); renderTool(); };
  return [
    seg(SHAPES.map((s) => ({ v: s.k, l: s.l })), () => a.kind!, (v) => once('shape kind', (x) => { x.kind = v as ShapeKind; if (v === 'star' && (x.sides || 0) < 3) x.sides = 5; })),
    note('Drag any <b>point</b> to resize it, Shift + drag the <b>line</b> to move it, <b>Ctrl+A</b> for a box to scale, stretch and turn it.', 'dim'),
    a.kind === 'polygon' || a.kind === 'star' ? slider({ label: a.kind === 'star' ? 'Points' : 'Sides', min: 3, max: 24, step: 1, def: a.kind === 'star' ? 5 : 6, get: () => arcOf()?.sides ?? 5, set: (v) => setK((x) => (x.sides = Math.round(v))), ...edit }) : null,
    a.kind === 'star' ? slider({ label: 'Depth', min: 0.05, max: 1, step: 0.01, def: 0.45, get: () => arcOf()?.inner ?? 0.45, set: (v) => setK((x) => (x.inner = v)), fmt: (v) => Math.round((1 - v) * 100) + '%', title: 'How deep the cuts between the points go', ...edit }) : null,
    a.kind !== 'ellipse' ? slider({ label: 'Corner rounding', min: 0, max: 1, step: 0.01, def: 0, get: () => arcOf()?.round ?? 0, set: (v) => setK((x) => (x.round = v)), fmt: (v) => Math.round(v * 100) + '%', ...edit }) : null,
    slider({ label: 'Rotation', min: -180, max: 180, step: 0.5, def: 0, get: () => arcOf()?.rot ?? 0, set: (v) => setK((x) => (x.rot = v)), fmt: (v) => Math.round(v) + '°', ...edit }),
    slider({ label: 'Width', min: diag * 0.003, max: diag * 0.8, step: diag * 0.0005, curve: 'log', get: () => (arcOf()?.ex.length() ?? 0) * 2, set: (v) => setK((x) => x.ex.setLength(v / 2)), fmt: sizeFmt, ...edit }),
    slider({ label: 'Height', min: diag * 0.003, max: diag * 0.8, step: diag * 0.0005, curve: 'log', get: () => (arcOf()?.ey.length() ?? 0) * 2, set: (v) => setK((x) => x.ey.setLength(v / 2)), fmt: sizeFmt, ...edit }),
    h('div.row.wrap', {}, btn('Transform box (Ctrl+A)', () => selectAllPoints(), 'small ghost'),
      btn('Free path', () => { const b = pathSnap(); setArc(path.anchors, null); bus.emit('path'); commitPathEdit(b, 'free path'); renderTool(); }, 'small', 'Stops being a shape: its points can then be moved one by one')),
  ];
}
/** Slice: a plane through the model (X / Y / Z through its middle, or along the view) whose cut line shows on the model,
 *  snaps the magnet, and becomes closed paths: a center ring, parallel rings, or one through a picked spot. */
function sliceControls(): (HTMLElement | null)[] {
  const up = () => { bus.emit('slice'); };
  return [h('div.row.between', {}, sub('Slice'), helpTip(() => h('div', {},
      tips(['A plane cuts the model; its line shows in blue. <b>Make path</b> turns the line into a closed path (a tire’s center ring with X, Y or Z through the middle).',
        '<b>Make rings</b> adds parallel cuts each side (grooves), one path each; <b>Pick a spot</b> cuts through where you click next.',
        'With the magnet on (Shift+Tab), points you place snap onto the blue line. The path settings above decide what the paths paint (Paint for lines, a dashed style for blocks, Subtract to cut).']),
      keyRows([['X Y Z', 'Plane across that axis'], ['View', 'Plane facing you (as the view is now)']])), 'Slice', 'How to use')),
    h('div.row', {}, h('label', { text: 'Plane' }), seg([{ v: 'x', l: 'X' }, { v: 'y', l: 'Y' }, { v: 'z', l: 'Z' }, { v: 'view', l: 'View', title: 'Facing the view as it is now' }], () => SL.axis, (v) => { SL.axis = v as any; if (v === 'view') takeView(); up(); renderTool(); })),
    slider({ label: 'Position', min: -0.5, max: 0.5, step: 0.001, def: 0, get: () => SL.pos, set: (v) => { SL.pos = v; up(); }, fmt: (v) => (v === 0 ? 'center' : (v > 0 ? '+' : '') + (v * 100).toFixed(1) + '%'), title: 'Where the plane sits across the model (0: its middle)' }),
    toggleRow('Show the cut line', () => SL.show, (v) => { SL.show = v; up(); }, 'The blue guide on the model (the magnet snaps to it)'),
    h('div.row.wrap', {},
      btn('Make path', () => { if (!makeSlicePath()) toast('The plane cuts nothing of this texture set'); }, 'small primary', 'A closed path along the cut line'),
      btn(SL.armed ? 'Click the model…' : 'Pick a spot', () => { SL.armed = !SL.armed; renderTool(); }, 'small' + (SL.armed ? ' primary' : ' ghost'), 'The next click on the model cuts through that spot (same plane direction)')),
    slider({ label: 'Rings each side', min: 0, max: 8, step: 1, def: 2, get: () => SL.count, set: (v) => { SL.count = Math.round(v); } }),
    slider({ label: 'Ring spacing', min: 0.005, max: 0.3, step: 0.001, curve: 'log', def: 0.08, get: () => SL.spacing, set: (v) => { SL.spacing = v; }, fmt: (v) => (v * 100).toFixed(1) + '%', title: 'Distance between the rings, as a share of the model’s size across the plane' }),
    h('div.row', {}, btn('Make rings', () => { const n = makeSliceRings(); toast(n ? `${n} ring path${n === 1 ? '' : 's'} made` : 'The planes cut nothing of this texture set', n ? 'ok' : 'bad'); }, 'small', 'The cut plus parallel ones each side, one path each (one undo step)')),
  ];
}
function arcControls(): (HTMLElement | null)[] {
  const a = arcOf(); const out: (HTMLElement | null)[] = [sub('Shape'), shapeButtons()];
  if (a && isShape(a)) { out.push(...shapeControls(a)); return out; }
  if (!a) {
    out.push(h('div.row.wrap', {},
      path.anchors.length >= 2 ? btn('Make it an arc', () => { const b = pathSnap(); const f = fitArc(path.anchors, S.path.closed); if (!f) return; setArc(path.anchors, f); regenArc(); commitPathEdit(b, 'make arc'); renderTool(); }, 'small', 'Fits a circle through the points; then it has a Fullness slider and stays a clean arc') : null,
      btn(arcPlace.on && arcPlace.kind === 'arc' ? 'Drag a box on the model…' : 'New arc', () => { arcPlace.on = !(arcPlace.on && arcPlace.kind === 'arc'); arcPlace.kind = 'arc'; renderTool(); }, 'small' + (arcPlace.on && arcPlace.kind === 'arc' ? ' primary' : ''), 'Like Inkscape’s arc tool: drag a box and the ellipse fits inside it (Shift: a circle). The center may sit over a hole, e.g. the hub of a tire. A click gives a small arc.'),
      path.anchors.length >= 2 ? btn('Transform box (Ctrl+A)', () => selectAllPoints(), 'small ghost', 'Select every point: drag a corner to scale, a side to stretch, the round handle to turn, inside to move') : null));
    return out;
  }
  const diag = M.model?.bbox ? M.model.bbox.getSize(new THREE.Vector3()).length() : 1;
  let before: any = null;
  const edit = { onStart: () => { before = pathSnap(); }, onEnd: () => { if (before) commitPathEdit(before, 'arc'); before = null; } };
  const sizeFmt = (v: number) => ((v / diag) * 100).toFixed(1) + '%';
  out.push(
    note('Drag the <b>end points</b> to open or close the arc, any other point to resize it, the <b>line</b> to move it. <b>Ctrl+A</b> gives a box to scale, stretch and turn it.', 'dim'),
    slider({ label: 'Fullness', min: 1, max: 360, step: 0.5, def: 270, get: () => arcOf()?.sweep ?? 360, set: (v) => { const x = arcOf(); if (x) { x.sweep = v; regenArc(); } }, fmt: (v) => Math.round(v) + '°' + (v >= 359.5 ? ' (full)' : ''), title: 'How much of the ellipse is drawn: 360° closes it', ...edit }),
    slider({ label: 'Start angle', min: -180, max: 180, step: 0.5, def: 0, get: () => { const s = arcOf()?.start ?? 0; return ((s + 180) % 360 + 360) % 360 - 180; }, set: (v) => { const x = arcOf(); if (x) { x.start = v; regenArc(); } }, fmt: (v) => Math.round(v) + '°', title: 'Where the arc begins: turns the opening round', ...edit }),
    slider({ label: 'Radius X', min: diag * 0.003, max: diag * 0.8, step: diag * 0.0005, curve: 'log', get: () => arcOf()?.ex.length() ?? 0, set: (v) => { const x = arcOf(); if (x) { x.ex.setLength(v); regenArc(); } }, fmt: sizeFmt, ...edit }),
    slider({ label: 'Radius Y', min: diag * 0.003, max: diag * 0.8, step: diag * 0.0005, curve: 'log', get: () => arcOf()?.ey.length() ?? 0, set: (v) => { const x = arcOf(); if (x) { x.ey.setLength(v); regenArc(); } }, fmt: sizeFmt, ...edit }),
    slider({ label: 'Radius (both)', min: diag * 0.003, max: diag * 0.8, step: diag * 0.0005, curve: 'log', get: () => { const x = arcOf(); return x ? Math.max(x.ex.length(), x.ey.length()) : 0; }, set: (v) => { const x = arcOf(); if (x) { const k = v / Math.max(x.ex.length(), x.ey.length(), 1e-9); x.ex.multiplyScalar(k); x.ey.multiplyScalar(k); regenArc(); refreshWidgets(); } }, fmt: sizeFmt, ...edit }),
    toggleRow('Reverse direction', () => !!arcOf()?.rev, (v) => { const x = arcOf(); if (!x) return; const b = pathSnap(); x.rev = v; regenArc(); commitPathEdit(b, 'reverse arc'); }, 'Runs the path the other way round: text along it reads from the other end'),
    h('div.row.wrap', {},
      btn('Transform box (Ctrl+A)', () => selectAllPoints(), 'small ghost'),
      btn('Free path', () => { const b = pathSnap(); setArc(path.anchors, null); bus.emit('path'); commitPathEdit(b, 'free path'); renderTool(); }, 'small', 'Stops being an arc: its points can then be moved one by one')),
  );
  return out;
}
function pathCount() { const n = path.anchors.length; return `${n} point${n === 1 ? '' : 's'}`; }
function toolSection() {
  const P = S.path; const kids: (HTMLElement | null)[] = [];
  if (S.tool === 'path') {
    const live = canLivePath() || !!pathEdit.ps; const list = layerPaths(); const onMask = S.target === 'mask' || activeLayer()?.type === 'fill';
    const howTo = () => h('div', {},
      tips(['<b>Click</b> the model to place points: a dashed preview shows the next stretch of curve.',
        '<b>Enter</b> finishes the path. It stays live; <b>click its line</b> to edit it again and carry on from its last point.',
        'Hold <b>Ctrl</b> over the <b>first point</b> (it turns orange) and click to close the loop; a plain click there only moves it.',
        'Click <b>on the line</b> to add a point; drag points to reshape.',
        'Down to two points, a closed path opens again and you can keep drawing.',
        'Change the brush, alpha or material while a path is selected to restyle it.',
        onMask ? 'On a mask it paints white or black (Mask value); erase paths paint black.' : 'Brush strokes on this layer go over it and the eraser removes it, until you <b>Bake</b> it.']),
      keyRows([['Alt+click', 'point: curve / corner'], ['Ctrl+click', 'delete a point'], ['Delete', 'point under the cursor, else the last'], ['Shift+drag', 'the line: move the whole path'], ['Enter', 'finish'], ['Esc', 'let go']]));
    kids.push(h('div.row.between', {}, sub('Paths'), live ? helpTip(howTo, 'Path tool', 'How to use') : null),
      !live ? note('Select a paint layer, a fill layer or a mask to draw paths on it.', 'dim') : null,
      live ? note('Your paths are in the list at the top left of the 3D view: click one to edit it, its buttons bake or delete it.', 'dim') : null,
      ...arcControls(), ...sliceControls(),
      ...pathModeControls(),
      ...pathLook());
  }
  if (S.tool === 'poly') kids.push(...polySection());
  if (S.tool === 'gradient') kids.push(...gradientSection());
  if (S.tool === 'cfill') kids.push(...colorFillSection());
  return section(S.tool === 'path' ? 'Path' : S.tool === 'gradient' ? 'Gradient' : S.tool === 'cfill' ? 'Fill by color' : 'Polygon fill', kids, { id: 'tool' });
}

// ---- path modes (like Substance's path types): one at a time, each with its own settings
const PATH_MODES: { v: PathMode; l: string; icon: string; title: string }[] = [
  { v: 'paint', l: 'Paint', icon: 'pmPaint', title: 'Paint along the path: the brush (and its alpha) as one stroke' },
  { v: 'ribbon', l: 'Ribbon', icon: 'pmRibbon', title: 'Stamp the alpha along the path, one after another, each turned with the path' },
  { v: 'fill', l: 'Fill', icon: 'pmFill', title: 'Fill the inside (an open path is closed with a straight line), with a line around it if you like' },
  { v: 'smudge', l: 'Smudge', icon: 'pmSmudge', title: 'Smudge the layer along the path, like dragging the Smudge tool along it (Enter does it)' },
  { v: 'text', l: 'Text', icon: 'text', title: 'Write text along the path' },
];
function pathLengthText() {
  const pts = pathCurve(path.anchors, S.path.closed); let l = 0; for (let i = 1; i < pts.length; i++) l += pts[i].distanceTo(pts[i - 1]);
  const bb = M.model?.bbox; const diag = bb ? bb.getSize(new THREE.Vector3()).length() : 1;
  return `${((l / diag) * 100).toFixed(1)}% of the model · ${l < 10 ? l.toFixed(3) : l.toFixed(1)} units`;
}
/** A crack path's settings (Ribbon › Crack), like Substance's crack paths. */
function crackControls(P: typeof S.path, re: () => void): HTMLElement {
  const c = P.crack; const pct2 = (v: number) => Math.round(v * 100) + '';
  const carve = btn('Carve with height', () => {
    for (const k of Object.keys(S.ch) as (keyof typeof S.ch)[]) (S.ch as any)[k].on = k === 'height';
    S.ch.height.v = 0; bus.emit('brush'); bus.emit('tool'); re(); toast('The path now paints only height, low: it carves the crack');
  }, 'small', 'Set the material to paint only a low height, so the crack is carved in (like Substance’s crack presets)');
  return h('div.col', {},
    selectRow('Crack type', [{ v: 0, l: 'Rock' }, { v: 1, l: 'Ceramic' }, { v: 2, l: 'Wood' }], () => c.type, (v) => { c.type = +v; re(); }, 'Rock: jagged; ceramic: thin, in straight runs; wood: long splinters'),
    slider({ label: 'Thickness', min: 0.05, max: 1, step: 0.01, def: 0.6, get: () => c.thick, set: (v) => { c.thick = v; re(); }, fmt: (v) => v.toFixed(2), title: 'How wide the crack opens, in brush sizes' }),
    slider({ label: 'Irregularity', min: 0, max: 1, step: 0.01, def: 0.6, get: () => c.irr, set: (v) => { c.irr = v; re(); }, fmt: (v) => v.toFixed(2), title: 'How much it wanders and how jagged its edges are' }),
    slider({ label: 'Irregularity scale', min: 0, max: 1, step: 0.01, def: 0.5, get: () => c.irrScale, set: (v) => { c.irrScale = v; re(); }, fmt: (v) => v.toFixed(2), title: 'Large, slow bends (low) or small, quick ones (high)' }),
    slider({ label: 'Stratification', min: 0, max: 1, step: 0.01, def: 0.5, get: () => c.strat, set: (v) => { c.strat = v; re(); }, fmt: (v) => v.toFixed(2), title: 'Walls going down in steps, like layered stone' }),
    slider({ label: 'Stratification shift', min: 0, max: 1, step: 0.01, def: 0, get: () => c.stratShift, set: (v) => { c.stratShift = v; re(); }, fmt: (v) => v.toFixed(2) }),
    h('div.row.between', {}, slider({ label: 'Seed', min: 0, max: 999, step: 1, def: 1, get: () => c.seed, set: (v) => { c.seed = Math.round(v); re(); }, fmt: (v) => String(Math.round(v)) }),
      iconBtn('refresh', 'Another random crack', () => { c.seed = Math.floor(Math.random() * 1000); re(); })),
    h('div.row', {}, carve), note('Width is the brush size. The crack’s depth is its coverage: paint a low Height (or a dark color) with it.', 'dim'));
}
function pathModeControls(): (HTMLElement | null)[] {
  const P = S.path; const re = () => { bus.emit('path'); renderTool(); };
  const out: (HTMLElement | null)[] = [sub('Path type'),
    iconDropdown('Type', PATH_MODES.map((m) => ({ v: m.v, l: m.l, icon: m.icon, title: m.title })), () => P.mode, (v: PathMode) => {
      P.mode = v; P.textOn = v === 'text';
      if (v === 'text') { if (P.textStyle.size == null) P.textStyle.size = 4; if (P.textStyle.fit == null) P.textStyle.fit = true; if (!P.textStyle.text?.trim()) P.textStyle.text = 'Text along a path'; }
      re();
    }, 'What the path does'),
    path.anchors.length >= 2 ? h('div.row.between.dim', {}, h('span', { text: 'Length' }), h('span', { text: pathLengthText(), title: 'How long the path is, in % of the model’s size (and in the model’s own units)' })) : null,
    S.path.closed ? h('div.row.between', {}, h('span.dim', { text: 'Closed path: drag its points to edit it.' }), btn('Open it', () => { P.closed = false; re(); }, 'small ghost', 'Takes away the line from the last point back to the first')) : path.anchors.length >= 3 ? note('Click the first point to close the path.', 'dim') : null];
  const tapers = () => [slider({ label: 'Taper start', min: 0, max: 0.5, def: S0.path.taperStart, get: () => P.taperStart, set: (v) => (P.taperStart = v), fmt: pct }),
    slider({ label: 'Taper end', min: 0, max: 0.5, def: S0.path.taperEnd, get: () => P.taperEnd, set: (v) => (P.taperEnd = v), fmt: pct })];
  const erase = () => toggleRow('Erase instead', () => P.erase, (v) => { P.erase = v; re(); }, 'Takes paint away along the path (black on a mask). Stays live like any path.');
  if (P.mode === 'paint') out.push(...tapers(), erase());
  if (P.mode === 'ribbon') {
    const strip = P.ribbon !== 'stamps';
    out.push(
      iconDropdown('Style', [{ v: 'stamps', l: 'Stamps', icon: 'pmRibbon', title: 'One stamp of the alpha after another, each turned with the path' },
        { v: 'tile', l: 'Tiled', icon: 'tileRepeat', title: 'The alpha as a strip that follows the curve, repeated along it (each tile as long as the picture is wide)' },
        { v: 'stretch', l: 'Stretched', icon: 'tileOnce', title: 'The alpha stretched once over the whole path, bending with it' },
        { v: 'crack', l: 'Crack', icon: 'ppCrack', title: 'A crack carved along the path: jagged, uneven and stepped like broken rock, ceramic or wood (Substance’s crack paths)' }], () => P.ribbon, (v) => { P.ribbon = v as any; re(); }, 'How the alpha is laid along the path'),
      P.ribbon === 'crack' ? crackControls(P, re) : null,
      P.ribbon === 'crack' ? null : note(S.brush.alpha ? `${strip ? 'Lays' : 'Stamps'} <b>${esc(S.brush.alpha.name)}</b> along the path; its width is the brush size.` : `Pick an alpha below (or in the Alpha tab); without one it ${strip ? 'draws a plain band' : 'stamps round dots'}.`, 'dim'),
      P.ribbon !== 'stretch' && P.ribbon !== 'crack' ? slider({ label: 'Spacing', min: strip ? 1 : 0.2, max: 6, step: 0.05, def: 1, get: () => Math.max(strip ? 1 : 0.2, P.stampGap), set: (v) => (P.stampGap = v), fmt: (v) => v.toFixed(2) + '×', title: strip ? 'Distance from one tile to the next, in tile lengths (1: touching)' : 'Distance from one stamp to the next, in stamp sizes (1: touching). On a closed path it is evened out so the stamps go round in equal steps.' }) : null,
      P.ribbon === 'tile' ? slider({ label: 'Tile length', min: 0.1, max: 10, step: 0.05, curve: 'log', def: 1, get: () => P.tileScale, set: (v) => (P.tileScale = v), fmt: (v) => v.toFixed(2) + '×', title: 'How long each tile is: 1 keeps the picture’s own proportions' }) : null,
      strip && P.ribbon !== 'crack' ? h('div.row.between', {}, h('span.lbl', { text: 'Image orientation' }), h('div.row.tight', {}, ...[[0, 'Along the path', '→'], [1, 'Reversed', '←'], [2, 'Turned left', '↑'], [3, 'Turned right', '↓']].map(([v, t, a]) => {
        const b = h('button.btn.small.orient' + (P.orient === v ? '.on' : ''), { type: 'button', title: t as string, text: a as string }); b.addEventListener('click', () => { P.orient = v as number; re(); }); return b; }))) : null,
      strip && P.ribbon !== 'crack' ? toggleRow('Flip image', () => P.flipImg, (v) => { P.flipImg = v; re(); }, 'Mirrors the picture across the path') : null,
      P.ribbon !== 'crack' ? slider({ label: 'Rotation', min: -180, max: 180, step: 1, def: 0, get: () => P.rot ?? 0, set: (v) => { P.rot = v; bus.emit('path'); }, fmt: (v) => Math.round(v) + '°',
        title: strip ? 'Turns the picture inside each tile (what turns past the tile’s edges is cut)' : 'Turns every stamp, on top of following the path' }) : null,
      strip ? null : slider({ label: 'Taper start', min: 0, max: 0.5, def: S0.path.taperStart, get: () => P.taperStart, set: (v) => (P.taperStart = v), fmt: pct }),
      strip ? null : slider({ label: 'Taper end', min: 0, max: 0.5, def: S0.path.taperEnd, get: () => P.taperEnd, set: (v) => (P.taperEnd = v), fmt: pct }),
      erase());
  }
  if (P.mode === 'fill') out.push(
    toggleRow('Line around it', () => P.fillStroke, (v) => { P.fillStroke = v; re(); }, 'Also draws the brush along the edge'),
    P.fillStroke ? slider({ label: 'Line distance', min: -2, max: 8, step: 0.05, def: 0, get: () => P.strokeOffset, set: (v) => (P.strokeOffset = v), fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(2) + '×', title: 'Pushes the line outwards from the filled shape (in brush sizes; negative: inwards)' }) : null,
    erase());
  if (P.mode === 'smudge') out.push(
    note('Smudges the layer along the path when you press <b>Enter</b> (or the button): one undo step, and the path goes.', 'dim'),
    slider({ label: 'Strength', min: 0, max: 1, def: S0.smudge.strength, get: () => S.smudge.strength, set: (v) => (S.smudge.strength = v), fmt: pct }),
    pathEdit.ps ? h('div.row', {}, btn('Smudge along it', () => { if (pathEdit.ps) applySmudgePath(pathEdit.ps); }, 'small primary')) : null);
  if (P.mode === 'text') out.push(
    slider({ label: 'Text size', min: 0.3, max: 40, step: 0.05, curve: 'log', def: 4, get: () => P.textStyle.size ?? 4, set: (v) => { P.textStyle.size = v; }, fmt: (v) => v.toFixed(1) + '%', title: 'Letter height, in % of the model’s size (its own setting: the brush size does not change it)' }),
    toggleRow('Keep it on the path', () => P.textStyle.fit !== false, (v) => { P.textStyle.fit = v; }, 'Shrinks the text to the path’s length when it would run off the end, and keeps Shift along within the path'),
    ...textControls(P.textStyle, (_l, fn) => { fn(); }, true),
    seg([{ v: 'left', l: 'Start', icon: 'alignL' }, { v: 'center', l: 'Middle', icon: 'alignC' }, { v: 'right', l: 'End', icon: 'alignR' }], () => P.textStyle.align, (v) => { P.textStyle.align = v; }, 'Place'),
    slider({ label: 'Shift along', min: -1, max: 1, def: 0, get: () => P.textStyle.offset ?? 0, set: (v) => { P.textStyle.offset = v; }, fmt: pct }),
    toggleRow('Read from the other side', () => !!P.textStyle.flip, (v) => { P.textStyle.flip = v; }));
  out.push(...vectorControls(re));
  return out;
}
/** Vector extras for a path: stroke styles (Paint), how it combines with the paths below, a mask-style edge, and the
 *  path commands (offset copy, vector mask). */
function vectorControls(re: () => void): (HTMLElement | null)[] {
  const P = S.path; if (P.mode === 'smudge') return [];
  const set = <K extends keyof typeof P>(k: K) => (v: any) => { (P as any)[k] = v; re(); };
  const capOpts = [{ v: 'none', l: 'None' }, { v: 'arrow', l: 'Arrow' }, { v: 'round', l: 'Round' }, { v: 'bar', l: 'Bar' }];
  const out: (HTMLElement | null)[] = [];
  if (P.mode === 'paint') out.push(sub('Stroke style'),
    seg([{ v: 'solid', l: 'Solid' }, { v: 'dash', l: 'Dashed' }, { v: 'dots', l: 'Dotted' }], () => P.strokeStyle || 'solid', set('strokeStyle')),
    P.strokeStyle === 'dash' ? slider({ label: 'Dash length', min: 0.1, max: 12, step: 0.05, curve: 'log', def: 2, get: () => P.dashLen ?? 2, set: (v) => { P.dashLen = v; bus.emit('path'); }, fmt: (v) => v.toFixed(2) + '× size' }) : null,
    P.strokeStyle !== 'solid' ? slider({ label: 'Gap', min: 0, max: 8, step: 0.05, def: 1, get: () => P.dashGap ?? 1, set: (v) => { P.dashGap = v; bus.emit('path'); }, fmt: (v) => v.toFixed(2) + '× size' }) : null,
    selectRow('Width profile', [{ v: 'none', l: 'Even' }, { v: 'bulge', l: 'Thick in the middle' }, { v: 'pinch', l: 'Thin in the middle' }, { v: 'wave', l: 'Wavy' }], () => P.profile || 'none', set('profile'), 'How the line’s width changes along it (with the tapers on top)'),
    !P.closed ? selectRow('Start cap', capOpts, () => P.capStart || 'none', set('capStart'), 'A shape at the first point: arrowhead, dot or bar') : null,
    !P.closed ? selectRow('End cap', capOpts, () => P.capEnd || 'none', set('capEnd'), 'A shape at the last point') : null);
  if (P.mode !== 'text') out.push(sub('Vector'),
    h('div.row', {}, h('label', { text: 'Combine' }), seg([{ v: 'add', l: 'Add', title: 'Painted over what the paths below painted' }, { v: 'subtract', l: 'Subtract', title: 'Cuts its shape out of the paths below' },
      { v: 'intersect', l: 'Intersect', title: 'Keeps the paths below only inside it' }, { v: 'exclude', l: 'Exclude', title: 'Paints where it or the paths below are, not where both are' }], () => P.combine || 'add', set('combine'))),
    P.mode === 'fill' ? slider({ label: 'Expand', min: -3, max: 3, step: 0.01, def: 0, get: () => P.expand ?? 0, set: (v) => { P.expand = v; bus.emit('path'); }, fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(2) + '× size', title: 'Grows (or shrinks, below 0) the filled shape over the surface' }) : null,
    slider({ label: 'Feather', min: 0, max: 64, step: 0.5, def: 0, get: () => P.feather ?? 0, set: (v) => { P.feather = v; bus.emit('path'); }, fmt: (v) => v.toFixed(1) + ' px', title: 'Softens the edge (texture pixels)' }),
    toggleRow('Invert', () => !!P.invert, set('invert'), 'Paints everywhere except where the path is (a vector mask turned inside out)'));
  const ps = pathEdit.ps;
  if (ps) {
    const home = homeOfPath(ps);
    out.push(sub('Path commands'),
      slider({ label: 'Offset distance', min: 0.1, max: 10, step: 0.05, curve: 'log', def: 1, get: () => P.offAmt ?? 1, set: (v) => (P.offAmt = v), fmt: (v) => v.toFixed(2) + '× size', title: 'How far the offset copy sits from this path' }),
      h('div.row.wrap', {},
        btn('Outset copy', () => { const c = offsetPath(ps, (P.offAmt ?? 1) * ps.radius * 2); if (c) selectPath(c); }, 'small', ps.opts.closed ? 'A copy all round the outside' : 'A copy beside it (to the left as it runs)'),
        btn('Inset copy', () => { const c = offsetPath(ps, -(P.offAmt ?? 1) * ps.radius * 2); if (c) selectPath(c); }, 'small', ps.opts.closed ? 'A copy all round the inside' : 'A copy beside it (to the right)'),
        ps.opts.closed && home && !home.e ? btn('Use as vector mask', () => { if (makeVectorMask(ps)) toast('The path is now the layer’s vector mask: select the mask to edit it.', 'ok'); }, 'small', 'Moves the path into the layer’s mask as a white filled shape (a black mask is made if there is none): only its inside shows, and it stays editable') : null));
  }
  return out;
}
/** What the path paints: its channels (each a value or a picture, like Substance's path material) and its alpha. */
const PATH_CH: Exclude<Ch, 'normal'>[] = ['color', 'height', 'rough', 'metal', 'emis', 'opacity'];
const PATH_CH_SHORT: Record<string, string> = { color: 'color', height: 'height', rough: 'rough', metal: 'metal', emis: 'emiss', opacity: 'op' };
function pathLook(): (HTMLElement | null)[] {
  const P = S.path; if (P.mode === 'smudge') return [];
  const re = () => { drawPreviews(); bus.emit('path'); renderTool(); };
  const maps = (P.maps ||= {});
  const chips = h('div.chtgl.pathch', { role: 'group', 'aria-label': 'Channels the path paints' }, ...PATH_CH.map((ch) => {
    const on = S.ch[ch].on;
    const b = h('button.chtg' + (on ? '.on' : ''), { type: 'button', 'aria-pressed': String(on), title: (on ? 'Stop painting ' : 'Paint ') + CH_LABEL[ch].toLowerCase(), text: PATH_CH_SHORT[ch] });
    b.addEventListener('click', () => { S.ch[ch].on = !on; if (ch === 'opacity' && !on && S.ch.opacity.v > 0.5) S.ch.opacity.v = 0; re(); });
    return b;
  }));
  const blocks = PATH_CH.filter((ch) => S.ch[ch].on).map((ch) => {
    const m = maps[ch];
    const thumb = m ? h('span.slot-thumb', {}, h('img', { src: m.url, alt: '' })) : ch === 'color' ? h('span.slot-thumb', {}, h('span.swatch', { style: { background: S.ch.color.v } })) : null;
    const clear = m ? h('button.ib.mini', { type: 'button', title: 'Remove the picture (back to a value)', html: icon('close', 11) }) : null;
    clear?.addEventListener('click', (e) => { e.stopPropagation(); delete maps[ch]; re(); });
    const slot = h('div.slot.chslot' + (m ? '.mapped' : '.nothumb'), { role: 'button', tabindex: 0, title: `${CH_LABEL[ch]}: click to pick a picture, or drop one here` },
      h('span.chdot', { style: { background: CH_DOT[ch] } }), thumb || '',
      h('div.slot-text', {}, h('div.slot-name', { text: CH_LABEL[ch] }), h('div.slot-sub', { text: m ? m.name + ' · tiled' : (ch === 'color' ? 'Plain color' : 'Plain value') + ' · drop a picture here' })), clear || '');
    const set = (img: ChannelImage) => { maps[ch] = { url: img.url, rel: img.rel, embedKey: img.embedKey, name: img.name }; getTex(img.url); re(); };
    slot.addEventListener('click', () => pickAnyImage(slot, ch, set));
    slot.addEventListener('dragover', (e) => { const t = e.dataTransfer?.types || []; if (t.includes(ASSET_MIME) || t.includes('Files')) { e.preventDefault(); slot.classList.add('drop'); } });
    slot.addEventListener('dragleave', () => slot.classList.remove('drop'));
    slot.addEventListener('drop', (e) => { slot.classList.remove('drop'); e.preventDefault(); const img = droppedImage(e, ch); if (img) set(img); });
    const ctl = m ? null : ch === 'color' ? colorBlock(() => S.ch.color.v, (c) => { S.ch.color.v = c; drawPreviews(); }, () => {}, () => {}, S0.ch.color.v)
      : slider({ label: CH_LABEL[ch], min: 0, max: 1, def: (S0.ch as any)[ch].v, get: () => S.ch[ch].v, set: (v) => { S.ch[ch].v = v; drawPreviews(); }, fmt: (v) => (ch === 'height' ? (Math.abs(v - 0.5) < 0.005 ? 'flat' : (v > 0.5 ? '+' : '') + ((v - 0.5) * 2).toFixed(2)) : v.toFixed(2)) });
    return h('div.chblock', {}, slot, ctl || '');
  });
  // the alpha: any picture (Library alpha, decal, a material map, or a file from the PC)
  const a = S.brush.alpha;
  const aSlot = h('div.slot' + (a ? '' : '.empty'), { role: 'button', tabindex: 0, title: 'Click to pick an alpha (also a picture from your PC), or drop one here' },
    h('span.slot-thumb', {}, a ? h('img', { src: displayUrl(a.url), alt: '' }) : h('span.round-dot')),
    h('div.slot-text', {}, h('div.slot-name', { text: a ? a.name : 'Round brush' }), h('div.slot-sub', { text: a ? 'Alpha · click to change' : 'No alpha · click to pick one' })),
    a ? iconBtn('close', 'Back to the round brush', (e) => { e.stopPropagation(); C.setBrushAlpha(null); }) : '');
  aSlot.addEventListener('click', () => pickAnyImage(aSlot, 'opacity', (img) => C.setCustomAlpha(img)));
  aSlot.addEventListener('dragover', (e) => { const t = e.dataTransfer?.types || []; if (t.includes(ASSET_MIME) || t.includes('Files')) { e.preventDefault(); aSlot.classList.add('drop'); } });
  aSlot.addEventListener('dragleave', () => aSlot.classList.remove('drop'));
  aSlot.addEventListener('drop', (e) => { aSlot.classList.remove('drop'); e.preventDefault(); const img = droppedImage(e, 'opacity'); if (img) C.setCustomAlpha(img); });
  const anyMap = PATH_CH.some((ch) => S.ch[ch].on && maps[ch]);
  return [sub('Path material'), chips, ...blocks,
    anyMap ? slider({ label: 'Picture tiling', min: 0.1, max: 32, step: 0.1, curve: 'log', def: 1, get: () => P.mapTile, set: (v) => { P.mapTile = v; }, fmt: (v) => v.toFixed(1) + '×', title: 'How many times the channel pictures repeat over the texture' }) : null,
    P.mode !== 'text' && !(P.mode === 'fill' && !P.fillStroke) ? sub('Alpha') : null,
    P.mode !== 'text' && !(P.mode === 'fill' && !P.fillStroke) ? aSlot : null,
    P.mode === 'text' ? null : note('Brush size sets the line width.', 'dim')];
}
export const POLY_MODES: { v: 'tri' | 'polygon' | 'loop' | 'face' | 'island' | 'element' | 'part'; l: string; t: string; icon?: string }[] = [
  { v: 'tri', icon: 'pTri', l: 'Triangle', t: 'Exactly the triangle you click' },
  { v: 'polygon', icon: 'pPoly', l: 'Polygon', t: 'The quad or n-gon you click, as it was modeled' },
  { v: 'loop', icon: 'pLoop', l: 'Edge loop', t: 'The ring of quads running along the edge nearest the cursor, like Alt+click in Blender. Stops at triangles and n-gons.' },
  { v: 'face', icon: 'pFace', l: 'Face', t: 'The flat face you click: neighbors that bend less than the edge angle' },
  { v: 'island', icon: 'pIsland', l: 'UV island', t: 'Everything in the same UV island' },
  { v: 'element', icon: 'pPiece', l: 'Mesh piece', t: 'The whole connected piece of mesh' },
  { v: 'part', icon: 'pPart', l: 'Part', t: 'The whole mesh or material part (one color in the ID map)' },
];
/** The Select tool: how to make a selection, what to do with it. */
function selectSection(): HTMLElement[] {
  const X = S.select; const on = SEL.on;
  return [h('div.row.between', {}, sub(on ? 'A selection is active' : 'Nothing selected'), helpTip(() => h('div', {},
      tips(['While something is selected, <b>painting, fills and gradients stay inside it</b>, in both views (smudge is not limited).',
        '<b>Rectangle</b> and <b>Lasso</b>: drag in the 2D view to select part of the UV square, or over the model to select the faces inside the shape (the side facing you).',
        '<b>Island</b>: click a UV island. <b>Magic wand</b>: click a color (it compares like Fill by color: <i>Compare</i> and <i>Channel</i> there).']),
      keyRows([['drag / click', 'Select'], ['Shift', 'Add to it'], ['Ctrl', 'Take away from it']])), 'Select', 'How to use')),
    seg([{ v: 'rect', l: 'Rectangle', icon: 'sRect' }, { v: 'lasso', l: 'Lasso', icon: 'sLasso' }, { v: 'island', l: 'Island', icon: 'uv' }, { v: 'wand', l: 'Magic wand', icon: 'cfill' }], () => X.mode, (v) => { X.mode = v as any; renderTool(); }),
    X.mode === 'wand' ? slider({ label: 'Tolerance', min: 0, max: 100, step: 0.5, def: 15, get: () => X.tol, set: (v) => (X.tol = v), fmt: (v) => v + '%', title: 'How different a texel may be and still count as the same color' }) : null,
    X.mode === 'wand' ? toggleRow('Connected only', () => X.contig, (v) => { X.contig = v; }, 'Only the patch around the click, not every match') : null,
    h('div.row', {}, btn('All', () => selectAll(), 'small', 'Select every island of this texture set'), btn('None', () => deselect(), 'small', 'Paint goes everywhere again'), btn('Invert', () => invertSelection(), 'small')),
    h('div.row', {}, btn('Grow', () => growSelection(2), 'small', 'Two texels bigger'), btn('Shrink', () => growSelection(-2), 'small', 'Two texels smaller'),
      btn('Fill', () => void fillSelection(false), 'small primary', 'Fill the selection with the material below on the selected layer'), btn('Clear', () => void fillSelection(true), 'small', 'Erase the selection on the selected layer')),
  ].filter(Boolean) as HTMLElement[];
}
function colorFillSection() {
  const F = S.cfill; const pct = (v: number) => v + '%';
  return [h('div.row.between', {}, sub(paintingMask() ? 'Into the mask' : 'Into the layer'), helpTip(() => h('div', {},
      tips(['<b>Click</b> the model or the 2D view: every texel whose color is close to the one you clicked takes the ' + (paintingMask() ? 'mask value' : 'current material') + '.',
        '<b>Connected</b> keeps it to the patch around the click (it stops at UV seams); <b>All</b> fills every match in the texture set.',
        'Parts hidden with Hide parts are left alone.']),
      keyRows([['click', 'Fill'], ['Shift+click', 'Erase instead']])), 'Fill by color', 'How to use')),
    h('div.row', {}, h('label', { text: 'Compare' }), seg([{ v: 'visible', l: 'What you see', title: 'The finished texture (all layers)' }, { v: 'layer', l: 'This layer', title: 'Only the selected paint layer (empty texels match each other)' }], () => F.src, (v) => { F.src = v as any; renderTool(); })),
    h('div.row', {}, h('label', { text: 'Channel' }), seg([{ v: 'color', l: 'Color' }, { v: 'rough', l: 'Roughness' }, { v: 'metal', l: 'Metallic' }], () => F.ch, (v) => { F.ch = v as any; renderTool(); })),
    slider({ label: 'Tolerance', min: 0, max: 100, step: 0.5, def: S0.cfill.tol, get: () => F.tol, set: (v) => (F.tol = v), fmt: pct, title: 'How different a texel may be and still count as the same color' }),
    slider({ label: 'Softness', min: 0, max: 50, step: 0.5, def: S0.cfill.soft, get: () => F.soft, set: (v) => (F.soft = v), fmt: pct, title: 'Texels just past the tolerance fade in instead of a hard edge' }),
    toggleRow('Connected only', () => F.contig, (v) => { F.contig = v; }, 'Only the patch around the click, not every match')];
}
let gradWasLive = false;
function gradientSection() {
  const R = S.grad; const pct = (v: number) => v + '%'; const up = () => updateGradient(); const lv = GL.cur;
  return [h('div.row.between', {}, sub(paintingMask() ? 'Into the mask' : 'Into the layer'), helpTip(() => h('div', {},
      tips(['<b>Drag</b> across the model or the 2D view to lay a gradient. It stays live: drag its <b>ends</b> (they snap to the surface) or the <b>middle</b> diamond to move it, and change the colors, shape and opacity here.',
        '<b>Enter</b> applies it (so does a new gradient, another tool or another layer); <b>Esc</b> drops it.',
        'No layer selected: a new paint layer “Gradient n” takes it. On a mask it paints grays (the colors’ brightness).',
        'In 3D the fade runs through the whole texture set as it looks on screen; drawn in the 2D view it follows the UVs. Symmetry mirrors a 3D gradient.']),
      keyRows([['drag', 'Lay a gradient'], ['Shift', 'Snap the angle (in steps of Snap angle; also when dragging an end)'], ['Ctrl', 'Erase with it'], ['Alt', 'Drag an end off the surface'], ['Enter', 'Apply'], ['Esc', 'Drop it']])), 'Gradient', 'How to use')),
    lv ? h('div.row.wrap.grad-live', {}, h('span.dim', { text: `Live ${lv.space === 'uv' ? '2D' : '3D'} gradient: drag its handles in the view` }), h('div.grow'),
      btn('Apply', () => applyGradient(), 'small', 'Apply it to the layer (Enter)'), btn('Drop', () => cancelGradient(), 'small ghost', 'Drop it (Esc)')) : null,
    seg([{ v: 'linear', l: 'Linear', title: 'Fades along the line' }, { v: 'radial', l: 'Radial', title: 'Fades outward from the start, in every direction' }, { v: 'reflected', l: 'Reflected', title: 'Fades to both sides of the start' }], () => R.shape, (v) => { R.shape = v as any; up(); renderTool(); bus.emit('brush'); }),
    h('div.row', {}, h('label', { text: 'Colors' }), seg([{ v: 'stops', l: 'Gradient', title: 'The colors of the gradient below' }, { v: 'material', l: 'Brush material', title: 'The brush material, only its opacity fading' }], () => R.colors || 'stops', (v) => { R.colors = v as any; up(); renderTool(); })),
    (R.colors || 'stops') === 'stops' ? gradientEditor(R as any, 'stops', { touch: () => {}, changed: up }, { smooth: true, title: 'Gradient tool' }) : null,
    slider({ label: 'Start opacity', min: 0, max: 100, step: 1, def: S0.grad.from, get: () => R.from, set: (v) => { R.from = v; up(); }, fmt: pct, title: 'How opaque the gradient is at its start' }),
    slider({ label: 'End opacity', min: 0, max: 100, step: 1, def: S0.grad.to, get: () => R.to, set: (v) => { R.to = v; up(); }, fmt: pct, title: 'How opaque it is at its end (and beyond)' }),
    toggleRow('Reverse', () => R.reverse, (v) => { R.reverse = v; up(); }, 'Swap the start and the end'),
    toggleRow('Smooth', () => R.smooth, (v) => { R.smooth = v; up(); }, 'Ease in and out instead of a straight ramp'),
    slider({ label: 'Snap angle', min: 1, max: 90, step: 1, def: 15, get: () => R.snapDeg ?? 15, set: (v) => { R.snapDeg = v; }, fmt: (v) => v + '°', title: 'Hold Shift while dragging to turn the gradient in steps of this angle' }),
    ...gradStyleRows(up)];
}
const GRAD_STYLES: { v: string; l: string; title: string }[] = [
  { v: 'none', l: 'Smooth', title: 'A plain fade' }, { v: 'halftone', l: 'Halftone', title: 'Comic-book dots (or other shapes) that grow along the gradient' },
  { v: 'hatch', l: 'Hatching', title: 'Pen lines, crossing in more directions as it gets denser' }, { v: 'dither', l: 'Dither', title: 'Ordered pixel dither, like old games and prints' },
  { v: 'stipple', l: 'Stipple', title: 'Scattered dots, more of them as it gets denser' }, { v: 'grain', l: 'Grain', title: 'A rough, painterly grain that breaks the edge of the fade' }];
const HT_SHAPES: { v: string; l: string; title: string }[] = [
  { v: 'circle', l: '●', title: 'Round dots' }, { v: 'square', l: '■', title: 'Squares' }, { v: 'diamond', l: '◆', title: 'Diamonds' },
  { v: 'line', l: '☰', title: 'Lines that thicken' }, { v: 'cross', l: '✚', title: 'Crosses' }, { v: 'ring', l: '◯', title: 'Rings' }, { v: 'custom', l: 'Image', title: 'Your own picture as the dot' }];
/** Gradient texture styles: bands (Steps) and a pattern that turns the fade into coverage. */
function gradStyleRows(up: () => void) {
  const R = S.grad; R.steps ??= 0; R.pat ??= JSON.parse(JSON.stringify(S0.grad.pat)); const P = R.pat; const D = S0.grad.pat;
  const re = () => { up(); renderTool(); };
  const pickImg = async () => {
    const f = await chooseImageFile(); if (!f) return;
    const url = await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(f); });
    // kept small: it lives in the tool settings and in each live undo step
    const im = new Image(); im.src = url; await im.decode().catch(() => null);
    const N = Math.min(256, Math.max(im.width, im.height) || 256); const c = document.createElement('canvas'); const sc = N / Math.max(im.width || N, im.height || N);
    c.width = Math.max(1, Math.round((im.width || N) * sc)); c.height = Math.max(1, Math.round((im.height || N) * sc)); c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
    P.image = c.toDataURL('image/png'); P.shape = 'custom'; re();
  };
  const st = P.style;
  return [sub('Texture style'),
    slider({ label: 'Steps', min: 0, max: 16, step: 1, def: 0, get: () => R.steps || 0, set: (v) => { R.steps = v < 2 ? 0 : v; up(); }, fmt: (v) => (v < 2 ? 'off' : String(v)), title: 'Hard bands instead of a smooth fade, like cel shading (off below 2)' }),
    selectRow('Pattern', GRAD_STYLES, () => P.style, (v) => { P.style = v; re(); }, 'Turn the fade into dots, lines or grain: denser toward the end'),
    st === 'halftone' ? seg(HT_SHAPES, () => P.shape, (v) => { if (v === 'custom' && !P.image) { void pickImg(); return; } P.shape = v; re(); }, 'Dot') : null,
    st === 'halftone' && P.shape === 'custom' ? h('div.row', {}, P.image ? h('img.grad-htimg', { src: P.image, title: 'The dot picture' }) : null, h('div.grow'),
      btn(P.image ? 'Change picture…' : 'Choose a picture…', () => void pickImg(), 'small', 'A shape for each dot: a see-through PNG uses its alpha, otherwise the side that differs from the border')) : null,
    st !== 'none' ? slider({ label: 'Cells', min: 4, max: 400, step: 1, def: D.scale, curve: 'log', get: () => P.scale, set: (v) => { P.scale = v; up(); }, title: 'How many dots or lines fit across: higher is finer' }) : null,
    st !== 'none' && st !== 'dither' ? slider({ label: 'Angle', min: -90, max: 90, step: 1, def: D.angle, get: () => P.angle, set: (v) => { P.angle = v; up(); }, fmt: (v) => v + '°', title: 'Turns the grid (print halftones use 45°)' }) : null,
    st === 'hatch' || st === 'stipple' ? slider({ label: st === 'hatch' ? 'Line width' : 'Dot size', min: 0.02, max: 0.45, step: 0.005, def: D.width, get: () => P.width, set: (v) => { P.width = v; up(); }, fmt: (v) => Math.round(v * 100) + '%', title: 'Share of a cell' }) : null,
    st !== 'none' && st !== 'dither' ? slider({ label: 'Softness', min: 0, max: 1, step: 0.01, def: D.soft, get: () => P.soft, set: (v) => { P.soft = v; up(); }, fmt: (v) => Math.round(v * 100) + '%', title: 'Blur the edges of the dots and lines' }) : null,
    st !== 'none' ? h('div.row', {}, h('label', { text: 'Lay out' }), seg([{ v: 'uv', l: 'UV', title: 'Cells follow the texture (even size on screen where the UVs are even)' }, { v: 'model', l: 'Model', title: 'Cells projected onto the model from its sides: no breaks at UV seams' }], () => P.map, (v) => { P.map = v; up(); })) : null,
    st !== 'none' ? toggleRow('Invert', () => P.invert, (v) => { P.invert = v; up(); }, 'Dense at the start instead of the end') : null,
    st !== 'none' ? toggleRow('One color', () => P.solid, (v) => { P.solid = v; up(); }, 'Every dot in the end color, instead of the gradient’s color where it sits') : null];
}
function polySection() {
  return [sub('Polygon fill'),
    note('Polygon fill (4): the faces under the cursor light up orange, in the 3D and the 2D view.', 'dim'), keyRows([['click', 'Fill them with the current material'], ['drag', 'Fill several'], ['Shift', 'Erase']]),
    toggleRow('Show wireframe', () => S.disp.wire, (v) => C.setWireframe(v), 'Mesh edges in the 3D view and UV lines in the 2D view (W)'),
    h('div.row', {}, btn(paintingMask() ? 'Filling the mask (white shows the layer)' : 'Fill into a mask instead', () => C.polyIntoMask(), 'small' + (paintingMask() ? ' ghost' : ''),
      'Quick mask: the faces you fill become white in a black mask on the selected layer (made for you), so the layer shows only there')),
    seg([{ v: 'click', l: 'Click', icon: 'sClick', title: 'Click or drag over faces' }, { v: 'rect', l: 'Rectangle', icon: 'sRect', title: 'Drag a rectangle: every face inside is filled' }, { v: 'lasso', l: 'Lasso', icon: 'sLasso', title: 'Draw a shape: every face inside is filled' }], () => S.poly.shape, (v) => { S.poly.shape = v; renderTool(); bus.emit('brush'); }, 'Select'),
    S.poly.shape !== 'click' ? toggleRow('Only faces you can see', () => S.poly.visibleOnly, (v) => { S.poly.visibleOnly = v; }, 'Off: faces hidden behind others are filled too') : null,
    S.poly.shape === 'click' ? selectRow('Select', POLY_MODES.map((m) => ({ v: m.v, l: m.l })), () => S.poly.mode, (v) => { S.poly.mode = v; renderTool(); bus.emit('brush'); }, POLY_MODES.map((m) => `${m.l}: ${m.t}`).join('\n')) : null,
    S.poly.mode === 'face' ? slider({ label: 'Edge angle', min: 1, max: 90, step: 1, def: S0.poly.angle, get: () => S.poly.angle, set: (v) => (S.poly.angle = v), fmt: (v) => v + '°', title: 'How sharp an edge must be to stop the fill' }) : null];
}

// ---------------------------------------------------------------- paint material
const PRESETS = [
  { name: 'Plastic', c: null, r: 0.5, m: 0, e: 0 }, { name: 'Gloss', c: null, r: 0.18, m: 0, e: 0 }, { name: 'Rubber', c: '#26282b', r: 0.92, m: 0, e: 0 },
  { name: 'Steel', c: '#8f949b', r: 0.32, m: 1, e: 0 }, { name: 'Chrome', c: '#e4e6ea', r: 0.06, m: 1, e: 0 }, { name: 'Gold', c: '#f2c463', r: 0.25, m: 1, e: 0 },
  { name: 'Copper', c: '#d98f63', r: 0.3, m: 1, e: 0 }, { name: 'Rust', c: '#7b3c1f', r: 0.9, m: 0.15, e: 0 }, { name: 'Neon', c: '#ff4fd2', r: 0.4, m: 0, e: 1 }, { name: 'Glow', c: '#7fe9ff', r: 0.3, m: 0, e: 1 },
];
function ballCss(c: string, r: number, m: number, glow: boolean) {
  const [R, G, B] = hexToRgb(c);
  const hi = m > 0.5 ? '#ffffff' : rgbToHex(Math.min(1, R * 1.35 + 0.15), Math.min(1, G * 1.35 + 0.15), Math.min(1, B * 1.35 + 0.15));
  return `background:radial-gradient(circle at 34% 30%, ${hi} 0%, ${c} ${Math.round((1 - r) * 70 + 8)}%, ${rgbToHex(R * 0.22, G * 0.22, B * 0.22)} 100%);${glow ? `box-shadow:0 0 10px ${c};` : ''}`;
}
type ChSet = Record<'color' | 'rough' | 'metal' | 'height' | 'emis', { on: boolean; v: any }>;
const TARGETS: { v: string; l: string; title: string; chs: (keyof ChSet)[] }[] = [
  { v: 'all', l: 'All', title: 'Paint every channel', chs: ['color', 'rough', 'metal', 'height', 'emis'] },
  { v: 'color', l: 'Color', title: 'Only the base color', chs: ['color'] },
  { v: 'normal', l: 'Normal', title: 'Only relief: paints height, which becomes the normal map (raised; set Height below 0.5 to engrave)', chs: ['height'] },
  { v: 'rough', l: 'Rough', title: 'Only roughness', chs: ['rough'] },
  { v: 'metal', l: 'Metal', title: 'Only metallic', chs: ['metal'] },
  { v: 'emis', l: 'Glow', title: 'Only emissive', chs: ['emis'] },
];
/** One-click "paint only into…" switch for brushes, decals and text (ticks one channel, or all). */
export function channelTargets(get: () => ChSet, change: (fn: (c: ChSet) => void) => void): HTMLElement {
  const cur = () => { const c = get(); const on = (Object.keys(c) as (keyof ChSet)[]).filter((k) => c[k].on); return TARGETS.find((t) => t.chs.length === on.length && t.chs.every((k) => on.includes(k)))?.v ?? ''; };
  return seg(TARGETS.map((t) => ({ v: t.v, l: t.l, title: t.title })), cur, (v: string) => change((c) => {
    const t = TARGETS.find((x) => x.v === v)!;
    for (const k of Object.keys(c) as (keyof ChSet)[]) c[k].on = t.chs.includes(k);
    if (v === 'normal' && Math.abs(c.height.v - 0.5) < 0.05) c.height.v = 0.8; // flat height would show nothing
    if (v === 'emis' && !c.emis.v) c.emis.v = 1;
  }), 'Paints into');
}
export function chanControl(ch: Exclude<Ch, 'normal'>, src: { on: boolean; v: any }, onChange: () => void, def: any = (S0.ch as any)[ch]?.v) {
  const ctl = ch === 'color'
    ? colorRow(CH_LABEL[ch], () => src.v, (v) => { src.v = v; onChange(); }, { def })
    : slider({ label: CH_LABEL[ch], min: 0, max: 1, def, get: () => src.v, set: (v) => { src.v = v; onChange(); }, fmt: (v) => (ch === 'height' ? (v === 0.5 ? 'flat' : (v > 0.5 ? '+' : '') + ((v - 0.5) * 2).toFixed(2)) : v.toFixed(2)),
      // height: the slider covers −1…+1, typed values go to ±1000 (break the model if you like)
      ...(ch === 'height' ? { hardMin: 0.5 - 500, hardMax: 0.5 + 500, title: 'Type any value from −1000 to +1000 for extreme height' } : {}) });
  const cb = h('input', { type: 'checkbox', 'aria-label': 'Use ' + CH_LABEL[ch], checked: src.on ? '' : undefined }) as HTMLInputElement;
  const row = h('div.chan' + (src.on ? '' : '.off'), {}, h('label.chan-on', { title: 'Paint this channel (Alt+click: only this one)' }, cb, h('span.tg-box'), h('span.chan-dot', { style: { background: CH_DOT[ch] } })), ctl);
  cb.addEventListener('change', () => { src.on = cb.checked; row.classList.toggle('off', !src.on); onChange(); if (ch === 'opacity' && src.on) C.opacityTurnedOn(); });
  soloable(row.querySelector('.chan-on') as HTMLElement, () => {
    const keys = ['color', 'rough', 'metal', 'height', 'emis'] as const; const only = keys.every((k) => S.ch[k].on === (k === ch));
    for (const k of keys) S.ch[k].on = only ? true : k === ch; rerenderAll(); bus.emit('brush-material');
  });
  return row;
}
function paintMaterialSection() {
  const mats = h('div.presets', {}, ...PRESETS.map((p) => {
    const b = h('button.preset', { type: 'button', title: `${p.name}: roughness ${p.r}, metallic ${p.m}${p.e ? ', emissive' : ''}` }, h('span.ball', { style: ballCss(p.c || S.ch.color.v, p.r, p.m, !!p.e) }), h('span', { text: p.name }));
    b.addEventListener('click', () => { if (p.c) S.ch.color.v = p.c; S.ch.rough.v = p.r; S.ch.metal.v = p.m; S.ch.emis.v = p.e; S.ch.color.on = S.ch.rough.on = S.ch.metal.on = S.ch.emis.on = true; rerenderAll(); });
    return b;
  }));
  const rows = (['color', 'rough', 'metal', 'height', 'emis', 'opacity'] as const).map((ch) => chanControl(ch, S.ch[ch], drawPreviews));
  const targets = channelTargets(() => S.ch as any, (fn) => { fn(S.ch as any); drawPreviews(); rerenderAll(); });
  return section('Material', [targets, tips(['<b>Roughness</b>: low is shiny, high is matte.', '<b>Emissive</b> makes it glow in Roblox.', '<b>Normal</b> paints relief only.'], 'Tick what the brush paints; unticked channels are left as they are.'), ...rows,
    sub('Color'), colorBlock(() => S.ch.color.v, (c) => { S.ch.color.v = c; S.ch.color.on = true; drawPreviews(); }, () => {}, () => {}, S0.ch.color.v),
    ...normalDetail(),
    sub('Presets'), mats], { id: 'paintmat' });
}
/** The brush's Normal channel: real normal detail painted into the layer (rivets, seams, stitches, panel lines). */
function normalDetail(): (HTMLElement | null)[] {
  const N = (S.brush.nrm ||= { on: false, mode: 'shape', strength: 1, sunk: false, url: null, rel: null, name: '', flipG: false });
  const re = () => { if (N.url) getTex(N.url); rerenderAll(); };   // start loading the picture right away
  const pickBtn = h('button.btn.small.nd-pick', { type: 'button', title: 'A normal map picture to stamp (a bolt, rivet, stitch, vent…): Library normal maps, decals, alphas, or a file from your PC' },
    N.url ? h('img.nd-thumb', { src: N.url, alt: '' }) : h('span', { html: icon('srcImage', 14) }), h('span', { text: N.url ? N.name || 'Picture' : 'Pick a normal map…' }));
  pickBtn.addEventListener('click', () => pickAnyImage(pickBtn, 'normal', (img) => { Object.assign(N, { url: img.url, rel: img.rel || null, name: img.name, flipG: !!img.flipG, mode: 'image', on: true }); re(); }));
  pickBtn.addEventListener('dragover', (e) => e.preventDefault());
  pickBtn.addEventListener('drop', (e) => { e.preventDefault(); const img = droppedImage(e, 'normal'); if (img) { Object.assign(N, { url: img.url, rel: img.rel || null, name: img.name, flipG: !!img.flipG, mode: 'image', on: true }); re(); } });
  return [
    sub('Normal detail'),
    toggleRow('Paint normal detail', () => N.on, (v) => { N.on = v; re(); }, 'Paints real normals into the layer, beside its other channels: relief that catches the light without changing the height'),
    N.on ? seg([{ v: 'shape', l: 'From the shape', icon: 'raised', title: 'The brush’s alpha (or the round brush) becomes a raised or sunk bevel' }, { v: 'image', l: 'Normal map', icon: 'srcImage', title: 'Stamp a normal map picture, turned with each stamp' }], () => N.mode, (v) => { N.mode = v as 'shape' | 'image'; re(); }, 'Source') : null,
    N.on && N.mode === 'shape' ? seg([{ v: 'raised', l: 'Raised', icon: 'raised' }, { v: 'sunk', l: 'Sunk', icon: 'sunk' }], () => (N.sunk ? 'sunk' : 'raised'), (v) => { N.sunk = v === 'sunk'; re(); }, 'Relief') : null,
    N.on && N.mode === 'image' ? h('div.row', {}, pickBtn) : null,
    N.on ? slider({ label: 'Strength', min: 0, max: 3, def: 1, get: () => N.strength, set: (v) => (N.strength = v), fmt: (v) => Math.round(v * 100) + '%', title: 'How strongly the detail tilts the surface' }) : null,
    N.on && N.mode === 'image' ? toggleRow('Flip green (DirectX map)', () => N.flipG, (v) => { N.flipG = v; }, 'Normal maps made for DirectX (Unreal, some downloads) have green the other way round: tick if the detail looks lit from below') : null,
    N.on ? note(N.mode === 'image' ? 'Each stamp lays the picture over the brush, turned with it. Pick a matching alpha for its outline, or a hard round brush. Works in the 3D and 2D views.' : 'The brush’s outline becomes a bevel: pick an alpha (rivet, stitch, panel line) or use the round brush. Works in the 3D and 2D views.', 'dim') : null,
  ];
}

// ---------------------------------------------------------------- an easier color picker
function recentColors(): string[] { try { return JSON.parse(localStorage.getItem('sp.recent') || '[]'); } catch { return []; } }
function pushRecent(c: string) { const r = [c.toLowerCase(), ...recentColors().filter((x) => x !== c.toLowerCase())].slice(0, 12); try { localStorage.setItem('sp.recent', JSON.stringify(r)); } catch { /* */ } }
/** Big swatch, hex box, pick-from-model, recent colors and the Roblox BrickColor palette in one place. */
function colorBlock(get: () => string, set: (c: string) => void, start: () => void, done: () => void, def?: string) {
  const apply = (c: string) => { start(); set(c); done(); pushRecent(c); rerenderAll(); };
  const big = h('input.cb-big', { type: 'color', value: get(), 'aria-label': 'Pick a color', title: 'Click to open the color picker' }) as HTMLInputElement;
  let started = false;
  big.addEventListener('input', () => { if (!started) { start(); started = true; } set(big.value); hex.value = big.value.toUpperCase(); });
  big.addEventListener('change', () => { started = false; done(); pushRecent(big.value); rerenderAll(); });
  const hex = h('input.txt.mono.cb-hex', { type: 'text', value: get().toUpperCase(), spellcheck: 'false', 'aria-label': 'Hex color' }) as HTMLInputElement;
  hex.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') hex.blur(); });
  hex.addEventListener('change', () => { const v = hex.value.trim().replace(/^#?/, '#'); if (/^#[0-9a-f]{6}$/i.test(v)) apply(v.toLowerCase()); else hex.value = get().toUpperCase(); });
  // compact like Substance's: one color bar, its hex, and small buttons (from the model, from the screen, palette, reset)
  const pick = iconBtn('sphere', 'Take the color from a spot on the model', () => {
    toast('Click the model to take its color'); (document.getElementById('gl') as HTMLElement).style.cursor = 'crosshair';
    pickHook.fn = (uv) => { const [r, g, b] = readAt(G.out.color, uv); apply(rgbToHex(r, g, b)); };
  });
  const fromScreen = iconBtn('picker', `Pick a color from anywhere on the screen (also outside ${BRAND.name})`, async () => { const v = await pickScreenColor(); if (v) apply(v.toLowerCase()); });
  const reset = def ? iconBtn('undo', 'Back to the default color ' + def.toUpperCase(), () => apply(def)) : null;
  if (reset && get().toLowerCase() === def.toLowerCase()) reset.hidden = true;
  let palOn = false; try { palOn = localStorage.getItem('sp.cb.pal') === '1'; } catch { /* */ }
  const pal = paletteStrip(apply, get); pal.hidden = !palOn;
  const palBtn = iconBtn('palette', 'Show the color palettes', () => { palOn = !palOn; pal.hidden = !palOn; palBtn.classList.toggle('on', palOn); try { localStorage.setItem('sp.cb.pal', palOn ? '1' : '0'); } catch { /* */ } });
  palBtn.classList.toggle('on', palOn);
  return h('div.cblock.compact', {}, h('div.cb-row', {}, big, hex, pick, fromScreen, palBtn, reset || ''), pal);
}

// ---------------------------------------------------------------- fill layers
function fillSections(L: FillLayer) {
  const F = L.fill, A = F.adj;
  const start = (label: string) => () => editLayer(L, label);
  const changed = () => { L.fillDirty = true; L.thumbDirty = true; markAll(); };
  const S1 = (label: string, o: any) => slider({ ...o, label, onStart: start(label.toLowerCase()), set: (v: number) => { o.set(v); changed(); } });
  const m = L.mat; const lib = m?.id ? library.index?.materials.find((x) => x.id === m.id) : null;
  const thumbUrl = lib ? libMatThumb(lib) : null;
  // the material slot: a picture only once a material is in it (an empty slot is just a drop target)
  const matThumb = m ? h('span.slot-thumb', {}, thumbUrl ? h('img', { src: thumbUrl, alt: '' }) : m.maps.color && procDisplayUrl(m.maps.color.url) ? h('img', { src: procDisplayUrl(m.maps.color.url), alt: '' }) : '') : null;
  const slot = h('div.slot.mat' + (m ? '' : '.empty.nothumb'), { title: 'Drop a material from the Assets panel here' },
    matThumb || '',
    h('div.slot-text', {}, h('div.slot-name', { text: m ? m.name : 'Material (optional)' }), h('div.slot-sub', { text: m ? isProc(m) ? `Procedural · built at ${procSize(m.proc.res)} px · settings below` : `${m.kind === 'library' ? m.source || 'Library' : 'Image'} · ${Object.keys(m.maps).join(', ')}` : 'Drop a material here to use all its maps at once' })),
    m ? h('span.slot-btns', {}, iconBtn('refresh', 'Swap material: pick another, keeping this layer’s mask, effects and settings', (ev: MouseEvent) => C.swapMaterial(L, ev.currentTarget as HTMLElement)),
      iconBtn('close', 'Remove the material and use plain values', () => { editLayer(L, 'remove material'); L.mat = null; L.fillDirty = true; commitParamEdit(); markAll(); bus.emit('layers'); bus.emit('layer-props'); }))
      : helpTip(`<p>A fill layer covers the model with one look. There are two ways to give it that look:</p>
<p><b>A whole material</b>: drag one from the Assets panel (Materials) onto this box. Its color, roughness, metal, height and normal maps are all used at once, and the channel slots below say <i>material map</i>.</p>
<p><b>Channel by channel</b>: leave this empty and set each channel below yourself, a plain color or value, or an image dropped on that channel (an alpha, a decal, or one map of a material).</p>
<p>You can mix both: a material, with one channel swapped for another image or a plain value. The switches at the top choose which channels this layer changes at all; the rest show the layers underneath. Add a mask to the layer to put it only in some places.</p>`, 'Material or plain values'));
  slot.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes(ASSET_MIME)) { e.preventDefault(); slot.classList.add('drop'); } });
  slot.addEventListener('dragleave', () => slot.classList.remove('drop'));
  slot.addEventListener('drop', (e) => { slot.classList.remove('drop'); const id = e.dataTransfer?.getData(ASSET_MIME); const mm = library.index?.materials.find((x) => x.id === id); if (mm) { e.preventDefault(); C.applyMaterial(L, mm); } });
  // Substance-style: the channel switches, the material, "or", then one slot per channel (drop or pick an image on it)
  const toggles = h('div.chtgl', { role: 'group', 'aria-label': 'Channels this layer changes' }, ...CH_ORDER.map((ch) => {
    const fc = F.ch[ch];
    const b = h('button.chtg' + (fc.on ? '.on' : ''), { type: 'button', 'aria-pressed': String(fc.on), title: `${CH_LABEL[ch]}: ${fc.on ? 'this layer changes it' : 'not changed (the layers underneath show)'} · Alt+click: only this one`, style: { '--dot': CH_DOT[ch] } as any, text: CH_SHORT[ch] });
    b.addEventListener('click', (e) => {
      if (e.altKey) { editLayer(L, 'solo channel'); const only = CH.every((k) => F.ch[k].on === (k === ch)); for (const k of CH) F.ch[k].on = only ? true : k === ch; }
      else { editLayer(L, 'channel'); fc.on = !fc.on; if (ch === 'opacity' && fc.on) C.opacityTurnedOn(); }
      commitParamEdit(); changed(); render(); bus.emit('layers');
    });
    return b;
  }));
  const chSlots = CH_ORDER.filter((ch) => F.ch[ch].on).map((ch) => channelSlot(L, ch, changed, S1, start));
  const hasAO = !!(m && (m.maps.ao || m.maps.arm));
  return [
    ...projectionSections(F, (lbl) => editLayer(L, lbl), changed, () => render(), [slot], !!m || CH.some((c) => F.ch[c].img && F.ch[c].on)),
    section('Material', [toggles, ...chSlots,
      chSlots.length ? note('Drop an image from the Assets panel on a channel, or click it to pick one. <b>Texture / UV</b> above flips, tiles, turns and moves it.', 'dim') : note('Switch on the channels this layer should change.', 'dim')], { id: 'fillmat' }),
    isProc(m) ? procSection(L, start, changed, S1) : null,
    section('Adjustments', [
      colorRow('Tint', () => A.tint, (v) => { A.tint = v; changed(); }, { onStart: start('tint'), def: FILL0.adj.tint }),
      S1('Hue', { min: -180, max: 180, step: 1, def: FILL0.adj.hue, get: () => A.hue, set: (v: number) => (A.hue = v), fmt: (v: number) => v + '°' }),
      S1('Saturation', { min: 0, max: 2, def: FILL0.adj.sat, get: () => A.sat, set: (v: number) => (A.sat = v), fmt: pct }),
      S1('Brightness', { min: -0.5, max: 0.5, def: FILL0.adj.bright, get: () => A.bright, set: (v: number) => (A.bright = v) }),
      S1('Contrast', { min: 0, max: 2, def: FILL0.adj.contrast, get: () => A.contrast, set: (v: number) => (A.contrast = v), fmt: pct }),
      hasAO ? S1('AO into color', { min: 0, max: 1, def: FILL0.adj.ao, get: () => A.ao, set: (v: number) => (A.ao = v), fmt: pct }) : null,
      S1('Roughness ×', { min: 0, max: 2, def: FILL0.adj.roughMul, get: () => A.roughMul, set: (v: number) => (A.roughMul = v) }),
      S1('Roughness +', { min: -1, max: 1, def: FILL0.adj.roughAdd, get: () => A.roughAdd, set: (v: number) => (A.roughAdd = v) }),
      toggleRow('Invert roughness', () => A.roughInvert, (v) => { editLayer(L, 'invert'); A.roughInvert = v; changed(); }),
      S1('Metallic ×', { min: 0, max: 2, def: FILL0.adj.metalMul, get: () => A.metalMul, set: (v: number) => (A.metalMul = v) }),
      S1('Normal strength', { min: 0, max: 8, hardMax: 1000, def: FILL0.adj.normalStrength, get: () => A.normalStrength, set: (v: number) => (A.normalStrength = v) }),
      toggleRow('Flip normal green (DirectX map)', () => A.normalFlipY, (v) => { editLayer(L, 'flip normal'); A.normalFlipY = v; changed(); }),
      S1('Height strength', { min: -8, max: 8, hardMin: -1000, hardMax: 1000, def: FILL0.adj.heightStrength, get: () => A.heightStrength, set: (v: number) => (A.heightStrength = v) }),
      toggleRow('Invert height', () => A.heightInvert, (v) => { editLayer(L, 'invert height'); A.heightInvert = v; changed(); }),
      S1('Emissive ×', { min: 0, max: 2, def: FILL0.adj.emisMul, get: () => A.emisMul, set: (v: number) => (A.emisMul = v) }),
    ], { id: 'adjust', startCollapsed: !m }),
    L.mask ? null : section('Mask', [note('This fill covers the whole model. Add a black mask and paint white to place it, or add a generator for edge wear and dirt.', 'dim'),
      h('div.row.wrap', {}, btn('Add black mask', () => C.addMask(L, 0), 'small'), btn('Add white mask', () => C.addMask(L, 1), 'small'), btn('Mask with generator', () => C.addMask(L, 0, 'generator'), 'small ghost'))], { id: 'fillmask' }),
  ];
}
/** Move, turn and scale a layer or folder in the UV square (its mask goes along unless turned off). */
function transformSection(L: Layer) {
  const set = (label: string, fn: (x: LayerXf) => void, rerender = false) => {
    editLayer(L, label); const x = xfOf(L); fn(x); (L as any).xf = xfIsIdentity(x) && x.wrap === 'repeat' && x.mask ? undefined : x;
    L.thumbDirty = true; markAll(); if (rerender) { commitParamEdit(); schedule(); }
  };
  // the sizes are kept signed (below zero: flipped); the sliders show the size, the flip buttons the sign
  const size = (k: 'sx' | 'sy') => Math.abs(xfOf(L)[k]); const signed = (was: number, v: number) => (v < 0 ? v : was < 0 ? -v : v);
  const S1 = (label: string, k: 'ox' | 'oy' | 'rot', o: { min: number; max: number; step?: number; fmt: (v: number) => string }) =>
    slider({ label, ...o, def: XF0[k], get: () => xfOf(L)[k], set: (v: number) => set(label.toLowerCase(), (x) => { x[k] = v; }) });
  const lockOn = () => Math.abs(size('sx') - size('sy')) < 1e-9;
  const S2 = (label: string, k: 'sx' | 'sy') => slider({ label, min: 0.05, max: 10, softMax: 4, hardMin: -10, step: 0.01, def: 1, fmt: (v) => v.toFixed(2) + '×', get: () => size(k), onEnd: () => refreshWidgets(),
    set: (v: number) => set(label.toLowerCase(), (x) => { const both = k === 'sx' && lockOn(); x[k] = signed(x[k], v); if (both) x.sy = signed(x.sy, Math.abs(v)); }),
    // the scale pair's lock: closed while U and V are the same size
    lock: k === 'sx' ? { get: lockOn, set: (on: boolean) => set('scale lock', (y) => { y.sy = signed(y.sy, Math.abs(y.sx) + (on ? 0 : 1e-6)); }, true) } : undefined });
  const x = xfOf(L); const moved = !xfIsIdentity(x);
  const uv = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(3);
  return section('Layer UV transform', [
    S1('Layer offset U', 'ox', { min: -1, max: 1, step: 0.001, fmt: uv }),
    S1('Layer offset V', 'oy', { min: -1, max: 1, step: 0.001, fmt: uv }),
    S1('Layer UV rotation', 'rot', { min: -180, max: 180, step: 0.5, fmt: (v) => v.toFixed(1) + '°' }),
    S2('Layer scale U', 'sx'), S2('Layer scale V', 'sy'),
    flipRow((a) => xfOf(L)[a === 'u' ? 'sx' : 'sy'] < 0, (a) => set(a === 'u' ? 'flip layer' : 'flip layer upside down', (y) => { const k = a === 'u' ? 'sx' : 'sy'; y[k] = -y[k]; }, true), L.type === 'folder' ? 'folder' : 'layer', 'Flip layer'),
    seg([{ v: 'repeat', l: 'Repeat', title: 'Where the content moves away, it comes back from the other side (tiled)' }, { v: 'none', l: 'Empty', title: 'Where the content moves away, nothing shows' }], () => x.wrap, (v) => set('transform edges', (y) => { y.wrap = v; }, true), 'Edges'),
    L.mask ? toggleRow('Move the mask too', () => xfOf(L).mask, (v) => set('transform mask', (y) => { y.mask = v; }, true), 'The layer’s mask moves, turns and scales with its content') : null,
    h('div.row.wrap', {},
      btn('Reset transform', () => set('reset transform', (y) => Object.assign(y, XF0), true), 'small ghost'),
      L.type === 'paint' && moved ? btn('Apply to the paint', () => { C.applyLayerTransform(L); schedule(); }, 'small', 'Moves the painted pixels for good and resets the transform, so new strokes land under the cursor again') : null),
    note(L.type === 'folder' ? 'Moves everything inside the folder (on top of their own transforms), in the UV square.' : L.type === 'paint' && moved ? 'Moved in the UV square. New strokes are painted where they would be without the move: use Apply to the paint before painting more.' : 'Moves this layer in the UV square, like a Transform filter.', 'dim'),
  ].filter(Boolean) as HTMLElement[], { id: 'xform', startCollapsed: !moved, summary: () => (xfIsIdentity(xfOf(L)) ? 'none' : 'moved') });
}

/** A projected picture's two sections, for fill layers and pictures in masks alike. Texture / UV (2D): the picture itself, turned
 *  over, repeated, moved and turned in its own space. 3D Projection / Transform: how it is laid round the model. `head` (the slot)
 *  comes first in Texture / UV; without a picture (`on` false) there is nothing else to set. */
function projectionSections(F: FillLayer['fill'], start: (l: string) => void, changed: () => void, rerender: () => void, head: (HTMLElement | null)[] = [], on = true): (HTMLElement | null)[] {
  const X = F as any;
  // older projects flip by a tiling below zero: shown as a flip, and written down as one with the first edit (the look stays)
  const V = () => (plainTiling(F) ?? F) as any; const begin = (l: string) => { start(l); const n = plainTiling(F); if (n) Object.assign(F, n); };
  const S1 = (label: string, o: any) => slider({ ...o, label, onStart: () => begin(label.toLowerCase()), set: (v: number) => { o.set(v); changed(); } });
  const once = (label: string, fn: () => void, again = true) => { begin(label); fn(); commitParamEdit(); changed(); if (again) rerender(); };
  // a size typed below zero is a flip too
  const size = (k: 'flipU' | 'flipV', v: number) => { if (v < 0) X[k] = true; return Math.abs(v) || 0.05; };
  const tex = section('Texture / UV', [...head, ...(!on ? [] : [
    flipRow((a) => !!V()[a === 'u' ? 'flipU' : 'flipV'], (a, v) => once(a === 'u' ? 'flip texture' : 'flip texture upside down', () => { X[a === 'u' ? 'flipU' : 'flipV'] = v; }, false)),
    S1('Tiling U', { min: 0.05, max: 40, step: 0.05, softMax: 12, hardMin: -40, def: PROJ0.scale, get: () => V().scale, set: (v: number) => (F.scale = size('flipU', v)), fmt: (v: number) => v.toFixed(2) + '×', title: 'How many times the picture repeats',
      lock: { get: () => V().scaleY == null, set: (shut: boolean) => once('tiling lock', () => { if (shut) delete X.scaleY; else X.scaleY = F.scale; }) } }),
    S1('Tiling V', { min: 0.05, max: 40, step: 0.05, softMax: 12, hardMin: -40, get: () => V().scaleY ?? V().scale, set: (v: number) => (X.scaleY = size('flipV', v)), fmt: (v: number) => v.toFixed(2) + '×' }),
    S1('Offset U', { min: -1, max: 1, step: 0.005, def: PROJ0.offsetU, get: () => V().offsetU, set: (v: number) => (F.offsetU = v) }),
    S1('Offset V', { min: -1, max: 1, step: 0.005, def: PROJ0.offsetV, get: () => V().offsetV, set: (v: number) => (F.offsetV = v) }),
    S1('UV rotation', { min: -180, max: 180, step: 1, def: PROJ0.rotation, get: () => V().rotation, set: (v: number) => (F.rotation = v), fmt: (v: number) => v + '°', title: 'Turns the picture in its own space' }),
    F.projection === 'uv' || F.projection === 'tri' ? S1('Hide repetition', { min: 0, max: 1, step: 0.01, def: 0, get: () => X.stoch ?? 0, set: (v: number) => (X.stoch = v), fmt: (v: number) => (v ? Math.round(v * 100) + '%' : 'off'), title: 'Gives every repeat of the tile its own random shift and blends them at the joins, so a repeating texture stops showing a grid' }) : null,
  ])], { id: 'texuv', right: !on ? undefined : spaceTag('2D', () => { const v = V(); return !!(v.flipU || v.flipV || v.scaleY != null || v.scale !== PROJ0.scale || v.rotation || v.offsetU || v.offsetV || X.stoch); },
    () => once('reset texture', () => { Object.assign(F, PROJ0, { sharpness: F.sharpness }); for (const k of ['scaleY', 'flipU', 'flipV', 'stoch']) delete X[k]; }), 'Reset: no flips, one tile, no offset or turn') });
  if (!on) return [tex];
  return [tex, section('3D Projection / Transform', [
    selectRow('Mode', [{ v: 'uv', l: 'UV (no projection)' }, { v: 'tri', l: 'Tri-planar' }, { v: 'planar', l: 'Planar' }, { v: 'spherical', l: 'Spherical' }, { v: 'cylindrical', l: 'Cylindrical' }], () => F.projection, (v) => once('projection', () => { F.projection = v; if (v === 'tri' && F.scale === 1) F.scale = 2; }), 'UV follows the model’s UVs. Tri-planar projects from three sides and blends. Planar projects straight along one axis, spherical and cylindrical wrap around the model center.'),
    ['planar', 'spherical', 'cylindrical'].includes(F.projection) ? seg([{ v: 0, l: 'X' }, { v: 1, l: 'Y' }, { v: 2, l: 'Z' }], () => X.projAxis ?? 1, (v) => once('projection axis', () => { X.projAxis = v; }, false), 'Projection axis') : null,
    ...projXf(F, begin, changed, rerender),
    F.projection === 'tri' ? S1('Blend sharpness', { min: 1, max: 24, step: 0.5, def: PROJ0.sharpness, get: () => F.sharpness, set: (v: number) => (F.sharpness = v), fmt: (v: number) => v.toFixed(1), title: 'How hard the edge is where two of the three sides meet' }) : null,
  ], { id: 'projection', right: spaceTag('3D', () => F.projection !== 'uv', () => once('reset projection', () => { F.projection = 'uv'; F.sharpness = PROJ0.sharpness; delete X.projAxis; delete X.projRot; delete X.projPos; }), 'Reset: back to the model’s UVs') })];
}
/** A 3D projection's turn (every 3D mode) and move (Cylindrical, Spherical), as numbers and with the gizmo in the 3D view. */
function projXf(F: FillLayer['fill'], begin: (l: string) => void, changed: () => void, rerender: () => void): (HTMLElement | null)[] {
  if (F.projection === 'uv') { setFillGizmoTarget(null); return []; }
  const movable = F.projection === 'cylindrical' || F.projection === 'spherical';
  setFillGizmoTarget({ f: F, start: begin, changed, end: () => commitParamEdit() });
  const cell = (k: 'projRot' | 'projPos', i: number, l: string) => ({ l, title: k === 'projRot' ? `Turns the projection about ${l} (degrees)` : `Moves the projection along ${l}, as a share of the model’s size`,
    step: k === 'projRot' ? 1 : 0.01, decimals: k === 'projRot' ? 1 : 3, suffix: k === 'projRot' ? '°' : '', min: k === 'projRot' ? -360 : -5, max: k === 'projRot' ? 360 : 5,
    get: () => F[k]?.[i] ?? 0, set: (v: number) => { const a = [...(F[k] ?? [0, 0, 0])]; a[i] = v; F[k] = a; changed(); syncFillGizmo(); } });
  const reset = (k: 'projRot' | 'projPos', l: string) => iconBtn('refresh', `Reset the ${l.toLowerCase()}`, () => { begin('reset ' + l.toLowerCase()); delete F[k]; commitParamEdit(); changed(); syncFillGizmo(); rerender(); }, 'mini');
  const gz = h('div.row.between', {},
    toggleRow('Gizmo in the 3D view', () => FG.on, (v) => { FG.on = v; syncFillGizmo(); rerender(); }, 'Rings to turn the projection (and arrows to move it) on the model. Shift snaps to the angle steps of the decal gizmo'),
    movable && FG.on ? seg([{ v: 'translate', l: 'Move', icon: 'gzMove', title: 'The gizmo moves the projection' }, { v: 'rotate', l: 'Turn', icon: 'gzRotate', title: 'The gizmo turns the projection' }], () => FG.mode, (v) => { FG.mode = v as typeof FG.mode; syncFillGizmo(); }) : null);
  return [
    movable ? numRow('Position', [cell('projPos', 0, 'X'), cell('projPos', 1, 'Y'), cell('projPos', 2, 'Z')], { title: 'Where the middle of the projection is: Cylindrical and Spherical wrap around it', onStart: () => begin('move projection'), onEnd: () => commitParamEdit() }) : null,
    numRow('Rotation', [cell('projRot', 0, 'X'), cell('projRot', 1, 'Y'), cell('projRot', 2, 'Z')], { title: 'Turns the whole projection in 3D (UV rotation in Texture / UV turns the picture itself)', onStart: () => begin('turn projection'), onEnd: () => commitParamEdit() }),
    h('div.row.end', {}, F.projPos?.some((v) => v) && movable ? reset('projPos', 'Position') : null, F.projRot?.some((v) => v) ? reset('projRot', 'Rotation') : null),
    gz,
  ];
}

// ---------------------------------------------------------------- folders + masks
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
function folderSection(F: FolderLayer) {
  return section('Folder', [
    note(`${F.children.length} layer${F.children.length === 1 ? '' : 's'}. A folder’s opacity and mask apply to everything inside it.`, 'dim'),
    toggleRow('Pass through (no folder blending)', () => F.passthrough, (v) => { editLayer(F, 'folder blend'); F.passthrough = v; commitParamEdit(); bus.emit('layers'); }),
    sub('Opacity per channel'),
    ...CH.map((c) => slider({ label: CH_LABEL[c], min: 0, max: 1, def: 1, get: () => F.cho[c], set: (v) => { editLayer(F, 'opacity'); F.cho[c] = v; markAll(); }, fmt: pct })),
    F.mask ? null : h('div.row.wrap', {}, btn('Add black mask', () => C.addMask(F, 0), 'small'), btn('Add white mask', () => C.addMask(F, 1), 'small')),
  ], { id: 'folder' });
}
function maskSection(L: Layer, paints: boolean) {
  const m = L.mask!;
  return section('Mask', [
    toggleRow('Mask enabled', () => m.enabled, () => C.toggleMaskEnabled(L)),
    seg([{ v: 1, l: 'White', icon: 'maskWhite', title: 'The layer shows everywhere until something hides it' }, { v: 0, l: 'Black', icon: 'maskBlack', title: 'The layer shows nowhere until something shows it' }], () => m.base, (v) => { editLayer(L, 'mask base'); m.base = v; commitParamEdit(); markMaskDirty(L); }, 'Starts'),
    toggleRow('Invert mask (double-click its thumbnail)', () => !!m.invert, () => C.invertMaskBase(L)),
    ...(paints ? paintValueRows() : []),
    note('<b>Add effect</b> at the top of Layers adds generators, pictures, filters and more to this mask.', 'dim'),
    h('div.row', {}, btn('Remove mask', () => C.removeMask(L), 'small danger')),
  ], { id: 'mask' });
}

// ---------------------------------------------------------------- mask effects
function effectSections(L: Layer, e: MaskEffect): HTMLElement[] {
  const FX0 = () => EFFECT_DEFAULTS[e.type]() as any;
  const start = (lbl: string) => () => editLayer(L, lbl);
  const changed = (src = true) => { if (src) e.srcDirty = true; markMaskDirty(L); e.thumbDirty = true; };
  const S1 = (label: string, o: any, src = true) => slider({ ...o, label, onStart: start(label.toLowerCase()), set: (v: number) => { o.set(v); changed(src); } });
  const p = e.p; const out: HTMLElement[] = [];
  const common = section('Effect', [
    e.type !== 'levels' && e.type !== 'filter' ? selectRow('Blend', MASK_BLEND_MENU.filter((i) => i >= 0).map((i) => ({ v: maskBlendValue(i), l: BLENDS[i] })), () => e.blend, (v) => { editLayer(L, 'effect blend'); e.blend = +v; commitParamEdit(); changed(false); bus.emit('layers'); }) : null,
    S1('Opacity', { min: 0, max: 1, def: 1, get: () => e.opacity, set: (v: number) => (e.opacity = v), fmt: pct }, false),
  ], { id: 'fx-common' });
  const need = needsMeshMap(e);
  const warn = need ? h('div.warnbox', { html: icon('warn', 14) + `<span>Needs the baked <b>${need === 'ao' ? 'ambient occlusion' : need}</b> map.</span>` }, btn('Bake mesh maps', () => C.enterBake(), 'small primary')) : null;
  if (e.type === 'generator') {
    migrateGen(p); genDefaults(p);
    // the tile generator's stroke layer follows every change
    const gchg = () => { changed(); C.syncTileStroke(L, e); };
    const def = GEN_BY_ID.get(p.type);
    // Substance-style slot: the chosen generator's picture and name; click for the grid of every generator in the Library
    const gAsset = findFxAsset(p.preset) || generatorAssets().find((a) => a.origin === 'preset' && +a.doc.base === +p.type) || null;
    const gBtn = pickerButton({ id: gAsset?.id, label: generatorLabel(e), thumb: fxThumb(gAsset), icon: 'gen', title: 'Choose a generator from the Library', open: (b) => C.pickGenerator(b, L, e) });
    openPending(gBtn);
    const kids: (HTMLElement | null)[] = [gBtn, warn];
    if (def?.help) kids.push(note(def.help, 'dim'));
    if (p.tStrokeOf) kids.push(note('This is the <b>stroke</b> of a tile pattern on the layer below: change the pattern and the stroke there, they update this layer. Its color is this layer’s Base color.', 'dim'));
    const edit = (k: string) => () => editLayer(L, k);
    const vis = () => (def?.ctls || []).map((c) => (c.show ? (c.show(p) ? 1 : 0) : 1)).join('');
    for (const c of def?.ctls || []) {
      if (c.show && !c.show(p)) continue;
      const kind = c.kind || 'slider';
      if (kind === 'sub') { kids.push(sub(c.label)); continue; }
      if (kind === 'note') { kids.push(note(c.label, 'dim')); continue; }
      if (kind === 'select') { kids.push(selectRow(c.label, c.opts!, () => p[c.k], (v) => { edit(c.k)(); p[c.k] = typeof c.def === 'number' ? +v : v; commitParamEdit(); gchg(); render(); bus.emit('layers'); }, c.title || '')); continue; }
      if (kind === 'seg') { kids.push(seg(c.opts!, () => p[c.k], (v) => { edit(c.k)(); p[c.k] = v; commitParamEdit(); gchg(); render(); }, c.label)); continue; }
      if (kind === 'color') { kids.push(colorRow(c.label, () => p[c.k] || c.def, (v: string) => { p[c.k] = v; gchg(); }, { onStart: edit(c.k), def: c.def })); continue; }
      if (kind === 'toggle') { kids.push(toggleRow(c.label, () => !!p[c.k], (v) => { edit(c.k)(); p[c.k] = v; commitParamEdit(); gchg(); render(); }, c.title || '')); continue; }
      if (kind === 'alpha') {
        const imgs = [...(library.index?.alphas || []), ...(library.index?.decals || [])];
        kids.push(pictureSlot({ url: p.tImgUrl, name: p.tImgName, current: p.tImgId, empty: 'No image', sub: p.tImgUrl ? 'White is the tile · click to change' : 'Click to pick a shape: white is the tile',
          onPick: (id) => { const im = imgs.find((x) => x.id === id); if (!im) return; editLayer(L, 'tile image'); Object.assign(p, { tImgId: im.id, tImgUrl: api.libUrl(im.path), tImgName: im.name }); commitParamEdit(); gchg(); render(); },
          onClear: () => { editLayer(L, 'tile image'); delete p.tImgId; delete p.tImgUrl; delete p.tImgName; commitParamEdit(); gchg(); render(); } }));
        continue;
      }
      // sliders that reveal other controls (e.g. wobble → wobble scale) refresh the panel when let go
      let v0 = '';
      kids.push(slider({ label: c.label, min: c.min!, max: c.max!, step: c.step, def: c.def, curve: c.curve, fmt: c.fmt, title: c.title, get: () => p[c.k] ?? c.def,
        onStart: () => { v0 = vis(); editLayer(L, c.label.toLowerCase()); }, onEnd: () => { if (vis() !== v0) render(); },
        set: (v: number) => { p[c.k] = v; gchg(); },
        lock: c.lockKey ? { get: () => p[c.lockKey!] !== false, set: (on: boolean) => { editLayer(L, 'lock X and Y'); if (!on && p[c.lockKey!] !== false) p[c.k.replace(/X$/, 'Y')] = p[c.k] ?? c.def; p[c.lockKey!] = on; commitParamEdit(); gchg(); render(); } } : undefined }));
    }
    kids.push(toggleRow('Invert', () => p.invert, (v) => { editLayer(L, 'generator'); p.invert = v; gchg(); }));
    // an image input (like Substance's Custom input): a baked map, another layer's mask or a picture
    {
      const others = allLayers().filter((A) => A !== L && A.mask);
      const srcs = [...GEN_INPUTS, ...others.map((A) => ({ v: 'layer:' + A.id, l: 'Mask of “' + A.name + '”' }))];
      const setIn = (k: string, label: string) => (v: any) => { editLayer(L, label); p[k] = v; commitParamEdit(); e.srcDirty = true; gchg(); render(); };
      kids.push(sub('Input'), selectRow('Image input', srcs, () => p.inSrc || '', setIn('inSrc', 'generator input'), 'An image for the generator to use: a baked map, another layer’s mask or a picture'));
      if (p.inSrc) {
        kids.push(seg([{ v: 1, l: 'Mask' }, { v: 2, l: 'Curvature' }, { v: 3, l: 'Add' }, { v: 4, l: 'Cut out' }], () => +(p.inMode ?? 1), setIn('inMode', 'input use'), 'Use input as'));
        kids.push(note(({ 1: 'The result shows only where the input is white.', 2: 'Edge-based generators (wear, edges, dirt) read the input instead of the baked curvature: gray is flat, white an edge.', 3: 'The input is added on top (the lighter of the two).', 4: 'The result is removed where the input is white.' } as any)[+(p.inMode ?? 1)], 'dim'));
        if (p.inSrc === 'img') {
          const imgs = [...(library.index?.alphas || []), ...(library.index?.decals || [])];
          kids.push(pictureSlot({ url: p.inImgUrl, name: p.inImgName, current: p.inImgId,
            onPick: (id) => { const im = imgs.find((x) => x.id === id); if (!im) return; editLayer(L, 'input picture'); Object.assign(p, { inImgId: im.id, inImgUrl: api.libUrl(im.path), inImgName: im.name }); commitParamEdit(); e.srcDirty = true; gchg(); render(); },
            onClear: () => { editLayer(L, 'input picture'); delete p.inImgId; delete p.inImgUrl; delete p.inImgName; commitParamEdit(); e.srcDirty = true; gchg(); render(); } }));
          kids.push(S1('Tiling', { min: 0.25, max: 32, step: 0.01, curve: 'log', def: 1, get: () => p.inScale ?? 1, set: (v: number) => { p.inScale = v; e.srcDirty = true; }, fmt: (v: number) => v.toFixed(2) + '×' }));
        }
        kids.push(S1('Input contrast', { min: 0, max: 8, step: 0.01, def: 1, get: () => p.inContrast ?? 1, set: (v: number) => { p.inContrast = v; e.srcDirty = true; }, fmt: (v: number) => v.toFixed(2) }),
          S1('Input brightness', { min: -1, max: 1, step: 0.001, def: 0, get: () => p.inBias ?? 0, set: (v: number) => { p.inBias = v; e.srcDirty = true; }, fmt: (v: number) => (v * 100).toFixed(0) }),
          toggleRow('Invert input', () => !!p.inInv, (v) => setIn('inInv', 'invert input')(v)));
      }
    }
    if (def?.micro) {
      const anchors = C.anchorsBelow(L);
      kids.push(sub('Micro details'),
        selectRow('From anchor', [{ v: '', l: anchors.length ? 'None' : 'None (add an anchor point first)' }, ...anchors.map((A) => ({ v: String(A.id), l: C.anchorLabel(A) }))], () => (p.anchor == null ? '' : String(p.anchor)), (v) => { editLayer(L, 'micro details'); p.anchor = v === '' ? null : +v; commitParamEdit(); gchg(); render(); }, 'Painted height at an anchor point (bolts, seams, scratches) adds its own edges and cavities'),
        p.anchor != null ? S1('Micro detail strength', { min: 0, max: 2, def: FX0().micro, get: () => p.micro ?? 0.6, set: (v: number) => (p.micro = v), fmt: pct }) : null);
    }
    out.push(section('Generator', kids, { id: 'fx-gen', right: fxMenu([
      { label: 'Save as generator preset…', run: () => C.saveGeneratorPreset(e) },
      ...(e.p.preset ? [{ label: 'Update the preset it came from', run: () => C.updateFxPreset(e) }] : []),
      { label: 'Reset to ' + (gAsset ? `“${gAsset.name}”` : 'defaults'), run: () => { editLayer(L, 'reset generator'); if (gAsset) { const keep = p.preset; Object.assign(e, { p: { ...generatorParams(gAsset), preset: keep } }); } else { for (const c of def?.ctls || []) if (c.k && c.def !== undefined) p[c.k] = c.def; } commitParamEdit(); e.srcDirty = true; gchg(); render(); bus.emit('layers'); } },
    ]) }));
  } else if (e.type === 'fill') {
    // Substance's Fill effect: one Grayscale slot (a uniform value, an anchor point below, or a picture), picked from a
    // categorized resource list
    const mode: string = p.mode || 'value';
    const A = mode === 'anchor' && p.anchor != null ? findLayer(p.anchor)?.L || null : null;
    const ast = mode === 'anchor' ? C.anchorState(p.anchor, L) : 'none';
    const v = Math.round((p.value ?? 1) * 255);
    const thumb = mode === 'image' && p.imageUrl ? h('img', { src: p.imageUrl, alt: '' }) : mode === 'anchor' ? h('span.slot-ic', { html: icon('anchor', 18) }) : h('span.slot-swatch', { style: { background: `rgb(${v},${v},${v})` } });
    const slot = h('div.slot.fxslot', { role: 'button', tabindex: 0, title: 'Click to choose what fills the mask: a uniform value, an anchor point or a picture' },
      h('span.slot-thumb', {}, thumb),
      h('div.slot-text', {}, h('div.slot-name', { text: mode === 'value' ? 'grayscale' : mode === 'image' ? p.imageName || 'No picture' : A ? C.anchorLabel(A) : 'Missing anchor point' }),
        h('div.slot-sub', { text: mode === 'value' ? 'uniform color' : mode === 'image' ? (String(p.imageId || '').startsWith('decal') ? 'decal' : 'alpha') : ast === 'above' ? 'anchor point above this layer: not read' : ast === 'gone' ? 'removed' : 'anchor point' })),
      h('span.slot-caret', { html: icon('chevronDown', 12) }));
    const pick = () => {
      const below = C.anchorsBelow(L);
      const items: PickItem[] = [{ id: 'u', name: 'Uniform color', group: 'Uniform', thumb: null, icon: 'srcValue', title: 'One gray value everywhere' },
        ...below.map((X) => ({ id: 'a:' + X.id, name: C.anchorLabel(X), group: 'Anchor points', thumb: null, icon: 'anchor', title: `The stack as it looks at “${X.name}”` })),
        ...(library.index?.alphas || []).map((im) => ({ id: 'i:' + im.id, name: im.name, group: 'Alphas', thumb: api.libUrl(im.path), icon: 'alpha' })),
        ...(library.index?.decals || []).map((im) => ({ id: 'i:' + im.id, name: im.name, group: 'Decals', thumb: api.libUrl(im.path), icon: 'alpha' }))];
      openPicker(slot, { title: 'Grayscale', tabs: true, items, current: mode === 'value' ? 'u' : mode === 'anchor' ? 'a:' + p.anchor : 'i:' + p.imageId,
        groups: ['Uniform', 'Anchor points', 'Alphas', 'Decals'], emptyFor: { 'Anchor points': 'No anchor point below this layer yet. Right-click a layer under it › Add anchor point.' },
        onPick: (id) => {
          editLayer(L, 'fill source');
          if (id === 'u') p.mode = 'value';
          else if (id.startsWith('a:')) { p.mode = 'anchor'; p.anchor = +id.slice(2); p.anchorCh ||= 'color'; }
          else { const im = [...(library.index?.alphas || []), ...(library.index?.decals || [])].find((x) => x.id === id.slice(2)); if (im) Object.assign(p, { mode: 'image', imageId: im.id, imageRel: im.path, imageUrl: api.libUrl(im.path), imageName: im.name, useAlpha: im.id.startsWith('decal') }); }
          commitParamEdit(); e.srcDirty = true; changed(); render();
        } });
    };
    slot.addEventListener('click', pick); slot.addEventListener('keydown', (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); pick(); } });
    const kids: (HTMLElement | null)[] = [sub('Grayscale'), slot];
    if (mode === 'value') kids.push(S1('Grayscale', { min: 0, max: 1, def: FX0().value, get: () => p.value, set: (x: number) => (p.value = x), fmt: pct }));
    else if (mode === 'anchor') {
      kids.push(selectRow('Channel', [{ v: 'color', l: 'Base color (brightness)' }, { v: 'height', l: 'Height' }, { v: 'rough', l: 'Roughness' }, { v: 'metal', l: 'Metallic' }, { v: 'emis', l: 'Emissive' }, { v: 'mask', l: 'Its mask' }],
        () => p.anchorCh || 'color', (x) => { editLayer(L, 'anchor channel'); p.anchorCh = x; commitParamEdit(); e.srcDirty = true; changed(); }, 'What the anchor gives the mask: a channel of the stack at the anchor, or the anchored layer’s own mask'));
      if (ast === 'above') kids.push(note('This anchor point is above the layer, so it is not read (Substance breaks the reference the same way). Move the anchored layer below this one.', 'warn'));
      if (A) kids.push(h('div.row', {}, btn('Go to anchor point', () => C.goToAnchor(A.id), 'small ghost', 'Select the anchored layer')));
    } else kids.push(toggleRow('Use the picture’s alpha', () => p.useAlpha, (x) => { editLayer(L, 'fill image'); p.useAlpha = x; changed(); }));
    kids.push(toggleRow('Invert', () => p.invert, (x) => { editLayer(L, 'fill'); p.invert = x; changed(); }));
    out.push(section('Fill', kids, { id: 'fx-fill' }));
    if (mode === 'image') out.push(...(projectionSections(p as any, (l) => editLayer(L, l), () => changed(), () => render()) as HTMLElement[]));
  } else if (e.type === 'anchor') {
    const anchors = C.anchorsBelow(L);
    const A = anchors.find((x) => x.id === p.layer); const ast = C.anchorState(p.layer, L);
    out.push(section('Anchor reference', [
      tips(['<b>Edges</b> on painted height: wear the edges of painted bolts or seams.', '<b>Value</b>: reuse a painted color or height as a mask.'], 'Reads the layer stack as it looks at an anchor point.'),
      selectRow('Anchor', [{ v: '', l: anchors.length ? 'Choose…' : 'No anchor points yet' }, ...anchors.map((x) => ({ v: String(x.id), l: C.anchorLabel(x) + (C.anchorLabel(x) !== x.name ? ' · ' + x.name : '') }))], () => (A ? String(A.id) : ''), (v) => { editLayer(L, 'anchor'); p.layer = v === '' ? null : +v; commitParamEdit(); changed(); render(); bus.emit('layers'); }),
      selectRow('Channel', [{ v: 'height', l: 'Height' }, { v: 'color', l: 'Base color (brightness)' }, { v: 'rough', l: 'Roughness' }, { v: 'metal', l: 'Metallic' }, { v: 'emis', l: 'Emissive' }], () => p.channel, (v) => { editLayer(L, 'anchor channel'); p.channel = v; commitParamEdit(); changed(); }),
      seg([{ v: 'value', l: 'Value' }, { v: 'edges', l: 'Edges' }, { v: 'cavity', l: 'Cavities' }], () => p.mode, (v) => { editLayer(L, 'anchor mode'); p.mode = v; commitParamEdit(); changed(); render(); }, 'Use'),
      p.mode !== 'value' ? S1('Width (px)', { min: 1, max: 24, step: 0.5, def: FX0().radius, get: () => p.radius, set: (v: number) => (p.radius = v) }) : null,
      S1('Contrast', { min: 0.1, max: 10, step: 0.05, def: FX0().contrast, get: () => p.contrast, set: (v: number) => (p.contrast = v) }),
      S1('Offset', { min: -1, max: 1, def: FX0().bias, get: () => p.bias, set: (v: number) => (p.bias = v) }),
      toggleRow('Invert', () => p.invert, (v) => { editLayer(L, 'anchor'); p.invert = v; changed(); }),
      ast === 'above' ? note('The chosen anchor point is above this layer, so it is not read. Move the anchored layer below this one.', 'warn') : null,
      A ? h('div.row', {}, btn('Go to anchor point', () => C.goToAnchor(A.id), 'small ghost', 'Select the anchored layer')) : null,
    ], { id: 'fx-anchor' }));
  } else if (e.type === 'levels') {
    const lAsset = findFxAsset(p.preset) || filterAssets('mask').find((a) => a.origin === 'preset' && a.doc.base === 'levels') || null;
    const lBtn = pickerButton({ id: lAsset?.id, label: filterLabel(e), thumb: fxThumb(lAsset), icon: 'levels', title: 'Choose a filter from the Library', open: (b) => C.pickMaskFilter(b, L, e) });
    openPending(lBtn);
    out.push(section('Levels', [lBtn,
      levelsEditor({
        get: () => ({ inMin: p.inMin, gamma: p.gamma, inMax: p.inMax, outMin: p.outMin, outMax: p.outMax }),
        set: (v) => { Object.assign(p, v); changed(false); }, start: () => editLayer(L, 'levels'), end: () => commitParamEdit(),
        hist: () => levelsHistogram(e), rev: () => levelsInputRev(e),
      }),
      note('The waves show the mask as it is just before this effect. A mask is gray only, so Levels works on its brightness.', 'dim'),
      h('div.row', {}, h('button.btn.small.ghost.icon-invert', { type: 'button', title: 'Invert (swap the output range)', 'aria-label': 'Invert', html: icon('invert', 16), onclick: () => { editLayer(L, 'levels'); [p.outMin, p.outMax] = [p.outMax, p.outMin]; commitParamEdit(); changed(false); refreshWidgets(); } }), btn('Reset', () => { editLayer(L, 'levels'); Object.assign(p, { inMin: 0, inMax: 1, gamma: 1, outMin: 0, outMax: 1 }); commitParamEdit(); changed(false); refreshWidgets(); }, 'small ghost')),
    ], { id: 'fx-levels', right: fxMenu([{ label: 'Save as filter preset…', run: () => C.saveMaskFilterPreset(e) }, ...(e.p.preset ? [{ label: 'Update the preset it came from', run: () => C.updateFxPreset(e) }] : [])]) }));
  } else if (e.type === 'filter') {
    const fAsset = findFxAsset(p.preset) || filterAssets('mask').find((a) => a.origin === 'preset' && a.doc.base === p.kind) || null;
    const fBtn = pickerButton({ id: fAsset?.id, label: filterLabel(e), thumb: fxThumb(fAsset), icon: 'filter', title: 'Choose a filter from the Library', open: (b) => C.pickMaskFilter(b, L, e) });
    openPending(fBtn);
    const kids: (HTMLElement | null)[] = [fBtn];
    if (p.kind === 'invert') kids.push(note('An old-style invert filter. The mask now has one Invert switch instead (double-click its thumbnail).', 'dim'),
      h('div.row', {}, btn('Use the mask’s Invert switch instead', () => C.convertInvertFilter(L, e), 'small')));
    if (p.kind === 'blur') kids.push(S1('Radius (px)', { min: 0.5, max: 64, step: 0.5, def: FX0().radius, get: () => p.radius, set: (v: number) => (p.radius = v) }, false));
    if (p.kind === 'threshold') kids.push(S1('Level', { min: 0, max: 1, def: FX0().level, get: () => p.level, set: (v: number) => (p.level = v) }, false), S1('Softness', { min: 0, max: 1, def: FX0().soft, get: () => p.soft, set: (v: number) => (p.soft = v) }, false));
    if (NEW_MASK_FILTERS.has(p.kind)) for (const c of FILTER_CTLS[p.kind] || []) {
      if (p[c.k] === undefined) p[c.k] = (CFX_DEFAULTS as any)[p.kind]?.()[c.k];
      if (c.show && !c.show(p)) continue;
      const showsOthers = (FILTER_CTLS[p.kind] || []).some((x) => x.show);
      if (c.opts) { kids.push(selectRow(c.label, c.opts, () => p[c.k] ?? 0, (v) => { editLayer(L, 'filter'); p[c.k] = +v; commitParamEdit(); changed(false); render(); }, c.title || '')); continue; }
      kids.push(c.toggle ? toggleRow(c.label, () => !!p[c.k], (v) => { editLayer(L, 'filter'); p[c.k] = v; commitParamEdit(); changed(false); if (showsOthers) render(); })
        : S1(c.label, { min: c.min, max: c.max, step: c.step, fmt: c.fmt, title: c.title, def: (CFX_DEFAULTS as any)[p.kind]?.()[c.k], get: () => p[c.k], set: (v: number) => (p[c.k] = v) }, false));
    }
    if (p.kind === 'contrast') kids.push(S1('Contrast', { min: 0, max: 10, step: 0.05, def: FX0().contrast, get: () => p.contrast, set: (v: number) => (p.contrast = v) }, false), S1('Brightness', { min: -1, max: 1, def: FX0().offset, get: () => p.offset, set: (v: number) => (p.offset = v) }, false));
    out.push(section('Filter', kids, { id: 'fx-filter', right: fxMenu([{ label: 'Save as filter preset…', run: () => C.saveMaskFilterPreset(e) }, ...(e.p.preset ? [{ label: 'Update the preset it came from', run: () => C.updateFxPreset(e) }] : [])]) }));
  } else if (e.type === 'colorsel') {
    const cols: string[] = p.colors;
    const md = M.model; const partCols = (md?.partNames || []).map((n, i) => { const c = (window as any).THREE_HSL ? null : null; void c; const hh = (i * 0.61803398875) % 1; return { n, hex: hslHex(hh, 0.62, 0.55) }; });
    const pick = btn('Pick from the model', () => {
      if (!meshMaps.id) { toast('Bake the ID map first'); return; }
      toast('Click the model to pick a color'); (document.getElementById('gl') as HTMLElement).style.cursor = 'crosshair';
      pickHook.fn = (uv) => { const [r, g, b] = readAt(meshMaps.id!, uv); editLayer(L, 'color selection'); p.colors = [...cols, rgbToHex(r, g, b)].slice(-8); commitParamEdit(); changed(); render(); };
    }, 'small primary');
    out.push(section('Color selection', [warn,
      note('Selects areas of the baked ID map. Each mesh or material part gets its own ID color.', 'dim'),
      h('div.row.wrap', {}, ...cols.map((c, i) => h('button.colchip', { type: 'button', title: 'Remove ' + c, style: { background: c }, onclick: () => { editLayer(L, 'color selection'); p.colors = cols.filter((_, j) => j !== i); commitParamEdit(); changed(); render(); } })), cols.length ? '' : h('span.dim', { text: 'No colors yet' })),
      h('div.row', {}, pick),
      partCols.length ? sub('Parts') : null,
      partCols.length ? h('div.partlist', {}, ...partCols.map((pc) => h('button.partit', { type: 'button', onclick: () => { if (cols.includes(pc.hex)) return; editLayer(L, 'color selection'); p.colors = [...cols, pc.hex].slice(-8); commitParamEdit(); changed(); render(); } }, h('span.colchip.sm', { style: { background: pc.hex } }), h('span', { text: pc.n })))) : null,
      S1('Tolerance', { min: 0.01, max: 0.6, def: FX0().tolerance, get: () => p.tolerance, set: (v: number) => (p.tolerance = v) }),
    ], { id: 'fx-colorsel' }));
  } else if (e.type === 'compare') {
    const byLayer = p.source === 'layer';
    const others = allLayers().filter((x) => x !== L && (byLayer || x.mask));
    out.push(section(byLayer ? 'Layer as mask' : 'Compare mask', [
      seg([{ v: 'layer', l: 'Layer’s paint', title: 'Where the other layer has paint' }, { v: 'mask', l: 'Layer’s mask' }], () => (byLayer ? 'layer' : 'mask'), (v) => { editLayer(L, 'compare source'); p.source = v === 'layer' ? 'layer' : 'mask'; commitParamEdit(); changed(); render(); bus.emit('layers'); }, 'Use'),
      note(byLayer ? 'Uses the shape you painted on another layer. Paint on that layer (it can stay hidden) and this mask follows.' : 'Uses another layer’s mask. Set the blend below to Subtract to cut it out, Multiply to keep only the overlap.', 'dim'),
      others.length ? selectRow('Layer', [{ v: '', l: 'Choose…' }, ...others.map((x) => ({ v: x.id, l: x.name }))], () => p.layer ?? '', (v) => { editLayer(L, 'compare mask'); p.layer = v === '' ? null : +v; const o = findLayerName(+v); if (byLayer && o) e.name = 'Layer: ' + o; commitParamEdit(); changed(); bus.emit('layers'); }) : note(byLayer ? 'There are no other layers.' : 'No other layer has a mask yet.', 'dim'),
    ], { id: 'fx-compare' }));
  }
  out.push(common);
  return out;
}
/** The ≡ menu at the right of a generator / filter section header (Substance's preset menu). */
function fxMenu(items: { label: string; run: () => void }[]) {
  const b = h('button.ib.sec-menu', { type: 'button', title: 'Presets', 'aria-label': 'Presets', html: icon('menu', 14) });
  b.addEventListener('click', (ev) => { ev.stopPropagation(); showMenuBeside(items, b); });
  return b;
}
/** Open the picker of an effect that was just added (once its button is on screen). */
function openPending(btnEl: HTMLElement) {
  const id = activeEffect()?.id; if (id == null || pickHint.effect !== id) return;
  pickHint.effect = null;
  requestAnimationFrame(() => { if (btnEl.isConnected) btnEl.click(); });
}
// ---------------------------------------------------------------- fill channel slots
const CH_ORDER: Ch[] = ['color', 'height', 'rough', 'metal', 'normal', 'emis', 'opacity'];
const CH_SHORT: Record<Ch, string> = { color: 'color', height: 'height', rough: 'rough', metal: 'metal', normal: 'nrm', emis: 'emiss', opacity: 'op' };
/** Put an image on one fill channel (it then follows the layer's Projection: tiling, rotation, offset). */
function setChannelImage(L: FillLayer, ch: Ch, img: ChannelImage) {
  const fc = L.fill.ch[ch]; editLayer(L, 'channel map'); fc.img = img; fc.anchor = null; fc.useMap = true; fc.on = true;
  commitParamEdit(); syncLayerTextures(); L.fillDirty = true; L.thumbDirty = true; markAll(); schedule(); bus.emit('layers');
}
/** What an asset dragged from the shelf gives a channel: an alpha or decal picture, or a material's map for that channel. */
function assetImageFor(id: string, ch: Ch): { url: string; rel: string; name: string } | null {
  const ix = library.index; if (!ix) return null;
  const im = [...ix.alphas, ...ix.decals].find((x) => x.id === id);
  if (im) return { url: api.libUrl(im.path), rel: im.path, name: im.name };
  // a material gives its map for this channel; without one, its color map
  const m = ix.materials.find((x) => x.id === id); const key = CH_MAP_KEY[ch];
  const rel = m && key && m.maps[key] ? m.maps[key] : m?.maps.color || null;
  return m && rel ? { url: api.libUrl(rel), rel, name: `${m.name} · ${rel === (key && m.maps[key]) ? CH_LABEL[ch].toLowerCase() : 'base color'}` } : null;
}
/** An image file from the PC: kept inside the project (it does not need to stay where it was). */
function fileImage(f: File) { const key = randKey(); embedBlobs.set(key, f); return { url: URL.createObjectURL(f), name: f.name.replace(/\.[^.]+$/, ''), embedKey: key }; }
const isImageFile = (f: File) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|bmp|tga|gif|tiff?|exr)$/i.test(f.name);
function chooseImageFile(): Promise<File | null> {
  const inp = h('input', { type: 'file', accept: 'image/*,.tga,.exr' }) as HTMLInputElement;
  return new Promise((res) => { inp.addEventListener('change', () => res(inp.files?.[0] || null)); inp.addEventListener('cancel', () => res(null)); inp.click(); });
}
function channelSlot(L: FillLayer, ch: Ch, changed: () => void, S1: (label: string, o: any) => HTMLElement, start: (l: string) => () => void) {
  const F = L.fill, fc = F.ch[ch];
  const hasMap = channelHasMap(L, ch); const mapped = hasMap && fc.useMap; const fromMat = mapped && !fc.img;
  const url = mapped ? channelMapUrl(L, ch) : null;
  const sub = fc.img ? fc.img.name : fromMat ? `${L.mat!.name} · material map` : ch === 'normal' ? ((fc as any).nc && (fc as any).nc.toLowerCase() !== '#8080ff' ? 'One color ' + (fc as any).nc.toUpperCase() : 'Flat') + ' · drop a normal map here' : (ch === 'color' ? 'Plain color' : 'Plain value') + ' · drop an image here';
  // a picture only when an image drives the channel: a plain value is shown by the control under the slot
  const anc = fc.anchor != null ? findLayer(fc.anchor)?.L || null : null; const ast = fc.anchor != null ? C.anchorState(fc.anchor, L) : 'none';
  const thumb = fc.anchor != null ? h('span.slot-thumb', {}, h('span.slot-ic', { html: icon('anchor', 18) })) : url && procDisplayUrl(url) ? h('span.slot-thumb', {}, h('img', { src: procDisplayUrl(url), alt: '' })) : null;
  if (fc.anchor != null) { const gone = h('button.ib.mini', { type: 'button', title: 'Stop reading the anchor point', html: icon('close', 11) }); gone.addEventListener('click', (e) => { e.stopPropagation(); setChannelAnchor(L, ch, null); });
    const slot = h('div.slot.chslot.mapped.fxslot', { role: 'button', tabindex: 0, title: `${CH_LABEL[ch]}: reads an anchor point (click to pick another source)` },
      h('span.chdot', { style: { background: CH_DOT[ch] } }), thumb!, h('div.slot-text', {}, h('div.slot-name', { text: CH_LABEL[ch] }), h('div.slot-sub', { text: `Anchor point · ${anc ? C.anchorLabel(anc) : 'removed'}${ast === 'above' ? ' · above this layer: not read' : ''}` })), gone);
    slot.addEventListener('click', () => pickChannelMap(L, ch, slot));
    return h('div.chblock', {}, slot, anc ? h('div.row', {}, btn('Go to anchor point', () => C.goToAnchor(anc.id), 'small ghost', 'Select the anchored layer')) : '', ast === 'above' ? note('The anchor point is above this layer, so this channel reads nothing. Move the anchored layer below.', 'warn') : '');
  }
  const clear = fc.img ? h('button.ib.mini', { type: 'button', title: hasMaterialMap(L, ch) ? 'Remove the image (back to the material’s map)' : 'Remove the image (back to a ' + (ch === 'color' ? 'color' : 'value') + ')', html: icon('close', 11) }) : null;
  clear?.addEventListener('click', (e) => { e.stopPropagation(); editLayer(L, 'channel map'); fc.img = null; if (!channelHasMap(L, ch)) fc.useMap = false; commitParamEdit(); changed(); render(); });
  // a material's map can be switched off for this channel (plain value) and back on
  const matTog = !fc.img && hasMaterialMap(L, ch) ? h('button.btn.small.ghost', { type: 'button', text: fc.useMap ? 'Value' : 'Texture', title: fc.useMap ? 'Use a plain value instead of the material’s map' : 'Use the material’s map' }) : null;
  matTog?.addEventListener('click', (e) => { e.stopPropagation(); editLayer(L, 'channel source'); fc.useMap = !fc.useMap; commitParamEdit(); changed(); render(); });
  const slot = h('div.slot.chslot' + (mapped ? '.mapped' : '.nothumb'), { role: 'button', tabindex: 0, title: `${CH_LABEL[ch]}: click to pick an image, or drop one here from the Assets panel` },
    h('span.chdot', { style: { background: CH_DOT[ch] } }), thumb || '',
    h('div.slot-text', {}, h('div.slot-name', { text: CH_LABEL[ch] }), h('div.slot-sub', { text: sub })), matTog || '', clear || '');
  const pick = () => pickChannelMap(L, ch, slot);
  slot.addEventListener('click', pick);
  slot.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  // any picture: a Library asset, or an image file dragged in from Explorer
  slot.addEventListener('dragover', (e) => { const t = e.dataTransfer?.types || []; if (t.includes(ASSET_MIME) || t.includes('Files')) { e.preventDefault(); e.stopPropagation(); slot.classList.add('drop'); } });
  slot.addEventListener('dragleave', () => slot.classList.remove('drop'));
  slot.addEventListener('drop', (e) => {
    slot.classList.remove('drop');
    if (!e.dataTransfer?.files.length && !e.dataTransfer?.getData(ASSET_MIME)) return;
    e.preventDefault(); e.stopPropagation();
    const img = droppedImage(e, ch);
    if (img) setChannelImage(L, ch, img); else toast('That has no picture to use', 'bad');
  });
  // under the slot: the value when it is uniform, levels when an image drives a value channel
  let ctl: HTMLElement | null = null;
  if (!mapped && ch === 'color') ctl = h('div', {}, colorLinkRow(L, changed), colorLinkOf(L) ? colorLinkOffsets(L, changed, S1) : colorBlock(() => fc.v, (c) => { fc.v = c; changed(); }, () => editLayer(L, 'color'), () => { commitParamEdit(); bus.emit('layers'); }, FILL0.ch.color.v));
  else if (!mapped && ch === 'normal') ctl = h('div.nrm-uni', {}, colorBlock(() => (fc as any).nc || '#8080ff', (c) => { (fc as any).nc = c; fc.on = true; changed(); }, () => editLayer(L, 'normal color'), () => { commitParamEdit(); bus.emit('layers'); }, '#8080ff'),
    h('div.dim.small', { text: 'One normal for the whole layer, like a color: #8080FF is flat; more red tilts it right, more green up.' }));
  else if (!mapped && ch !== 'normal') ctl = S1(CH_LABEL[ch], { min: 0, max: 1, def: (FILL0.ch as any)[ch].v, get: () => fc.v, set: (v: number) => (fc.v = v) });
  else if (mapped && ch !== 'color' && ch !== 'normal') ctl = channelLevels(L, ch, changed);
  return h('div.chblock', {}, slot, ctl || '');
}
/** A procedural material's settings (like a Substance material's parameters): changing one builds its tiles again,
 *  a quick preview while you drag and the full size when you let go. */
function procSection(L: FillLayer, start: (l: string) => () => void, changed: () => void, S1: (label: string, o: any) => HTMLElement) {
  const st = () => (L.mat as any).proc as ProcSettings; const def = procDef(st().id); if (!def) return null;
  const rebuild = (fn: (s: ProcSettings) => void) => {
    const s2: ProcSettings = JSON.parse(JSON.stringify(st())); fn(s2);
    const pm = procMaterial(s2); if (pm) L.mat = pm; L.fillDirty = true; changed(); bus.emit('layer-props');
  };
  const rows: (HTMLElement | null)[] = [note(def.desc + '.', 'dim')];
  let grp = '';
  for (const p of def.params) {
    if (p.group && p.group !== grp) { grp = p.group; rows.push(h('div.proc-group', { text: p.group })); }
    const get = () => st().params[p.id] ?? p.def;
    const setP = (v: any) => rebuild((s) => { s.params[p.id] = v; });
    if (p.type === 'select') rows.push(selectRow(p.label, (p.opts || []).map((o) => ({ v: String(o.v), l: o.l })), () => String(get()), (v) => { editLayer(L, p.label.toLowerCase()); const o = (p.opts || []).find((q) => String(q.v) === v); setP(o ? o.v : v); commitParamEdit(); }, p.title));
    else if (p.type === 'color') rows.push(colorRow(p.label, get, setP, { onStart: start(p.label.toLowerCase()), def: p.def }));
    else if (p.type === 'bool') rows.push(toggleRow(p.label, get, (v) => { editLayer(L, p.label.toLowerCase()); setP(v); commitParamEdit(); }, p.title));
    else if (p.id === 'seed') {
      const row = S1(p.label, { min: p.min ?? 0, max: p.max ?? 999, step: 1, def: p.def, get, set: (v: number) => setP(Math.round(v)), title: p.title });
      rows.push(h('div.row.proc-seed', {}, row, iconBtn('refresh', 'Another random variation', () => { editLayer(L, 'random seed'); setP(Math.floor(Math.random() * 1000)); commitParamEdit(); render(); })));
    } else rows.push(S1(p.label, { min: p.min ?? 0, max: p.max ?? 1, step: p.step ?? (p.type === 'int' ? 1 : 0.01), def: p.def, get, set: (v: number) => setP(p.type === 'int' ? Math.round(v) : v), title: p.title,
      fmt: p.type === 'int' ? (v: number) => String(Math.round(v)) : undefined }));
  }
  rows.push(selectRow('Texture size', [{ v: '0', l: `Texture set size (${procSize(0)})` }, ...[512, 1024, 2048, 4096].map((n) => ({ v: String(n), l: n >= 1024 ? n / 1024 + 'K' : String(n) }))],
    () => String(st().res || 0), (v) => { editLayer(L, 'material size'); rebuild((s) => { s.res = +v; }); commitParamEdit(); render(); },
    'The size its tiles are built at. They repeat with the Projection scale, so a tile smaller than the texture set is sharp enough when it repeats a few times.'),
    h('div.row', {}, btn('Reset parameters', () => { editLayer(L, 'reset material settings'); rebuild((s) => { s.params = { ...procDefaults(def) }; }); commitParamEdit(); render(); }, 'small ghost'),
      st().stack ? btn(st().stack.graph ? 'Edit in Material Graph Editor' : 'Edit in Material Lab', () => bus.emit('matlab-open', st().stack), 'small', st().stack.graph ? 'Open this material’s nodes in the Material Graph Editor' : 'Open this material’s layers in Material Lab')
        : btn('Edit in Material Graph Editor', () => bus.emit('matgraph-open-builtin', { id: st().id, params: st().params }), 'small', 'Open this built-in material as a node graph (with these settings) to change anything in it and save it to your Library')));
  return section('Material parameters', rows, { id: 'procmat' });
}
/** "Color from": this layer's own color, or another fill layer's (inherited, with offsets kept relative to it). */
function colorLinkRow(L: FillLayer, changed: () => void) {
  const lk = colorLinkOf(L);
  const others = allLayers().filter((X) => X.type === 'fill' && X !== L) as FillLayer[];
  return selectRow('Color from', [{ v: '', l: 'Its own color' }, ...others.map((X) => ({ v: String(X.id), l: X.name }))], () => (lk ? String(lk.from) : ''), (v: string) => {
    editLayer(L, v ? 'inherit color' : 'own color');
    const c = L.fill.ch.color as any;
    if (v) c.link = { from: +v, hue: lk?.hue || 0, sat: lk?.sat || 0, val: lk?.val || 0 };
    else { c.v = fillColorHex(L); delete c.link; }   // unlinking keeps the color it had
    commitParamEdit(); L.fillDirty = true; changed(); render(); bus.emit('layers');
  }, 'Take the base color from another fill layer: change that layer’s color and this one follows, keeping its own hue, saturation and value offsets');
}
function colorLinkOffsets(L: FillLayer, changed: () => void, S1: (label: string, o: any) => HTMLElement) {
  const lk = colorLinkOf(L)!; const A = findLayer(lk.from)?.L;
  const sw = h('span.link-sw', { style: { background: fillColorHex(L) } as any, title: 'The color this layer paints' });
  const upd = () => { sw.style.background = fillColorHex(L); L.fillDirty = true; changed(); };
  return h('div.link-box', {},
    h('div.row', {}, sw, h('span.dim', { text: `Follows ${A ? A.name : 'a layer that is gone'}${lk.hue || lk.sat || lk.val ? ', shifted' : ''}.` })),
    S1('Hue shift', { min: -180, max: 180, step: 1, def: 0, get: () => lk.hue, set: (v: number) => { lk.hue = v; upd(); }, fmt: (v: number) => (v > 0 ? '+' : '') + Math.round(v) + '°' }),
    S1('Saturation', { min: -1, max: 1, step: 0.01, def: 0, get: () => lk.sat, set: (v: number) => { lk.sat = v; upd(); }, fmt: (v: number) => (v > 0 ? '+' : '') + Math.round(v * 100) }),
    S1('Value', { min: -1, max: 1, step: 0.01, def: 0, get: () => lk.val, set: (v: number) => { lk.val = v; upd(); }, fmt: (v: number) => (v > 0 ? '+' : '') + Math.round(v * 100) }));
}
const hasMaterialMap = (L: FillLayer, ch: Ch) => channelHasMapOfMaterial(L, ch);
const CH_MAP_KEY: Partial<Record<Ch, string>> = { color: 'color', rough: 'rough', metal: 'metal', height: 'height', normal: 'normal', emis: 'emissive', opacity: 'opacity' };
const channelHasMapOfMaterial = (L: FillLayer, ch: Ch) => { const fc = L.fill.ch[ch]; const keep = fc.img; fc.img = null; const r = channelHasMap(L, ch); fc.img = keep; return r; };
export type ChannelImage = { url: string; rel?: string; name: string; embedKey?: string; flipG?: boolean };
/** Pick any image for one channel: that channel's maps from Library materials first, then decals, alphas, every other
 *  material map, or a file from the PC (kept inside the project). Shared by fill layers and decals. */
export function pickAnyImage(anchor: HTMLElement, ch: Ch, onPick: (img: ChannelImage) => void, reader?: Layer, onAnchor?: (id: number) => void) {
  const ix = library.index; if (!ix) return;
  const key = CH_MAP_KEY[ch];
  const items: { id: string; name: string; group: string; thumb: string | null; icon: string; title?: string; url: string; rel: string; flipG?: boolean }[] = [];
  // anchor points below the layer: the stack as it looks there, for this channel (like a Substance fill layer's anchor source)
  if (reader && onAnchor && ch !== 'normal') for (const A of C.anchorsBelow(reader)) items.push({ id: 'a:' + A.id, name: C.anchorLabel(A), group: 'Anchor points', thumb: null, icon: 'anchor', title: `${CH_LABEL[ch]} of the stack at “${A.name}”`, url: '', rel: '' });
  if (key) for (const m of ix.materials) { const rel = m.maps[key]; if (rel) items.push({ id: 'm:' + m.id, name: m.name, group: CH_LABEL[ch] + ' maps', thumb: api.libUrl(rel), icon: 'sphere', title: CH_LABEL[ch] + ' map of ' + m.name, url: api.libUrl(rel), rel, flipG: ch === 'normal' && m.normalFormat === 'dx' }); }
  for (const im of [...ix.decals, ...ix.alphas]) items.push({ id: 'i:' + im.id, name: im.name, group: im.id.startsWith('decal') ? 'Decals' : 'Alphas', thumb: api.libUrl(im.path), icon: 'alpha', url: api.libUrl(im.path), rel: im.path });
  const MAPN: Record<string, string> = { color: 'base color', rough: 'roughness', metal: 'metallic', height: 'height', normal: 'normal', emissive: 'emissive', opacity: 'opacity', ao: 'occlusion', arm: 'AO/rough/metal', gloss: 'gloss' };
  for (const m of ix.materials) for (const [k, rel] of Object.entries(m.maps)) if (rel && k !== key) items.push({ id: 'o:' + m.id + ':' + k, name: `${m.name} · ${MAPN[k] || k}`, group: 'Other material maps', thumb: api.libUrl(rel as string), icon: 'sphere', url: api.libUrl(rel as string), rel: rel as string, flipG: k === 'normal' && m.normalFormat === 'dx' });
  const fromFile = h('button.btn.small.ghost', { type: 'button', html: icon('folder', 13) + ' From a file…', title: 'Any image on your PC (it is kept inside the project)' });
  fromFile.addEventListener('click', async () => { closePicker(); const f = await chooseImageFile(); if (f) { if (isImageFile(f)) onPick(fileImage(f)); else toast('That is not an image file', 'bad'); } });
  openPicker(anchor, {
    title: CH_LABEL[ch] + ' map', items, current: null, empty: 'No images in the Library yet.', footer: [fromFile], tabs: true, groups: reader && onAnchor && ch !== 'normal' ? ['Anchor points'] : undefined, emptyFor: { 'Anchor points': 'No anchor point below this layer yet. Right-click a layer under it › Add anchor point.' },
    onPick: (id) => { if (id.startsWith('a:') && onAnchor) { onAnchor(+id.slice(2)); return; } const it = items.find((x) => x.id === id); if (it) onPick({ url: it.url, rel: it.rel, name: it.name, flipG: it.flipG || undefined }); },
  });
}
/** The picture a drop gives a channel: an image file from Explorer, or a Library asset (null: nothing usable). */
export function droppedImage(e: DragEvent, ch: Ch): ChannelImage | null {
  const file = [...(e.dataTransfer?.files || [])].find(isImageFile); if (file) return fileImage(file);
  const id = e.dataTransfer?.getData(ASSET_MIME); return id ? assetImageFor(id, ch) : null;
}
function pickChannelMap(L: FillLayer, ch: Ch, anchor: HTMLElement) { pickAnyImage(anchor, ch, (img) => setChannelImage(L, ch, img), L, (id) => setChannelAnchor(L, ch, id)); }
/** A fill channel that reads an anchor point below (null: back to the image / value). */
function setChannelAnchor(L: FillLayer, ch: Ch, id: number | null) {
  const fc = L.fill.ch[ch]; editLayer(L, id == null ? 'channel source' : 'channel anchor');
  fc.anchor = id; if (id != null) { fc.img = null; fc.useMap = true; fc.on = true; } else if (!channelHasMap(L, ch)) fc.useMap = false;
  L.fillDirty = true; commitParamEdit(); markAll(); bus.emit('layers'); render();
}
/** Black point, white point and invert for a mapped channel (applied to the map before its strength). */
function channelLevels(L: FillLayer, ch: Ch, changed: () => void) {
  const fc = L.fill.ch[ch]; const lv = () => (fc.lv ||= { lo: 0, hi: 1, inv: false });
  const S2 = (label: string, k: 'lo' | 'hi', def: number) => slider({ label, min: 0, max: 1, step: 0.005, compact: true, def, get: () => fc.lv?.[k] ?? def, onStart: () => editLayer(L, 'channel levels'), set: (v: number) => { lv()[k] = v; changed(); }, fmt: (v: number) => Math.round(v * 100) + '' });
  return h('div.chan-lv', {}, S2('Black', 'lo', 0), S2('White', 'hi', 1),
    h('button.btn.small.ghost.icon-invert' + (fc.lv?.inv ? '.on' : ''), { type: 'button', title: 'Invert', 'aria-label': 'Invert', html: icon('invert', 16), 'aria-pressed': String(!!fc.lv?.inv), onclick: () => { editLayer(L, 'channel invert'); lv().inv = !lv().inv; commitParamEdit(); changed(); schedule(); } }));
}
function findLayerName(id: number) { return allLayers().find((x) => x.id === id)?.name; }
function hslHex(hh: number, s: number, l: number) {
  const a = s * Math.min(l, 1 - l); const f = (n: number) => { const k = (n + hh * 12) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return rgbToHex(f(0), f(8), f(4));
}
export { drawPreviews };
