// Layers: creation, material fills, folders, structure edits, parameter undo and thumbnails.
import { GEN_BY_ID, migrateGen } from './generators';
import * as THREE from 'three';
import { procMaterial } from '../proc/procmat';
import { S, CH, Ch, PAINT_CH, Layer, PaintLayer, FillLayer, FolderLayer, FillParams, MaterialSource, MapKey, Mask, MaskEffect, EffectType, activeLayer, findLayer, walk, allLayers } from '../core/state';
import { RES, layerRT, markAll, markDirty, uvMesh } from '../core/core';
import { makeRT, pass, renderUV, readRT, RT, renderer } from '../gl/gpu';
import { matConst, matFill, matCopy } from '../gl/shaders';
import { M } from '../core/model';
import { getTex, syncTextures } from '../core/textures';
import { vectorOf, vectorUrl } from '../decals/svgdecal';
import { pushHistory, structEntry } from '../core/history';
import { bus, hexToRgb, settled, uid } from '../util';
import type { LibMaterial } from '../io/api';
import { api } from '../io/api';

export function fillRT(rt: THREE.WebGLRenderTarget, c: number[]) { matConst.uniforms.uC.value.set(c[0], c[1], c[2], c[3]); pass(matConst, rt); }
const perCh = (v: number) => Object.fromEntries(CH.map((c) => [c, v])) as Record<Ch, number>;

export function defaultFill(): FillParams {
  return {
    projection: 'uv', scale: 1, rotation: 0, offsetU: 0, offsetV: 0, sharpness: 6,
    ch: {
      color: { on: true, v: '#a3a2a5', useMap: true }, rough: { on: true, v: 0.62, useMap: true }, metal: { on: true, v: 0, useMap: true },
      normal: { on: false, v: 0, useMap: true }, height: { on: false, v: 0.5, useMap: true }, emis: { on: false, v: 0, useMap: true }, opacity: { on: false, v: 1, useMap: true },
    },
    adj: { tint: '#ffffff', hue: 0, sat: 1, bright: 0, contrast: 1, ao: 0.5, roughMul: 1, roughAdd: 0, roughInvert: false, metalMul: 1, normalStrength: 1, normalFlipY: false, heightStrength: 1, heightInvert: false, emisMul: 1 },
  };
}

export const newUid = () => uid();
/** A default name like Substance's: one more than the highest "Base N" in the stack, or "Base 1" when there is none. */
export function nextLayerName(base: string): string {
  const re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' (\\d+)$', 'i');
  let max = 0; for (const L of allLayers()) { const m = re.exec(L.name); if (m) max = Math.max(max, +m[1]); }
  return `${base} ${max + 1}`;
}
export function newPaintLayer(name?: string): PaintLayer {
  const id = uid();
  const L: PaintLayer = { id, name: name || nextLayerName('Layer'), type: 'paint', visible: true, chb: { ...perCh(0), normal: 28 }, cho: perCh(1), mask: null, rt: {}, thumbDirty: true };
  for (const c of PAINT_CH) { L.rt[c] = layerRT(c); fillRT(L.rt[c]!, [0, 0, 0, 0]); }
  return L;
}
export function newFillLayer(name?: string, fill?: FillParams): FillLayer {
  const id = uid();
  return { id, name: name || nextLayerName('Fill layer'), type: 'fill', visible: true, chb: perCh(0), cho: perCh(1), mask: null, fill: fill || defaultFill(), mat: null, fillRT: {}, fillDirty: true, thumbDirty: true };
}
export function newFolder(name?: string): FolderLayer {
  const id = uid();
  return { id, name: name || nextLayerName('Folder'), type: 'folder', visible: true, chb: perCh(0), cho: perCh(1), mask: null, children: [], open: false, passthrough: true, thumbDirty: true };
}

// ---------------------------------------------------------------- masks (data; evaluation lives in masks.ts)
export function newMask(base: 0 | 1): Mask { return { enabled: true, base, effects: [], rt: layerRT('mask'), dirty: true }; }
export const EFFECT_DEFAULTS: Record<EffectType, () => Record<string, any>> = {
  paint: () => ({}),
  fill: () => ({ value: 1, mode: 'value', anchor: null as number | null, anchorCh: 'color', projection: 'uv', scale: 1, rotation: 0, offsetU: 0, offsetV: 0, sharpness: 6, imageId: null, imageUrl: null, imageName: null, useAlpha: false, invert: false }),
  generator: () => ({ type: 4, scale: 5, seed: 1, bias: 0.3, contrast: 3, invert: false, axis: 1, dir: 0, breakup: 0.3, widen: 0.3, anchor: null as number | null, micro: 0.6 }),
  levels: () => ({ inMin: 0, inMax: 1, gamma: 1, outMin: 0, outMax: 1 }),
  filter: () => ({ kind: 'blur', radius: 4, level: 0.5, soft: 0.1, contrast: 2, offset: 0 }),
  colorsel: () => ({ colors: [] as string[], tolerance: 0.1 }),
  compare: () => ({ layer: null as number | null }),
  anchor: () => ({ layer: null as number | null, channel: 'height', mode: 'edges', radius: 3, contrast: 1, bias: 0, invert: false }),
};
export function newEffect(type: EffectType, p?: Record<string, any>): MaskEffect {
  const base: Record<string, any> = EFFECT_DEFAULTS[type]();
  // a generator starts from the defaults of its own controls (Level, Scale… differ per generator)
  if (type === 'generator') {
    if (p) p = migrateGen({ ...p });   // old saved pattern generators → the tile generator, before any defaults fill in
    for (const c of GEN_BY_ID.get(p?.type ?? base.type)?.ctls || []) if (c.k && c.def !== undefined) base[c.k] = c.def;
  }
  const e: MaskEffect = { id: uid(), type, name: '', visible: true, opacity: 1, blend: type === 'compare' ? 1 : 0, p: { ...base, ...(p || {}) }, rts: {}, srcDirty: true, thumbDirty: true };
  if (type === 'paint') { e.rts.m = layerRT('mask'); fillRT(e.rts.m, [0, 0, 0, 0]); }
  if (type === 'compare') e.blend = 1;
  return e;
}
export function disposeEffect(e: MaskEffect) { e.rts.m?.dispose(); e.src?.dispose(); e.src = null; }
export function disposeMask(m: Mask | null) { if (!m) return; m.rt.dispose(); for (const e of m.effects) disposeEffect(e); }
export function markMaskDirty(L: Layer | null) {
  if (!L) return;
  if (L.mask) L.mask.dirty = true;
  // masks that compare against this layer change too
  for (const X of allLayers()) if (X.mask?.effects.some((e) => e.type === 'compare' && e.p.layer === L.id)) X.mask.dirty = true;
  // generators that take this layer's mask as their image input
  for (const X of allLayers()) if (X !== L && X.mask) for (const e of X.mask.effects) if (e.type === 'generator' && e.p.inSrc === 'layer:' + L.id) { (e as any).srcDirty = true; X.mask.dirty = true; }
  L.thumbDirty = true; markAll();
}

