// Material Lab: making tiling materials from layers, like Substance Sampler. It takes over the viewport (a 3D preview
// on the left, the tile itself on the right with a tab per channel) and puts its Layers and Properties on the right;
// the Assets panel stays on the left, so Library materials can be dragged in as layers.
//
// The stack (stack.ts) builds on the GPU: a quick 512 version while you drag, the full size when you let go. Save
// to Library makes it a material for model texturing; Export maps writes the PNG files.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { h, bus } from '../util';
import { icon } from '../ui/icons';
import { toast } from '../ui/toast';
import { slider, colorRow, selectRow, toggleRow, seg, showMenu, btn, iconBtn, note, type MenuItem } from '../ui/widgets';
import { renderer, makeRT, readRT, pixelsToCanvas, pass, RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';
import { requestRender } from '../core/core';
import { api } from '../io/api';
import { library, loadLibrary, matThumb } from '../io/library';
import { ASSET_MIME } from '../layers/layerspanel';
import { renderOverride } from '../viewport/viewport';
import { evaluate, disposeMaps, decodeSrgbMap, trimPool, PROC_DEFS, procDefaults, type ProcMaps, type ProcDef, Graph } from './engine';
import { GENS, GEN_BY, genDefaults, LTYPES, LTYPE, BLENDS, CHS, CH_LABEL, newLayer, newDoc, buildStack, buildGen, defaultsOf, noMask, stackUrls,
  type MatDoc, type MLayer, type LType, type PSpec, type Ch } from './stack';
import { TEMPLATES } from './mltemplates';
import { M } from '../core/model';
import { deliver } from '../io/export';
import { closeProject } from '../io/meshio';
import { confirmDiscard } from '../ui/dialogs';
export { TEMPLATES };

type View = 'split' | '3d' | '2d';
type Shape = 'sphere' | 'cloth' | 'cube' | 'cylinder' | 'plane';
const ML = {
  active: false, doc: null as MatDoc | null, sel: null as number | null, maps: null as ProcMaps | null,
  view: 'split' as View, shape: 'cloth' as Shape, tiling: 2, ch2d: 'color' as 'color' | 'normal' | 'rough' | 'metal' | 'height' | 'ao', show3x3: false,
  disp: true, buildMs: 0, savedName: null as string | null,
  cam: { th: 0.6, ph: 1.2, dist: 5.4 }, light: 0.8, z2d: 1, pan: { x: 0, y: 0 },
};
try { const v = JSON.parse(localStorage.getItem('sp.matlab.view') || '{}'); Object.assign(ML, { view: v.view || ML.view, shape: v.shape || ML.shape, tiling: v.tiling || ML.tiling, disp: v.disp ?? ML.disp }); } catch { /* */ }
const keepView = () => { try { localStorage.setItem('sp.matlab.view', JSON.stringify({ view: ML.view, shape: ML.shape, tiling: ML.tiling, disp: ML.disp })); } catch { /* */ } };
export const matLabActive = () => ML.active;
export const matLabState = () => ML;

// ---------------------------------------------------------------- undo
const undoS: string[] = [], redoS: string[] = []; let undoOpen = 0;
function touch() {
  if (!ML.doc) return;
  if (!undoOpen) { undoS.push(JSON.stringify(ML.doc)); if (undoS.length > 100) undoS.shift(); redoS.length = 0; }
  clearTimeout(undoOpen); undoOpen = window.setTimeout(() => (undoOpen = 0), 600);
}
function undo() { if (!undoS.length || !ML.doc) return; redoS.push(JSON.stringify(ML.doc)); ML.doc = JSON.parse(undoS.pop()!); keepSel(); changed(true); }
function redo() { if (!redoS.length || !ML.doc) return; undoS.push(JSON.stringify(ML.doc)); ML.doc = JSON.parse(redoS.pop()!); keepSel(); changed(true); }
function keepSel() { if (ML.doc && !ML.doc.layers.some((L) => L.uid === ML.sel)) ML.sel = ML.doc.layers[ML.doc.layers.length - 1]?.uid ?? null; }

// ---------------------------------------------------------------- building
let buildT = 0, fullT = 0; const PREV = 512;
const tmpDef = (doc: MatDoc): ProcDef => ({ id: 'mlab', name: doc.name, group: '', desc: '', params: [], build: (_p, g) => buildStack(doc, g) });
function rebuild() {
  clearTimeout(buildT); clearTimeout(fullT);
  buildT = window.setTimeout(() => doBuild(Math.min(PREV, ML.doc?.size || PREV)), 10);
  if ((ML.doc?.size || 0) > PREV) fullT = window.setTimeout(() => doBuild(ML.doc!.size), 450);
}
function doBuild(n: number) {
  const d = ML.doc; if (!d || !ML.active) return;
  for (const u of stackUrls(d)) void import('../core/textures').then((m) => m.getTex(u));
  const t0 = performance.now();
  try {
    const maps = evaluate(tmpDef(d), { seed: d.seed }, n);
    const old = ML.maps; ML.maps = maps; if (old) disposeMaps(old);
    ML.buildMs = Math.round(performance.now() - t0); setMaterialMaps(); updStat(n);
  } catch (e) { console.error('Material Lab', e); }
  requestRender();
}
bus.on('tex-loaded', () => { if (ML.active && ML.doc && stackUrls(ML.doc).length) rebuild(); });
const DRAFT = 'sp.matlab.draft';
function saveDraft() { try { if (ML.doc) localStorage.setItem(DRAFT, JSON.stringify({ doc: ML.doc, saved: ML.savedName })); } catch { /* */ } }
export function hasDraft() { try { return !!localStorage.getItem(DRAFT); } catch { return false; } }
function loadDraft(): { doc: MatDoc; saved: string | null } | null { try { const v = JSON.parse(localStorage.getItem(DRAFT) || 'null'); return v?.doc?.layers ? v : null; } catch { return null; } }

// ---------------------------------------------------------------- 3D preview
let scene: THREE.Scene | null = null, cam: THREE.PerspectiveCamera, mesh: THREE.Mesh, mat: THREE.MeshStandardMaterial, key: THREE.DirectionalLight;
let scene2: THREE.Scene, cam2: THREE.OrthographicCamera, quad: THREE.Mesh, quadMat: THREE.ShaderMaterial;
const geos = new Map<Shape, THREE.BufferGeometry>();
function clothGeometry() {
  // a cloth draped over a ball, with folds deepening towards the hem (like Sampler's preview)
  const g = new THREE.SphereGeometry(1, 192, 160, 0, Math.PI * 2, 0, Math.PI * 0.72); const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const t = Math.acos(Math.max(-1, Math.min(1, v.y))) / (Math.PI * 0.72); const a = Math.atan2(v.z, v.x);
    const fold = Math.pow(t, 2.2) * (0.16 * Math.sin(a * 7 + 0.6) + 0.07 * Math.sin(a * 13 + 2.1));
    const drop = Math.pow(t, 3) * 0.55; const flare = 1 + Math.pow(t, 2.4) * 0.28;
    v.x = v.x * flare * (1 + fold); v.z = v.z * flare * (1 + fold); v.y -= drop;
    p.setXYZ(i, v.x, v.y + 0.25, v.z);
  }
  g.computeVertexNormals(); g.computeTangents?.(); return g;
}
function geo(s: Shape) {
  let g = geos.get(s); if (g) return g;
  if (s === 'sphere') g = new THREE.SphereGeometry(1, 192, 128);
  else if (s === 'cloth') g = clothGeometry();
  else if (s === 'cube') g = new THREE.BoxGeometry(1.4, 1.4, 1.4, 96, 96, 96);
  else if (s === 'cylinder') g = new THREE.CylinderGeometry(0.75, 0.75, 1.7, 160, 96);
  else { g = new THREE.PlaneGeometry(2.4, 2.4, 256, 256); g.rotateX(-Math.PI / 2 + 0.0001); }
  geos.set(s, g); return g;
}
const SHAPE_TILE: Record<Shape, [number, number]> = { sphere: [2, 1], cloth: [2, 1], cube: [1, 1], cylinder: [2, 1], plane: [1, 1] };
function setup() {
  scene = new THREE.Scene(); scene.background = new THREE.Color('#2a2a2a');
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  key = new THREE.DirectionalLight(0xffffff, 1.6); scene.add(key, key.target);
  cam = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
  mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 }); decodeSrgbMap(mat);
  mesh = new THREE.Mesh(geo(ML.shape), mat); scene.add(mesh);
  scene2 = new THREE.Scene(); cam2 = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  quadMat = new THREE.ShaderMaterial({
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D uTex; uniform float uReps, uGrey; varying vec2 vUv;
      void main(){ vec2 q = vUv*uReps; vec4 t = texture2D(uTex, fract(q)); vec3 c = uGrey > 0.5 ? vec3(t.r) : t.rgb;
        // the tile's border when it is shown repeated
        vec2 e = abs(fract(q + 0.5) - 0.5); float edge = uReps > 1.5 ? (1.0 - smoothstep(0.0, fwidth(q.x)*1.5, min(e.x, e.y)))*0.35 : 0.0;
        gl_FragColor = vec4(mix(c, vec3(1.0, 0.75, 0.2), edge), 1.0); }`,
    uniforms: { uTex: { value: null }, uReps: { value: 1 }, uGrey: { value: 0 } }, extensions: { derivatives: true } as any,
  });
  quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), quadMat); scene2.add(quad);
}
function setMaterialMaps() {
  if (!scene) setup(); const m = ML.maps; if (!m) return;
  const [tx, ty] = SHAPE_TILE[ML.shape]; const rx = tx * ML.tiling, ry = ty * ML.tiling;
  for (const r of Object.values(m)) { r.texture.wrapS = r.texture.wrapT = THREE.RepeatWrapping; r.texture.repeat.set(rx, ry); }
  mat.map = m.color.texture; mat.roughnessMap = m.rough.texture; mat.metalnessMap = m.metal.texture; mat.normalMap = m.normal.texture; mat.aoMap = m.ao.texture;
  mat.displacementMap = ML.disp && ML.shape !== 'cube' ? m.height.texture : null; mat.displacementScale = 0.03; mat.displacementBias = -0.015;
  mat.needsUpdate = true;
}
function draw(): boolean {
  if (!ML.active) return false;
  if (!scene) setup();
  const canvas = renderer.domElement; const cr = canvas.getBoundingClientRect();
  renderer.setRenderTarget(null); renderer.setScissorTest(false); renderer.setViewport(0, 0, cr.width, cr.height);
  renderer.setClearColor(0x1b1b1b, 1); renderer.clear();
  const r3 = el3d?.getBoundingClientRect(), r2 = el2d?.getBoundingClientRect();
  if (r3 && r3.width > 4 && r3.height > 4 && ML.view !== '2d') {
    const x = r3.left - cr.left, y = cr.bottom - r3.bottom;
    renderer.setViewport(x, y, r3.width, r3.height); renderer.setScissor(x, y, r3.width, r3.height); renderer.setScissorTest(true);
    cam.aspect = r3.width / r3.height; cam.updateProjectionMatrix();
    const c = ML.cam; cam.position.set(c.dist * Math.sin(c.ph) * Math.sin(c.th), c.dist * Math.cos(c.ph), c.dist * Math.sin(c.ph) * Math.cos(c.th)); cam.lookAt(0, 0, 0);
    key.position.set(Math.sin(ML.light) * 4, 3, Math.cos(ML.light) * 4);
    if (mesh.geometry !== geo(ML.shape)) { mesh.geometry = geo(ML.shape); setMaterialMaps(); }
    mesh.visible = !!ML.maps;
    renderer.render(scene!, cam);
  }
  if (r2 && r2.width > 4 && r2.height > 4 && ML.view !== '3d' && ML.maps) {
    const x = r2.left - cr.left, y = cr.bottom - r2.bottom;
    renderer.setViewport(x, y, r2.width, r2.height); renderer.setScissor(x, y, r2.width, r2.height); renderer.setScissorTest(true);
    const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
    const a = r2.width / r2.height; const z = ML.z2d; const s = 0.86 / z;
    cam2.left = -a * s; cam2.right = a * s; cam2.top = s; cam2.bottom = -s; cam2.position.set(-ML.pan.x, -ML.pan.y, 0); cam2.updateProjectionMatrix();
    const reps = ML.show3x3 ? 3 : 1; quad.scale.set(1.6 * reps / 1, 1.6 * reps / 1, 1);
    const t = ML.maps[ML.ch2d]; quadMat.uniforms.uTex.value = t.texture; quadMat.uniforms.uReps.value = reps; quadMat.uniforms.uGrey.value = ['rough', 'metal', 'height', 'ao'].includes(ML.ch2d) ? 1 : 0;
    renderer.render(scene2, cam2); renderer.toneMapping = tm;   // the tile's bytes as they are
  }
  renderer.setScissorTest(false);
  return true;
}

// ---------------------------------------------------------------- DOM
let overlay: HTMLElement, side: HTMLElement, el3d: HTMLElement, el2d: HTMLElement, top: HTMLElement, layersEl: HTMLElement, propsEl: HTMLElement, statEl: HTMLElement, tabsEl: HTMLElement;
/** Build the workspace's elements (once): the overlay in the viewport and the column on the right. */
export function mountMatLab(viewport: HTMLElement, main: HTMLElement, before: HTMLElement) {
  top = h('div.ml-top'); statEl = h('div.ml-stat');
  el3d = h('div.ml-3d', { 'aria-label': '3D preview: right drag (or Alt + left) turns the camera, left drag turns the light, the wheel zooms' });
  tabsEl = h('div.ml-tabs');
  el2d = h('div.ml-2d', { 'aria-label': 'The tile: wheel to zoom, drag to move' }, tabsEl);
  overlay = h('div.ml-view', { hidden: true }, top, h('div.ml-area', {}, el3d, h('div.ml-div'), el2d), statEl);
  viewport.append(overlay);
  layersEl = h('div.ml-layers'); propsEl = h('div.ml-props');
  side = h('aside.ml-side', { hidden: true, 'aria-label': 'Material Lab layers and properties' },
    h('section.ml-pane.ml-lpane', {}, h('div.ml-ph', {}, h('span', { text: 'LAYERS' }), h('div.grow'),
      iconBtn('plus', 'Add a layer', (e) => addMenu(e.currentTarget as HTMLElement)),
      iconBtn('duplicate', 'Duplicate the layer (Ctrl+D)', () => duplicate()), iconBtn('trash', 'Delete the layer (Delete)', () => removeSel())), layersEl),
    h('section.ml-pane.ml-ppane', {}, h('div.ml-ph', {}, h('span', { text: 'PROPERTIES' })), propsEl));
  main.insertBefore(side, before);
  wireViews();
  // Library materials dragged from the Assets panel become Material layers
  for (const t of [layersEl, overlay]) {
    t.addEventListener('dragover', (e) => { if (ML.active && e.dataTransfer?.types.includes(ASSET_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    t.addEventListener('drop', (e) => { const id = e.dataTransfer?.getData(ASSET_MIME); if (!ML.active || !id) return; e.preventDefault(); dropAsset(id); });
  }
  window.addEventListener('keydown', onKey, true);
  bus.on('matlab-open', (stack: MatDoc) => openMatLab(JSON.parse(JSON.stringify(stack))));
  renderOverride.fn = draw;
}

function renderTop() {
  const d = ML.doc!;
  const name = h('input.ml-name', { type: 'text', value: d.name, 'aria-label': 'Material name' }) as HTMLInputElement;
  name.addEventListener('change', () => { touch(); d.name = name.value.trim() || 'Material'; changed(); });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  const sizeSel = h('select.sel', { title: 'The size it is built and exported at (it builds a 512 preview while you drag)' }, ...[512, 1024, 2048, 4096].map((n) => h('option', { value: n, text: n >= 1024 ? n / 1024 + 'K' : String(n), selected: d.size === n ? '' : undefined }))) as HTMLSelectElement;
  sizeSel.addEventListener('change', () => { touch(); d.size = +sizeSel.value; changed(); });
  const shapes: { v: Shape; l: string }[] = [{ v: 'cloth', l: 'Cloth' }, { v: 'sphere', l: 'Sphere' }, { v: 'cube', l: 'Cube' }, { v: 'cylinder', l: 'Cylinder' }, { v: 'plane', l: 'Plane' }];
  const shapeSel = h('select.sel', { title: 'Preview shape' }, ...shapes.map((s) => h('option', { value: s.v, text: s.l, selected: ML.shape === s.v ? '' : undefined }))) as HTMLSelectElement;
  shapeSel.addEventListener('change', () => { ML.shape = shapeSel.value as Shape; keepView(); setMaterialMaps(); requestRender(); });
  const tiling = h('select.sel', { title: 'How many times the tile repeats on the preview shape' }, ...[1, 2, 3, 4, 6, 8].map((n) => h('option', { value: n, text: n + '×', selected: ML.tiling === n ? '' : undefined }))) as HTMLSelectElement;
  tiling.addEventListener('change', () => { ML.tiling = +tiling.value; keepView(); setMaterialMaps(); requestRender(); });
  const views = seg([{ v: '3d', l: '3D', title: 'Only the 3D preview' }, { v: 'split', l: 'Both', title: '3D preview and the tile side by side' }, { v: '2d', l: '2D', title: 'Only the tile' }], () => ML.view, (v) => { ML.view = v; keepView(); layoutViews(); requestRender(); });
  top.replaceChildren(
    h('span.ml-brand', { html: icon('sphere', 14) + '<b>Material Lab</b>' }), name, h('span.dim', { text: 'Size' }), sizeSel,
    h('div.grow'), shapeSel, tiling,
    toggleRow('Height', () => ML.disp, (v) => { ML.disp = v; keepView(); setMaterialMaps(); requestRender(); }, 'Push the surface out by the height (displacement)'),
    views,
    btn('Export maps', () => exportMaps(), 'small', 'Save the maps as PNG files'),
    btn('Save to Library', () => saveToLibrary(), 'small primary', 'Keep it as a material in your Library, to use on models (Ctrl+S)'),
    iconBtn('close', 'Leave Material Lab (your material is kept as a draft)', () => exitMatLab()));
  const tabs: { v: typeof ML.ch2d; l: string }[] = [{ v: 'color', l: 'Base colour' }, { v: 'normal', l: 'Normal' }, { v: 'rough', l: 'Roughness' }, { v: 'metal', l: 'Metallic' }, { v: 'height', l: 'Height' }, { v: 'ao', l: 'Occlusion' }];
  tabsEl.replaceChildren(...tabs.map((t) => h('button.ml-tab' + (ML.ch2d === t.v ? '.on' : ''), { type: 'button', text: t.l, onclick: () => { ML.ch2d = t.v; renderTop(); requestRender(); } })),
    h('div.grow'), h('button.ml-tab' + (ML.show3x3 ? '.on' : ''), { type: 'button', text: 'Tiled 3×3', title: 'Show the tile repeated, to check its edges meet', onclick: () => { ML.show3x3 = !ML.show3x3; renderTop(); requestRender(); } }));
  layoutViews();
}
function layoutViews() { overlay.dataset.view = ML.view; window.dispatchEvent(new Event('resize')); requestRender(); }
function updStat(n: number) { statEl.textContent = `${ML.buildMs} ms · ${n >= 1024 ? n / 1024 + 'K' : n}`; }

// ---------------------------------------------------------------- layers list
const LICON: Record<LType, string> = { material: 'sphere', fill: 'fillLayer', transform: 'gzMove', chswitch: 'link', colorize: 'palette', levels: 'levels', hsl: 'palette', variation: 'gen', blur: 'filter', warp: 'filter' };
function sub(L: MLayer) {
  if (L.type === 'fill') return GEN_BY.get(L.p.gen?.id)?.name || 'Fill';
  if (L.type === 'material') return L.p.src === 'lib' ? (library.index?.materials.find((m) => m.id === L.p.libId)?.name || 'Library material') : L.p.src === 'proc' ? (PROC_DEFS.find((d) => d.id === L.p.procId)?.name || 'Procedural') : 'Plain';
  return LTYPE.get(L.type)!.label;
}
let dragUid: number | null = null;
function renderLayers() {
  const d = ML.doc!; const rows: HTMLElement[] = [];
  for (let i = d.layers.length - 1; i >= 0; i--) {
    const L = d.layers[i];
    const eye = h('button.ib' + (L.on ? '' : '.off'), { type: 'button', title: L.on ? 'Hide' : 'Show', html: icon(L.on ? 'eye' : 'eyeOff', 14), onclick: (e: Event) => { e.stopPropagation(); touch(); L.on = !L.on; changed(); renderLayers(); } });
    const row = h('div.ml-row' + (ML.sel === L.uid ? '.on' : '') + (L.on ? '' : '.hid'), { draggable: 'true', 'data-uid': L.uid, onclick: () => { ML.sel = L.uid; renderLayers(); renderProps(); } },
      eye, h('span.ml-ic', { html: icon(LICON[L.type] || 'texset', 16) }),
      h('div.ml-rt', {}, h('div.ml-rn', { text: L.name }), h('div.ml-rs', { text: sub(L) + (L.mask.type !== 'none' ? ' · masked' : '') + (L.opacity < 1 ? ` · ${Math.round(L.opacity * 100)}%` : '') })));
    row.addEventListener('dblclick', () => renameLayer(L, row));
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); ML.sel = L.uid; renderLayers(); renderProps();
      showMenu([{ label: 'Rename', run: () => renameLayer(L, row) }, { label: 'Duplicate', run: duplicate }, { label: L.on ? 'Hide' : 'Show', run: () => { touch(); L.on = !L.on; changed(); renderLayers(); } }, { sep: true }, { label: 'Delete', run: removeSel }], e.clientX, e.clientY); });
    row.addEventListener('dragstart', (e) => { dragUid = L.uid; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', 'ml-layer'); });
    row.addEventListener('dragover', (e) => { if (dragUid == null) return; e.preventDefault(); const r = row.getBoundingClientRect(); row.classList.toggle('drop-above', e.clientY < r.top + r.height / 2); row.classList.toggle('drop-below', e.clientY >= r.top + r.height / 2); });
    row.addEventListener('dragleave', () => row.classList.remove('drop-above', 'drop-below'));
    row.addEventListener('drop', (e) => {
      if (dragUid == null) return; e.preventDefault(); e.stopPropagation(); const above = row.classList.contains('drop-above'); row.classList.remove('drop-above', 'drop-below');
      const from = d.layers.findIndex((x) => x.uid === dragUid); if (from < 0 || dragUid === L.uid) { dragUid = null; return; }
      touch(); const [m] = d.layers.splice(from, 1); let to = d.layers.findIndex((x) => x.uid === L.uid); if (above) to++;   // the list shows the top first
      d.layers.splice(to, 0, m); dragUid = null; changed(); renderLayers();
    });
    row.addEventListener('dragend', () => (dragUid = null));
    rows.push(row);
  }
  layersEl.replaceChildren(...rows, h('div.ml-hint', { text: 'Drag Library materials here from Assets. Right-click a layer for more.' }));
}
function renameLayer(L: MLayer, row: HTMLElement) {
  const inp = h('input.ml-ren', { type: 'text', value: L.name }) as HTMLInputElement; const nm = row.querySelector('.ml-rn')!; nm.replaceWith(inp); inp.focus(); inp.select();
  const done = () => { if (inp.value.trim() && inp.value !== L.name) { touch(); L.name = inp.value.trim(); changed(); } renderLayers(); };
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = L.name; inp.blur(); } });
  inp.addEventListener('blur', done);
}
const selLayer = () => ML.doc?.layers.find((L) => L.uid === ML.sel) || null;
function insert(L: MLayer) {
  const d = ML.doc!; touch(); const i = d.layers.findIndex((x) => x.uid === ML.sel);
  d.layers.splice(i < 0 ? d.layers.length : i + 1, 0, L); ML.sel = L.uid; changed(true);
}
function duplicate() { const L = selLayer(); if (!L) return; const c: MLayer = JSON.parse(JSON.stringify(L)); c.uid = Date.now() % 1e9 + Math.floor(Math.random() * 1000); c.name = L.name + ' copy'; insert(c); }
function removeSel() { const d = ML.doc!; const i = d.layers.findIndex((x) => x.uid === ML.sel); if (i < 0) return; touch(); d.layers.splice(i, 1); ML.sel = d.layers[Math.min(i, d.layers.length - 1)]?.uid ?? null; changed(true); }
function dropAsset(id: string) {
  const m = library.index?.materials.find((x) => x.id === id); if (!m) { toast('Only materials can be dropped here', 'bad'); return; }
  const L = newLayer('material', { name: m.name });
  if ((m as any).stack) { toast('Material Lab materials open with Edit in Material Lab (right-click it)', 'bad'); return; }
  if ((m as any).proc) Object.assign(L.p, { src: 'proc', procId: (m as any).proc, procParams: {} }); else Object.assign(L.p, { src: 'lib', libId: m.id });
  insert(L);
}

// ---------------------------------------------------------------- add menu
function addMenu(anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect();
  const items: MenuItem[] = [
    { head: 'Material' },
    { label: 'Plain material', icon: 'sphere', run: () => insert(newLayer('material', { name: 'Material' })) },
    { label: 'Built-in procedural', icon: 'sphere', sub: () => PROC_DEFS.map((d) => ({ label: d.name, run: () => { const L = newLayer('material', { name: d.name }); Object.assign(L.p, { src: 'proc', procId: d.id, procParams: {} }); insert(L); } })) },
    { label: 'Library material…', icon: 'sphere', run: () => pickLibMaterial((id) => { const m = library.index!.materials.find((x) => x.id === id)!; const L = newLayer('material', { name: m.name }); Object.assign(L.p, { src: 'lib', libId: id }); insert(L); }) },
    { head: 'Generator' },
    { label: 'Fill with a texture generator…', icon: 'fillLayer', run: () => pickGen(null, (id) => { const L = newLayer('fill', { name: GEN_BY.get(id)!.name }); L.p.gen = { id, p: genDefaults(id) }; insert(L); }) },
    { head: 'Filters' },
    ...LTYPES.filter((t) => t.cat === 'Filter').map((t) => ({ label: t.label, icon: LICON[t.type], title: t.desc, run: () => insert(newLayer(t.type)) })),
    { head: 'Wear & weather' },
    ...WEAR.map((w) => ({ label: w.name, title: w.desc, run: () => insert(w.make()) })),
  ];
  showMenu(items, r.left, r.bottom + 2);
}
/** Wear layers: materials with a mask that follows the surface (edges, cavities, low or high spots). */
const WEAR: { name: string; desc: string; make: () => MLayer }[] = [
  { name: 'Edge wear', desc: 'Bare metal on the raised edges', make: () => { const L = newLayer('material', { name: 'Edge wear' }); Object.assign(L.p, { color: '#b9b9b9', rough: 0.3, metal: 1 }); L.ch.height = false; L.mask = { ...noMask(), type: 'edges', lo: 0.05, hi: 0.35, breakup: 0.6, bscale: 12 }; return L; } },
  { name: 'Dirt in cavities', desc: 'Dark grime in the creases and gaps', make: () => { const L = newLayer('material', { name: 'Dirt' }); Object.assign(L.p, { color: '#2e261c', rough: 0.9, metal: 0 }); L.ch.height = false; L.ch.metal = true; L.opacity = 0.85; L.mask = { ...noMask(), type: 'cavity', lo: 0.05, hi: 0.5, breakup: 0.5, bscale: 6 }; return L; } },
  { name: 'Dust on top', desc: 'Light dust where the surface is high', make: () => { const L = newLayer('material', { name: 'Dust' }); Object.assign(L.p, { color: '#b8b0a2', rough: 0.95, metal: 0 }); L.ch.height = false; L.opacity = 0.6; L.mask = { ...noMask(), type: 'height', lo: 0.5, hi: 0.9, breakup: 0.7, bscale: 8 }; return L; } },
  { name: 'Rust patches', desc: 'Rust in blotches and creases', make: () => { const L = newLayer('fill', { name: 'Rust' }); L.p.gen = { id: 'grunge', p: genDefaults('grunge') }; Object.assign(L.p, { colA: '#3b1d0e', colB: '#9a4a1c', roughA: 0.95, roughB: 0.8, hA: 0.5, hB: 0.53 }); L.ch.metal = true; L.p.metalA = 0; L.p.metalB = 0; L.mask = { ...noMask(), type: 'gen', gen: { id: 'stain', p: genDefaults('stain') }, lo: 0.3, hi: 0.6, breakup: 0.4, bscale: 10 }; return L; } },
  { name: 'Puddles', desc: 'Water filling the low spots', make: () => { const L = newLayer('material', { name: 'Puddles' }); Object.assign(L.p, { color: '#1c1c1c', rough: 0.04, metal: 0, height: 0.3 }); L.blend = 5; L.ch.color = true; L.mask = { ...noMask(), type: 'height', lo: 0.1, hi: 0.4, invert: true, breakup: 0.3, bscale: 4 }; return L; } },
  { name: 'Moss', desc: 'Moss in the low, sheltered spots', make: () => { const L = newLayer('fill', { name: 'Moss' }); L.p.gen = { id: 'fractal', p: { ...genDefaults('fractal'), scale: 24 } }; Object.assign(L.p, { colA: '#26331a', colB: '#5f7a2c', roughA: 0.95, roughB: 0.85, hA: 0.5, hB: 0.62 }); L.mask = { ...noMask(), type: 'cavity', lo: 0.0, hi: 0.4, breakup: 0.6, bscale: 7 }; return L; } },
];

// pictures of generators (grey tiles) for the pickers
const genPics = new Map<string, string>(); let picRT: RT | null = null;
const copyGrey = passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(clamp(texture2D(uA, vUv).rgb, 0.0, 1.0), 1.0); }`, { uA: { value: null } });
function genPic(id: string, p?: Record<string, any>): string {
  const k = id + (p ? JSON.stringify(p) : ''); const c = genPics.get(k); if (c) return c;
  const def: ProcDef = { id: 'genpic', name: '', group: '', desc: '', params: [], build: (_q, g: Graph) => { const v = buildGen(g, { id, p: p || genDefaults(id) }); return { color: v, rough: v, height: v, metal: v, normal: v, ao: v }; } };
  const maps = evaluate(def, {}, 96); if (!picRT) picRT = makeRT(96, 96);
  copyGrey.uniforms.uA.value = maps.color.texture; pass(copyGrey, picRT); copyGrey.uniforms.uA.value = null; disposeMaps(maps);
  const url = pixelsToCanvas(readRT(picRT, 96, 96), 96, 96).toDataURL(); genPics.set(k, url); return url;
}
function pickerPanel(title: string, anchor: HTMLElement | null, cards: { id: string; name: string; img: () => string | null; cat?: string; title?: string }[], pick: (id: string) => void) {
  document.querySelector('.ml-picker')?.remove();
  const close = () => { pane.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); };
  const search = h('input.ml-search', { type: 'search', placeholder: 'Search', 'aria-label': 'Search' }) as HTMLInputElement;
  const grid = h('div.ml-grid');
  const fill = () => {
    const q = search.value.trim().toLowerCase(); const groups = new Map<string, typeof cards>();
    for (const c of cards) if (!q || c.name.toLowerCase().includes(q)) { const g = c.cat || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(c); }
    const kids: HTMLElement[] = [];
    for (const [g, cs] of groups) {
      if (g) kids.push(h('div.ml-gh', { text: g }));
      kids.push(h('div.ml-gg', {}, ...cs.map((c) => { const im = c.img(); return h('button.ml-card', { type: 'button', title: c.title || c.name, onclick: () => { close(); pick(c.id); } }, im ? h('img', { src: im, alt: '', loading: 'lazy' }) : h('span.ml-noimg'), h('span', { text: c.name })); })));
    }
    grid.replaceChildren(...kids);
  };
  search.addEventListener('input', fill); search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') (grid.querySelector('.ml-card') as HTMLElement | null)?.click(); });
  const pane = h('div.ml-picker', { role: 'dialog', 'aria-label': title }, h('div.ml-pk-head', {}, h('b', { text: title }), search, iconBtn('close', 'Close', close)), grid);
  document.body.append(pane);
  const r = (anchor || side).getBoundingClientRect();
  pane.style.top = Math.max(8, Math.min(innerHeight - 520, r.top)) + 'px'; pane.style.left = Math.max(8, r.left - 470) + 'px';
  const away = (e: Event) => { if (!pane.contains(e.target as Node)) close(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc, true); }, 0);
  fill(); search.focus();
}
function pickGen(anchor: HTMLElement | null, pick: (id: string) => void) {
  pickerPanel('Texture generators', anchor, GENS.map((g) => ({ id: g.id, name: g.name, cat: g.cat, title: g.desc, img: () => genPic(g.id) })), pick);
}
function pickLibMaterial(pick: (id: string) => void, anchor: HTMLElement | null = null) {
  const ms = (library.index?.materials || []).filter((m) => !(m as any).proc);
  if (!ms.length) { toast('No image materials in the Library yet (Assets › + adds some)', 'bad'); return; }
  pickerPanel('Library materials', anchor, ms.map((m) => ({ id: m.id, name: m.name, cat: (m as any).group || 'Materials', img: () => matThumb(m) })), pick);
}

