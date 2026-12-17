// Live paths, like Substance's "paint along path": each path is kept in its paint layer with the brush and
// material it was made with. Editing a point, the curve or the brush settings repaints it straight away.
// Path paint lives in its own textures (L.prt) composited under the layer's brush strokes; erase paths in
// L.perase; paths on masks live on the mask's paint effect.
import { useToolProfile } from '../painting/toolprofiles';
import { arcJSON, arcOf, arcFromJSON, setArc, clearXform } from './pathshape';
import * as THREE from 'three';
import { S, S0, PaintLayer, PathStroke, PathMode, PAINT_CH, Ch, Layer, MaskEffect, activeLayer, activeEffect, allLayers, setHooks } from '../core/state';
import { M } from '../core/model';
import { G, layerRT, markDirty, markAll, requestRender } from '../core/core';
import { fillRT, newUid, pixelEdit, copyInto } from '../layers/layers';
import { pass, RT, makeRT } from '../gl/gpu';
import { matCommit, matUnder, passMat, matBlur } from '../gl/shaders';
import { symActive } from '../painting/symmetry';
import { live, path, pathCurve, pathDabs, snapToSurface, smudgeAlong, flushDabs, chValue, symVariants, brushRadiusAt, pathHooks, Anchor, pathSnap, maskTarget } from '../painting/stroke';
import { pushHistory, structEntry, beginGroup, endGroup, bumpRev } from '../core/history';
import { bus } from '../util';
import { getTex } from '../core/textures';
import { drawStrip, curveLength } from './pathstrip';

export const pathEdit = { layer: null as Layer | null, ps: null as PathStroke | null, fresh: false }; // fresh: still being drawn (clicks add points)
const brushKeys = ['size', 'hardness', 'flow', 'opacity', 'spacing', 'angle', 'stretch', 'skew', 'angleJitter', 'followPath', 'sizeJitter', 'flowJitter', 'posJitter', 'maskValue'] as const;
const snapBrush = () => Object.fromEntries(brushKeys.map((k) => [k, (S.brush as any)[k]]));
const snapOpts = () => ({ mode: S.path.mode, closed: S.path.closed, dash: 0, gap: S.path.gap, taperStart: S.path.taperStart, taperEnd: S.path.taperEnd, erase: S.path.erase,
  fill: S.path.mode === 'fill', outline: S.path.mode !== 'fill' || S.path.fillStroke, stampGap: S.path.stampGap, fillStroke: S.path.fillStroke, strokeOffset: S.path.strokeOffset, mapTile: S.path.mapTile,
  ribbon: S.path.ribbon, orient: S.path.orient, rot: S.path.rot ?? 0, flipImg: S.path.flipImg, tileScale: S.path.tileScale, crack: { ...S.path.crack },
  combine: S.path.combine, feather: S.path.feather, expand: S.path.expand, invert: S.path.invert, strokeStyle: S.path.strokeStyle, dashLen: S.path.dashLen, dashGap: S.path.dashGap,
  profile: S.path.profile, capStart: S.path.capStart, capEnd: S.path.capEnd });
/** Text along the path (its Text mode): a copy of the text settings. */
const snapText = () => (S.path.mode === 'text' ? { ...S.path.textStyle } : undefined);
const snapMaps = () => JSON.parse(JSON.stringify(S.path.maps || {}));
/** What a path does, for paths made before the modes (from its old switches). */
export function modeOf(ps: { opts: PathStroke['opts']; text?: unknown }): PathMode {
  const o = ps.opts as any; if (o.mode) return o.mode;
  if (ps.text) return 'text';
  if (o.fill) return 'fill';
  if (o.dash > 0) return 'ribbon';
  return 'paint';
}
/** A path's settings into the Path tool's (selecting a path, undo). */
function loadPathSettings(ps: PathStroke) {
  const o: any = ps.opts; const mode = modeOf(ps as any);
  Object.assign(S.path, { erase: false, fill: false, outline: true, stampGap: 1, fillStroke: false, strokeOffset: 0, mapTile: 1, ribbon: 'stamps', orient: 0, rot: 0, flipImg: false, tileScale: 1,
    combine: 'add', feather: 0, expand: 0, invert: false, strokeStyle: 'solid', dashLen: 2, dashGap: 1, profile: 'none', capStart: 'none', capEnd: 'none' }, o, { mode });
  S.path.crack = { ...S0.path.crack, ...(o.crack || {}) };
  if (mode === 'ribbon' && !o.stampGap && o.dash > 0) S.path.stampGap = Math.max(0.2, (o.dash + o.gap) / Math.max(0.2, o.dash));   // old dashes
  if (mode === 'fill' && o.mode === undefined) S.path.fillStroke = o.outline !== false;
  S.path.maps = JSON.parse(JSON.stringify(ps.maps || {}));
  const tx = (ps as any).text; S.path.textOn = !!tx; if (tx) S.path.textStyle = { ...tx };
  // text from before it had its own size: the size it showed at (from the brush), so nothing jumps
  if (tx && tx.size == null) { const bb = M.model?.bbox; const diag = bb ? bb.getSize(new THREE.Vector3()).length() : 1; S.path.textStyle.size = +((ps.radius * 2) / diag * 100).toFixed(2); S.path.textStyle.fit = true; }
}

// ---------------------------------------------------------------- where paths live
// On a paint layer's content (L.paths) or on a mask's paint effect (e.paths), so every path stays live:
// paint and erase on paint layers, and black / white on masks (fill layers paint through their mask).
export interface PathHome { L: Layer; e: MaskEffect | null; list: PathStroke[] }
export function homeOf(ps: PathStroke): PathHome | null {
  for (const L of allLayers()) {
    if (L.type === 'paint' && L.paths?.includes(ps)) return { L, e: null, list: L.paths };
    for (const e of L.mask?.effects || []) if ((e as any).paths?.includes(ps)) return { L, e, list: (e as any).paths };
  }
  return null;
}
/** The home for paths on the selected layer and target; `create` adds the mask / paint effect a mask path needs. */
export function currentHome(create = false): PathHome | null {
  const L = activeLayer(); if (!L) return null;
  if (L.type === 'paint' && S.target === 'content') { if (!L.paths) L.paths = []; return { L, e: null, list: L.paths }; }
  if (L.type === 'folder' && S.target === 'content') return null;
  let e = activeEffect(); if (!e || e.type !== 'paint') e = L.mask ? [...L.mask.effects].reverse().find((x) => x.type === 'paint') || null : null;
  if (!e && create) e = maskTarget(L);
  if (!e) return null;
  const pe = e as any; if (!pe.paths) pe.paths = [];
  return { L, e, list: pe.paths };
}
/** Paths can be live on any paint layer, fill layer or mask. */
export const canLivePath = () => { const L = activeLayer(); return !!L && !(L.type === 'folder' && S.target === 'content'); };

