// 3D Import › To vector: the model as flat vector shapes, like Inkscape's 3D Polyhedron. Every triangle facing the
// camera is projected to the page and shaded by the same sun and fill light as the view (Lambert, so it matches the
// render's diffuse look); neighbouring triangles that lie in one plane (within an angle) and get the same color are
// merged into one polygon, so a cube is six quads, not twelve triangles. Shapes are stacked back to front (painter's
// algorithm), which hides what is behind. Edges can be stroked (hidden-line drawings) or drawn alone (X-ray wires).
import * as THREE from 'three';
import polygonClipping, { type Polygon, type Ring } from 'polygon-clipping';
import type { Scene3D } from './scene3d';

export type VectorStyle = 'shaded' | 'shaded-edges' | 'hidden-line' | 'xray';
export interface VectorOptions {
  style: VectorStyle;
  /** Shading in this many flat tones (0: every face its own shade). */
  steps: number;
  /** Merge neighbouring faces whose normals differ by up to this many degrees (and that end up the same color). */
  mergeAngle: number;
  edgeColor: string;
  edgeWidth: number;
  /** Hidden-line fill. */
  paperColor: string;
}
export interface VectorShape { rings: [number, number][][]; fill: string | null; stroke: string | null; strokeWidth: number; depth: number; open?: boolean }

const LIMIT = 60000;

/** sRGB hex of a linear color (clamped). */
function hex(c: THREE.Color) { return '#' + c.clone().convertLinearToSRGB().getHexString(); }

