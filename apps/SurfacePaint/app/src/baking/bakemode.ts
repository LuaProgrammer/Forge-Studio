// BAKING mode: mesh map bakers, common parameters, per-baker settings, visualisation and the baking log.
import * as THREE from 'three';
import { S, S0, MESH_MAPS, MESH_MAP_LABEL, MeshMap } from '../core/state';
import { meshMaps, requestRender, SIZES, sizeLabel } from '../core/core';
import { M } from '../core/model';
import { hpMeshes, removeHighPoly, bakeSelected, bakeAllSets, bakeState, bakeLog } from './bake';
import { TS } from '../layers/sets';
import { bakeView, setHighPolyPreview, setCagePreview } from '../viewport/viewport';
import { bus, h } from '../util';
import { slider, selectRow, toggleRow, seg, btn, note, iconBtn, sub, refreshWidgets, soloable, showMenu } from '../ui/widgets';
import { meshMapThumb } from '../ui/settingspanels';
import { addHighPolyDialog } from '../ui/dialogs';
import { icon } from '../ui/icons';
import * as C from '../ui/commands';

// Laid out like Substance 3D Painter's baking mode: MESH MAP BAKERS (left), MESH MAP SETTINGS (next to it), BAKING LOG
// (below both), and over the viewport a Baking visualization box, the map shown, and the Bake / Return buttons.
export interface BakeEls { bakers: HTMLElement; settings: HTMLElement; crumb: HTMLElement; log: HTMLElement; viz: HTMLElement; show: HTMLElement; actions: HTMLElement }
let E: BakeEls | null = null; let sel: MeshMap | 'common' = 'common'; let logTab: 'process' | 'hp' = 'process';
export function mountBake(els: BakeEls) {
  E = els;
  bus.on('bake-settings', () => { renderLeft(); updatePreviews(); });
  bus.on('mode', () => { if (S.mode === 'bake') { renderLeft(); renderRight(); updatePreviews(); } });
  bus.on('mesh-maps', () => { if (S.mode === 'bake') { renderLeft(); renderRight(); } });
  bus.on('bake-progress', progress);
  bus.on('bake-log', renderLogBox);
  bus.on('texset-switch', () => { if (S.mode === 'bake') renderLeft(); });
  bus.on('project', () => { if (S.mode === 'bake') { renderLeft(); renderRight(); } });
}
const BAKERS = MESH_MAPS.filter((m) => m !== 'opacity');
/** Toggle a baker, or with `solo` (Alt+click, like Substance) turn on only that one; Alt+click it again turns all back on. */
function setBakers(m: MeshMap, solo: boolean) {
  const B = S.bake;
  if (solo) { const only = BAKERS.every((x) => B.on[x] === (x === m)); for (const x of BAKERS) B.on[x] = only ? true : x === m; }
  else B.on[m] = !B.on[m];
  S.dirty = true; renderLeft(); updateBakeBtn();
}
const diag = () => { const bb = M.model?.bbox; if (!bb) return 1; const v = new THREE.Vector3(); bb.getSize(v); return v.length(); };
function updatePreviews() {
  setHighPolyPreview(hpMeshes.map((x) => ({ pos: x.md.pos, nrm: x.md.nrm })));
  const B = S.bake; setCagePreview((B.useLP || !hpMeshes.length ? 0.002 : B.front) * (B.relative ? diag() : 1));
}

