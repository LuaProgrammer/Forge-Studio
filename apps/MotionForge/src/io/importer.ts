import { MAX_SIDE } from '../core/limits';
import { subsBounds } from '@forge/motion/core/geometry/path';
import { commit } from '../core/history';
import { addLayer } from '../core/layer-ops';
import { Docs } from '../core/documents';
import { Assets, P, newLayer, newProject, setStatic } from '@forge/motion/core/model/project';
import { Prefs } from '../state/prefs';
import { PD } from '@forge/motion/core/model/schema';
import { deep, h } from '@forge/motion/core/util';
import { NONE } from '../demos/demos';
import { addAsset, addModelAsset, openProjectObj, readFileAs } from './persistence';
import { SIDE_EXT, extOf, isModelFile } from '../model3d/load';
import { addSoundAsset, isSoundFile } from '../audio/sound';
import { importVforge, openVforge } from './vforge-import';
import { centerPath, svgToLayers } from './svg-import';
import { S, layerById, selLayer } from '../state/app-state';
import { Dialog } from '../ui/components/dialog';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';

/** What went wrong, in words: never "undefined" (a failed file read gives an event, not an Error). */
export function why(e: unknown): string {
  const x = e as { message?: string; name?: string; target?: { error?: { message?: string; name?: string } } } | null;
  return x?.message || x?.target?.error?.message || x?.target?.error?.name || (x?.name && x.name !== 'Error' ? x.name : '') || (typeof e === 'string' ? e : '') || 'the file could not be read';
}


