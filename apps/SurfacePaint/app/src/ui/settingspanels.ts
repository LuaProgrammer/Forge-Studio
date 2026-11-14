import { BRAND } from '../brand';
// TEXTURE SET LIST, TEXTURE SET SETTINGS (general, channels, mesh maps, mesh & UVs, Roblox) and the
// flyout panels from the right icon bar: DISPLAY SETTINGS, HISTORY and LOG.
import { S, S0, CH, CH_LABEL, CH_DOT, CH_FORMAT, MESH_MAPS, MESH_MAP_LABEL, MeshMap, allLayers } from '../core/state';
import { RES, SIZES, sizeLabel, markDirty, markAll, meshMaps, bindDisplayMat, display, G } from '../core/core';
import { M } from '../core/model';
import { applyDisplay, sunToSky, envHasSun } from '../viewport/viewport';
import { history, H, clearHistory } from '../core/history';
import { rtToCanvas } from '../layers/layers';
import { bakeLog, clearMeshMap } from '../baking/bake';
import { library } from '../io/library';
import { bus, h, esc, fmtAgo } from '../util';
import { TS, selectedSets } from '../layers/sets';
import { listHoverSet, focusSet } from '../viewport/sethighlight';
import { texelDensity } from '../viewport/viewport';
import { SplitMode, SPLIT_LABEL } from '../core/model';
import { splitCounts, resplitSets } from '../io/meshio';
import { toast } from './toast';
import { slider, colorRow, selectRow, toggleRow, seg, section, btn, note, emptyState, iconBtn, modal, showMenu, showMenuBeside, MenuItem } from './widgets';
import { VAR, saveVariant, showVariant, renameVariant, deleteVariant, variantChanged } from '../layers/variants';
import { exportDialog } from './dialogs';
import { clipboardInfo } from '../layers/multi';
import { icon } from './icons';
import * as C from './commands';