// ---------------------------------------------------------------- properties
function controls(ps: PSpec[], obj: Record<string, any>, after?: () => void, structural = false): HTMLElement[] {
  const out: HTMLElement[] = []; let group = '';
  for (const s of ps) {
    if (s.show && !s.show(obj)) continue;
    if (s.group && s.group !== group) { group = s.group; out.push(h('div.ml-sub', { text: s.group })); }
    const get = () => obj[s.k] ?? s.def;
    const set = (v: any) => { touch(); obj[s.k] = v; changed(); after?.(); if (structural || ps.some((x) => x.show)) renderPropsSoon(); };
    if (s.kind === 'num' || s.kind === 'int' || s.kind === 'angle') out.push(slider({ label: s.label, min: s.min ?? 0, max: s.max ?? 1, step: s.step ?? (s.kind === 'int' ? 1 : 0.001), def: s.def, title: s.title, get, set: (v: number) => set(s.kind === 'int' ? Math.round(v) : v), fmt: s.kind === 'angle' ? (v: number) => v.toFixed(1) + '°' : undefined }));
    else if (s.kind === 'color') out.push(colorRow(s.label, get, set, { def: s.def, title: s.title }));
    else if (s.kind === 'bool') out.push(toggleRow(s.label, () => !!get(), set, s.title));
    else if (s.kind === 'select') out.push(selectRow(s.label, s.opts!, () => get(), (v) => set(typeof s.def === 'number' ? +v : v), s.title));
    else if (s.kind === 'stops') out.push(stopsEditor(obj, s.k));
  }
  return out;
}
function stopsEditor(obj: Record<string, any>, k: string): HTMLElement {
  const stops: [number, string][] = obj[k] || (obj[k] = [[0, '#000000'], [1, '#ffffff']]);
  const bar = h('div.ml-grad'); const paint = () => { const s = stops.slice().sort((a, b) => a[0] - b[0]); bar.style.background = `linear-gradient(90deg, ${s.map(([t, c]) => `${c} ${t * 100}%`).join(', ')})`; }; paint();
  const box = h('div.ml-stops', {}, bar);
  stops.forEach((sp, i) => box.append(h('div.ml-stop', {}, colorRow('', () => sp[1], (v) => { touch(); sp[1] = v; paint(); changed(); }),
    slider({ label: 'At', min: 0, max: 1, step: 0.001, get: () => sp[0], set: (v: number) => { touch(); sp[0] = v; paint(); changed(); } }),
    stops.length > 2 ? iconBtn('close', 'Remove this colour', () => { touch(); stops.splice(i, 1); changed(); renderProps(); }) : h('span'))));
  if (stops.length < 6) box.append(btn('+ Colour', () => { touch(); const s = stops.slice().sort((a, b) => a[0] - b[0]); stops.push([(s[0][0] + s[s.length - 1][0]) / 2, '#808080']); changed(); renderProps(); }, 'small ghost'));
  return box;
}
function genBlock(ref: { id: string; p: Record<string, any> }, label: string): HTMLElement[] {
  const g = GEN_BY.get(ref.id) || GENS[0];
  const pick = h('button.ml-genpick', { type: 'button', title: 'Choose another generator', onclick: (e: Event) => pickGen(e.currentTarget as HTMLElement, (id) => { touch(); ref.id = id; ref.p = genDefaults(id); changed(); renderProps(); }) },
    h('img', { src: genPic(g.id), alt: '' }), h('span', {}, h('b', { text: g.name }), h('small', { text: g.desc })), h('span.ml-chev', { html: icon('chevronDown', 12) }));
  return [h('div.ml-sub', { text: label }), pick, ...controls(g.params, ref.p, () => { /* picture of the settings */ }, false)];
}
let propsT = 0; const renderPropsSoon = () => { clearTimeout(propsT); propsT = window.setTimeout(renderProps, 0); };
function renderProps() {
  const d = ML.doc!; const L = selLayer(); const kids: HTMLElement[] = [];
  if (L) {
    const def = LTYPE.get(L.type)!;
    kids.push(h('div.ml-ptitle', {}, h('span', { html: icon(LICON[L.type], 16) }), h('b', { text: L.name }), h('span.dim', { text: def.label })), note(def.desc, 'dim'));
    // what it is
    if (L.type === 'fill') kids.push(...genBlock(L.p.gen, 'Generator'));
    if (L.type === 'material' && L.p.src === 'lib') {
      const m = library.index?.materials.find((x) => x.id === L.p.libId);
      kids.push(h('button.ml-genpick', { type: 'button', onclick: (e: Event) => pickLibMaterial((id) => { touch(); L.p.libId = id; changed(); renderProps(); renderLayers(); }, e.currentTarget as HTMLElement) },
        m ? h('img', { src: matThumb(m) || '', alt: '' }) : h('span.ml-noimg'), h('span', {}, h('b', { text: m?.name || 'Choose a material…' }), h('small', { text: 'Library material' })), h('span.ml-chev', { html: icon('chevronDown', 12) })));
    }
    const ps = def.params.filter((s) => !(L.type === 'fill' && s.group === 'Values' && !valueShown(L, s.k)));
    kids.push(...controls(ps, L.p, undefined, L.type === 'material'));
    if (L.type === 'material' && L.p.src === 'proc') {
      const opts = PROC_DEFS.map((x) => ({ v: x.id, l: x.name }));
      kids.push(selectRow('Material', opts, () => L.p.procId || PROC_DEFS[0].id, (v) => { touch(); L.p.procId = v; L.p.procParams = {}; changed(); renderProps(); renderLayers(); }));
      const pd = PROC_DEFS.find((x) => x.id === (L.p.procId || PROC_DEFS[0].id));
      if (pd) {
        const pp = L.p.procParams || (L.p.procParams = {});
        const specs: PSpec[] = pd.params.map((q) => ({ k: q.id, label: q.label, kind: q.type === 'color' ? 'color' : q.type === 'bool' ? 'bool' : q.type === 'int' ? 'int' : 'num', def: q.def, min: q.min, max: q.max, step: q.step, title: q.title }));
        kids.push(h('div.ml-sub', { text: 'Material settings' }), ...controls(specs, new Proxy(pp, { get: (t, k: string) => t[k] ?? procDefaults(pd)[k], set: (t, k: string, v) => { t[k] = v; return true; } })));
      }
    }
    // channels
    if (def.channels) kids.push(h('div.ml-sub', { text: 'Channels' }), h('div.ml-chips', {}, ...CHS.map((c) => h('button.ml-chip' + (L.ch[c] ? '.on' : ''), { type: 'button', text: CH_LABEL[c], 'aria-pressed': String(L.ch[c]), onclick: () => { touch(); L.ch[c] = !L.ch[c]; changed(); renderProps(); } }))));
    // blending
    kids.push(h('div.ml-sub', { text: 'Blending' }), selectRow('Blend mode', BLENDS, () => L.blend, (v) => { touch(); L.blend = +v; changed(); renderLayers(); }),
      slider({ label: 'Opacity', min: 0, max: 1, step: 0.001, def: 1, get: () => L.opacity, set: (v: number) => { touch(); L.opacity = v; changed(); }, fmt: (v: number) => Math.round(v * 100) + '' }));
    // mask
    const mk = L.mask; const mtypes = [{ v: 'none', l: 'No mask' }, { v: 'gen', l: 'Generator' }, { v: 'height', l: 'Height (high spots)' }, { v: 'edges', l: 'Edges' }, { v: 'cavity', l: 'Cavities' }, { v: 'channel', l: 'A channel' }];
    kids.push(h('div.ml-sub', { text: 'Mask' }), selectRow('Mask', mtypes, () => mk.type, (v) => { touch(); mk.type = v; if (v === 'gen' && !mk.gen) mk.gen = { id: 'clouds', p: genDefaults('clouds') }; changed(); renderProps(); renderLayers(); }, 'Where the layer shows: everywhere, or only where the mask is white'));
    if (mk.type !== 'none') {
      if (mk.type === 'gen') kids.push(...genBlock(mk.gen!, 'Mask generator'));
      if (mk.type === 'channel') kids.push(selectRow('Channel', CHS.map((c) => ({ v: c, l: CH_LABEL[c] })), () => mk.ch || 'height', (v) => { touch(); mk.ch = v; changed(); }));
      kids.push(slider({ label: 'Range from', min: 0, max: 1, step: 0.001, def: 0, get: () => mk.lo, set: (v: number) => { touch(); mk.lo = v; changed(); } }),
        slider({ label: 'Range to', min: 0, max: 1, step: 0.001, def: 1, get: () => mk.hi, set: (v: number) => { touch(); mk.hi = v; changed(); } }),
        toggleRow('Invert mask', () => mk.invert, (v) => { touch(); mk.invert = v; changed(); }, mk.type === 'height' ? 'On: the low spots instead' : ''),
        slider({ label: 'Breakup', min: 0, max: 1, step: 0.001, def: 0, get: () => mk.breakup, set: (v: number) => { touch(); mk.breakup = v; changed(); }, title: 'Roughens the mask’s edges with a noise' }),
        slider({ label: 'Breakup scale', min: 1, max: 64, step: 1, def: 6, get: () => mk.bscale, set: (v: number) => { touch(); mk.bscale = Math.round(v); changed(); } }));
    }
  } else kids.push(note('Select a layer, or add one with +.', 'dim'));
  // the material as a whole
  kids.push(h('div.ml-sub.ml-top-sep', { text: 'Material' }),
    slider({ label: 'Random seed', min: 0, max: 999, step: 1, def: 0, get: () => d.seed, set: (v: number) => { touch(); d.seed = Math.round(v); changed(); } }),
    slider({ label: 'Normal strength', min: 0, max: 8, step: 0.01, def: 1, get: () => d.relief, set: (v: number) => { touch(); d.relief = v; changed(); }, title: 'How strongly the height shows as surface detail' }),
    slider({ label: 'Occlusion strength', min: 0, max: 4, step: 0.01, def: 1, get: () => d.aoStr, set: (v: number) => { touch(); d.aoStr = v; changed(); } }));
  propsEl.replaceChildren(...kids);
}
function valueShown(L: MLayer, k: string) {
  const c: Ch | null = k.startsWith('col') ? 'color' : k.startsWith('rough') ? 'rough' : k.startsWith('metal') ? 'metal' : k.startsWith('ao') ? 'ao' : k.startsWith('h') ? 'height' : null;
  if (!c || !L.ch[c]) return false;
  return L.p.use === 'mask' ? k.endsWith('B') : true;
}

