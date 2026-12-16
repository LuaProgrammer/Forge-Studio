// LAYERS: the stack, newest on top. Folders, masks with effect stacks, per-channel blend and opacity.
import { anchorLabel, anchorUsers } from './anchors';
import { hoverPreview } from '../ui/hoverthumb';
import { S, CH, CH_LABEL, Ch, Layer, FillLayer, FolderLayer, MaskEffect, BLENDS, BLEND_SHORT, BLEND_MENU, MASK_BLEND_MENU, maskBlendLabel, maskBlendShort, maskBlendMode, maskBlendValue, EFFECT_LABEL, EffectType, activeLayer, findLayer, allLayers } from '../core/state';
import { markAll } from '../core/core';
import { editLayer, moveLayer, commitParamEdit, markMaskDirty, layerPreview, clearMaskPaint } from './layers';
import { CFX_ORDER, CFX_LABEL, userCfxOf } from './contentfx';
import { genName, migrateGen } from './generators';
import { library } from '../io/library';
import { bus, h, esc } from '../util';
import { panelSearch } from '../ui/panelsearch';
import { icon } from '../ui/icons';
import { emptyState, iconBtn, slider, showMenu, MenuItem, closeMenus, showMenuBeside } from '../ui/widgets';
import * as C from '../ui/commands';
import { beginGroup, endGroup } from '../core/history';
import { clickSelect, isSelected, multiLayers, selectedLayers, soloLayer, setSelectionVisible, deleteSelection, duplicateSelection, groupSelectionIntoFolder, LSel, clipboardInfo } from './multi';
import { multiSets, selectedSets } from './sets';
import { hiddenParts } from './geomask';
import { textCanvas, defaultText } from '../decals/decals';
import { DragCard, DropSlot, dragSession, restRect, rowAt, reach } from '@forge/controls/dragflow';
import { assetDragged } from '../library/assetdrag';

let list: HTMLElement; let chSel: HTMLSelectElement;
export const ASSET_MIME = 'application/x-surfacepaint-asset';

const EFFECT_ICON: Record<EffectType, string> = { paint: 'brush', fill: 'fillLayer', generator: 'gen', levels: 'levels', filter: 'filter', colorsel: 'colorsel', compare: 'compare', anchor: 'anchor' };
export function effectMenu(L: Layer | null): MenuItem[] {
  const add = (t: EffectType, p?: any) => () => C.addEffect(t, p, L);
  return [
    { label: 'Add generator', icon: 'gen', run: add('generator') },
    { label: 'Add paint', icon: 'brush', run: add('paint') },
    { label: 'Add fill', icon: 'fillLayer', run: add('fill') },
    { label: 'Add levels', icon: 'levels', run: add('levels') },
    { label: 'Add compare mask', icon: 'compare', run: add('compare') },
    { label: 'Add filter', icon: 'filter', run: add('filter') },
    { label: 'Add color selection', icon: 'colorsel', run: add('colorsel') },
    { label: 'Add anchor reference', icon: 'anchor', run: () => C.addAnchorReference(L) },
    { sep: true },
    { label: L?.anchor ? 'Remove anchor point' : 'Add anchor point', icon: 'anchor', disabled: !L, run: () => C.toggleAnchor(L) },
  ] as MenuItem[];
}
export function maskMenu(L: Layer | null): MenuItem[] {
  return [
    { label: 'Add white mask', icon: 'maskWhite', run: () => C.addMask(L, 1) },
    { label: 'Add black mask', icon: 'maskBlack', run: () => C.addMask(L, 0) },
    { label: 'Add mask with generator', icon: 'gen', run: () => C.addMask(L, 0, 'generator') },
    { label: 'Add mask with color selection', icon: 'colorsel', run: () => C.addMask(L, 0, 'colorsel') },
    { label: 'Add mask with paint', icon: 'brush', run: () => C.addMask(L, 0, 'paint') },
    { label: 'Add mask from polygon selection', icon: 'poly', run: () => C.polyIntoMask(L) },
    { label: 'Add smart mask', icon: 'smart', disabled: !library.index?.smartmasks?.length, sub: () => (library.index?.smartmasks || []).map((m) => ({ label: m.name, run: () => C.applySmartMask(m.doc, L) })) },
  ];
}

export function mountLayers(el: HTMLElement) {
  chSel = h('select.sel.chsel', { 'aria-label': 'Channel for blend and opacity', title: 'Blend mode and opacity apply to this channel' },
    h('option', { value: 'all', text: 'All channels' }), ...CH.map((c) => h('option', { value: c, text: CH_LABEL[c] }))) as HTMLSelectElement;
  chSel.value = S.layerCh;
  chSel.addEventListener('change', () => { S.layerCh = chSel.value as any; render(); });
  const bar = h('div.panel-actions.layerbar', {}, chSel, h('div.grow'),
    iconBtn('gen', 'Add effect', (e) => showMenuBeside(effectMenu(activeLayer()), e.currentTarget as HTMLElement)),
    iconBtn('mask', 'Add mask', (e) => showMenuBeside(maskMenu(activeLayer()), e.currentTarget as HTMLElement)),
    iconBtn('brush', 'Add a paint layer', () => C.addPaintLayer()),
    iconBtn('bucket', 'Add a fill layer', () => C.addFillLayer(null)),
    iconBtn('folder', 'Add a folder', () => C.addFolder()),
    iconBtn('trash', 'Delete the selected effect, or layer', () => C.deleteSelected()),
  );
  list = h('div.layers', { role: 'tree', 'aria-label': 'Layers', tabindex: 0 });
  el.append(bar, h('div.lsearch-row', {}, layerQ.el), list);
  // a re-render between pointer down and up (a pending edit being saved, thumbnails) replaces the row, and the browser then
  // sends the click to the list: select what was pressed anyway, so Delete never hits the previously selected layer
  let downOn: { layer: number; effect: number | null; mask: boolean; t: number } | null = null;
  list.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement; const er = t.closest('.erow') as HTMLElement | null; const lr = t.closest('.lrow') as HTMLElement | null;
    downOn = er ? { layer: +er.dataset.layer!, effect: +er.dataset.effect!, mask: false, t: performance.now() } : lr ? { layer: +lr.dataset.id!, effect: null, mask: !!t.closest('.lthumb.mask'), t: performance.now() } : null;
  }, true);
  list.addEventListener('click', (e) => {
    const t = e.target as HTMLElement; const d = downOn; downOn = null;
    if (!d || t.closest('.lrow,.erow') || performance.now() - d.t > 1500) return;
    const L = findLayer(d.layer)?.L; if (!L) return;
    if (d.effect != null && L.mask?.effects.some((x) => x.id === d.effect)) C.select(L, 'mask', d.effect); else C.select(L, d.mask && L.mask ? 'mask' : 'content');
  });
  list.addEventListener('keydown', (e) => {
    // handled here only: the window-wide Delete shortcut must not run as well (it used to delete the whole layer after the effect)
    if (e.key === 'Delete') { C.deleteSelected(); e.preventDefault(); e.stopPropagation(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); LSel.ids = new Set(allLayers().map((x) => x.id)); bus.emit('layers'); bus.emit('layer-props'); }
  });
  // an asset dragged over the list: the layers make room for a material, or the layer that takes it lights up
  list.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(ASSET_MIME)) return;
    e.preventDefault(); e.stopPropagation();
    if (assetAim && assetSlot.has(e.clientX, e.clientY)) return;
    assetAim = aimAsset(e.clientX, e.clientY); showAim(assetAim, assetSlot);
  });
  const leave = () => { assetAim = null; light(null); assetSlot.close(); };
  list.addEventListener('dragleave', (e) => { const r = list.getBoundingClientRect(); if (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom) leave(); });
  window.addEventListener('dragend', leave, true);
  list.addEventListener('drop', (e) => {
    const id = e.dataTransfer?.getData(ASSET_MIME); if (!id) return;
    e.preventDefault(); e.stopPropagation();
    const a = assetAim && assetSlot.has(e.clientX, e.clientY) ? assetAim : aimAsset(e.clientX, e.clientY, id);
    assetAim = null; light(null); assetSlot.end(); dropAsset(id, a);
  });
  list.addEventListener('contextmenu', (e) => { if (e.defaultPrevented || (e.target as HTMLElement).closest('.lrow,.erow')) return; e.preventDefault(); showMenu([{ label: 'Add paint layer', run: C.addPaintLayer }, { label: 'Add fill layer', run: () => C.addFillLayer(null) }, { label: 'Add folder', run: C.addFolder }, { sep: true }, { label: 'Add ink outline layer', run: () => C.addInkOutline() }], e.clientX, e.clientY); });
  bus.on('layers', render); bus.on('geo', render); bus.on('thumbs', updateThumbs); bus.on('project', render); bus.on('history', render);
  render();
}