// ---------------------------------------------------------------- rendering
const pendingLayers = new Set<Layer>();
export function schedulePaths(L: Layer | null) { if (L) { pendingLayers.add(L); requestRender(); } }
/** While a point or a whole path is dragged, repaint at most ~12 times a second so the drag stays smooth. */
export const pathGate = { dragging: false, last: 0 };
/** Called every frame by the viewport (not while a brush stroke is running), and when a texture set becomes the one being
 *  worked on (`all`: at once). Only layers of that set can be drawn: the mesh, size and masks are its own. A picture that
 *  arrives for another set's decal leaves it waiting, and that set is brought up to date when its turn comes. */
export function flushPathRenders(now = performance.now(), all = false) {
  if (live.stroke || !pendingLayers.size) return;
  if (!all && pathGate.dragging && now - pathGate.last < 80) return;
  const t0 = performance.now(), here = new Set(allLayers());
  for (const L of [...pendingLayers]) {
    // off the list first: whatever asks for it again while it is drawn counts
    if (here.has(L)) { pendingLayers.delete(L); renderLayerPaths(L); } else setHooks.elsewhere(L);
  }
  pathGate.last = performance.now() + Math.max(0, performance.now() - t0 - 40); // slow GPUs wait longer between repaints
}

export function renderLayerPaths(L: Layer) {
  // mask paint effects with paths
  for (const e of L.mask?.effects || []) {
    const pe = e as any;
    if (pe.paths?.length || pe.decals?.length) {
      if (!pe.prt) pe.prt = layerRT('mask');
      fillRT(pe.prt, [0, 0, 0, 0]);
      const ds = (pe.decals || []).filter((d: any) => d.visible); if (ds.length) decalHooks.renderMask(L, pe.prt, ds); // decals under the paths
      renderMaskPaths(L, pe.prt, (pe.paths || []).filter((p: PathStroke) => p.visible), false);
    }
    else if (pe.prt) { pe.prt.dispose(); pe.prt = undefined; }
    if (pe.paths || pe.decals || pe.prt === undefined) { e.thumbDirty = true; if (L.mask) L.mask.dirty = true; }
  }
  if (L.mask) markAll();
  if (L.type !== 'paint') return;
  const decals = (L as any).decals as any[] | undefined;
  const paint = (L.paths || []).filter((p) => p.visible && !p.opts.erase), erase = (L.paths || []).filter((p) => p.visible && p.opts.erase);
  if (!paint.length && !decals?.length) { if (L.prt) { for (const k in L.prt) L.prt[k as Ch]?.dispose(); L.prt = undefined; } }
  else { if (!L.prt) L.prt = {}; renderPathsInto(L, L.prt, paint, (decals || []).filter((d) => d.visible)); }
  const r = L as any;
  if (erase.length) { if (!r.perase) r.perase = layerRT('mask'); renderCoverage(L, r.perase, erase); }
  else if (r.perase) { r.perase.dispose(); r.perase = undefined; }
  bumpRev(L);   // masks that use this layer's paint (Layer as mask) pick up its decals and paths at once
  // generators on a decal layer follow its decal: they redraw when it moves or changes
  if ((L as any).decalLayer && L.mask) { let any = false; for (const e of L.mask.effects) if (e.type === 'generator' && !e.p.inSrc) { e.srcDirty = true; any = true; } if (any) L.mask.dirty = true; }
  L.thumbDirty = true; markDirty(PAINT_CH);
}
/** A project closes: nothing of it is drawn any more. */
export const forgetPathRenders = () => { pendingLayers.clear(); waitingTex.clear(); };
/** Hook for the decal module: draws a layer's decals into a holder (under the paths). */
export const decalHooks = { render: (_L: PaintLayer, _holder: Partial<Record<Ch, RT>>, _list: any[]) => {}, renderMask: (_L: Layer, _target: RT, _list: any[]) => {} };
/** A path's symmetry copy: its points mirrored / turned (kept on the path so text layout caches survive). A mirror
 *  also reverses the point order, so text along the copy still reads the right way round. */
function mirroredPath(ps: PathStroke, m: THREE.Matrix4, i: number): PathStroke {
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  let A = ps.anchors.map((a) => ({ p: a.p.clone().applyMatrix4(m), n: a.n.clone().applyMatrix3(nm).normalize(), sharp: a.sharp }));
  if (m.determinant() < 0) A = A.reverse();
  const cache = ((ps as any)._copies ||= []) as any[];
  const c = cache[i] || (cache[i] = {});
  Object.assign(c, ps, { anchors: A, _pc: c._pc, _copies: undefined });
  return c as PathStroke;
}
/** A closed curve pushed outwards over the surface by `dist` (the Fill mode's line, set apart from the shape). */
function offsetCurve(pts: THREE.Vector3[], dist: number): THREE.Vector3[] {
  if (Math.abs(dist) < 1e-9 || pts.length < 3) return pts;
  const c = new THREE.Vector3(); pts.forEach((p) => c.add(p)); c.multiplyScalar(1 / pts.length);
  const n = pts.length; const out: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i]; const sn = snapToSurface(p); const nrm = sn ? sn.n : new THREE.Vector3(0, 1, 0);
    const t = pts[(i + 1) % n].clone().sub(pts[(i - 1 + n) % n]);
    const side = t.clone().cross(nrm); if (side.lengthSq() < 1e-16) { out.push(p.clone()); continue; }
    side.normalize(); if (side.dot(p.clone().sub(c)) < 0) side.negate();
    const q = p.clone().addScaledVector(side, dist); const s2 = snapToSurface(q); out.push(s2 ? s2.p : q);
  }
  return out;
}
/** Coverage of one path in G.stroke, by its mode: brush dabs along it (Paint), its alpha stamped along it (Ribbon),
 *  its inside with an optional line pushed outwards (Fill), or text along it (Text). Smudge paths paint nothing. */
