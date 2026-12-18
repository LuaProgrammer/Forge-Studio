// The decal tool in the viewport, like a free transform in Photoshop: place decals by clicking the model (3D)
// or the UV square (2D); drag inside the frame to move, a corner or an edge handle to scale, or just outside a
// corner to rotate. Shift: free proportions (corners) / keep them (edges) / straight moves (2D) / 15° steps
// (rotation). Alt: scale around the center. With symmetry on, new decals get a mirrored copy on their own layer.
import { cssFamily } from '../core/fonts';
import { snapScreen, snap2D, localToScreen } from '../painting/snap';
import * as THREE from 'three';
import { S, activeLayer } from '../core/state';
import { modelMesh, requestRender } from '../core/core';
import { M, modelScale } from '../core/model';
import { raycastAt, rayPlaneAt, maskTarget } from '../painting/stroke';
import { beginGroup, endGroup } from '../core/history';
import { PREFS } from '../core/prefs';
import { multiHooks } from '../layers/layers';
import { DEC, decalDrag, Decal, DecalHome, currentDecalHome, decalPicture, decalSize, decalB, makeDecal, addDecal, selectDecal, decalEdit, commitDecalEdit, deleteDecal, angleOf, setAngle, mirrorInto, newDecalLayer, allContentDecals } from './decals';
import { GZ } from './decalgizmo';
import { ROT_CURSOR, showRotBadge, hideRotBadge } from '../ui/rotbadge';
import { bus, uid } from '../util';

interface Ctx {
  scene2d: THREE.Scene; camera: THREE.Camera; canvas: HTMLCanvasElement;
  toScreen: (p: THREE.Vector3) => { x: number; y: number };
  uvToScreen: (u: number, v: number) => { x: number; y: number } | null;
  screenToUV: (x: number, y: number) => { u: number; v: number; z: number } | null;
  in2D: (x: number, y: number) => boolean;
  tip: (text: string | null, x?: number, y?: number) => void;
}
let ctx: Ctx;
const g3 = new THREE.Group(); const g2 = new THREE.Group(); g2.renderOrder = 6;
const handleGeo = new THREE.SphereGeometry(1, 12, 8); const coneGeo = new THREE.ConeGeometry(1, 2.6, 14).translate(0, 1.3, 0); const boxGeo = new THREE.PlaneGeometry(2, 2);
const mkLine = (color: string, depth: boolean, opacity: number) => new THREE.LineBasicMaterial({ color, depthTest: depth, depthWrite: false, transparent: true, opacity });
const mkDot = (color: string, depth = false) => new THREE.MeshBasicMaterial({ color, depthTest: depth, depthWrite: false, transparent: true, opacity: 0.95, side: THREE.DoubleSide });

export function initDecalTool(c: Ctx) {
  ctx = c; modelMesh.add(g3); ctx.scene2d.add(g2);
  // double-click a text decal: type its words right there
  ctx.canvas.addEventListener('dblclick', (e) => { if (S.tool !== 'decal') return; const h = pick(e.clientX, e.clientY, ctx.in2D(e.clientX, e.clientY)); if (h && h.d.src.kind === 'text') { e.preventDefault(); editTextInPlace(h.d, e.clientX, e.clientY); } });
  for (const ev of ['decal-sel', 'tool', 'layers', 'paths', 'layer-props', 'prefs', 'texset-switch', 'mode', 'gizmo']) bus.on(ev, rebuild);
  // its picture (or font) has arrived: only now is its height known
  for (const ev of ['tex-loaded', 'font-loaded']) bus.on(ev, () => { if (S.tool === 'decal' && DEC.sel) rebuild(); });
}

