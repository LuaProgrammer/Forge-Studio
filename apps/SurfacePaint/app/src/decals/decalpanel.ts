// Properties for the decal tool: the decals on this layer, what they show (an image or text), how they are
// placed (planar, wrap, 2D) and which channels they paint. Without a selected decal it edits what the
// next decal starts as.
import { svgColors } from './svgdecal';
import { EMBROIDER0, EMBROIDER_PRESETS, STICKER0, STICKER_PRESETS, embroiderOf, stickerOf, threadColors, type DecalFx, type EmbroiderFx, type StickerFx } from './decalfx';
import { mirrorPlane, plainPicture, shapeOf } from './decals';
import * as THREE from 'three';
import { S, S0, activeLayer, PaintLayer } from '../core/state';
import { M } from '../core/model';
import { decalMaps } from './decals';
import { moveDecalTo } from './decals';
import { allLayers } from '../core/state';
import { decalChans, DECAL_CH, DECAL_STYLES, type ChanSrc, type DecalChan } from './decals';
import { isDecalLayer } from './decals';
import { DEC, DEC0, Decal, DecalSrc, DecalTile, TextStyle, defaultText, currentDecalHome, selectDecal, decalEdit, commitDecalEdit, deleteDecal, toggleDecalVisible, decalPicture, decalAspect, tileOf, decalSize, decalHomeOf, rotationOf, setRotation } from './decals';
import { resetDecalTransform } from './decalgizmo';
import { bakePaths } from '../paths/paths';
import { ensureFont, cssFamily } from '../core/fonts';
import { fontField } from '../ui/fontfield';
import { library } from '../io/library';
import { api } from '../io/api';
import { bus, h, esc } from '../util';
import { peekPlane } from '../painting/symmetry';
import { flipRow, numRow, spaceTag, slider, colorRow, toggleRow, seg, section, iconBtn, btn, note, sub, selectRow, helpTip, showMenuBeside } from '../ui/widgets';
import { icon } from '../ui/icons';
import * as C from '../ui/commands';
import { chanControl, pictureSlot, alphaGrid, channelTargets, pickAnyImage, droppedImage, type ChannelImage } from '../ui/properties';
import { CH_DOT, CH_LABEL, type Ch } from '../core/state';
import { ASSET_MIME } from '../layers/layerspanel';
import { RichText } from '@forge/controls/richtext';
import { markAll } from '../core/core';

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

/** The text controls, shared by text decals and text on a path (text decals get the rich text box). */
export function textControls(st: TextStyle, change: (label: string, fn: () => void) => void, path = false) {
  const ST0 = path ? S0.path.textStyle : defaultText();
  const rich = path ? null : new RichText({
    get: () => ({ text: st.text, runs: st.runs }),
    set: (v, final, what) => {
      if (final && what === 'text') return;   // leaving the box: every letter was written as it was typed
      change(what === 'color' ? 'text color' : what === 'under' ? 'underline' : what, () => { st.text = v.text; st.runs = v.runs; });
    },
    base: () => ({ weight: st.bold ? 700 : 400, italic: st.italic, color: st.color }),
    setWhole: (k, v) => change(k, () => { st[k] = v; }),
    font: () => `${cssFamily(st.font)}, sans-serif`, spell: false, placeholder: 'Type here',
  });
  const ta = h('textarea.txt.decal-text', { rows: 1, 'aria-label': 'Text', spellcheck: 'false' }) as HTMLTextAreaElement;
  ta.value = st.text; ta.style.fontFamily = `${cssFamily(st.font)}, sans-serif`;
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  ta.addEventListener('input', () => change('text', () => { st.text = ta.value.replace(/\n/g, ' '); }));
  const pressed = (b: boolean) => String(b);
  // the color shows the selected letters' color (the first of them), else the first letter's
  const colorEl = path ? null : colorRow('Color', () => ((rich?.colorNow() ?? st.color)), (v) => { if (!rich?.applyColor(v)) { change('text color', () => { st.color = v; }); rich?.clearColors(); } }, { def: ST0.color, title: 'Select some letters in the box to color only them; with nothing selected the whole text changes' });
  if (rich && colorEl) rich.onSel(() => colorEl.update?.());
  return [
    rich ? rich.el : ta,
    fontField(() => st.font, (f) => { ensureFont(f).catch(() => {}); change('font', () => { st.font = f; ta.style.fontFamily = `${cssFamily(f)}, sans-serif`; }); rich?.refresh(); }),
    h('div.row', {},
      ...(rich ? rich.tools : [
        h('button.btn.small' + (st.bold ? '.on' : ''), { type: 'button', 'aria-pressed': pressed(st.bold), html: '<b>B</b>', title: 'Bold', onclick: (e: MouseEvent) => { change('bold', () => { st.bold = !st.bold; }); (e.currentTarget as HTMLElement).setAttribute('aria-pressed', pressed(st.bold)); } }),
        h('button.btn.small' + (st.italic ? '.on' : ''), { type: 'button', 'aria-pressed': pressed(st.italic), html: '<i>I</i>', title: 'Italic', onclick: (e: MouseEvent) => { change('italic', () => { st.italic = !st.italic; }); (e.currentTarget as HTMLElement).setAttribute('aria-pressed', pressed(st.italic)); } })]),
      path ? null : seg([{ v: 'left', l: '', icon: 'alignL', title: 'Left' }, { v: 'center', l: '', icon: 'alignC', title: 'Center' }, { v: 'right', l: '', icon: 'alignR', title: 'Right' }], () => st.align, (v) => change('align', () => { st.align = v; }))),
    colorEl,
    slider({ label: 'Outline', min: 0, max: 1, def: ST0.outline, get: () => st.outline, set: (v) => change('outline', () => { st.outline = v; }), fmt: pct }),
    st.outline > 0 || !path ? colorRow('Outline color', () => st.outlineColor, (v) => change('outline color', () => { st.outlineColor = v; }), { def: ST0.outlineColor }) : null,
    slider({ label: 'Letter spacing', min: -2, max: 6, step: 0.05, def: ST0.spacing, get: () => st.spacing, set: (v) => change('letter spacing', () => { st.spacing = v; }) }),
    path ? null : slider({ label: 'Line height', min: 0.6, max: 2.5, def: ST0.lineHeight, get: () => st.lineHeight, set: (v) => change('line height', () => { st.lineHeight = v; }) }),
    path ? null : slider({ label: 'Bend (arc)', min: -360, max: 360, step: 1, def: ST0.arc, get: () => st.arc, set: (v) => change('bend', () => { st.arc = v; }), fmt: (v) => (v ? v + '°' : 'straight'), title: 'Curves one line of text along a circle; positive bows up' }),
    ...textEffects(st, change),
  ];
}
/** Gradient fill, drop shadow and glow (each with an on switch, its settings shown while on). */
function textEffects(st: TextStyle, change: (label: string, fn: () => void) => void): HTMLElement[] {
  const box = h('div.txfx');
  const draw = () => {
    const g = st.grad, sh = st.shadow, gl = st.glow;
    box.replaceChildren(
      sub('Effects'),
      toggleRow('Gradient fill', () => !!g?.on, (v) => { change('gradient fill', () => { st.grad = { ...(st.grad || { from: '#ffffff', to: '#7a7a7a', angle: 0 }), on: v } as any; }); draw(); }, 'Letters without a color of their own fade between two colors'),
      ...(g?.on ? [
        colorRow('From', () => g.from, (v) => change('gradient', () => { g.from = v; })), colorRow('To', () => g.to, (v) => change('gradient', () => { g.to = v; })),
        slider({ label: 'Gradient angle', min: -180, max: 180, step: 1, def: 0, get: () => g.angle, set: (v) => change('gradient', () => { g.angle = v; }), fmt: (v) => Math.round(v) + '°' })] : []),
      toggleRow('Drop shadow', () => !!sh?.on, (v) => { change('shadow', () => { st.shadow = { ...(st.shadow || { color: '#000000', dist: 0.25, angle: 45, blur: 0.15, opacity: 0.75 }), on: v } as any; }); draw(); }),
      ...(sh?.on ? [
        colorRow('Shadow color', () => sh.color, (v) => change('shadow', () => { sh.color = v; })),
        slider({ label: 'Distance', min: 0, max: 1, def: 0.25, get: () => sh.dist, set: (v) => change('shadow', () => { sh.dist = v; }), fmt: pct }),
        slider({ label: 'Shadow angle', min: -180, max: 180, step: 1, def: 45, get: () => sh.angle, set: (v) => change('shadow', () => { sh.angle = v; }), fmt: (v) => Math.round(v) + '°' }),
        slider({ label: 'Softness', min: 0, max: 1, def: 0.15, get: () => sh.blur, set: (v) => change('shadow', () => { sh.blur = v; }), fmt: pct }),
        slider({ label: 'Shadow opacity', min: 0, max: 1, def: 0.75, get: () => sh.opacity, set: (v) => change('shadow', () => { sh.opacity = v; }), fmt: pct })] : []),
      toggleRow('Glow', () => !!gl?.on, (v) => { change('glow', () => { st.glow = { ...(st.glow || { color: '#ffd84a', size: 0.3, strength: 0.6 }), on: v } as any; }); draw(); }),
      ...(gl?.on ? [
        colorRow('Glow color', () => gl.color, (v) => change('glow', () => { gl.color = v; })),
        slider({ label: 'Glow size', min: 0, max: 1, def: 0.3, get: () => gl.size, set: (v) => change('glow', () => { gl.size = v; }), fmt: pct }),
        slider({ label: 'Glow strength', min: 0.1, max: 1, def: 0.6, get: () => gl.strength, set: (v) => change('glow', () => { gl.strength = v; }), fmt: pct })] : []),
    );
  };
  draw(); return [box];
}
/** Where a decal can move: a new layer of its own, or any other paint layer of this texture set. */
function moveMenu(x: Decal) {
  const here = currentDecalHome()?.L;
  return [{ label: 'New layer of its own', icon: 'plus', run: () => moveDecalTo(x, null) }, { sep: true },
    ...allLayers().filter((L) => L.type === 'paint' && L !== here).map((L) => ({ label: L.name, icon: 'paintLayer', run: () => moveDecalTo(x, L) }))];
}
/** Keep proportions on or off: the height is kept as it looks when they are let go. */
const keepProportions = (rerender: () => void) => (v: boolean) => edit('decal proportions', (x) => { if (x) { if (!v) { const a = decalAspect(x, decalPicture(x)?.aspect ?? 1); x.h = x.w / a; x.uv.h = x.uv.w / a; } x.keepAspect = v; } else DEC.def.keepAspect = v; }, true, rerender);
/** Mirror across 3D axis: the decal also paints its reflection on the other side of the model; it stays where it is itself.
 *  Pointing at an axis shows that mirror plane on the model before anything changes. */
