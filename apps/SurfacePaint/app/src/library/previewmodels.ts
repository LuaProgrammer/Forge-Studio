// The models Library thumbnails are drawn on (Edit › Preferences › Thumbnails, or right-click a material card):
// materials and smart materials each have their own choice. Every model has clean, non-overlapping UVs (smart
// material masks are worked out in UV space) and fits in a sphere of radius 1.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type PreviewModel = 'sphere' | 'shape' | 'cube' | 'cylinder';
export const PREVIEW_MODELS: { v: PreviewModel; l: string }[] = [
  { v: 'sphere', l: 'Sphere' }, { v: 'shape', l: 'Rounded box with ring' }, { v: 'cube', l: 'Rounded cube' }, { v: 'cylinder', l: 'Cylinder' },
];

/** Lay part of a mesh's UVs into one cell of an atlas. */
function atlas(g: THREE.BufferGeometry, cell: (vertex: number) => [number, number, number, number], pad = 0.012) {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) { const [x, y, w, hh] = cell(i); uv.setXY(i, x + pad + uv.getX(i) * (w - 2 * pad), y + pad + uv.getY(i) * (hh - 2 * pad)); }
}
const clean = (g: THREE.BufferGeometry) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; };
/** A finely divided cube pushed into a rounded box; its six faces in a 3×2 block of cells starting at row y0. */
function roundedBox(rows: number, y0: number) {
  const H = 0.5, R = 0.13, SEG = 30;
  const box = new THREE.BoxGeometry(1, 1, 1, SEG, SEG, SEG).toNonIndexed();
  const p = box.attributes.position as THREE.BufferAttribute, n = box.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3(), c = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    c.set(Math.max(-H + R, Math.min(H - R, v.x)), Math.max(-H + R, Math.min(H - R, v.y)), Math.max(-H + R, Math.min(H - R, v.z)));
    w.subVectors(v, c); if (w.lengthSq() < 1e-12) w.fromBufferAttribute(n, i);
    w.normalize(); p.setXYZ(i, c.x + w.x * R, c.y + w.y * R, c.z + w.z * R); n.setXYZ(i, w.x, w.y, w.z);
  }
  const perFace = p.count / 6;
  atlas(box, (i) => { const f = Math.floor(i / perFace); return [(f % 3) / 3, y0 + Math.floor(f / 3) / rows, 1 / 3, 1 / rows]; });
  return clean(box);
}
function fit(g: THREE.BufferGeometry) {
  g.computeBoundingSphere(); const s = 1 / (g.boundingSphere!.radius || 1); g.scale(s, s, s); g.computeBoundingBox(); g.computeBoundingSphere(); return g;
}

const cache = new Map<PreviewModel, THREE.BufferGeometry>();
/** The model's geometry (non-indexed, position / normal / uv), made once and kept. */
export function previewGeometry(kind: PreviewModel): THREE.BufferGeometry {
  let g = cache.get(kind); if (g) return g;
  if (kind === 'sphere') g = clean(new THREE.SphereGeometry(1, 96, 64).toNonIndexed());
  else if (kind === 'cube') g = roundedBox(2, 0);
  else if (kind === 'cylinder') {
    // the side wraps across the top two thirds, each cap gets a cell in the bottom row
    const side = new THREE.CylinderGeometry(0.62, 0.62, 1.15, 96, 24, true).toNonIndexed(); atlas(side, () => [0, 1 / 3, 1, 2 / 3]);
    const cap = (y: number, flip: boolean, x: number) => { const c = new THREE.CircleGeometry(0.62, 96).toNonIndexed(); c.rotateX(flip ? Math.PI / 2 : -Math.PI / 2); c.translate(0, y, 0); atlas(c, () => [x, 0, 1 / 3, 1 / 3]); return clean(c); };
    g = mergeGeometries([clean(side), cap(0.575, false, 0), cap(-0.575, true, 1 / 3)])!;
  } else {
    // the rounded box with a ring sunk into it (edges, creases and flat faces): six faces, the ring along the bottom row
    const box = roundedBox(3, 1 / 3);
    const ring = new THREE.TorusGeometry(0.555, 0.085, 14, 72).toNonIndexed(); ring.rotateX(Math.PI / 2);
    atlas(ring, () => [0, 0, 1, 1 / 3]);
    g = mergeGeometries([box, clean(ring)])!;
  }
  fit(g); cache.set(kind, g); return g;
}
/** How the model is turned to face the camera. */
export const previewRotation = (kind: PreviewModel): [number, number, number] => (kind === 'sphere' ? [0, 0, 0] : kind === 'cylinder' ? [0.38, -0.5, 0] : [0.42, -0.62, 0]);
/** How many times a material's textures repeat across the model's UVs. */
export const previewTiling = (kind: PreviewModel) => (kind === 'sphere' ? [2, 1] : kind === 'cylinder' ? [2.5, 2.5] : [3, 3]);