const chOf = (): Ch => (S.layerCh === 'all' ? 'color' : S.layerCh);
function canvasCopy(c?: HTMLCanvasElement) {
  if (!c) return null; const cv = document.createElement('canvas'); cv.width = c.width; cv.height = c.height; cv.getContext('2d')!.drawImage(c, 0, 0); return cv;
}
function updateThumbs() {
  for (const row of list.querySelectorAll<HTMLElement>('.lrow')) {
    const id = +row.dataset.id!; const f = findLayer(id); if (!f) continue; const L = f.L;
    const t = row.querySelector('.lthumb.main:not(.dec)'); if (t && L.thumb && L.type !== 'folder') { t.innerHTML = ''; t.appendChild(canvasCopy(L.thumb)!); }
    const m = row.querySelector('.lthumb.mask'); if (m && L.mask?.thumb) { m.innerHTML = ''; m.appendChild(canvasCopy(L.mask.thumb)!); }
  }
  for (const row of list.querySelectorAll<HTMLElement>('.erow')) {
    const L = findLayer(+row.dataset.layer!)?.L; const e = L?.mask?.effects.find((x) => x.id === +row.dataset.effect!);
    const t = row.querySelector('.ethumb'); if (t && e?.thumb) { t.innerHTML = ''; t.appendChild(canvasCopy(e.thumb)!); }
  }
}

/** The layer search: shows the layers (and effects) whose name matches, with the folders they are in. */
const layerQ = panelSearch('Search layers, effects or tag colors', () => render());
/** Every layer being dragged: the selection when the dragged row is part of it (stack order, bottom first). */
let dragIds: number[] = [];
/** Move the dragged layers together: into a folder (on top of its contents) or above / below a layer. One undo step. */
function moveDragged(toList: Layer[], index: number) {
  const ls = dragIds.map((id) => findLayer(id)?.L).filter(Boolean) as Layer[]; if (!ls.length) return;
  beginGroup();
  try { let at = index; for (const D of ls) { if (!findLayer(D.id)) continue; moveLayer(D, toList, at); const g = findLayer(D.id); at = g && g.list === toList ? g.index + 1 : at + 1; } }
  finally { endGroup(ls.length > 1 ? `move ${ls.length} layers` : 'move layer'); }
}
// ---------------------------------------------------------------- dragging
/** Where something dragged over the list would go: into a place of the stack (`at`), onto a layer (`on`: a menu asks, or it
 *  takes the asset), into a folder, onto a mask slot. `ref`: the row the room opens before. */