// corners: (-,-) (+,-) (+,+) (-,+); edges: bottom, right, top, left
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]]; const EDGES = [[0, -1], [1, 0], [0, 1], [-1, 0]];
function frame(d: Decal) {
  const pic = decalPicture(d); const sz = decalSize(d, pic?.aspect ?? 1);
  if (d.proj === 'uv') {
    const a = THREE.MathUtils.degToRad(d.uv.a); const cx = Math.cos(a), sx = Math.sin(a);
    const P = (x: number, y: number) => new THREE.Vector3(d.uv.u + x * sz.uhw * cx - y * sz.uhh * sx, d.uv.v + x * sz.uhw * sx + y * sz.uhh * cx, 0.6);
    return { two: true, corners: CORNERS.map(([x, y]) => P(x, y)), edges: EDGES.map(([x, y]) => P(x, y)), sz };
  }
  const b = decalB(d); const lift = 0.003 / (modelScale() || 1);
  const P = (x: number, y: number) => d.c.clone().addScaledVector(d.t, x * sz.hw).addScaledVector(b, y * sz.hh).addScaledVector(d.n, lift);
  return { two: false, corners: CORNERS.map(([x, y]) => P(x, y)), edges: EDGES.map(([x, y]) => P(x, y)), sz };
}
const decalList = (): Decal[] | null => currentDecalHome()?.list || null;
/** Where the selected decal's frame is on screen (the decal bar sits beside it), and in which view. */
export function decalScreenBox(): { l: number; t: number; r: number; b: number; two: boolean } | null {
  const d = DEC.sel; if (!d || !ctx || S.tool !== 'decal') return null;
  const f = frame(d); const pts = f.corners.map((p) => (f.two ? ctx.uvToScreen(p.x, p.y) : ctx.toScreen(p)));
  if (pts.some((p) => !p || !isFinite(p.x) || !isFinite(p.y))) return null;
  const xs = pts.map((p) => p!.x), ys = pts.map((p) => p!.y);
  return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys), two: f.two };
}

// ---------------------------------------------------------------- depth arrows
// A planar decal reaches this far in front of and behind the surface (the projection box's depth). Its two arrows
// sit at the ends of that reach, along the decal's normal; dragging either one sets the depth. Shown while the
// decal is dragged over the surface (the gizmo's own Z handles do this in Move / Scale).
const depthShown = (d: Decal) => !!PREFS.decDepthArrows && d === DEC.sel && d.proj === 'planar' && (GZ.mode === 'surface' || !GZ.show);
/** Half the projection box's depth (the shader's uDepth), in model units. */
function reachOf(d: Decal) { const sz = decalSize(d, decalPicture(d)?.aspect ?? 1); return Math.max(sz.hw, sz.hh) * 2 * Math.max(0.02, d.depth); }
/** The two arrow tips: in front (0) and behind (1). */
const depthTips = (d: Decal) => { const r = reachOf(d); return [d.c.clone().addScaledVector(d.n, r), d.c.clone().addScaledVector(d.n, -r)]; };
const DEPTH_COL = '#5aa9ff';
/** Seen almost head-on, both arrows sit on the decal's middle: hidden there (and not grabbable, so the middle still
 *  moves the decal). Orbit to the side to reach them. */
const depthApart = (d: Decal) => { const [a, b] = depthTips(d).map((p) => ctx.toScreen(p)); return Math.hypot(a.x - b.x, a.y - b.y) > 36; };
let depthObjs: THREE.Object3D[] = [];
/** After the camera moves: show the arrows only while they stand apart on screen. */
export function depthArrowsView() { if (!depthObjs.length || !DEC.sel) return; const on = depthApart(DEC.sel); for (const o of depthObjs) o.visible = on; }