function mirrorRow(d: Decal, rerender: () => void): HTMLElement {
  const mir = () => (d as any).mir as { axis: number; plane: number } | undefined;
  const t = (a: string) => `Also paints a copy on the other side of the model, across ${a}. This decal stays where it is`;
  const el = seg([{ v: -1, l: 'Off', title: 'No copy on the other side of the model' }, { v: 0, l: 'X', title: t('X') }, { v: 1, l: 'Y', title: t('Y') }, { v: 2, l: 'Z', title: t('Z') }], () => mir()?.axis ?? -1,
    (v) => edit(v < 0 ? 'remove decal mirror' : 'mirror decal', (x) => { if (!x) return; if (v < 0) delete (x as any).mir; else (x as any).mir = { axis: v, plane: mirrorPlane(v) }; }, true, rerender), 'Mirror across 3D axis');
  el.classList.add('mir3d');
  el.querySelectorAll('button').forEach((b, i) => { if (i) { b.addEventListener('pointerenter', () => peekPlane(i - 1)); b.addEventListener('pointerleave', () => peekPlane(null)); } });
  return el;
}
export function decalSections(rerender: () => void): HTMLElement[] {
  const out: HTMLElement[] = [];
  const home = currentDecalHome(); const inMask = !!home?.e; const P = home;
  const d = DEC.sel; const list = home ? home.list : [];
  void activeLayer;
  // ---- the list
  // a slim list (each decal has its own layer, so the Layers panel is the main list): name, and a menu for the rest
  const howTo = P ? 'Click the model to place a decal (or the 2D view for one in UV space). Drag inside its frame to move it, a corner to scale (Shift: free, Alt: from the center), a side to stretch, just outside a corner to rotate (Shift: 15° steps). Double-click text to type in place. Click off it to let go; the next click places a new one. Space or Hand / Zoom moves the view. It stays editable until you bake it.'
    : 'Each new decal gets a layer of its own, named after it. To put text or a picture into a mask instead, click the layer’s mask first.';
  out.push(section('Decals', [
    h('div.decal-maps-head', {}, h('span.dim.decal-hint', { text: inMask ? 'In the mask: they paint the gray below.' : d ? '' : 'Nothing selected: settings for the next decal.' }), helpTip(howTo + (inMask ? '<br><br>In a mask, text and images stay editable and paint the gray set below (white shows the layer, black hides it).' : ''), 'Decals')),
    list.length ? h('div.pathlist.slim', {}, ...list.map((x) => {
      const more = h('button.ib.mini', { type: 'button', title: 'Move, bake or delete', 'aria-haspopup': 'menu', html: icon('menu', 13) });
      more.addEventListener('click', (e) => { e.stopPropagation(); showMenuBeside([
        ...(inMask ? [] : [{ label: 'Move to layer', icon: 'paintLayer', sub: () => moveMenu(x) }]),
        { label: inMask ? 'Bake into the mask' : 'Bake into the layer', icon: 'bake', run: () => C.bakeDecals([x]) },
        { label: 'Copy for VectorForge or MotionForge', icon: 'copy', key: 'Ctrl C', run: () => void C.copyDecal(x) },
        { sep: true }, { label: 'Delete', icon: 'trash', run: () => deleteDecal(x) }], more); });
      return h('div.path-it' + (x === d ? '.on' : ''), { onclick: () => selectDecal(x === d ? null : x) },
        h('button.eye', { type: 'button', title: x.visible ? 'Hide' : 'Show', html: icon(x.visible ? 'eye' : 'eyeOff', 13), onclick: (e: MouseEvent) => { e.stopPropagation(); toggleDecalVisible(x); } }),
        h('span.decal-ic', { html: icon(x.src.kind === 'text' ? 'text' : 'decal', 13) }),
        h('span.path-n', { text: x.name }), h('span.dim', { text: x.proj === 'uv' ? '2D' : x.proj === 'wrap' ? 'wrap' : 'planar' }), more);
    })) : null,
    list.length > 1 && P ? h('div.row', {}, btn(inMask ? 'Bake all into the mask' : 'Bake all', () => C.bakeDecals([...list]), 'small ghost'), d ? btn('Done', () => selectDecal(null), 'small ghost') : null) : d ? h('div.row', {}, btn('Done', () => selectDecal(null), 'small ghost')) : null,
  ], { id: 'decals' }));

  // ---- source
  const src = srcOf();
  const setKind = (k: 'image' | 'text') => edit('decal source', (x) => {
    const s = x ? x.src : DEC.def.src; s.kind = k; if (k === 'text' && !s.text) s.text = defaultText();
    if (x) x.name = k === 'text' ? (s.text!.text.split('\n')[0] || 'Text').slice(0, 24) : s.name || 'Decal';
  }, true, rerender);
  const kids: (HTMLElement | null)[] = [seg([{ v: 'image', l: 'Image', icon: 'decal' }, { v: 'text', l: 'Text', icon: 'text' }], () => src.kind, setKind)];
  if (src.kind === 'image') {
    kids.push(pictureSlot({ url: src.url, name: src.name, empty: 'No image yet', sub: src.url ? (decalPicture(d || ({ src } as any)) ? 'Ready · click to change' : 'Loading…') : 'Click to pick one from the Library, or import your own',
      onPick: (id) => { const im = [...(library.index?.decals || []), ...(library.index?.alphas || [])].find((x) => x.id === id); if (im) C.setDecalImage({ url: api.libUrl(im.path), rel: im.path, name: im.name, useAlpha: im.id.startsWith('decal') }, C.decalKit(im)); },
      onClear: () => edit('decal image', (x) => { const sr = x ? x.src : DEC.def.src; sr.url = undefined; sr.rel = undefined; sr.name = undefined; sr.svg = undefined; }, true, rerender) }));
    kids.push(h('div.row', {}, btn('Import image…', () => C.importDecalImage(), 'small'), btn('Import drawing…', () => { void C.importSvgDecal(); }, 'small ghost', 'A VectorForge drawing or an SVG: drawn crisp at 4096 px, its colors swappable. Objects copied in VectorForge or MotionForge can be pasted too (Ctrl+V)')));
  } else {
    const st = src.text || (src.text = defaultText());
    kids.push(...textControls(st, (label, fn) => edit(label, (x) => { fn(); if (x && label === 'text') x.name = (st.text.split('\n')[0] || 'Text').slice(0, 24); })));
  }
  // ---- Texture / UV: the picture itself, inside its frame. Nothing here moves the decal on the model.
  const proj = d ? d.proj : DEC.def.proj, D: any = d || DEC.def;
  const T = tileOf(D); const setT = (label: string, k: keyof DecalTile, v: any, re = false) => edit(label, (x) => { const o = x || DEC.def; o.tile = { ...tileOf(o), [k]: v } as DecalTile; }, re, re ? rerender : undefined);
  const tile = (label: string, k: 'x' | 'y', title: string) => slider({ label, min: 1, max: 20, step: 1, def: 1, get: () => tileOf(D)[k], set: (v) => setT('decal tiles', k, v), fmt: (v) => String(v), title });
  kids.push(flipRow((a) => !!(a === 'u' ? D.flipX : D.flipY), (a, v) => edit(a === 'u' ? 'flip decal' : 'flip decal upside down', (x) => { const o = x || DEC.def; if (a === 'u') o.flipX = v; else o.flipY = v; })));
  if (d && d.proj === 'uv') kids.push(
    slider({ label: 'Offset U', min: -0.5, max: 1.5, step: 0.001, def: 0.5, get: () => d.uv.u, set: (v) => edit('move decal', (x) => { x!.uv.u = v; }), title: 'Where its middle sits in the UV square, from left to right' }),
    slider({ label: 'Offset V', min: -0.5, max: 1.5, step: 0.001, def: 0.5, get: () => d.uv.v, set: (v) => edit('move decal', (x) => { x!.uv.v = v; }), title: 'Where its middle sits in the UV square, from bottom to top' }),
    slider({ label: 'Width (U)', min: 0.005, max: 2, step: 0.001, def: DEC0.size * 1.2, get: () => d.uv.w, set: (v) => edit('scale decal', (x) => { x!.uv.w = v; }) }),
    d.keepAspect ? null : slider({ label: 'Height (V)', min: 0.005, max: 2, step: 0.001, def: () => d.uv.w, get: () => d.uv.h, set: (v) => edit('scale decal', (x) => { x!.uv.h = v; }) }),
    toggleRow('Keep proportions', () => d.keepAspect, keepProportions(rerender)),
    slider({ label: 'UV rotation', min: -180, max: 180, step: 0.5, def: 0, get: () => d.uv.a, set: (v) => edit('rotate decal', (x) => { x!.uv.a = v; }), fmt: (v) => v + '°', title: 'Turns the decal in the UV square' }));
  else if (d) kids.push(slider({ label: 'UV rotation', min: -180, max: 180, step: 0.5, def: 0, get: () => d.uvRot || 0, set: (v) => edit('turn the picture', (x) => { x!.uvRot = v || undefined; }), fmt: (v) => v + '°', title: 'Turns the picture inside its frame; the frame stays as it is. To turn the whole decal, use Rotation Z under 3D Projection' }));
  // one picture repeated across the decal (grilles, rivet rows, patterns)
  kids.push(selectRow('Tiling', [{ v: 'once', l: 'Once' }, { v: 'repeat', l: 'Repeat' }, { v: 'mirror', l: 'Alternate flip' }], () => T.mode, (v) => setT('decal tiling', 'mode', v, true), 'The picture once, repeated across the decal, or repeated with every other tile flipped'));
  if (T.mode !== 'once') kids.push(tile('Tiles U', 'x', 'How many times the picture repeats from side to side (type more than 20 if you need)'), tile('Tiles V', 'y', 'How many rows'),
    slider({ label: 'Gap', min: 0, max: 0.9, def: 0, get: () => tileOf(D).gap, set: (v) => setT('decal gap', 'gap', v), fmt: pct, title: 'Space between the tiles, as a share of each tile' }),
    slider({ label: 'Row shift', min: 0, max: 1, def: 0, get: () => tileOf(D).stagger, set: (v) => setT('decal row shift', 'stagger', v), fmt: pct, title: '50% shifts every other row by half a tile, like bricks or a honeycomb grille' }));
  if (src.kind === 'image') kids.push(selectRow('Shape', [{ v: 'alpha', l: 'From transparency' }, { v: 'bright', l: 'From brightness' }, ...(d ? [{ v: 'all', l: 'The whole box' }] : [])], () => (d?.fullShape ? 'all' : src.useAlpha !== false ? 'alpha' : 'bright'),
    (v) => edit('decal shape', (x) => { if (x) x.fullShape = v === 'all'; if (v !== 'all') (x ? x.src : DEC.def.src).useAlpha = v === 'alpha'; }, true, rerender), 'What gives the decal its outline: the picture’s transparency, its brightness (black and white pictures), or nothing (a height, normal or roughness picture that should cover the whole box)'));
  out.push(section('Texture / UV', kids, { id: 'decal-src', right: spaceTag('2D', () => !!(D.flipX || D.flipY || D.uvRot || tileOf(D).mode !== 'once'), () => edit('reset decal texture', (x) => { const o: any = x || DEC.def; o.flipX = false; o.flipY = false; o.tile = undefined; delete o.uvRot; }, true, rerender), 'Reset: no flips, turns or tiles') }));

  // ---- 3D Projection / Transform: the frame, on or around the model. The picture in it stays as it is.
  const pk: (HTMLElement | null)[] = [seg([{ v: 'planar', l: 'Planar', icon: 'projPlanar', title: 'Projected straight along the surface, like a stencil' }, { v: 'wrap', l: 'Wrap', icon: 'projWrap', title: 'Follows the surface like a sticker, around curves and corners' }, { v: 'uv', l: 'UV (2D)', icon: 'proj2D', title: 'Placed in the UV square; move it in the 2D view' }], () => proj, (v) => C.setDecalProj(v), 'Mode')];
  if (!d) pk.push(slider({ label: 'Size', min: 0.01, max: 1, step: 0.005, def: DEC0.size, get: () => DEC.def.size, set: (v) => (DEC.def.size = v), fmt: pct, title: 'Width of new decals as a share of the model size' }), toggleRow('Keep proportions', () => D.keepAspect, keepProportions(rerender)));
  else if (d.proj !== 'uv') {
    const mid = () => M.model!.bbox!.getCenter(new THREE.Vector3()), P = (i: 0 | 1 | 2) => ({ l: 'XYZ'[i], title: `Position along ${'XYZ'[i]}: 0 is the model’s center, 100% its whole size`, step: 0.1, suffix: '%', get: () => ((d.c.getComponent(i) - mid().getComponent(i)) / diag()) * 100,
      set: (v: number) => edit('move decal', (x) => { x!.c.setComponent(i, mid().getComponent(i) + (v / 100) * diag()); x!._wrap = undefined; }) });
    // straight up or down Y and Z mean the same turn: the other two numbers are held while one changes
    let held: [number, number, number] | null = null;
    const R = (i: 0 | 1 | 2) => ({ l: 'XYZ'[i], title: ['Rotation X: tilts it up or down', 'Rotation Y: turns it round the model', 'Rotation Z: spins it on the surface'][i], step: 1, decimals: 1, suffix: '°', get: () => (held || rotationOf(d))[i],
      set: (v: number) => edit('rotate decal', (x) => { held ||= rotationOf(x!); held[i] = v; setRotation(x!, held); }) });
    const high = () => decalSize(d, decalPicture(d)?.aspect ?? 1).hh * 2;
    pk.push(numRow('Position', [P(0), P(1), P(2)], { title: 'Where the decal’s middle is. Dragging it on the model keeps it on the surface' }),
      numRow('Rotation', [R(0), R(1), R(2)], { onStart: () => { held = rotationOf(d); }, onEnd: () => { held = null; } }),
      numRow('Size', [{ l: 'W', title: 'Width as a share of the model size', step: 0.5, min: 0.1, suffix: '%', get: () => (d.w / diag()) * 100, set: (v) => edit('scale decal', (x) => { x!.w = (v / 100) * diag(); }) },
        { l: 'H', title: 'Height as a share of the model size', step: 0.5, min: 0.1, suffix: '%', get: () => (high() / diag()) * 100, set: (v) => edit('scale decal', (x) => { const nu = (v / 100) * diag(); if (x!.keepAspect) x!.w *= nu / Math.max(1e-9, high()); else x!.h = nu; }) },
        ...(proj === 'planar' ? [{ l: 'D', title: 'Depth: how far in and out of the surface it reaches, in decal sizes', step: 0.01, min: 0.02, max: 8, suffix: '×', get: () => d.depth, set: (v: number) => edit('decal depth', (x) => { x!.depth = v; }) }] : [])],
        { lock: { get: () => d.keepAspect, set: keepProportions(rerender), title: 'Keep the picture’s proportions: width and height change together' } }),
      mirrorRow(d, rerender));
  }
  pk.push(slider({ label: 'Edge hardness', min: 0, max: 1, def: 1, get: () => D.hard ?? 1, set: (v) => edit('decal hardness', (x) => { (x || DEC.def).hard = v; }), fmt: pct, title: '100%: sharp edges. Lower fades the decal out softly towards its edges' }));
  if (proj === 'planar') pk.push(toggleRow('Only the first surface', () => D.occlude, (v) => edit('decal occlusion', (x) => { (x || DEC.def).occlude = v; }), 'Off: it also lands on surfaces hidden behind the first one'));
  out.push(section('3D Projection / Transform', pk, { id: 'decal-place', right: spaceTag('3D', () => !!d && d.proj !== 'uv' && (!d.keepAspect || Math.abs(rotationOf(d)[2]) > 0.05), () => { resetDecalTransform(); rerender(); }, 'Reset: lie flat on the surface again, upright, with the picture’s proportions') }));

  out.push(decalFinish(d, rerender));

  // ---- material: a decal on its own decal layer keeps it in that layer's Properties (each layer its own)
  if (!inMask && d && isDecalLayer(DEC.layer as any)) { out.push(section('Material', [note('This decal’s material is in the layer’s Properties (Properties – Decal layer), like a fill layer’s.', 'dim')], { id: 'decal-mat' })); return out; }
  out.push(...decalMaterial(d, inMask, rerender));
  return out;
}

