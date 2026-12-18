import { BRAND } from '../brand';
// Every user-facing action, shared by menus, toolbar buttons, shortcuts and drag-and-drop.
import { DRAWING_ACCEPT, decalToSvg, drawingSvg, drawingText, isDrawingFile } from '../decals/drawing';
import { renderSvg, trimSvg, svgColors } from '../decals/svgdecal';
import { layerHooks } from '../paths/paths';
import { anchorLayers, anchorsBelow, anchorLabel } from '../layers/anchors';
import { procAlpha, procFromUrl, type ProcBrush } from '../painting/procbrush';
import { genDefaults } from '../layers/generators';
import { findLayer , liveHooks, toolLock, pick, pickTool } from '../core/state';
import { S, ToolId, activeLayer, activeEffect, FillLayer, PaintLayer, Layer, MaterialSource, EffectType, EFFECT_LABEL, allLayers, Ch, CH, MaskEffect, CH_LABEL } from '../core/state';
import { RES, allocResolution, markAll, markDirty, meshMaps, updateAOPreview, bindDisplayMat, display, G } from '../core/core';
import { M, checkHealth, renderMask } from '../core/model';
import { particlesBusy, particleFinishNow } from '../painting/particlesim';
import { undo as hUndo, redo as hRedo, clearHistory, history, H, pushHistory, structEntry, beginGroup, endGroup } from '../core/history';
import {
  newPaintLayer, newFillLayer, newFolder, insertLayer, deleteLayer, duplicateLayer, clearLayer, clearMaskPaint, materialFromLibrary, setLayerMaterial, mapFor,
  commitParamEdit, syncLayerTextures, copyInto, editLayer, pixelEdit, newMask, newEffect, disposeMask, layerChange, markMaskDirty, groupIntoFolder,
} from '../layers/layers';
import { invalidateAllSources, needsMeshMap } from '../layers/masks';
import { fillWholeLayer, path, live } from '../painting/stroke';
import { loadTex, getTex } from '../core/textures';
import { frameModel, setViewMode, setEnvironment, updateSymPlane, applyDisplay, frame2D, swapViews, maskView, setMaskView } from '../viewport/viewport';
import { api, LibMaterial, LibImage, LibSmart } from '../io/api';
import { applySmart, missingMeshMaps, smartFromLayer, SmartDoc } from '../layers/smart';
import { renderAllPaths, bakePaths, bakeMaskDecals } from '../paths/paths';
import { mirrorLayerPaint } from '../painting/mirrorpaint';
import { toggleQuickMask } from '../layers/quickmask';
import { DEC, Decal, DecalSrc, DecalProj, decalEdit, commitDecalEdit, selectDecal, decalHomeOf, decalMaps, mirrorUnpaired, unmirrorDecals, unmirroredDecals, mirroredDecals, type DecalChans, DECAL_STYLES, defaultText } from '../decals/decals';
import { faceAtUV } from '../painting/stroke';
import { decalDown, decalUp } from '../decals/decaltool';
import * as THREE from 'three';
import { bakeAllSets, bakeState } from '../baking/bake';
import { generatorAssets, filterAssets, findFxAsset, fxThumb, applyGeneratorTo, applyMaskFilterTo, contentFilter, generatorDoc, maskFilterDoc, contentFilterDoc, generatorParams, type FxTarget } from '../library/fxassets';
import { openPicker, pickHint, type PickItem } from '../library/assetpicker';
import type { LibPreset } from '../io/api';
import { loadLibrary, library, matThumb } from '../io/library';
import { saveProject, saveProjectAs } from '../io/project';
import { exportGLB } from '../io/export';
import { reloadMesh, regenerateUVs } from '../io/meshio';
import { bus, randKey, rgbToHex, h } from '../util';
import { PREFS, setPrefs } from '../core/prefs';
import { useToolProfile } from '../painting/toolprofiles';
import { hideSnapDot } from '../painting/snap';
import { raycastAt, readAt } from '../painting/stroke';
import { toast } from './toast';
import { modal, refreshWidgets } from './widgets';
import { CfxType, CFX_LABEL, userCfxOf, newCfx } from '../layers/contentfx';
import { embedBlobs } from '../core/textures';
import { makeRT, pass, type RT } from '../gl/gpu';
import { matCopy } from '../gl/shaders';
import { hasXf, xfOf, chainXf, xfTexture } from '../layers/layerxf';
import { MESH_MAP_LABEL } from '../core/state';
import { TS, forEachSet, resizeAllGpu, resizeActiveGpu, switchSet, setVisible, forSelectedSets, selectedSets } from '../layers/sets';
import { LSel, isSelected, clearLayerSelection, multiLayers, deleteSelection, duplicateSelection, groupSelectionIntoFolder, copyLayers, pasteLayers, clipboardInfo, ungroupSelection, selectedLayers, setSelectionVisible, mergeSelection } from '../layers/multi';
export { switchSet, setVisible };

export function setTool(t: ToolId) { if (toolLock.on) { toast(toolLock.why || 'Tools are off in this mode'); return; } void path; useToolProfile(t); S.tool = t; pickTool(); bus.emit('tool'); }
export function undo() {
  // a particle brush still running: Undo stops it, and what it painted so far becomes its undo step (undo again to remove it)
  if (S.tool === 'particle' && particlesBusy()) { particleFinishNow(); toast('Particles stopped: what they painted is kept (Ctrl+Z again removes it)'); return; }
  // a live gradient (an open stroke) steps through its own edits
  if (liveHooks.undo()) return;
  if (live.stroke) return; commitParamEdit(); hUndo(); syncLayerTextures(); }
export function redo() { if (liveHooks.redo()) return; if (live.stroke) return; commitParamEdit(); hRedo(); syncLayerTextures(); }
/** Jump to a point in the history panel. */
export function historyTo(index: number) {
  liveHooks.settle();
  if (live.stroke) return; commitParamEdit();
  while (H.index > index) hUndo();
  while (H.index < index && H.index < history.length) hRedo();
  syncLayerTextures();
}

export const save = () => saveProject().catch((e) => toast('Save failed: ' + e.message, 'bad'));
export async function saveAs() {
  // the desktop app asks where with the system's save dialog
  if ((await saveProjectAs().catch((e) => { toast('Save failed: ' + e.message, 'bad'); return true; })) !== null) return;
  const name = await askText('Save project as', 'Project name', S.projectName || S.name);
  if (name) await saveProject(name).catch((e) => toast('Save failed: ' + e.message, 'bad'));
}
export async function askText(title: string, label: string, value: string, ok = 'Save'): Promise<string | null> {
  const inp = document.createElement('input'); inp.className = 'txt'; inp.value = value; inp.setAttribute('aria-label', label);
  const wrap = document.createElement('label'); wrap.className = 'field'; wrap.append(Object.assign(document.createElement('span'), { textContent: label }), inp);
  const v = await modal(title, wrap, [{ label: 'Cancel', value: null }, { label: ok, value: 'ok', primary: true }], { width: 420, onOpen: () => setTimeout(() => inp.select(), 0) });
  return v ? inp.value.trim() || null : null;
}

/** A name and an optional description (shown under the big hover preview in the Library and pickers). */
async function askPresetName(title: string, name: string, desc: string): Promise<{ name: string; description: string } | null> {
  const inp = document.createElement('input'); inp.className = 'txt'; inp.value = name; inp.setAttribute('aria-label', 'Name');
  const ta = document.createElement('textarea'); ta.className = 'txt'; ta.rows = 3; ta.value = desc; ta.placeholder = 'What it does, where it works best (optional)'; ta.setAttribute('aria-label', 'Description');
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  const field = (label: string, el: HTMLElement) => { const w = document.createElement('label'); w.className = 'field'; w.append(Object.assign(document.createElement('span'), { textContent: label }), el); return w; };
  const body = document.createElement('div'); body.append(field('Name', inp), field('Description', ta));
  const v = await modal(title, body, [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }], { width: 440, onOpen: () => setTimeout(() => inp.select(), 0) });
  return v && inp.value.trim() ? { name: inp.value.trim(), description: ta.value.trim() } : null;
}

// ---------------------------------------------------------------- selection
export function select(L: Layer | null, target: 'content' | 'mask' = 'content', effect: number | null = null) {
  liveHooks.settle();
  commitParamEdit();
  // Properties turns from the tool's settings to the layer's
  if (pick.tool) { pick.tool = pick.fresh = false; bus.emit('layer-props'); }
  // already selected just like this: nothing changes, so nothing re-draws (a re-draw would swallow a double-click)
  if (L && S.active === L.id && S.target === target && S.effect === effect && LSel.ids.size === 1 && LSel.ids.has(L.id)) return;
  if (!L) clearLayerSelection(); else if (!isSelected(L)) LSel.ids = new Set([L.id]);
  S.active = L ? L.id : null; S.target = target; S.effect = effect;
  bus.emit('layers'); bus.emit('layer-props');
}

