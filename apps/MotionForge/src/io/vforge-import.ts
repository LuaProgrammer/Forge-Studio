// Bringing a VectorForge drawing into MotionForge, as if both were one suite: dropped into a composition it becomes
// one group named after the file, centered; opened on its own it is a new composition of the drawing's size.
import { MAX_SIDE } from '../core/limits';
import { Docs } from '../core/documents';
import { normalizeOrder } from '../core/groups';
import { commit } from '../core/history';
import { Assets, P, newLayer, newProject, setStatic } from '../core/model/project';
import { clamp, mkCanvas, cx } from '../core/util';
import { Prefs } from '../state/prefs';
import { S, selLayer, layerById } from '../state/app-state';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';
import { addAsset } from './persistence';
import { convertVforge, parseVforge, type Converted } from './vforge-convert';

/** How far the alphabetic baseline sits below the canvas 'middle' line for a font. */
function baselineDrop(font: string, size: number) {
  const c = cx(mkCanvas(4, 4));
  c.font = font;
  c.textBaseline = 'alphabetic';
  const a = c.measureText('x').actualBoundingBoxAscent;
  c.textBaseline = 'middle';
  const m = c.measureText('x').actualBoundingBoxAscent;
  const d = a - m;
  return Number.isFinite(d) && d > 0 ? d : size * 0.3;
}

async function loadPictures(v: Converted) {
  const ids = new Map<string, string>();
  for (const im of v.images) {
    let id = ids.get(im.asset);
    if (!id) { id = await addAsset(im.data, im.name) as string; ids.set(im.asset, id); }
    const a = Assets[id], kx = im.w / (a.w || im.w), ky = im.h / (a.h || im.h);
    const L = im.layer, anchor = L.props.anchor.v, scale = L.props.scale.v;
    L.asset = id;
    setStatic(L, 'anchor', [anchor[0] / kx, anchor[1] / ky]);
    setStatic(L, 'scale', [scale[0] * kx, scale[1] * ky]);
  }
  // Picture fills: the paint points at MotionForge's copy of its picture.
  for (const f of v.fills) {
    let id = ids.get(f.paint.vf.asset);
    if (!id) { id = await addAsset(f.data, f.name) as string; ids.set(f.paint.vf.asset, id); }
    f.paint.vf.asset = id;
  }
}

async function read(file: File) {
  // Fonts first, so text is measured with the right ones.
  await document.fonts?.ready;
  const v = convertVforge(parseVforge(await file.text()), file.name, { baselineDrop });
  await loadPictures(v);
  return v;
}

const report = (v: Converted, what: string) => toast(v.notes.length ? `${what} — ${v.notes.join(' · ')}` : what, v.notes.length ? 6000 : 2200);

/** The drawing as one group in the open composition, centered (or around `at`), shrunk only if it is larger. */
export async function importVforge(file: File, at?: number[]) {
  const v = await read(file);
  if (!v.layers.length) return toast(`${file.name} has nothing to import`);
  const b = v.bounds ?? { x: 0, y: 0, w: v.w, h: v.h };
  const G = newLayer('null', { name: v.name });
  const middle = [b.x + b.w / 2, b.y + b.h / 2];
  const fit = Math.min(1, P.w / Math.max(1, b.w), P.h / Math.max(1, b.h));
  setStatic(G, 'anchor', middle);
  setStatic(G, 'position', at ? [at[0], at[1]] : [P.w / 2, P.h / 2]);
  setStatic(G, 'scale', [Math.round(fit * 10000) / 100, Math.round(fit * 10000) / 100]);
  for (const L of v.layers) if (!L.parent) L.parent = G.id;
  // Above the selected layer, outside any group it is in.
  let top = selLayer();
  while (top?.parent && layerById(top.parent)) top = layerById(top.parent);
  const i = top ? clamp(P.layers.indexOf(top), 0, P.layers.length) : 0;
  P.layers.splice(i, 0, G, ...v.layers);
  normalizeOrder(P);
  S.sel = G.id;
  S.selSet = new Set([G.id]);
  commit('Import VectorForge drawing');
  UI.refreshAll();
  report(v, `Added “${v.name}” (${v.layers.length} layers)`);
}

/** The drawing as a new composition of its page's size. */
export async function openVforge(file: File) {
  const v = await read(file);
  const k = Math.min(1, MAX_SIDE / Math.max(v.w, v.h));
  const p = newProject({ name: v.name, w: Math.round(v.w * k), h: Math.round(v.h * k), fps: Prefs.lastComp?.fps ?? 30, duration: Prefs.lastComp?.duration ?? 2, bg: v.background, layers: v.layers });
  if (v.guides.length) p.guides = v.guides.map((g) => ({ a: g.a, v: g.v * k }));
  if (k < 1) {
    // A very large page is scaled down inside one group.
    const G = newLayer('null', { name: v.name });
    setStatic(G, 'scale', [k * 100, k * 100]);
    for (const L of p.layers) if (!L.parent) L.parent = G.id;
    p.layers = [G, ...p.layers];
  }
  Docs.open(normalizeOrder(p));
  report(v, `Opened ${file.name}`);
}