/** What the decal is made of: a plain print, a sticker that can peel and wear, or embroidery. */
function decalFinish(d: Decal | null, rerender: () => void): HTMLElement {
  const now = (): DecalFx | undefined => (d ? d.fx : DEC.def.fx);
  const put = (label: string, fn: (fx: DecalFx) => void, re = false) => edit(label, (x) => { const o = x || DEC.def; const fx: DecalFx = JSON.parse(JSON.stringify(o.fx || { kind: 'sticker' })); fn(fx); o.fx = fx; }, re, re ? rerender : undefined);
  const kind = now()?.kind || 'none';
  const rows: (HTMLElement | null)[] = [
    seg([{ v: 'none', l: 'Print', icon: 'decal', title: 'Just the picture' }, { v: 'sticker', l: 'Sticker', icon: 'finSticker', title: 'A sticker with a border, that can peel, tear, crease and fade' }, { v: 'embroider', l: 'Embroidery', icon: 'finThread', title: 'Sewn from threads, with real relief' }], () => kind,
      (v) => edit('decal finish', (x) => { const o = x || DEC.def; if (v === 'none') { o.fx = undefined; return; } o.fx = { ...(o.fx || {}), kind: v as DecalFx['kind'] }; }, true, rerender)),
  ];
  const preset = <T extends object>(list: { id: string; label: string; title: string; v: Partial<T> }[], base: T, cur: T, set: (v: T) => void, keep: (keyof T)[]) => {
    const key = (o: T) => JSON.stringify(Object.keys(base).filter((k) => !keep.includes(k as keyof T)).map((k) => (o as any)[k]));
    return h('div.decal-styles', {}, ...list.map((p) => h('button.btn.small' + (key({ ...base, ...p.v }) === key(cur) ? '.on' : ''), { type: 'button', title: p.title, text: p.label, onclick: () => { const n = { ...base, ...p.v } as T; for (const k of keep) n[k] = cur[k]; set(n); } })));
  };
  if (kind === 'sticker') {
    const st = () => stickerOf(now()), b = STICKER0;
    const s = (label: string, k: keyof StickerFx, title: string, o: { max?: number; min?: number; step?: number; fmt?: (v: number) => string; log?: boolean } = {}) => slider({ label, min: o.min ?? 0, max: o.max ?? 1, step: o.step ?? 0.01, def: b[k] as number, get: () => st()[k] as number, set: (v) => put('sticker ' + label.toLowerCase(), (fx) => { fx.sticker = { ...stickerOf(fx), [k]: v }; }), fmt: o.fmt, title });
    const col = (label: string, k: 'borderColor' | 'backColor', title: string) => colorRow(label, () => st()[k], (v) => put('sticker ' + label.toLowerCase(), (fx) => { fx.sticker = { ...stickerOf(fx), [k]: v }; }), { def: b[k], title });
    const deg = (v: number) => Math.round(v) + '°';
    rows.push(preset<StickerFx>(STICKER_PRESETS, b, st(), (v) => put('sticker preset', (fx) => { fx.sticker = v; }, true), ['borderColor', 'backColor', 'border', 'seed']),
      s('Border', 'border', 'The plain edge around the picture, as on a die-cut sticker', { max: 0.18, fmt: pct }), col('Border Color', 'borderColor', 'The edge around the picture'),
      sub('Corner fold'),
      s('Corner Fold Intensity', 'foldIntensity', 'How much of the sticker has come off and folded over'), s('Corner Fold Angle', 'foldAngle', 'Which way the folded part lies: 45° is the top right corner', { max: 360, step: 1, fmt: deg }), s('Corner Fold Curl', 'foldSpread', 'A sharp crease at 0, a soft roll at 1'),
      sub('Damage'),
      s('Sticker Damage', 'damage', 'How much of the print is scraped off, down to the paper'), s('Sticker Damage Intensity', 'damageIntensity', 'How deep it goes: at 0 only the print is gone, at 1 the paper too'), s('Sticker Damage Scale', 'damageScale', 'Small specks at 0, large patches at 1'), s('Edge Wear', 'damageEdges', 'Damage gathers along the edge'),
      s('Scratches', 'scratches', 'Thin scratches across the print'), s('Torn Edges', 'tears', 'Bites and rips in the outline'),
      sub('Surface'),
      s('Wrinkles', 'wrinkles', 'Soft ridges where it didn’t lie flat'), s('Wrinkle Scale', 'wrinkleScale', 'Fine at 0, broad at 1'), s('Creases', 'creases', 'Straight fold lines with the print cracked along them'), s('Crease Angle', 'creaseAngle', 'The way the creases run', { min: -90, max: 90, step: 1, fmt: deg }), s('Bubbles', 'bubbles', 'Air trapped under it'), s('Bubble Size', 'bubbleSize', 'Tiny at 0, large at 1'),
      s('Thickness', 'thickness', 'How far it stands off the surface, and how strong its relief is'), s('Roughness', 'rough', 'Glossy vinyl at 0, plain paper at 1'),
      sub('Age'),
      s('Sun Fading', 'fade', 'Colors bleached by the sun'), s('Yellowing', 'yellow', 'Old paper and glue turning yellow'), s('Dirt', 'dirt', 'Grime in the low spots and along the edge'), col('Paper Color', 'backColor', 'The paper under the print, and the back of the folded corner'),
      s('Random Seed', 'seed', 'Another arrangement of the same damage', { min: 1, max: 100, step: 1 }));
  } else if (kind === 'embroider') {
    const em = () => embroiderOf(now()), b = EMBROIDER0;
    const write = (label: string, v: Partial<EmbroiderFx>, re = false) => put('embroidery ' + label.toLowerCase(), (fx) => { fx.embroider = { ...embroiderOf(fx), ...v }; }, re);
    const s = (label: string, k: keyof EmbroiderFx, title: string, o: { max?: number; min?: number; step?: number; fmt?: (v: number) => string; re?: boolean } = {}) => slider({ label, min: o.min ?? 0, max: o.max ?? 1, step: o.step ?? 0.01, def: b[k] as number, get: () => em()[k] as number, set: (v) => write(label, { [k]: v }), onEnd: o.re ? rerender : undefined, fmt: o.fmt, title });
    const deg = (v: number) => Math.round(v) + '°';
    const src = d || ({ src: DEC.def.src } as Decal), found = threadColors(plainPicture(src)?.tex ?? null, shapeOf(src), Math.round(em().colors));
    rows.push(preset<EmbroiderFx>(EMBROIDER_PRESETS, b, em(), (v) => put('embroidery preset', (fx) => { fx.embroider = v; }, true), ['colors', 'cols', 'edgeColor', 'backColor', 'rimColor', 'seed']),
      selectRow('Stitch', [{ v: 'fill', l: 'Rows (fill stitch)' }, { v: 'satin', l: 'Satin columns' }, { v: 'braid', l: 'Braids' }, { v: 'rope', l: 'Ropes' }, { v: 'chain', l: 'Chain stitch' }, { v: 'herring', l: 'Fishbone' }, { v: 'basket', l: 'Basket weave' }, { v: 'cross', l: 'Cross stitch' }, { v: 'knots', l: 'French knots' }], () => em().stitch, (v) => write('stitch', { stitch: v }, true), 'How each color is filled in'),
      selectRow('Edge Stitch', [{ v: 'none', l: 'None' }, { v: 'satin', l: 'Satin' }, { v: 'braid', l: 'Braid' }, { v: 'rope', l: 'Rope' }, { v: 'chain', l: 'Chain' }], () => em().edge, (v) => write('edge stitch', { edge: v }, true), 'What is sewn along the edge of every color. Thin parts, such as letters, are sewn with it alone'),
      ...(em().edge === 'none' ? [] : [s('Edge Width', 'satin', 'How wide the edge is'),
        toggleRow('Edge in a color of its own', () => !!em().edgeColor, (v) => write('edge color', { edgeColor: v ? '#f2e6c8' : null }, true), 'Off: each edge has the color it goes round'),
        em().edgeColor ? colorRow('Edge Color', () => em().edgeColor || '#f2e6c8', (v) => write('edge color', { edgeColor: v }), { def: '#f2e6c8' }) : null]),
      sub('Threads'),
      s('Thread Thickness', 'thickness', 'Fine silk at 0, thick yarn at 1'), em().stitch === 'fill' ? s('Thread Length', 'length', 'Short stitches at 0, long ones at 1') : s('Stitch Size', 'length', 'How many threads wide each column, braid, loop, square or knot is'), s('Thread Angle', 'angle', 'The way the stitches run', { min: -90, max: 90, step: 1, fmt: deg }), s('Angle Variety', 'variety', 'Each color is sewn in a direction of its own'),
      s('Smooth Areas', 'smooth', 'Flattens the threads into smooth cloth'), s('Imperfections', 'imperfections', 'Uneven, shifted and missing threads'), s('Thread Twist', 'twist', 'The plies each thread is twisted from'), s('Fuzz', 'fuzz', 'Loose fibers and a soft outline'),
      sub('Depth and shine'),
      s('Relief', 'relief', 'How strongly threads and cords stand out (their normals)'), s('Puff', 'puff', 'How far the stitching bulges in the middle of each color'), s('Sheen', 'sheen', 'Wool at 0, silk at 1'), s('Shading', 'shade', 'Darkness painted between the threads'),
      sub('Thread colors'),
      s('Colors', 'colors', 'How many threads the picture is sewn with', { min: 1, max: 12, step: 1, re: true }),
      ...found.map((c, i) => colorRow(`Color ${i + 1}`, () => em().cols[i] || c, (v) => { const cols = em().cols.slice(); while (cols.length < i) cols.push(null); cols[i] = v.toLowerCase() === c ? null : v; write(`color ${i + 1}`, { cols }); }, { def: c, title: 'This thread’s color (the arrow: back to the picture’s)' })),
      sub('Patch'),
      toggleRow('Cloth patch behind it', () => em().backing, (v) => write('patch', { backing: v }, true), 'Sews it onto a piece of cloth with a rim, like a badge'),
      ...(em().backing ? [s('Rim', 'rim', 'The sewn edge around the patch', { max: 0.13, fmt: pct }), colorRow('Rim Color', () => em().rimColor, (v) => write('rim color', { rimColor: v }), { def: b.rimColor }), colorRow('Cloth Color', () => em().backColor, (v) => write('cloth color', { backColor: v }), { def: b.backColor })] : []),
      s('Random Seed', 'seed', 'Another arrangement of the same threads', { min: 1, max: 100, step: 1 }));
  }
  if (kind !== 'none') rows.push(note(kind === 'embroider' ? 'Its relief, normals and roughness are painted with its colors. Give Normal, Height or Roughness an image of its own under Material to replace them.' : 'Its relief and roughness are painted with its colors. Switch Height or Roughness to an image of its own under Material to replace them.', 'dim'));
  return section('Finish', rows, { id: 'decal-finish' });
}

