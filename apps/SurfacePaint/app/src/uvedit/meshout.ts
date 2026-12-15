// UV editor, saving the mesh with its new UVs as a new file (OBJ or glTF). One material per texture set, named
// after it, so opening the file again gives the same sets.
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { M } from '../core/model';
import { TS } from '../layers/sets';
import { deliver, exportBase } from '../io/export';

const r6 = (x: number) => (Math.abs(x) < 5e-7 ? '0' : x.toFixed(6).replace(/\.?0+$/, ''));
export function objText(): string {
  const md = M.model!; const P = md.pos, N = md.nrm, U = md.uv;
  const out: string[] = [`# ${exportBase()}: mesh with edited UVs`, `mtllib ${exportBase()}.mtl`];
  const vk = new Map<string, number>(), tk = new Map<string, number>(), nk = new Map<string, number>();
  const vs: string[] = [], ts: string[] = [], ns: string[] = [];
  const idx = (m: Map<string, number>, list: string[], line: string) => { let i = m.get(line); if (i === undefined) { i = list.length + 1; m.set(line, i); list.push(line); } return i; };
  const faces: string[] = [];
  const sets = TS.sets.length ? TS.sets : [{ name: md.name || 'Main', range: { start: 0, count: P.length / 9 } } as any];
  for (const t of sets) {
    faces.push(`g ${t.name}`, `usemtl ${t.name}`);
    for (let f = t.range.start; f < t.range.start + t.range.count; f++) {
      const c: string[] = [];
      for (let k = 0; k < 3; k++) {
        const p = f * 9 + k * 3, u = f * 6 + k * 2;
        const v = idx(vk, vs, `v ${r6(P[p])} ${r6(P[p + 1])} ${r6(P[p + 2])}`);
        const tt = idx(tk, ts, `vt ${r6(U[u])} ${r6(U[u + 1])}`);
        const n = idx(nk, ns, `vn ${r6(N[p])} ${r6(N[p + 1])} ${r6(N[p + 2])}`);
        c.push(`${v}/${tt}/${n}`);
      }
      faces.push('f ' + c.join(' '));
    }
  }
  return out.concat(vs, ts, ns, faces).join('\n') + '\n';
}
function mtlText() { return (TS.sets.length ? TS.sets.map((t) => t.name) : ['Main']).map((n) => `newmtl ${n}\nKd 0.8 0.8 0.8\n`).join('\n'); }

export async function saveMeshAs(fmt: 'obj' | 'glb') {
  if (!M.model) return;
  const name = exportBase() + '_uv';
  if (fmt === 'obj') {
    await deliver(name, [{ name: name + '.obj', data: new Blob([objText().replace(`mtllib ${exportBase()}.mtl`, `mtllib ${name}.mtl`)], { type: 'text/plain' }) }, { name: name + '.mtl', data: new Blob([mtlText()], { type: 'text/plain' }) }], name + '.zip');
    return;
  }
  const g = M.model.geometry!.clone();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  const mats = (TS.sets.length ? TS.sets : [{ name: 'Main' } as any]).map((t) => { const m = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.6 }); m.name = t.name; return m; });
  const mesh = new THREE.Mesh(g, mats.length > 1 ? mats : mats[0]); mesh.name = exportBase();
  const sc = new THREE.Scene(); sc.add(mesh);
  const out = await new GLTFExporter().parseAsync(sc, { binary: true });
  g.dispose(); mats.forEach((m) => m.dispose());
  await deliver(name, [{ name: name + '.glb', data: new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' }) }], name + '.glb', true);
}