// ---------------------------------------------------------------- layers
/** Quick mask on and off (Shift+Q): layers/quickmask.ts. */
export function quickMask() { if (!M.model || S.mode !== 'paint') return; toggleQuickMask(setTool as (t: string) => void, select); }
export function addPaintLayer() { if (!M.model) return; forSelectedSets('new paint layer', () => insertLayer(newPaintLayer(), undefined, 'new paint layer')); }
export function addFolder() { if (!M.model) return; forSelectedSets('new folder', () => insertLayer(newFolder(), undefined, 'new folder')); }
/** Ctrl+E: merge the selected layers into one paint layer, or the active one down into the layer below. */
export function mergeLayers() { if (!M.model) return; const msg = mergeSelection(); if (msg) toast(msg); else toast('Merged into one paint layer', 'ok'); }
export function groupSelection() { if (multiLayers()) groupSelectionIntoFolder(); else groupIntoFolder(); }
/** Copied layers are kept in the app: the clipboard only says so, or Ctrl+V would take an older drawing still on it. */
const markCopied = () => { void navigator.clipboard?.writeText('SurfacePaint layers').catch(() => {}); };
/** Copy the selected layers (Ctrl+C); paste them into this or another texture set (Ctrl+V). */
/** Ctrl+X: copy the selected layers, then delete them (paste them anywhere with Ctrl+V). */
export function cutSelected() { const n = copyLayers(); if (!n) return; markCopied(); deleteSelection(); toast(`Cut ${n} layer${n === 1 ? '' : 's'}. Press Ctrl+V to paste them.`); }
export function copySelected() { const n = copyLayers(); if (n) markCopied(); if (n) toast(`Copied ${n} layer${n === 1 ? '' : 's'}. Select a texture set and press Ctrl+V to paste.`); }
export function copySetLayers(i: number) {
  const t = TS.sets[i]; if (!t) return;
  const ls = i === TS.cur ? S.layers : t.layers; const n = copyLayers([...ls].reverse(), t.name);
  if (n) toast(`Copied all ${n} layers of ${t.name}. Right-click another texture set › Paste, or select it and press Ctrl+V.`, 'ok', undefined, 6000);
}
export function pasteLayersHere(replace = false, setIndex?: number) {
  if (!clipboardInfo()) { toast('Nothing copied yet. Right-click a texture set › Copy layers, or select layers and press Ctrl+C.'); return; }
  if (setIndex !== undefined && setIndex !== TS.cur) switchSet(setIndex);
  let n = 0; forSelectedSets(replace ? 'replace layers' : 'paste layers', () => { n = pasteLayers(replace); });
  syncLayerTextures();
  if (n) toast(`Pasted ${clipboardInfo()}${selectedSets().length > 1 ? ` into ${selectedSets().length} texture sets` : ''}.`, 'ok');
}
export function ungroupSelected() { if (!ungroupSelection()) toast('Select a folder (or a layer inside one) to ungroup it.'); }
export function toggleSelectedVisible() { const ls = selectedLayers(); if (!ls.length) return; setSelectionVisible(!ls[0].visible, ls); }
/** Delete what is selected: a mask effect when one is selected (never its whole layer), else the layer(s). */
export function deleteSelected() {
  const L = activeLayer();
  if (L && S.target === 'mask' && S.effect != null && L.mask?.effects.some((e) => e.id === S.effect)) { deleteEffect(L, S.effect); return; }
  if (L && S.target === 'mask' && L.mask && S.effect == null && !multiLayers()) { removeMask(L); return; } // the mask itself is selected
  if (multiLayers()) deleteSelection(); else deleteLayer();
}
export function duplicateSelected() { if (multiLayers()) duplicateSelection(); else duplicateLayer(); }
export function addFillLayer(mat?: MaterialSource | null, at?: { list: Layer[]; index: number }) {
  if (!M.model) return null;
  if (selectedSets().length > 1) { let first: FillLayer | null = null; forSelectedSets(mat ? 'add material' : 'new fill layer', () => { const L = addFillLayerHere(mat); if (L && !first) first = L; }); return first as FillLayer | null; }
  return addFillLayerHere(mat, at);
}
function addFillLayerHere(mat?: MaterialSource | null, at?: { list: Layer[]; index: number }) {
  const L = newFillLayer(mat ? mat.name : undefined);
  // a new layer covers height and normal too (flat when it has no maps for them), like Substance: the bumps of the
  // layers underneath do not show through it
  L.fill.ch.normal.on = true; L.fill.ch.height.on = true;
  if (mat) {
    L.mat = mat;
    const hh = M.model.health; L.fill.projection = hh && hh.level !== 'ok' ? 'tri' : 'uv';
    if (L.fill.projection === 'tri') L.fill.scale = 2;
    L.fill.ch.emis.on = !!mat.maps.emissive; L.fill.ch.opacity.on = !!mat.maps.opacity;
    if (!mat.maps.metal && !mat.maps.arm) L.fill.ch.metal.v = 0;
  }
  L.fillDirty = true;
  insertLayer(L, at, mat ? 'add material' : 'new fill layer');
  syncLayerTextures();
  return L;
}
export function addMaterialLayer(m: LibMaterial, at?: { list: Layer[]; index: number }) {
  const L = addFillLayer(materialFromLibrary(m), at);
  if (L) toast(`Added ${m.name}. Right-click it › Add black mask, then paint where it should show.`);
}
/** Add a smart material as a folder; bake the mesh maps its masks need if they are missing. */
export async function addSmart(sm: LibSmart, at?: { list: Layer[]; index: number }) {
  if (!M.model || !sm.doc) { if (sm.error) toast(sm.name + ': ' + sm.error, 'bad'); return; }
  let missing: string[] = [];
  if (selectedSets().length > 1) forSelectedSets('add smart material', () => { missing = applySmart(sm.doc as SmartDoc).missing; });
  else missing = applySmart(sm.doc as SmartDoc, at).missing;
  if (missing.length) toast(`${sm.name}: not in your Library: ${missing.join(', ')}. Those layers use plain values.`, 'bad', undefined, 8000);
  const need = missingMeshMaps(sm.doc as SmartDoc);
  if (need.length && !bakeState.running) {
    toast(`${sm.name} needs ${need.map((m) => MESH_MAP_LABEL[m].toLowerCase()).join(' and ')}. Baking ${need.length > 1 ? 'them' : 'it'} now…`, '', undefined, 5000);
    await bakeAllSets(need);
    toast(`${sm.name} is ready.`, 'ok');
  } else toast(`Added smart material ${sm.name}. Open the folder to tweak each layer.`, 'ok');
}
/** The ID color under a screen point (null when off the model or no ID map yet). */
export function idColorAt(x: number, y: number): string | null {
  if (!meshMaps.id) return null; const hit = raycastAt(x, y); if (!hit?.uv) return null;
  const [r, g, b] = readAt(meshMaps.id, hit.uv); return rgbToHex(r, g, b);
}
/** Ctrl + drop (as in Substance Painter): add a material or smart material that shows only on the part under the cursor,
 *  through a Color selection mask on the ID map. The ID map is baked first when there is none, from the vertex colors
 *  when the mesh has them (else from its materials, else its UV islands), so one texture set can hold many parts. */
export async function addMaterialOnId(kind: 'mat' | 'smart', a: any, x: number, y: number) {
  if (!M.model) return;
  if (!raycastAt(x, y)?.uv) { toast('Drop it on the model: Ctrl + drop applies it to the part under the cursor'); return; }
  if (!meshMaps.id) {
    if (bakeState.running) { toast('Wait for the bake to finish, then drop it again'); return; }
    const md = M.model; const mats = md.partMat ? new Set(md.partMat).size : 1;
    S.bake.id.source = md.hasVcol ? 'vcolor' : mats > 1 ? 'mesh' : 'island';
    toast(`Baking the ID map from the ${md.hasVcol ? 'vertex colors' : mats > 1 ? 'materials' : 'UV islands'}…`, '', undefined, 4000);
    await bakeAllSets(['id']);
    if (!meshMaps.id) { toast('Could not bake the ID map', 'bad'); return; }
  }
  const hex = idColorAt(x, y); if (!hex) return;
  let L: Layer | null = null;
  if (kind === 'smart') {
    if (!a.doc) { if (a.error) toast(a.name + ': ' + a.error, 'bad'); return; }
    const r = applySmart(a.doc as SmartDoc); L = r.folder;
    if (r.missing.length) toast(`${a.name}: not in your Library: ${r.missing.join(', ')}. Those layers use plain values.`, 'bad', undefined, 8000);
  } else L = addFillLayerHere(materialFromLibrary(a));
  if (!L) return;
  // the mask goes on with the layer (undo removes both in one step)
  L.mask = newMask(0); const e = newEffect('colorsel', { colors: [hex], tolerance: 0.08 }); e.name = 'Color selection'; L.mask.effects.push(e);
  L.mask.dirty = true; markAll(); bus.emit('layers'); bus.emit('layer-props');
  toast(`${a.name} applied to this part only (ID ${hex}). Add colors in its Color selection mask to cover more parts.`, 'ok', undefined, 6000);
  if (kind === 'smart') { const need = missingMeshMaps(a.doc as SmartDoc); if (need.length && !bakeState.running) await bakeAllSets(need); }
}
export async function saveSmartMaterial(L: Layer | null = activeLayer()) {
  if (!L) return;
  const name = await askText('Save as smart material', 'Name', L.name, 'Save'); if (!name) return;
  const { doc, skipped } = smartFromLayer(L, name.trim());
  if (!doc.layers.length) { toast('Nothing to save: smart materials keep fill layers, folders, decals and text, and their masks (not painted pixels).', 'bad', undefined, 7000); return; }
  try {
    const r = await api.saveSmart(name.trim(), doc); await loadLibrary(true);
    toast(`Saved to ${r.path}` + (skipped.length ? `. Left out: ${skipped.join(', ')} (painted pixels don't carry over to other meshes).` : ''), 'ok', undefined, 8000);
  } catch (e: any) { toast('Could not save: ' + e.message, 'bad'); }
}
/** Edit › Clear paint: wipe what was painted on the selection (the layer's paint, or the selected mask's paint). */
export function clearPaint(L: Layer | null = activeLayer()) {
  if (!L) return; const e = activeEffect();
  if (S.target === 'mask' && L.mask) { if (e?.type === 'paint') clearMaskPaint(L, e); else clearMaskPaint(L); return; }
  if (L.type === 'paint') clearLayer(L); else if (L.mask) clearMaskPaint(L); else toast('Nothing painted to clear here');
}
/** Quick mask from a polygon selection: the polygon tool now fills a black mask (made if needed) with white, so the
 *  faces you click, box or lasso become the only place the layer shows. */
export function polyIntoMask(L: Layer | null = activeLayer()) {
  if (!L) { toast('Select a layer first'); return; }
  const e = activeEffect();
  if (!L.mask) addMask(L, 0, 'paint');
  else if (!(S.target === 'mask' && S.active === L.id && e?.type === 'paint')) {
    const pe = [...L.mask.effects].reverse().find((x) => x.type === 'paint');
    if (pe) select(L, 'mask', pe.id); else addEffect('paint', undefined, L);
  }
  if (S.tool !== 'poly') setTool('poly'); S.brush.maskValue = 1;
  bus.emit('brush'); bus.emit('layer-props');
  toast(`Polygon fill now paints ${L.name}'s mask white: click, box or lasso faces to show the layer only there (Shift erases).`, 'ok', undefined, 6000);
}
/** Swap a fill layer's material for another from the Library: its mask, effects, opacity, blend and color settings
 *  stay; only the maps underneath change (height, normal and glow follow what the new material has). */
export function swapMaterial(L: FillLayer, anchor: HTMLElement) {
  const ix = library.index; if (!ix?.materials.length) { toast('No materials in the Library yet'); return; }
  openPicker(anchor, {
    title: 'Swap material', current: L.mat?.id ?? null,
    items: ix.materials.map((m) => ({ id: m.id, name: m.name, group: m.origin === 'custom' ? 'Custom' : 'Presets', thumb: matThumb(m), icon: 'sphere', title: m.name })),
    empty: 'No materials found. They live in <span class="mono">Library\\Custom Imports\\Materials</span>.',
    onPick: (id) => {
      const m = ix.materials.find((x) => x.id === id); if (!m) return;
      const had = L.mat; const oldName = had?.name; const src = materialFromLibrary(m);
      if (!had) { setLayerMaterial(L, src); syncLayerTextures(); return; }
      commitParamEdit(); editLayer(L, 'swap material'); L.mat = src;
      for (const ch of ['normal', 'height', 'emis'] as const) { const has = !!mapFor(src, ch); L.fill.ch[ch].on = has; if (has) L.fill.ch[ch].useMap = true; }
      for (const ch of ['color', 'rough', 'metal'] as const) if (mapFor(src, ch)) L.fill.ch[ch].useMap = true;
      if (oldName && L.name === oldName) L.name = m.name;
      L.fillDirty = true; L.thumbDirty = true; commitParamEdit(); markAll(); syncLayerTextures();
      bus.emit('layers'); bus.emit('layer-props'); toast(`${L.name}: material swapped to ${m.name}`, 'ok');
    },
  });
}
export function applyMaterial(L: FillLayer, m: LibMaterial) { setLayerMaterial(L, materialFromLibrary(m)); syncLayerTextures(); toast(`${L.name}: material set to ${m.name}`); }
export { deleteLayer, duplicateLayer, clearLayer, fillWholeLayer };