export function disposeLayer(L: Layer) {
  if (L.type === 'paint') { for (const k in L.rt) L.rt[k as Ch]?.dispose(); for (const k in L.prt || {}) L.prt![k as Ch]?.dispose(); L.prt = undefined; }
  if (L.type === 'fill') { for (const k in L.fillRT) L.fillRT[k as Ch]!.dispose(); L.fillRT = {}; }
  if (L.type === 'folder') for (const C of L.children) disposeLayer(C);
  disposeMask(L.mask);
  L.geoRT?.dispose(); L.geoRT = undefined;
}
export const layerChannels = (L: Layer): Ch[] => (L.type === 'paint' ? PAINT_CH : L.type === 'fill' ? CH.filter((c) => L.fill.ch[c].on) : [...CH]);

// ---------------------------------------------------------------- material sources
export function materialFromLibrary(m: LibMaterial): MaterialSource {
  if ((m as any).proc) { const pm = procMaterial({ id: (m as any).proc, params: {}, res: 0 }); if (pm) return pm; }
  const maps: MaterialSource['maps'] = {};
  for (const [k, rel] of Object.entries(m.maps)) maps[k as MapKey] = { rel, url: api.libUrl(rel) };
  return { kind: 'library', id: m.id, name: m.name, maps, normalFormat: m.normalFormat, source: m.source };
}
export function mapFor(mat: MaterialSource, ch: Ch): { key: MapKey; sel: number; invert?: boolean } | null {
  const has = (k: MapKey) => !!mat.maps[k];
  switch (ch) {
    case 'color': return has('color') ? { key: 'color', sel: 0 } : null;
    case 'rough': return has('rough') ? { key: 'rough', sel: 0 } : has('gloss') ? { key: 'gloss', sel: 0, invert: true } : has('arm') ? { key: 'arm', sel: 1 } : null;
    case 'metal': return has('metal') ? { key: 'metal', sel: 0 } : has('arm') ? { key: 'arm', sel: 2 } : null;
    case 'normal': return has('normal') ? { key: 'normal', sel: 0 } : null;
    case 'height': return has('height') ? { key: 'height', sel: 0 } : null;
    case 'emis': return has('emissive') ? { key: 'emissive', sel: 3 } : null;
    case 'opacity': return has('opacity') ? { key: 'opacity', sel: 3 } : null;
  }
}
/** Older projects and smart materials predate some channels: give every layer a value for each channel. */
export function normalizeLayer(L: Layer) {
  for (const c of CH) { if (L.chb[c] == null) L.chb[c] = 0; if (L.cho[c] == null) L.cho[c] = 1; }
  if (L.type === 'fill') { const d = defaultFill(); for (const c of CH) if (!L.fill.ch[c]) L.fill.ch[c] = d.ch[c]; }
  if (L.type === 'folder') for (const C of L.children) normalizeLayer(C);
}
/** The picture a fill channel takes its values from (its own image, else the material's map), or null for a plain value. */
export function channelMapUrl(L: FillLayer, ch: Ch): string | null {
  const fc = L.fill.ch[ch]; if (fc?.img) return fc.img.url;
  const mf = L.mat ? mapFor(L.mat, ch) : null; return mf ? L.mat!.maps[mf.key]?.url || null : null;
}
export function channelHasMap(L: FillLayer, ch: Ch) { return !!(L.fill.ch[ch]?.anchor != null || L.fill.ch[ch]?.img || (L.mat && mapFor(L.mat, ch))); }
export function materialUrls(mat: MaterialSource | null) { return mat ? Object.values(mat.maps).map((m) => m!.url) : []; }
const channelImageUrls = (L: FillLayer) => CH.map((c) => L.fill.ch[c]?.img?.url).filter(Boolean) as string[];

/** Before 0.14 a fill's picture was flipped by a tiling below zero. The same look with the size above zero and the flip
 *  said outright (a flip that comes first turns the other way round: the rotation and offset change sign). Nothing to do: null. */
export function plainTiling(f: any): { scale: number; scaleY?: number; rotation: number; offsetU: number; offsetV: number; flipU?: boolean; flipV?: boolean } | null {
  const sx = f.scale, sy = f.scaleY ?? f.scale; if (!(sx < 0) && !(sy < 0)) return null;
  const u = sx < 0, v = sy < 0;
  return { scale: Math.abs(sx), scaleY: f.scaleY == null || Math.abs(sx) === Math.abs(sy) ? undefined : Math.abs(sy), rotation: u !== v ? -f.rotation : f.rotation, offsetU: u ? -f.offsetU : f.offsetU, offsetV: v ? -f.offsetV : f.offsetV, flipU: u !== !!f.flipU, flipV: v !== !!f.flipV };
}
/** A 3D projection's own turn (degrees X, Y, Z) and, for Cylindrical and Spherical, its move (a share of the model's size from its
 *  middle). Null when there is neither: the projection is drawn as before step 5. */