export function rebuild() {
  if (!ctx) return;
  for (const g of [g3, g2]) for (const m of [...g.children]) { g.remove(m); if ((m as any).isLine) (m as THREE.Line).geometry.dispose(); }
  const on = S.tool === 'decal' && S.mode !== 'bake' && !!M.model; g3.visible = g2.visible = on;
  if (!on) { requestRender(); return; }
  depthObjs = [];
  const list = decalList(); if (!list) { requestRender(); return; }
  const r = 0.012 / (modelScale() || 1);
  for (const d of list) {
    const f = frame(d); const sel = d === DEC.sel; const col = sel ? PREFS.decalColor : '#9a9a9a';
    const geo = new THREE.BufferGeometry().setFromPoints([...f.corners, f.corners[0]]);
    const tgt = f.two ? g2 : g3;
    const l1 = new THREE.Line(geo, mkLine(col, !f.two, sel ? 0.95 : 0.5)); l1.renderOrder = 20; l1.frustumCulled = false; tgt.add(l1);
    // the decal's handles stay usable where the model hides them: the frame shows faintly through (x-ray)
    if (!f.two) { const l2 = new THREE.Line(geo, mkLine(col, false, 0.25)); l2.renderOrder = 19; l2.frustumCulled = false; tgt.add(l2); }
    if (!sel) continue;
    const zoom = f.two ? (() => { const a = ctx.uvToScreen(0, 0), b = ctx.uvToScreen(1, 0); return a && b ? Math.abs(b.x - a.x) : 500; })() : 1;
    [...f.corners, ...f.edges].forEach((p, i) => {
      const m = new THREE.Mesh(f.two ? boxGeo : handleGeo, mkDot(i < 4 ? col : '#ffffff')); m.position.copy(p);
      if (f.two) { m.scale.set(4 / zoom, 4 / zoom, 1); m.rotation.z = THREE.MathUtils.degToRad(d.uv.a); } else m.scale.setScalar(r * (i < 4 ? 1 : 0.8));
      m.renderOrder = 22; tgt.add(m);
    });
    if (!f.two && depthShown(d)) {
      const [a, b] = depthTips(d);
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineDashedMaterial({ color: DEPTH_COL, depthTest: false, depthWrite: false, transparent: true, opacity: 0.85, dashSize: r * 1.5, gapSize: r }));
      ln.computeLineDistances(); ln.renderOrder = 21; ln.frustumCulled = false; g3.add(ln); depthObjs.push(ln);
      [a, b].forEach((p, i) => {
        const m = new THREE.Mesh(coneGeo, mkDot(DEPTH_COL)); m.position.copy(p); m.scale.setScalar(r * 1.7);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.n.clone().normalize().multiplyScalar(i ? -1 : 1)); m.renderOrder = 23; g3.add(m); depthObjs.push(m);
      });
    }
  }
  depthArrowsView(); requestRender();
}

// ---------------------------------------------------------------- picking
type What = 'corner' | 'edge' | 'rot' | 'inside' | 'depth';
type Hit = { d: Decal; what: What; i?: number };
function screenPts(d: Decal) {
  const f = frame(d); const conv = (p: THREE.Vector3) => (f.two ? ctx.uvToScreen(p.x, p.y) : ctx.toScreen(p));
  return { corners: f.corners.map(conv), edges: f.edges.map(conv) };
}
function insidePoly(pts: ({ x: number; y: number } | null)[], x: number, y: number) {
  if (pts.some((p) => !p)) return false; let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i]!, b = pts[j]!; if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside; }
  return inside;
}
/** Hit decals on the selected layer first (its own frames are drawn), then a decal on any other paint layer:
 *  clicking it selects it and its layer, as each decal has a layer of its own. */
function pick(x: number, y: number, two: boolean): Hit | null {
  const own = decalList() || [];
  const others = allContentDecals().map((e) => e.d).filter((d) => !own.includes(d));
  const all = [...others, ...own]; if (!all.length) return null;
  const list = all.filter((d) => (d.proj === 'uv') === two);
  const sel = DEC.sel && list.includes(DEC.sel) ? DEC.sel : null;
  const dist = (p: { x: number; y: number } | null) => (p ? Math.hypot(p.x - x, p.y - y) : Infinity);
  if (sel && !two && depthShown(sel) && depthApart(sel)) {
    const di = depthTips(sel).map((p) => ctx.toScreen(p)).findIndex((p) => dist(p) < 11); if (di >= 0) return { d: sel, what: 'depth', i: di };
  }
  if (sel) {
    const s = screenPts(sel);
    const ci = s.corners.findIndex((p) => dist(p) < 9); if (ci >= 0) return { d: sel, what: 'corner', i: ci };
    const ei = s.edges.findIndex((p) => dist(p) < 9); if (ei >= 0) return { d: sel, what: 'edge', i: ei };
    const inside = insidePoly(s.corners, x, y);
    if (inside) return { d: sel, what: 'inside' };
    // just outside a corner: rotate
    if (s.corners.some((p) => dist(p) < 34)) return { d: sel, what: 'rot' };
  }
  for (const d of [...list].reverse()) if (d !== sel && insidePoly(screenPts(d).corners, x, y)) return { d, what: 'inside' };
  return null;
}