/** The decal's material (what it paints, channel by channel; in a mask its gray) and an SVG's colors. Shown in the
 *  decal layer's Properties, or in the tool's for a decal in a mask or on an ordinary paint layer. */
export function decalMaterial(d: Decal | null, inMask: boolean, rerender: () => void): HTMLElement[] {
  const out: HTMLElement[] = [];
  // ---- material
  const mk: (HTMLElement | null)[] = [];
  if (inMask) {
    const get = () => (d ? d.mval ?? 1 : S.brush.maskValue);
    mk.push(seg([{ v: 1, l: 'White (show)', icon: 'maskWhite' }, { v: 0, l: 'Black (hide)', icon: 'maskBlack' }], () => (get() > 0.5 ? 1 : 0), (v) => edit('decal mask value', (x) => { if (x) x.mval = v; else { S.brush.maskValue = v; bus.emit('brush-material'); } }, true, rerender), 'Paints'),
      slider({ label: 'Gray', min: 0, max: 1, def: 1, get, set: (v) => edit('decal mask value', (x) => { if (x) x.mval = v; else S.brush.maskValue = v; }), fmt: pct }));
    out.push(section('Mask value', mk, { id: 'decal-mat' }));
    void esc; void sub; void selectRow; void iconBtn; void bakePaths;
    return out;
  }
  // a decal on its own layer is as see-through as the layer; its own opacity only shows where several share one, or when it is set
  if (d && (d.opacity < 1 || (decalHomeOf(d)?.list.length ?? 1) > 1)) mk.push(slider({ label: 'Decal opacity', min: 0, max: 1, def: DEC0.opacity, get: () => d.opacity, set: (v) => edit('decal opacity', (x) => { if (x) x.opacity = v; }), fmt: pct, title: 'This decal only. The layer’s own opacity is in the Layers panel' }));
  if (d) {
    // like the Fill properties: channel switches at the top, then a block for each channel that is on (where its
    // value comes from, and the value). "op" is the cut-out: an opacity picture that trims the decal's shape.
    const chans = decalChans(d); const maps = decalMaps(d) || {};
    const cutOn = !!maps.opacity || !!(d as any).cutOn;
    const SHORT: Record<string, string> = { color: 'color', height: 'height', rough: 'rough', metal: 'metal', normal: 'nrm', emis: 'emiss', opacity: 'op' };
    const ORDER: Ch[] = ['color', 'height', 'rough', 'metal', 'normal', 'emis', 'opacity'];
    const isOn = (ch: Ch) => (ch === 'opacity' ? cutOn : (chans[ch]?.src ?? 'off') !== 'off');
    const toggle = (ch: Ch) => {
      const on = !isOn(ch);
      if (ch === 'opacity') { edit(on ? 'decal cut-out' : 'remove decal cut-out', (x) => { if (!x) return; (x as any).cutOn = on || undefined; if (!on) { const by = x.mapsBy?.[x.src.kind]; if (by) delete by.opacity; } }, true, rerender); return; }
      // a channel switched on paints from the picture (its colors, or its brightness for the others)
      edit('decal ' + (ch === 'normal' ? 'normal' : CH_LABEL[ch].toLowerCase()) + (on ? ' on' : ' off'), (x) => {
        if (!x) return; const all = (x.chs ||= JSON.parse(JSON.stringify(decalChans(x)))); const cc = (all[ch] ||= { src: 'off', lo: 0, hi: 0 });
        if (!on) { cc.src = 'off'; return; }
        cc.src = 'pic'; const dv: Record<string, [number, number]> = { color: [0, 0], rough: [0.45, 0.45], metal: [0, 0], height: [0.5, 0.8], normal: [1, 1], emis: [1, 1] }; const v = dv[ch]; if (v) { cc.lo = v[0]; cc.hi = v[1]; }
      }, true, rerender);
    };
    mk.push(h('div.chtgl', { role: 'group', 'aria-label': 'Channels this decal paints' }, ...ORDER.map((ch) => {
      const on = isOn(ch);
      const b = h('button.chtg' + (on ? '.on' : ''), { type: 'button', 'aria-pressed': String(on), style: { '--dot': CH_DOT[ch] } as any, title: (on ? 'Stop painting ' : 'Paint ') + (ch === 'opacity' ? 'a cut-out (opacity picture)' : (ch === 'normal' ? 'normal' : CH_LABEL[ch].toLowerCase())), text: SHORT[ch] });
      b.addEventListener('click', () => toggle(ch));
      return b;
    })),
      h('div.decal-maps-head', {}, sub('Channels'), helpTip(`The switches choose what the decal paints; the rest of the surface keeps its own. A channel you switch on paints <b>From picture</b>: for base color the picture's colors, for the others its brightness (dark and light parts).<br>Drop an image on a channel (a normal map, a roughness map…), or click it to pick one: then that channel paints from it, inside the decal's shape. Base color can also be one <b>Color</b>.<br><b>op</b> is the cut-out: an opacity picture that trims the shape (white shows, black cuts away).`, 'Decal channels')),
      ...ORDER.filter((ch) => isOn(ch)).map((ch) => (ch === 'opacity' ? h('div.chs-blk', {}, decalMapSlot(d, 'opacity', rerender)) : decalChanRow(d, ch, rerender))));
    if (!ORDER.some(isOn)) mk.push(note('Nothing switched on: the decal paints nothing.', 'dim'));
    const styleOf = Object.keys(DECAL_STYLES).find((k) => JSON.stringify(DECAL_STYLES[k].chans()) === JSON.stringify(DECAL_CH.reduce((o, c) => ({ ...o, [c]: chans[c] }), {})));
    mk.push(sub('Quick set'), h('div.decal-styles', {}, ...Object.entries(DECAL_STYLES).map(([k, st]) => h('button.btn.small.ibtn' + (styleOf === k ? '.on' : ''), { type: 'button', title: st.title, html: icon(st.icon, 13) + `<span>${st.label}</span>`,
      onclick: () => edit('decal style ' + st.label.toLowerCase(), (x) => { if (x) x.chs = st.chans(); }, true, rerender) }))));
  } else mk.push(note('A new picture paints only its colors (unless it comes with maps of its own, which it uses), text too. Select a decal to switch more channels on.', 'dim'));
  out.push(section('Material', mk, { id: 'decal-mat' }));
  void esc; void sub; void selectRow; void iconBtn;
  // an SVG decal: its colors, each swappable (the picture is drawn again from the vector)
  if (d?.src.svg) {
    const sv = d.src.svg; const cols = svgColors(sv.text);
    out.push(section('SVG colors', [
      note('Drawn from the vector at 4096 px. Swap any of its colors:', 'dim'),
      ...cols.slice(0, 24).map((c) => colorRow(c.toUpperCase(), () => sv.colors[c] || c, (v) => { void C.setSvgColor(d, c, v); }, { def: c, title: 'This color of the SVG (right-click: back to the original)' })),
      cols.length > 24 ? note(`${cols.length - 24} more colors are not listed.`, 'dim') : null,
    ].filter(Boolean) as HTMLElement[], { id: 'decal-svg' }));
  }
  return out;
}