interface Aim { at?: { list: Layer[]; index: number }; on?: Layer; into?: FolderLayer; mask?: Layer; ref: Element | null; depth: number; room: boolean; light: HTMLElement | null; lightCls?: string }
const rowsIn = (sel = '.lrow, .erow') => [...list.querySelectorAll<HTMLElement>(sel)].filter((r) => !r.classList.contains('drag-away'));
const layerIdOf = (r: HTMLElement) => +(r.dataset.id ?? r.dataset.layer!);
const depthOf = (r: HTMLElement | null) => +(r?.style.getPropertyValue('--depth') || 0);
const inside = (F: Layer, id: number): boolean => F.id === id || (F.type === 'folder' && (F as FolderLayer).children.some((c) => inside(c, id)));
/** The element after a layer's row and all that is shown under it (its effects, a folder's layers). */
function pastLayer(L: Layer): Element | null {
  const rows = rowsIn(); let i = rows.findIndex((r) => inside(L, layerIdOf(r))); if (i < 0) return null;
  while (i + 1 < rows.length && inside(L, layerIdOf(rows[i + 1]))) i++;
  return rows[i].nextElementSibling;
}
let lit: HTMLElement | null = null; let litCls = 'drop-in';
function light(el: HTMLElement | null, cls = 'drop-in') { if (el === lit && cls === litCls) return; lit?.classList.remove(litCls); lit = el; litCls = cls; el?.classList.add(cls); }
const room = (depth: number, height = 36) => ({ height, margin: `0 2px 0 ${2 + depth * 14}px` });
function showAim(a: Aim | null, slot: DropSlot, height = 36) {
  light(a?.light ?? null, a?.lightCls);
  if (!a) { slot.close(); return; }
  if (a.room) slot.put(list, a.ref === slot.el ? slot.el.nextElementSibling : a.ref, room(a.depth, height)); else slot.quiet(true);
}
/** The stack place above or below a layer's row. */
function beside(L: Layer, row: HTMLElement, above: boolean): Aim {
  const f = findLayer(L.id)!; const rows = rowsIn('.lrow'); const own = rows.find((r) => +r.dataset.id! === L.id) ?? row;
  return { at: { list: f.list, index: f.index + (above ? 1 : 0) }, ref: above ? own : pastLayer(L), depth: depthOf(own), room: true, light: null };
}
/** A dragged layer. The list shows the top of the stack first, so above a row is the next index up. */
function aimLayer(x: number, y: number): Aim | null {
  const box = list.getBoundingClientRect(); const far = reach(30, 120); if (x < box.left - far || x > box.right + far || y < box.top - far || y > box.bottom + far) return null;
  const rows = rowsIn(); if (!rows.length) return { at: { list: S.layers, index: S.layers.length }, ref: null, depth: 0, room: true, light: null };
  const row = rowAt(rows, y);
  if (!row) return y < restRect(rows[0]).top ? { at: { list: S.layers, index: S.layers.length }, ref: rows[0], depth: 0, room: true, light: null } : { at: { list: S.layers, index: 0 }, ref: rows[rows.length - 1].nextElementSibling, depth: 0, room: true, light: null };
  const L = findLayer(layerIdOf(row))?.L; if (!L) return null;
  if (!row.classList.contains('lrow')) return beside(L, row, false);   // an effect's row: under its layer
  // on the mask slot: the dragged layer becomes this one's mask
  const slot = row.querySelector<HTMLElement>('.lthumb.mask, .lthumb.nomask'); const r = restRect(row);
  if (slot && dragIds.length === 1) { const m = slot.getBoundingClientRect(); if (x >= m.left && x <= m.right) return { mask: L, ref: null, depth: 0, room: false, light: slot, lightCls: 'drop-mask' }; }
  const f = (y - r.top) / r.height;
  if (f > 0.3 && f < 0.7) {
    if (L.type === 'folder') return { into: L as FolderLayer, ref: rows.find((q) => { const o = findLayer(layerIdOf(q))?.L; return !!o && o !== L && inside(L, o.id); }) ?? pastLayer(L), depth: depthOf(row) + 1, room: !!(L as FolderLayer).open, light: row };
    if (dragIds.length === 1) return { on: L, ref: null, depth: 0, room: false, light: row };
  }
  return beside(L, row, f < 0.5);
}
/** Start dragging a layer's row (the whole selection when it is part of one). */
function dragLayers(e: PointerEvent, L: Layer) {
  const slot = new DropSlot('row'); let card: DragCard | null = null; let aim: Aim | null = null;
  const mine = (id: number) => dragIds.some((d) => { const D = findLayer(d)?.L; return !!D && inside(D, id); });
  dragSession(e, {
    scroll: () => [list],
    start: (ev) => {
      dragIds = isSelected(L) && multiLayers() ? selectedLayers().reverse().map((x) => x.id) : [L.id];
      const own = rowsIn().filter((r) => mine(layerIdOf(r))); const first = own.find((r) => r.dataset.id === String(L.id)); const pic = first?.querySelector('.lthumb.main')?.firstElementChild;
      card = new DragCard({ title: dragIds.length > 1 ? `${dragIds.length} layers` : L.name, picture: pic instanceof HTMLCanvasElement ? canvasCopy(pic) : null, icon: h('span', { html: icon(L.type === 'folder' ? 'folder' : L.type === 'fill' ? 'bucket' : 'brush', 16) }) }, ev.clientX, ev.clientY);
      if (first) slot.take([first, ...own.filter((r) => r !== first)], room(depthOf(first), first.offsetHeight));
    },
    move: (x, y) => {
      card!.move(x, y);
      // the list was drawn again meanwhile (a thumbnail, a save): the dragged rows leave the new one too
      const late = rowsIn().filter((r) => mine(layerIdOf(r))); if (late.length) slot.hide(late);
      if (!aim || !slot.has(x, y)) aim = aimLayer(x, y);
      showAim(aim, slot);
      card!.say(!aim ? '' : aim.mask ? `Use as the mask of ${aim.mask.name}` : aim.into ? `Into ${aim.into.name}` : aim.on ? `Onto ${aim.on.name}…` : '');
    },
    cancel: () => { light(null); card!.remove(); slot.cancel(); dragIds = []; },
    drop: (ev) => {
      light(null); card!.remove(aim?.room && slot.open ? slot.el : null);
      const a = aim; const D = findLayer(dragIds[0])?.L;
      if (!a || !D) { slot.cancel(); dragIds = []; return; }
      if (a.mask || a.on) slot.cancel(); else slot.end();
      if (a.mask) C.addLayerAsMask(D, a.mask);
      else if (a.into) { moveDragged(a.into.children, a.into.children.length); a.into.open = true; bus.emit('layers'); }
      else if (a.on) {
        // dropped right on another layer: ask what to do
        const on = a.on; const f = findLayer(on.id)!;
        showMenu([
          { head: `${D.name} onto ${on.name}` },
          { label: 'Use as its mask (shows where painted)', run: () => C.addLayerAsMask(D, on) },
          { label: 'Use as its inverted mask (hides where painted)', run: () => C.addLayerAsMask(D, on, true) },
          { label: 'Put both in a new folder', run: () => { moveLayer(D, f.list, f.index + 1); LSel.ids = new Set([on.id, D.id]); S.active = D.id; C.groupSelection(); } },
          { sep: true },
          { label: 'Move above it', run: () => moveLayer(D, f.list, f.index + 1) },
          { label: 'Move below it', run: () => moveLayer(D, f.list, f.index) },
        ], ev.clientX, ev.clientY);
      } else if (a.at) { if (dragIds.length > 1) moveDragged(a.at.list, a.at.index); else moveLayer(D, a.at.list, a.at.index); }
      dragIds = [];
    },
  });
}
/** Drag a mask effect: among the effects of its layer or another's, or onto a layer (on top of its effects). Ctrl: a copy. */
function dragEffect(e: PointerEvent, L: Layer, fx: MaskEffect) {
  const slot = new DropSlot('row'); let card: DragCard | null = null; let copy = false;
  let aim: { layer: Layer; to: number; ref: Element | null; light: HTMLElement | null; room: boolean; depth: number } | null = null;
  const own = () => rowsIn('.erow[data-effect]').find((r) => +r.dataset.effect! === fx.id && +r.dataset.layer! === L.id);
  const look = (x: number, y: number): typeof aim => {
    const box = list.getBoundingClientRect(); const far = reach(30, 120); if (x < box.left - far || x > box.right + far) return null;
    const row = rowAt(rowsIn(), y); const T = row && findLayer(layerIdOf(row))?.L; if (!row || !T) return null;
    const fxs = T.mask?.effects ?? []; const depth = depthOf(row);
    if (row.dataset.effect) {
      // the rows show the last effect on top: above a row is later in the effects
      const r = restRect(row), above = y < r.top + r.height / 2; const i = fxs.findIndex((q) => q.id === +row.dataset.effect!);
      return { layer: T, to: i + (above ? 1 : 0), ref: above ? row : row.nextElementSibling, light: null, room: true, depth };
    }
    const top = rowsIn('.erow[data-effect]').find((r) => +r.dataset.layer! === T.id);
    return { layer: T, to: fxs.length, ref: top ?? row.nextElementSibling, light: T.id === L.id ? null : row, room: !!top || T.id === L.id, depth };
  };
  const setCopy = (on: boolean) => { if (on === copy) return; copy = on; if (on) slot.back(); else { const r = own(); if (r) slot.hide([r]); } document.body.classList.toggle('flow-copying', on); };
  const tidy = () => { light(null); document.body.classList.remove('flow-copying'); };
  dragSession(e, {
    scroll: () => [list],
    start: (ev) => {
      card = new DragCard({ title: effectLabel(fx), icon: h('span', { html: icon(EFFECT_ICON[fx.type], 16) }) }, ev.clientX, ev.clientY);
      const r = own(); if (r) slot.take([r], { height: r.offsetHeight, margin: `0 2px 0 ${44 + depthOf(r) * 14}px` });
    },
    move: (x, y, ev) => {
      card!.move(x, y); setCopy(ev.ctrlKey || ev.metaKey);
      if (!copy) { const r = own(); if (r) slot.hide([r]); }
      if (!aim || !slot.has(x, y)) aim = look(x, y);
      light(aim?.light ?? null);
      if (!aim) { slot.close(); card!.say(''); return; }
      if (aim.room) slot.put(list, aim.ref === slot.el ? slot.el.nextElementSibling : aim.ref, { height: 26, margin: `0 2px 0 ${44 + aim.depth * 14}px` }); else slot.quiet(true);
      card!.say(aim.layer.id === L.id ? (copy ? 'Copy here' : '') : `${copy ? 'Copy' : 'Move'} to ${aim.layer.name}`);
    },
    cancel: () => { tidy(); card!.remove(); slot.cancel(); },
    drop: () => {
      tidy(); card!.remove(slot.open ? slot.el : null); const a = aim;
      if (!a) { slot.cancel(); return; }
      slot.end();
      if (a.layer.id === L.id && !copy) {
        const from = L.mask!.effects.findIndex((q) => q.id === fx.id); const to = from < a.to ? a.to - 1 : a.to;
        if (to !== from) C.moveEffectTo(L, fx.id, to); C.select(L, 'mask', fx.id); return;
      }
      C.moveEffectToLayer(L, fx.id, a.layer, a.to, copy);
    },
  });
}
// assets (the browser runs these drags): a material or smart material opens a room; what belongs to one layer lights it
const assetSlot = new DropSlot('row'); let assetAim: Aim | null = null;
function aimAsset(x: number, y: number, id = assetDragged.id ?? ''): Aim {
  const rows = rowsIn(); const row = rowAt(rows, y);
  if (!row) { const top = !rows.length || y < restRect(rows[0]).top; return { at: { list: S.layers, index: top ? S.layers.length : 0 }, ref: top ? rows[0] ?? null : rows[rows.length - 1].nextElementSibling, depth: 0, room: rows.length > 0, light: rows.length ? null : list }; }
  const L = findLayer(layerIdOf(row))!.L; const own = rowsIn('.lrow').find((r) => +r.dataset.id! === L.id) ?? row;
  const r = restRect(own), f = (y - r.top) / r.height; const smart = id.startsWith('smart:');
  const placed = smart || !!library.index?.materials.some((m) => m.id === id);
  // a material on the middle of a fill layer replaces that fill's material
  if (!placed || (!smart && L.type === 'fill' && f > 0.25 && f < 0.75)) return { on: L, ref: null, depth: 0, room: false, light: own };
  return beside(L, row, f < 0.5);
}
function dropAsset(id: string, a: Aim) {
  if (id.startsWith('smart:')) { const sm = library.index?.smart?.find((x) => x.id === id); if (sm) C.addSmart(sm, a.at ?? { list: S.layers, index: S.layers.length }); return; }
  const m = library.index?.materials.find((x) => x.id === id);
  if (m) { if (a.on) C.applyMaterial(a.on as FillLayer, m); else C.addMaterialLayer(m, a.at!); return; }
  const L = a.on; if (!L) return;
  if (id.startsWith('gen:') || id.startsWith('filt:')) {
    const x = [...(library.index?.generators || []), ...(library.index?.filters || [])].find((q) => q.id === id);
    if (x) { C.select(L); if (id.startsWith('gen:')) C.addGeneratorAsset(L, x); else C.addFilterAsset(L, x); }
    return;
  }
  if (id.startsWith('smask:')) { const sm = library.index?.smartmasks?.find((x) => x.id === id); if (sm) { C.select(L); C.applySmartMask(sm.doc, L); } return; }
  const im = [...(library.index?.alphas || []), ...(library.index?.decals || [])].find((x) => x.id === id);
  if (im) { C.select(L); C.addImageFillEffect(im); }
}
function render() {
  list.innerHTML = '';
  const nSel = selectedLayers().length; const sets = selectedSets().length;
  if (nSel > 1 || sets > 1) list.appendChild(h('div.selbar', {}, h('span', { text: [nSel > 1 ? `${nSel} layers selected` : '', sets > 1 ? `adding to ${sets} texture sets` : ''].filter(Boolean).join(' · ') }), h('span.dim', { text: nSel > 1 ? 'edits apply to all' : 'new layers go into each' })));
  if (!S.layers.length) { list.appendChild(emptyState('paintLayer', 'No layers yet', 'Add a paint layer, a fill layer or a folder with the buttons above, or drag a material here.')); return; }
  const q = layerQ.q();
  const nameHit = (L: Layer) => L.name.toLowerCase().includes(q) || (!!tagOf(L) && tagOf(L)!.id.startsWith(q.replace(/^#/, '')) && q.replace(/^#/, '').length >= 2);
  const fxHit = (L: Layer, e: MaskEffect) => effectLabel(e).toLowerCase().includes(q);
  const hit = (L: Layer): boolean => !q || nameHit(L) || !!L.mask?.effects.some((e) => fxHit(L, e)) || (L.type === 'folder' && L.children.some(hit));
  let shown = 0;
  const rec = (layers: Layer[], depth: number) => {
    for (const L of [...layers].reverse()) {
      if (!hit(L)) continue; shown++;
      // a decal layer's paint layer sits on it, drawn as its sub-layer
      const i = layers.indexOf(L); const sub = (L as any).decalSub && (layers[i - 1] as any)?.decalLayer;
      list.appendChild(layerRow(L, depth + (sub ? 1 : 0)));
      if (L.anchor && (!q || nameHit(L))) list.appendChild(anchorRow(L, depth));
      if (L.mask && L.mask.effects.length && (q || fxOpen(L))) for (const e of [...L.mask.effects].reverse()) if (!q || nameHit(L) && fxOpen(L) || fxHit(L, e)) list.appendChild(effectRow(L, e, depth));
      // while searching, folders with a match inside open up
      if (L.type === 'folder' && (L.open || (q && L.children.some(hit)))) rec(L.children, depth + 1);
    }
  };
  rec(S.layers, 0);
  if (q && !shown) list.appendChild(h('div.ps-empty.dim', { text: 'No layer or effect matches.' }));
  restoreRename();
}

/** Mask effects show under their layer like a folder's contents (open unless folded with the small arrow by the
 *  mask). They do not follow the selection: rows jumping around under the mouse broke double-clicks. */
const fxOpen = (L: Layer) => { const o = (L as any).fxOpen; return o === undefined ? true : o; };
/** Editing one layer's own control selects that layer; when it is part of a multi-selection, the selection stays
 *  (the change then goes to every selected layer). */
function claim(L: Layer) { if (!(isSelected(L) && multiLayers())) C.select(L); }
/** A compact blend or opacity box with a small arrow, like Substance's (the full name is in the tooltip). */
function boBtn(cls: string, title: string, text: string) { return h('button.' + cls, { type: 'button', title, html: `<span class="bo-t">${esc(text)}</span>${icon('chevronDown', 8)}` }); }
const boSet = (b: HTMLElement, text: string) => { const t = b.querySelector('.bo-t'); if (t) t.textContent = text; };
function blendOpacity(L: Layer) {
  const ch = chOf();
  const mixed = S.layerCh === 'all' && CH.some((c) => L.chb[c] !== L.chb.color || L.cho[c] !== L.cho.color);
  const full = L.type === 'folder' && L.passthrough ? 'Passthrough' : BLENDS[L.chb[ch]];
  const b = boBtn('bo-b', 'Blend mode: ' + full + (mixed ? ' (differs between channels)' : '') + (S.layerCh === 'all' ? ' · all channels' : ' · ' + CH_LABEL[ch]), (L.type === 'folder' && L.passthrough ? 'Pass' : BLEND_SHORT[L.chb[ch]] || full) + (mixed ? '*' : ''));
  // measure before claiming: selecting the layer re-draws the list and this button with it
  b.addEventListener('click', (e) => { e.stopPropagation(); const r = b.getBoundingClientRect(); claim(L); showMenuBeside(blendMenu(L, ch), r, { compact: true }); });
  // the wheel over it steps through the blend modes (in the menu's order)
  b.dataset.wheel = '1'; (b as any).__wheelStep = (dir: number) => {
    const order = BLEND_MENU.filter((i) => i >= 0); const at = order.indexOf(L.chb[ch]); const next = order[Math.max(0, Math.min(order.length - 1, (at < 0 ? 0 : at) + dir))];
    if (next === undefined || next === L.chb[ch]) return;
    if (L.type === 'folder' && (L as FolderLayer).passthrough) { editLayer(L, 'folder blend'); (L as FolderLayer).passthrough = false; }
    C.setBlend(L, next); commitParamEdit();
  };
  const o = boBtn('bo-o', 'Opacity', String(Math.round(L.cho[ch] * 100)));
  o.addEventListener('click', (e) => {
    e.stopPropagation(); closeMenus(); const r = o.getBoundingClientRect(); claim(L);
    const pop = h('div.menu.pop', { style: { left: Math.min(r.left - 160, innerWidth - 240) + 'px', top: r.bottom + 2 + 'px' } },
      slider({ label: 'Opacity', min: 0, max: 1, compact: true, def: 1, get: () => L.cho[ch], set: (v) => { C.setOpacity(L, v); boSet(o, String(Math.round(v * 100))); }, fmt: (v) => String(Math.round(v * 100)) }));
    document.body.appendChild(pop);
    const off = (ev: PointerEvent) => { if (!pop.contains(ev.target as Node)) { pop.remove(); commitParamEdit(); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  });
  return h('div.bo', {}, b, o);
}

let lastFold = { id: -1, t: 0 }; let lastRowClick = { id: -1, t: 0 };
let lastMaskClick = { id: -1, t: 0 }; let lastNameClick = { id: -1, t: 0 };
function layerRow(L: Layer, depth: number) {
  const on = L.id === S.active;
  const eye = h('button.eye', { type: 'button', title: L.visible ? 'Hide' : 'Show', 'aria-label': L.visible ? 'Hide' : 'Show', html: icon(L.visible ? 'eye' : 'eyeOff', 15) });
  eye.title += ' (Alt+click: show only this layer)';
  eye.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.altKey) { soloLayer(L); return; }
    if (isSelected(L) && multiLayers()) { setSelectionVisible(!L.visible); return; }
    editLayer(L, L.visible ? 'hide layer' : 'show layer'); L.visible = !L.visible; commitParamEdit(); markAll(); render();
  });
  // the arrow beside the eye folds the layer's sub-layers (its mask effects) open and shut; a folder folds with its icon
  const nfx = L.mask?.effects.length || 0;
  const caret = L.type === 'folder' ? null : nfx ? h('button.caret' + (fxOpen(L) ? '.open' : ''), { type: 'button', 'aria-label': (fxOpen(L) ? 'Hide' : 'Show') + ' the sub-layers', title: (fxOpen(L) ? 'Hide' : 'Show') + ` the mask's ${nfx} effect${nfx === 1 ? '' : 's'}`, html: icon('chevron', 12) }) : h('span.caret.none');
  // a double-click on the arrow counts as one toggle (the second click would otherwise fold it straight back)
  const once = () => { const now = performance.now(); if (lastFold.id === L.id && now - lastFold.t < 420) { lastFold.t = 0; return false; } lastFold = { id: L.id, t: now }; return true; };
  caret?.addEventListener('click', (e) => { e.stopPropagation(); if (L.type === 'folder' || !nfx || !once()) return; (L as any).fxOpen = !fxOpen(L); render(); });
  // the content thumbnail lights up like the mask's when the layer itself (not its mask or an effect) is selected
  const thumb = L.type === 'folder' ? folderIcon(L as FolderLayer, once) : h('span.lthumb.main' + (on && S.target === 'content' ? '.sel' : '') + (decalThumb(L) ? '.dec' : ''), {}, decalThumb(L) || canvasCopy(L.thumb) || '');
  if (L.type !== 'folder') hoverPreview(thumb, () => layerPreview(L, 'content'), () => L.name);
  const maskSlot = L.mask
    ? h('span.lthumb.mask' + (S.target === 'mask' && on && S.effect == null ? '.sel' : '') + (L.mask.enabled ? '' : '.off') + (L.mask.invert ? '.inv' : ''), { title: 'Mask: click to select, double-click to invert, Alt+click to see it on the model, right-click for effects, drop a layer here to add it' + (L.mask.invert ? ' (inverted)' : '') }, canvasCopy(L.mask.thumb) || '', L.mask.invert ? h('span.inv-badge', { text: 'inv' }) : '')
    : h('span.lthumb.nomask', { title: 'No mask. Right-click to add one, or drag another layer here to use it as the mask.' });
  if (L.mask) hoverPreview(maskSlot, () => layerPreview(L, 'mask'), () => L.name + ' · mask' + (L.mask?.invert ? ' (inverted)' : ''));
  const nGeo = hiddenParts(L).length;
  const geoBadge = nGeo ? h('button.lgeo', { type: 'button', title: `Geometry mask: ${nGeo} part${nGeo === 1 ? '' : 's'} hidden. Click to edit.`, html: icon('geomask', 12) }) : null;
  geoBadge?.addEventListener('click', (ev) => { ev.stopPropagation(); C.select(L); C.setTool('geo'); });
  const nCfx = userCfxOf(L).length;
  const name = h('div.lname', {}, L.name, nCfx ? h('span.lcfx', { title: `${nCfx} layer effect${nCfx === 1 ? '' : 's'} on the content`, text: 'fx' }) : '', geoBadge || '');
  const kind = L.type === 'fill' ? ((L as FillLayer).mat ? (L as FillLayer).mat!.name : 'Fill') : L.type === 'folder' ? `${(L as FolderLayer).children.length} layer${(L as FolderLayer).children.length === 1 ? '' : 's'}` : paintKind(L);
  name.title = `${L.name} · ${kind}`;
  const row = h('div.lrow' + (on ? (S.target === 'content' ? '.on' : S.effect != null ? '.on3' : '.on2') : '') + (!on && LSel.ids.has(L.id) && multiLayers() ? '.msel' : '') + (L.visible ? '' : '.hid') + (L.type === 'folder' ? '.folder' : ''), {
    'data-id': L.id, role: 'treeitem', 'aria-selected': String(on), style: { '--depth': depth } as any,
  }, eye, caret || '', thumb, h('div.ltext', {}, name), maskSlot, blendOpacity(L));
  const tg = tagOf(L); if (tg) { row.classList.add('tagged'); row.style.setProperty('--tag', tg.col); row.appendChild(h('span.ltag', { title: tg.label + ' tag' })); }
  row.addEventListener('click', (e) => {
    // double-click the row (the list re-renders in between, so the clicks are timed): fold or unfold a folder, or the mask effects
    const now = performance.now(); const t = e.target as HTMLElement;
    // double-click the name: rename (timed too, the first click may have re-drawn the row)
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey && t.closest('.lname') && lastNameClick.id === L.id && now - lastNameClick.t < 450) {
      lastNameClick.t = 0; lastRowClick.t = 0;
      // stop here: the list's own click handler would select the layer again and re-draw the name box away
      e.stopPropagation(); const n = list.querySelector(`[data-id="${L.id}"] .lname`) as HTMLElement | null; if (n) rename(L, n); return;
    }
    lastNameClick = t.closest('.lname') ? { id: L.id, t: now } : { id: -1, t: 0 };
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !t.closest('.lname, .bo, .eye, button, input') && lastRowClick.id === L.id && now - lastRowClick.t < 420) {
      lastRowClick.t = 0;
      if (L.type === 'folder') { L.open = !L.open; render(); return; }
      if (L.mask?.effects.length) { (L as any).fxOpen = !fxOpen(L); render(); return; }
    }
    lastRowClick = { id: L.id, t: now };
    if (clickSelect(L, e)) C.select(L, 'content');
  });
  // the list re-renders on select, so a native dblclick never reaches the new thumbnail: time the two clicks instead
  maskSlot.addEventListener('click', (e) => {
    e.stopPropagation(); const now = performance.now();
    if (e.altKey && L.mask) { C.toggleMaskView(L); lastMaskClick.t = 0; return; }
    if (L.mask && lastMaskClick.id === L.id && now - lastMaskClick.t < 420) { lastMaskClick.t = 0; C.invertMaskBase(L); return; }
    lastMaskClick = { id: L.id, t: now };
    if (L.mask) C.select(L, 'mask'); else C.select(L);
  });
  maskSlot.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); C.select(L, L.mask ? 'mask' : 'content'); showMenu(L.mask ? maskContext(L) : maskMenu(L), e.clientX, e.clientY); });
  name.addEventListener('dblclick', (e) => {
    e.stopPropagation(); if (list.querySelector('input.inline')) return;
    // the row may have been re-drawn between the two clicks: rename the name box that is on the page now
    const n = name.isConnected ? name : (list.querySelector(`[data-id="${L.id}"] .lname`) as HTMLElement | null); if (n) rename(L, n);
  });
  row.addEventListener('contextmenu', (e) => { e.preventDefault(); C.select(L); showMenu(multiLayers() ? multiContext() : layerContext(L), e.clientX, e.clientY); });
  // drag to reorder; the middle of a folder takes it in, the middle of a layer or its mask slot offers to use it as a mask
  row.addEventListener('pointerdown', (e) => { if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, .lfold')) return; dragLayers(e, L); });
  return row;
}

/** A mask effect's blend mode and opacity, editable right in the stack (levels and filters change what is below
 *  them instead of blending, so they only have opacity). */
function effectBlendOpacity(L: Layer, e: MaskEffect) {
  const mine = () => { if (!(S.active === L.id && S.effect === e.id)) C.select(L, 'mask', e.id); };
  const done = () => { commitParamEdit(); markMaskDirty(L); bus.emit('layers'); bus.emit('layer-props'); };
  const blends = e.type !== 'levels' && e.type !== 'filter';
  const b = blends ? boBtn('bo-b', 'Blend mode of this effect: ' + maskBlendLabel(e.blend), maskBlendShort(e.blend)) : h('span.bo-b.none');
  if (blends) b.addEventListener('click', (ev) => {
    ev.stopPropagation(); const r = b.getBoundingClientRect(); mine();
    showMenuBeside(MASK_BLEND_MENU.map((i) => i < 0 ? { sep: true } : { label: BLENDS[i], checked: maskBlendMode(e.blend) === i, run: () => { editLayer(L, 'effect blend'); e.blend = maskBlendValue(i); done(); } }), r, { compact: true });
  });
  const o = boBtn('bo-o', 'Opacity of this effect', String(Math.round(e.opacity * 100)));
  o.addEventListener('click', (ev) => {
    ev.stopPropagation(); closeMenus(); const r = o.getBoundingClientRect(); mine();
    let started = false;
    const pop = h('div.menu.pop', { style: { left: Math.min(r.left - 160, innerWidth - 240) + 'px', top: r.bottom + 2 + 'px' } },
      slider({ label: 'Opacity', min: 0, max: 1, compact: true, def: 1, get: () => e.opacity, set: (v) => { if (!started) { started = true; editLayer(L, 'effect opacity'); } e.opacity = v; markMaskDirty(L); }, fmt: (v) => String(Math.round(v * 100)) }));
    document.body.appendChild(pop);
    const off = (pe: PointerEvent) => { if (!pop.contains(pe.target as Node)) { pop.remove(); document.removeEventListener('pointerdown', off, true); if (started) done(); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  });
  return h('div.bo.ebo', {}, b, o);
}
/** An anchor point, shown as a sub-layer under its layer (like Substance): the stack as it looks here can be read by
 *  masks above (Anchor reference, or micro details in edge wear and dirt). */
function anchorRow(L: Layer, depth: number) {
  const nm = anchorLabel(L);
  const used = anchorUsers(L).length;
  const name = h('span.ename', { text: nm, title: 'Double-click to rename' });
  const row = h('div.erow.arow', { 'data-layer': L.id, style: { '--depth': depth } as any, title: `${nm}: the stack as it looks ${L.type === 'folder' ? 'after this folder' : 'here'}. ${used ? `Read by ${used} reference${used === 1 ? '' : 's'} (select it to see them).` : 'Nothing reads it yet: add Anchor reference to a mask above.'}` },
    h('span.eye-sp'), h('span.eicon', { html: icon('anchor', 13) }), name,
    h('span.eblend', { text: used ? `${used} use${used === 1 ? '' : 's'}` : '' }),
    h('button.ib.mini', { type: 'button', title: 'Remove the anchor point', html: icon('close', 10), onclick: (ev: MouseEvent) => { ev.stopPropagation(); C.toggleAnchor(L); } }));
  row.addEventListener('click', () => C.select(L));
  name.addEventListener('dblclick', (ev) => {
    ev.stopPropagation();
    const inp = h('input.txt.inline', { value: nm, 'aria-label': 'Anchor point name' }) as HTMLInputElement; name.replaceWith(inp); inp.focus(); inp.select();
    let done = false; const fin = (ok: boolean) => { if (done) return; done = true; const v = inp.value.trim(); if (ok && v && v !== nm) { editLayer(L, 'rename anchor'); (L as any).anchorName = v; commitParamEdit(); } render(); bus.emit('layer-props'); };
    inp.addEventListener('keydown', (k) => { k.stopPropagation(); if (k.key === 'Enter') fin(true); if (k.key === 'Escape') fin(false); });
    inp.addEventListener('blur', () => fin(true)); for (const t of ['click', 'pointerdown']) inp.addEventListener(t, (x) => x.stopPropagation());
  });
  row.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); showMenu([{ label: 'Rename anchor point', run: () => name.dispatchEvent(new MouseEvent('dblclick')) }, { label: 'Remove anchor point', icon: 'trash', run: () => C.toggleAnchor(L) }], ev.clientX, ev.clientY); });
  return row;
}
/** A folder's icon (like Substance's): a rounded folder in its color tag's color (white without one), with the
 *  fold arrow inside it. Clicking it folds the folder open or shut. */