// ---------------------------------------------------------------- gestures
interface Start { c: THREE.Vector3; n: THREE.Vector3; t: THREE.Vector3; b: THREE.Vector3; hw: number; hh: number; uv: Decal['uv']; uhw: number; uhh: number; angle: number; aspect: number; keep: boolean; q0: { x: number; y: number }; hit0: THREE.Vector3 | null; s0: { u: number; v: number } | null }
let drag: null | { h: Hit; two: boolean; st: Start } = null;
/** Where a new decal goes: the selected mask (it stays editable there), else a new layer of its own, named after it. */
function targetHome(d: Decal): DecalHome | null {
  const L = activeLayer(); if (!M.model) return null;
  if (L && S.target === 'mask' && L.mask) { const cur = currentDecalHome(); if (cur) return cur; if (maskTarget(L)) return currentDecalHome(); }
  newDecalLayer(d.name); return currentDecalHome();
}
/** Select a decal and the layer it lives on (when that is another layer). */
function selectWithLayer(d: Decal) {
  if (!decalList()?.includes(d)) {
    const e = allContentDecals().find((x) => x.d === d);
    if (e) { S.active = e.L.id; S.target = 'content'; S.effect = null; multiHooks.selectOnly(e.L.id); bus.emit('layers'); bus.emit('layer-props'); }
  }
  selectDecal(d);
}
/** A decal placed in a mask paints the brush's mask gray (X swaps black and white). */
function placeIn(home: DecalHome, d: Decal) { if (home.e) d.mval = S.brush.maskValue; }
function snapSurface(p: THREE.Vector3) {
  const g = M.model?.geometry as any; const res = g?.boundsTree?.closestPointToPoint(p, {}); if (!res) return null;
  const idx = g.index.array, P = g.attributes.position; const f = res.faceIndex;
  const a = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3]), b = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 1]), c = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 2]);
  return { p: (res.point as THREE.Vector3).clone(), n: b.sub(a).cross(c.sub(a)).normalize() };
}
const camUp = () => { const up = new THREE.Vector3(0, 1, 0).applyQuaternion((ctx.camera as any).quaternion); return up.transformDirection(new THREE.Matrix4().copy(modelMesh.matrixWorld).invert()); };
/** Cursor position in the decal's own frame at drag start (3D: on the surface; 2D: in the UV square). */
function localQ(st: Start, two: boolean, x: number, y: number, surface = false) {
  if (two) { const uv = ctx.screenToUV(x, y); if (!uv) return null; const a = THREE.MathUtils.degToRad(st.uv.a); const dx = uv.u - st.uv.u, dy = uv.v - st.uv.v; return { x: dx * Math.cos(a) + dy * Math.sin(a), y: -dx * Math.sin(a) + dy * Math.cos(a), uv, hit: null as any }; }
  const hit = surface ? raycastAt(x, y) : null;
  // handles: measure on the decal's own plane, so corners hanging off the mesh still drag
  const p = hit ? hit.local : rayPlaneAt(x, y, st.c, st.n); if (!p) return null;
  const v = p.clone().sub(st.c); return { x: v.dot(st.t), y: v.dot(st.b), uv: null as any, hit };
}
function startOf(d: Decal, two: boolean, x: number, y: number): Start {
  const aspect = decalPicture(d)?.aspect ?? 1; const sz = decalSize(d, aspect);
  const st: Start = { c: d.c.clone(), n: d.n.clone(), t: d.t.clone(), b: decalB(d), hw: sz.hw, hh: sz.hh, uv: { ...d.uv }, uhw: sz.uhw, uhh: sz.uhh, angle: two ? d.uv.a : angleOf(d), aspect, keep: d.keepAspect, q0: { x: 0, y: 0 }, hit0: null, s0: null };
  const q = localQ(st, two, x, y, true) || localQ(st, two, x, y); if (q) { st.q0 = { x: q.x, y: q.y }; st.hit0 = q.hit?.local.clone() || null; st.s0 = q.uv ? { u: q.uv.u, v: q.uv.v } : null; }
  return st;
}