// ---------------------------------------------------------------- left: bakers list + settings
const SWATCH: Record<string, string> = {
  normal: '#8080ff', wsnormal: 'linear-gradient(135deg,#ff6a6a,#6aff6a 50%,#6a6aff)', id: 'linear-gradient(135deg,#e0315a 0 33%,#2fb3e0 33% 66%,#f0d030 66%)',
  ao: 'radial-gradient(circle at 40% 35%,#fff,#777)', curvature: 'linear-gradient(135deg,#5a5a5a,#e6e6e6)', position: 'linear-gradient(135deg,#ff3b3b,#3bff3b 50%,#3b3bff)',
  thickness: 'radial-gradient(circle,#fafafa,#9a9a9a)', height: 'linear-gradient(180deg,#d0d0d0,#505050)', bent: 'linear-gradient(135deg,#8f8fff,#5b5bd6)',
};
function bakerIcon(m: MeshMap) {
  if (meshMaps[m]) { const c = meshMapThumb(m); c.classList.add('bk-ic'); return c; }
  return h('span.bk-ic', { style: { background: SWATCH[m] || '#666' } });
}
function renderLeft() {
  if (!E || S.mode !== 'bake') return;
  const B = S.bake; const L = E.bakers; const scroll = L.scrollTop; L.innerHTML = '';
  L.append(h('button.bk-row.common' + (sel === 'common' ? '.sel' : ''), { type: 'button', onclick: () => { sel = 'common'; renderLeft(); } }, h('span.bk-gear', { html: icon('settings', 14) }), h('span.bk-n', { text: 'Common settings' })));
  for (const m of BAKERS) {
    // the row selects the baker; the box toggles it (Alt+click: only this one), handled here so the row re-render cannot swallow it
    const box = h('span.chk' + (B.on[m] ? '.on' : ''), { role: 'checkbox', tabindex: 0, 'aria-checked': String(!!B.on[m]), 'aria-label': 'Bake ' + MESH_MAP_LABEL[m], title: 'Bake this map (Alt+click: bake only this one)' }, h('span.tg-box'));
    box.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); setBakers(m, e.altKey); });
    box.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); setBakers(m, e.altKey); } });
    L.append(h('div.bk-row' + (sel === m ? '.sel' : '') + (B.on[m] ? '' : '.off'), { role: 'listitem', tabindex: 0, title: 'Click for this map\'s settings. Alt+click the box to bake only this one.', onclick: () => { sel = m; renderLeft(); } },
      box, bakerIcon(m), h('span.bk-n', { text: MESH_MAP_LABEL[m] })));
  }
  L.append(h('div.bk-allnone', {}, btn('All', () => { for (const m of BAKERS) B.on[m] = true; renderLeft(); updateBakeBtn(); }, 'small ghost'), btn('None', () => { for (const m of MESH_MAPS) B.on[m] = false; renderLeft(); updateBakeBtn(); }, 'small ghost')));
  L.scrollTop = scroll;
  // settings for the selected entry, with a Substance-style breadcrumb: › Texture set  › Common settings
  const set = TS.sets[TS.cur]?.name || 'Texture set';
  E.crumb.innerHTML = '';
  E.crumb.append(h('span.bk-crumb', { html: icon('chevron', 10) + `<span>${esc(TS.sets.length > 1 ? set + ' (+' + (TS.sets.length - 1) + ')' : set)}</span>` }), h('span.bk-crumb', { html: icon('chevron', 10) + `<span>${esc(sel === 'common' ? 'Common settings' : MESH_MAP_LABEL[sel])}</span>` }));
  const st = E.settings; const sc2 = st.scrollTop; st.innerHTML = '';
  st.append(...(sel === 'common' ? commonSection() : bakerSection(sel)));
  st.scrollTop = sc2;
}
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** Restore defaults: the common settings, or one baker's own settings. */
function restoreDefaults() {
  const B = S.bake as any, D = S0.bake as any;
  if (sel === 'common') for (const k of ['size', 'aa', 'dilation', 'useLP', 'front', 'rear', 'relative', 'ignoreBackface', 'avgNormals']) B[k] = D[k];
  else if (sel === 'ao' || sel === 'bent') B.ao = { ...D.ao };
  else if (sel === 'thickness') B.thickness = { ...D.thickness };
  else if (sel === 'curvature') B.curvature = { ...D.curvature };
  else if (sel === 'id') B.id = { ...D.id };
  S.dirty = true; renderLeft(); updatePreviews();
}

