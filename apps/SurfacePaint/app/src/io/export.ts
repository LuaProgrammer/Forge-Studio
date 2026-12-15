import { BRAND } from '../brand';
// Exports: Roblox SurfaceAppearance map sets and textured glTF, written straight into Exports\<name>\.
import { PREFS } from '../core/prefs';
import * as THREE from 'three';
import { TS, forEachSet } from '../layers/sets';
import JSZip from 'jszip';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { S } from '../core/state';
import { G, RES, meshMaps } from '../core/core';
import { M } from '../core/model';
import { composite } from '../layers/compositor';
import { makeRT, pass, readRT, pixelsToCanvas, canvasBlob } from '../gl/gpu';
import { matExport } from '../gl/shaders';
import { api, isOnline } from './api';
import { downloadBlob } from './project';
import { hexToRgb } from '../util';
import { toast } from '../ui/toast';
import { busy } from '../ui/progress';

export const MAPS = [
  { kind: 'color', suffix: '_ALB', prop: 'ColorMap', label: 'Base color' },
  { kind: 'normal', suffix: '_NOR', prop: 'NormalMap', label: 'Normal' },
  { kind: 'rough', suffix: '_RGH', prop: 'RoughnessMap', label: 'Roughness' },
  { kind: 'metal', suffix: '_MET', prop: 'MetalnessMap', label: 'Metallic' },
  { kind: 'emis', suffix: '_EmissiveMask', prop: 'EmissiveMaskContent', label: 'Emissive mask' },
] as const;
export type MapKind = (typeof MAPS)[number]['kind'] | 'height' | 'emisRGB';

const clean = (x: string) => x.replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '');
/** A name added to every exported file (each variant when exporting them all). */
export const exportNaming = { suffix: '', noAsk: false };
export const exportBase = () => (clean(S.name || 'surface') || 'surface') + (exportNaming.suffix ? '_' + clean(exportNaming.suffix) : '');
/** File prefix for the active texture set: name_Set when the mesh has several sets. */
export const setPrefix = () => exportBase() + (TS.sets.length > 1 ? '_' + (clean(TS.sets[TS.cur].name) || 'Set' + TS.cur) : '');

export function exportMapCanvas(kind: MapKind, size: number) {
  composite();
  const rt = makeRT(size, size); const u = matExport.uniforms;
  const map: Record<string, [keyof typeof G.out, number]> = { color: ['color', 0], rough: ['rough', 1], metal: ['metal', 1], normal: ['normal', 2], emis: ['emis', 1], height: ['height', 1], emisRGB: ['emis', 3] };
  const [src, k] = map[kind];
  u.uSrc.value = G.out[src].texture; u.uKind.value = k; u.uFlipG.value = S.disp.normalFormat === 'dx' ? 1 : 0; u.uAlb.value = G.out.color.texture;
  u.uTint.value.set(...hexToRgb(S.disp.tint));
  u.uAO.value = meshMaps.ao ? meshMaps.ao.texture : null; u.uAOAmt.value = meshMaps.ao && kind === 'color' ? S.disp.aoToColor : 0;
  u.uUseOpa.value = kind === 'color' && S.disp.alphaMode !== 'off' ? 1 : 0; u.uOpa.value = G.out.opacity.texture;
  pass(matExport, rt); const px = readRT(rt, size, size); rt.dispose();
  return pixelsToCanvas(px, size, size);
}