export function projTransform(f: { projection: string; projRot?: number[]; projPos?: number[] }): { turn: THREE.Matrix4; move: THREE.Vector3 } | null {
  if (f.projection === 'uv') return null;
  const r = f.projRot, p = f.projection === 'cylindrical' || f.projection === 'spherical' ? f.projPos : undefined;
  const turned = !!r && r.some((v) => Math.abs(v) > 1e-6), moved = !!p && p.some((v) => Math.abs(v) > 1e-6);
  if (!turned && !moved) return null;
  const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(turned ? r!.map((v) => THREE.MathUtils.degToRad(v)) : [0, 0, 0]) as [number, number, number], 'XYZ'));
  return { turn, move: new THREE.Vector3(...(moved ? p! : [0, 0, 0]) as [number, number, number]) };
}
/** Set the projection uniforms shared by material fills and mask fills. */
export function setProjection(u: any, f: { projection: string; scale: number; rotation: number; offsetU: number; offsetV: number; sharpness: number }) {
  const md = M.model!; const bb = md.bbox!; const size = new THREE.Vector3(); bb.getSize(size);
  u.uProj.value = ({ uv: 0, tri: 1, planar: 2, spherical: 3, cylindrical: 4 } as Record<string, number>)[f.projection] ?? 0; u.uPAxis.value = (f as any).projAxis ?? 1; bb.getCenter(u.uCtr.value); u.uScale.value = f.scale; if (u.uScaleY) u.uScaleY.value = (f as any).scaleY ?? f.scale; u.uRot.value = THREE.MathUtils.degToRad(f.rotation);
  if (u.uFl) u.uFl.value.set((f as any).flipU ? 1 : 0, (f as any).flipV ? 1 : 0);
  // turned (any 3D mode) and moved (Cylindrical, Spherical) in 3D
  const xf = projTransform(f as any);
  if (u.uPXf) { u.uPXf.value = xf ? 1 : 0; if (xf) { u.uPR.value.setFromMatrix4(xf.turn).transpose(); u.uPC.value.copy(u.uCtr.value).addScaledVector(xf.move, Math.max(size.x, size.y, size.z, 1e-5)); } }
  u.uOff.value.set(f.offsetU, f.offsetV); u.uSharp.value = f.sharpness; if (u.uStoch) u.uStoch.value = (f as any).stoch ?? 0; u.uMin.value.copy(bb.min); u.uSize.value = Math.max(size.x, size.y, size.z, 1e-5);
}

/** Evaluate a fill layer's texture-driven channels into texture space. Returns false while textures are still loading. */
export function renderFill(L: FillLayer): boolean {
  L.fillDirty = false;
  const md = M.model; let ready = true;
  const want = new Set<Ch>();
  if (md) for (const ch of CH) {
    const fc = L.fill.ch[ch];
    if (!fc.on || !fc.useMap) continue;
    if (fc.anchor != null) { want.add(ch); if (L.fillRT[ch]) (L as any)._anch && delete (L as any)._anch[ch]; continue; }   // filled from the anchor's capture (compositor)
    // the channel's own image (picked for it) wins over the material's map
    const mf = fc.img ? { key: 'color' as MapKey, sel: ch === 'color' || ch === 'normal' ? 0 : 3, invert: false } : L.mat ? mapFor(L.mat, ch) : null; if (!mf) continue;
    const tex = getTex(fc.img ? fc.img.url : L.mat!.maps[mf.key]!.url);
    if (!tex) { ready = false; continue; }
    want.add(ch);
    let rt = L.fillRT[ch];
    if (!rt) rt = L.fillRT[ch] = layerRT(ch === 'normal' || ch === 'height' ? 'height' : 'c');
    const f = L.fill, a = f.adj, u = matFill.uniforms;
    u.uTex.value = tex; setProjection(u, f);
    u.uSel.value = mf.sel; u.uInvert.value = mf.invert ? 1 : 0; u.uMul.value = 1; u.uAdd.value = 0; u.uHasAO.value = 0;
    u.uCh.value = ch === 'color' ? 0 : ch === 'normal' ? 2 : 1;
    if (ch === 'color') {
      const aoKey: MapKey | null = !L.mat ? null : L.mat.maps.ao ? 'ao' : L.mat.maps.arm ? 'arm' : null;
      const aoTex = aoKey ? getTex(L.mat!.maps[aoKey]!.url) : null;
      if (aoKey && !aoTex) ready = false;
      u.uHasAO.value = aoTex && a.ao > 0 ? 1 : 0; u.uAO.value = aoTex; u.uAOAmt.value = a.ao;
      u.uHue.value = a.hue / 360; u.uSat.value = a.sat; u.uBright.value = a.bright; u.uContrast.value = a.contrast;
      u.uTint.value.fromArray(hexToRgb(a.tint));
      u.uSel.value = aoKey === 'arm' ? 0 : 3;
    } else if (ch === 'rough') { u.uMul.value = a.roughMul; u.uAdd.value = a.roughAdd; if (a.roughInvert) u.uInvert.value = mf.invert ? 0 : 1; }
    else if (ch === 'metal') { u.uMul.value = a.metalMul; }
    else if (ch === 'height') { u.uMul.value = a.heightStrength; u.uAdd.value = 0.5 - 0.5 * a.heightStrength; if (a.heightInvert) u.uInvert.value = 1; }
    else if (ch === 'emis') { u.uMul.value = a.emisMul; }
    else if (ch === 'normal') { const dx = !fc.img && L.mat?.normalFormat === 'dx'; u.uFlipY.value = dx !== a.normalFlipY ? 1 : 0; u.uNStr.value = a.normalStrength; }
    // the channel's levels: black and white points (and invert) on the map before its strength
    if (fc.lv && ch !== 'color' && ch !== 'normal') {
      const s = 1 / Math.max(1e-3, fc.lv.hi - fc.lv.lo); const m = u.uMul.value, ad = u.uAdd.value;
      u.uMul.value = m * s; u.uAdd.value = ad - m * fc.lv.lo * s; if (fc.lv.inv) u.uInvert.value = u.uInvert.value ? 0 : 1;
    }
    renderUV(matFill, rt, uvMesh);
  }
  for (const ch of CH) if (!want.has(ch) && L.fillRT[ch]) { L.fillRT[ch]!.dispose(); delete L.fillRT[ch]; }
  if (!ready) L.fillDirty = true;
  L.thumbDirty = true;
  return ready;
}
// ---- inherited color: a fill layer can take its base color from another fill layer, shifted by its own offsets
export interface ColorLink { from: number; hue: number; sat: number; val: number }
export const colorLinkOf = (L: FillLayer): ColorLink | null => ((L.fill.ch.color as any).link as ColorLink) || null;
/** The base color a fill layer paints: its own, or the linked layer's with this layer's hue / saturation / value
 *  offsets (links can chain; a loop falls back to the layer's own color). */
