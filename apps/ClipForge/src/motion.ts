// MotionForge animations as clips (spec step 7). A .mfproj file (or one of ClipForge's own animated presets) is read with
// MotionForge's own model and renderer (packages/motion) and drawn as vectors at the size it is shown, frame by frame: sharp
// at any zoom, never a video in between. Its sound layers are mixed once into one sound, heard and exported with it.
// A file on the disk is followed: saved again in MotionForge, the clips show the new version (main.ts `followMotion`).
//
// The renderer draws "the project" (a module-level P in packages/motion), so drawing one animation swaps it in and
// back. Pictures, sounds and fonts the file carries are loaded once; 3D models need three.js, which stays in MotionForge:
// they don't show here (the Bin says so).
import { renderFrameCanvas } from '@forge/motion/render/draw';
import { P, setProject } from '@forge/motion/core/model/project';
import { addAsset, normalizeProject } from '@forge/motion/core/model/load';
import { addSoundAsset, hasSound, mixSounds } from '@forge/motion/core/sound';
import { motionHost, setMotionHost } from '@forge/motion/host';

/** What a .mfproj file holds (MotionForge's `projectJSON`). */
export interface MotionFile { format: 'motionforge'; version?: number; project: any; assets?: Record<string, any>; fonts?: { family: string; style: string; data: string }[] }
export interface Motion {
  /** The project, read and filled out (drawn as it is). */
  p: any;
  w: number; h: number; fps: number; duration: number;
  /** Its sound layers mixed (48 kHz stereo, from 0 to its end); null: silent. */
  sound: AudioBuffer | null;
  /** The text layers, for changing their words on a clip (id → name and words). */
  texts: { id: string; name: string; text: string }[];
  /** Things it has that ClipForge can't draw (3D models). */
  missing: string[];
}

let at = 0;
setMotionHost({ time: () => at, playing: () => false, warpGradients: () => true, renderModel: () => null });

export function isMotionFile(o: unknown): o is MotionFile { return !!o && typeof o === 'object' && (o as MotionFile).format === 'motionforge' && !!(o as MotionFile).project; }
export function parseMotion(text: string): MotionFile {
  let o: unknown;
  try { o = JSON.parse(text); } catch { throw new Error('This isn’t a MotionForge project (it can’t be read)'); }
  if (!isMotionFile(o)) throw new Error('This isn’t a MotionForge project');
  return o;
}

const STYLE_WEIGHTS = ['thin', 'extralight', 'light', 'regular', 'medium', 'semibold', 'bold', 'extrabold', 'black'];
const loadedFonts = new Set<string>();
/** The fonts a project carries (fonts this PC has already stay as they are). */
async function addFonts(fonts: MotionFile['fonts']) {
  for (const f of fonts ?? []) {
    const key = `${f.family}|${f.style}`;
    if (!f?.family || !f.data || loadedFonts.has(key)) continue;
    loadedFonts.add(key);
    if (document.fonts.check(`16px "${f.family}"`) && [...document.fonts].every((x) => x.family !== f.family)) continue;   // installed
    try {
      const bare = f.style.toLowerCase().replace(/[\s-]|italic|oblique/g, '') || 'regular', i = STYLE_WEIGHTS.indexOf(bare === 'normal' ? 'regular' : bare);
      const bin = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
      const face = new FontFace(f.family, bin, { weight: String(i < 0 ? 400 : (i + 1) * 100), style: /italic|oblique/i.test(f.style) ? 'italic' : 'normal' });
      await face.load(); document.fonts.add(face);
    } catch (e) { console.warn('font in an animation could not be loaded', f.family, e); }
  }
}

/** Read a MotionForge file into something to draw (its pictures, sounds and fonts loaded). */
export async function loadMotion(o: MotionFile): Promise<Motion> {
  const missing: string[] = [];
  await Promise.all(Object.entries(o.assets ?? {}).map(async ([id, a]: [string, any]) => {
    if (a.kind === 'model') { missing.push(`the 3D model ${a.name}`); return; }
    if (a.kind === 'sound') { await addSoundAsset(a.name, a.data, id).catch(() => missing.push(`the sound ${a.name}`)); return; }
    await addAsset(a.data, a.name, id, a.w, a.h);
  }));
  await addFonts(o.fonts);
  const p = normalizeProject(JSON.parse(JSON.stringify(o.project)));
  const was = P; setProject(p);
  let mix: Promise<AudioBuffer | null> = Promise.resolve(null);
  try { if (hasSound()) mix = mixSounds(0, p.duration, 48000); } finally { setProject(was); }
  const sound = await mix.catch(() => null);
  const texts = p.layers.filter((L: any) => L.type === 'text').map((L: any) => ({ id: L.id, name: L.name ?? 'Text', text: String(L.text ?? '') }));
  return { p, w: p.w, h: p.h, fps: p.fps || 30, duration: Math.max(1 / (p.fps || 30), p.duration), sound, texts, missing };
}

/** Draw `mo` at `t` seconds into it, `w` × `h` px, onto `c` (cleared first: what the animation doesn't cover stays
 *  see-through, its background only where it has one). `words`: text layers' words changed on the clip. */
export function drawMotion(mo: Motion, t: number, w: number, h: number, c: HTMLCanvasElement | OffscreenCanvas, words?: Record<string, string>) {
  const was = P, keep: [any, string][] = [];
  setProject(mo.p); const before = at; at = t;
  try {
    if (words) for (const L of mo.p.layers) if (L.type === 'text' && words[L.id] != null) { keep.push([L, L.text]); L.text = words[L.id]; }
    renderFrameCanvas(Math.max(0, Math.min(t, mo.duration - 1e-4)), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), c);
  } finally {
    for (const [L, x] of keep) L.text = x;
    at = before; setProject(was);
  }
}
export { motionHost };
