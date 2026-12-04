// In MotionForge.exe a model's folder can be read, so its textures come along without picking them one by one.
import { native } from '../io/neutralino';
import { TEXTURE_EXT, extOf, isModelFile, referencedFiles } from './load';

const TEXTURE_FOLDERS = ['', 'textures', 'texture', 'maps'];

export async function siblingFiles(file: File, path: string | null, have: File[]): Promise<File[]> {
  const n = native();
  if (!n || !path || !isModelFile(file.name)) return [];
  const dir = path.replace(/[\\/][^\\/]*$/, '');
  // Everything in the folder (and its texture folders), by lower-case name.
  const found = new Map<string, string>();
  for (const sub of TEXTURE_FOLDERS) {
    const d = sub ? `${dir}/${sub}` : dir;
    for (const e of await n.filesystem.readDirectory(d).catch(() => [])) if (e.type === 'FILE' && !found.has(e.entry.toLowerCase())) found.set(e.entry.toLowerCase(), `${d}/${e.entry}`);
  }
  const names = new Set(have.map((f) => f.name.toLowerCase())), out: File[] = [];
  const take = async (name: string) => {
    const p = found.get(name);
    if (!p || names.has(name)) return null;
    names.add(name);
    const f = new File([await n.filesystem.readBinaryFile(p)], p.split(/[\\/]/).pop()!);
    out.push(f);
    return f;
  };
  const data = await file.arrayBuffer(), mtls: Record<string, string> = {};
  for (const name of referencedFiles(file.name, data)) {
    const f = await take(name);
    if (f && extOf(name) === 'mtl') mtls[name] = await f.text();
  }
  for (const name of referencedFiles(file.name, data, mtls)) await take(name);
  // An .fbx names its textures in binary, and an .obj may come with a picture and no .mtl: take the pictures that
  // share the model's name or lie in a texture folder (or, for an .fbx, a handful beside it).
  const base = file.name.replace(/\.[^.]+$/, '').toLowerCase();
  const pictures = [...found.keys()].filter((k) => TEXTURE_EXT.includes(extOf(k)));
  const beside = pictures.filter((k) => k.startsWith(base) || found.get(k)!.slice(dir.length + 1).includes('/'));
  const extra = extOf(file.name) === 'fbx' ? (pictures.length <= 24 ? pictures : beside) : extOf(file.name) === 'obj' && !Object.keys(mtls).length ? beside : [];
  for (const name of extra.slice(0, 24)) await take(name);
  return out;
}
