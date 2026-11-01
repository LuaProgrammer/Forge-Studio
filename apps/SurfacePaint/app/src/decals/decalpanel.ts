// Properties for the decal tool: the decals on this layer, what they show (an image or text), how they are
// placed (planar, wrap, 2D) and which channels they paint. Without a selected decal it edits what the
// next decal starts as.
import * as THREE from 'three';
import { S, S0, activeLayer, PaintLayer } from '../core/state';
import { M } from '../core/model';
import { decalMaps } from './decals';
import { moveDecalTo } from './decals';
import { allLayers } from '../core/state';
import { DEC, DEC0, Decal, DecalSrc, DecalTile, TextStyle, defaultText, currentDecalHome, selectDecal, decalEdit, commitDecalEdit, deleteDecal, toggleDecalVisible, decalPicture, decalAspect, tileOf, angleOf, setAngle } from './decals';
import { bakePaths } from '../paths/paths';
import { BASE_FONTS, FONTS, loadFontList, ensureFont } from '../core/fonts';
import { library } from '../io/library';
import { api } from '../io/api';
import { bus, h, esc } from '../util';
import { slider, colorRow, toggleRow, seg, section, iconBtn, btn, note, sub, selectRow, helpTip, showMenuBeside } from '../ui/widgets';
import { icon } from '../ui/icons';
import * as C from '../ui/commands';
import { chanControl, alphaGrid, channelTargets, pickAnyImage, droppedImage, type ChannelImage } from '../ui/properties';
import { CH_DOT, CH_LABEL, type Ch } from '../core/state';
import { ASSET_MIME } from '../layers/layerspanel';

const pct = (v: number) => Math.round(v * 100) + '%';
const diag = () => { const bb = M.model?.bbox; return bb ? bb.getSize(new THREE.Vector3()).length() : 1; };

/** Change the selected decal (one undo step per burst of edits) or the settings for the next one. */
function edit(label: string, fn: (d: Decal | null) => void, rerender = false, again?: () => void) {
  const d = DEC.sel;
  if (d) decalEdit(d, label);
  fn(d);
  if (d) { const L = activeLayer(); void L; }
  bus.emit('decal-moved');
  if (rerender) again?.();
}
const srcOf = (): DecalSrc => (DEC.sel ? DEC.sel.src : DEC.def.src);

function fontSelect(st: TextStyle, onPick: (f: string) => void) {
  const sel = h('select.sel', { 'aria-label': 'Font' }) as HTMLSelectElement;
  const fill = () => {
    sel.innerHTML = '';
    const g1 = h('optgroup', { label: 'Built in' }, ...BASE_FONTS.map((f) => h('option', { value: f, text: f, style: { fontFamily: `"${f}"` } })));
    sel.appendChild(g1);
    if (FONTS.families.length) sel.appendChild(h('optgroup', { label: `On this PC (${FONTS.families.length})` }, ...FONTS.families.map((f) => h('option', { value: f, text: f }))));
    if (![...BASE_FONTS, ...FONTS.families].includes(st.font)) sel.appendChild(h('option', { value: st.font, text: st.font }));
    sel.value = st.font;
  };
  fill(); if (!FONTS.loaded) loadFontList().then(fill);
  sel.addEventListener('change', () => { ensureFont(sel.value).catch(() => {}); onPick(sel.value); });
  return h('div.sl.select', {}, h('label.sl-lab', { text: 'Font' }), sel);
}
/** The text controls, shared by text decals and text on a path. */
export function textControls(st: TextStyle, change: (label: string, fn: () => void) => void, path = false) {
  const ST0 = path ? S0.path.textStyle : defaultText();
  const ta = h('textarea.txt.decal-text', { rows: path ? 1 : 2, 'aria-label': 'Text', spellcheck: 'false' }) as HTMLTextAreaElement;
  ta.value = st.text; ta.style.fontFamily = `"${st.font}", sans-serif`;
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  ta.addEventListener('input', () => change('text', () => { st.text = path ? ta.value.replace(/\n/g, ' ') : ta.value; }));
  return [
    ta,
    fontSelect(st, (f) => change('font', () => { st.font = f; ta.style.fontFamily = `"${f}", sans-serif`; })),
    h('div.row', {},
      h('button.btn.small' + (st.bold ? '.on' : ''), { type: 'button', 'aria-pressed': String(st.bold), html: '<b>B</b>', title: 'Bold', onclick: (e: MouseEvent) => { change('bold', () => { st.bold = !st.bold; }); (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(st.bold)); } }),
      h('button.btn.small' + (st.italic ? '.on' : ''), { type: 'button', 'aria-pressed': String(st.italic), html: '<i>I</i>', title: 'Italic', onclick: (e: MouseEvent) => { change('italic', () => { st.italic = !st.italic; }); (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(st.italic)); } }),
      path ? null : seg([{ v: 'left', l: '', icon: 'alignL', title: 'Left' }, { v: 'center', l: '', icon: 'alignC', title: 'Centre' }, { v: 'right', l: '', icon: 'alignR', title: 'Right' }], () => st.align, (v) => change('align', () => { st.align = v; }))),
    path ? null : colorRow('Colour', () => st.color, (v) => change('text colour', () => { st.color = v; }), { def: ST0.color }),
    slider({ label: 'Outline', min: 0, max: 1, def: ST0.outline, get: () => st.outline, set: (v) => change('outline', () => { st.outline = v; }), fmt: pct }),
    st.outline > 0 || !path ? colorRow('Outline colour', () => st.outlineColor, (v) => change('outline colour', () => { st.outlineColor = v; }), { def: ST0.outlineColor }) : null,
    slider({ label: 'Letter spacing', min: -2, max: 6, step: 0.05, def: ST0.spacing, get: () => st.spacing, set: (v) => change('letter spacing', () => { st.spacing = v; }) }),
    path ? null : slider({ label: 'Line height', min: 0.6, max: 2.5, def: ST0.lineHeight, get: () => st.lineHeight, set: (v) => change('line height', () => { st.lineHeight = v; }) }),
    path ? null : slider({ label: 'Bend (arc)', min: -360, max: 360, step: 1, def: ST0.arc, get: () => st.arc, set: (v) => change('bend', () => { st.arc = v; }), fmt: (v) => (v ? v + '°' : 'straight'), title: 'Curves one line of text along a circle; positive bows up' }),
  ];
}