function strokeCoverage(L: Layer, ps: PathStroke) {
  fillRT(G.stroke, [0, 0, 0, 0]);
  const mode = modeOf(ps as any); const o: any = ps.opts;
  if (mode === 'smudge') return;
  const text = mode === 'text' ? (ps as any).text : null;
  let dabs: any[] = [];
  const strip = mode === 'ribbon' && (o.ribbon === 'tile' || o.ribbon === 'stretch' || o.ribbon === 'crack');
  if (mode === 'paint') dabs = pathDabs(pathCurve(ps.anchors, o.closed), { taperStart: o.taperStart, taperEnd: o.taperEnd, radius: ps.radius, closed: o.closed, profile: o.profile,
    dash: o.strokeStyle === 'dash' ? Math.max(0.05, o.dashLen ?? 2) : 0, gap: o.dashGap ?? 1, dots: o.strokeStyle === 'dots' ? Math.max(0.2, (o.dashGap ?? 1) + 1) : 0 });
  else if (mode === 'ribbon' && !strip) {
    // one stamp of the alpha every (size × gap) along the path, each turned with it
    // Rotation turns every stamp further (on top of the brush's own angle)
    const keep = S.brush.spacing, keepA = S.brush.angle; S.brush.spacing = Math.max(0.1, 2 * (o.stampGap ?? 1)); S.brush.angle = (keepA || 0) + (o.rot || 0);
    try { dabs = pathDabs(pathCurve(ps.anchors, o.closed), { taperStart: o.taperStart, taperEnd: o.taperEnd, radius: ps.radius, closed: o.closed }); } finally { S.brush.spacing = keep; S.brush.angle = keepA; }
  } else if (mode === 'fill' && o.fillStroke && ps.anchors.length >= 2) {
    const ring = pathCurve(ps.anchors, true); const closedRing = ring.length > 2 ? [...offsetCurve(ring, (o.strokeOffset || 0) * ps.radius * 2)] : ring;
    if (closedRing.length > 2) closedRing.push(closedRing[0].clone());
    dabs = pathDabs(closedRing, { radius: ps.radius, closed: true });
  }
  // mirrored like a brush stroke when symmetry was on while it was drawn (the symmetry is kept with the path)
  const variants = (ps as any).sym ? symVariants((ps as any).sym) : [new THREE.Matrix4()];
  live.stroke = { layer: L, mode: 'paint', modeCode: 0, keys: [], chs: [], values: {}, opacity: 1, variants, useDepth: false,
    pending: dabs, any: false, alpha: alphaTex(ps, L), alphaA: !!ps.alpha?.useAlphaChannel, effect: null, maskValue: 1, holder: {} as any, pending2: [] };
  flushDabs(); live.stroke = null;
  // text and the filled inside are drawn once per symmetry copy (the dabs are mirrored by flushDabs)
  variants.forEach((m, i) => {
    const P = i === 0 ? ps : mirroredPath(ps, m, i);
    if (text) pathHooks2.text(L as PaintLayer, P, G.stroke);
    if (strip) ribbonStrip(L, P, G.stroke);
    if (mode === 'fill' && ps.anchors.length >= 3) pathHooks2.fill(L, o.expand ? expandedPath(P, o.expand * ps.radius * 2) : P, G.stroke);
    if (mode === 'paint' && !o.closed && (o.capStart && o.capStart !== 'none' || o.capEnd && o.capEnd !== 'none')) drawCaps(L, P);
  });
  // a vector mask's edge: soft (feather) and / or turned inside out (invert)
  if (o.feather > 0) featherStroke(o.feather);
  if (o.invert) invertStroke();
}
/** A closed path pushed out (or in, negative) over the surface: the Fill mode's Expand. */
function expandedPath(ps: PathStroke, dist: number): PathStroke {
  const ring = offsetCurve(pathCurve(ps.anchors, true), dist);
  return { ...ps, anchors: ring.map((p) => { const sn = snapToSurface(p); return { p: sn ? sn.p : p, n: sn ? sn.n : new THREE.Vector3(0, 1, 0), sharp: true }; }) } as PathStroke;
}
/** Arrowheads, round or bar caps at an open path's ends (filled shapes laid flat on the surface). */
function drawCaps(L: Layer, ps: PathStroke) {
  const o: any = ps.opts; const pts = pathCurve(ps.anchors, false); if (pts.length < 2) return;
  const total = curveLength(pts); const r = ps.radius;
  const back = (fromEnd: boolean, dist: number) => {   // a point `dist` back along the curve from an end
    const seq = fromEnd ? [...pts].reverse() : pts; let acc = 0;
    for (let i = 1; i < seq.length; i++) { const d = seq[i].distanceTo(seq[i - 1]); if (acc + d >= dist) return seq[i - 1].clone().lerp(seq[i], (dist - acc) / Math.max(1e-12, d)); acc += d; }
    return seq[seq.length - 1].clone();
  };
  const one = (cap: string, atEnd: boolean) => {
    if (!cap || cap === 'none') return;
    const tip = (atEnd ? pts[pts.length - 1] : pts[0]).clone(); const sn = snapToSurface(tip); if (!sn) return;
    const dir = tip.clone().sub(back(atEnd, Math.min(total * 0.5, r * 3))).normalize(); const side = dir.clone().cross(sn.n).normalize();
    let poly: THREE.Vector3[] = [];
    if (cap === 'arrow') { const len = r * 5, w = r * 3; poly = [tip.clone().addScaledVector(dir, len * 0.55), tip.clone().addScaledVector(dir, -len * 0.45).addScaledVector(side, w), tip.clone().addScaledVector(dir, -len * 0.45).addScaledVector(side, -w)]; }
    else if (cap === 'round') { for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; poly.push(tip.clone().addScaledVector(dir, Math.cos(a) * r * 1.8).addScaledVector(side, Math.sin(a) * r * 1.8)); } }
    else if (cap === 'bar') { const w = r * 3.2, d = r * 0.7; poly = [tip.clone().addScaledVector(side, w).addScaledVector(dir, d), tip.clone().addScaledVector(side, -w).addScaledVector(dir, d), tip.clone().addScaledVector(side, -w).addScaledVector(dir, -d), tip.clone().addScaledVector(side, w).addScaledVector(dir, -d)]; }
    const anchors = poly.map((p) => { const s2 = snapToSurface(p); return { p: s2 ? s2.p : p, n: s2 ? s2.n : sn.n.clone(), sharp: true }; });
    pathHooks2.fill(L, { ...ps, anchors, opts: { ...ps.opts, closed: true } } as PathStroke, G.stroke);
  };
  one(o.capStart, false); one(o.capEnd, true);
}
let featherTmp: RT | null = null;
function featherStroke(px: number) {
  if (!featherTmp || featherTmp.width !== G.stroke.width) { featherTmp?.dispose(); featherTmp = makeRT(G.stroke.width, G.stroke.height); }
  const u = matBlur.uniforms; u.uRadius.value = Math.min(64, px);
  u.uSrc.value = G.stroke.texture; u.uDir.value.set(1 / G.stroke.width, 0); pass(matBlur, featherTmp);
  u.uSrc.value = featherTmp.texture; u.uDir.value.set(0, 1 / G.stroke.height); pass(matBlur, G.stroke);
}
const matInvertCov = passMat(`uniform sampler2D uT; varying vec2 vUv; void main(){ float k = 1.0 - clamp(texture2D(uT, vUv).r, 0.0, 1.0); gl_FragColor = vec4(k, k, k, k); }`, { uT: { value: null } });
function invertStroke() {
  if (!featherTmp || featherTmp.width !== G.stroke.width) { featherTmp?.dispose(); featherTmp = makeRT(G.stroke.width, G.stroke.height); }
  copyInto(G.stroke, featherTmp); matInvertCov.uniforms.uT.value = featherTmp.texture; pass(matInvertCov, G.stroke);
}
/** How a path's paint meets what the paths below it painted (vector booleans): add, subtract, intersect, exclude. */
const combineMode = (ps: PathStroke) => ({ add: 0, subtract: 1, intersect: 4, exclude: 5 } as Record<string, number>)[(ps.opts as any).combine || 'add'] ?? 0;
/** The Ribbon type's strip: the alpha laid along the curve, tiled (each tile as long as the picture is wide for the
 *  ribbon's width, times Tile length, with Spacing between) or stretched over the whole path. A closed path gets a
 *  whole number of tiles, so the join does not show. */