function folderIcon(F: FolderLayer, once: () => boolean) {
  // two tones with a soft shine: the back panel darker, the front lit from the top, the arrow cut in dark; the tag
  // color tints it (hovering brightens it, it is not drawn as a button)
  const col = tagOf(F)?.col || '#d6d6d6'; const g = 'fg' + F.id;
  const arrow = F.open ? 'M8.6 11.2l3.4 3.4 3.4-3.4' : 'M10.4 9.4l3.4 3.4-3.4 3.4';
  const svg = `<svg width="24" height="20" viewBox="0 0 24 20" aria-hidden="true"><defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}"/><stop offset="1" stop-color="${col}" stop-opacity=".78"/></linearGradient></defs>`
    + `<path d="M1.5 3.2C1.5 2.2 2.3 1.4 3.3 1.4h5.1c.5 0 1 .2 1.3.6l1.5 1.7h8.9c1 0 1.8.8 1.8 1.8v1.8H1.5z" fill="${col}" opacity=".42"/>`
    + (F.open ? `<path d="M1.5 7.6c0-.9.7-1.6 1.6-1.6h18.4c1 0 1.7 1 1.4 1.9l-2.6 9.1c-.2.8-1 1.4-1.8 1.4H3.3c-1 0-1.8-.8-1.8-1.8z" fill="url(#${g})"/>`
      : `<path d="M1.5 7c0-.9.7-1.6 1.6-1.6h17.8c.9 0 1.6.7 1.6 1.6v9.8c0 1-.8 1.8-1.8 1.8H3.3c-1 0-1.8-.8-1.8-1.8z" fill="url(#${g})"/>`)
    + `<path d="M3 6.3h18" stroke="#fff" stroke-opacity=".35" stroke-width="1"/>`
    + `<path d="${arrow}" fill="none" stroke="#161616" stroke-opacity=".85" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const b = h('span.lfold' + (F.open ? '.open' : ''), { role: 'button', tabindex: 0, title: (F.open ? 'Fold' : 'Unfold') + ' the folder', 'aria-label': (F.open ? 'Fold' : 'Unfold') + ' the folder', 'aria-expanded': String(!!F.open), html: svg });
  // one press folds or unfolds it (on pointer down: the row's own click redraws the list, which used to swallow the first click)
  const toggle = (e: Event) => { e.stopPropagation(); e.preventDefault(); F.open = !F.open; render(); };
  void once;
  b.addEventListener('pointerdown', (e) => { if (e.button === 0) toggle(e); });
  b.addEventListener('click', (e) => e.stopPropagation()); b.addEventListener('dblclick', (e) => e.stopPropagation());
  b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') toggle(e); });
  return h('span.lthumb.main.folder', {}, b);
}
/** Color tags for layers and folders (searchable by their names). */
export const TAGS: { id: string; label: string; col: string }[] = [
  { id: 'red', label: 'Red', col: '#e5534b' }, { id: 'orange', label: 'Orange', col: '#e8892e' }, { id: 'yellow', label: 'Yellow', col: '#d9b83a' },
  { id: 'green', label: 'Green', col: '#57ab5a' }, { id: 'blue', label: 'Blue', col: '#4a8fe0' }, { id: 'purple', label: 'Purple', col: '#9a6ee0' }, { id: 'grey', label: 'Gray', col: '#8b8b8b' },
];
const tagOf = (L: Layer) => TAGS.find((t) => t.id === (L as any).tag) || null;
/** Set the color tag of the selected layers (or `L`), one undo step each. */
function setTag(L: Layer, tag: string | null) {
  const ls = isSelected(L) && multiLayers() ? selectedLayers() : [L];
  for (const X of ls) { editLayer(X, 'color tag'); (X as any).tag = tag || undefined; commitParamEdit(); }
  render();
}
const tagMenu = (L: Layer): MenuItem[] => [
  ...TAGS.map((t) => ({ label: t.label, swatch: t.col, checked: (L as any).tag === t.id, run: () => setTag(L, t.id) })),
  { sep: true }, { label: 'No tag', checked: !(L as any).tag, run: () => setTag(L, null) },
];
/** The name an effect shows in the stack. */
function effectLabel(e: MaskEffect): string {
  return e.name && e.name !== EFFECT_LABEL[e.type] ? e.name : e.type === 'generator' ? genName(migrateGen(e.p).type) : e.type === 'filter' ? 'Filter · ' + e.p.kind : e.type === 'fill' && e.p.imageName ? e.p.imageName : EFFECT_LABEL[e.type];
}
function effectRow(L: Layer, e: MaskEffect, depth: number) {
  const sel = S.active === L.id && S.effect === e.id;
  const eye = h('button.eye', { type: 'button', title: e.visible ? 'Hide effect' : 'Show effect', html: icon(e.visible ? 'eye' : 'eyeOff', 13) });
  eye.addEventListener('click', (ev) => { ev.stopPropagation(); editLayer(L, 'toggle effect'); e.visible = !e.visible; commitParamEdit(); markMaskDirty(L); render(); });
  const label = effectLabel(e);
  // compact like Substance's effect rows: no thumbnail, the name shows the effect's result on hover
  const ename = h('span.ename', { text: label }); hoverPreview(ename, () => layerPreview(L, e.id), () => label);
  const row = h('div.erow' + (sel ? '.on' : '') + (e.visible ? '' : '.hid'), { 'data-layer': L.id, 'data-effect': e.id, style: { '--depth': depth } as any },
    eye, h('span.eicon', { html: icon(EFFECT_ICON[e.type], 13) }), ename,
    effectBlendOpacity(L, e),
    // × removes the effect (like Substance's sub-rows)
    h('button.ib.mini.erm', { type: 'button', title: 'Remove this effect', html: icon('close', 10), onclick: (ev: MouseEvent) => { ev.stopPropagation(); C.deleteEffect(L, e.id); } }));
  row.addEventListener('click', () => C.select(L, 'mask', e.id));
  // drag to reorder the effects, or onto another layer to move it there (Ctrl: copy). The rows show the last effect on top.
  row.addEventListener('pointerdown', (ev) => { if (ev.button !== 0 || (ev.target as HTMLElement).closest('button, input')) return; dragEffect(ev, L, e); });
  row.addEventListener('contextmenu', (ev) => {
    ev.preventDefault(); C.select(L, 'mask', e.id);
    // generators and filters can be kept as Library presets right from here (also in Properties › ⋯)
    const save = e.type === 'generator' ? [{ sep: true }, { label: 'Save as generator preset…', icon: 'save', run: () => C.saveGeneratorPreset(e) }]
      : e.type === 'filter' || e.type === 'levels' ? [{ sep: true }, { label: 'Save as filter preset…', icon: 'save', run: () => C.saveMaskFilterPreset(e) }] : [];
    const clr = e.type === 'paint' ? [{ label: 'Clear paint', icon: 'eraser', run: () => clearMaskPaint(L, e) }] : [];
    showMenu([...clr, ...(clr.length ? [{ sep: true }] : []), ...effectMenu(L), ...save, { sep: true }, { label: 'Move up', run: () => C.moveEffect(L, e.id, 1) }, { label: 'Move down', run: () => C.moveEffect(L, e.id, -1) }, { label: 'Delete effect', key: 'Del', run: () => C.deleteEffect(L, e.id) }], ev.clientX, ev.clientY);
  });
  return row;
}

/** A decal layer's thumbnail is its picture (or its text), on a checker: the decal is too small in the texture for
 *  the usual thumbnail of the whole texture to show it. */
const textThumbs = new Map<string, string>();
function decalThumb(L: Layer): HTMLElement | null {
  const d = (L as any).decalLayer ? ((L as any).decals as any[] | undefined)?.[0] : null; if (!d) return null;
  if (d.src.kind === 'image' && d.src.url) return h('img.dthumb', { src: d.src.url, alt: '', draggable: 'false' });
  if (d.src.kind === 'text') {
    const st = d.src.text || defaultText(); const k = JSON.stringify(st); let url = textThumbs.get(k);
    if (!url) { url = textCanvas(st).toDataURL(); textThumbs.set(k, url); if (textThumbs.size > 60) textThumbs.delete(textThumbs.keys().next().value!); }
    return h('img.dthumb', { src: url, alt: '', draggable: 'false' });
  }
  return null;
}
/** "Decal" (or "Text") for a layer made for a decal, "Paint · 3 decals" for a paint layer that also holds some. */
function paintKind(L: Layer) {
  const ds = ((L as any).decals as { src: { kind: string }; proj: string }[] | undefined) || [];
  if ((L as any).decalLayer && ds.length) { const d = ds[0]; return 'Decal layer · ' + (d.src.kind === 'text' ? 'text' : 'picture') + (d.proj === 'wrap' ? ' · wrap' : d.proj === 'uv' ? ' · 2D' : ''); }
  if ((L as any).decalSub) return 'Paint on the decal';
  return ds.length ? `Paint · ${ds.length} decal${ds.length === 1 ? '' : 's'}` : 'Paint';
}
/** F2: rename the selected layer in place. */
export function renameActive() { const L = activeLayer(); if (!L) return; const n = list.querySelector(`[data-id="${L.id}"] .lname`) as HTMLElement | null; if (n) { n.scrollIntoView({ block: 'nearest' }); rename(L, n); } }
/** The layer being renamed: a re-draw of the list (thumbnails, selection, history) puts the name box back as it was. */
let renaming: { L: Layer; value: string; sel: [number, number] } | null = null;
function rename(L: Layer, nameEl: HTMLElement, value = L.name, sel: [number, number] = [0, value.length]) {
  renaming = { L, value, sel };
  const inp = h('input.txt.inline', { value, 'aria-label': 'Layer name' }) as HTMLInputElement;
  nameEl.replaceWith(inp); inp.focus(); inp.setSelectionRange(sel[0], sel[1]);
  for (const ev of ['pointerdown', 'click', 'dblclick', 'mousedown']) inp.addEventListener(ev, (e) => e.stopPropagation());
  inp.addEventListener('input', () => { if (renaming?.L === L) renaming.value = inp.value; });
  let done = false;
  const finish = (ok: boolean) => {
    if (done || renaming?.L !== L) return; done = true; renaming = null;
    const v = inp.value.trim();
    if (ok && v && v !== L.name) { editLayer(L, 'rename'); L.name = v; commitParamEdit(); }
    render(); bus.emit('layer-props');
  };
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  // a blur because the list re-drew (the box left the page) is not the end of the rename
  inp.addEventListener('blur', () => { setTimeout(() => { if (inp.isConnected) finish(true); }, 0); });
  inp.addEventListener('keyup', () => { if (renaming?.L === L) renaming.sel = [inp.selectionStart ?? 0, inp.selectionEnd ?? 0]; });
}
function restoreRename() {
  if (!renaming) return; const r = renaming;
  const n = list.querySelector(`[data-id="${r.L.id}"] .lname`) as HTMLElement | null;
  if (n) rename(r.L, n, r.value, r.sel); else renaming = null;
}

function maskContext(L: Layer): MenuItem[] {
  return [...effectMenu(L), { sep: true },
    { label: L.mask!.enabled ? 'Disable mask' : 'Enable mask', icon: L.mask!.enabled ? 'eyeOff' : 'eye', run: () => C.toggleMaskEnabled(L) },
    { label: 'Invert mask', key: 'double-click', checked: !!L.mask?.invert, run: () => C.invertMaskBase(L) },
    { label: 'Save as smart mask…', icon: 'smart', run: () => C.saveSmartMask(L) },
    { label: 'Update smart mask', icon: 'save', disabled: !library.index?.smartmasks?.length, sub: () => (library.index?.smartmasks || []).map((m) => ({ label: m.name, run: () => C.updateSmartMask(L, m) })) },
    { label: 'Replace with smart mask', icon: 'smart', disabled: !library.index?.smartmasks?.length, sub: () => (library.index?.smartmasks || []).map((m) => ({ label: m.name, run: () => C.applySmartMask(m.doc, L) })) },
    { label: 'Remove mask', icon: 'trash', run: () => C.removeMask(L) }];
}
function multiContext(): MenuItem[] {
  const ls = selectedLayers();
  return [
    { head: `${ls.length} layers selected` },
    { label: 'Duplicate', icon: 'duplicate', run: () => duplicateSelection() },
    { label: 'Group into folder', icon: 'folder', run: () => groupSelectionIntoFolder() },
    { label: 'Merge into one layer', icon: 'merge', key: 'Ctrl E', run: () => C.mergeLayers() },
    { label: 'Show', icon: 'eye', run: () => setSelectionVisible(true) },
    { label: 'Hide', icon: 'eyeOff', run: () => setSelectionVisible(false) },
    { label: 'Delete', icon: 'trash', key: 'Del', run: () => deleteSelection() },
    { sep: true },
    { label: 'Add white mask to each', icon: 'maskWhite', run: () => { for (const X of ls) C.addMask(X, 1); } },
    { label: 'Add black mask to each', icon: 'maskBlack', run: () => { for (const X of ls) C.addMask(X, 0); } },
  ];
}
function layerContext(L: Layer): MenuItem[] {
  return [
    { label: 'Rename', icon: 'rename', cmd: 'layer.rename', key: 'F2', run: () => { const n = list.querySelector(`[data-id="${L.id}"] .lname`) as HTMLElement; if (n) rename(L, n); } },
    { label: 'Duplicate', icon: 'duplicate', cmd: 'layer.dup', run: () => C.duplicateLayer(L) },
    { label: 'Cut', icon: 'cut', cmd: 'edit.cut', run: () => C.cutSelected() },
    { label: 'Copy', icon: 'copy', cmd: 'edit.copy', run: () => C.copySelected() },
    { label: 'Paste', icon: 'paste', cmd: 'edit.paste', disabled: !clipboardInfo(), run: () => C.pasteLayersHere(false) },
    { label: 'Group into folder', icon: 'folder', key: 'Ctrl G', run: () => C.groupSelection() },
    { label: 'Merge down', icon: 'merge', key: 'Ctrl E', run: () => C.mergeLayers() },
    ...(L.type === 'folder' ? [{ label: 'Ungroup', icon: 'folder', key: 'Ctrl Shift G', run: () => C.ungroupSelected() } as MenuItem] : []),
    { label: 'Delete', icon: 'trash', key: 'Del', run: () => C.deleteLayer(L) },
    ...(L.type === 'paint' ? [{ label: 'Clear paint (keep the layer)', icon: 'eraser', run: () => C.clearLayer(L) } as MenuItem] : []),
    ...(L.mask?.effects.some((x) => x.type === 'paint') ? [{ label: 'Clear mask paint', icon: 'eraser', run: () => clearMaskPaint(L) } as MenuItem] : []),
    { label: 'Color tag', icon: 'dot', sub: () => tagMenu(L) },
    ...(L.type === 'fill' ? [{ label: (L as FillLayer).mat ? 'Swap material…' : 'Pick a material…', icon: 'sphere', run: () => { const r = list.querySelector(`[data-id="${L.id}"] .lname`) as HTMLElement | null; C.swapMaterial(L as FillLayer, r || list); } } as MenuItem] : []),
    { label: 'Save as smart material…', icon: 'smart', disabled: L.type === 'paint' && !((L as any).decals as any[] | undefined)?.length, run: () => C.saveSmartMaterial(L) },
    { label: 'Update smart material', icon: 'save', disabled: (L.type === 'paint' && !((L as any).decals as any[] | undefined)?.length) || !library.index?.smart?.length, sub: () => (library.index?.smart || []).filter((m) => !m.error).map((m) => ({ label: m.name + (m.origin === 'custom' ? '' : ' (shipped)'), run: () => C.updateSmartMaterial(L, m) })) },
    { label: L.anchor ? 'Remove anchor point' : 'Add anchor point', icon: 'anchor', run: () => C.toggleAnchor(L) },
    { label: hiddenParts(L).length ? 'Edit geometry mask…' : 'Geometry mask…', icon: 'geomask', run: () => { C.select(L); C.setTool('geo'); } },
    { label: 'Add layer effect', icon: 'filter', disabled: L.type === 'folder', sub: () => CFX_ORDER.map((t) => ({ label: CFX_LABEL[t], run: () => { C.addCfx(L, t); C.select(L); } })) },
    { label: 'Use as mask for', icon: 'mask', disabled: allLayers().length < 2, sub: () => allLayers().filter((x) => x !== L).map((x) => ({ label: x.name, run: () => C.addLayerAsMask(L, x) })) },
    { sep: true },
    ...(L.mask ? maskContext(L) : [{ label: 'Add mask', icon: 'mask', sub: () => maskMenu(L) } as MenuItem, { label: 'Add effect', icon: 'gen', sub: () => effectMenu(L) } as MenuItem]),
    { sep: true },
    // live decals (and text) on the layer: turn them into the layer's pixels (no longer editable)
    ...(L.type === 'paint' && ((L as any).decals as any[] | undefined)?.length ? [{ label: (L as any).decals.length === 1 ? 'Bake decal into pixels' : `Bake ${(L as any).decals.length} decals into pixels`, icon: 'bake', run: () => C.bakeDecals([...(L as any).decals]) } as MenuItem, { sep: true } as MenuItem] : []),
    ...(L.type === 'paint' ? [{ label: 'Mirror paint', icon: 'sym', sub: () => { const ax = 'XYZ'[Math.max(0, (['x', 'y', 'z'] as const).findIndex((a) => S.sym[a]))]; return [{ label: `+${ax} side onto −${ax}`, run: () => C.mirrorPaint(1, L) }, { label: `−${ax} side onto +${ax}`, run: () => C.mirrorPaint(-1, L) }]; } } as MenuItem] : []),
    ...(L.type === 'paint' ? [{ label: 'Fill with the brush material', icon: 'bucket', run: () => C.fillWholeLayer() }] : []),
    ...(L.type === 'folder' ? [{ label: (L as FolderLayer).passthrough ? 'Blend: pass through' : 'Blend: normal', checked: (L as FolderLayer).passthrough, run: () => { editLayer(L, 'folder blend'); (L as FolderLayer).passthrough = !(L as FolderLayer).passthrough; commitParamEdit(); render(); } }] : []),
  ];
}

/** The blend modes in Substance's order and groups; folders also get Passthrough at the top. */
function blendMenu(L: Layer, ch: Ch) {
  const F = L.type === 'folder' ? (L as FolderLayer) : null;
  const items: any[] = [];
  for (const i of BLEND_MENU) {
    if (i < 0) { items.push({ sep: true }); continue; }
    items.push({ label: BLENDS[i], checked: L.chb[ch] === i && !(F && F.passthrough), run: () => { if (F && F.passthrough) { editLayer(L, 'folder blend'); F.passthrough = false; } C.setBlend(L, i); commitParamEdit(); } });
    if (i === 0 && F) items.push({ label: 'Passthrough', checked: F.passthrough, run: () => { editLayer(L, 'folder blend'); F.passthrough = true; commitParamEdit(); bus.emit('layers'); } });
  }
  return items;
}