export function vectorize(scene: Scene3D, W: number, H: number, o: VectorOptions): VectorShape[] {
  scene.update(W / H);
  const cam = scene.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
  cam.updateMatrixWorld(true);
  const persp = (cam as THREE.PerspectiveCamera).isPerspectiveCamera;
  const camPos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
  const viewDir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
  const { dir: L, color: sunColor, light, ambient } = scene.lighting();
  const sky = new THREE.Color('#ffffff').convertSRGBToLinear(), ground = new THREE.Color('#5a5a5a').convertSRGBToLinear();
  const shade = (albedo: THREE.Color, n: THREE.Vector3) => {
    let d = Math.max(0, n.dot(L));
    if (o.steps > 1) d = Math.round(d * (o.steps - 1)) / (o.steps - 1);
    const hemi = ground.clone().lerp(sky, n.y * 0.5 + 0.5).multiplyScalar(ambient);
    const direct = sunColor.clone().convertSRGBToLinear().multiplyScalar(light * d);
    return albedo.clone().multiply(direct.add(hemi).multiplyScalar(1 / Math.PI));
  };
  const toScreen = (p: THREE.Vector3): [number, number] => { const q = p.clone().project(cam); return [((q.x + 1) / 2) * W, ((1 - q.y) / 2) * H]; };
  const viewZ = (p: THREE.Vector3) => p.clone().applyMatrix4(cam.matrixWorldInverse).z;

  interface Tri { pts: [number, number][]; n: THREE.Vector3; color: string; z: number; keys: string[]; mat: number }
  const tris: Tri[] = [];
  const wires: [number, number][][] = [];
  const wireSeen = new Set<string>();
  let meshNo = 0;
  for (const { mesh, materials } of scene.meshes()) {
    meshNo++;
    const g = mesh.geometry, P = g.attributes.position, C = g.attributes.color as THREE.BufferAttribute | undefined;
    const idx = g.index, count = idx ? idx.count : P.count;
    if (count / 3 > LIMIT) throw new Error(`This model has ${Math.round(count / 3).toLocaleString()} triangles in one part: that is too many to turn into shapes one by one.`);
    const M = mesh.matrixWorld, flip = M.determinant() < 0;
    const groups = g.groups.length ? g.groups : [{ start: 0, count, materialIndex: 0 }];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const key = (v: THREE.Vector3) => `${meshNo}:${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)}`;
    for (const gr of groups) {
      const mat = materials[gr.materialIndex ?? 0] ?? materials[0];
      const mc = (mat as THREE.MeshStandardMaterial)?.color;
      const own = scene.view.material === 'clay' ? new THREE.Color(scene.view.color).convertSRGBToLinear() : mc ? mc.clone() : new THREE.Color(1, 1, 1);
      for (let t = gr.start; t + 2 < Math.min(count, gr.start + gr.count); t += 3) {
        const i0 = idx ? idx.getX(t) : t, i1 = idx ? idx.getX(t + 1) : t + 1, i2 = idx ? idx.getX(t + 2) : t + 2;
        a.fromBufferAttribute(P, i0).applyMatrix4(M); b.fromBufferAttribute(P, flip ? i2 : i1).applyMatrix4(M); c.fromBufferAttribute(P, flip ? i1 : i2).applyMatrix4(M);
        const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
        if (n.lengthSq() < 1e-18) continue;
        n.normalize();
        const sa = toScreen(a), sb = toScreen(b), sc = toScreen(c);
        if (o.style === 'xray') {
          for (const [p, q, kp, kq] of [[sa, sb, key(a), key(b)], [sb, sc, key(b), key(c)], [sc, sa, key(c), key(a)]] as [[number, number], [number, number], string, string][]) {
            const k = kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`;
            if (!wireSeen.has(k)) { wireSeen.add(k); wires.push([p, q]); }
          }
          continue;
        }
        // Facing the camera?
        const toCam = persp ? new THREE.Vector3().subVectors(camPos, a) : viewDir.clone().negate();
        if (n.dot(toCam) <= 0) continue;
        let albedo = own.clone();
        if (C && scene.view.material !== 'clay') { const vc = new THREE.Color(); for (const i of [i0, i1, i2]) vc.add(new THREE.Color(C.getX(i), C.getY(i), C.getZ(i)).multiplyScalar(1 / 3)); albedo = albedo.multiply(vc); }
        tris.push({ pts: [sa, sb, sc], n, color: hex(shade(albedo, n)), z: (viewZ(a) + viewZ(b) + viewZ(c)) / 3, keys: [key(a), key(b), key(c)], mat: meshNo * 1000 + (gr.materialIndex ?? 0) });
      }
    }
  }
  scene.update();
  if (o.style === 'xray') {
    if (wires.length > LIMIT * 3) throw new Error('Too many edges for an X-ray drawing.');
    return [{ rings: wires, fill: null, stroke: o.edgeColor, strokeWidth: o.edgeWidth, depth: 0, open: true }];
  }
  if (tris.length > LIMIT) throw new Error(`${tris.length.toLocaleString()} visible faces is a lot of shapes: that is too many to turn into shapes one by one.`);

  // Merge neighbours: same part and material, close normals, same color.
  const parent = tris.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const cosMax = Math.cos((Math.max(0.01, o.mergeAngle) * Math.PI) / 180);
  const byEdge = new Map<string, number>();
  tris.forEach((t, i) => {
    for (let e = 0; e < 3; e++) {
      const p = t.keys[e], q = t.keys[(e + 1) % 3], k = p < q ? `${p}|${q}` : `${q}|${p}`;
      const j = byEdge.get(k);
      if (j === undefined) { byEdge.set(k, i); continue; }
      const u = tris[j];
      if (u.mat === t.mat && u.color === t.color && u.n.dot(t.n) >= cosMax) { const a = find(i), b = find(j); if (a !== b) parent[a] = b; }
    }
  });
  const patches = new Map<number, Tri[]>();
  tris.forEach((t, i) => { const r = find(i); const l = patches.get(r); if (l) l.push(t); else patches.set(r, [t]); });

  const fill = o.style === 'hidden-line' ? o.paperColor : null;
  const stroke = o.style === 'shaded' ? null : o.edgeColor;
  const out: VectorShape[] = [];
  for (const list of patches.values()) {
    let rings: [number, number][][];
    if (list.length === 1) rings = [list[0].pts];
    else {
      const polys: Polygon[] = list.map((t) => [[...t.pts, t.pts[0]] as Ring]);
      try {
        const u = polygonClipping.union(polys[0], ...polys.slice(1));
        rings = u.flatMap((poly) => poly.map((ring) => ring.slice(0, -1) as [number, number][]));
      } catch { rings = list.map((t) => t.pts); }
    }
    out.push({ rings, fill: fill ?? list[0].color, stroke, strokeWidth: o.edgeWidth, depth: list.reduce((s, t) => s + t.z, 0) / list.length });
  }
  // Back to front (view-space z is negative in front of the camera: smaller is farther).
  out.sort((p, q) => p.depth - q.depth);
  return out;
}