function ribbonStrip(L: Layer, ps: PathStroke, target: RT) {
  const o: any = ps.opts; const closed = !!o.closed;
  const pts = pathCurve(ps.anchors, closed); if (pts.length < 2) return;
  if (o.ribbon === 'crack') { drawStrip(pts, closed, target, { width: ps.radius * 2, mode: 3, tex: null, crack: { ...S0.path.crack, ...(o.crack || {}) } }); return; }
  const tex = alphaTex(ps, L) as THREE.Texture | null; const im: any = tex?.image;
  const aspect = im?.width && im?.height ? im.width / im.height : 1;
  const width = ps.radius * 2; const orient = o.orient ?? 0;
  const natural = (orient >= 2 ? width / aspect : width * aspect) * Math.max(0.05, o.tileScale ?? 1);
  const total = curveLength(pts);
  let len = natural, period = natural * Math.max(1, o.stampGap ?? 1);
  if (closed && o.ribbon === 'tile') { const n = Math.max(1, Math.round(total / period)); const k = total / n / period; period *= k; len *= k; }
  drawStrip(pts, closed, target, { width, mode: o.ribbon === 'stretch' ? 2 : 1, len, period, orient, rot: o.rot || 0, flip: !!o.flipImg, useAlpha: tex ? !!ps.alpha?.useAlphaChannel : true, tex });
}
// a channel picture tiled over the UV square (what a path paints instead of the channel's plain value)
const matTile = passMat(`uniform sampler2D uT; uniform float uTile; varying vec2 vUv; void main(){ vec4 t = texture2D(uT, fract(vUv*uTile)); gl_FragColor = vec4(t.rgb, 1.0); }`, { uT: { value: null }, uTile: { value: 1 } });
let tileRT: RT | null = null;
function tiledMap(url: string, tile: number): THREE.Texture | null {
  const t = getTex(url); if (!t) return null;
  if (!tileRT || tileRT.width !== G.stroke.width) { tileRT?.dispose(); tileRT = makeRT(G.stroke.width, G.stroke.height); }
  matTile.uniforms.uT.value = t; matTile.uniforms.uTile.value = Math.max(0.05, tile); pass(matTile, tileRT); return tileRT.texture;
}
/** Paint the given paths (and decals) of a layer into `holder` (cleared first). */
export function renderPathsInto(L: PaintLayer, holder: Partial<Record<Ch, RT>>, paths: PathStroke[], decals: any[] = []) {
  for (const c of PAINT_CH) { if (!holder[c]) holder[c] = layerRT(c); fillRT(holder[c]!, [0, 0, 0, 0]); }
  // decal normal maps: their texture is cleared too, and let go once no decal has one
  if (holder.normal) { if (decals.some((d: any) => d.mapsBy?.[d.src.kind]?.normal)) fillRT(holder.normal, [0, 0, 0, 0]); else { holder.normal.dispose(); delete holder.normal; } }
  if (decals.length) decalHooks.render(L, holder, decals);
  const keepBrush = { ...S.brush }; const keepCh = S.ch;
  for (const ps of paths) {
    if (ps.anchors.length < 2) continue;
    Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); S.ch = ps.ch;
    const keys = PAINT_CH.filter((c) => (ps.ch as any)[c]?.on);
    if (!keys.length) continue;
    const values: Record<string, number[]> = {}; for (const c of PAINT_CH) values[c] = chValue(c, (ps.ch as any)[c]);
    strokeCoverage(L, ps);
    const u = matCommit.uniforms; u.uStroke.value = G.stroke.texture; u.uOpacity.value = ps.brush.opacity ?? 1; u.uMode.value = combineMode(ps);
    for (const k of keys) {
      const old = holder[k as Ch]!; const nu = layerRT(k);
      // a picture for this channel: its color (base color) or its brightness (the others), else the plain value
      const pm = (ps.maps as any)?.[k]; const mt = pm?.url ? tiledMap(pm.url, (ps.opts as any).mapTile ?? 1) : null;
      if (pm?.url && !mt) waitingTex.add(L);
      u.uSrcTex.value = mt; u.uSrcMode.value = mt ? (k === 'color' ? 1 : 3) : 0; u.uSrcOff.value.set(0, 0);
      u.uOld.value = old.texture; u.uVal.value.fromArray(values[k]); pass(matCommit, nu); old.dispose(); holder[k as Ch] = nu;
    }
    u.uSrcTex.value = null; u.uSrcMode.value = 0;
  }
  Object.assign(S.brush, keepBrush); S.ch = keepCh;
}
/** Where erase paths take paint away (alpha = coverage). */
function renderCoverage(L: Layer, target: RT, paths: PathStroke[]) {
  fillRT(target, [0, 0, 0, 0]);
  const keepBrush = { ...S.brush };
  for (const ps of paths) {
    if (ps.anchors.length < 2) continue;
    Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); strokeCoverage(L, ps);
    const nu = layerRT('mask'); const u = matCommit.uniforms; u.uStroke.value = G.stroke.texture; u.uOpacity.value = ps.brush.opacity ?? 1; u.uMode.value = 0;
    u.uOld.value = target.texture; u.uVal.value.set(1, 1, 1, 1); pass(matCommit, nu); copyInto(nu, target); nu.dispose();
  }
  Object.assign(S.brush, keepBrush);
}
/** Mask paths: gray value in R, coverage in A (like a paint effect). Erase paths paint black. */
function renderMaskPaths(L: Layer, target: RT, paths: PathStroke[], clear = true) {
  if (clear) fillRT(target, [0, 0, 0, 0]);
  const keepBrush = { ...S.brush };
  for (const ps of paths) {
    if (ps.anchors.length < 2) continue;
    Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); strokeCoverage(L, ps);
    const v = ps.opts.erase ? 0 : (ps.brush.maskValue ?? 1);
    const nu = layerRT('mask'); const u = matCommit.uniforms; u.uStroke.value = G.stroke.texture; u.uOpacity.value = ps.brush.opacity ?? 1; u.uMode.value = combineMode(ps);
    u.uOld.value = target.texture; u.uVal.value.set(v, v, v, 1); pass(matCommit, nu); copyInto(nu, target); nu.dispose();
  }
  Object.assign(S.brush, keepBrush);
}
/** Hooks for text along a path and for the filled inside of a closed path (both render coverage). */
export const pathHooks2 = { text: (_L: PaintLayer, _ps: PathStroke, _target: RT) => {}, fill: (_L: Layer, _ps: PathStroke, _target: RT) => {} };