// ---------------------------------------------------------------- masks
export function addMask(L: Layer | null = activeLayer(), base: 0 | 1 = 1, firstEffect?: EffectType, p?: Record<string, any>) {
  if (!L) return;
  addMaskRaw(L, base, firstEffect, p);
}
function addMaskRaw(L: Layer, base: 0 | 1, firstEffect?: EffectType, p?: Record<string, any>) {
  if (!L) return;
  let eid: number | null = null;
  layerChange(L, base ? 'add white mask' : 'add black mask', () => {
    if (L.mask) disposeMask(L.mask);
    L.mask = newMask(base);
    if (firstEffect) { const e = newEffect(firstEffect, p); L.mask.effects.push(e); eid = e.id; }
  });
  S.active = L.id; S.target = 'mask'; S.effect = eid;
  bus.emit('layers'); bus.emit('layer-props');
  if (firstEffect) warnMeshMap();
}
/** Use where layer `src` has paint as (part of) `dst`'s mask. The source layer is hidden: it now works as a stencil. */
export function addLayerAsMask(src: Layer, dst: Layer, invert = false) {
  if (src === dst) return;
  let eid: number | null = null;
  layerChange(dst, 'use ' + src.name + ' as ' + (invert ? 'inverted ' : '') + 'mask', () => {
    const fresh = !dst.mask;
    if (!dst.mask) dst.mask = newMask(invert ? 1 : 0);
    const e = newEffect('compare', { layer: src.id, source: 'layer' }); e.name = (invert ? 'Not layer: ' : 'Layer: ') + src.name;
    // shows where painted: replaces the black base (or adds); inverted: subtracts from white
    e.blend = invert ? 3 : fresh ? 0 : 4;
    dst.mask.effects.push(e); eid = e.id;
  });
  if (src.visible) { editLayer(src, 'hide layer'); src.visible = false; commitParamEdit(); markAll(); }
  S.active = dst.id; S.target = 'mask'; S.effect = eid;
  bus.emit('layers'); bus.emit('layer-props');
  toast(`${src.name} now shapes the mask of ${dst.name}. It was hidden; paint on it to change the mask.`, 'ok', undefined, 6000);
}
export function removeMask(L: Layer | null = activeLayer()) {
  if (!L || !L.mask) return;
  layerChange(L, 'remove mask', () => { L.mask = null; });
  S.target = 'content'; S.effect = null; bus.emit('layers'); bus.emit('layer-props');
}
export function toggleMaskEnabled(L: Layer) { if (!L.mask) return; editLayer(L, L.mask.enabled ? 'disable mask' : 'enable mask'); L.mask.enabled = !L.mask.enabled; commitParamEdit(); markAll(); bus.emit('layers'); }
/** Flip the whole mask (one switch per mask, no extra filter). */
/** Replace an old "Invert" filter with the mask's invert switch (one undo step). */
export function convertInvertFilter(L: Layer, e: MaskEffect) {
  if (!L.mask) return; const m = L.mask; const on = e.visible;
  layerChange(L, 'invert filter to switch', () => { m.effects = m.effects.filter((x) => x !== e); if (on) m.invert = !m.invert; });
  if (S.effect === e.id) S.effect = null; bus.emit('layers'); bus.emit('layer-props');
}
export function invertMaskBase(L: Layer) { if (!L.mask) return; const on = !L.mask.invert; layerChange(L, on ? 'invert mask' : 'un-invert mask', () => { L.mask!.invert = on; }); toast(on ? 'Mask inverted' : 'Mask back to normal'); }
/** Add an effect to the selected layer's mask (creating a white mask if there is none). */
export function addEffect(type: EffectType, p?: Record<string, any>, L: Layer | null = activeLayer()) {
  if (!L) { toast('Select a layer first'); return; }
  const e = newEffect(type, p); e.name = EFFECT_LABEL[type];
  if (type === 'fill' && p?.mode !== 'image') e.p.value = 0;
  layerChange(L, 'add ' + EFFECT_LABEL[type].toLowerCase(), () => {
    if (!L.mask) L.mask = newMask(type === 'paint' ? 0 : 1);
    // insert above the selected effect, else on top
    const i = L.mask.effects.findIndex((x) => x.id === S.effect);
    L.mask.effects.splice(i >= 0 ? i + 1 : L.mask.effects.length, 0, e);
  });
  S.active = L.id; S.target = 'mask'; S.effect = e.id;
  // a new, empty generator or filter opens its picker (as in Substance)
  if ((type === 'generator' || type === 'filter') && !p) pickHint.effect = e.id;
  bus.emit('layers'); bus.emit('layer-props');
  warnMeshMap(e);
}
function warnMeshMap(e = activeEffect()) {
  if (!e) return; const need = needsMeshMap(e);
  if (need) toast(`This effect reads the ${MESH_MAP_LABEL[need as 'ao']} mesh map. Bake it first.`, '', { label: 'Open baking', run: () => enterBake() }, 8000);
}
export function deleteEffect(L: Layer, id: number) {
  if (!L.mask) return;
  layerChange(L, 'delete effect', () => { L.mask!.effects = L.mask!.effects.filter((e) => e.id !== id); });
  if (S.effect === id) S.effect = null; bus.emit('layers'); bus.emit('layer-props');
}
export function moveEffect(L: Layer, id: number, dir: 1 | -1) {
  if (!L.mask) return; const a = L.mask.effects; const i = a.findIndex((e) => e.id === id); const j = i + dir;
  if (i < 0 || j < 0 || j >= a.length) return;
  layerChange(L, 'move effect', () => { const n = [...a]; [n[i], n[j]] = [n[j], n[i]]; L.mask!.effects = n; });
}

/** Put effect `id` at position `to` of the layer's mask effects (0 = the first, applied first; shown lowest). */
export function moveEffectTo(L: Layer, id: number, to: number) {
  if (!L.mask) return; const a = L.mask.effects; const i = a.findIndex((e) => e.id === id);
  if (i < 0) return; to = Math.max(0, Math.min(a.length - 1, to)); if (to === i) return;
  layerChange(L, 'move effect', () => { const n = [...a]; const [e] = n.splice(i, 1); n.splice(to, 0, e); L.mask!.effects = n; });
}

/** Move (or with `copy`, duplicate) effect `id` from `src`'s mask into `dst`'s mask at position `to` (a white mask is
 *  made when `dst` has none). One undo step. */
export function moveEffectToLayer(src: Layer, id: number, dst: Layer, to: number, copy = false) {
  if (!src.mask || src === dst && !copy) return;
  const e = src.mask.effects.find((x) => x.id === id); if (!e) return;
  let put = e;
  if (copy) {
    put = newEffect(e.type, JSON.parse(JSON.stringify(e.p))); put.name = e.name; put.visible = e.visible; put.opacity = e.opacity; put.blend = e.blend;
    if (e.rts.m && put.rts.m) copyInto(e.rts.m, put.rts.m);
  }
  beginGroup();
  if (!copy) layerChange(src, 'move effect', () => { src.mask!.effects = src.mask!.effects.filter((x) => x !== e); });
  layerChange(dst, copy ? 'copy effect' : 'move effect', () => {
    if (!dst.mask) dst.mask = newMask(1);
    const n = [...dst.mask.effects]; n.splice(Math.max(0, Math.min(n.length, to)), 0, put); dst.mask.effects = n;
  });
  endGroup(copy ? 'copy effect to ' + dst.name : 'move effect to ' + dst.name);
  put.srcDirty = true; put.thumbDirty = true; markMaskDirty(dst); if (!copy) markMaskDirty(src); markAll();
  select(dst, 'mask', put.id);
}

// ---------------------------------------------------------------- anchor points
/** Anchored layers of the current texture set (the stack is captured at each one). */
export { anchorLayers, anchorsBelow, anchorLabel, anchorUsers, anchorState } from '../layers/anchors';
/** Select an anchor point's layer (from a reference: "Go to anchor"). */
export function goToAnchor(id: number | null | undefined) {
  const A = id != null ? findLayer(id)?.L : null; if (!A?.anchor) { toast('That anchor point is gone.', 'bad'); return; }
  for (const F of allLayers()) if (F.type === 'folder' && !F.open && allLayersIn(F).includes(A)) F.open = true;
  select(A); bus.emit('layers'); toast(`Anchor point “${anchorLabel(A)}”`);
}
const allLayersIn = (F: Layer): Layer[] => (F.type === 'folder' ? F.children.flatMap((c) => [c, ...allLayersIn(c)]) : []);
export function toggleAnchor(L: Layer | null = activeLayer()) {
  if (!L) return;
  // a new anchor point starts with its layer's name (like Substance), renamed from its row
  const named = !(L as any).anchorName;
  const flip = () => {
    L.anchor = !L.anchor;
    if (named) (L as any).anchorName = L.anchor ? L.name : undefined;
    if (!L.anchor && L.anchorRT) { for (const k in L.anchorRT) (L.anchorRT as any)[k]?.dispose(); L.anchorRT = undefined; }
    for (const X of allLayers()) { if (X.mask) for (const e of X.mask.effects) if ((e.type === 'anchor' && e.p.layer === L.id) || (e.type === 'generator' && e.p.anchor === L.id) || (e.type === 'fill' && e.p.anchor === L.id)) { e.srcDirty = true; X.mask.dirty = true; } if (X.type === 'fill' && CH.some((ch) => X.fill.ch[ch]?.anchor === L.id)) X.fillDirty = true; }
    markAll(); bus.emit('layers'); bus.emit('layer-props');
  };
  flip(); pushHistory(structEntry(L.anchor ? 'add anchor point' : 'remove anchor point', flip, flip));
  if (L.anchor) toast(`Anchor point on ${L.name}${L.type === 'folder' ? ' (after everything in the folder)' : ''}: masks above can now read what the stack looks like here. Use it with Add effect › Anchor reference, or as micro details in an edge wear or dirt generator.`, 'ok', undefined, 9000);
}
/** Mask effect that reads an anchor point (the topmost anchor below by default). */
export function addAnchorReference(L: Layer | null = activeLayer()) {
  if (!L) return;
  const anchors = anchorsBelow(L);
  if (!anchors.length) { toast(anchorLayers().some((A) => A !== L) ? 'No anchor point below this layer: a layer can only read anchors under it. Move the anchored layer down, or add an anchor point lower in the stack.' : 'No anchor points yet. Right-click the layer whose look you want to reuse (for example painted bolts with height) › Add anchor point.', 'bad', undefined, 9000); return; }
  addEffect('anchor', { layer: anchors[anchors.length - 1].id }, L);
}

// ---------------------------------------------------------------- per-channel blend / opacity
export function setBlend(L: Layer, v: number, ch: Ch | 'all' = S.layerCh) {
  editLayer(L, 'blend mode'); for (const c of ch === 'all' ? CH : [ch]) L.chb[c] = v; markAll(); bus.emit('layers');
}
export function setOpacity(L: Layer, v: number, ch: Ch | 'all' = S.layerCh) {
  editLayer(L, 'opacity'); for (const c of ch === 'all' ? CH : [ch]) L.cho[c] = v; markAll();
}