function commonSection() {
  const B = S.bake; const d = diag();
  const fmtDist = (v: number) => v.toFixed(3); void d;
  const hpList = h('div.hplist', {},
    ...(hpMeshes.length ? hpMeshes.map((x, i) => h('div.hp-it', { title: x.path || x.name }, h('span.hp-n', { text: x.name }), h('span.dim', { text: (x.md.pos.length / 9).toLocaleString() + ' tris' }), iconBtn('close', 'Remove', () => removeHighPoly(i)))) : [h('div.dim.hp-empty', { text: 'No high poly meshes. The low poly bakes itself.' })]));
  const setsBox = TS.sets.length > 1 ? [sub('Texture sets to bake'), h('div.hplist', {}, ...TS.sets.map((t) => soloable(toggleRow(t.name, () => !B.skipSets[t.name], (v) => { B.skipSets[t.name] = !v; }, 'Alt+click: bake only this set'), () => { const only = TS.sets.every((x) => !B.skipSets[x.name] === (x === t)); for (const x of TS.sets) B.skipSets[x.name] = only ? false : x !== t; renderLeft(); })))] : [];
  return [
    ...setsBox,
    sub('Output'),
    selectRow('Output size', SIZES().map((r) => ({ v: r, l: sizeLabel(r) })), () => B.size, (v) => { B.size = +v; S.dirty = true; }),
    selectRow('Antialiasing', [{ v: 1, l: 'None' }, { v: 2, l: 'Subsampling 2×2' }, { v: 3, l: 'Subsampling 3×3' }], () => B.aa, (v) => { B.aa = +v; }, 'Bakes larger and averages down. Slower, smoother edges.'),
    slider({ label: 'Dilation width', min: 0, max: 64, step: 1, def: S0.bake.dilation, get: () => B.dilation, set: (v) => (B.dilation = v), fmt: (v) => v + ' px', title: 'Pixels the maps grow past the UV islands to hide seams' }),
    sub('High definition meshes'),
    hpList,
    h('div.row', {}, btn('Add high poly…', () => addHighPolyDialog(), 'small'), btn('Show in viewport', () => { bakeView.showHP = !bakeView.showHP; requestRender(); renderRight(); }, 'small ghost')),
    toggleRow('Use low poly mesh as high poly', () => B.useLP || !hpMeshes.length, (v) => { B.useLP = v; updatePreviews(); }, 'Bake curvature, AO and thickness from the low poly itself'),
    toggleRow('Match by mesh name', () => !!B.matchByName, (v) => { B.matchByName = v; S.dirty = true; }, 'Each low poly part takes rays only from the high poly objects with the same name, ignoring _low / _high suffixes (Wheel_low ↔ Wheel_high). Stops parts that sit close together from baking each other.'),
    !B.useLP && hpMeshes.length ? note('High poly objects named after the low poly parts (<b>Body_high</b> for <b>Body_low</b>) bake only onto their own part. Load several high poly files at once with Add high poly.', 'dim') : null,
    sub('Ray distance'),
    slider({ label: 'Max frontal distance', min: 0, max: 0.2, step: 0.001, def: S0.bake.front, get: () => B.front, set: (v) => { B.front = v; updatePreviews(); }, fmt: fmtDist, disabled: () => B.useLP || !hpMeshes.length, title: `How far outside the low poly rays start${B.relative ? ', as a fraction of the bounding box diagonal' : ''}. Shown as the blue cage.` }),
    slider({ label: 'Max rear distance', min: 0, max: 0.2, step: 0.001, def: S0.bake.rear, get: () => B.rear, set: (v) => (B.rear = v), fmt: fmtDist, disabled: () => B.useLP || !hpMeshes.length }),
    toggleRow('Relative to bounding box', () => B.relative, (v) => { B.relative = v; updatePreviews(); refreshWidgets(); }),
    toggleRow('Ignore backface', () => B.ignoreBackface, (v) => (B.ignoreBackface = v), 'Skip high poly faces that point away from the ray'),
    toggleRow('Show cage', () => bakeView.showCage, (v) => { bakeView.showCage = v; requestRender(); renderRight(); }),
    h('div.bk-restore', {}, btn('Restore defaults', restoreDefaults, 'small')),
  ].filter(Boolean) as HTMLElement[];
}