/**
 * Bake live paths (all of the layer's, or the given ones) into the layer's pixels, under its brush strokes,
 * the way they show now (erased parts stay erased). Erase paths take their paint away for good. One undo step.
 */
export function bakePaths(L: PaintLayer, list: PathStroke[] = [...(L.paths || [])], decals: any[] = [...(((L as any).decals as any[]) || [])]) {
  if (!list.length && !decals.length) return;
  const paintList = list.filter((p) => p.visible && !p.opts.erase), eraseList = list.filter((p) => p.visible && p.opts.erase);
  const tmp: Partial<Record<Ch, RT>> = {};
  renderPathsInto(L, tmp, paintList, decals.filter((d) => d.visible));
  let er: RT | null = null; if (eraseList.length) { er = layerRT('mask'); renderCoverage(L, er, eraseList); }
  const pe = (L.rt as any).pe as RT | undefined;
  const all = list.length === (L.paths?.length || 0) && decals.length === (((L as any).decals as any[])?.length || 0);
  const keys = PAINT_CH.filter((c) => L.rt[c]); if (all && pe) keys.push('pe' as Ch);
  // decal normal maps bake into the layer's own normals (made the first time, empty: no normal anywhere)
  if (tmp.normal) { if (!L.rt.normal) { L.rt.normal = layerRT('normal'); fillRT(L.rt.normal, [0, 0, 0, 0]); } keys.push('normal'); }
  beginGroup();
  pixelEdit(L, L.rt as any, keys, list.length && !decals.length ? 'bake path' : 'bake into layer', (k, old, nu) => {
    if (k === 'pe') { fillRT(nu, [1, 1, 1, 1]); return; }
    const u = matUnder.uniforms; u.uTop.value = old.texture; u.uBot.value = tmp[k as Ch]!.texture; u.uE.value = pe ? pe.texture : null; u.uHasE.value = pe ? 1 : 0;
    u.uX.value = er ? er.texture : null; u.uHasX.value = er ? 1 : 0; pass(matUnder, nu);
  });
  const paths = L.paths || (L.paths = []); const dl: any[] = (L as any).decals || ((L as any).decals = []);
  const pIdx = list.map((p) => paths.indexOf(p)); const dIdx = decals.map((d) => dl.indexOf(d));
  const doIt = () => { for (const p of list) { const i = paths.indexOf(p); if (i >= 0) paths.splice(i, 1); } for (const d of decals) { const i = dl.indexOf(d); if (i >= 0) dl.splice(i, 1); } if (list.includes(pathEdit.ps!)) selectPath(null); decalHooks2.deselect(decals); schedulePaths(L); bus.emit('paths'); };
  const undoIt = () => { list.forEach((p, j) => paths.splice(Math.min(pIdx[j], paths.length), 0, p)); decals.forEach((d, j) => dl.splice(Math.min(dIdx[j], dl.length), 0, d)); schedulePaths(L); bus.emit('paths'); };
  doIt(); pushHistory(structEntry('bake', doIt, undoIt));
  endGroup(list.length && !decals.length ? (list.length > 1 ? `bake ${list.length} paths` : 'bake path') : 'bake into layer');
  for (const k in tmp) tmp[k as Ch]?.dispose(); er?.dispose();
  renderLayerPaths(L);
}
/** Bake paths that live on a mask into its paint effect. */
export function bakeMaskPaths(home: PathHome, list: PathStroke[] = [...home.list]) {
  const e = home.e!; const L = home.L; if (!list.length || !e.rts.m) return;
  const tmp = layerRT('mask'); renderMaskPaths(L, tmp, list.filter((p) => p.visible));
  beginGroup();
  pixelEdit(L, e.rts as any, ['m'], 'bake path', (_k, old, nu) => { const u = matUnder.uniforms; u.uTop.value = old.texture; u.uBot.value = tmp.texture; u.uHasE.value = 0; u.uHasX.value = 0; pass(matUnder, nu); }, e);
  const paths = home.list; const idx = list.map((p) => paths.indexOf(p));
  const doIt = () => { for (const p of list) { const i = paths.indexOf(p); if (i >= 0) paths.splice(i, 1); } if (list.includes(pathEdit.ps!)) selectPath(null); schedulePaths(L); bus.emit('paths'); };
  const undoIt = () => { list.forEach((p, j) => paths.splice(Math.min(idx[j], paths.length), 0, p)); schedulePaths(L); bus.emit('paths'); };
  doIt(); pushHistory(structEntry('bake', doIt, undoIt)); endGroup(list.length > 1 ? `bake ${list.length} paths` : 'bake path');
  tmp.dispose(); renderLayerPaths(L);
}
/** Bake decals that live in a mask into its paint effect (under its strokes). */
export function bakeMaskDecals(L: Layer, e: MaskEffect, list: any[]) {
  const dl: any[] = (e as any).decals || []; if (!list.length || !e.rts.m) return;
  const tmp = layerRT('mask'); fillRT(tmp, [0, 0, 0, 0]); decalHooks.renderMask(L, tmp, list.filter((d) => d.visible));
  beginGroup();
  pixelEdit(L, e.rts as any, ['m'], 'bake decal', (_k, old, nu) => { const u = matUnder.uniforms; u.uTop.value = old.texture; u.uBot.value = tmp.texture; u.uHasE.value = 0; u.uHasX.value = 0; pass(matUnder, nu); }, e);
  const idx = list.map((d) => dl.indexOf(d));
  const doIt = () => { for (const d of list) { const i = dl.indexOf(d); if (i >= 0) dl.splice(i, 1); } decalHooks2.deselect(list); schedulePaths(L); bus.emit('paths'); bus.emit('layer-props'); };
  const undoIt = () => { list.forEach((d, j) => dl.splice(Math.min(idx[j], dl.length), 0, d)); schedulePaths(L); bus.emit('paths'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry('bake', doIt, undoIt)); endGroup(list.length > 1 ? `bake ${list.length} decals` : 'bake decal');
  tmp.dispose(); renderLayerPaths(L);
}
/** Bake from the UI: works out where the paths live. */
export function bakeAnyPaths(list: PathStroke[]) {
  const h = list.length ? homeOf(list[0]) : null; if (!h) return;
  if (h.e) bakeMaskPaths(h, list); else bakePaths(h.L as PaintLayer, list, []);
}
export const decalHooks2 = { deselect: (_d: any[]) => {} };
const waitingTex = new Set<Layer>();
function alphaTex(ps: PathStroke, L: Layer) {
  if (!ps.alpha) return null;
  const t = ps.alpha.tex || getTex(ps.alpha.url); if (t) { ps.alpha.tex = t; return t; }
  waitingTex.add(L); return null;
}
bus.on('tex-loaded', () => { for (const L of waitingTex) schedulePaths(L); waitingTex.clear(); });
export const hasPaths = (L: Layer) => (L.type === 'paint' && (L.paths?.length || (L as any).decals?.length)) || L.mask?.effects.some((e) => (e as any).paths?.length || (e as any).decals?.length);
export function renderAllPaths() { for (const L of allLayers()) if (hasPaths(L)) renderLayerPaths(L); }

/** Paths as plain data (projects, clones). */
export function pathJSON(ps: PathStroke) {
  return {
    visible: ps.visible, brush: ps.brush, ch: ps.ch, opts: ps.opts, radius: ps.radius, text: (ps as any).text || undefined,
    alpha: ps.alpha ? { id: ps.alpha.id, name: ps.alpha.name, url: ps.alpha.url, rel: (ps.alpha as any).rel, embedKey: (ps.alpha as any).embedKey, useAlphaChannel: ps.alpha.useAlphaChannel } : null,
    maps: ps.maps && Object.keys(ps.maps).length ? JSON.parse(JSON.stringify(ps.maps)) : undefined,
    anchors: ps.anchors.map((a) => [a.p.x, a.p.y, a.p.z, a.n.x, a.n.y, a.n.z, a.sharp ? 1 : 0]),
    arc: arcJSON(arcOf(ps.anchors as any)), sym: (ps as any).sym || undefined,
  };
}
function pathFromJSONBase(m: any): PathStroke {
  return {
    id: newUid(), visible: m.visible ?? true, brush: m.brush || {}, ch: m.ch, opts: m.opts, radius: m.radius, text: m.text || undefined, maps: m.maps || undefined,
    alpha: m.alpha ? { ...m.alpha, url: m.alpha.url, tex: getTex(m.alpha.url) } : null,
    anchors: (m.anchors || []).map((a: number[]) => ({ p: new THREE.Vector3(a[0], a[1], a[2]), n: new THREE.Vector3(a[3], a[4], a[5]), sharp: !!a[6] })),
  } as any;
}
export function pathFromJSON(m: any): PathStroke { const ps = pathFromJSONBase(m); const a = arcFromJSON(m.arc); if (a) setArc(ps.anchors as any, a); if (m.sym) (ps as any).sym = m.sym; return ps; }

// ---------------------------------------------------------------- selection and editing
/** Make a path the one being edited (its points show and the brush panel edits its settings), or none. */
export function selectPath(ps: PathStroke | null, L: Layer | null = activeLayer()) {
  if (pathEdit.ps === ps) return;
  clearXform();
  pathEdit.ps = ps; pathEdit.layer = ps ? L : null; pathEdit.fresh = false;
  if (ps) {
    // a path's settings belong to the Path tool: selecting one switches to it, so they never overwrite the Brush tool's
    if (S.tool !== 'path') { useToolProfile('path'); S.tool = 'path'; bus.emit('tool'); }
    path.anchors = ps.anchors as Anchor[];
    Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); S.ch = JSON.parse(JSON.stringify(ps.ch));
    loadPathSettings(ps);
  } else {
    path.anchors = [];
    // these belong to the path you were editing: a new path starts plain
    Object.assign(S.path, { closed: false, erase: false, textOn: false, maps: {} });
    if (S.path.mode === 'text' || S.path.mode === 'smudge') S.path.mode = 'paint';
  }
  lastSig = sig();
  bus.emit('path'); bus.emit('brush'); bus.emit('brush-material'); bus.emit('paths');
}
pathHooks.current = () => pathEdit.ps;
pathHooks.select = (ps: PathStroke | null) => {
  if (!ps) return selectPath(null);
  const h = homeOf(ps);
  if (h && (S.active !== h.L.id || (h.e ? S.target !== 'mask' : S.target !== 'content'))) { S.active = h.L.id; S.target = h.e ? 'mask' : 'content'; S.effect = h.e ? h.e.id : null; bus.emit('layers'); }
  selectPath(ps, h?.L || null);
};