// ---------------------------------------------------------------- texture set list
let listRoot: HTMLElement;
export function mountTexSetList(el: HTMLElement) { listRoot = el; for (const e of ['project', 'model', 'layers', 'texset', 'texset-switch', 'variants']) bus.on(e, renderList); bus.on('layer-props', updVariantMark); renderList(); }
// ---- variants (colorways) at the bottom of the texture set list
let varMark: HTMLElement | null = null;
/** Show another variant; when the one shown has changes not saved into it, ask first so they are not lost. */
async function switchVariant(name: string) {
  const cur = VAR.cur;
  if (cur && cur !== name && variantChanged()) {
    const v = await modal('Keep your changes?', `<p>The layers were changed since <b>${cur.replace(/[&<>"]/g, '')}</b> was saved. Switching to <b>${name.replace(/[&<>"]/g, '')}</b> replaces those changes.</p>`,
      [{ label: 'Cancel', value: 'cancel' }, { label: 'Discard changes', value: 'discard', danger: true }, { label: `Save into ${cur}`, value: 'save', primary: true }], { width: 460 });
    if (v === 'save') saveVariant(cur); else if (v !== 'discard') return;
  }
  showVariant(name);
}
function updVariantMark() { if (varMark) varMark.hidden = !variantChanged(); }
function variantBar(): HTMLElement {
  const cur = VAR.cur && VAR.list.some((v) => v.name === VAR.cur) ? VAR.cur : null;
  const pick = h('button.var-pick', { type: 'button', title: 'Variants: the same texture in several versions (colors, which layers show). Click to switch or manage them.', html: icon('chevronDown', 10) },
    h('span', { text: cur || (VAR.list.length ? 'Pick a variant' : 'No variants yet') }));
  pick.addEventListener('click', () => showMenuBeside(variantMenu(), pick));
  varMark = h('span.var-mark', { text: 'changed', title: 'The layers look different from this variant now. Update it to keep the change, or switch back.', hidden: true });
  const add = iconBtn('plus', 'Save how the layers look now as a new variant', () => newVariant(), 'mini');
  const bar = h('div.var-bar', {}, h('span.var-h', { html: icon('toneTint', 13) + '<span>Variants</span>' }), pick, varMark, h('div.grow'), add);
  setTimeout(updVariantMark);
  return bar;
}
async function newVariant() {
  const n = (await C.askText('New variant', 'Name', VAR.list.length ? 'Variant ' + (VAR.list.length + 1) : 'Original', 'Save'))?.trim(); if (!n) return;
  saveVariant(n); toast(`Saved variant “${n}”: change colors or which layers show, then save another.`, 'ok', undefined, 6000);
}
function variantMenu(): MenuItem[] {
  const cur = VAR.cur;
  return [
    ...(VAR.list.length ? [{ head: 'Show' } as MenuItem, ...VAR.list.map((v) => ({ label: v.name, checked: v.name === cur, run: () => switchVariant(v.name) } as MenuItem)), { sep: true } as MenuItem] : []),
    { label: 'Save as a new variant…', icon: 'plus', run: () => newVariant() },
    { label: cur ? `Update “${cur}” with how it looks now` : 'Update the variant', icon: 'save', disabled: !cur, run: () => { saveVariant(cur!); toast(`Updated “${cur}”`, 'ok'); } },
    { label: 'Rename…', icon: 'rename', disabled: !cur, run: async () => { const n = (await C.askText('Rename variant', 'Name', cur!, 'Rename'))?.trim(); if (n && n !== cur) renameVariant(cur!, n); } },
    { label: 'Delete', icon: 'trash', disabled: !cur, run: () => deleteVariant(cur!) },
    { sep: true },
    { label: 'Export all variants…', icon: 'export', disabled: !VAR.list.length, run: () => exportDialog({ variants: true }) },
  ];
}
function renderList() {
  listRoot.innerHTML = '';
  if (!M.model) { listRoot.appendChild(emptyState('texset', 'No mesh loaded', 'Use File › New project to open one.')); return; }
  const sets = TS.sets.length ? TS.sets : [];
  const sel = new Set(selectedSets());
  splitRow();
  sets.forEach((t, i) => {
    const on = i === TS.cur; const n = on ? allLayers().length : countLayers(t.layers);
    const eye = h('button.tsl-eye', { type: 'button', title: (t.visible ? 'Hide in the viewport' : 'Show in the viewport') + ' (Alt+click: show only this set)', 'aria-label': t.visible ? 'Hide' : 'Show', html: icon(t.visible ? 'eye' : 'eyeOff', 14) });
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.altKey) { const only = TS.sets.every((x, k) => x.visible === (k === i)); TS.sets.forEach((_x, k) => C.setVisible(k, only ? true : k === i)); return; }
      if (sel.has(i) && sel.size > 1) { for (const k of sel) C.setVisible(k, !t.visible); return; }
      C.setVisible(i, !t.visible);
    });
    const row = h('div.tsl-row' + (on ? '.on' : '') + (!on && sel.has(i) ? '.msel' : '') + (t.visible ? '' : '.hid'), { title: (t.description ? t.description + '\n' : '') + 'Click to paint this set. Ctrl/Shift+click to select several: new layers, materials and smart materials go into each, and linked layers edit together.', role: 'button', tabindex: 0, 'aria-selected': String(sel.has(i)) },
      eye, h('span.tsl-name', { text: t.name }), h('span.tsl-sub', {}, resBtn(t, i), h('span', { text: ` · ${n} layer${n === 1 ? '' : 's'}` })), h('span.tsl-shader', { text: 'Roblox PBR' }));
    row.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) { if (sel.has(i) && i !== TS.cur) TS.sel.delete(i); else { TS.sel.add(TS.cur); TS.sel.add(i); } renderList(); bus.emit('layers'); return; }
      if (e.shiftKey) { const a = Math.min(TS.cur, i), b = Math.max(TS.cur, i); TS.sel = new Set(Array.from({ length: b - a + 1 }, (_x, k) => a + k)); renderList(); bus.emit('layers'); return; }
      TS.sel = new Set([i]); if (i === TS.cur) { renderList(); bus.emit('layers'); } else C.switchSet(i);
    });
    row.addEventListener('pointerenter', () => listHoverSet(i));
    row.addEventListener('pointerleave', () => listHoverSet(-1));
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault(); const clipped = clipboardInfo();
      showMenu([
        { label: 'Focus the camera on it', icon: 'frame', run: () => focusSet(i) },
        { sep: true },
        { label: 'Copy layers', run: () => C.copySetLayers(i) },
        { label: 'Paste layers on top' + (clipped ? '' : ' (nothing copied)'), disabled: !clipped, run: () => C.pasteLayersHere(false, i) },
        { label: 'Replace layers with copied', disabled: !clipped, run: () => C.pasteLayersHere(true, i) },
        clipped ? { head: 'Copied: ' + clipped } : { sep: true },
        { label: t.visible ? 'Hide' : 'Show', run: () => C.setVisible(i, !t.visible) },
      ], e.clientX, e.clientY);
    });
    listRoot.appendChild(row);
  });
  listRoot.appendChild(variantBar());
}
/** The set's size as a dropdown (each set can have its own, like Substance). */
function resBtn(t: { res: number; name: string }, i: number) {
  const r = t.res || RES;
  const b = h('button.tsl-res', { type: 'button', title: `Texture size of “${t.name}”: click to change it (this set only)`, 'aria-haspopup': 'menu', html: `<span>${r}</span>` + icon('chevronDown', 10) });
  b.addEventListener('click', (e) => { e.stopPropagation(); showMenuBeside(SIZES(256).map((s) => ({ label: sizeLabel(s), checked: s === r, run: () => C.changeSetResolution(i, s) })), b, { compact: true }); });
  return b;
}
function splitRow() {
  const md = M.model!; const counts = splitCounts(md); const cur = md.split || 'material';
  const opt = (v: SplitMode) => ({ v, l: `${SPLIT_LABEL[v]}${v === 'whole' ? '' : ` (${counts[v] || 'none'})`}` });
  listRoot.prepend(h('div.tsl-foot', {},
    selectRow('Split by', (['material', 'vcolor', 'whole'] as SplitMode[]).map(opt), () => cur, async (v: SplitMode) => {
      if (v === cur) return;
      if (v === 'vcolor' && !md.tcol) { toast('This mesh has no vertex colors. In Blender, paint Color Attributes and export them (OBJ: Color Attributes, glTF: Vertex Colors, FBX: Vertex Colors).', 'bad', undefined, 9000); renderList(); return; }
      const ok = await modal('Split texture sets ' + SPLIT_LABEL[v].toLowerCase() + '?', `<p>The model gets ${v === 'whole' ? 'one texture set' : `${counts[v]} texture sets`}. Your layers come along: each new set takes the layers of the set its triangles came from; a set made from several gets a folder for each, masked to its part.</p>${v === 'whole' && md.health && md.health.overlap > 0.03 ? '<p class="warn-t">Parts of this mesh share UV space, so as one texture set they will share paint too.</p>' : ''}<p>Mesh maps carry over where a set keeps the same triangles; bake the rest again. Undo history is cleared.</p>`,
        [{ label: 'Cancel', value: false }, { label: 'Split', value: true, primary: true }], { width: 480 });
      if (ok) await resplitSets(v); else renderList();
    }, 'How the model is cut into texture sets'),
  ));
}
function countLayers(ls: any[]): number { let n = 0; for (const L of ls) { n++; if (L.children) n += countLayers(L.children); } return n; }