// ---------------------------------------------------------------- brush alpha + environment
/** Each alpha choice cancels one still loading (a later pick, or a preset without an alpha, must not be overwritten). */
let alphaPick = 0;
/** Any picture as the brush's alpha (a Library alpha, decal or map, or a file from the PC). */
/** Tools that paint with the brush's alpha: picking an alpha keeps them (others switch to the Brush). */
const ALPHA_TOOLS: string[] = ['brush', 'eraser', 'path', 'clone', 'smudge', 'particle', 'stencil'];
export async function setCustomAlpha(img: { url: string; rel?: string; embedKey?: string; name: string }) {
  leaveStamp(); const pick = ++alphaPick;
  const tex = await loadTex(img.url);
  if (pick !== alphaPick) return;
  if (!tex) { toast('Could not load ' + img.name, 'bad'); return; }
  let useAlpha = false;
  try {
    const im: any = tex.image; const c = document.createElement('canvas'); c.width = 32; c.height = 32; const ctx = c.getContext('2d')!;
    ctx.drawImage(im, 0, 0, 32, 32); const d = ctx.getImageData(0, 0, 32, 32).data; let lowA = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) lowA++;
    useAlpha = lowA > 20;
  } catch { /* keep the brightness */ }
  S.brush.alpha = { id: 'img:' + (img.rel || img.embedKey || img.url), name: img.name, url: img.url, tex, useAlphaChannel: useAlpha, rel: img.rel, embedKey: img.embedKey } as any;
  bus.emit('brush'); syncLayerTextures();
}
export async function setBrushAlpha(a: LibImage | null, kind: 'alpha' | 'decal' = 'alpha') {
  leaveStamp(); const pick = ++alphaPick;
  if (!a) { S.brush.alpha = null; bus.emit('brush'); syncLayerTextures(); return; }
  const url = api.libUrl(a.path);
  const tex = await loadTex(url);
  if (pick !== alphaPick) return;
  if (!tex) { toast('Could not load ' + a.name, 'bad'); return; }
  let useAlpha = kind === 'decal';
  try {
    const img: any = tex.image; const c = document.createElement('canvas'); c.width = 32; c.height = 32; const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 32, 32); const d = ctx.getImageData(0, 0, 32, 32).data; let lowA = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) lowA++;
    useAlpha = lowA > 20;
  } catch { /* keep guess */ }
  S.brush.alpha = { id: a.id, name: a.name, url, tex, useAlphaChannel: useAlpha };
  if (!ALPHA_TOOLS.includes(S.tool)) setTool('brush');   // a tool that uses the alpha keeps going (the Path tool's paths too)
  bus.emit('brush'); toast('Brush shape: ' + a.name);
}
// ---------------------------------------------------------------- procedural brushes (shapes, noise, scratches, height stamps)
/** Channels as they were before a height stamp switched to "height only" (put back when you pick another brush). */
let chBeforeStamp: Record<string, boolean> | null = null;
function leaveStamp() {
  if (!chBeforeStamp) return;
  for (const k in chBeforeStamp) if ((S.ch as any)[k]) (S.ch as any)[k].on = chBeforeStamp[k];
  chBeforeStamp = null; bus.emit('brush-material');
}
/** The height a stamp paints: above the middle gray when raised, below it when sunk. */
export function applyStampHeight() { S.ch.height.v = 0.5 + (S.brush.stampSunk ? -1 : 1) * S.brush.stampDepth * 0.5; bus.emit('brush-material'); refreshWidgets(); }
/** Use a procedural brush (a new one from its type, or changed settings of the current one). */
export async function setProcBrush(pb: ProcBrush, o: { fresh?: boolean; quiet?: boolean } = {}) {
  const wasStamp = S.brush.alpha?.proc?.kind === 'stamp';
  if (pb.kind !== 'stamp') leaveStamp();
  const al = procAlpha(pb);
  al.tex = await loadTex(al.url);
  if (!al.tex) { toast('Could not draw that brush', 'bad'); return; }
  S.brush.alpha = al;
  if (pb.kind === 'stamp' && (o.fresh || !wasStamp)) {
    // height stamps paint only Height (the app turns it into normal detail), one stamp per click
    if (!chBeforeStamp) { chBeforeStamp = {}; for (const k of CH) if ((S.ch as any)[k]) chBeforeStamp[k] = (S.ch as any)[k].on; }
    for (const k of CH) if ((S.ch as any)[k]) (S.ch as any)[k].on = k === 'height';
    applyStampHeight();
    if (!o.quiet) toast('Height stamp: paints raised or sunk detail into Height only. Stamp mode (one per click) is behind the orange gear.', 'ok', undefined, 5000);
  }
  if (!ALPHA_TOOLS.includes(S.tool)) setTool('brush');   // a tool that uses the alpha keeps going (the Path tool's paths too)
  bus.emit('brush'); syncLayerTextures();
}
export async function setEnv(a: LibImage | null) {
  try { if (!a) await setEnvironment('studio'); else await setEnvironment(a.id, a.path); bus.emit('display'); bus.emit('display-panel'); }
  catch (e: any) { toast('Could not load that environment: ' + e.message, 'bad'); }
}
/** Use a library image (alpha/decal) as a mask fill effect. */
export function addImageFillEffect(a: LibImage) {
  const L = activeLayer(); if (!L) return;
  addEffect('fill', { mode: 'image', imageId: a.id, imageRel: a.path, imageUrl: api.libUrl(a.path), imageName: a.name, value: 1, useAlpha: a.id.startsWith('decal'), projection: 'uv', scale: 1 });
  syncLayerTextures();
}

// ---------------------------------------------------------------- view
/** Alt+click a mask: show it in the views (again to go back). */
export function toggleMaskView(L: Layer) { setMaskView(maskView.L === L ? null : L); }
export function view(v: string, which: '3d' | '2d' = '3d') { if (maskView.L) setMaskView(null); if (which === '2d') S.disp.view2d = v; else S.disp.view = v; bus.emit('display'); bus.emit('view-changed'); markDirty([]); }
export { frameModel, setViewMode, frame2D, updateSymPlane, applyDisplay, swapViews };
/** Wireframe on the model and UV lines in the 2D view, toggled together (polygon fill). */
export function setWireframe(v: boolean) { S.disp.wire = v; S.disp.uvWire = v; applyDisplay(); requestRenderNow(); bus.emit('display'); bus.emit('display-panel'); bus.emit('tool'); }
const requestRenderNow = () => markDirty([]);
/** X / Y / Z: switch that mirror plane (turning one on also switches symmetry on). */
export function toggleSym(axis: 'x' | 'y' | 'z') { S.sym[axis] = !S.sym[axis]; if (S.sym[axis]) S.sym.on = true; symChanged(); void symmetryMeetsDecals(['x', 'y', 'z'].indexOf(axis), S.sym[axis]); }
// Symmetry is for what comes next. Decals already placed on the selected layer only change when you say so: Preferences ›
// Editing › Symmetry (PREFS.symDecals) asks, always mirrors them along with symmetry, or never touches them.
let asking = false;
async function symmetryMeetsDecals(axis: number | null, on: boolean) {
  const rule = PREFS.symDecals;
  if (!on) {
    if (rule === 'always') { const n = unmirrorDecals(axis); if (n) toast(`Removed ${n === 1 ? 'the mirrored copy of the decal' : n + ' mirrored decal copies'} (Ctrl+Z to undo)`, 'ok'); return; }
    const n = rule === 'ask' ? mirroredDecals(axis).length : 0;
    if (n) toast(n === 1 ? 'The decal keeps its mirrored copy' : `${n} decals keep their mirrored copies`, '', { label: n === 1 ? 'Remove the copy' : 'Remove the copies', run: () => { unmirrorDecals(axis); } });
    return;
  }
  const n = axis === null || rule === 'never' || asking ? 0 : unmirroredDecals().length; if (!n || axis === null) return;
  if (rule === 'ask') {
    const keep = h('input', { type: 'checkbox' }) as HTMLInputElement; const A = 'XYZ'[axis]; const name = n === 1 ? `“${unmirroredDecals()[0].name}”` : `${n} decals on this layer`;
    asking = true;
    const v = await modal(n === 1 ? 'Mirror this decal too?' : 'Mirror these decals too?', h('div', {}, h('p', { text: `Symmetry is on across ${A}: what you paint and place next is mirrored. Should ${name} also get a copy on the other side of the model? ${n === 1 ? 'It stays' : 'They stay'} in place either way.` }),
      h('label.check.symask', { title: 'You can change this in Preferences › Editing › Symmetry' }, keep, h('span', { text: 'Remember my answer' }))),
      [{ label: n === 1 ? 'Leave it as it is' : 'Leave them as they are', value: 'never' }, { label: n === 1 ? 'Add the copy' : 'Add the copies', value: 'always', primary: true }], { width: 460 });
    asking = false;
    if (v && keep.checked) setPrefs({ symDecals: v });
    if (v !== 'always') return;
  }
  const m = mirrorUnpaired(axis); if (m) toast(`Mirrored ${m === 1 ? 'the decal' : m + ' decals'} across ${'XYZ'[axis]} (Ctrl+Z to undo)`, 'ok');
}
/** Radial copies on or off. */
export function toggleRadial() { S.sym.radial = !S.sym.radial; if (S.sym.radial) S.sym.on = true; symChanged(); }
/** L: symmetry on or off, keeping which planes are picked (X when none is). */
export function toggleSymmetry() {
  S.sym.on = !S.sym.on;
  if (S.sym.on && !S.sym.x && !S.sym.y && !S.sym.z && !S.sym.radial) S.sym.x = true;
  symChanged(); toast(S.sym.on ? 'Symmetry on' : 'Symmetry off');
  const ax = (['x', 'y', 'z'] as const).findIndex((a) => S.sym[a]); void symmetryMeetsDecals(S.sym.on && ax >= 0 ? ax : null, S.sym.on);
}
// ---------------------------------------------------------------- preview like Roblox
// An approximation of a default Roblox place with Future lighting: the sun where ClockTime puts it, gray outdoor
// ambient, the sky's reflections, a filmic tone curve, no baked AO in the color (SurfaceAppearance has no AO map).
// It is a preview only: check the final look in Studio.
const ROBLOX_KEYS = ['envId', 'envIntensity', 'exposure', 'light', 'ambient', 'sunAz', 'sunEl', 'sunFollowEnv', 'sunCam', 'tone', 'bg', 'bgColor', 'aoToColor'] as const;
/** The sun for a Roblox ClockTime (hours), at Roblox's default latitude: east in the morning, south at noon. */
export function robloxSun(clock: number) {
  const lat = THREE.MathUtils.degToRad(41.7), hA = THREE.MathUtils.degToRad((clock - 12) * 15);
  const el = Math.asin(Math.max(-1, Math.min(1, Math.cos(lat) * Math.cos(hA))));
  const az = Math.atan2(-Math.sin(hA), Math.cos(hA) * Math.sin(lat));
  return { sunEl: Math.max(-85, Math.min(89, THREE.MathUtils.radToDeg(el))), sunAz: az };
}
export function setRobloxLook(on: boolean) {
  const d = S.disp as any;
  if (on === !!d.roblox) return;
  if (on) {
    d.robloxPrev = Object.fromEntries(ROBLOX_KEYS.map((k) => [k, d[k]]));
    Object.assign(d, { envId: 'studio', envIntensity: 0.6, exposure: 1, light: 1.4, ambient: 0.35, sunFollowEnv: false, sunCam: false, tone: 'aces', bg: 'solid', bgColor: '#8fb6e0', aoToColor: 0 }, robloxSun(d.clock ?? 14.5));
    setEnv(null);
  } else if (d.robloxPrev) { Object.assign(d, d.robloxPrev); d.robloxPrev = null; }
  d.roblox = on; updateAOPreview(d.aoToColor); applyDisplay(); bus.emit('display'); bus.emit('display-panel');
  toast(on ? 'Previewing like Roblox (approximate: check the final look in Studio)' : 'Back to your own lighting', '', undefined, 2500);
}
export function setRobloxClock(t: number) { const d = S.disp as any; d.clock = t; if (d.roblox) { Object.assign(d, robloxSun(t)); applyDisplay(); } }