/** Called when the editor's points change. Starts a live path on a paint layer once there are two points. */
export function onPathChanged() {
  // a closed path that drops under three points is a line again: open, and drawing carries on from its last point
  if (S.path.closed && path.anchors.length < 3 && !arcOf()) S.path.closed = false;
  if (!pathEdit.ps && canLivePath() && path.anchors.length >= 2) {
    const home = currentHome(true);
    if (home) {
      const P = home.L; const list = home.list;
      const ps: PathStroke = { id: newUid(), anchors: path.anchors as any, visible: true, brush: snapBrush(), ch: JSON.parse(JSON.stringify(S.ch)), opts: snapOpts(), radius: brushRadiusAt(path.anchors[0].p), alpha: S.brush.alpha, text: snapText(), maps: snapMaps(), sym: anySym() ? JSON.parse(JSON.stringify(S.sym)) : undefined } as any;
      list.push(ps); pathEdit.ps = ps; pathEdit.layer = P; pathEdit.fresh = true;
      pushHistory(structEntry('new path', () => { if (!list.includes(ps)) list.push(ps); schedulePaths(P); bus.emit('paths'); }, () => { const i = list.indexOf(ps); if (i >= 0) list.splice(i, 1); if (pathEdit.ps === ps) selectPath(null); schedulePaths(P); bus.emit('paths'); }));
      lastSig = sig(); bus.emit('paths');
    }
  }
  if (pathEdit.ps) schedulePaths(pathEdit.layer);
}