// ---------------------------------------------------------------- texture set settings
let tsRoot: HTMLElement; let tsTab = 'general';
try { tsTab = localStorage.getItem('sp.tstab') || 'general'; } catch { /* */ }
export function mountTextureSet(el: HTMLElement) {
  tsRoot = el;
  for (const e of ['project', 'model', 'saved', 'mesh-maps', 'texset', 'texset-switch', 'view-changed']) bus.on(e, renderTS);
  renderTS();
}
function pill(level: string) {
  const t = { ok: 'Ready to paint', warn: 'Check UVs', bad: 'UVs will misbehave' }[level] || '';
  return h('span.pill.' + level, { text: t });
}
const p2 = (v: number) => (v * 100).toFixed(v > 0 && v < 0.01 ? 1 : 0) + '%';

function renderTS() {
  const scroll = tsRoot.scrollTop;
  tsRoot.innerHTML = '';
  const md = M.model;
  if (!md) { tsRoot.appendChild(emptyState('settings', 'No mesh loaded', 'Use File › New project to open one.')); return; }
  const tabs = [['general', 'General'], ['maps', 'Mesh maps'], ['uv', 'Mesh & UV'], ['roblox', 'Roblox']];
  tsRoot.appendChild(h('div.subtabs', { role: 'tablist' }, ...tabs.map(([id, l]) => h('button.subtab', { type: 'button', role: 'tab', 'aria-selected': String(tsTab === id), text: l, onclick: () => { tsTab = id; try { localStorage.setItem('sp.tstab', id); } catch { /* */ } renderTS(); } }))));
  if (tsTab === 'general') tsRoot.append(...generalTab());
  else if (tsTab === 'maps') tsRoot.append(meshMapsTab());
  else if (tsTab === 'uv') tsRoot.append(uvTab());
  else tsRoot.append(robloxTab());
  tsRoot.scrollTop = scroll;
}