/** Where a decal can move: a new layer of its own, or any other paint layer of this texture set. */
function moveMenu(x: Decal) {
  const here = currentDecalHome()?.L;
  return [{ label: 'New layer of its own', icon: 'plus', run: () => moveDecalTo(x, null) }, { sep: true },
    ...allLayers().filter((L) => L.type === 'paint' && L !== here).map((L) => ({ label: L.name, icon: 'paintLayer', run: () => moveDecalTo(x, L) }))];
}
export function decalSections(rerender: () => void): HTMLElement[] {
  const out: HTMLElement[] = [];
  const home = currentDecalHome(); const inMask = !!home?.e; const P = home;
  const d = DEC.sel; const list = home ? home.list : [];
  void activeLayer;
  // ---- the list
  out.push(section('Decals', [
    inMask ? note('In the mask: text and images here stay editable, like on a paint layer. They paint the grey set below (white shows the layer, black hides it).', 'dim') : null,
    note(P ? 'Click the model to place a decal, or the 2D view for one placed in UV space. Drag inside its frame to move it, a corner to scale (Shift stretches freely, Alt scales from the centre), a side handle to stretch one way, and just outside a corner to rotate (Shift snaps to 15°). Clicking off a selected decal lets go of it; the next click places a new one. Hand and Zoom in the view header (or holding Space) move the view without touching it. It stays editable until you bake it.' : 'Decals live on paint layers and in masks. Each new decal gets a layer of its own, named after it. To put text or a picture into a mask instead, click the layer’s mask first.', 'dim'),
    list.length ? h('div.pathlist', {}, ...list.map((x) => h('div.path-it' + (x === d ? '.on' : ''), { onclick: () => selectDecal(x === d ? null : x) },
      h('button.eye', { type: 'button', title: x.visible ? 'Hide' : 'Show', html: icon(x.visible ? 'eye' : 'eyeOff', 13), onclick: (e: MouseEvent) => { e.stopPropagation(); toggleDecalVisible(x); } }),
      h('span.decal-ic', { html: icon(x.src.kind === 'text' ? 'text' : 'decal', 13) }),
      h('span.path-n', { text: x.name }), h('span.dim', { text: x.proj === 'uv' ? '2D' : x.proj === 'wrap' ? 'wrap' : 'planar' }),
      inMask ? null : h('button.ib.mini', { type: 'button', title: 'Move to another layer', 'aria-haspopup': 'menu', html: icon('paintLayer', 13), onclick: (e: MouseEvent) => { e.stopPropagation(); showMenuBeside(moveMenu(x), e.currentTarget as HTMLElement); } }),
      h('button.ib.mini', { type: 'button', title: inMask ? 'Bake this decal into the mask' : 'Bake this decal into the layer', html: icon('bake', 13), onclick: (e: MouseEvent) => { e.stopPropagation(); C.bakeDecals([x]); } }),
      h('button.ib.mini', { type: 'button', title: 'Delete decal', html: icon('trash', 13), onclick: (e: MouseEvent) => { e.stopPropagation(); deleteDecal(x); } })))) : null,
    list.length && P ? h('div.row', {}, btn(inMask ? 'Bake all into the mask' : 'Bake all decals into the layer', () => C.bakeDecals([...list]), 'small'), d ? btn('Done', () => selectDecal(null), 'small ghost') : null) : null,
    d ? null : note('Nothing selected: the settings below are for the next decal.', 'dim'),
  ], { id: 'decals' }));

  // ---- source
  const src = srcOf();
  const setKind = (k: 'image' | 'text') => edit('decal source', (x) => {
    const s = x ? x.src : DEC.def.src; s.kind = k; if (k === 'text' && !s.text) s.text = defaultText();
    if (x) x.name = k === 'text' ? (s.text!.text.split('\n')[0] || 'Text').slice(0, 24) : s.name || 'Decal';
  }, true, rerender);
  const kids: (HTMLElement | null)[] = [seg([{ v: 'image', l: 'Image', icon: 'decal' }, { v: 'text', l: 'Text', icon: 'text' }], () => src.kind, setKind)];
  if (src.kind === 'image') {
    kids.push(h('div.slot' + (src.url ? '' : '.empty'), {}, h('span.slot-thumb.checker', {}, src.url ? h('img', { src: src.url, alt: '' }) : ''),
      h('div.slot-text', {}, h('div.slot-name', { text: src.name || 'No image yet' }), h('div.slot-sub', { text: src.url ? (decalPicture(d || ({ src } as any)) ? 'Ready' : 'Loading…') : 'Pick one below or import your own' }))));
    kids.push(alphaGrid((id) => { const im = [...(library.index?.decals || []), ...(library.index?.alphas || [])].find((x) => x.id === id); if (im) C.setDecalImage({ url: api.libUrl(im.path), rel: im.path, name: im.name, useAlpha: im.id.startsWith('decal') }); }, null));
    kids.push(h('div.row', {}, btn('Import image…', () => C.importDecalImage(), 'small')),
      toggleRow('Use the image’s colours', () => (d ? d.useImageColor : DEC.def.useImageColor), (v) => edit('decal colours', (x) => { if (x) x.useImageColor = v; else DEC.def.useImageColor = v; }, true, rerender), 'Off: the image only shapes the decal and the colour comes from the material below'),
      d ? toggleRow('Shaped by the picture', () => !d.fullShape, (v) => edit('decal shape', (x) => { if (x) x.fullShape = !v; }, true, rerender), 'Off: the decal fills its whole box (for a height, normal or roughness picture that should cover the area, not follow its outline)') : null,
      toggleRow('Shape from the alpha channel', () => src.useAlpha !== false, (v) => edit('decal alpha', (x) => { (x ? x.src : DEC.def.src).useAlpha = v; }), 'Off: brightness shapes it (for black and white images)'));
  } else {
    const st = src.text || (src.text = defaultText());
    kids.push(...textControls(st, (label, fn) => edit(label, (x) => { fn(); if (x && label === 'text') x.name = (st.text.split('\n')[0] || 'Text').slice(0, 24); })));
  }
  out.push(section('Source', kids, { id: 'decal-src' }));

  // ---- placement
  const proj = d ? d.proj : DEC.def.proj;
  const pk: (HTMLElement | null)[] = [seg([{ v: 'planar', l: 'Planar', icon: 'projPlanar' }, { v: 'wrap', l: 'Wrap', icon: 'projWrap' }, { v: 'uv', l: '2D (UV)', icon: 'proj2D' }], () => proj, (v) => C.setDecalProj(v), 'Projection'),
    note(proj === 'planar' ? 'Planar: projected straight along the surface, like a stencil.' : proj === 'wrap' ? 'Wrap: follows the surface like a sticker, around curves and corners.' : '2D: placed in the UV square. Move it in the 2D view.', 'dim')];
  if (d) {
    if (d.proj === 'uv') pk.push(
      slider({ label: 'U', min: -0.5, max: 1.5, step: 0.001, def: 0.5, get: () => d.uv.u, set: (v) => edit('move decal', (x) => { x!.uv.u = v; }) }),
      slider({ label: 'V', min: -0.5, max: 1.5, step: 0.001, def: 0.5, get: () => d.uv.v, set: (v) => edit('move decal', (x) => { x!.uv.v = v; }) }),
      slider({ label: 'Width', min: 0.005, max: 2, step: 0.001, def: DEC0.size * 1.2, get: () => d.uv.w, set: (v) => edit('scale decal', (x) => { x!.uv.w = v; }) }),
      d.keepAspect ? null : slider({ label: 'Height', min: 0.005, max: 2, step: 0.001, def: () => d.uv.w, get: () => d.uv.h, set: (v) => edit('scale decal', (x) => { x!.uv.h = v; }) }),
      slider({ label: 'Rotation', min: -180, max: 180, step: 0.5, def: 0, get: () => d.uv.a, set: (v) => edit('rotate decal', (x) => { x!.uv.a = v; }), fmt: (v) => v + '°' }));
    else pk.push(
      slider({ label: 'Size', min: 0.005, max: 1.5, step: 0.001, def: DEC0.size, get: () => d.w / diag(), set: (v) => edit('scale decal', (x) => { x!.w = v * diag(); }), fmt: pct, title: 'Width as a share of the model size' }),
      d.keepAspect ? null : slider({ label: 'Height', min: 0.005, max: 1.5, step: 0.001, def: () => d.w / diag(), get: () => d.h / diag(), set: (v) => edit('scale decal', (x) => { x!.h = v * diag(); }), fmt: pct }),
      slider({ label: 'Rotation', min: -180, max: 180, step: 0.5, def: 0, get: () => angleOf(d), set: (v) => edit('rotate decal', (x) => setAngle(x!, v)), fmt: (v) => v.toFixed(1) + '°' }));
  } else pk.push(slider({ label: 'Size', min: 0.01, max: 1, step: 0.005, def: DEC0.size, get: () => DEC.def.size, set: (v) => (DEC.def.size = v), fmt: pct, title: 'Width of new decals as a share of the model size' }));
  const D: any = d || DEC.def;
  pk.push(
    toggleRow('Keep proportions', () => D.keepAspect, (v) => edit('decal proportions', (x) => { if (x) { if (!v) { const a = decalAspect(x, decalPicture(x)?.aspect ?? 1); x.h = x.w / a; x.uv.h = x.uv.w / a; } x.keepAspect = v; } else DEC.def.keepAspect = v; }, true, rerender)),
    toggleRow('Mirror', () => D.flipX, (v) => edit('mirror decal', (x) => { (x || DEC.def).flipX = v; })),
    slider({ label: 'Opacity', min: 0, max: 1, def: DEC0.opacity, get: () => D.opacity, set: (v) => edit('decal opacity', (x) => { (x || DEC.def).opacity = v; }), fmt: pct }),
    slider({ label: 'Hardness', min: 0, max: 1, def: 1, get: () => D.hard ?? 1, set: (v) => edit('decal hardness', (x) => { (x || DEC.def).hard = v; }), fmt: pct, title: '100%: sharp edges. Lower fades the decal out softly towards its edges' + (proj === 'planar' ? ' and the ends of its depth' : '') }),
  );
  if (proj === 'planar') pk.push(
    slider({ label: 'Depth', min: 0.02, max: 3, step: 0.01, def: DEC0.depth, get: () => D.depth, set: (v) => edit('decal depth', (x) => { (x || DEC.def).depth = v; }), fmt: (v) => v.toFixed(2) + '×', title: 'How far in and out of the surface it reaches, in decal sizes' }),
    toggleRow('Only the surface it sees first', () => D.occlude, (v) => edit('decal occlusion', (x) => { (x || DEC.def).occlude = v; }), 'Off: it also lands on surfaces hidden behind the first one'));
  out.push(section('Placement', pk, { id: 'decal-place' }));

  // ---- tiling: one picture repeated across the decal (grilles, rivet rows, patterns)
  const T = tileOf(D); const setT = (label: string, k: keyof DecalTile, v: any, re = false) => edit(label, (x) => { const o = x || DEC.def; o.tile = { ...tileOf(o), [k]: v } as DecalTile; }, re, re ? rerender : undefined);
  const tk: (HTMLElement | null)[] = [
    seg([{ v: 'once', l: 'Once', icon: 'tileOnce' }, { v: 'repeat', l: 'Repeat', icon: 'tileRepeat' }, { v: 'mirror', l: 'Mirror', icon: 'tileMirror' }], () => T.mode, (v) => setT('decal tiling', 'mode', v, true), 'Picture'),
  ];
  if (T.mode !== 'once') tk.push(
    slider({ label: 'Across', min: 1, max: 20, step: 1, def: 1, get: () => tileOf(D).x, set: (v) => setT('decal tiles', 'x', v), fmt: (v) => String(v), title: 'How many times the picture repeats from side to side (type more than 20 if you need)' }),
    slider({ label: 'Down', min: 1, max: 20, step: 1, def: 1, get: () => tileOf(D).y, set: (v) => setT('decal tiles', 'y', v), fmt: (v) => String(v), title: 'How many rows' }),
    slider({ label: 'Gap', min: 0, max: 0.9, def: 0, get: () => tileOf(D).gap, set: (v) => setT('decal gap', 'gap', v), fmt: pct, title: 'Space between the tiles, as a share of each tile' }),
    slider({ label: 'Row shift', min: 0, max: 1, def: 0, get: () => tileOf(D).stagger, set: (v) => setT('decal row shift', 'stagger', v), fmt: pct, title: '50% shifts every other row by half a tile, like bricks or a honeycomb grille' }),
    note('With proportions kept, the decal grows to fit the tiles, so each tile keeps the picture’s shape. Scale the frame to make the whole pattern bigger or smaller.', 'dim'));
  out.push(section('Tiling', tk, { id: 'decal-tile' }));

  // ---- material
  const mk: (HTMLElement | null)[] = [];
  if (inMask) {
    const get = () => (d ? d.mval ?? 1 : S.brush.maskValue);
    mk.push(seg([{ v: 1, l: 'White (show)', icon: 'maskWhite' }, { v: 0, l: 'Black (hide)', icon: 'maskBlack' }], () => (get() > 0.5 ? 1 : 0), (v) => edit('decal mask value', (x) => { if (x) x.mval = v; else { S.brush.maskValue = v; bus.emit('brush-material'); } }, true, rerender), 'Paints'),
      slider({ label: 'Grey', min: 0, max: 1, def: 1, get, set: (v) => edit('decal mask value', (x) => { if (x) x.mval = v; else S.brush.maskValue = v; }), fmt: pct }));
    out.push(section('Mask value', mk, { id: 'decal-mat' }));
    void esc; void sub; void selectRow; void iconBtn; void bakePaths;
    return out;
  }
  if (d) {
    const rows = (['color', 'rough', 'metal', 'height', 'emis'] as const).map((ch) => (ch === 'color' && d.useImageColor
      ? h('div.chan', {}, h('label.chan-on', {}, h('span.dim', { text: '' })), h('div.sl.mapped', {}, h('label.sl-lab', { text: 'Base color' }), h('span.mapchip', { html: icon('link', 12) + '<span>From the ' + (d.src.kind === 'text' ? 'text' : 'image') + '</span>' })))
      : chanControl(ch, tracked(d, (d.ch as any)[ch]), () => bus.emit('decal-moved'))));
    mk.push(channelTargets(() => d.ch as any, (fn) => edit('decal channels', (x) => { if (x) fn(x.ch as any); }, true, rerender)),
      note('Tick what the decal paints. Height makes it raised (or engraved below 0); <b>Normal</b> stamps only relief, so text and logos become normal-map detail.', 'dim'), ...rows);
    // a picture per channel, like a fill layer: drawn through the decal's placement, inside its shape
    mk.push(h('div.decal-maps-head', {}, sub(d.src.kind === 'text' ? 'Maps (text)' : 'Maps (image)'), helpTip(`Give any channel its own picture, the way fill layers do: a <b>normal map</b> for relief, a <b>height</b> map, a roughness or metal map…<br><br>Each map is drawn exactly where the decal sits (moved, turned, tiled with it). The decal's own picture still gives its <b>shape</b>; the map fills that shape. Click a slot to pick an image (the Library, any material's maps, or a file from your PC), or drop one on it.<br><br>Height: white raises by the Height value above, black stays flat. <b>Opacity</b> cuts the decal: white shows, black hides (trim a square picture to its sign).<br><br>Image and text decals keep their own maps: switching a decal between Image and Text keeps both sets. Baking keeps decals with a normal map live, since a paint layer stores no normal pixels.`, 'Decal maps')),
      ...DECAL_MAPS.map((ch) => decalMapSlot(d, ch, rerender)));
  } else mk.push(note('New decals take the brush material (Paint tool › Material) for the channels they paint.', 'dim'));
  out.push(section('Material', mk, { id: 'decal-mat' }));
  void esc; void sub; void selectRow; void iconBtn;
  return out;
}