/** Mirror the selected paint layer's pixels across the symmetry plane (keep the + side, or the − side). */
export function mirrorPaint(keep: 1 | -1, L: Layer | null = activeLayer()) {
  if (!L || L.type !== 'paint') { toast('Select a paint layer to mirror its paint'); return; }
  const ax = 'XYZ'[Math.max(0, (['x', 'y', 'z'] as const).findIndex((a) => S.sym[a]))];
  if (mirrorLayerPaint(L, keep)) toast(`Copied the ${keep > 0 ? '+' : '−'}${ax} side onto the ${keep > 0 ? '−' : '+'}${ax} side of ${L.name} (Ctrl+Z to undo)`, 'ok');
}
export function symChanged() { updateSymPlane(); bus.emit('sym'); }
export function setAOToColor(v: number) { S.disp.aoToColor = v; updateAOPreview(v); S.dirty = true; }

// ---------------------------------------------------------------- modes
export function enterBake() { if (!M.model) return; commitParamEdit(); S.mode = 'bake'; bus.emit('mode'); markDirty([]); }
export function exitBake() { S.mode = 'paint'; bus.emit('mode'); markDirty([]); }

// ---------------------------------------------------------------- mesh / texture set
export async function reloadMeshNow() {
  if (!M.model?.sourcePath) { toast('This project has no mesh file to reload. Open the mesh through File › New to link it.'); return; }
  await reloadMesh();
}
export async function regenUVsDialog() {
  if (!M.model) return;
  const ok = await modal('Generate new UVs?', `<p>${BRAND.name} lays out new, non-overlapping UVs with xatlas and moves your paint onto them. Baked mesh maps are cleared, so bake again afterwards.</p><p>Roblox needs the same UVs, so export the mesh with your maps and import that copy into Studio. Undo history is cleared.</p>`,
    [{ label: 'Cancel', value: false }, { label: 'Generate UVs', value: true, primary: true }], { width: 460 });
  if (!ok) return;
  toast('Generating UVs…');
  const r = await regenerateUVs();
  if (r) toast(`New UVs ready (${r.method === 'xatlas' ? 'xatlas' : 'quick unwrap'}), ${(r.health.coverage * 100).toFixed(0)}% of the texture used.`, 'ok');
  bus.emit('mesh-maps');
}
/** Change one texture set's size (its layers are resampled; the other sets keep theirs). */
export async function changeSetResolution(i: number, r: number) {
  const t = TS.sets[i]; if (!t || !M.model || r === (t.res || RES)) return;
  if (r > 2048) {
    const ok = await modal(`Work on “${t.name}” at ${r}×${r}?`, '<p>4096 × 4096 uses four times the GPU memory of 2048 for this set, so big projects can run out of graphics memory and strokes get slower.</p>', [{ label: 'Cancel', value: false }, { label: 'Use ' + r, value: true, primary: true }], { width: 440 });
    if (!ok) { bus.emit('texset'); return; }
  }
  commitParamEdit();
  const resample = (rt: any) => { const nu = makeRT(r, r, { type: rt.texture.type }); copyInto(rt, nu); rt.dispose(); return nu; };
  const back = TS.cur; switchSet(i, true);
  for (const L of allLayers()) {
    if (L.type === 'paint') for (const k in L.rt) (L.rt as any)[k] = resample((L.rt as any)[k]);
    if (L.type === 'fill') { for (const k in L.fillRT) (L.fillRT as any)[k].dispose(); L.fillRT = {}; L.fillDirty = true; }
    if (L.mask) { L.mask.rt = resample(L.mask.rt); for (const e of L.mask.effects) if (e.rts.m) e.rts.m = resample(e.rts.m); }
  }
  resizeActiveGpu(r);
  invalidateAllSources(allLayers()); renderAllPaths(); markAll();
  if (back !== i) switchSet(back, true);
  clearHistory(); checkHealth(); S.dirty = true; markAll();
  bus.emit('texset'); bus.emit('project'); bus.emit('layers');
  toast(`“${t.name}” is now ${r}×${r}. Undo history was cleared.`);
}
export async function changeResolution(r: number) {
  if (!M.model || (r === RES && TS.sets.every((t) => (t.res || RES) === r))) return;
  if (r > 2048) {
    const ok = await modal('Work at ' + r + '×' + r + '?', '<p>Every layer and channel at 4096 × 4096 uses four times the GPU memory of 2048 and sixteen times that of 1024, so big projects can run out of graphics memory and strokes get slower. Roblox takes 4K SurfaceAppearance maps; you can still export smaller ones.</p>' + memNote(r), [{ label: 'Cancel', value: false }, { label: 'Use ' + r, value: true, primary: true }], { width: 460 });
    if (!ok) { bus.emit('project'); return; }
  }
  commitParamEdit();
  const resample = (rt: any) => { const nu = makeRT(r, r, { type: rt.texture.type }); copyInto(rt, nu); rt.dispose(); return nu; };
  await forEachSet(() => {
    for (const L of allLayers()) {
      if (L.type === 'paint') for (const k in L.rt) (L.rt as any)[k] = resample((L.rt as any)[k]);
      if (L.type === 'fill') { for (const k in L.fillRT) (L.fillRT as any)[k].dispose(); L.fillRT = {}; L.fillDirty = true; }
      if (L.mask) { L.mask.rt = resample(L.mask.rt); for (const e of L.mask.effects) if (e.rts.m) e.rts.m = resample(e.rts.m); }
    }
  });
  if (TS.sets.length) resizeAllGpu(r); else allocResolution(r);
  clearHistory(); checkHealth();
  await forEachSet(() => { invalidateAllSources(allLayers()); renderAllPaths(); markAll(); });
  S.exportSize = r; markAll(); S.dirty = true; bus.emit('project'); bus.emit('layers');
  toast(`Texture size ${r}×${r}. Undo history was cleared.`);
}

export function importImageDialog() {
  if (!M.model) return;
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/bmp';
  inp.onchange = async () => {
    const f = inp.files?.[0]; if (!f) return;
    const v = await modal('Use “' + f.name + '” as…', `<p>The image is laid onto the model’s UVs as a new fill layer. It should use the same UV layout as this mesh.</p>`,
      [{ label: 'Cancel', value: null }, { label: 'Height', value: 'height' }, { label: 'Normal (OpenGL)', value: 'normal' }, { label: 'Roughness', value: 'rough' }, { label: 'Emissive mask', value: 'emissive' }, { label: 'Base color', value: 'color', primary: true }], { width: 560 });
    if (!v) return;
    const key = randKey(); embedBlobs.set(key, f);
    const mat: MaterialSource = { kind: 'image', name: f.name.replace(/\.[^.]+$/, ''), maps: { [v]: { url: URL.createObjectURL(f), embedKey: key } }, normalFormat: 'gl' };
    const L = addFillLayer(mat);
    if (L) {
      for (const ch of CH) L.fill.ch[ch].on = false;
      const chMap: any = { color: 'color', normal: 'normal', rough: 'rough', height: 'height', emissive: 'emis' };
      L.fill.ch[chMap[v] as 'color'].on = true; L.fill.projection = 'uv'; L.fill.adj.ao = 0; L.fillDirty = true; markAll(); bus.emit('layer-props');
    }
  };
  inp.click();
}

export async function refreshLibrary() { await loadLibrary(true); const n = library.index?.materials.length ?? 0; toast(`Library refreshed: ${n} material${n === 1 ? '' : 's'}`); }
export const openFolder = (k: 'exports' | 'projects' | 'library' | 'models', sub?: string) => api.openFolder(k, sub).catch((e) => toast(e.message, 'bad'));
export const exportGlbNow = (fmt: 'gltf' = 'gltf') => exportGLB(undefined, fmt).catch((e) => toast('Export failed: ' + e.message, 'bad'));
export { markMaskDirty, meshMaps };

// ---------------------------------------------------------------- decals
/** Use an image for the selected decal, or for the next one. */
/** A Library decal with channel maps: its maps for the decal, and which channel each one paints. */
export function decalKit(im: LibImage | null | undefined): typeof DEC.kit {
  const maps = im?.maps; if (!maps || Object.keys(maps).length < 2) return null;
  const key: Record<string, Ch | 'opacity'> = { color: 'color', normal: 'normal', rough: 'rough', metal: 'metal', height: 'height', emissive: 'emis', opacity: 'opacity' };
  const out: Record<string, any> = {};
  for (const [k, rel] of Object.entries(maps)) { const ch = key[k]; if (ch && !out[ch]) out[ch] = { url: api.libUrl(rel), rel, name: im!.name + ' · ' + k, flipG: ch === 'normal' && im!.normalFormat === 'dx' }; }
  const chs: DecalChans = {
    color: out.color ? { src: 'pic', lo: 0, hi: 0 } : { src: 'off', lo: 0, hi: 0 },
    // only the channels it has maps for (and its color): the rest of the surface keeps its own
    rough: out.rough ? { src: 'map', lo: 0, hi: 1 } : { src: 'off', lo: 0.45, hi: 0.45 },
    metal: out.metal ? { src: 'map', lo: 0, hi: 1 } : { src: 'off', lo: 0, hi: 0 },
    height: out.height ? { src: 'map', lo: 0.5, hi: 0.8 } : { src: 'off', lo: 0, hi: 0 },
    normal: out.normal ? { src: 'map', lo: 0, hi: 1 } : { src: 'off', lo: 0, hi: 0 },
    emis: out.emis ? { src: 'map', lo: 0, hi: 1 } : { src: 'off', lo: 0, hi: 0 },
  };
  return { mapsBy: { image: out }, chs };
}
export function setDecalImage(img: { url: string; rel?: string; embedKey?: string; name: string; useAlpha?: boolean; svg?: DecalSrc['svg'] }, kit: typeof DEC.kit = null) {
  const d = DEC.sel;
  const src: DecalSrc = { kind: 'image', url: img.url, rel: img.rel, embedKey: img.embedKey, name: img.name, useAlpha: kit?.mapsBy?.image?.opacity ? true : img.useAlpha ?? true, ...(img.svg ? { svg: img.svg } : {}) };
  if (d) {
    decalEdit(d, 'decal image'); d.src = src; d.name = img.name; d.useImageColor = true;
    // a decal with maps brings them all (and which channel each paints); a plain picture paints only its colors:
    // the maps of the picture before go (text keeps its own)
    if (kit) { d.mapsBy = { ...(d.mapsBy || {}), image: JSON.parse(JSON.stringify(kit.mapsBy!.image)) }; d.chs = JSON.parse(JSON.stringify(kit.chs)); }
    else { if (d.mapsBy) { delete d.mapsBy.image; if (!d.mapsBy.text) d.mapsBy = undefined; } delete (d as any).cutOn; d.chs = DECAL_STYLES.paint.chans(); }
    commitDecalEdit();
  }
  else { DEC.def.src = src; DEC.def.useImageColor = true; DEC.kit = kit; }
  syncLayerTextures(); bus.emit('decal-sel'); bus.emit('layer-props');
  if (S.tool !== 'decal') setTool('decal');
  if (!d) toast(`Decal image: ${img.name}. Click the model to place it.`);
}
/** A decal dropped from the assets onto the viewport becomes a decal there (the brush stays as it was). */
export function dropDecal(im: LibImage, x: number, y: number) { const kit = decalKit(im); dropPictureAs({ url: api.libUrl(im.path), rel: im.path, name: im.name, useAlpha: kit?.mapsBy?.image?.opacity ? true : undefined }, 'decal', x, y, kit); }
/** What a picture dropped on the model is for (like Substance's "which channel?" on drop). */
export type DropUse = 'decal' | 'color' | 'height' | 'rough' | 'metal' | 'normal' | 'emis';
/**
 * Place a picture as a decal for one use: 'decal' is the picture with its own shape and colors (and the brush
 * material's channels); 'color' paints only its colors; the other channels fill the decal's whole box with the
 * picture as that channel's map and paint nothing else. The decal stays editable like any other.
 */