function generalTab() {
  const T = S.texset;
  const name = h('input.txt', { type: 'text', value: T.name, 'aria-label': 'Texture set name' }) as HTMLInputElement;
  name.addEventListener('change', () => { T.name = name.value.trim() || 'Main'; S.dirty = true; bus.emit('texset'); });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  const desc = h('textarea.txt', { rows: 2, 'aria-label': 'Description', placeholder: 'Notes for this texture set' }) as HTMLTextAreaElement;
  desc.value = T.description; desc.addEventListener('change', () => { T.description = desc.value; S.dirty = true; });
  desc.addEventListener('keydown', (e) => e.stopPropagation());
  const chans = h('div.chlist', {}, ...CH.map((c) => h('div.chl-row', {}, h('span.chan-dot', { style: { background: CH_DOT[c] } }), h('span.chl-name', { text: CH_LABEL[c] }), h('span.chl-fmt.mono', { text: CH_FORMAT[c] }), h('span.chl-out.dim', { text: ({ color: '_ALB', rough: '_RGH', metal: '_MET', normal: '_NOR', height: 'height → _NOR', emis: '_EmissiveMask', opacity: S.disp.alphaMode === 'off' ? 'not exported' : '_ALB alpha' } as any)[c] }))));
  return [
    section('General properties', [
      h('label.field.inline', {}, h('span', { text: 'Name' }), name),
      h('label.field', {}, h('span', { text: 'Description' }), desc),
      selectRow('Size', SIZES(256).map((r) => ({ v: r, l: sizeLabel(r) })), () => TS.sets[TS.cur]?.res || RES, (v) => C.changeSetResolution(TS.cur, +v), 'Working resolution of this texture set’s layers (the other sets keep theirs)'),
      TS.sets.length > 1 ? btn('Use this size for every set', () => C.changeResolution(TS.sets[TS.cur]?.res || RES), 'ghost small') : null,
      selectRow('Shader', [{ v: 'roblox', l: 'Roblox SurfaceAppearance (PBR)' }], () => 'roblox', () => {}),
      slider({ label: 'Height → normal', min: 0, max: 16, hardMax: 1000, step: 0.05, def: S0.disp.normalStrength, get: () => S.disp.normalStrength, set: (v) => { S.disp.normalStrength = v; markDirty(['normal']); S.dirty = true; }, title: 'How strongly the height channel bends the normal map' }),
      seg([{ v: 'gl', l: 'OpenGL (Y+)' }, { v: 'dx', l: 'DirectX (Y−)' }], () => S.disp.normalFormat, (v) => { S.disp.normalFormat = v; S.dirty = true; renderTS(); }, 'Normal export'),
      selectRow('Alpha mode', [{ v: 'off', l: 'Off (opaque)' }, { v: 'transparency', l: 'Transparency' }, { v: 'overlay', l: 'Overlay' }], () => S.disp.alphaMode, (v) => { S.disp.alphaMode = v; S.dirty = true; C.rebindDisplays(); renderTS(); }, 'Roblox SurfaceAppearance.AlphaMode. Transparency: the opacity channel cuts holes (grilles, leaves, decals). Overlay: it blends the ColorMap over the part color.'),
      S.disp.alphaMode === 'transparency' ? seg([{ v: 'clip', l: 'Clip (sharp)', title: 'Below the threshold is cut away, the rest is solid: clean holes, no sorting problems' }, { v: 'blend', l: 'Blend (soft)', title: 'Partly see-through where opacity is between 0 and 1, with soft hole edges. Overlapping see-through parts can draw in the wrong order.' }], () => S.disp.alphaPreview || 'clip', (v) => { S.disp.alphaPreview = v; C.rebindDisplays(); renderTS(); }, 'Preview') : null,
      S.disp.alphaMode === 'transparency' && S.disp.alphaPreview !== 'blend' ? slider({ label: 'Clip below', min: 0.01, max: 0.99, def: 0.5, get: () => S.disp.alphaClip ?? 0.5, set: (v) => { S.disp.alphaClip = v; C.rebindDisplays(); }, fmt: (v) => Math.round(v * 100) + '%', title: 'In the viewport, texels with less opacity than this are not drawn at all; the inside of the model shows through the hole' }) : null,
      S.disp.normalFormat === 'dx' ? note('Roblox only reads OpenGL normal maps. Use DirectX for other engines.', 'warn-t') : null,
    ], { id: 'ts-general' }),
    section('Channels', [chans, note('Every texture set has all seven channels. Export maps them to the Roblox SurfaceAppearance slots; opacity goes into the ColorMap alpha when the alpha mode is on.', 'dim')], { id: 'ts-ch' }),
  ];
}

export function meshMapThumb(name: MeshMap) {
  const rt = meshMaps[name];
  if (!rt) return h('span.mm-thumb.empty', { html: icon('meshmaps', 16) });
  const c = rtToCanvas(rt.texture, name === 'height' || name === 'thickness' || name === 'ao' || name === 'curvature' ? 1 : 4);
  c.className = 'mm-thumb'; return c;
}
function meshMapsTab() {
  const rows = MESH_MAPS.filter((m) => m !== 'opacity').map((m) => {
    const has = !!meshMaps[m];
    return h('div.mm-row' + (has ? '' : '.missing'), {}, meshMapThumb(m),
      h('div.mm-text', {}, h('div.mm-name', { text: MESH_MAP_LABEL[m] }), h('div.mm-sub', { text: has ? `${meshMaps[m]!.width} × ${meshMaps[m]!.height}` : 'Not baked' })),
      has ? iconBtn('close', 'Clear this mesh map', () => clearMeshMap(m)) : '');
  });
  return section('Mesh maps', [
    note('Generators, color selection and the AO preview read these. Bake them once per mesh.', 'dim'),
    h('div.mm-list', {}, ...rows),
    h('div.row', {}, btn('Bake mesh maps', () => C.enterBake(), 'primary small')),
    meshMaps.ao ? slider({ label: 'AO in the viewport and color export', min: 0, max: 1, def: S0.disp.aoToColor, get: () => S.disp.aoToColor, set: (v) => C.setAOToColor(v), fmt: (v) => Math.round(v * 100) + '%', title: 'Multiplies the baked ambient occlusion into base color' }) : null,
  ], { id: 'ts-maps' });
}