/** A decal layer's own settings: what generators in its mask follow, and where brush paint goes. */
export function decalLayerSection(DL: any): HTMLElement {
  return section('Decal layer', [
    seg([{ v: 'decal', l: 'The decal', title: 'Generators in this layer’s mask follow the decal’s outline (stitches and wear run along the letters or the picture’s edge)' }, { v: 'model', l: 'The model', title: 'Generators follow the model under the decal, as on any layer' }],
      () => (DL.fxDecal === false ? 'model' : 'decal'), (v) => { DL.fxDecal = v === 'decal'; for (const e of DL.mask?.effects || []) if (e.type === 'generator') e.srcDirty = true; if (DL.mask) DL.mask.dirty = true; markAll(); S.dirty = true; bus.emit('layer-props'); }, 'Generators follow'),
    note('Brush paint never goes onto the decal itself: painting here makes a paint layer on it (drawn as its sub-layer), so the decal stays editable.', 'dim'),
  ], { id: 'decal-layer' });
}

const SRC_LABEL: Record<ChanSrc, string> = { pic: 'From picture', value: 'Color', map: 'Image', off: 'Off' };
/** One channel of a decal as a block like the Cut-out one: drop an image on it (or click to pick one) and the channel
 *  paints from that image; the small button switches it to the decal's own picture, one color, or off. Values (dark /
 *  light parts, strength, color) sit under the block while the channel is on. */