function objText() {
  const m = new THREE.Mesh(M.model!.geometry!, new THREE.MeshBasicMaterial()); m.name = exportBase();
  return new OBJExporter().parse(m);
}
function luauSnippet() {
  const [r, g, b] = hexToRgb(S.disp.tint).map((x) => Math.round(x * 255)); const [cr, cg, cb] = hexToRgb(S.disp.colorTint).map((x) => Math.round(x * 255));
  return `-- Run in the Studio command bar with your MeshPart selected,
-- after uploading the maps and pasting their asset IDs below.
local part = game:GetService("Selection"):Get()[1]
local sa = part:FindFirstChildOfClass("SurfaceAppearance") or Instance.new("SurfaceAppearance")
sa.ColorMap = "rbxassetid://0"
sa.NormalMap = "rbxassetid://0"
sa.RoughnessMap = "rbxassetid://0"
sa.MetalnessMap = "rbxassetid://0"
sa.EmissiveMaskContent = Content.fromUri("rbxassetid://0")
sa.EmissiveStrength = ${S.disp.strength}
sa.EmissiveTint = Color3.fromRGB(${r}, ${g}, ${b})
sa.Color = Color3.fromRGB(${cr}, ${cg}, ${cb})
${S.disp.alphaMode !== 'off' ? `sa.AlphaMode = Enum.AlphaMode.${S.disp.alphaMode === 'overlay' ? 'Overlay' : 'Transparency'}\n` : ''}sa.Parent = part
`;
}
function readme(size: number, withMesh: boolean) {
  const md = M.model!;
  return `${BRAND.name} export for "${S.name}" (${size}x${size})

Roblox SurfaceAppearance slots
  <name>_ALB.png            -> ColorMap${S.disp.alphaMode !== 'off' ? ' (alpha = opacity; set AlphaMode to ' + (S.disp.alphaMode === 'overlay' ? 'Overlay' : 'Transparency') + ')' : ''}
  <name>_NOR.png            -> NormalMap (OpenGL / Y+${S.disp.normalFormat === 'dx' ? ', WARNING: exported as DirectX, flip green for Roblox' : ''})
  <name>_RGH.png            -> RoughnessMap
  <name>_MET.png            -> MetalnessMap
  <name>_EmissiveMask.png   -> EmissiveMaskContent
${TS.sets.length > 1 ? `\nThis mesh has ${TS.sets.length} texture sets (one per material). Roblox imports each material as its own MeshPart;\ngive each part a SurfaceAppearance with its set's maps:\n${TS.sets.map((t) => '  ' + exportBase() + '_' + clean(t.name) + '_*.png  ->  the "' + t.name + '" part').join('\n')}\n` : ''}
EmissiveStrength = ${S.disp.strength}
EmissiveTint     = ${S.disp.tint.toUpperCase()}
Color            = ${S.disp.colorTint.toUpperCase()}

Roblox computes emissive as (mask x EmissiveStrength x EmissiveTint + lighting) x ColorMap,
so dark ColorMap areas glow less.
${withMesh ? `\n${exportBase()}.obj carries the UVs these maps were painted on.${md.uvGenerated ? ' The UVs were generated in ${BRAND.name}, so import this mesh into Studio instead of the original.' : ''}\n` : ''}`;
}

export interface ExportOpts { size: number; maps: Record<string, boolean>; mesh: boolean }
export async function exportRoblox(...a: Parameters<typeof exportRoblox_>): ReturnType<typeof exportRoblox_> { return busy('Exporting textures…', () => exportRoblox_(...a)) as any; }
async function exportRoblox_(o: ExportOpts) {
  if (!M.model) return;
  const size = Math.min(o.size, RES); const folder = exportBase();
  const files: { name: string; data: Blob | Promise<Blob> }[] = [];
  // the maps are read back one after another; their PNG encoding runs side by side (native: on every core)
  await forEachSet(async () => { for (const m of MAPS) if (o.maps[m.kind]) files.push({ name: setPrefix() + m.suffix + '.png', data: canvasBlob(exportMapCanvas(m.kind, size)) }); });
  if (o.mesh) files.push({ name: folder + '.obj', data: new Blob([objText()], { type: 'text/plain' }) });
  files.push({ name: 'README.txt', data: new Blob([readme(size, o.mesh)], { type: 'text/plain' }) });
  files.push({ name: 'apply_surfaceappearance.luau', data: new Blob([luauSnippet()], { type: 'text/plain' }) });
  await deliver(folder, files, folder + '_SurfaceAppearance.zip');
}

/** A textured glTF (Roblox imports glTF, OBJ and FBX; it has no use for the binary GLB form). */
export async function exportGLB(...a: Parameters<typeof exportGLB_>): ReturnType<typeof exportGLB_> { return busy('Exporting glTF…', () => exportGLB_(...a)) as any; }
async function exportGLB_(size = Math.min(S.exportSize, RES), fmt: 'glb' | 'gltf' = 'gltf') {
  if (!M.model) return;
  const tex = (kind: MapKind, srgb: boolean) => { const t = new THREE.CanvasTexture(exportMapCanvas(kind, size)); t.flipY = true; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return t; };
  const mats: THREE.MeshStandardMaterial[] = [];
  await forEachSet((t) => {
    const mat = new THREE.MeshStandardMaterial({ map: tex('color', true), normalMap: tex('normal', false), roughnessMap: tex('rough', false), metalnessMap: tex('metal', false), roughness: 1, metalness: 1 });
    mat.emissiveMap = tex('emisRGB', true); mat.emissive = new THREE.Color(1, 1, 1); mat.emissiveIntensity = S.disp.strength;
    if (meshMaps.ao) { mat.aoMap = new THREE.CanvasTexture(aoCanvas(size)); (mat.aoMap as THREE.Texture).flipY = true; }
    mat.name = TS.sets.length > 1 ? t.name : exportBase(); mats.push(mat);
  });
  const g = M.model.geometry!.clone(); const m = new THREE.Mesh(g, mats.length > 1 ? mats : mats[0]); m.name = exportBase();
  const sc = new THREE.Scene(); sc.add(m);
  const out = await new GLTFExporter().parseAsync(sc, { binary: fmt === 'glb' });
  g.dispose(); for (const x of mats) x.dispose();
  const data = fmt === 'glb' ? new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' }) : new Blob([JSON.stringify(out)], { type: 'model/gltf+json' });
  await deliver(exportBase(), [{ name: exportBase() + '.' + fmt, data }], exportBase() + '.' + fmt, true);
}
function aoCanvas(size: number) {
  const rt = makeRT(size, size); const u = matExport.uniforms; u.uSrc.value = meshMaps.ao!.texture; u.uKind.value = 1; u.uAOAmt.value = 0; pass(matExport, rt);
  const px = readRT(rt, size, size); rt.dispose(); return pixelsToCanvas(px, size, size);
}

export async function exportSingle(...a: Parameters<typeof exportSingle_>): ReturnType<typeof exportSingle_> { return busy('Exporting the map…', () => exportSingle_(...a)) as any; }
async function exportSingle_(kind: MapKind) {
  const m = MAPS.find((x) => x.kind === kind)!; const size = Math.min(S.exportSize, RES);
  await deliver(exportBase(), [{ name: setPrefix() + m.suffix + '.png', data: await canvasBlob(exportMapCanvas(kind, size)) }], setPrefix() + m.suffix + '.png', true);
}

/** Where exports go: dir null = the app's Exports folder; sub = put them in a folder named after the model. */
export const exportTarget: { dir: string | null; sub: boolean } = { dir: null, sub: true };
try { const t = JSON.parse(localStorage.getItem('sp.exportTarget') || 'null'); if (t) Object.assign(exportTarget, t); } catch { /* */ }
export function saveExportTarget() { try { localStorage.setItem('sp.exportTarget', JSON.stringify(exportTarget)); } catch { /* */ } if (exportTarget.dir) api.setExportDir(exportTarget.dir).catch(() => { /* */ }); }
/** Write files where the user chose (or Exports\<folder>\) via the server, or fall back to a browser download. */
export async function deliver(folder: string, pending: { name: string; data: Blob | Promise<Blob> }[], fallbackName: string, single = false) {
  const files = await Promise.all(pending.map(async (f) => ({ name: f.name, data: await f.data })));
  if (isOnline()) {
    // ask where to save, starting in the chosen export folder (the app's Exports folder unless you picked another)
    if (PREFS.askExportFolder !== false && !exportNaming.noAsk) {
      const info = await api.info().catch(() => null);
      try {
        const r = await api.browseFolder(`Save ${files.length === 1 ? files[0].name : files.length + ' files'} in…`, exportTarget.dir || info?.exports || null);
        if (!r.path) { toast('Export canceled'); return; }
        exportTarget.dir = r.path.replace(/\//g, info?.platform === 'win32' ? '\\' : '/'); saveExportTarget();
      } catch { /* no folder picker here (browser): the chosen folder it is */ }
    }
    try {
      let last = ''; const sub = exportTarget.sub || !exportTarget.dir ? folder : '-';
      for (const f of files) last = (await api.exportFile(sub, f.name, f.data, exportTarget.dir)).path;
      const where = last.replace(/[\\/][^\\/]+$/, '');
      toast(`Exported ${files.length} file${files.length > 1 ? 's' : ''} to ${where}`, 'ok', { label: 'Open folder', run: () => api.openPath(where).catch(() => api.openFolder('exports', folder)) }, 5000);
      return;
    } catch (e: any) { toast('The server could not write the export (' + e.message + '). Downloading instead.', 'bad'); }
  }
  if (single && files.length === 1) return downloadBlob(files[0].data, fallbackName);
  const zip = new JSZip(); for (const f of files) zip.file(f.name, f.data);
  downloadBlob(await zip.generateAsync({ type: 'blob' }), fallbackName);
}

// ---------------------------------------------------------------- export presets: your own map packing and file names
export type PackSrc = 'color.r' | 'color.g' | 'color.b' | 'rough' | 'smooth' | 'metal' | 'ao' | 'height' | 'emis' | 'opacity' | 'normal.r' | 'normal.g' | 'normal.b' | 'one' | 'zero';
export const PACK_SRC: { v: PackSrc; l: string }[] = [
  { v: 'color.r', l: 'Base color R' }, { v: 'color.g', l: 'Base color G' }, { v: 'color.b', l: 'Base color B' },
  { v: 'normal.r', l: 'Normal R' }, { v: 'normal.g', l: 'Normal G' }, { v: 'normal.b', l: 'Normal B' },
  { v: 'rough', l: 'Roughness' }, { v: 'smooth', l: 'Smoothness (1 − rough)' }, { v: 'metal', l: 'Metallic' }, { v: 'ao', l: 'Ambient occlusion (baked)' },
  { v: 'height', l: 'Height' }, { v: 'emis', l: 'Emissive mask' }, { v: 'opacity', l: 'Opacity' }, { v: 'one', l: 'White (1)' }, { v: 'zero', l: 'Black (0)' },
];
export interface ExportOut { name: string; r: PackSrc; g: PackSrc; b: PackSrc; a: PackSrc }
export interface ExportPreset { kind: 'export-preset'; version: 1; name: string; outputs: ExportOut[] }
const rgb = (ch: 'color' | 'normal', a: PackSrc = 'one'): Omit<ExportOut, 'name'> => ({ r: (ch + '.r') as PackSrc, g: (ch + '.g') as PackSrc, b: (ch + '.b') as PackSrc, a });
const grey = (s: PackSrc): Omit<ExportOut, 'name'> => ({ r: s, g: s, b: s, a: 'one' });
/** Built-in presets ({name} = model, {set} = texture set when there are several). */
export const BUILTIN_PRESETS: ExportPreset[] = [
  { kind: 'export-preset', version: 1, name: 'Roblox, packed ORM (for tools that read it)', outputs: [
    { name: '{name}{set}_ALB', ...rgb('color', 'opacity') }, { name: '{name}{set}_NOR', ...rgb('normal') }, { name: '{name}{set}_ORM', r: 'ao', g: 'rough', b: 'metal', a: 'one' }, { name: '{name}{set}_EmissiveMask', ...grey('emis') }] },
  { kind: 'export-preset', version: 1, name: 'Unity URP / HDRP (mask map)', outputs: [
    { name: '{name}{set}_BaseMap', ...rgb('color', 'opacity') }, { name: '{name}{set}_Normal', ...rgb('normal') }, { name: '{name}{set}_MaskMap', r: 'metal', g: 'ao', b: 'zero', a: 'smooth' }, { name: '{name}{set}_Emission', ...grey('emis') }] },
  { kind: 'export-preset', version: 1, name: 'Unreal Engine (ORM)', outputs: [
    { name: 'T_{name}{set}_BC', ...rgb('color', 'opacity') }, { name: 'T_{name}{set}_N', ...rgb('normal') }, { name: 'T_{name}{set}_ORM', r: 'ao', g: 'rough', b: 'metal', a: 'one' }, { name: 'T_{name}{set}_E', ...grey('emis') }] },
  { kind: 'export-preset', version: 1, name: 'glTF (metallic-roughness)', outputs: [
    { name: '{name}{set}_baseColor', ...rgb('color', 'opacity') }, { name: '{name}{set}_normal', ...rgb('normal') }, { name: '{name}{set}_metallicRoughness', r: 'zero', g: 'rough', b: 'metal', a: 'one' }, { name: '{name}{set}_occlusion', ...grey('ao') }, { name: '{name}{set}_emissive', ...grey('emis') }] },
];
function texCanvas(tex: THREE.Texture, kind: number, size: number) {
  const rt = makeRT(size, size); const u = matExport.uniforms; u.uSrc.value = tex; u.uKind.value = kind; u.uAOAmt.value = 0; u.uUseOpa.value = 0; u.uFlipG.value = kind === 2 && S.disp.normalFormat === 'dx' ? 1 : 0;
  pass(matExport, rt); const px = readRT(rt, size, size); rt.dispose(); return px;
}
/** Export with a preset: each output's four channels picked from the maps. */
export async function exportWithPreset(...a: Parameters<typeof exportWithPreset_>): ReturnType<typeof exportWithPreset_> { return busy('Exporting textures…', () => exportWithPreset_(...a)) as any; }
async function exportWithPreset_(p: ExportPreset, size: number) {
  if (!M.model) return;
  size = Math.min(size, RES); const folder = exportBase(); const files: { name: string; data: Blob | Promise<Blob> }[] = [];
  await forEachSet(async () => {
    composite();
    const cache = new Map<string, Uint8Array>();
    const src = (k: string): Uint8Array => {
      if (cache.has(k)) return cache.get(k)!;
      let px: Uint8Array;
      if (k === 'color') px = texCanvas(G.out.color.texture, 0, size);
      else if (k === 'normal') px = texCanvas(G.out.normal.texture, 2, size);
      else if (k === 'ao') px = meshMaps.ao ? texCanvas(meshMaps.ao.texture, 1, size) : new Uint8Array(size * size * 4).fill(255);
      else px = texCanvas(G.out[k as 'rough'].texture, 1, size);
      cache.set(k, px); return px;
    };
    const pick = (s: PackSrc): ((i: number) => number) => {
      if (s === 'one') return () => 255; if (s === 'zero') return () => 0;
      if (s === 'smooth') { const a = src('rough'); return (i) => 255 - a[i * 4]; }
      const [k, c] = s.split('.'); const a = src(k); const o = c === 'g' ? 1 : c === 'b' ? 2 : 0; return (i) => a[i * 4 + o];
    };
    for (const o of p.outputs) {
      const fr = pick(o.r), fg = pick(o.g), fb = pick(o.b), fa = pick(o.a);
      const out = new Uint8Array(size * size * 4);
      for (let i = 0, n = size * size; i < n; i++) { out[i * 4] = fr(i); out[i * 4 + 1] = fg(i); out[i * 4 + 2] = fb(i); out[i * 4 + 3] = fa(i); }
      const set = TS.sets.length > 1 ? '_' + (clean(TS.sets[TS.cur].name) || 'Set' + TS.cur) : '';
      const nm = (o.name || 'map').replace(/\{name\}/g, folder).replace(/\{set\}/g, set).replace(/[\\/:*?"<>|]+/g, '_');
      files.push({ name: nm + '.png', data: canvasBlob(pixelsToCanvas(out, size, size)) });
    }
  });
  await deliver(folder, files, folder + '_' + clean(p.name) + '.zip');
}