function uvTab() {
  const md = M.model!; const hh = md.health;
  const kv = (k: string, v: string | HTMLElement, warn = false) => h('div.kv', {}, h('span', { text: k }), typeof v === 'string' ? h('span' + (warn ? '.warn-t' : ''), { text: v }) : v);
  const src = md.sourcePath
    ? h('div.srcpath', {}, h('span.live-dot', { title: 'Watching for changes' }), h('span.mono', { text: md.sourcePath, title: md.sourcePath }))
    : h('span.dim', { text: md.srcFormat === 'sample' ? 'Sample mesh' : 'Uploaded file (not linked)' });
  return section('Mesh', [
    h('div.kv-title', {}, h('b', { text: S.name }), hh ? pill(hh.level) : ''),
    src,
    md.sourcePath ? note(`Re-export from Blender to the same file and the mesh updates here${md.sourceMtime ? `. Last change ${fmtAgo(md.sourceMtime * 1000)}` : ''}.`, 'dim') : null,
    kv('Triangles', (md.pos.length / 9).toLocaleString() + (md.meshes > 1 ? ` in ${md.meshes} meshes` : '')),
    (md.partNames?.length ?? 0) > 1 ? kv('Parts (ID colors)', String(md.partNames!.length)) : null,
    kv('UVs', md.uvGenerated ? `generated here (${md.uvMethod || 'quick'})` : 'from the file'),
    hh ? kv('Texture space used', p2(hh.coverage)) : null,
    hh ? kv('Overlapping UV area', p2(hh.overlap), hh.overlap > 0.03) : null,
    hh ? kv('Outside 0–1', p2(hh.outside), hh.outside > 0.02) : null,
    hh ? kv('Collapsed UV faces', p2(hh.degenerate), hh.degenerate > 0.05) : null,
    (() => { const td = texelDensity(); return td.avg ? kv('Texel density', `${td.avg.toFixed(1)} px per unit at ${RES}`) : null; })(),
    note('When the mesh is measured in studs, that is pixels per stud. The <b>Texel density</b> view colors blurrier areas blue and sharper ones red.', 'dim'),
    h('div.row.wrap', {}, md.sourcePath ? btn('Reload now', () => C.reloadMeshNow(), 'small') : null, btn('Generate new UVs', () => C.regenUVsDialog(), 'small'),
      uvToggle('overlap', 'UV overlap view'), uvToggle('checker', 'UV checker'), uvToggle('density', 'Texel density')),
  ], { id: 'ts-mesh' });
}

function robloxTab() {
  return section('Roblox SurfaceAppearance', [
    colorRow('Emissive tint', () => S.disp.tint, (v) => { S.disp.tint = v; applyDisplay(); S.dirty = true; }, { title: 'EmissiveTint', def: S0.disp.tint }),
    slider({ label: 'Emissive strength', min: 0, max: 10, step: 0.05, def: S0.disp.strength, get: () => S.disp.strength, set: (v) => { S.disp.strength = v; applyDisplay(); S.dirty = true; }, title: 'EmissiveStrength' }),
    colorRow('Color', () => S.disp.colorTint, (v) => { S.disp.colorTint = v; applyDisplay(); S.dirty = true; }, { title: 'SurfaceAppearance.Color multiplies the ColorMap', def: S0.disp.colorTint }),
    note('These go into the export’s Luau snippet. The viewport uses Roblox’s emissive formula: (mask × strength × tint + light) × base color.', 'dim'),
  ], { id: 'ts-roblox' });
}