const DECAL_MAPS: Ch[] = ['color', 'height', 'rough', 'metal', 'normal', 'emis', 'opacity'];
/** One channel's map slot on a decal: click to pick any image, drop one on it, × to remove it. */
function decalMapSlot(d: Decal, ch: Ch, rerender: () => void) {
  // image and text decals each keep their own maps
  const m = decalMaps(d)?.[ch];
  const setMap = (img: ChannelImage | null) => edit(img ? 'decal map' : 'remove decal map', (x) => {
    if (!x) return;
    const kind = x.src.kind; const by = (x.mapsBy ||= {});
    if (img) {
      (by[kind] ||= {})[ch] = { url: img.url, rel: img.rel, name: img.name, embedKey: img.embedKey, flipG: img.flipG };
      // the opacity map cuts the shape; the others paint their channel, so it is switched on
      const cv = ch === 'opacity' ? null : (x.ch as any)[ch];
      if (cv) { cv.on = true; if (ch === 'height' && Math.abs(cv.v - 0.5) < 0.05) cv.v = 0.8; } // flat height would show nothing
    } else if (by[kind]) { delete by[kind]![ch]; if (!Object.keys(by[kind]!).length) delete by[kind]; if (!by.image && !by.text) x.mapsBy = undefined; }
  }, true, rerender);
  const sub = m ? m.name : ch === 'color' ? (d.useImageColor && d.src.kind === 'image' ? 'From the decal’s picture' : d.src.kind === 'text' ? 'The text colour' : 'The colour above') + ' · drop an image'
    : ch === 'normal' ? 'None · drop a normal map' : ch === 'opacity' ? 'None · white shows, black cuts away' : 'The value above · drop an image';
  const clear = m ? h('button.ib.mini', { type: 'button', title: 'Remove this map', html: icon('close', 11) }) : null;
  clear?.addEventListener('click', (e) => { e.stopPropagation(); setMap(null); });
  const slot = h('div.slot.chslot' + (m ? '.mapped' : '.nothumb'), { role: 'button', tabindex: 0, title: `${CH_LABEL[ch]} map: click to pick an image, or drop one here` },
    h('span.chdot', { style: { background: CH_DOT[ch] } }), m ? h('span.slot-thumb', {}, h('img', { src: m.url, alt: '' })) : '',
    h('div.slot-text', {}, h('div.slot-name', { text: CH_LABEL[ch] }), h('div.slot-sub', { text: sub })), clear || '');
  const pick = () => pickAnyImage(slot, ch, (img) => setMap(img));
  slot.addEventListener('click', pick);
  slot.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  slot.addEventListener('dragover', (e) => { const t = e.dataTransfer?.types || []; if (t.includes(ASSET_MIME) || t.includes('Files')) { e.preventDefault(); e.stopPropagation(); slot.classList.add('drop'); } });
  slot.addEventListener('dragleave', () => slot.classList.remove('drop'));
  slot.addEventListener('drop', (e) => { slot.classList.remove('drop'); e.preventDefault(); e.stopPropagation(); const img = droppedImage(e, ch); if (img) setMap(img); });
  return slot;
}
/** A channel value whose setters record the decal's state first (so undo gets the value from before). */
function tracked(d: Decal, real: { on: boolean; v: any }) {
  return { get on() { return real.on; }, set on(x: boolean) { decalEdit(d, 'decal material'); real.on = x; }, get v() { return real.v; }, set v(x: any) { decalEdit(d, 'decal material'); real.v = x; } };
}
export { commitDecalEdit };