function bakerSection(m: MeshMap) {
  const B = S.bake; const kids: (HTMLElement | null)[] = [];
  kids.push(toggleRow('Bake this map', () => B.on[m], (v) => { B.on[m] = v; S.dirty = true; renderLeft(); updateBakeBtn(); }, 'Alt+click a box in the list above to bake only that map'));
  if (m === 'normal') kids.push(note('Detail from the high poly in tangent space. Combined with your painted normals in the normal channel.', 'dim'));
  if (m === 'wsnormal') kids.push(note('Normals in object space. Used by the Facing direction generator.', 'dim'));
  if (m === 'id') {
    const vc = !!M.model?.hasVcol || hpMeshes.some((x) => x.md.hasVcol);
    kids.push(seg([{ v: 'mesh', l: 'Material' }, { v: 'island', l: 'UV island' }, { v: 'vcolor', l: 'Vertex color' }], () => B.id.source, (v) => { B.id.source = v; renderLeft(); }, 'Colour source'),
      note('Each part gets a flat colour. Use it with a Color selection mask to texture parts separately on one texture set. UV island colours work when baking from the low poly.', 'dim'),
      B.id.source === 'vcolor' && !vc ? note('This mesh has no vertex colours. Paint them in Blender (Color Attributes) and export them with the mesh.', 'warn-t') : null);
  }
  if (m === 'ao' || m === 'bent') kids.push(
    slider({ label: 'Secondary rays', min: 8, max: 256, step: 8, def: S0.bake.ao.samples, get: () => B.ao.samples, set: (v) => (B.ao.samples = v), fmt: (v) => String(v) }),
    slider({ label: 'Max occluder distance', min: 0.01, max: 1, step: 0.01, def: S0.bake.ao.distance, get: () => B.ao.distance, set: (v) => (B.ao.distance = v), title: 'Relative to the bounding box' }),
    slider({ label: 'Spread angle', min: 10, max: 180, step: 1, def: S0.bake.ao.spread, get: () => B.ao.spread, set: (v) => (B.ao.spread = v), fmt: (v) => v + '°' }));
  if (m === 'thickness') kids.push(
    slider({ label: 'Secondary rays', min: 8, max: 256, step: 8, def: S0.bake.thickness.samples, get: () => B.thickness.samples, set: (v) => (B.thickness.samples = v), fmt: (v) => String(v) }),
    slider({ label: 'Max distance', min: 0.01, max: 1, step: 0.01, def: S0.bake.thickness.distance, get: () => B.thickness.distance, set: (v) => (B.thickness.distance = v), title: 'Relative to the bounding box' }));
  if (m === 'curvature') kids.push(
    slider({ label: 'Strength', min: 0.1, max: 4, def: S0.bake.curvature.strength, get: () => B.curvature.strength, set: (v) => (B.curvature.strength = v) }),
    slider({ label: 'Edge width', min: 0.002, max: 0.08, step: 0.001, def: S0.bake.curvature.radius, get: () => B.curvature.radius, set: (v) => (B.curvature.radius = v), fmt: (v) => v.toFixed(3), title: 'How far from an edge the curvature reaches, relative to the bounding box diagonal' }),
    slider({ label: 'Smoothing', min: 0, max: 6, step: 1, def: S0.bake.curvature.smooth, get: () => B.curvature.smooth, set: (v) => (B.curvature.smooth = v), fmt: (v) => String(v) }),
    slider({ label: 'Detail from normal map', min: 0, max: 2, def: 0, get: () => B.curvature.fromNormal ?? 0, set: (v) => (B.curvature.fromNormal = v), fmt: (v) => (v ? Math.round(v * 100) + '%' : 'off'), title: 'Adds the bends of the baked normal map (bolts, panel lines, scratches baked from the high poly) to the curvature, so edge wear finds them too. Bakes the normal map first.' }),
    note('Grey is flat, white is convex edges, black is cavities. Edge wear and dirt generators read it.', 'dim'));
  if (m === 'position') kids.push(note('Object-space position across the bounding box. Used by Position gradient generators.', 'dim'));
  if (m === 'height') kids.push(note('Distance between the high and low poly surfaces. Needs a high poly mesh.', 'dim'));
  kids.push(h('div.bk-restore', {}, btn('Bake only this', () => bakeAllSets([m]), 'small'), ['ao', 'bent', 'thickness', 'curvature', 'id'].includes(m) ? btn('Restore defaults', restoreDefaults, 'small') : null));
  return kids.filter(Boolean) as HTMLElement[];
}