const THREE_deg = (r: number) => (r * 180) / Math.PI;
// ---------------------------------------------------------------- display settings
let dpRoot: HTMLElement;
export function mountDisplay(el: HTMLElement) { dpRoot = el; bus.on('library', renderDP); bus.on('display-panel', renderDP); renderDP(); }
function renderDP() {
  if (!dpRoot) return;
  dpRoot.innerHTML = '';
  const d = S.disp;
  const envs = [{ v: 'studio', l: 'Studio (built in)' }, ...(library.index?.hdris || []).map((x) => ({ v: x.id, l: x.name }))];
  const dd = () => { applyDisplay(); };
  dpRoot.append(
    section('Environment', [
      toggleRow('Preview like Roblox (approximate)', () => !!(d as any).roblox, (v) => C.setRobloxLook(v), 'A default Roblox place with Future lighting, roughly: the sun where the time of day puts it, gray outdoor light, the sky’s reflections, a filmic tone curve, and no baked AO in the color (Roblox has no AO map). Off puts your own lighting back. Check the final look in Studio.'),
      (d as any).roblox ? slider({ label: 'Time of day', min: 5, max: 19, step: 0.25, def: 14.5, get: () => (d as any).clock ?? 14.5, set: (v) => C.setRobloxClock(v), fmt: (v) => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`, title: 'Like Lighting.ClockTime in Studio: the sun rises in the east, is highest in the south at noon' }) : null,
      h('div.row.wrap', {}, btn(`${BRAND.name} default`, () => { (d as any).roblox = false; (d as any).robloxPrev = null; Object.assign(d, { envId: S0.disp.envId, envIntensity: S0.disp.envIntensity, exposure: S0.disp.exposure, light: S0.disp.light, ambient: 0, sunAz: S0.disp.sunAz, sunEl: S0.disp.sunEl, sunFollowEnv: S0.disp.sunFollowEnv, tone: S0.disp.tone, bg: S0.disp.bg, bgColor: S0.disp.bgColor, shadows: S0.disp.shadows, shadowSoft: S0.disp.shadowSoft, envBalance: S0.disp.envBalance, sunSkyColor: S0.disp.sunSkyColor, sunFromSky: S0.disp.sunFromSky }); C.setEnv(null); dd(); renderDP(); bus.emit('display'); }, 'small ghost')),
      selectRow('Environment map', envs, () => d.envId, (v) => { const hd = library.index?.hdris.find((x) => x.id === v) || null; C.setEnv(hd); }),
      slider({ label: 'Rotation', min: 0, max: 360, step: 1, def: S0.disp.envRot, get: () => d.envRot, set: (v) => { d.envRot = v; dd(); }, fmt: (v) => v + '°', title: 'Or Ctrl + Shift + right-drag in the viewport' }),
      slider({ label: 'Intensity', min: 0, max: 3, def: S0.disp.envIntensity, get: () => d.envIntensity, set: (v) => { d.envIntensity = v; dd(); }, title: 'How much light the environment gives (the fill around the sun)' }),
      toggleRow('Balance the sky’s brightness', () => d.envBalance !== false, (v) => { d.envBalance = v; dd(); }, 'Brings a dim or bright HDRI to the studio’s level, so a dark sky does not leave the model dark. Off: the sky as it was shot.'),
      slider({ label: 'Exposure', min: 0.1, max: 3, def: S0.disp.exposure, get: () => d.exposure, set: (v) => { d.exposure = v; dd(); } }),
      slider({ label: 'Sun', min: 0, max: 8, def: S0.disp.light, get: () => d.light, set: (v) => { d.light = v; dd(); }, title: 'A directional light. Aim it with the Sun tool (6): click where it should shine.' }),
      toggleRow('Shadows', () => d.shadows !== false, (v) => { d.shadows = v; dd(); renderDP(); }, 'The sun casts soft shadows on the model (also in Material Lab and Material Graph)'),
      d.shadows !== false ? slider({ label: 'Shadow softness', min: 0, max: 1, def: S0.disp.shadowSoft, get: () => d.shadowSoft ?? S0.disp.shadowSoft, set: (v) => { d.shadowSoft = v; dd(); } }) : null,
      toggleRow('Sun from the sky', () => d.sunFromSky !== false, (v) => { d.sunFromSky = v; if (v) sunToSky(); dd(); }, 'Picking an HDRI that has a sun puts this sun where the sky’s sun is (and turns it with the sky), so shadows and highlights match the picture'),
      toggleRow('Sun takes the sky’s color', () => d.sunSkyColor !== false, (v) => { d.sunSkyColor = v; dd(); }, 'A sunset sky gives a warm sun, a cold one a cooler sun. Off: a white sun.'),
      envHasSun() ? h('div.row.wrap', {}, btn('Put the sun on the sky’s sun', () => { sunToSky(); }, 'small ghost')) : null,
      slider({ label: 'Sun direction', min: -180, max: 180, step: 1, def: Math.round(((THREE_deg(S0.disp.sunAz) + 540) % 360) - 180), get: () => Math.round(((THREE_deg(d.sunAz) + 540) % 360) - 180), set: (v) => { d.sunAz = (v * Math.PI) / 180; dd(); }, fmt: (v) => v + '°' }),
      slider({ label: 'Sun height', min: -85, max: 89, step: 1, def: S0.disp.sunEl, get: () => d.sunEl, set: (v) => { d.sunEl = v; dd(); }, fmt: (v) => v + '°' }),
      toggleRow('Sun turns with the environment', () => d.sunFollowEnv, (v) => { d.sunFollowEnv = v; dd(); }),
      seg([{ v: 'solid', l: 'Solid', icon: 'bgSolid' }, { v: 'env', l: 'Environment', icon: 'env' }], () => d.bg, (v) => { d.bg = v; dd(); renderDP(); }, 'Background'),
      d.bg === 'env' ? slider({ label: 'Blur', min: 0, max: 1, def: S0.disp.bgBlur, get: () => d.bgBlur, set: (v) => { d.bgBlur = v; dd(); } }) : colorRow('Color', () => d.bgColor, (v) => { d.bgColor = v; dd(); }, { def: S0.disp.bgColor }),
      d.bg === 'env' && d.envId === 'studio' ? note('The built-in studio has no background image. Pick an HDRI from your library.', 'dim') : null,
    ], { id: 'dp-env' }),
    section('Camera settings', [
      selectRow('Tone mapping', [{ v: 'aces', l: 'ACES filmic' }, { v: 'agx', l: 'AgX' }, { v: 'neutral', l: 'Neutral' }, { v: 'none', l: 'None (linear)' }], () => d.tone, (v) => { d.tone = v; dd(); }),
      toggleRow('Layers on top cover the glow below', () => d.glowCover !== false, (v) => { d.glowCover = v; markAll(); dd(); }, 'On: an opaque base color painted or filled over an emissive area hides its glow (also in the exported emissive map). Off: emission shows through layers that do not paint emissive, like Substance.'),
      slider({ label: 'Emissive glow', min: 0, max: 2, def: (S0.disp.bloom ? S0.disp.bloomStrength : 0), get: () => (d.bloom ? d.bloomStrength : 0), set: (v) => { d.bloomStrength = v; d.bloom = v > 0; dd(); }, fmt: (v) => (v ? v.toFixed(2) : 'off'), title: 'Glow around emissive areas only (preview; Roblox renders its own)' }),
    ], { id: 'dp-cam' }),
    section('Post effects', (() => { const p = d.post; const P0 = S0.disp.post; const R = () => { dd(); renderDP(); }; return [
      note('For nicer screenshots. They only change the viewport, never the exported maps.', 'dim'),
      toggleRow('Depth of field', () => p.dof, (v) => { p.dof = v; R(); }),
      p.dof ? slider({ label: 'Blur', min: 0.05, max: 3, def: P0.aperture, get: () => p.aperture, set: (v) => { p.aperture = v; dd(); }, fmt: (v) => v.toFixed(2) }) : null,
      p.dof ? slider({ label: 'Focus distance', min: 0, max: 30, step: 0.05, def: 0, get: () => p.focus, set: (v) => { p.focus = v; dd(); }, fmt: (v) => (v ? v.toFixed(2) : 'model'), title: '0 keeps the model center in focus' }) : null,
      toggleRow('Color grading', () => p.grade, (v) => { p.grade = v; R(); }),
      p.grade ? slider({ label: 'Saturation', min: 0, max: 2, def: P0.saturation, get: () => p.saturation, set: (v) => { p.saturation = v; dd(); }, fmt: (v) => Math.round(v * 100) + '%' }) : null,
      p.grade ? slider({ label: 'Contrast', min: 0.5, max: 1.8, def: P0.contrast, get: () => p.contrast, set: (v) => { p.contrast = v; dd(); }, fmt: (v) => v.toFixed(2) }) : null,
      p.grade ? slider({ label: 'Temperature', min: -1, max: 1, def: P0.temperature, get: () => p.temperature, set: (v) => { p.temperature = v; dd(); }, fmt: (v) => (v > 0 ? 'warm ' : v < 0 ? 'cool ' : '') + Math.round(Math.abs(v) * 100) }) : null,
      p.grade ? slider({ label: 'Tint', min: -1, max: 1, def: P0.tintGM, get: () => p.tintGM, set: (v) => { p.tintGM = v; dd(); }, fmt: (v) => (v > 0 ? 'magenta ' : v < 0 ? 'green ' : '') + Math.round(Math.abs(v) * 100) }) : null,
      p.grade ? slider({ label: 'Lift blacks', min: 0, max: 0.3, def: P0.lift, get: () => p.lift, set: (v) => { p.lift = v; dd(); }, fmt: (v) => Math.round(v * 100) + '%' }) : null,
      slider({ label: 'Vignette', min: 0, max: 1, def: P0.vignette, get: () => p.vignette, set: (v) => { p.vignette = v; dd(); }, fmt: (v) => (v ? Math.round(v * 100) + '%' : 'off') }),
      p.vignette > 0 ? slider({ label: 'Vignette softness', min: 0, max: 1, def: P0.vigSoft, get: () => p.vigSoft, set: (v) => { p.vigSoft = v; dd(); }, fmt: (v) => Math.round(v * 100) + '%' }) : null,
    ]; })(), { id: 'dp-post' }),
    section('Viewer settings', [
      toggleRow('Wireframe (3D and 2D)', () => d.wire, (v) => C.setWireframe(v), 'Mesh edges in the 3D view and UV lines in the 2D view, together (W)'),
      meshMaps.ao ? slider({ label: 'Ambient occlusion', min: 0, max: 1, def: S0.disp.aoToColor, get: () => d.aoToColor, set: (v) => C.setAOToColor(v), fmt: (v) => Math.round(v * 100) + '%' }) : null,
    ], { id: 'dp-view' }),
    library.index && !library.index.hdris.length ? note(`Add .hdr skies to <span class="mono">Library\\Custom Imports\\HDRIs</span> for more lighting choices.`, 'dim') : h('span'),
  );
}

// ---------------------------------------------------------------- history
let hiRoot: HTMLElement;
export function mountHistory(el: HTMLElement) {
  hiRoot = el; bus.on('history', renderHI); bus.on('project', renderHI); renderHI();
  // right-click anywhere in the panel: undo, redo, clear
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    showMenu([{ label: 'Undo', icon: 'undo', cmd: 'edit.undo', disabled: H.index === 0, run: () => C.undo() }, { label: 'Redo', icon: 'redo', cmd: 'edit.redo', disabled: H.index >= history.length, run: () => C.redo() },
      { sep: true }, { label: 'Clear history…', icon: 'trash', disabled: !history.length, run: () => askClearHistory() }], e.clientX, e.clientY);
  });
}
/** Forget every undo step (frees the memory they hold). Asks first: it cannot be undone. */
async function askClearHistory() {
  if (!history.length) return;
  const v = await modal('Clear history?', `<p>Forget all ${history.length} undo step${history.length === 1 ? '' : 's'}? Your work stays as it is now, but you will not be able to undo past this point. It also frees the memory the steps hold.</p>`, [{ label: 'Cancel', value: 0 }, { label: 'Clear history', value: 1, danger: true }], { width: 420 });
  if (v === 1) { clearHistory(); toast('History cleared'); }
}
function renderHI() {
  if (!hiRoot) return;
  hiRoot.innerHTML = '';
  const list = h('div.hist', { role: 'list' });
  const mk = (label: string, i: number) => h('button.hist-it' + (i === H.index ? '.cur' : i > H.index ? '.future' : ''), { type: 'button', role: 'listitem', title: i > H.index ? 'Redo to here' : 'Undo to here', onclick: () => C.historyTo(i) }, h('span.hist-n', { text: String(i) }), h('span', { text: label }));
  list.appendChild(mk('Opened project', 0));
  history.forEach((e, i) => list.appendChild(mk(e.label.charAt(0).toUpperCase() + e.label.slice(1), i + 1)));
  // pinned to the bottom of the panel, under all the steps
  const foot = h('div.hist-foot', {}, h('span.dim', { text: `${history.length} step${history.length === 1 ? '' : 's'} · click one to go back to it` }), h('div.grow'),
    h('button.btn.small.ibtn', { type: 'button', disabled: !history.length, title: 'Forget every undo step (asks first). Right-click the panel for Undo and Redo too.', html: icon('trash', 13) + '<span>Clear history</span>', onclick: () => askClearHistory() }));
  hiRoot.append(h('div.hist-wrap', {}, list, foot));
  const cur = list.querySelector('.cur') as HTMLElement | null; cur?.scrollIntoView({ block: 'nearest' });
}

// ---------------------------------------------------------------- log
let lgRoot: HTMLElement;
export const appLog: { t: number; msg: string; kind?: string }[] = [];
export function logMsg(msg: string, kind = '') { appLog.push({ t: Date.now(), msg, kind }); if (appLog.length > 300) appLog.shift(); bus.emit('app-log'); }
bus.on('toast', (m: string, k: string) => logMsg(m, k === 'bad' ? 'err' : ''));
export function mountLog(el: HTMLElement) { lgRoot = el; bus.on('bake-log', renderLG); bus.on('app-log', renderLG); renderLG(); }
function renderLG() {
  if (!lgRoot) return;
  const all = [...appLog, ...bakeLog.map((x) => ({ ...x, msg: '[Bake] ' + x.msg }))].sort((a, b) => a.t - b.t);
  lgRoot.innerHTML = '';
  const box = h('div.logbox', {}, ...(all.length ? all.map((x) => h('div.log-it' + (x.kind ? '.' + x.kind : ''), {}, h('span.log-t.mono', { text: new Date(x.t).toLocaleTimeString() }), h('span', { text: x.msg }))) : [h('div.dim', { text: 'Nothing logged yet.' })]));
  lgRoot.append(box, h('div.row', {}, btn('Clear', () => { appLog.length = 0; bakeLog.length = 0; renderLG(); }, 'small ghost')));
  box.scrollTop = box.scrollHeight;
}
export { esc };

/** UV overlap / checker: press to show it, press again to go back to the view you had before. */
let viewBeforeUV: string | null = null;
function uvToggle(v: 'overlap' | 'checker' | 'density', label: string) {
  const on = S.disp.view === v;
  const b = btn(label, () => {
    if (S.disp.view === v) { C.view(viewBeforeUV && viewBeforeUV !== v ? viewBeforeUV : 'pbr'); viewBeforeUV = null; }
    else { if (!['overlap', 'checker', 'density'].includes(S.disp.view)) viewBeforeUV = S.disp.view; C.view(v); }
    renderTS();
  }, 'small' + (on ? ' on' : ' ghost'), on ? 'Click again to go back to the ' + (viewBeforeUV || 'material') + ' view' : '');
  b.setAttribute('aria-pressed', String(on));
  return b;
}