export function fillColorHex(L: FillLayer, seen: Set<number> = new Set()): string {
  const lk = colorLinkOf(L); if (!lk || seen.has(L.id)) return L.fill.ch.color.v;
  seen.add(L.id);
  const A = findLayer(lk.from)?.L; if (!A || A.type !== 'fill') return L.fill.ch.color.v;
  const base = fillColorHex(A, seen);
  if (!lk.hue && !lk.sat && !lk.val) return base;
  const c = new THREE.Color(base); const hsl = { h: 0, s: 0, l: 0 }; c.getHSL(hsl);
  // value and saturation as in HSV (what the Color section's sliders do), hue in degrees
  const [r, g, b] = hexToRgb(base); const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let hh = hsl.h, s = mx ? (mx - mn) / mx : 0, v = mx;
  hh = (((hh + lk.hue / 360) % 1) + 1) % 1; s = Math.min(1, Math.max(0, s + lk.sat)); v = Math.min(1, Math.max(0, v + lk.val));
  const f = (n: number) => { const k = (n + hh * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  const hx = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0');
  return '#' + hx(f(5)) + hx(f(3)) + hx(f(1));
}
/** Fill layers whose linked color changed get redrawn (called before compositing). */
export function refreshColorLinks(): boolean {
  let any = false;
  for (const X of allLayers()) {
    if (X.type !== 'fill' || !colorLinkOf(X)) continue;
    const hx = fillColorHex(X); if ((X as any)._linkHex !== hx) { (X as any)._linkHex = hx; X.fillDirty = true; X.thumbDirty = true; any = true; }
  }
  return any;
}
export function fillUniform(L: FillLayer, ch: Ch): number[] {
  const v = L.fill.ch[ch].v;
  if (ch === 'color') { const [r, g, b] = hexToRgb(fillColorHex(L)); return [r, g, b, 1]; }
  if (ch === 'normal') { const nc = (L.fill.ch.normal as any).nc; if (!nc) return [0.5, 0.5, 1, 1]; const [r, g, b] = hexToRgb(nc); return [r, g, b, 1]; }
  return [v, v, v, 1];
}

/** Every picture the active texture set's layers use: materials, channels, masks, decals and paths. */
export function layerPictures(): Set<string> {
  const need = new Set<string>();
  for (const L of allLayers()) {
    if (L.type === 'fill') for (const u of [...materialUrls(L.mat), ...channelImageUrls(L)]) need.add(u);
    for (const e of L.mask?.effects || []) if (e.type === 'fill' && e.p.imageUrl) need.add(e.p.imageUrl);
    // decals: their picture and their channel maps (normal, opacity…), for both the image and the text set
    const decalUrls = (d: any) => { const v = d.src?.kind === 'image' && d.src.svg ? vectorOf(d.src.svg) : null; if (v) need.add(vectorUrl(v)); else if (d.src?.kind === 'image' && d.src.url) need.add(d.src.url); for (const maps of Object.values(d.mapsBy || {})) for (const m of Object.values((maps as any) || {})) if ((m as any)?.url) need.add((m as any).url); };
    for (const e of L.mask?.effects || []) for (const d of (e as any).decals || []) decalUrls(d);
    // paths: their alpha and their channel pictures (on the layer and on its mask)
    const pathUrls = (p: any) => { if (p.alpha?.url) need.add(p.alpha.url); for (const m of Object.values(p.maps || {})) if ((m as any)?.url) need.add((m as any).url); };
    for (const e of L.mask?.effects || []) for (const p of (e as any).paths || []) pathUrls(p);
    if (L.type === 'paint') { for (const d of (L as any).decals || []) decalUrls(d); for (const p of L.paths || []) pathUrls(p); }
  }
  return need;
}
export function syncLayerTextures() {
  const need = layerPictures();
  if (S.brush.alpha) need.add(S.brush.alpha.url);
  for (const m of Object.values(S.path.maps || {})) if (m?.url) need.add(m.url);
  if (S.brush.nrm?.url) need.add(S.brush.nrm.url);   // the brush's normal-map picture
  syncTextures(need);
}

// ---------------------------------------------------------------- parameter undo
export interface Snap { json: string; mat: MaterialSource | null; effects: MaskEffect[] | null; mask: Mask | null }
function snapObj(L: Layer) {
  const o: any = { name: L.name, visible: L.visible, chb: L.chb, cho: L.cho };
  if (L.type === 'fill') o.fill = L.fill;
  if (L.type === 'folder') { o.open = L.open; o.passthrough = L.passthrough; }
  if (L.geo) o.geo = L.geo;
  if ((L as any).cfx?.length) o.cfx = (L as any).cfx;
  if ((L as any).tone) o.tone = (L as any).tone;
  if ((L as any).xf) o.xf = (L as any).xf;
  if ((L as any).tag) o.tag = (L as any).tag;
  if (L.mask) o.mask = { enabled: L.mask.enabled, base: L.mask.base, invert: !!L.mask.invert, effects: L.mask.effects.map((e) => ({ id: e.id, type: e.type, name: e.name, visible: e.visible, opacity: e.opacity, blend: e.blend, p: e.p })) };
  return o;
}
export function snap(L: Layer): Snap {
  return { json: JSON.stringify(snapObj(L)), mat: L.type === 'fill' ? L.mat : null, effects: L.mask ? [...L.mask.effects] : null, mask: L.mask };
}
export function applySnap(L: Layer, s: Snap) {
  const o = JSON.parse(s.json);
  L.name = o.name; L.visible = o.visible; L.chb = o.chb; L.cho = o.cho;
  if (L.type === 'fill') { L.fill = o.fill; L.mat = s.mat; L.fillDirty = true; }
  if (L.type === 'folder') { L.open = o.open; L.passthrough = o.passthrough; }
  L.geo = o.geo ? { ...o.geo } : undefined;
  (L as any).cfx = o.cfx ? o.cfx : undefined;
  (L as any).tone = o.tone ? { ...o.tone } : undefined;
  (L as any).xf = o.xf ? { ...o.xf } : undefined;
  (L as any).tag = o.tag || undefined;
  L.mask = s.mask;
  if (L.mask && s.effects && o.mask) {
    L.mask.enabled = o.mask.enabled; L.mask.base = o.mask.base; L.mask.invert = !!o.mask.invert;
    L.mask.effects = s.effects;
    for (const e of L.mask.effects) { const so = o.mask.effects.find((x: any) => x.id === e.id); if (so) Object.assign(e, { name: so.name, visible: so.visible, opacity: so.opacity, blend: so.blend, p: so.p, srcDirty: true, thumbDirty: true }); }
  }
  markMaskDirty(L); bus.emit('layers'); bus.emit('layer-props');
}

// ---------------------------------------------------------------- editing several layers at once
/** Filled in by the selection module: the other layers an edit on `L` should reach (multi-selection, linked twins in other sets). */
export const multiHooks = {
  /** Make this the only selected layer (the layer list's multi-selection lives in multi.ts). */
  selectOnly: (_id: number | null) => {}, targets: (_L: Layer): { L: Layer; set: number | null }[] => [], touchSet: (_i: number) => {} };
interface Mirror { last: any; lastMat: MaterialSource | null; others: { L: Layer; set: number | null; before: Snap }[] }
const SKIP = new Set(['name', 'open', 'id', 'type']);
function diffPaths(a: any, b: any, path: (string | number)[] = [], out: [(string | number)[], any][] = []) {
  if (a === b) return out;
  const isObj = (x: any) => x && typeof x === 'object' && !Array.isArray(x);
  if (isObj(a) && isObj(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!(path.length === 0 && SKIP.has(k)) && !(path[0] === 'mask' && SKIP.has(k))) diffPaths(a[k], b[k], [...path, k], out); return out; }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.some((x) => x && typeof x === 'object')) { a.forEach((x, i) => diffPaths(x, b[i], [...path, i], out)); return out; }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push([path, b]);
  return out;
}
/** Apply one changed value (path into snapObj) to another layer. Returns false when that layer has no such setting. */
function applyPath(X: Layer, src: Layer, path: (string | number)[], v: any) {
  const val = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  let o: any;
  if (path[0] === 'mask') {
    if (!X.mask || !src.mask) return false;
    if (path[1] === 'effects') {
      const i = path[2] as number; const e = X.mask.effects[i]; const se = src.mask.effects[i];
      if (!e || !se || e.type !== se.type || path[3] === 'id' || path[3] === 'name' || path[3] === 'type') return false;
      o = e; path = path.slice(3); e.srcDirty = true; e.thumbDirty = true;
    } else { o = X.mask; path = path.slice(1); }
    X.mask.dirty = true;
  } else if (path[0] === 'fill') { if (X.type !== 'fill') return false; o = X.fill; path = path.slice(1); X.fillDirty = true; }
  else if (path[0] === 'passthrough') { if (X.type !== 'folder') return false; o = X; }
  else o = X;
  for (let k = 0; k < path.length - 1; k++) { o = o?.[path[k]]; if (o == null || typeof o !== 'object') return false; }
  o[path[path.length - 1]] = val; X.thumbDirty = true;
  return true;
}
function syncMirror(p: NonNullable<typeof pending>) {
  const m = p.mirror; if (!m || !m.others.length) return;
  const cur = JSON.parse(JSON.stringify(snapObj(p.L)));
  const ch = diffPaths(m.last, cur);
  const matNow = p.L.type === 'fill' ? p.L.mat : null; const matChanged = p.L.type === 'fill' && matNow !== m.lastMat;
  if (!ch.length && !matChanged) return;
  for (const o of m.others) {
    for (const [path, v] of ch) applyPath(o.L, p.L, path, v);
    if (matChanged && o.L.type === 'fill') { o.L.mat = matNow; o.L.fillDirty = true; }
    if (o.set != null) multiHooks.touchSet(o.set); else markMaskDirty(o.L);
  }
  m.last = cur; m.lastMat = matNow; markAll();
}
/** Called every frame: carries a slider drag on the active layer over to the other selected layers live. */
export function syncMultiEdit() { if (pending) syncMirror(pending); }

let pending: { L: Layer; before: Snap; label: string; timer: (() => void) | null; mirror: Mirror | null } | null = null;
export function commitParamEdit() {
  if (!pending) return;
  syncMirror(pending);
  const { L, before, label, mirror } = pending; pending.timer?.(); pending = null;
  const after = snap(L);
  const others = (mirror?.others || []).map((o) => ({ ...o, after: snap(o.L) })).filter((o) => o.after.json !== o.before.json || o.after.mat !== o.before.mat);
  if (after.json === before.json && after.mat === before.mat && after.mask === before.mask && sameList(after.effects, before.effects) && !others.length) return;
  const removed = (before.effects || []).filter((e) => !(after.effects || []).includes(e));
  const added = (after.effects || []).filter((e) => !(before.effects || []).includes(e));
  const touch = () => { for (const o of others) if (o.set != null) multiHooks.touchSet(o.set); };
  pushHistory(structEntry(others.length ? `${label} (${others.length + 1} layers)` : label,
    () => { applySnap(L, after); for (const o of others) applySnap(o.L, o.after); touch(); },
    () => { applySnap(L, before); for (const o of others) applySnap(o.L, o.before); touch(); }, () => {
    // effects that exist only in a discarded branch can be freed
    for (const e of [...removed, ...added]) if (!L.mask?.effects.includes(e)) disposeEffect(e);
  }));
  syncLayerTextures();
}
const sameList = (a: any[] | null, b: any[] | null) => (a === b) || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
/** Call before changing a layer's parameters; consecutive edits within 700 ms merge into one undo step. */
export function editLayer(L: Layer, label = 'edit layer') {
  if (pending && pending.L !== L) commitParamEdit();
  if (!pending) {
    const others = multiHooks.targets(L).filter((o) => o.L !== L).map((o) => ({ ...o, before: snap(o.L) }));
    pending = { L, before: snap(L), label, timer: null, mirror: others.length ? { last: JSON.parse(JSON.stringify(snapObj(L))), lastMat: L.type === 'fill' ? L.mat : null, others } : null };
  }
  pending.timer?.();
  pending.timer = settled(700, commitParamEdit);
  S.dirty = true;
}
/** One-shot structural change on a layer (mask added, effect removed…) as a single undo step. */
export function layerChange(L: Layer, label: string, fn: () => void) {
  commitParamEdit(); editLayer(L, label); fn(); markMaskDirty(L); commitParamEdit();
  bus.emit('layers'); bus.emit('layer-props');
}

export function setLayerMaterial(L: FillLayer, mat: MaterialSource | null, opts: { resetChannels?: boolean } = {}) {
  editLayer(L, 'material');
  L.mat = mat;
  if (mat && opts.resetChannels !== false) {
    for (const ch of CH) {
      const has = !!mapFor(mat, ch);
      L.fill.ch[ch].useMap = true;
      if (ch === 'color' || ch === 'rough') L.fill.ch[ch].on = true;
      if (ch === 'normal') L.fill.ch.normal.on = has;
      if (ch === 'metal') { L.fill.ch.metal.on = true; if (!has) L.fill.ch.metal.v = 0; }
      if (ch === 'height') L.fill.ch.height.on = has;
      if (ch === 'emis') L.fill.ch.emis.on = has;
      if (ch === 'opacity') L.fill.ch.opacity.on = has;
    }
    if (/^Fill layer/.test(L.name)) L.name = mat.name;
  }
  L.fillDirty = true; L.thumbDirty = true; markAll();
  commitParamEdit();
  bus.emit('layers'); bus.emit('layer-props');
}

// ---------------------------------------------------------------- structure edits (tree aware)
/** Where a new layer goes: above the selection, inside the selection when it is an open folder. */
function insertionPoint(): { list: Layer[]; index: number } {
  const f = findLayer(S.active);
  if (!f) return { list: S.layers, index: S.layers.length };
  if (f.L.type === 'folder' && f.L.open) return { list: f.L.children, index: f.L.children.length };
  return { list: f.list, index: f.index + 1 };
}
/** Quick mask (quickmask.ts): its red layer goes before another is added, and the new layer takes the mask it kept. */
export const quickHooks = { before: (_L: Layer) => {}, take: (_L: Layer) => {} };
export function insertLayer(L: Layer, at?: { list: Layer[]; index: number }, label = 'new layer') {
  normalizeLayer(L); quickHooks.before(L);
  const { list, index } = at || insertionPoint();
  const prev = S.active, prevT = S.target, prevE = S.effect;
  // a new layer becomes the only selected one (Substance deselects the rest)
  const doIt = () => { list.splice(Math.min(index, list.length), 0, L); S.active = L.id; S.target = 'content'; S.effect = null; multiHooks.selectOnly(L.id); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  const undoIt = () => { list.splice(list.indexOf(L), 1); S.active = prev; S.target = prevT; S.effect = prevE; multiHooks.selectOnly(prev); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  doIt(); quickHooks.take(L);
  pushHistory(structEntry(label, doIt, undoIt, () => { if (!findLayer(L.id)) disposeLayer(L); }));
}
/** Remove / insert without history (the caller records one step for many layers). */
export function deleteLayerSilently(L: Layer) { const f = findLayer(L.id); if (f) f.list.splice(f.index, 1); }
export function insertRaw(L: Layer, list: Layer[], index: number) { list.splice(Math.max(0, Math.min(index, list.length)), 0, L); }
export function deleteLayer(L = activeLayer()) {
  if (!L) return;
  const f = findLayer(L.id)!; const { list, index } = f;
  const doIt = () => {
    list.splice(list.indexOf(L), 1);
    const next = list[Math.max(0, index - 1)] || list[0] || (f.parent as Layer | null);
    S.active = next ? next.id : null; S.target = 'content'; S.effect = null; markAll(); bus.emit('layers'); syncLayerTextures();
  };
  const undoIt = () => { list.splice(index, 0, L); S.active = L.id; for (const { L: X } of walk([L])) if (X.type === 'fill') X.fillDirty = true; markMaskDirty(L); bus.emit('layers'); };
  doIt();
  pushHistory(structEntry('delete layer', doIt, undoIt, () => { if (!findLayer(L.id)) disposeLayer(L); }));
}
function cloneMask(m: Mask | null): Mask | null {
  if (!m) return null;
  const nm = newMask(m.base); nm.enabled = m.enabled; nm.invert = !!m.invert;
  nm.effects = m.effects.map((e) => {
    const c = newEffect(e.type, JSON.parse(JSON.stringify(e.p))); c.name = e.name; c.visible = e.visible; c.opacity = e.opacity; c.blend = e.blend;
    if (e.rts.m && c.rts.m) copyInto(e.rts.m, c.rts.m);
    const ps = (e as any).paths as any[] | undefined;
    if ((e as any).prt) { const r = layerRT('mask'); copyInto((e as any).prt, r); (c as any).prt = r; }
    const ds = (e as any).decals as any[] | undefined;
    if (ds?.length) (c as any).decals = ds.map((d) => ({ ...d, id: uid(), c: d.c.clone(), n: d.n.clone(), t: d.t.clone(), uv: { ...d.uv }, ch: JSON.parse(JSON.stringify(d.ch)), src: JSON.parse(JSON.stringify(d.src)), _wrap: undefined, pair: undefined }));
    if (ps?.length) (c as any).paths = ps.map((p) => ({ ...p, id: uid(), anchors: p.anchors.map((a: any) => ({ p: a.p.clone(), n: a.n.clone(), sharp: a.sharp })), brush: { ...p.brush }, ch: JSON.parse(JSON.stringify(p.ch)), opts: { ...p.opts }, text: p.text ? { ...p.text } : undefined, _pc: undefined }));
    return c;
  });
  return nm;
}
export function cloneLayer(L: Layer): Layer {
  const id = uid();
  const base = { id, name: L.name + ' copy', visible: L.visible, chb: { ...L.chb }, cho: { ...L.cho }, mask: cloneMask(L.mask), thumbDirty: true, geo: L.geo ? { ...L.geo } : undefined, cfx: (L as any).cfx ? JSON.parse(JSON.stringify((L as any).cfx)) : undefined, tone: (L as any).tone ? { ...(L as any).tone } : undefined, xf: (L as any).xf ? { ...(L as any).xf } : undefined, tag: (L as any).tag } as any;
  if (L.type === 'paint') {
    const C: PaintLayer = { ...base, type: 'paint', rt: {} };
    for (const k in L.rt) { const nu = layerRT(k); copyInto(L.rt[k as Ch]!, nu); C.rt[k as Ch] = nu; }
    const decals = (L as any).decals as any[] | undefined;
    if (L.paths?.length || decals?.length) {
      C.paths = (L.paths || []).map((ps) => ({ ...ps, id: uid(), anchors: ps.anchors.map((a) => ({ p: a.p.clone(), n: a.n.clone(), sharp: a.sharp })), brush: { ...ps.brush }, ch: JSON.parse(JSON.stringify(ps.ch)), opts: { ...ps.opts }, text: (ps as any).text ? { ...(ps as any).text } : undefined, _pc: undefined } as any));
      (C as any).decals = (decals || []).map((d) => ({ ...d, id: uid(), c: d.c.clone(), n: d.n.clone(), t: d.t.clone(), uv: { ...d.uv }, ch: JSON.parse(JSON.stringify(d.ch)), src: JSON.parse(JSON.stringify(d.src)), _wrap: undefined }));
      C.prt = {}; for (const k in L.prt || {}) { const nu = layerRT(k); copyInto(L.prt![k as Ch]!, nu); C.prt[k as Ch] = nu; }
    }
    return C;
  }
  if (L.type === 'fill') return { ...base, type: 'fill', fill: JSON.parse(JSON.stringify(L.fill)), mat: L.mat, fillRT: {}, fillDirty: true };
  return { ...base, type: 'folder', children: L.children.map(cloneLayer), open: L.open, passthrough: L.passthrough };
}
export function duplicateLayer(L = activeLayer()) {
  if (!L) return;
  const f = findLayer(L.id)!;
  insertLayer(cloneLayer(L), { list: f.list, index: f.index + 1 }, 'duplicate layer');
}
/** Move a layer to list[index] (lists are folder children or the root). */
export function moveLayer(L: Layer, toList: Layer[], toIndex: number) {
  const f = findLayer(L.id); if (!f) return;
  if (L.type === 'folder' && [...walk(L.children)].some((x) => x.L.type === 'folder' && (x.L as FolderLayer).children === toList)) return;
  if (L.type === 'folder' && L.children === toList) return;
  const from = f.list, fromIndex = f.index;
  const doIt = () => { from.splice(from.indexOf(L), 1); toList.splice(Math.max(0, Math.min(toIndex, toList.length)), 0, L); markAll(); bus.emit('layers'); };
  const undoIt = () => { toList.splice(toList.indexOf(L), 1); from.splice(fromIndex, 0, L); markAll(); bus.emit('layers'); };
  if (from === toList && fromIndex < toIndex) toIndex--;
  doIt(); pushHistory(structEntry('move layer', doIt, undoIt));
}
/** Wrap the selected layer in a new folder. */
export function groupIntoFolder(L = activeLayer()) {
  const F = newFolder('Folder'); F.open = true;   // the layers just grouped stay in sight
  if (!L) { F.open = false; insertLayer(F, undefined, 'new folder'); return; }
  const f = findLayer(L.id)!; const list = f.list; const index = f.index;
  const doIt = () => { list.splice(list.indexOf(L), 1, F); F.children = [L]; S.active = F.id; markAll(); bus.emit('layers'); };
  const undoIt = () => { list.splice(list.indexOf(F), 1, L); F.children = []; S.active = L.id; markAll(); bus.emit('layers'); };
  void index; doIt(); pushHistory(structEntry('group into folder', doIt, undoIt));
}
export function copyInto(src: THREE.WebGLRenderTarget, dst: THREE.WebGLRenderTarget) {
  const u = matCopy.uniforms; u.uSrc.value = src.texture; u.uFlipV.value = 0; u.uLin.value = 0; u.uMode.value = 0; pass(matCopy, dst);
}

/** Replace pixel targets held in `holder` (a layer's rt map or a paint effect's rts) in one undoable step. */
export function pixelEdit(L: Layer, holder: Record<string, RT | undefined>, keys: string[], label: string, fn: (key: string, oldRT: RT, newRT: RT) => void, effect?: MaskEffect) {
  const e = { type: 'pixels' as const, layer: L, holder, effect, rts: {} as Record<string, RT>, label };
  for (const k of keys) {
    const old = holder[k]; if (!old) continue;
    const nu = layerRT(k === 'm' ? 'mask' : k); fn(k, old, nu); holder[k] = nu; e.rts[k] = old;
  }
  pushHistory(e as any); L.thumbDirty = true;
  if (effect) { effect.thumbDirty = true; markMaskDirty(L); } else markDirty(keys as Ch[]);
  bus.emit('layers');
}
export function clearLayer(L = activeLayer()) {
  if (!L || L.type !== 'paint') return;
  pixelEdit(L, L.rt as any, Object.keys(L.rt), 'clear layer', (_k, _o, nu) => fillRT(nu, [0, 0, 0, 0]));
}

/** Wipe what was painted into mask paint effects (one undo step each), keeping the effects. */
export function clearMaskPaint(L: Layer, only?: MaskEffect) {
  for (const e of only ? [only] : L.mask?.effects || []) if (e.type === 'paint' && e.rts.m) pixelEdit(L, e.rts as any, ['m'], 'clear mask paint', (_k, _o, nu) => fillRT(nu, [0, 0, 0, 0]), e);
}

// ---------------------------------------------------------------- thumbnails
const TH0 = 40;
const thumbRTs = new Map<number, ReturnType<typeof makeRT>>();
function thumbDraw(tex: THREE.Texture, mode: number, TH: number) {
  let thumbRT = thumbRTs.get(TH); if (!thumbRT) { thumbRT = makeRT(TH, TH); thumbRTs.set(TH, thumbRT); }
  const u = matCopy.uniforms; u.uSrc.value = tex; u.uFlipV.value = 0; u.uLin.value = 0; u.uMode.value = mode; u.uChan.value = 0;
  pass(matCopy, thumbRT); return thumbRT;
}
export function rtToCanvas(tex: THREE.Texture, mode: number, cv?: HTMLCanvasElement, alphaBg = false, TH = TH0) {
  const px = readRT(thumbDraw(tex, mode, TH), TH, TH);
  const c = cv || document.createElement('canvas'); c.width = TH; c.height = TH;
  return thumbFill(c, px, alphaBg, TH);
}
/** The layer list's thumbnails are read back without holding up the frame: the picture is drawn now, its pixels arrive
 *  a frame or two later (the canvas keeps its last picture until then), and the list is told once they are all in. */
let thumbsOut = 0;
function rtToCanvasLater(tex: THREE.Texture, mode: number, cv?: HTMLCanvasElement, alphaBg = false, TH = TH0) {
  const c = cv || Object.assign(document.createElement('canvas'), { width: TH, height: TH });
  const R = renderer as any; if (!R.readRenderTargetPixelsAsync) return rtToCanvas(tex, mode, c, alphaBg, TH);
  const rt = thumbDraw(tex, mode, TH); const px = new Uint8Array(TH * TH * 4); const n = ((c as any).__n = ((c as any).__n || 0) + 1);
  thumbsOut++;
  const done = () => { if (--thumbsOut === 0) bus.emit('thumbs'); };
  (R.readRenderTargetPixelsAsync(rt, 0, 0, TH, TH, px) as Promise<unknown>).then(() => { if ((c as any).__n === n) { if (c.width !== TH) { c.width = TH; c.height = TH; } thumbFill(c, px, alphaBg, TH); } done(); }, done);
  return c;
}
function thumbFill(c: HTMLCanvasElement, px: Uint8Array, alphaBg: boolean, TH: number) {
  const ctx = c.getContext('2d')!; const img = ctx.createImageData(TH, TH);
  for (let y = 0; y < TH; y++) for (let x = 0; x < TH; x++) {
    const s = ((TH - 1 - y) * TH + x) * 4, d = (y * TH + x) * 4;
    let r = px[s], g = px[s + 1], b = px[s + 2]; const a = alphaBg ? px[s + 3] / 255 : 1;
    if (alphaBg) { const bg = ((((x * 10) / TH) | 0) + (((y * 10) / TH) | 0)) & 1 ? 70 : 52; r = r * a + bg * (1 - a); g = g * a + bg * (1 - a); b = b * a + bg * (1 - a); }
    img.data[d] = r; img.data[d + 1] = g; img.data[d + 2] = b; img.data[d + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
function swatch(cv: HTMLCanvasElement | undefined, color: string, TH = TH0) { const c = cv || document.createElement('canvas'); c.width = c.height = TH; const ctx = c.getContext('2d')!; ctx.fillStyle = color; ctx.fillRect(0, 0, TH, TH); return c; }
/** Redraw the layer stack thumbnails that changed. Each is read back from the GPU (which waits for it), so only a
 *  handful are done per call; returns true when some are left for the next call. */
export function updateThumbs(budget = 6): boolean {
  let changed = false; let left = budget;
  for (const L of allLayers()) {
    if (left <= 0) break;
    if (L.mask) for (const e of L.mask.effects) if (e.thumbDirty && left > 0) {
      e.thumbDirty = false; changed = true; left--;
      const t = e.rts.m || e.src; if (t) e.thumb = rtToCanvasLater(t.texture, e.rts.m ? 0 : 1, e.thumb, !!e.rts.m);
    }
    if (!L.thumbDirty || left <= 0) continue;
    L.thumbDirty = false; changed = true; left -= L.mask ? 2 : 1;
    if (L.type === 'paint') L.thumb = rtToCanvasLater(L.rt.color!.texture, 0, L.thumb, true);
    else if (L.type === 'fill') L.thumb = L.fillRT.color ? rtToCanvasLater(L.fillRT.color.texture, 0, L.thumb) : swatch(L.thumb, L.fill.ch.color.on ? fillColorHex(L) : '#3a3a3a');
    if (L.mask) L.mask.thumb = rtToCanvasLater(L.mask.rt.texture, 1, L.mask.thumb);
  }
  if (changed) bus.emit('thumbs');
  return left <= 0 && allLayers().some((L) => L.thumbDirty || L.mask?.effects.some((e) => e.thumbDirty));
}
export const thumbSize = TH0;
/** A large picture of a layer's content, its mask or one mask effect (rendered fresh, for the hover preview). */
export function layerPreview(L: Layer, what: 'content' | 'mask' | number, size = 256): HTMLCanvasElement | null {
  if (what === 'mask') return L.mask ? rtToCanvas(L.mask.rt.texture, 1, undefined, false, size) : null;
  if (typeof what === 'number') { const e = L.mask?.effects.find((x) => x.id === what); const t = e && (e.rts.m || e.src); return t ? rtToCanvas(t.texture, e!.rts.m ? 0 : 1, undefined, !!e!.rts.m, size) : null; }
  if (L.type === 'paint') return rtToCanvas(L.rt.color!.texture, 0, undefined, true, size);
  if (L.type === 'fill') return L.fillRT.color ? rtToCanvas(L.fillRT.color.texture, 0, undefined, false, size) : swatch(undefined, L.fill.ch.color.on ? fillColorHex(L) : '#3a3a3a', size);
  return null;
}
export const resNow = () => RES;