/** Something changed in the material: rebuild (and redraw the panels if the layer list changed). */
function changed(structural = false) {
  rebuild(); saveDraft();
  if (structural) { renderTop(); renderLayers(); renderProps(); }
  else { const row = layersEl.querySelector(`.ml-row[data-uid="${ML.sel}"]`); const L = selLayer(); if (row && L) { row.querySelector('.ml-rn')!.textContent = L.name; row.querySelector('.ml-rs')!.textContent = sub(L) + (L.mask.type !== 'none' ? ' · masked' : '') + (L.opacity < 1 ? ` · ${Math.round(L.opacity * 100)}%` : ''); } }
}

// ---------------------------------------------------------------- views: orbit, light, 2D pan / zoom
function wireViews() {
  el3d.addEventListener('pointerdown', (e) => {
    e.preventDefault(); el3d.setPointerCapture(e.pointerId);
    // like the 3D view: right drag (or Alt + left) turns the camera; left drag (or Shift + right) turns the light
    const light = e.button === 2 ? e.shiftKey : !e.altKey; const x0 = e.clientX, y0 = e.clientY; const c0 = { ...ML.cam }, l0 = ML.light;
    const mv = (ev: PointerEvent) => { const dx = (ev.clientX - x0) / 200, dy = (ev.clientY - y0) / 200; if (light) ML.light = l0 + dx * 2; else { ML.cam.th = c0.th - dx * 1.6; ML.cam.ph = Math.max(0.15, Math.min(Math.PI - 0.15, c0.ph - dy * 1.6)); } requestRender(); };
    const up = () => { el3d.removeEventListener('pointermove', mv); el3d.removeEventListener('pointerup', up); };
    el3d.addEventListener('pointermove', mv); el3d.addEventListener('pointerup', up);
  });
  el3d.addEventListener('contextmenu', (e) => e.preventDefault());
  el3d.addEventListener('wheel', (e) => { e.preventDefault(); ML.cam.dist = Math.max(1.4, Math.min(9, ML.cam.dist * Math.exp(e.deltaY * 0.001))); requestRender(); }, { passive: false });
  el2d.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('.ml-tabs')) return;
    e.preventDefault(); el2d.setPointerCapture(e.pointerId); const x0 = e.clientX, y0 = e.clientY, p0 = { ...ML.pan }; const r = el2d.getBoundingClientRect(); const k = (2 * 0.86 / ML.z2d) / r.height;
    const mv = (ev: PointerEvent) => { ML.pan.x = p0.x + (ev.clientX - x0) * k; ML.pan.y = p0.y - (ev.clientY - y0) * k; requestRender(); };
    const up = () => { el2d.removeEventListener('pointermove', mv); el2d.removeEventListener('pointerup', up); };
    el2d.addEventListener('pointermove', mv); el2d.addEventListener('pointerup', up);
  });
  el2d.addEventListener('wheel', (e) => { e.preventDefault(); ML.z2d = Math.max(0.2, Math.min(16, ML.z2d * Math.exp(-e.deltaY * 0.0015))); requestRender(); }, { passive: false });
  el2d.addEventListener('dblclick', () => { ML.z2d = 1; ML.pan = { x: 0, y: 0 }; requestRender(); });
}
function onKey(e: KeyboardEvent) {
  if (!ML.active) return;
  const t = e.target as HTMLElement; const typing = t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable);
  if (document.querySelector('.modal-back')) return;
  const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey; let done = true;
  if (mod && k === 'z' && !e.shiftKey) undo();
  else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
  else if (mod && k === 's') void saveToLibrary();
  else if (mod && k === 'd' && !typing) duplicate();
  else if ((k === 'delete' || k === 'backspace') && !typing) removeSel();
  else if (typing) done = false;
  else if (!mod && !e.altKey && k.length === 1) done = true;    // the painting tools' letters do nothing here
  else done = false;
  if (done) { e.preventDefault(); e.stopPropagation(); }
}