// ---------------------------------------------------------------- viewport overlays + log
let logBox: HTMLElement | null = null; let progBar: HTMLElement | null = null; let progLabel: HTMLElement | null = null; let bakeBtn: HTMLButtonElement | null = null;
let vizOpen = true;
function eyeRow(label: string, get: () => boolean, set: (v: boolean) => void, title = '') {
  const b = h('button.bk-eye' + (get() ? '.on' : ''), { type: 'button', title: (get() ? 'Hide ' : 'Show ') + label, html: icon(get() ? 'eye' : 'eyeOff', 14) });
  b.addEventListener('click', () => { set(!get()); requestRender(); renderRight(); });
  return h('div.bk-vrow', { title }, h('span.bk-vchev', { html: icon('chevron', 10) }), h('span.bk-vn', { text: label }), b);
}
function renderRight() {
  if (!E || S.mode !== 'bake') return;
  const baked = MESH_MAPS.filter((m) => meshMaps[m]);
  // top right: what the model shows
  E.show.innerHTML = '';
  const showSel = h('select.sel', { 'aria-label': 'Show on the model' }, h('option', { value: 'neutral', text: 'Neutral material' }), ...baked.map((m) => h('option', { value: m, text: MESH_MAP_LABEL[m] }))) as HTMLSelectElement;
  showSel.value = baked.includes(bakeView.map as MeshMap) ? bakeView.map : 'neutral';
  showSel.addEventListener('change', () => { bakeView.map = showSel.value; requestRender(); renderRight(); });
  E.show.append(showSel);
  // top left: baking visualization
  E.viz.innerHTML = '';
  const head = h('button.bk-vhead', { type: 'button', onclick: () => { vizOpen = !vizOpen; renderRight(); } }, h('span.bk-vchev' + (vizOpen ? '.open' : ''), { html: icon('chevron', 10) }), h('span', { text: 'Baking visualization' }));
  E.viz.append(head);
  if (vizOpen) E.viz.append(
    eyeRow('High definition mesh (HP)', () => bakeView.showHP, (v) => { bakeView.showHP = v; }, hpMeshes.length ? 'The high poly meshes in blue' : 'No high poly mesh: the low poly bakes itself'),
    eyeRow('Cage', () => bakeView.showCage, (v) => { bakeView.showCage = v; }, 'How far rays start outside the low poly (Max frontal distance)'),
    baked.length ? h('div.bk-maps', {}, ...baked.map((m) => h('button.bk-map' + (bakeView.map === m ? '.on' : ''), { type: 'button', title: 'Show ' + MESH_MAP_LABEL[m] + ' on the model', onclick: () => { bakeView.map = bakeView.map === m ? 'neutral' : m; requestRender(); renderRight(); } }, meshMapThumb(m)))) : h('div.bk-vnote', { text: 'Baked maps show here.' }));
  // bottom: Bake selected textures (with options) and Return to painting mode
  E.actions.innerHTML = '';
  progBar = h('div.prog-fill'); progLabel = h('span.prog-l');
  bakeBtn = h('button.bk-bake', { type: 'button', onclick: () => (bakeState.running ? (bakeState.cancel = true) : bakeAllSets()) }) as HTMLButtonElement;
  const more = h('button.bk-more', { type: 'button', title: 'More ways to bake', html: icon('chevronDown', 12) });
  more.addEventListener('click', () => {
    const r = more.getBoundingClientRect();
    showMenu([
      { label: 'Bake selected textures (every texture set ticked)', run: () => bakeAllSets() },
      { label: `Bake ${TS.sets[TS.cur]?.name || 'this texture set'} only`, disabled: TS.sets.length < 2, run: () => bakeSelected() },
      { sep: true },
      { label: 'Add a high poly mesh…', run: () => addHighPolyDialog() },
    ], r.left - 200, r.top - 120);
  });
  E.actions.append(h('div.prog.bk-prog', {}, progBar, progLabel), h('div.bk-btns', {}, h('div.bk-split', {}, bakeBtn, more), h('button.bk-return', { type: 'button', text: 'Return to painting mode', onclick: () => C.exitBake() })));
  // baking log (bottom panel)
  E.log.innerHTML = '';
  const tabs = h('div.bk-tabs', {},
    h('button.bk-tab' + (logTab === 'process' ? '.on' : ''), { type: 'button', text: 'Baking process', onclick: () => { logTab = 'process'; renderRight(); } }),
    h('button.bk-tab' + (logTab === 'hp' ? '.on' : ''), { type: 'button', text: 'High poly parameters', onclick: () => { logTab = 'hp'; renderRight(); } }));
  logBox = h('div.bk-logbody');
  E.log.append(tabs, logBox);
  renderLogBox(); progress(); updateBakeBtn();
}
function updateBakeBtn() {
  if (!bakeBtn) return;
  const n = MESH_MAPS.filter((m) => S.bake.on[m] && m !== 'opacity').length;
  bakeBtn.textContent = bakeState.running ? 'Cancel' : `Bake selected textures (${n})`;
  bakeBtn.disabled = !bakeState.running && !n;
}
function renderLogBox() {
  if (!logBox) return;
  logBox.innerHTML = '';
  if (logTab === 'hp') {
    const B = S.bake;
    logBox.append(h('div.bk-hpinfo', {},
      ...(hpMeshes.length ? hpMeshes.map((x) => h('div.log-it', {}, h('span.mono', { text: x.name }), h('span.dim', { text: (x.md.pos.length / 9).toLocaleString() + ' triangles' }))) : [h('div.dim', { text: 'No high poly meshes: the low poly bakes itself.' })]),
      h('div.log-it', {}, h('span.dim', { text: `Rays: ${B.front} in front, ${B.rear} behind${B.relative ? ' (relative to the bounding box)' : ''} · ${B.ignoreBackface ? 'ignoring back faces' : 'back faces count'}` }))));
    return;
  }
  if (!bakeLog.length) logBox.appendChild(h('div.bk-empty', { text: 'Baking progress details appear here.' }));
  for (const x of bakeLog) logBox.appendChild(h('div.log-it' + (x.kind ? '.' + x.kind : ''), {}, h('span.log-t.mono', { text: new Date(x.t).toLocaleTimeString() }), h('span', { text: x.msg })));
  logBox.scrollTop = logBox.scrollHeight;
}
function progress() {
  if (progBar) progBar.style.width = Math.round((bakeState.running ? bakeState.progress : 0) * 100) + '%';
  if (progLabel) progLabel.textContent = bakeState.running ? `${bakeState.label} · ${Math.round(bakeState.progress * 100)}%` : '';
  updateBakeBtn();
}
