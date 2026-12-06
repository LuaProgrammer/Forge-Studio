// Reading 3D model files (glTF / GLB, OBJ + MTL, FBX) with their textures, like VectorForge's and SurfacePaint's
// importers. Everything a model needs travels with it: `side` holds the picked textures, .mtl and .bin files as data
// URLs, found by file name whatever folder the model says they are in.
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const MODEL_EXT = ['glb', 'gltf', 'obj', 'fbx'];
export const TEXTURE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tga'];
/** Files that can travel with a model. */
export const SIDE_EXT = [...TEXTURE_EXT, 'mtl', 'bin'];
export const extOf = (name: string) => name.split('.').pop()!.toLowerCase();
export const isModelFile = (name: string) => MODEL_EXT.includes(extOf(name));

export interface SideFile { name: string; data: string }
export interface LoadedModel {
  object: THREE.Object3D;
  /** Texture or material files the model asks for that weren't given. */
  missing: string[];
  triangles: number;
  textures: number;
  /** The animations that came in the file (glTF, FBX), to pose the model on the timeline. */
  clips: THREE.AnimationClip[];
}

const fileName = (u: string) => { const last = u.split(/[\\/]/).pop() ?? ''; try { return decodeURIComponent(last).toLowerCase(); } catch { return last.toLowerCase(); } };
export function dataBytes(data: string): ArrayBuffer {
  const bin = atob(data.slice(data.indexOf(',') + 1)), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
const textOf = (data: string) => new TextDecoder().decode(dataBytes(data));

const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'specularMap'] as const;

export async function parseModel(name: string, data: string, side: SideFile[] = []): Promise<LoadedModel> {
  const ext = extOf(name);
  const files = new Map(side.map((f) => [f.name.toLowerCase(), f.data]));
  const missing = new Set<string>();
  const manager = new THREE.LoadingManager();
  let started = false, done: () => void = () => { };
  const settled = new Promise<void>((res) => { done = res; });
  manager.onStart = () => { started = true; };
  manager.onLoad = () => done();
  manager.setURLModifier((u) => {
    if (u.startsWith('data:') || u.startsWith('blob:')) return u;
    const n = fileName(u), hit = files.get(n);
    if (hit) return hit;
    missing.add(n);
    // A blank pixel instead of a request that can't succeed.
    return 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=';
  });
  manager.addHandler(/\.tga$/i, new TGALoader(manager));
  let object: THREE.Object3D, clips: THREE.AnimationClip[] = [];
  if (ext === 'glb' || ext === 'gltf') {
    const payload = ext === 'glb' ? dataBytes(data) : textOf(data);
    const gltf = await new Promise<{ scene: THREE.Object3D; animations?: THREE.AnimationClip[] }>((res, rej) => new GLTFLoader(manager).parse(payload, '', res as never, rej));
    object = gltf.scene;
    clips = gltf.animations ?? [];
  } else if (ext === 'obj') {
    const text = textOf(data);
    const obj = new OBJLoader(manager);
    // The material libraries it names, or any .mtl that came along.
    const named = [...text.matchAll(/^mtllib\s+(.+?)\s*$/gm)].map((m) => fileName(m[1]));
    const given = side.filter((f) => extOf(f.name) === 'mtl');
    const mtl = given.find((f) => named.includes(f.name.toLowerCase())) ?? given[0];
    if (mtl) {
      const mats = new MTLLoader(manager).parse(textOf(mtl.data), '');
      mats.preload();
      obj.setMaterials(mats);
    } else for (const n of named) missing.add(n);
    object = obj.parse(text);
    // OBJLoader gives faceted normals when the file has none: build smooth ones that keep hard edges over 60°.
    if (!/^vn\s/m.test(text)) object.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.deleteAttribute('normal'); m.geometry = toCreasedNormals(m.geometry, Math.PI / 3); } });
  } else if (ext === 'fbx') { object = new FBXLoader(manager).parse(dataBytes(data), ''); clips = object.animations ?? []; }
  else throw new Error(`Unsupported model format .${ext} (use OBJ, FBX, glTF or GLB)`);
  // Textures still loading (OBJ, FBX).
  if (started) await Promise.race([settled, new Promise<void>((res) => setTimeout(res, 8000))]);
  let meshes: THREE.Mesh[] = [], triangles = 0;
  object.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { meshes.push(m); const g = m.geometry; triangles += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  if (!meshes.length) throw new Error('No meshes in this file.');
  const textured = () => meshes.some((m) => [m.material].flat().some((mt) => MAPS.some((k) => (mt as any)[k])));
  // A model without material links but with one picture next to it (an OBJ and its texture): use that picture.
  const pictures = side.filter((f) => TEXTURE_EXT.includes(extOf(f.name)));
  if (!textured() && pictures.length) {
    const pick = pictures.find((f) => /base|albedo|diffuse|color|colour/i.test(f.name)) ?? pictures[0];
    const loader = extOf(pick.name) === 'tga' ? new TGALoader() : new THREE.TextureLoader();
    const tex = await loader.loadAsync(pick.data);
    tex.colorSpace = THREE.SRGBColorSpace;
    for (const m of meshes) if (m.geometry.attributes.uv) for (const mt of [m.material].flat() as any[]) { mt.map = tex; mt.color?.set('#ffffff'); mt.needsUpdate = true; }
  }
  const textures = new Set<unknown>();
  for (const m of meshes) for (const mt of [m.material].flat()) for (const k of MAPS) if ((mt as any)[k]) textures.add((mt as any)[k]);
  clips = clips.filter((c) => c.duration > 0 && c.tracks.length);
  clips.forEach((c, i) => { if (!c.name) c.name = `Animation ${i + 1}`; });
  return { object, missing: [...missing], triangles: Math.round(triangles), textures: textures.size, clips };
}

/** The side files a model names (used to fetch them from its folder in the exe). */
export function referencedFiles(name: string, data: ArrayBuffer, mtls: Record<string, string> = {}): string[] {
  const ext = extOf(name), out = new Set<string>();
  const text = () => new TextDecoder().decode(data);
  if (ext === 'obj') for (const m of text().matchAll(/^mtllib\s+(.+?)\s*$/gm)) out.add(fileName(m[1]));
  if (ext === 'gltf') {
    try { const j = JSON.parse(text()); for (const x of [...(j.buffers ?? []), ...(j.images ?? [])]) if (x.uri && !x.uri.startsWith('data:')) out.add(fileName(x.uri)); } catch { /* reported by the loader */ }
  }
  // Texture lines of an .mtl: the file is the last word.
  for (const t of Object.values(mtls)) for (const m of t.matchAll(/^\s*(?:map_\w+|bump|disp|decal|norm)\s+(.+?)\s*$/gm)) out.add(fileName(m[1].split(/\s+/).pop()!));
  return [...out];
}