function decalChanRow(d: Decal, ch: Ch, rerender: () => void): HTMLElement {
  const c = decalChans(d)[ch] || { src: 'off', lo: 0, hi: 0 };
  // decals from before the channel rows get their own settings at the first change
  const setC = (label: string, fn: (c: DecalChan) => void, re = false) => edit(label, (x) => { if (!x) return; const all = (x.chs ||= JSON.parse(JSON.stringify(decalChans(x)))); const cc = (all[ch] ||= { src: 'off', lo: 0, hi: 0 }); fn(cc); }, re, re ? rerender : undefined);
  const label = ch === 'normal' ? 'Normal' : CH_LABEL[ch];
  const m = decalMaps(d)?.[ch];
  const setMap = (img: ChannelImage | null) => edit(img ? 'decal map' : 'remove decal map', (x) => {
    if (!x) return;
    const kind = x.src.kind; const by = (x.mapsBy ||= {});
    const all = (x.chs ||= JSON.parse(JSON.stringify(decalChans(x)))); const cc = (all[ch] ||= { src: 'off', lo: 0, hi: 1 });
    if (img) {
      (by[kind] ||= {})[ch] = { url: img.url, rel: img.rel, name: img.name, embedKey: img.embedKey, flipG: img.flipG };
      cc.src = 'map'; if (ch === 'height' && Math.abs(cc.hi - cc.lo) < 0.05) { cc.lo = 0.5; cc.hi = 0.8; } else if (ch !== 'height' && ch !== 'normal' && cc.lo === cc.hi) { cc.lo = 0; cc.hi = 1; }
    } else {
      if (by[kind]) { delete by[kind]![ch]; if (!Object.keys(by[kind]!).length) delete by[kind]; if (!by.image && !by.text) x.mapsBy = undefined; }
      if (cc.src === 'map') cc.src = ch === 'color' ? 'pic' : 'off';
    }
  }, true, rerender);
  const setSrc = (s: ChanSrc) => setC('decal ' + label.toLowerCase() + ' source', (cc) => {
    const was = cc.src; cc.src = s;
    if (s !== 'off' && was === 'off') { const dv: Record<string, [number, number]> = { rough: [0.45, 0.45], metal: [0, 0], height: [0.5, 0.8], normal: [1, 1], emis: [1, 1] }; const v = dv[ch]; if (v) { cc.lo = v[0]; cc.hi = v[1]; } }
    if (s === 'value' && !cc.color) cc.color = '#ffffff';
  }, true);
  // the block
  const pic = c.src === 'pic' && d.src.url ? d.src.url : null;
  const thumb = c.src === 'map' && m ? h('span.slot-thumb.checker', {}, h('img', { src: m.url, alt: '' }))
    : c.src === 'value' ? h('span.slot-thumb', {}, h('span.swatch', { style: { background: c.color || '#ffffff' } }))
    : pic ? h('span.slot-thumb.checker', {}, h('img', { src: pic, alt: '' })) : h('span.slot-thumb.none', { html: icon(c.src === 'pic' && d.src.kind === 'text' ? 'text' : 'srcImage', 16) });
  const subText = c.src === 'map' ? (m ? m.name : 'Image missing · drop one here')
    : c.src === 'value' ? 'One color · ' + (c.color || '#ffffff').toUpperCase()
    : c.src === 'pic' ? (ch === 'color' ? 'The decal’s own colors' : ch === 'normal' ? 'Its outline raised' : 'From the decal’s brightness')
    : 'Off · drop an image or click to pick one';
  const modes: ChanSrc[] = ch === 'color' ? ['pic', 'value'] : ['pic'];   // off: its chip at the top
  const modeBtn = h('button.chs-src' + (c.src === 'off' ? '.off' : ''), { type: 'button', title: 'Where this channel comes from', html: icon('chevronDown', 9) }, h('span', { text: SRC_LABEL[c.src] }));
  modeBtn.addEventListener('click', (e) => { e.stopPropagation(); showMenuBeside([
    ...modes.map((s) => ({ label: SRC_LABEL[s], checked: c.src === s, run: () => setSrc(s) })),
    { label: m ? 'Its image (' + m.name + ')' : 'Pick an image…', checked: c.src === 'map', run: () => { if (m) setSrc('map'); else pick(); } },
  ], modeBtn); });
  const clear = c.src === 'map' && m ? h('button.ib.mini', { type: 'button', title: 'Remove this image', html: icon('close', 11) }) : null;
  clear?.addEventListener('click', (e) => { e.stopPropagation(); setMap(null); });
  const block = h('div.slot.chslot' + (c.src === 'off' ? '.chs-off' : c.src === 'map' ? '.mapped' : ''), { role: 'button', tabindex: 0, title: `${label}: drop an image here, or click to pick one` },
    h('span.chdot', { style: { background: CH_DOT[ch] } }), thumb,
    h('div.slot-text', {}, h('div.slot-name', { text: label }), h('div.slot-sub', { text: subText })), modeBtn, clear || '');
  const pick = () => pickAnyImage(block, ch, (img) => setMap(img));
  block.addEventListener('click', pick);
  block.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  block.addEventListener('dragover', (e) => { const t = e.dataTransfer?.types || []; if (t.includes(ASSET_MIME) || t.includes('Files')) { e.preventDefault(); e.stopPropagation(); block.classList.add('drop'); } });
  block.addEventListener('dragleave', () => block.classList.remove('drop'));
  block.addEventListener('drop', (e) => { block.classList.remove('drop'); e.preventDefault(); e.stopPropagation(); const img = droppedImage(e, ch); if (img) setMap(img); });
  // values under the block
  const body: (HTMLElement | null)[] = [];
  const fmtV = (v: number) => (ch === 'height' ? (Math.abs(v - 0.5) < 0.005 ? 'flat' : (v > 0.5 ? '+' : '') + ((v - 0.5) * 2).toFixed(2)) : v.toFixed(2));
  if (c.src === 'value') body.push(colorRow('Color', () => decalChans(d).color?.color || '#ffffff', (v) => setC('decal color', (cc) => { cc.color = v; })));
  if (ch === 'normal' && c.src !== 'off') body.push(slider({ label: 'Strength', min: -3, max: 3, step: 0.05, def: 1, get: () => decalChans(d).normal?.hi ?? 1, set: (v) => setC('decal normal strength', (cc) => { cc.hi = v; }), fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(2), title: c.src === 'pic' ? 'How far the outline is raised (negative: sunk into the surface)' : 'How strongly the normal map tilts the surface' }));
  else if (ch !== 'color' && (c.src === 'pic' || c.src === 'map')) {
    body.push(h('div.chs-pair', {},
      slider({ label: 'Dark parts', min: 0, max: 1, step: 0.01, def: c.lo, get: () => decalChans(d)[ch]?.lo ?? 0, set: (v) => setC('decal ' + label.toLowerCase(), (cc) => { cc.lo = v; }), fmt: fmtV, title: `${label} where the ${c.src === 'map' ? 'image' : 'picture'} is dark` }),
      slider({ label: 'Light parts', min: 0, max: 1, step: 0.01, def: c.hi, get: () => decalChans(d)[ch]?.hi ?? 0, set: (v) => setC('decal ' + label.toLowerCase(), (cc) => { cc.hi = v; }), fmt: fmtV, title: `${label} where the ${c.src === 'map' ? 'image' : 'picture'} is light (the same as the dark parts: one value)` })));
  }
  return h('div.chs-blk' + (c.src === 'off' ? '.off' : ''), {}, block, ...body.filter(Boolean) as HTMLElement[]);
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
      // the opacity map cuts the shape; the others paint their channel from it
      if (ch !== 'opacity') { const all = (x.chs ||= JSON.parse(JSON.stringify(decalChans(x)))); const cc = (all[ch] ||= { src: 'map', lo: 0, hi: 1 }); cc.src = 'map'; if (ch === 'height' && Math.abs(cc.hi - cc.lo) < 0.05) { cc.lo = 0.5; cc.hi = 0.8; } }
    } else if (by[kind]) { delete by[kind]![ch]; if (!Object.keys(by[kind]!).length) delete by[kind]; if (!by.image && !by.text) x.mapsBy = undefined; }
  }, true, rerender);
  const sub = m ? m.name + ' · click to change' : ch === 'normal' ? 'Pick or drop a normal map' : ch === 'opacity' ? 'None · pick or drop one: white shows, black cuts away' : 'Pick or drop a picture for this channel';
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