const anySym = () => symActive();
/** Brush / material / path-option changes made while a path is selected go into that path. */
let lastSig = '';
const sig = () => JSON.stringify([snapBrush(), S.ch, snapOpts(), S.brush.alpha?.id || null, S.brush.alpha?.url || null, snapText() || null, S.path.maps || {}]);
let lastCheck = 0;
export function syncSelectedPath(now: number) {
  // only the Path tool's settings belong to a path (another tool's brush must never flow into it)
  const ps = pathEdit.ps; if (!ps || S.tool !== 'path') return;
  if (now - lastCheck < 150) { if (sig() !== lastSig) requestRender(); return; }   // a change waiting: come back for it
  lastCheck = now;
  const sg = sig(); if (sg === lastSig) return;
  const before = { brush: ps.brush, ch: ps.ch, opts: ps.opts, alpha: ps.alpha, radius: ps.radius, text: (ps as any).text, maps: ps.maps };
  const sizeChanged = ps.brush.size !== S.brush.size;
  ps.brush = snapBrush(); ps.ch = JSON.parse(JSON.stringify(S.ch)); ps.opts = snapOpts(); ps.alpha = S.brush.alpha; (ps as any).text = snapText(); ps.maps = snapMaps();
  if (sizeChanged && ps.anchors.length) ps.radius = (before.radius * S.brush.size) / Math.max(1, before.brush.size);
  const after = { brush: ps.brush, ch: ps.ch, opts: ps.opts, alpha: ps.alpha, radius: ps.radius, text: (ps as any).text, maps: ps.maps };
  lastSig = sg; schedulePaths(pathEdit.layer);
  const L = pathEdit.layer;
  pushHistory(structEntry('path settings', () => { Object.assign(ps, after); if (pathEdit.ps === ps) selectPathRefresh(); schedulePaths(L); }, () => { Object.assign(ps, before); if (pathEdit.ps === ps) selectPathRefresh(); schedulePaths(L); }));
}
function selectPathRefresh() { const ps = pathEdit.ps!; if (S.tool !== 'path') return; Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); S.ch = JSON.parse(JSON.stringify(ps.ch)); loadPathSettings(ps); lastSig = sig(); bus.emit('brush'); bus.emit('brush-material'); bus.emit('paths'); }