export function dropPictureAs(img: { url: string; rel?: string; name: string; embedKey?: string; useAlpha?: boolean; svg?: DecalSrc['svg'] }, use: DropUse, x: number, y: number, kit: typeof DEC.kit = null) {
  if (S.tool !== 'decal') setTool('decal');
  selectDecal(null);
  DEC.def.src = { kind: 'image', url: img.url, rel: img.rel, embedKey: img.embedKey, name: img.name, useAlpha: img.useAlpha ?? true, ...(img.svg ? { svg: img.svg } : {}) };
  DEC.def.useImageColor = true; DEC.kit = use === 'decal' ? kit : null;
  if (use !== 'decal') {
    const ch = JSON.parse(JSON.stringify(S.ch)); for (const k of Object.keys(ch)) ch[k].on = false;
    if (use === 'color') { ch.color.on = true; DEC.once = { ch, useImageColor: true, name: img.name + ' · color' }; }
    else {
      if (use !== 'normal') { ch[use].on = true; if (use === 'height' && Math.abs(ch.height.v - 0.5) < 0.05) ch.height.v = 0.8; if (use === 'emis' && !ch.emis.v) ch.emis.v = 1; }
      DEC.once = { ch, fullShape: true, useImageColor: false, mapsBy: { image: { [use]: { url: img.url, rel: img.rel, name: img.name, embedKey: img.embedKey } } }, name: `${img.name} · ${CH_LABEL[use as Ch].toLowerCase()}` };
    }
  }
  syncLayerTextures();
  try {
    if (decalDown(x, y, true)) { decalUp(); bus.emit('decal-sel'); bus.emit('layer-props'); }
    else toast('Drop it on the model (or the 2D view) to place it there.');
  } finally { DEC.once = null; }
}
/** A drawing (.svg, .vforge, or objects copied in another app) as a decal: kept as vectors, so it stays sharp at any size
 *  and its colors can be swapped. One plain text becomes a text decal. */
export async function importSvgDecal(f?: File) {
  if (!f) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = DRAWING_ACCEPT;
    inp.onchange = () => { const g = inp.files?.[0]; if (g) void importSvgDecal(g); }; inp.click(); return;
  }
  try { await setDrawingDecal(await drawingSvg(f), f.name.replace(/\.[^.]+$/, '')); }
  catch (e) { toast('Could not read that drawing: ' + (e as Error).message, 'bad'); }
}
async function setDrawingDecal(text: string, name: string) {
  const st = drawingText(text);
  if (st) {
    const d = DEC.sel, label = (st.text.split('\n')[0] || 'Text').slice(0, 24);
    if (d) { decalEdit(d, 'decal text'); d.src = { ...d.src, kind: 'text', text: st }; d.name = label; commitDecalEdit(); }
    else DEC.def.src = { ...DEC.def.src, kind: 'text', text: st };
    syncLayerTextures(); bus.emit('decal-sel'); bus.emit('layer-props'); if (S.tool !== 'decal') setTool('decal');
    toast(d ? `Text decal: ${label}` : `Text decal: ${label}. Click the model to place it.`, 'ok');
    return;
  }
  const svg = { text: await trimSvg(text), colors: {} as Record<string, string> }; const r = await renderSvg(svg); const placed = !!DEC.sel;
  setDecalImage({ url: r.url, embedKey: r.embedKey, name, useAlpha: true, svg });
  if (placed) toast(`Vector decal: ${name} (${svgColors(text).length} colors you can swap in its Properties)`, 'ok');
}
/** A drawing dropped on the model: placed there as a vector decal. */
export async function dropSvgDecal(f: File, x: number, y: number) {
  try {
    const svg = { text: await trimSvg(await drawingSvg(f)), colors: {} as Record<string, string> }; const r = await renderSvg(svg);
    dropPictureAs({ url: r.url, embedKey: r.embedKey, name: f.name.replace(/\.[^.]+$/, ''), useAlpha: true, svg }, 'decal', x, y);
  } catch (e) { toast('Could not read that drawing: ' + (e as Error).message, 'bad'); }
}
/** The decal on the clipboard, for VectorForge, MotionForge or any app that takes SVG. */
export async function copyDecal(d: Decal) {
  try { const { svg, note } = await decalToSvg(d); await navigator.clipboard.writeText(svg); toast(`Copied “${d.name}”: paste it in VectorForge, MotionForge or another project${note ? ' (' + note + ')' : ''}.`, 'ok'); }
  catch (e) { toast('Could not copy the decal: ' + (e as Error).message, 'bad'); }
}
/** Ctrl+V with whatever the clipboard holds: objects or an SVG become a decal, else the copied layers are pasted. */
export async function pasteAny(text: string) {
  if (M.model && /<svg[\s>]/i.test(text)) { try { await setDrawingDecal(text.slice(text.search(/<(\?xml|svg)/i)), 'Pasted drawing'); } catch (e) { toast('Could not paste that drawing: ' + (e as Error).message, 'bad'); } return; }
  pasteLayersHere(false);
}
/** Swap one of an SVG decal's colors (draws its picture again; one undo step). */
export async function setSvgColor(d: Decal, from: string, to: string) {
  if (!d.src.svg) return;
  const svg = { text: d.src.svg.text, colors: { ...d.src.svg.colors, [from]: to } };
  const r = await renderSvg(svg);
  decalEdit(d, 'SVG color'); d.src = { ...d.src, url: r.url, embedKey: r.embedKey, svg }; commitDecalEdit(); bus.emit('decal-sel'); bus.emit('layer-props');
}
/** A file from the computer for the decal: a drawing stays a drawing, anything else is a picture. */
export async function importDecalFile(f: File) {
  if (isDrawingFile(f)) { await importSvgDecal(f); return; }
  if (!/^image\//.test(f.type) && !/\.(png|jpe?g|webp|bmp)$/i.test(f.name)) { toast('That is not a picture or a drawing', 'bad'); return; }
  const key = randKey(); embedBlobs.set(key, f);
  setDecalImage({ url: URL.createObjectURL(f), embedKey: key, name: f.name.replace(/\.[^.]+$/, '') || 'Pasted picture', useAlpha: !/\.jpe?g$/i.test(f.name) && f.type !== 'image/jpeg' });
}
/** The Paste button of a decal: a drawing, an SVG, a picture or text from the clipboard (what Ctrl+V does). */
export async function pasteDecalFromClipboard() {
  const fail = () => toast('The clipboard could not be read from here: press Ctrl+V instead', 'bad');
  if (!M.model) { toast('Open a model first'); return; }
  try {
    const items = await (navigator.clipboard as any).read() as ClipboardItem[];
    for (const it of items) for (const ty of ['image/svg+xml', 'text/html', 'text/plain']) if (it.types.includes(ty)) {
      const t = await (await it.getType(ty)).text(); const at = t.search(/<(\?xml|svg)[\s>]/i);
      if (/<svg[\s>]/i.test(t) && at >= 0) { await setDrawingDecal(t.slice(at), 'Pasted drawing'); return; }
    }
    for (const it of items) { const ty = it.types.find((x) => /^image\/(png|jpeg|webp|bmp)$/.test(x)); if (ty) { const b = await it.getType(ty); await importDecalFile(new File([b], 'Pasted picture.' + ty.split('/')[1], { type: ty })); return; } }
    for (const it of items) if (it.types.includes('text/plain')) { const t = (await (await it.getType('text/plain')).text()).trim(); if (t) { pasteDecalText(t); return; } }
    toast('The clipboard holds no drawing, picture or text');
  } catch {
    try { const t = (await navigator.clipboard.readText()).trim(); if (/<svg[\s>]/i.test(t)) { await setDrawingDecal(t.slice(Math.max(0, t.search(/<(\?xml|svg)/i))), 'Pasted drawing'); return; } if (t) { pasteDecalText(t); return; } fail(); } catch { fail(); }
  }
}
/** Plain text becomes a text decal (the selected one, or the next). */
function pasteDecalText(t: string) {
  const d = DEC.sel, st = { ...(d?.src.text || DEC.def.src.text || defaultText()), text: t.slice(0, 2000) }, label = (t.split('\n')[0] || 'Text').slice(0, 24);
  if (d) { decalEdit(d, 'decal text'); d.src = { ...d.src, kind: 'text', text: st }; d.name = label; commitDecalEdit(); }
  else { DEC.def.src = { ...DEC.def.src, kind: 'text', text: st }; }
  bus.emit('decal-sel'); bus.emit('layer-props'); toast(d ? 'Pasted as the decal’s text' : 'Pasted text: click the model to place it', 'ok');
}
export function importDecalImage() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/bmp,' + DRAWING_ACCEPT;
  inp.onchange = () => {
    const f = inp.files?.[0]; if (!f) return;
    if (isDrawingFile(f)) { void importSvgDecal(f); return; }
    const key = randKey(); embedBlobs.set(key, f);
    setDecalImage({ url: URL.createObjectURL(f), embedKey: key, name: f.name.replace(/\.[^.]+$/, ''), useAlpha: !/\.jpe?g$/i.test(f.name) });
  };
  inp.click();
}
/** Planar / wrap / 2D. Switching between 3D and 2D keeps the decal where it was on the model. */
export function setDecalProj(v: DecalProj) {
  const d = DEC.sel;
  if (!d) { DEC.def.proj = v; bus.emit('decal-sel'); bus.emit('layer-props'); return; }
  if (v === d.proj) return;
  decalEdit(d, 'decal projection');
  const md = M.model!; const g = md.geometry!; const idx = g.index!.array; const P = g.attributes.position.array as Float32Array, U = g.attributes.uv.array as Float32Array;
  const texelScale = (f: number) => { // UV units per model unit on this face
    const p = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(P, idx[f * 3 + k] * 3)); const q = [0, 1, 2].map((k) => new THREE.Vector2().fromArray(U, idx[f * 3 + k] * 2));
    const a3 = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).length(); const a2 = Math.abs((q[1].x - q[0].x) * (q[2].y - q[0].y) - (q[2].x - q[0].x) * (q[1].y - q[0].y));
    return a3 > 1e-12 ? Math.sqrt(a2 / a3) : 1;
  };
  if (v === 'uv') {
    const res = (g as any).boundsTree?.closestPointToPoint(d.c, {});
    if (res) {
      const f = res.faceIndex; const tri = new THREE.Triangle(...[0, 1, 2].map((k) => new THREE.Vector3().fromArray(P, idx[f * 3 + k] * 3)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]);
      const bc = tri.getBarycoord(res.point, new THREE.Vector3()); const uv = [0, 1, 2].map((k) => new THREE.Vector2().fromArray(U, idx[f * 3 + k] * 2));
      if (bc) { d.uv.u = uv[0].x * bc.x + uv[1].x * bc.y + uv[2].x * bc.z; d.uv.v = uv[0].y * bc.x + uv[1].y * bc.y + uv[2].y * bc.z; }
      const s = texelScale(f); d.uv.w = Math.max(0.01, d.w * s); d.uv.h = Math.max(0.01, d.h * s);
    }
  } else if (d.proj === 'uv') {
    const f = faceAtUV(d.uv.u, d.uv.v);
    if (f >= 0) {
      const uv = [0, 1, 2].map((k) => new THREE.Vector3(U[idx[f * 3 + k] * 2], U[idx[f * 3 + k] * 2 + 1], 0)); const tri = new THREE.Triangle(uv[0], uv[1], uv[2]);
      const bc = tri.getBarycoord(new THREE.Vector3(d.uv.u, d.uv.v, 0), new THREE.Vector3());
      const p = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(P, idx[f * 3 + k] * 3));
      if (bc) d.c.copy(p[0].clone().multiplyScalar(bc.x).addScaledVector(p[1], bc.y).addScaledVector(p[2], bc.z));
      d.n.copy(p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).normalize());
      const up = new THREE.Vector3(0, 1, 0); if (Math.abs(up.dot(d.n)) > 0.95) up.set(0, 0, 1); up.addScaledVector(d.n, -up.dot(d.n)).normalize(); d.t.crossVectors(up, d.n).normalize();
      const s = texelScale(f); d.w = d.uv.w / s; d.h = d.uv.h / s;
    }
  }
  d.proj = v; d._wrap = undefined; commitDecalEdit();
  bus.emit('decal-sel'); bus.emit('layer-props');
}
export function bakeSelectedDecal() { const d = DEC.sel; if (d) bakeDecals([d]); }
/** Bake decals into wherever they live: the paint layer's pixels or the mask's paint. */
export function bakeDecals(list: Decal[]) {
  const home = list.length ? decalHomeOf(list[0]) : null; if (!home) return;
  if (home.e) { bakeMaskDecals(home.L, home.e, list); return; }
  // normal maps bake too, into the layer's own normals
  bakePaths(home.L as PaintLayer, [], list);
}
export function deselectDecal() { selectDecal(null); }