/** The size a picture or SVG says it is. */
async function sizeOf(file): Promise<[number, number]> {
  const url = URL.createObjectURL(file.type ? file : new File([file], file.name, { type: /\.svg$/i.test(file.name) ? 'image/svg+xml' : 'image/png' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return [img.naturalWidth || 512, img.naturalHeight || 512];
  } catch { return [512, 512]; } finally { URL.revokeObjectURL(url); }
}
async function newCompositionFor(f) {
  const [w, hh] = await sizeOf(f), k = Math.min(1, MAX_SIDE / Math.max(w, hh));
  Docs.open(newProject({ name: f.name.replace(/\.[^.]+$/, ''), w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(hh * k)), fps: Prefs.lastComp?.fps ?? 30, duration: Prefs.lastComp?.duration ?? 2 }));
}

/* ================= importer ================= */
export const Importer = {
  replaceFor: null,
  /** `asNew` (File › Open, and any picture dropped on Home): pictures and SVGs make their own composition. */
  async files(files, at?: any, from: { path?: string | null; asNew?: boolean } = {}) {
    // Textures, .mtl and .bin files picked or dropped with a 3D model belong to it, not to the composition.
    let list: File[] = [...files];
    const models = list.filter((f) => isModelFile(f.name));
    if (models.length) {
      const side = list.filter((f) => SIDE_EXT.includes(extOf(f.name)));
      list = list.filter((f) => !side.includes(f) && !models.includes(f));
      for (const f of models) {
        try {
          if (from.asNew || Docs.home) Docs.open(newProject({ name: f.name.replace(/\.[^.]+$/, ''), w: 512, h: 512, fps: Prefs.lastComp?.fps ?? 30, duration: Prefs.lastComp?.duration ?? 2 }));
          await this.model(f, side, at);
        } catch (e) { console.error(e); toast('Could not open ' + f.name + ': ' + why(e), 6000); }
      }
    }
    for (const f of list) {
      const n = f.name.toLowerCase();
      try {
        if (n.endsWith('.mtl') || n.endsWith('.bin')) { toast(`${f.name} goes with a 3D model: pick or drop them together`, 3500); continue; }
        if (n.endsWith('.mfproj') || n.endsWith('.json')) { await openProjectObj(JSON.parse(await readFileAs(f, 'text')), { name: f.name, path: from.path }); continue; }
        if (n.endsWith('.vforge')) { if (from.asNew || Docs.home) await openVforge(f); else await importVforge(f, at); continue; }
        if (isSoundFile(f)) {
          if (from.asNew || Docs.home) Docs.open(newProject({ name: f.name.replace(/\.[^.]+$/, ''), w: Prefs.lastComp?.w ?? 512, h: Prefs.lastComp?.h ?? 512, fps: Prefs.lastComp?.fps ?? 30, duration: Prefs.lastComp?.duration ?? 2 }));
          await this.sound(f); continue;
        }
        const svg = n.endsWith('.svg') || f.type === 'image/svg+xml', picture = !svg && /^image\//.test(f.type);
        if (!svg && !picture) { toast('Unsupported file: ' + f.name); continue; }
        if (from.asNew || Docs.home) await newCompositionFor(f);
        if (svg) await this.svg(f, undefined === at || Docs.home ? undefined : at);
        else await this.image(await readFileAs(f), f.name, at);
      } catch (e) { console.error(e); toast('Could not open ' + f.name + ': ' + why(e), 6000); }
    }
  },
  async model(f: File, side: File[], at?: any) {
    toast(`Reading ${f.name}…`);
    const files = await Promise.all(side.map(async (s) => ({ name: s.name, data: await readFileAs(s) as string })));
    const id = await addModelAsset(f.name, await readFileAs(f), files), a = Assets[id], info = a.model;
    if (this.replaceFor) { const R = layerById(this.replaceFor); this.replaceFor = null; if (R && R.type === 'model') { R.asset = id; commit('Replace 3D model'); UI.refreshAll(); return; } }
    const L = newLayer('model', { name: f.name.replace(/\.[^.]+$/, ''), asset: id, look: 'original' });
    setStatic(L, 'position', at || [P.w / 2, P.h / 2]);
    setStatic(L, 'modelSize', Math.round(Math.min(P.w, P.h) * 0.8));
    addLayer(L); commit('Import 3D model'); UI.refreshAll();
    if (info.missing.length) toast(`Imported without ${info.missing.slice(0, 3).join(', ')}${info.missing.length > 3 ? '…' : ''}: pick the model together with its texture files`, 6000);
    else toast(`Imported ${f.name}: ${info.triangles.toLocaleString('en-US')} triangles, ${info.textures} texture${info.textures === 1 ? '' : 's'}`);
  },
  /** A sound layer at the playhead, as long as the sound (cut at the end of the composition). */
  async sound(f: File) {
    const data = await readFileAs(f);
    let id: string;
    try { id = await addSoundAsset(f.name, data); } catch (e) { console.error(e); toast(`Could not read ${f.name} (${why(e)}): this computer can’t decode that kind of sound. WAV, MP3, OGG and M4A work almost everywhere.`, 7000); return; }
    const a = Assets[id];
    if (this.replaceFor) { const R = layerById(this.replaceFor); this.replaceFor = null; if (R && R.type === 'sound') { R.asset = id; commit('Replace sound'); UI.refreshAll(); return; } }
    const t0 = S.t, L = newLayer('sound', { name: f.name.replace(/\.[^.]+$/, ''), asset: id });
    if (t0 > 0) { L.in = t0; L.shift = t0; }
    if (t0 + a.dur < P.duration - 1e-6) L.out = t0 + a.dur;
    addLayer(L); commit('Import sound'); UI.refreshAll();
    toast(t0 + a.dur > P.duration + 1e-3 ? `${f.name} is longer than the composition: what runs past the end isn’t heard (make the composition longer to hear all of it)` : `Added ${f.name} (${a.dur.toFixed(2)} s): drag its bar to move it, keyframe Volume and Pan in Properties`, 4500);
  },
  async image(data, name, at?: any) {
    const id = await addAsset(data, name), a = Assets[id];
    if (this.replaceFor) { const L = layerById(this.replaceFor); this.replaceFor = null; if (L) { L.asset = id; commit('Replace image'); UI.refreshAll(); return; } }
    const L = newLayer('image', { name: name.replace(/\.[^.]+$/, ''), asset: id });
    setStatic(L, 'position', at || [P.w / 2, P.h / 2]);
    const f = Math.min(1, P.w / a.w, P.h / a.h) * 100; setStatic(L, 'scale', [Math.round(f * 100) / 100, Math.round(f * 100) / 100]);
    addLayer(L); commit('Import image');
  },
  async svg(f, at) {
    const text = await readFileAs(f, 'text');
    const choice = await new Promise(res => Dialog.open({ title: 'Import SVG', width: 380, body: h('div', null, h('div', null, f.name), h('div', { class: 'unit', style: 'margin-top:6px;line-height:1.45' }, 'Editable shapes lets you animate points, fills and strokes (simple SVGs work best). As image keeps it exactly as drawn.')), buttons: [{ label: 'Cancel', value: null }, { label: 'As image', value: 'img' }, { label: 'Editable shapes', primary: true, value: 'shapes' }], onClose: v => res(v) }));
    if (!choice) return;
    if (choice === 'img') { const data = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))); return this.image(data, f.name, at); }
    const items = svgToLayers(text); if (!items.length) return toast('No shapes found in the SVG');
    const all = items.flatMap(o => o.subs), b = subsBounds(all), fitK = Math.min((P.w * 0.8) / Math.max(1, b.w), (P.h * 0.8) / Math.max(1, b.h)), k = fitK < 1 || fitK > 3 ? fitK : 1;
    const ox = (at ? at[0] : P.w / 2) - (b.x + b.w / 2) * k, oy = (at ? at[1] : P.h / 2) - (b.y + b.h / 2) * k;
    const made: any[] = [];
    for (const it of items) {
      for (const s of it.subs) for (const v of s.p) { v[0] = v[0] * k + ox; v[1] = v[1] * k + oy; v[2] *= k; v[3] *= k; v[4] *= k; v[5] *= k; }
      const L = newLayer('path', { name: it.name });
      const c = centerPath(it.subs); setStatic(L, 'path', it.subs); setStatic(L, 'position', c);
      setStatic(L, 'fill', it.fill ? { type: 'solid', color: it.fill, stops: PD.fill.def.stops, angle: 90 } : deep(NONE));
      if (it.stroke && it.sw > 0) { setStatic(L, 'stroke', { type: 'solid', color: it.stroke, stops: PD.fill.def.stops, angle: 90 }); setStatic(L, 'strokeWidth', it.sw * k); }
      made.push(L);
    }
    const L0 = selLayer(); let i = L0 ? P.layers.indexOf(L0) : 0; P.layers.splice(Math.max(0, i), 0, ...made.reverse()); S.sel = made[made.length - 1].id;
    commit('Import SVG shapes'); UI.refreshAll(); toast(`Imported ${made.length} shape layer${made.length > 1 ? 's' : ''}`);
  },
};