/** Pointer down in the decal tool. Returns true when the event was used. */
/** `fresh`: always place a new decal (a picture dropped from the Library), even on top of another one. */
export function decalDown(x: number, y: number, fresh = false): boolean {
  if (S.tool !== 'decal' || !M.model) return false;
  const two = ctx.in2D(x, y);
  const h = fresh ? null : pick(x, y, two);
  if (h) {
    if (DEC.sel !== h.d) selectWithLayer(h.d);
    drag = { h, two, st: startOf(h.d, two, x, y) }; decalDrag.on = true; centreOffset(h.d, two, x, y); rebuild(); return true;
  }
  // clicking anywhere off the selected decal places a new one (on a new decal layer)
  if (DEC.sel) { selectDecal(null); ctx.tip(null); }
  // a new decal lands on the nearest vertex / edge / UV border when snapping is on
  { const sp = snapScreen(x, y); x = sp.x; y = sp.y; }
  let d: Decal | null = null;
  // the new layer and the decal are one undo step
  if (two) { const uv = ctx.screenToUV(x, y); if (!uv) return false; d = makeDecal({ uv }, camUp()); beginGroup(); const home = targetHome(d); if (home) { placeIn(home, d); addDecal(home.L, d, home.list); } endGroup('add decal'); if (!home) return false; }
  else {
    const hit = raycastAt(x, y); if (!hit) return false;
    d = makeDecal({ local: hit.local, n: hit.n }, camUp());
    beginGroup(); const home = targetHome(d);
    if (home) {
      placeIn(home, d);
      const ax = S.sym.on ? (['x', 'y', 'z'] as const).findIndex((a) => S.sym[a]) : -1;
      if (ax >= 0) addMirrored(home, d, ax); else addDecal(home.L, d, home.list);
    }
    endGroup('add decal'); if (!home) return false;
  }
  drag = { h: { d, what: 'inside' }, two, st: startOf(d, two, x, y) }; decalDrag.on = true; grabOff = { x: 0, y: 0 };
  rebuild(); return true;
}
/** Moving a decal with snapping on: its center (not the point grabbed) snaps. Offset from the cursor to the center. */
let grabOff: { x: number; y: number } | null = null;
function centreOffset(d: Decal, two: boolean, x: number, y: number) {
  const c = two ? snap2D.toScreen(d.uv.u, d.uv.v) : localToScreen(d.c);
  grabOff = c ? { x: c.x - x, y: c.y - y } : null;
}
/** Symmetry: one decal that also paints its reflection across the mirror plane, in the same layer (like Substance:
 *  the reflection follows the decal and cannot be edited on its own). */