export function deletePath(ps: PathStroke) {
  const h = homeOf(ps); if (!h) return; const L = h.L;
  const list = h.list; const i = list.indexOf(ps);
  const doIt = () => { const j = list.indexOf(ps); if (j >= 0) list.splice(j, 1); if (pathEdit.ps === ps) selectPath(null); schedulePaths(L); bus.emit('paths'); };
  const undoIt = () => { list.splice(Math.min(i, list.length), 0, ps); schedulePaths(L); bus.emit('paths'); };
  doIt(); pushHistory(structEntry('delete path', doIt, undoIt));
}
export function togglePathVisible(ps: PathStroke) {
  const L = homeOf(ps)?.L; if (!L) return;
  const flip = () => { ps.visible = !ps.visible; schedulePaths(L); bus.emit('paths'); };
  flip(); pushHistory(structEntry(ps.visible ? 'show path' : 'hide path', flip, flip));
}
/** Move a whole path by a model-space offset (then the points settle back onto the surface). */
export function movePathBy(ps: PathStroke, delta: THREE.Vector3, snap: (p: THREE.Vector3) => { p: THREE.Vector3; n: THREE.Vector3 } | null) {
  for (const a of ps.anchors) { const sn = snap(a.p.clone().add(delta)); if (sn) { a.p.copy(sn.p); a.n.copy(sn.n); } }
  bus.emit('path');
}
export const layerPaths = (): PathStroke[] => currentHome(false)?.list || [];
/** Clear button / Esc: delete the selected live path, or drop the unsaved points. */
export function clearOrDeletePath() { if (pathEdit.ps) deletePath(pathEdit.ps); else { const b = pathSnap(); path.anchors.length = 0; bus.emit('path'); void b; } }
export function finishPath() {
  if (pathEdit.ps && modeOf(pathEdit.ps as any) === 'smudge') { applySmudgePath(pathEdit.ps); return; }
  if (pathEdit.ps) selectPath(null); else if (path.anchors.length) { path.anchors.length = 0; bus.emit('path'); }
}
/** A Smudge path does its work once: it smudges the layer along its line and goes (one undo step for both). */
export function applySmudgePath(ps: PathStroke) {
  const h = homeOf(ps); if (!h || ps.anchors.length < 2) return false;
  const keepB = { ...S.brush }; Object.assign(S.brush, ps.brush, { alpha: ps.alpha });
  beginGroup();
  let ok = false;
  try { ok = smudgeAlong(pathCurve(ps.anchors, ps.opts.closed), ps.radius); if (ok) deletePath(ps); }
  finally { endGroup('smudge along path'); Object.assign(S.brush, keepB); }
  bus.emit('paths'); return ok;
}
bus.on('path', onPathChanged);
// leaving the layer or the tool ends editing
bus.on('layers', () => { if (pathEdit.ps && (!pathEdit.layer || S.active !== pathEdit.layer.id)) selectPath(null); });
bus.on('texset-switch', () => selectPath(null));
bus.on('project', () => { pathEdit.ps = null; pathEdit.layer = null; });
export { pathSnap, symVariants };
export type { RT };


// ---------------------------------------------------------------- vector commands
/** A copy of a path pushed out (dist > 0) or in over the surface: a closed one all round, an open one to its left
 *  (as seen along it). The copy is a free path (shapes and arcs stop being one), placed after the original. */
export function offsetPath(ps: PathStroke, dist: number) {
  const home = homeOf(ps); if (!home || ps.anchors.length < 2) return null;
  const closed = !!ps.opts.closed;
  let pts: THREE.Vector3[];
  if (closed) pts = offsetCurve(ps.anchors.map((a) => a.p.clone()), dist);
  else pts = ps.anchors.map((a, i, A) => {
    const t = A[Math.min(A.length - 1, i + 1)].p.clone().sub(A[Math.max(0, i - 1)].p); const side = a.n.clone().cross(t).normalize();
    const q = a.p.clone().addScaledVector(side, dist); const sn = snapToSurface(q); return sn ? sn.p : q;
  });
  const copy = pathFromJSONBase(pathJSON(ps));
  copy.anchors = pts.map((p, i) => { const sn = snapToSurface(p); return { p: sn ? sn.p : p, n: sn ? sn.n : ps.anchors[i].n.clone(), sharp: ps.anchors[i].sharp }; });
  const list = home.list; const at = list.indexOf(ps) + 1;
  const doIt = () => { list.splice(at, 0, copy); schedulePaths(home.L); bus.emit('paths'); };
  const undoIt = () => { const i = list.indexOf(copy); if (i >= 0) list.splice(i, 1); if (pathEdit.ps === copy) selectPath(null); schedulePaths(home.L); bus.emit('paths'); };
  doIt(); pushHistory(structEntry(dist >= 0 ? 'outset path' : 'inset path', doIt, undoIt));
  return copy;
}
/** A closed path on a paint layer becomes the layer's vector mask: it moves into the mask (a black one is made when
 *  there is none) as a white filled shape, still editable; feather, expand and invert work there too. */
export function makeVectorMask(ps: PathStroke) {
  const home = homeOf(ps); if (!home || home.e) return false;
  const L = home.L; const from = home.list; const idx = from.indexOf(ps);
  const hadMask = !!L.mask; const oldOpts = { ...ps.opts }; const oldMv = ps.brush.maskValue;
  beginGroup();
  if (!L.mask) layerHooks.addMask(L, 0);
  const e = maskTarget(L); if (!e) { endGroup('vector mask'); return false; }
  const pe = e as any; if (!pe.paths) pe.paths = [];
  const to: PathStroke[] = pe.paths;
  const doIt = () => { const i = from.indexOf(ps); if (i >= 0) from.splice(i, 1); to.push(ps); Object.assign(ps.opts, { mode: 'fill', fill: true, closed: true, erase: false }); ps.brush.maskValue = 1; if (pathEdit.ps === ps) selectPath(null); schedulePaths(L); if (L.mask) L.mask.dirty = true; markAll(); bus.emit('paths'); bus.emit('layers'); };
  const undoIt = () => { const i = to.indexOf(ps); if (i >= 0) to.splice(i, 1); from.splice(Math.min(idx, from.length), 0, ps); ps.opts = { ...oldOpts }; ps.brush.maskValue = oldMv; schedulePaths(L); if (L.mask) L.mask.dirty = true; markAll(); bus.emit('paths'); bus.emit('layers'); };
  doIt(); pushHistory(structEntry('vector mask', doIt, undoIt));
  endGroup('vector mask');
  void hadMask; return true;
}
/** Set by the commands module (it owns mask creation). */
export const layerHooks = { addMask: (_L: Layer, _base: 0 | 1) => {} };
