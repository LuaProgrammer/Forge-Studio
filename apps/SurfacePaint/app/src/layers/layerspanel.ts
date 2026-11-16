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
  // the empty space under the stack: a layer (or a material) dropped there goes to the very bottom, under the last layer
  const lastRow = () => { const rows = list.querySelectorAll('.lrow'); return rows[rows.length - 1] as HTMLElement | undefined; };
  const belowAll = (e: DragEvent) => { const r = lastRow(); return !(e.target as HTMLElement).closest('.lrow,.erow') && (!r || e.clientY > r.getBoundingClientRect().bottom - 2); };
  list.addEventListener('dragover', (e) => {
    const asset = e.dataTransfer?.types.includes(ASSET_MIME);
    if ((dragId === null && !asset) || (e.target as HTMLElement).closest('.lrow,.erow')) return;
    e.preventDefault(); clearDrop();
    if (belowAll(e)) lastRow()?.classList.add('drop-below'); else if (asset) list.classList.add('drop');
  });
  list.addEventListener('dragleave', (e) => { if (!list.contains(e.relatedTarget as Node)) { list.classList.remove('drop'); clearDrop(); } });
  list.addEventListener('drop', (e) => {
    list.classList.remove('drop'); clearDrop();
    if ((e.target as HTMLElement).closest('.lrow,.erow')) return;
    const bottom = S.layers.length ? belowAll(e) : false; const at = { list: S.layers, index: bottom ? 0 : S.layers.length };
    if (dragId !== null) { e.preventDefault(); const D = findLayer(dragId)?.L; if (D && bottom) moveLayer(D, S.layers, 0); return; }
    const id = e.dataTransfer?.getData(ASSET_MIME); if (!id) return;
    e.preventDefault();
    if (id.startsWith('smart:')) { const sm = library.index?.smart?.find((x) => x.id === id); if (sm) C.addSmart(sm, at); return; }
    const m = library.index?.materials.find((x) => x.id === id); if (m) C.addMaterialLayer(m, at);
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
let dragId: number | null = null;
/** Every layer being dragged: the selection when the dragged row is part of it (stack order, bottom first). */
let dragIds: number[] = [];
/** Move the dragged layers together: into a folder (on top of its contents) or above / below a layer. One undo step. */
function moveDragged(toList: Layer[], index: number) {
  const ls = dragIds.map((id) => findLayer(id)?.L).filter(Boolean) as Layer[]; if (!ls.length) return;
  beginGroup();
  try { let at = index; for (const D of ls) { if (!findLayer(D.id)) continue; moveLayer(D, toList, at); const g = findLayer(D.id); at = g && g.list === toList ? g.index + 1 : at + 1; } }
  finally { endGroup(ls.length > 1 ? `move ${ls.length} layers` : 'move layer'); }
}
/** The mask effect being dragged (effects move within their own layer). */
let fxDrag: { layer: number; id: number } | null = null;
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
    'data-id': L.id, role: 'treeitem', 'aria-selected': String(on), draggable: 'true', style: { '--depth': depth } as any,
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
  // drop another layer on the mask slot to use where it has paint as this layer's mask
  maskSlot.addEventListener('dragover', (e) => { if (dragId === null || dragId === L.id) return; e.preventDefault(); e.stopPropagation(); clearDrop(); maskSlot.classList.add('drop-mask'); });
  maskSlot.addEventListener('dragleave', () => maskSlot.classList.remove('drop-mask'));
  maskSlot.addEventListener('drop', (e) => {
    if (dragId === null || dragId === L.id) return; e.preventDefault(); e.stopPropagation(); maskSlot.classList.remove('drop-mask');
    const D = findLayer(dragId)?.L; if (D) C.addLayerAsMask(D, L);
  });
  row.addEventListener('contextmenu', (e) => { e.preventDefault(); C.select(L); showMenu(multiLayers() ? multiContext() : layerContext(L), e.clientX, e.clientY); });
  // drag to reorder; drop on the middle of a folder to move inside it
  row.addEventListener('dragstart', (e) => {
    dragId = L.id; dragIds = isSelected(L) && multiLayers() ? selectedLayers().reverse().map((x) => x.id) : [L.id];
    e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', 'layer'); row.classList.add('dragging');
    if (dragIds.length > 1) { for (const id of dragIds) list.querySelector(`.lrow[data-id="${id}"]`)?.classList.add('dragging'); const g = h('div.ldrag-ghost', { text: `${dragIds.length} layers` }); document.body.appendChild(g); e.dataTransfer!.setDragImage(g, 10, 10); setTimeout(() => g.remove(), 0); }
  });
  row.addEventListener('dragend', () => { dragId = null; dragIds = []; list.querySelectorAll('.lrow.dragging').forEach((x) => x.classList.remove('dragging')); clearDrop(); });
  row.addEventListener('dragover', (e) => {
    if (fxDrag) { e.preventDefault(); e.stopPropagation(); clearDrop(); e.dataTransfer!.dropEffect = e.ctrlKey ? 'copy' : 'move'; row.classList.add(fxDrag.layer === L.id ? 'drop-below' : 'drop-on'); return; }
    const asset = e.dataTransfer?.types.includes(ASSET_MIME);
    if (dragId === null && !asset) return;
    e.preventDefault(); e.stopPropagation(); clearDrop();
    const zone = dropZone(e, row, L);
    if (!asset && zone === 'in' && L.type === 'folder' && !dragIds.includes(L.id)) { row.classList.add('drop-into'); return; }
    row.classList.add(asset && (L.type === 'fill' || zone === 'in') ? 'drop-on' : zone === 'in' || zone === 'on' ? 'drop-on' : zone === 'above' ? 'drop-above' : 'drop-below');
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-above', 'drop-below', 'drop-on', 'drop-into'));
  row.addEventListener('drop', (e) => {
    if (fxDrag) {
      // an effect dropped on a layer: on top of that layer's mask effects (its own layer: moved to the top)
      const d = fxDrag; fxDrag = null; e.preventDefault(); e.stopPropagation(); clearDrop();
      if (d.layer === L.id && !e.ctrlKey) { if (L.mask) { C.moveEffectTo(L, d.id, L.mask.effects.length - 1); C.select(L, 'mask', d.id); } return; }
      const src = findLayer(d.layer)?.L; if (src) C.moveEffectToLayer(src, d.id, L, L.mask ? L.mask.effects.length : 0, e.ctrlKey);
      return;
    }
    e.preventDefault(); e.stopPropagation(); clearDrop();
    const f = findLayer(L.id)!; const zone = dropZone(e, row, L);
    const assetId = e.dataTransfer?.getData(ASSET_MIME);
    if (assetId) {
      if (assetId.startsWith('smart:')) { const sm = library.index?.smart?.find((x) => x.id === assetId); if (sm) C.addSmart(sm, { list: f.list, index: f.index + (zone === 'below' ? 0 : 1) }); return; }
      if (assetId.startsWith('gen:') || assetId.startsWith('filt:')) {
        const a = [...(library.index?.generators || []), ...(library.index?.filters || [])].find((x) => x.id === assetId);
        if (a) { C.select(L); if (assetId.startsWith('gen:')) C.addGeneratorAsset(L, a); else C.addFilterAsset(L, a); }
        return;
      }
      if (assetId.startsWith('smask:')) { const sm = library.index?.smartmasks?.find((x) => x.id === assetId); if (sm) { C.select(L); C.applySmartMask(sm.doc, L); } return; }
      const m = library.index?.materials.find((x) => x.id === assetId);
      if (m) { if (L.type === 'fill') C.applyMaterial(L as FillLayer, m); else C.addMaterialLayer(m, { list: f.list, index: f.index + (zone === 'below' ? 0 : 1) }); return; }
      const im = [...(library.index?.alphas || []), ...(library.index?.decals || [])].find((x) => x.id === assetId);
      if (im) { C.select(L); C.addImageFillEffect(im); }
      return;
    }
    if (dragId === null) return;
    const D = findLayer(dragId)?.L; if (!D || D === L || dragIds.includes(L.id) && dragIds.length > 1) return;
    if (zone === 'in' && L.type === 'folder') { moveDragged(L.children, L.children.length); L.open = true; bus.emit('layers'); return; }
    if (dragIds.length > 1 && zone !== 'on') { moveDragged(f.list, f.index + (zone === 'above' ? 1 : 0)); return; }
    else if (zone === 'on') {
      // dropped right on another layer: ask what to do
      showMenu([
        { head: `${D.name} onto ${L.name}` },
        { label: 'Use as its mask (shows where painted)', run: () => C.addLayerAsMask(D, L) },
        { label: 'Use as its inverted mask (hides where painted)', run: () => C.addLayerAsMask(D, L, true) },
        { label: 'Put both in a new folder', run: () => { moveLayer(D, f.list, f.index + 1); LSel.ids = new Set([L.id, D.id]); S.active = D.id; C.groupSelection(); } },
        { sep: true },
        { label: 'Move above it', run: () => moveLayer(D, f.list, f.index + 1) },
        { label: 'Move below it', run: () => moveLayer(D, f.list, f.index) },
      ], e.clientX, e.clientY);
    }
    else moveLayer(D, f.list, f.index + (zone === 'above' ? 1 : 0));
  });
  return row;
}
function dropZone(e: DragEvent, row: HTMLElement, L: Layer): 'above' | 'below' | 'in' | 'on' {
  const r = row.getBoundingClientRect(); const t = (e.clientY - r.top) / r.height;
  if (t > 0.3 && t < 0.7) return L.type === 'folder' ? 'in' : 'on';
  return t < 0.5 ? 'above' : 'below';
}
const clearDrop = () => list.querySelectorAll('.drop-above,.drop-below,.drop-on,.drop-into').forEach((x) => x.classList.remove('drop-above', 'drop-below', 'drop-on', 'drop-into'));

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
  row.draggable = true;
  row.addEventListener('dragstart', (ev) => { fxDrag = { layer: L.id, id: e.id }; ev.dataTransfer!.effectAllowed = 'copyMove'; ev.dataTransfer!.setData('text/plain', 'effect'); row.classList.add('dragging'); ev.stopPropagation(); });
  row.addEventListener('dragend', () => { fxDrag = null; row.classList.remove('dragging'); clearDrop(); });
  const half = (ev: DragEvent) => { const r = row.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2 ? 'above' : 'below'; };
  row.addEventListener('dragover', (ev) => {
    if (!fxDrag) return;
    ev.preventDefault(); ev.stopPropagation(); clearDrop(); ev.dataTransfer!.dropEffect = ev.ctrlKey ? 'copy' : 'move';
    if (fxDrag.id !== e.id || ev.ctrlKey) row.classList.add('drop-' + half(ev));
  });
  row.addEventListener('drop', (ev) => {
    if (!fxDrag) return;
    ev.preventDefault(); ev.stopPropagation(); clearDrop(); const d = fxDrag; fxDrag = null; if (!L.mask) return;
    const copy = ev.ctrlKey; if (d.id === e.id && !copy) return;
    const a = L.mask.effects; let to = a.findIndex((x) => x.id === e.id);
    // above in the list = later in the effects
    if (half(ev) === 'above') to += 1;
    if (d.layer === L.id && !copy) { const from = a.findIndex((x) => x.id === d.id); if (from < to) to -= 1; C.moveEffectTo(L, d.id, to); C.select(L, 'mask', d.id); return; }
    const S0L = findLayer(d.layer)?.L; if (S0L) C.moveEffectToLayer(S0L, d.id, L, to, copy);
  });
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