function addMirrored(home: DecalHome, d: Decal, axis: number) {
  const md = M.model!; const c = md.bbox!.getCenter(new THREE.Vector3()); const sz = md.bbox!.getSize(new THREE.Vector3());
  const plane = c.getComponent(axis) + S.sym.off[axis] * sz.getComponent(axis) * 0.5;
  (d as any).mir = { axis, plane };
  addDecal(home.L, d, home.list);
  selectDecal(d); bus.emit('layers');
}
export function decalMove(x: number, y: number, e?: { shiftKey: boolean; altKey: boolean }): boolean {
  if (!drag) { hover(x, y); return false; }
  if (drag.h.what === 'inside' && grabOff && S.snap.on) { const sp = snapScreen(x + grabOff.x, y + grabOff.y); if (sp.snapped) { x = sp.x - grabOff.x; y = sp.y - grabOff.y; } }
  const { h, two, st } = drag; const d = h.d; const shift = !!e?.shiftKey, alt = !!e?.altKey;
  if (h.what === 'depth') {
    // where the cursor's ray passes the decal's normal line: on a plane through that line, facing the camera
    const cam = modelMesh.worldToLocal((ctx.camera as any).position.clone()); const v = st.c.clone().sub(cam); const pn = v.addScaledVector(st.n, -v.dot(st.n));
    if (pn.lengthSq() < 1e-12) return true;
    const p = rayPlaneAt(x, y, st.c, pn.normalize()); if (!p) return true;
    let dep = Math.abs(p.sub(st.c).dot(st.n)) / (Math.max(st.hw, st.hh) * 2);
    dep = Math.max(0.02, Math.min(3, shift ? Math.round(dep * 10) / 10 : dep));
    decalEdit(d, 'decal depth'); d.depth = dep;
    ctx.tip(`Depth ${dep.toFixed(2)}×`, x, y); rebuild(); bus.emit('decal-moved'); return true;
  }
  const q = localQ(st, two, x, y, h.what === 'inside'); if (!q) return true;
  decalEdit(d, h.what === 'inside' ? 'move decal' : h.what === 'rot' ? 'rotate decal' : 'scale decal');
  const setCenter = (cx: number, cy: number) => {
    if (two) { const a = THREE.MathUtils.degToRad(st.uv.a); d.uv.u = st.uv.u + cx * Math.cos(a) - cy * Math.sin(a); d.uv.v = st.uv.v + cx * Math.sin(a) + cy * Math.cos(a); }
    else { const p = st.c.clone().addScaledVector(st.t, cx).addScaledVector(st.b, cy); const sn = snapSurface(p); d.c.copy(sn ? sn.p : p); }
  };
  const hw0 = two ? st.uhw : st.hw, hh0 = two ? st.uhh : st.hh;
  const setSize = (hw: number, hh: number, free: boolean) => {
    hw = Math.max(two ? 0.002 : 1e-4, hw); hh = Math.max(two ? 0.002 : 1e-4, hh);
    if (!free && st.keep) { if (two) d.uv.w = hw * 2; else d.w = hw * 2; d.keepAspect = true; }
    else { d.keepAspect = false; if (two) { d.uv.w = hw * 2; d.uv.h = hh * 2; } else { d.w = hw * 2; d.h = hh * 2; } }
  };
  if (h.what === 'inside') {
    if (two) {
      let du = q.uv.u - st.s0!.u, dv = q.uv.v - st.s0!.v; if (shift) { if (Math.abs(du) > Math.abs(dv)) dv = 0; else du = 0; }
      d.uv.u = st.uv.u + du; d.uv.v = st.uv.v + dv;
    } else if (q.hit && st.hit0) {
      const sn = snapSurface(q.hit.local.clone().add(st.c.clone().sub(st.hit0))) || { p: q.hit.local, n: q.hit.n };
      // carry the decal's own sideways direction onto the new surface (parallel transport): it keeps facing the same
      // way as it slides over the model, also across UV islands and over the top, where a fixed "up" would flip it
      const prevT = d.t.clone(); const nn = q.hit.n.clone().normalize();
      d.c.copy(sn.p); d.n.copy(nn);
      const tt = prevT.addScaledVector(nn, -prevT.dot(nn));
      if (tt.lengthSq() > 0.04) d.t.copy(tt.normalize()); else setAngle(d, st.angle);
    }
  } else if (h.what === 'rot') {
    let deg = st.angle + THREE.MathUtils.radToDeg(Math.atan2(q.y, q.x) - Math.atan2(st.q0.y, st.q0.x));
    deg = ((deg + 540) % 360) - 180; if (shift) deg = Math.round(deg / 15) * 15;
    if (two) d.uv.a = Math.round(deg * 10) / 10; else setAngle(d, deg);
    showRotBadge(x, y, deg, deg - st.angle);
  } else if (h.what === 'corner') {
    const [sx, sy] = CORNERS[h.i!];
    let hw: number, hh: number, cx = 0, cy = 0;
    if (alt) { hw = Math.abs(q.x); hh = Math.abs(q.y); }
    else { const ox = -sx * hw0, oy = -sy * hh0; hw = Math.abs(q.x - ox) / 2; hh = Math.abs(q.y - oy) / 2; }
    if (!shift) { const s = Math.max(hw / hw0, hh / hh0); hw = hw0 * s; hh = hh0 * s; } // proportional unless Shift
    if (!alt) { cx = -sx * hw0 + sx * hw; cy = -sy * hh0 + sy * hh; }
    setSize(hw, hh, shift); setCenter(cx, cy);
  } else if (h.what === 'edge') {
    const [ex, ey] = EDGES[h.i!];
    let hw = hw0, hh = hh0, cx = 0, cy = 0;
    if (ex) { hw = alt ? Math.abs(q.x) : Math.abs(q.x + ex * hw0) / 2; if (shift) hh = hh0 * (hw / hw0); if (!alt) cx = -ex * hw0 + ex * hw; }
    else { hh = alt ? Math.abs(q.y) : Math.abs(q.y + ey * hh0) / 2; if (shift) hw = hw0 * (hh / hh0); if (!alt) cy = -ey * hh0 + ey * hh; }
    setSize(hw, hh, !shift); setCenter(cx, cy);
  }
  d._wrap = undefined;
  rebuild(); bus.emit('decal-moved'); return true;
}
export function decalUp(): boolean { if (!drag) return false; drag = null; hideRotBadge(); decalDrag.on = false; commitDecalEdit(); ctx.tip(null); bus.emit('layer-props'); return true; }
function hover(x: number, y: number) {
  if (S.tool !== 'decal') return;
  const h = pick(x, y, ctx.in2D(x, y));
  ctx.canvas.style.cursor = !h ? 'crosshair' : h.what === 'depth' ? 'ns-resize' : h.what === 'rot' ? ROT_CURSOR : h.what === 'corner' ? 'nwse-resize' : h.what === 'edge' ? ((h.i! % 2) ? 'ew-resize' : 'ns-resize') : 'move';
  ctx.tip(!h ? null : h.what === 'depth' ? 'Drag to set how deep it projects · Shift: 0.1 steps' : h.what === 'rot' ? 'Drag to rotate · Shift: 15° steps' : h.what === 'corner' ? 'Drag to scale · Shift: free · Alt: from the center' : h.what === 'edge' ? 'Drag to stretch · Shift: keep proportions · Alt: from the center' : h.d === DEC.sel ? 'Drag to move' + (ctx.in2D(x, y) ? ' · Shift: straight' : '') : 'Click to select', x, y);
}
export const decalDragging = () => !!drag;
/** A text box over the decal: typing changes it live; Enter or clicking away keeps it, Shift+Enter adds a line, Esc puts
 *  the old words back. One undo step. */
