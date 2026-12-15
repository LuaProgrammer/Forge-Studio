// Mirror a layer's paint across the symmetry plane: one side is kept, the other gets the mirror image of it.
// Every mesh corner looks up where its mirror point lies on the surface and that point's UV; drawing the mesh in
// texture space with those UVs as a varying then reads, for each texel, the paint at its mirror point (smoothly,
// across each triangle). Corners whose mirror point is off the mesh or on another texture set take nothing.
import * as THREE from 'three';
import { S, Layer, PaintLayer, PAINT_CH } from '../core/state';
import { M } from '../core/model';
import { uvMesh, markAll, requestRender } from '../core/core';
import { renderUV } from '../gl/gpu';
import { TS } from '../layers/sets';
import { pixelEdit, copyInto } from '../layers/layers';
import { uvMat } from '../gl/shaders';
import { bus } from '../util';

const matMirror = uvMat(`uniform sampler2D uOld; uniform int uAxis; uniform float uPlane, uKeep; varying vec3 vPos; varying vec3 vSrc;
void main(){
  float side = (uAxis == 0 ? vPos.x : uAxis == 1 ? vPos.y : vPos.z) - uPlane;
  // the kept side (and texels whose mirror point is missing) stay as they are
  if(side*uKeep >= 0.0 || vSrc.z < 0.999){ discard; }
  gl_FragColor = texture2D(uOld, vSrc.xy);
}`, { uOld: { value: null }, uAxis: { value: 0 }, uPlane: { value: 0 }, uKeep: { value: 1 } }, {},
`attribute vec3 srcuv; varying vec3 vPos; varying vec3 vSrc; void main(){ vPos = position; vSrc = srcuv; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`);

/** The active texture set's triangles on the side that gets overwritten, each with the UV of its corners' mirror points.
 *  One source triangle per triangle (the one under the mirror point of its middle), and all three corners read through
 *  it, so a triangle never blends between two UV islands (the seams stay clean). */
function mirrorMesh(axis: number, plane: number, keep: number): THREE.BufferGeometry | null {
  const g = M.model?.geometry as any; if (!g?.boundsTree || !g.index) return null;
  const P = g.attributes.position as THREE.BufferAttribute, U = g.attributes.uv as THREE.BufferAttribute; const idx = g.index.array as ArrayLike<number>;
  const sub = (uvMesh.geometry.index?.array as ArrayLike<number>) || idx;
  const t = TS.sets.length > 1 ? TS.sets[TS.cur] : null; const lo = t ? t.range.start : 0, hi = t ? t.range.start + t.range.count : Infinity;
  const diag = M.model!.bbox!.getSize(new THREE.Vector3()).length();
  const pos: number[] = [], uv: number[] = [], src: number[] = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], m = new THREE.Vector3(), q = new THREE.Vector3();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), bary = new THREE.Vector3(); const tri = new THREE.Triangle();
  const ua = new THREE.Vector2(), ub = new THREE.Vector2(), uc = new THREE.Vector2();
  const mir = (x: THREE.Vector3, o: THREE.Vector3) => o.copy(x).setComponent(axis, 2 * plane - x.getComponent(axis));
  for (let k = 0; k < sub.length; k += 3) {
    for (let j = 0; j < 3; j++) v[j].fromBufferAttribute(P, sub[k + j]);
    // only triangles reaching into the side that is overwritten
    if (v.every((x) => (x.getComponent(axis) - plane) * keep > 0)) continue;
    m.copy(v[0]).add(v[1]).add(v[2]).multiplyScalar(1 / 3); mir(m, q);
    const res = g.boundsTree.closestPointToPoint(q, {});
    const ok = !!res && res.distance < diag * 0.02 && res.faceIndex >= lo && res.faceIndex < hi;
    if (ok) {
      const f = res.faceIndex;
      a.fromBufferAttribute(P, idx[f * 3]); b.fromBufferAttribute(P, idx[f * 3 + 1]); c.fromBufferAttribute(P, idx[f * 3 + 2]); tri.set(a, b, c);
      ua.fromBufferAttribute(U, idx[f * 3]); ub.fromBufferAttribute(U, idx[f * 3 + 1]); uc.fromBufferAttribute(U, idx[f * 3 + 2]);
    }
    for (let j = 0; j < 3; j++) {
      const vi = sub[k + j]; pos.push(v[j].x, v[j].y, v[j].z); uv.push(U.getX(vi), U.getY(vi));
      if (!ok) { src.push(0, 0, 0); continue; }
      tri.getBarycoord(mir(v[j], q), bary);   // through the source triangle's own UV layout (extended past its edges)
      src.push(ua.x * bary.x + ub.x * bary.y + uc.x * bary.z, ua.y * bary.x + ub.y * bary.y + uc.y * bary.z, 1);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); out.setAttribute('srcuv', new THREE.Float32BufferAttribute(src, 3));
  return out;
}

/** The symmetry axis and plane in use (Symmetry settings: first mirror axis, its offset). */
export function symPlane(): { axis: number; plane: number } | null {
  const md = M.model; if (!md?.bbox) return null;
  const axis = Math.max(0, (['x', 'y', 'z'] as const).findIndex((a) => S.sym[a]));
  const c = md.bbox.getCenter(new THREE.Vector3()); const sz = md.bbox.getSize(new THREE.Vector3());
  return { axis, plane: c.getComponent(axis) + S.sym.off[axis] * sz.getComponent(axis) * 0.5 };
}
/** Mirror a paint layer's pixels across the symmetry plane, keeping the + side (keep = 1) or the − side (-1). One undo step. */
export function mirrorLayerPaint(L: Layer, keep: 1 | -1): boolean {
  if (L.type !== 'paint') return false;
  const sp = symPlane(); if (!sp) return false;
  const geo = mirrorMesh(sp.axis, sp.plane, keep); if (!geo) return false;
  const mesh = new THREE.Mesh(geo, matMirror); mesh.frustumCulled = false;
  const u = matMirror.uniforms; u.uAxis.value = sp.axis; u.uPlane.value = sp.plane; u.uKeep.value = keep;
  const P = L as PaintLayer; const keys = [...PAINT_CH, 'normal'].filter((k) => (P.rt as any)[k]);
  pixelEdit(L, P.rt as any, keys, `mirror paint across ${'XYZ'[sp.axis]}`, (_k, old, nu) => {
    // start from the layer as it is, then overwrite the mirrored side
    u.uOld.value = old.texture; copyInto(old, nu); renderUV(matMirror, nu, mesh, true);
  });
  geo.dispose();   // its own buffers only
  markAll(); requestRender(); bus.emit('layers');
  return true;
}