/** Rough GPU memory for the whole project at a texture size, as a warning line. */
function memNote(r: number) {
  let n = 0; for (const t of TS.sets) { n += 14; for (const L of (t as any).layers ? allLayersOf((t as any).layers) : []) n += L.type === 'paint' ? 5 : L.type === 'fill' ? 2 : 0; }
  if (!TS.sets.length) n = 14 + allLayers().length * 4;
  const gb = (n * r * r * 6) / 1024 ** 3;
  return `<p>This project would need about <b>${gb.toFixed(1)} GB</b> of graphics memory at ${r}. ${gb > 3 ? '<span class="warn-t">That is more than most graphics cards have.</span>' : ''}</p>`;
}
function allLayersOf(list: any[]): any[] { const out: any[] = []; for (const L of list) { out.push(L); if (L.children) out.push(...allLayersOf(L.children)); } return out; }

// ---------------------------------------------------------------- layer content effects
export function addCfx(L: Layer | null, type: CfxType) {
  if (!L || L.type === 'folder') { toast('Content effects go on paint and fill layers.'); return; }
  layerChange(L, 'add ' + CFX_LABEL[type].toLowerCase(), () => { (L as any).cfx = [...userCfxOf(L), newCfx(type)]; });
  markAll(); bus.emit('layers');
}
export function removeCfx(L: Layer, id: number) { layerChange(L, 'remove layer effect', () => { (L as any).cfx = userCfxOf(L).filter((e) => e.id !== id); if (!(L as any).cfx.length) (L as any).cfx = undefined; }); markAll(); }
export function moveCfx(L: Layer, id: number, d: -1 | 1) {
  const list = userCfxOf(L).slice(); const i = list.findIndex((e) => e.id === id); const j = i + d; if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]]; layerChange(L, 'reorder layer effects', () => { (L as any).cfx = list; }); markAll();
}

// ---------------------------------------------------------------- smart masks (a mask's procedural effects, saved to Library\Smart Masks)
export async function saveSmartMask(L: Layer | null = activeLayer()) {
  if (!L?.mask) { toast('This layer has no mask.'); return; }
  const effects = L.mask.effects.filter((e) => e.type !== 'paint' && e.type !== 'compare' && e.type !== 'anchor');
  if (!effects.length) { toast('Nothing to save: smart masks keep generators, fills, levels, filters and color selections (not painted strokes).', 'bad', undefined, 7000); return; }
  const name = await askText('Save as smart mask', 'Name', L.name + ' mask', 'Save'); if (!name) return;
  const doc = { kind: 'smart-mask', version: 1, name: name.trim(), mask: { base: L.mask.base, enabled: L.mask.enabled, invert: !!L.mask.invert, effects: effects.map((e) => ({ type: e.type, name: e.name, p: JSON.parse(JSON.stringify(e.p)), blend: e.blend, opacity: e.opacity, visible: e.visible })) } };
  try { const r = await api.savePreset('smart-mask', name.trim(), doc); await loadLibrary(true); toast('Saved to ' + r.path, 'ok', undefined, 6000); } catch (e: any) { toast('Could not save: ' + e.message, 'bad'); }
}
export function applySmartMask(doc: any, L: Layer | null = activeLayer()) {
  if (!L || !doc?.mask) { toast('Select a layer first.'); return; }
  const m = doc.mask;
  layerChange(L, 'smart mask ' + (doc.name || ''), () => {
    L.mask = newMask(m.base ?? 0); L.mask.enabled = m.enabled ?? true; L.mask.invert = !!m.invert;
    for (const se of m.effects || []) { const e = newEffect(se.type, se.p); e.name = se.name || ''; e.visible = se.visible ?? true; if (se.blend !== undefined) e.blend = se.blend; if (se.opacity !== undefined) e.opacity = se.opacity; L.mask.effects.push(e); }
  });
  const need = L.mask!.effects.map((e) => needsMeshMap(e)).filter(Boolean);
  toast(`Smart mask ${doc.name} on ${L.name}` + (need.length ? `. It needs the baked ${[...new Set(need)].join(' and ')} map: bake mesh maps to see it.` : '.'), 'ok', undefined, 6000);
}

// ---------------------------------------------------------------- brush presets (Library\Brushes)
export async function saveBrushPreset() {
  const name = await askText('Save brush preset', 'Name', S.brush.alpha?.name || 'My brush', 'Save'); if (!name) return;
  const b: any = { ...S.brush }; const al = S.brush.alpha;
  b.alpha = al ? { id: al.id, name: al.name, url: al.url, rel: (al as any).rel, useAlphaChannel: al.useAlphaChannel } : null;
  const doc = { kind: 'brush', version: 1, name: name.trim(), tool: ['brush', 'eraser', 'stencil', 'clone', 'smudge', 'particle'].includes(S.tool) ? S.tool : 'brush', brush: b, ch: JSON.parse(JSON.stringify(S.ch)), particle: { ...S.particle } };
  try { const r = await api.savePreset('brush', name.trim(), doc); await loadLibrary(true); toast('Saved to ' + r.path, 'ok', undefined, 6000); } catch (e: any) { toast('Could not save: ' + e.message, 'bad'); }
}
export async function applyBrushPreset(doc: any) {
  if (!doc?.brush) return;
  const { alpha, ...rest } = doc.brush; Object.assign(S.brush, rest);
  if (S.brush.nrm?.url) getTex(S.brush.nrm.url);   // start loading a normal-map picture now, not on the first stroke
  const pb = alpha?.url ? procFromUrl(alpha.url) : null;
  let wait: Promise<void> | null = null;
  if (pb) setProcBrush(pb, { quiet: true });
  else if (alpha?.id) { const im = [...(library.index?.alphas || []), ...(library.index?.decals || [])].find((x) => x.id === alpha.id); if (im) wait = setBrushAlpha(im, alpha.id.startsWith('decal') ? 'decal' : 'alpha'); else { alphaPick++; S.brush.alpha = null; } } else { alphaPick++; S.brush.alpha = null; }
  if (doc.ch) for (const k in doc.ch) if ((S.ch as any)[k]) Object.assign((S.ch as any)[k], doc.ch[k]);
  if (doc.particle) Object.assign(S.particle, doc.particle);
  if (doc.tool) setTool(doc.tool);
  bus.emit('brush'); bus.emit('brush-material'); refreshWidgets();
  toast('Brush: ' + doc.name, 'ok');
  if (wait) await wait;
}

/** A black fill layer masked by the ink lines generator: toon-style outlines on creases and part borders. */
export function addInkOutline() {
  const L = addFillLayer(null); if (!L) return;
  editLayer(L, 'ink outline'); L.name = 'Ink lines';
  L.fill.ch.color.v = '#000000'; for (const c of ['rough', 'metal', 'normal', 'height', 'emis', 'opacity'] as const) L.fill.ch[c].on = false; L.fill.ch.rough.on = true; L.fill.ch.rough.v = 0.8;
  L.fillDirty = true; commitParamEdit();
  addMask(L, 0, 'generator', genDefaults({ type: 16 }));
}

/** The opacity channel was switched on somewhere: make sure the viewport cuts the holes (Roblox AlphaMode Transparency). */
export function opacityTurnedOn() {
  if (S.disp.alphaMode !== 'off') return;
  S.disp.alphaMode = 'transparency'; S.dirty = true; rebindDisplays();
  toast('Alpha mode is now Transparency, so the opacity channel cuts holes in the model (and exports as the ColorMap alpha). Change it in Texture set settings.', 'ok', undefined, 7000);
  bus.emit('texset');
}
export function rebindDisplays() { for (const t of TS.sets) bindDisplayMat(t.display, t.G); if (!TS.sets.length) bindDisplayMat(display, G); markDirty(['opacity', 'color']); }

// ---------------------------------------------------------------- tile generator stroke
// A mask is grayscale, so the colored stroke lives on its own fill layer right above, with a copy of the tile
// generator set to draw only the outlines. The two are linked by a key in the generator's parameters (saved with the
// project); editing the pattern updates the stroke layer, and turning the stroke off removes it.
const strokeLayerOf = (key: string) => allLayers().find((X) => X.type === 'fill' && X.mask?.effects.some((x) => x.type === 'generator' && x.p.tStrokeOf === key)) as FillLayer | undefined;
export function syncTileStroke(L: Layer, e: MaskEffect) {
  const p = e.p; if (e.type !== 'generator' || p.type !== 17 || p.tOut === 1) return;
  if (!p.tStroke && !p.tLinkId) return;
  const key = p.tLinkId || (p.tLinkId = randKey());
  let C = strokeLayerOf(key);
  if (!p.tStroke) { if (C) deleteLayer(C); select(L, 'mask', e.id); return; }
  const fresh = !C;
  if (!C) {
    const f = findLayer(L.id); if (!f) return;
    C = newFillLayer(L.name + ' · stroke');
    for (const c of ['metal', 'normal', 'height', 'emis', 'opacity'] as const) C.fill.ch[c].on = false;
    C.fill.ch.rough.on = true; C.fill.ch.rough.v = 0.6;
    insertLayer(C, { list: f.list, index: f.index + 1 }, 'tile stroke');
    C.mask = newMask(0); C.mask.effects.push(newEffect('generator', { type: 17 }));
  }
  const ce = C.mask!.effects.find((x) => x.type === 'generator' && (x.p.tStrokeOf === key || fresh))!;
  const cp = JSON.parse(JSON.stringify(p)); delete cp.tLinkId; cp.tStroke = false; cp.tOut = 1; cp.tStrokeOf = key; cp.invert = false;
  ce.p = cp; ce.srcDirty = true; C.mask!.dirty = true; C.thumbDirty = true;
  if (C.fill.ch.color.v !== p.tStrokeCol) { C.fill.ch.color.v = p.tStrokeCol || '#1a1a1a'; C.fillDirty = true; }
  markAll();
  if (fresh) select(L, 'mask', e.id);
}