let inPlace: HTMLTextAreaElement | null = null;
export function editTextInPlace(d: Decal, x: number, y: number) {
  inPlace?.remove(); if (DEC.sel !== d) selectDecal(d);
  const st = d.src.text; if (!st) return;
  const before = st.text;
  const ta = document.createElement('textarea'); inPlace = ta;
  ta.className = 'decal-inplace'; ta.value = st.text; ta.rows = Math.max(1, st.text.split('\n').length); ta.spellcheck = false;
  ta.style.left = Math.max(8, x - 110) + 'px'; ta.style.top = Math.max(8, y - 20) + 'px'; ta.style.fontFamily = `${cssFamily(st.font)}, sans-serif`;
  document.body.appendChild(ta); ta.focus(); ta.select();
  const nameOf = (s: string) => (s.split('\n')[0] || 'Text').slice(0, 24);
  ta.addEventListener('input', () => { decalEdit(d, 'edit text'); st.text = ta.value; d.name = nameOf(ta.value); ta.rows = Math.max(1, ta.value.split('\n').length); bus.emit('decal-moved'); });
  const close = (keep: boolean) => {
    if (inPlace !== ta) return; inPlace = null; ta.remove();
    if (!keep && st.text !== before) { decalEdit(d, 'edit text'); st.text = before; d.name = nameOf(before); }
    commitDecalEdit(); bus.emit('decal-moved'); bus.emit('layer-props');
  };
  ta.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(false); else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); close(true); } });
  ta.addEventListener('blur', () => close(true));
}
/** Keys for the decal tool: Delete removes the selected decal, Escape / Enter let go of it. */
export function decalKey(e: KeyboardEvent): boolean {
  if (S.tool !== 'decal' || !DEC.sel) return false;
  if (e.key === 'Delete' || e.key === 'Backspace') { deleteDecal(DEC.sel); return true; }
  if (e.key === 'Escape' || e.key === 'Enter') { selectDecal(null); return true; }
  return false;
}
export const _decalScreen = (d: Decal) => screenPts(d);
export const _depthScreen = (d: Decal) => (depthShown(d) && depthApart(d) ? depthTips(d).map((p) => ctx.toScreen(p)) : null);

/** Is there a decal handle (corner or side) under the cursor? Alt+drag on one scales from the center instead of orbiting. */
export function decalHandleAt(x: number, y: number) { if (S.tool !== 'decal' || !M.model) return false; const h = pick(x, y, ctx.in2D(x, y)); return !!h && (h.what === 'corner' || h.what === 'edge'); }
