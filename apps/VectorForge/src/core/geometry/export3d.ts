// 3D and Materials › Export 3D object (Illustrator's quick action): the solid as a real 3D mesh — OBJ (with vertex
// colors), glTF 2.0 (one .gltf file, its buffer inside) or binary STL. Every face is written, the ones turned away
// from the view too; y points up and the units are document units.
import type { PathData } from '@forge/drawing/model/types';
import { buildSolidScene, triangulateContours, type Solid3DParams, type V3 } from '@forge/drawing/geometry/solid3d';

export type Mesh3DFormat = 'obj' | 'gltf' | 'stl';
export interface Mesh3D { pos: number[]; tris: number[]; color: [number, number, number] }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The solid's surface as triangles (model space, y up). `color` is the art's color, 0–1. */
export function solidMesh(d: PathData, params: Solid3DParams, color: [number, number, number]): Mesh3D {
  // Every face: as Wireframe keeps the hidden ones, a mesh needs the back of the solid too.
  const p: Solid3DParams = { ...params, render: { ...(params.render ?? { raytrace: false, quality: 'medium', denoise: true, vector: true }), wireframe: true } as Solid3DParams['render'] };
  const { faces } = buildSolidScene(d, p);
  const pos: number[] = [], tris: number[] = [], index = new Map<string, number>();
  const vert = (v: V3) => {
    const k = `${v[0].toFixed(4)},${v[1].toFixed(4)},${v[2].toFixed(4)}`;
    let i = index.get(k);
    if (i === undefined) { i = pos.length / 3; pos.push(v[0], -v[1], v[2]); index.set(k, i); }
    return i;
  };
  for (const f of faces) {
    const cs = f.model.filter((c) => c.length >= 3);
    if (!cs.length) continue;
    let list: V3[][];
    if (cs.length === 1 && cs[0].length <= 4) { const c = cs[0]; list = []; for (let i = 1; i + 1 < c.length; i++) list.push([c[0], c[i], c[i + 1]]); }
    else {
      // A flat end: triangulated in its own plane (the axis it faces least is dropped).
      let n: V3 = [0, 0, 0];
      for (const c of cs) for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length]; n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])]; }
      const ax = Math.abs(n[0]) > Math.abs(n[1]) && Math.abs(n[0]) > Math.abs(n[2]) ? 0 : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2;
      const [u, w] = ax === 0 ? [1, 2] : ax === 1 ? [0, 2] : [0, 1];
      const back = new Map<{ x: number; y: number }, V3>();
      const flat = cs.map((c) => c.map((v) => { const q = { x: v[u], y: v[w] }; back.set(q, v); return q; }));
      list = triangulateContours(flat).map((t) => t.map((q) => back.get(q)!)).filter((t) => t.every(Boolean));
    }
    // Wound so each triangle faces outward (counterclockwise seen from outside, once y is flipped up).
    const out = f.nModel;
    for (const t of list) {
      const nn = cross(sub(t[1], t[0]), sub(t[2], t[0]));
      const ids = [vert(t[0]), vert(t[1]), vert(t[2])];
      // Flipping y mirrors the winding, so a triangle agreeing with the outward normal is written reversed.
      tris.push(...(nn[0] * out[0] + nn[1] * out[1] + nn[2] * out[2] >= 0 ? [ids[0], ids[2], ids[1]] : ids));
    }
  }
  return { pos, tris, color };
}

const enc = new TextEncoder();
/** The mesh in a 3D file format. */
export function encodeMesh(m: Mesh3D, f: Mesh3DFormat, name: string): Blob {
  const [r, g, b] = m.color;
  if (f === 'obj') {
    const L = [`# ${name} — exported from VectorForge 3D and Materials`, `o ${name.replace(/\s+/g, '_') || 'Solid'}`];
    for (let i = 0; i < m.pos.length; i += 3) L.push(`v ${m.pos[i].toFixed(4)} ${m.pos[i + 1].toFixed(4)} ${m.pos[i + 2].toFixed(4)} ${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`);
    for (let i = 0; i < m.tris.length; i += 3) L.push(`f ${m.tris[i] + 1} ${m.tris[i + 1] + 1} ${m.tris[i + 2] + 1}`);
    return new Blob([L.join('\n') + '\n'], { type: 'model/obj' });
  }
  if (f === 'stl') {
    const n = m.tris.length / 3, buf = new ArrayBuffer(84 + n * 50), v = new DataView(buf);
    new Uint8Array(buf).set(enc.encode(`VectorForge ${name}`.slice(0, 79)));
    v.setUint32(80, n, true);
    for (let t = 0; t < n; t++) {
      const P = [0, 1, 2].map((k) => { const i = m.tris[t * 3 + k] * 3; return [m.pos[i], m.pos[i + 1], m.pos[i + 2]] as V3; });
      const nn = cross(sub(P[1], P[0]), sub(P[2], P[0])), l = Math.hypot(...nn) || 1, o = 84 + t * 50;
      for (let k = 0; k < 3; k++) v.setFloat32(o + k * 4, nn[k] / l, true);
      P.forEach((q, j) => { for (let k = 0; k < 3; k++) v.setFloat32(o + 12 + j * 12 + k * 4, q[k], true); });
      v.setUint16(o + 48, 0, true);
    }
    return new Blob([buf], { type: 'model/stl' });
  }
  // glTF 2.0, the buffer inside as a data URI.
  const pos = new Float32Array(m.pos), idx = new Uint32Array(m.tris);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[i + k]); max[k] = Math.max(max[k], pos[i + k]); }
  const bytes = new Uint8Array(pos.byteLength + idx.byteLength);
  bytes.set(new Uint8Array(pos.buffer), 0); bytes.set(new Uint8Array(idx.buffer), pos.byteLength);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const gltf = {
    asset: { version: '2.0', generator: 'VectorForge' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ name: 'Art', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [r, g, b, 1], metallicFactor: 0, roughnessFactor: 0.6 } }],
    buffers: [{ byteLength: bytes.length, uri: `data:application/octet-stream;base64,${btoa(bin)}` }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength, target: 34962 }, { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength, target: 34963 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5125, count: idx.length, type: 'SCALAR' },
    ],
  };
  return new Blob([JSON.stringify(gltf)], { type: 'model/gltf+json' });
}