// ---------------------------------------------------------------- generators and filters from the Library
const pickItem = (ic: string) => (a: LibPreset): PickItem => ({ id: a.id, name: a.name, group: a.group || (a.origin === 'custom' ? 'Custom' : 'Presets'), thumb: fxThumb(a), icon: ic, title: a.description || '' });
const fxChanged = (L: Layer, e: MaskEffect) => { e.srcDirty = true; e.thumbDirty = true; if (L.mask) L.mask.dirty = true; markAll(); bus.emit('layers'); bus.emit('layer-props'); };
/** The generator picker for a generator effect: Substance's grid of generators with a search box. */
export function pickGenerator(anchor: HTMLElement, L: Layer, e: MaskEffect) {
  openPicker(anchor, {
    title: 'Generators', current: e.p.preset ?? null, items: generatorAssets().map(pickItem('gen')),
    empty: 'No generators found. They live in <span class="mono">Library\\Presets\\Generators</span>.',
    onPick: (id) => {
      const a = findFxAsset(id); if (!a) return;
      editLayer(L, 'generator ' + a.name); applyGeneratorTo(e, a); commitParamEdit();
      fxChanged(L, e); syncTileStroke(L, e); warnMeshMap(e);
    },
    footer: [h('button.btn.small.ghost', { type: 'button', text: 'Save current as preset…', onclick: () => saveGeneratorPreset(e) })],
  });
}
/** The filter picker for a mask filter or levels effect. */
export function pickMaskFilter(anchor: HTMLElement, L: Layer, e: MaskEffect) {
  openPicker(anchor, {
    title: 'Filters', current: e.p.preset ?? null, items: filterAssets('mask').map(pickItem('filter')),
    empty: 'No mask filters found. They live in <span class="mono">Library\\Presets\\Filters</span>.',
    onPick: (id) => { const a = findFxAsset(id); if (!a) return; editLayer(L, 'filter ' + a.name); applyMaskFilterTo(e, a); commitParamEdit(); fxChanged(L, e); },
    footer: [h('button.btn.small.ghost', { type: 'button', text: 'Save current as preset…', onclick: () => saveMaskFilterPreset(e) })],
  });
}
/** The filter picker for adding a layer (content) effect. */
export function pickContentFilter(anchor: HTMLElement, L: Layer, after?: () => void) {
  openPicker(anchor, {
    title: 'Layer filters', items: filterAssets('content').map(pickItem('filter')),
    empty: 'No layer filters found. They live in <span class="mono">Library\\Presets\\Filters</span>.',
    onPick: (id) => { const a = findFxAsset(id); if (a) addFilterAsset(L, a, 'content'); after?.(); },
  });
}
/** Add a generator from the Library to a layer's mask (shelf double-click or drop). */
export function addGeneratorAsset(L: Layer | null, a: LibPreset) {
  if (!L) { toast('Select a layer first'); return; }
  addEffect('generator', generatorParams(a), L);
  const e = activeEffect(); if (e && e.type === 'generator') { e.name = a.name; bus.emit('layers'); }
}
/** Add a filter from the Library: to the mask when the mask is selected (and the filter works there), else to the layer's content. */
export function addFilterAsset(L: Layer | null, a: LibPreset, where?: FxTarget) {
  if (!L) { toast('Select a layer first'); return; }
  const d = a.doc || {};
  const target: FxTarget = where || (S.target === 'mask' && d.mask ? 'mask' : d.content ? 'content' : 'mask');
  if (target === 'mask') {
    if (!d.mask) { toast(a.name + ' only works on a layer’s content.'); return; }
    addEffect(d.mask.type === 'levels' ? 'levels' : 'filter', {}, L);
    const e = activeEffect(); if (e) { applyMaskFilterTo(e, a); fxChanged(L, e); }
    return;
  }
  if (!d.content || L.type === 'folder') { toast(L.type === 'folder' ? 'Folders have no content of their own: add it to a mask, or to a layer inside.' : a.name + ' only works in a mask.'); return; }
  const { type, p } = contentFilter(a);
  layerChange(L, 'add ' + a.name.toLowerCase(), () => { const fx = newCfx(type); fx.p = p; (L as any).cfx = [...userCfxOf(L), fx]; });
  select(L); markAll(); bus.emit('layer-props');
}
async function savePresetDoc(kind: 'generator' | 'filter', doc: any) {
  try { const r = await api.savePreset(kind, doc.name, doc); await loadLibrary(true); bus.emit('layer-props'); toast('Saved to ' + r.path, 'ok', undefined, 6000); }
  catch (err: any) { toast('Could not save: ' + err.message, 'bad'); }
}
export async function saveGeneratorPreset(e: MaskEffect) {
  const base = findFxAsset(e.p.preset);
  const r = await askPresetName('Save generator preset', (base?.name || e.name || 'Generator') + ' (mine)', base?.description || ''); if (!r) return;
  const doc = generatorDoc(e, r.name, r.description);
  await savePresetDoc('generator', doc);
  const a = library.index?.generators?.find((x) => x.origin === 'custom' && x.name === doc.name); if (a) { e.p.preset = a.id; e.name = a.name; bus.emit('layers'); bus.emit('layer-props'); }
}
export async function saveMaskFilterPreset(e: MaskEffect) {
  const base = findFxAsset(e.p.preset);
  const r = await askPresetName('Save filter preset', (base?.name || e.name || 'Filter') + ' (mine)', base?.description || ''); if (!r) return;
  await savePresetDoc('filter', { ...maskFilterDoc(e, r.name), description: r.description });
}
export async function saveContentFilterPreset(type: CfxType, p: Record<string, any>) {
  const base = findFxAsset(p.preset);
  const r = await askPresetName('Save filter preset', (base?.name || CFX_LABEL[type]) + ' (mine)', base?.description || ''); if (!r) return;
  await savePresetDoc('filter', { ...contentFilterDoc(type, p, r.name), description: r.description });
}

// ---------------------------------------------------------------- snapping and lazy mouse
export function toggleSnap() { S.snap.on = !S.snap.on; if (!S.snap.on) hideSnapDot(); toast(S.snap.on ? 'Snapping on: vertices, edges and UV borders' : 'Snapping off', '', undefined, 1600); bus.emit('brush'); }
export function toggleLazy() {
  const B = S.brush; B.lazy = !B.lazy; if (B.lazy && !B.lazyDist) B.lazyDist = 40;
  toast(B.lazy ? `Lazy mouse on (${B.lazyDist} px)` : 'Lazy mouse off', '', undefined, 1600); bus.emit('brush');
}

// ---------------------------------------------------------------- layer transform
/** Move a paint layer's pixels (and its painted mask, when the mask moves along) by its transform, then reset it. */
export function applyLayerTransform(L: Layer) {
  if (L.type !== 'paint' || !hasXf(L)) return;
  const x = xfOf(L); const st = chainXf(null, L)!;
  const put = (src: RT, nu: RT, ch: Ch | 'mask') => { const t = xfTexture(src.texture, st, 0, ch); const c = matCopy.uniforms; c.uSrc.value = t; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, nu); };
  beginGroup();
  try {
    pixelEdit(L, L.rt as any, Object.keys(L.rt), 'apply transform', (k, o, nu) => put(o, nu, k as Ch));
    if (x.mask && L.mask) for (const e of L.mask.effects) if (e.type === 'paint' && e.rts.m) pixelEdit(L, e.rts as any, ['m'], 'apply transform', (_k, o, nu) => put(o, nu, 'mask'), e);
    editLayer(L, 'apply transform'); (L as any).xf = undefined; commitParamEdit();
  } finally { endGroup('apply transform'); }
  markAll(); bus.emit('layers'); bus.emit('layer-props');
  toast('Transform applied to the paint', 'ok');
}

// ---------------------------------------------------------------- updating saved presets
async function writeOver(rel: string, doc: any, what: string) {
  try {
    const r = await api.updateAsset(rel, doc); await loadLibrary(true); bus.emit('layer-props');
    toast(r.copied ? `${what} is a shipped preset: your version is saved beside it in Custom Imports (${r.path}).` : `Updated ${what}`, 'ok', undefined, r.copied ? 8000 : 4000);
  } catch (e: any) { toast('Could not update: ' + e.message, 'bad'); }
}
/** Write a layer or folder over an existing smart material (keeping its name and description). */
export async function updateSmartMaterial(L: Layer, item: { path: string; name: string; description?: string; doc?: any }) {
  const { doc, skipped } = smartFromLayer(L, item.name);
  if (!doc.layers.length) { toast('Nothing to save: smart materials keep fill layers, folders, decals and text, and their masks (not painted pixels).', 'bad', undefined, 7000); return; }
  if (item.description || item.doc?.description) (doc as any).description = item.description || item.doc.description;
  const ok = await modal(`Update “${item.name}”?`, `<p>The smart material is replaced by <b>${L.name.replace(/</g, '&lt;')}</b> as it is now.${skipped.length ? ` Left out: ${skipped.join(', ').replace(/</g, '&lt;')}.` : ''}</p>`, [{ label: 'Cancel', value: false }, { label: 'Update', value: true, primary: true }], { width: 420 });
  if (ok) await writeOver(item.path, doc, `“${item.name}”`);
}
/** Write a layer's mask over an existing smart mask. */
export async function updateSmartMask(L: Layer, item: { path: string; name: string }) {
  if (!L.mask) { toast('This layer has no mask.'); return; }
  const effects = L.mask.effects.filter((e) => e.type !== 'paint' && e.type !== 'compare' && e.type !== 'anchor');
  if (!effects.length) { toast('Nothing to save: smart masks keep generators, fills, levels, filters and color selections (not painted strokes).', 'bad', undefined, 7000); return; }
  const doc = { kind: 'smart-mask', version: 1, name: item.name, mask: { base: L.mask.base, enabled: L.mask.enabled, invert: !!L.mask.invert, effects: effects.map((e) => ({ type: e.type, name: e.name, p: JSON.parse(JSON.stringify(e.p)), blend: e.blend, opacity: e.opacity, visible: e.visible })) } };
  const ok = await modal(`Update “${item.name}”?`, `<p>The smart mask is replaced by this layer’s mask as it is now.</p>`, [{ label: 'Cancel', value: false }, { label: 'Update', value: true, primary: true }], { width: 400 });
  if (ok) await writeOver(item.path, doc, `“${item.name}”`);
}
/** Write a generator or filter effect over the preset it came from. */
export async function updateFxPreset(e: MaskEffect) {
  const a = findFxAsset(e.p.preset) as any; if (!a?.path) { toast('This effect did not come from a saved preset.'); return; }
  const doc = e.type === 'generator' ? generatorDoc(e, a.name, a.description || '') : { ...maskFilterDoc(e, a.name), description: a.description || '' };
  await writeOver(a.path, doc, `“${a.name}”`);
}

layerHooks.addMask = (L, base) => addMaskRaw(L, base);