// ---------------------------------------------------------------- open, leave, save, export
/** Open Material Lab with a material (a new one, a template, a saved one, or the last draft). */
export async function openMatLab(doc?: MatDoc | null, savedName: string | null = null) {
  // one workspace at a time: a project open in Texture Painting is closed first (asking to save it)
  if (M.model) { if (!(await confirmDiscard())) return; closeProject(); }
  const draft = doc ? null : loadDraft();
  ML.doc = doc || draft?.doc || newDoc(); ML.savedName = doc ? savedName : draft?.saved ?? null;
  undoS.length = 0; redoS.length = 0;
  ML.sel = ML.doc.layers[ML.doc.layers.length - 1]?.uid ?? null;
  ML.active = true; document.body.classList.add('ml-on'); overlay.hidden = false; side.hidden = false;
  document.querySelector('.ss-back')?.remove();
  renderTop(); renderLayers(); renderProps(); saveDraft(); rebuild();
  window.dispatchEvent(new Event('resize')); requestRender();
}
export function exitMatLab() {
  ML.active = false; document.body.classList.remove('ml-on'); overlay.hidden = true; side.hidden = true;
  document.querySelector('.ml-picker')?.remove();
  unloadGpu();
  window.dispatchEvent(new Event('resize')); bus.emit('project'); requestRender();
}
/** Free everything Material Lab holds on the GPU (its tiles, preview scene, pictures), when leaving it. */
function unloadGpu() {
  clearTimeout(buildT); clearTimeout(fullT);
  if (ML.maps) { disposeMaps(ML.maps); ML.maps = null; }
  if (scene) {
    scene.environment?.dispose(); mat.dispose(); quadMat.dispose(); quad.geometry.dispose();
    for (const g of geos.values()) g.dispose(); geos.clear();
    scene = null;
  }
  picRT?.dispose(); picRT = null; trimPool();
}
// opening or starting a project leaves Material Lab
bus.on('model', (md: any) => { if (md && ML.active) exitMatLab(); });
async function saveToLibrary() {
  const d = ML.doc; if (!d) return;
  const name = d.name.trim() || 'Material';
  try {
    await api.saveSmart(name, { kind: 'smart-material', version: 1, name, description: 'Made in Material Lab', materialStack: true, stack: d, layers: [] });
    ML.savedName = name; saveDraft();
    toast(`Saved “${name}” to your Library: it is with the materials (Custom)`, 'ok');
    await loadLibrary(true);
  } catch (err: any) { toast('Could not save: ' + err.message, 'bad'); }
}
const toBytes = passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(clamp(texture2D(uA, vUv).rgb, 0.0, 1.0), 1.0); }`, { uA: { value: null } });
async function exportMaps() {
  const d = ML.doc; if (!d) return;
  toast('Building the maps at ' + d.size + '…', 'ok');
  await new Promise((r) => setTimeout(r, 30));
  const n = d.size; const maps = evaluate(tmpDef(d), { seed: d.seed }, n); const out = makeRT(n, n);
  const names: [keyof ProcMaps, string][] = [['color', 'BaseColor'], ['normal', 'Normal'], ['rough', 'Roughness'], ['metal', 'Metallic'], ['height', 'Height'], ['ao', 'AO']];
  const base = (d.name || 'Material').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Material';
  const files: { name: string; data: Blob }[] = [];
  try {
    for (const [k, suf] of names) {
      toBytes.uniforms.uA.value = maps[k].texture; pass(toBytes, out); toBytes.uniforms.uA.value = null;
      const blob: Blob | null = await new Promise((r) => pixelsToCanvas(readRT(out, n, n), n, n).toBlob(r, 'image/png'));
      if (blob) files.push({ name: `${base}_${suf}.png`, data: blob });
    }
  } finally { disposeMaps(maps); out.dispose(); trimPool(); }
  // asks where to save (starting in the Exports folder, or the last folder used), then offers to open it
  await deliver(base, files, base + '.zip');
}

/** A small picture of a material (its base colour tile), for the start screen's templates. */
const tplPics = new Map<string, string>();
export function materialPicture(doc: MatDoc, n = 128): string {
  const k = JSON.stringify(doc.layers); const c = tplPics.get(k); if (c) return c;
  const maps = evaluate(tmpDef(doc), { seed: doc.seed }, n); const out = makeRT(n, n);
  toBytes.uniforms.uA.value = maps.color.texture; pass(toBytes, out); toBytes.uniforms.uA.value = null;
  const url = pixelsToCanvas(readRT(out, n, n), n, n).toDataURL(); disposeMaps(maps); out.dispose(); tplPics.set(k, url); return url;
}
export { newDoc, defaultsOf };
