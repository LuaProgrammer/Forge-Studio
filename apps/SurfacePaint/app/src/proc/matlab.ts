// Material Lab: making tiling materials from layers, like Substance Sampler. It takes over the viewport (a 3D preview
// on the left, the tile itself on the right with a tab per channel) and puts its Layers and Properties on the right;
// the Assets panel stays on the left, so Library materials can be dragged in as layers.
//
// The stack (stack.ts) builds on the GPU: a quick 512 version while you drag, the full size when you let go. Save
// to Library makes it a material for model texturing; Export maps writes the PNG files.
import { DRAWING_ACCEPT, drawingShapes } from '../decals/drawing';
import { openSvgEditor, SVG_EDITABLE, svgOf } from './svgedit';
import { codeWindow } from '../ui/codewin';
import { parseSvg } from './svgdoc';
import { createSplineEditor, pointsEditor, EDITABLE, strokeInto } from './spline2d';
import { createXformGizmo, quickRow, quickOps } from './xform2d';
import * as THREE from 'three';
import { LightRig, studioEnv, loadEnv, cachedEnv, applyTone, LIGHT_DEFAULTS, type EnvInfo } from '../gl/lighting';
import { S, type Bg2D } from '../core/state';
import { bgSwatches } from '../ui/bg2d';
import { previewGeometry, previewTiling, ensurePreviewModel, previewModelsOnly, sameModel } from '../library/previewmodels';
import { h, bus, esc } from '../util';
import { icon } from '../ui/icons';
import { toast } from '../ui/toast';
import { gradientEditor } from '../ui/gradient';
import { askText } from '../ui/commands';
import { panelSearch, filterFlat } from '../ui/panelsearch';
import { slider, colorRow, selectRow, toggleRow, textRow, seg, showMenu, btn, iconBtn, note, tips, keyRows, modal, refreshWidgets } from '../ui/widgets';
import { renderer, makeRT, readRT, pixelsToCanvas, pass, RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';
import { requestRender } from '../core/core';
import { api } from '../io/api';
import { library, loadLibrary, matThumb } from '../io/library';
import { openPicker } from '../library/assetpicker';
import { assetMeta, setAssetMeta } from '../library/shelf';
import { ASSET_MIME } from '../layers/layerspanel';
import { renderOverride, makeBrushRing, placeBrushRing } from '../viewport/viewport';
import { setGizmoDriver } from '../viewport/axisgizmo';
import * as GRAPH from './graph';
import { pickSource, newGraph, newNode, NODE_BY, nodeTitle, setMaterialChoices, outOn, outFile, graphAt, insOf, subIns, subOuts, type GraphDoc, type GNode } from './graph';
import { SIM_GRAPHS } from './simgraphs';
import { thumbKey, thumbUrl } from '../library/thumbcache';
import { compileFormula, FORMULA_DEF, FORMULA_HELP, FORMULA_PRESETS } from './formula';
import { createGraphView } from './graphui';
import { createNodeLibrary } from './nodelib';
import { setDockApp } from '../ui/dock';
import { compileGraph, outKind } from './graph';
import { procToGraph } from './proc2graph';
import { type Nav2D, pxPerUnit, toUV, applyCam, zoomAt, panBy, rotStart, rotMove, frameNav, snapLine, drawLine } from '../viewport/nav2d';
import { trimTileFx } from '../gl/tilefx';
import { evaluate, disposeMaps, decodeSrgbMap, trimPool, nodeCache, PROC_DEFS, procDefaults, type ProcMaps, type ProcDef, Graph, curveAt, CURVE_DEF, type CurvePt, type CurveSet } from './engine';
import { GENS, GEN_BY, genDefaults, LTYPES, LTYPE, BLENDS, CHS, CH_LABEL, newLayer, newDoc, buildStack, extraMaps, buildGen, defaultsOf, noMask, stackUrls,
  REF_OUTS, brokenRefs, usersOf, instanceBase, type MatDoc, type Exposed, resolveExposed, exposedLabel, type MLayer, type LType, type PSpec, type Ch, type LayerRef, type RefOut } from './stack';
import { TEMPLATES } from './mltemplates';
import { M } from '../core/model';
import { deliver } from '../io/export';
import { closeProject } from '../io/meshio';
import { confirmDiscard } from '../ui/dialogs';
import { setMaterialOpener, openProjectBlob } from '../io/project';
import { pathKey } from '../io/recents';
import { packMaterial, unpackMaterial } from './matfile';
import type JSZip from 'jszip';
import { splitter } from '../ui/splitter';
import { busy } from '../ui/progress';
export { TEMPLATES };

type View = 'split' | '3d' | '2d';
/** A built-in shape, or a preview model ('custom:…' / 'sample:…', like the Library's thumbnails). */
type Shape = string;
const BUILTIN = ['cloth', 'sphere', 'cube', 'cylinder', 'plane'];
const ML = {
  active: false, doc: null as MatDoc | null, sel: null as number | null, maps: null as ProcMaps | null,
  view: 'split' as View, shape: 'cloth' as Shape, tiling: 2, ch2d: 'color' as 'color' | 'normal' | 'rough' | 'metal' | 'height' | 'ao' | 'emissive' | 'opacity', show3x3: false,
  disp: true, buildMs: 0, savedName: null as string | null,
  env: 'room', envBg: false, compare: false, split: 0.5, solo: false, maskView: false, erase: false, mapsB: null as ProcMaps | null,
  cam: { th: 0.6, ph: 1.2, dist: 5.4 }, light: 0.8, swap: false,
  /** the tile view: center, zoom and turn, like Texture Painting's 2D view (shared navigation, viewport/nav2d) */
  nav: { cx: 0.5, cy: 0.5, zoom: 0, rot: 0 } as Nav2D,
  /** the Graph layer whose graph is open in the editor (in place of the tile), and the node selected in it */
  /** Bumped when another document opens (graph views are kept per document and graph, not per object: undo swaps the object). */
  docN: 0,
  graphOf: null as number | null, gsel: null as number | null,
  /** the sub-graph being edited: the Sub-graph node ids from the layer's graph down (empty: the graph itself) */
  gpath: [] as number[],
  /** the node whose settings are in Properties (a double-click; the selected one, gsel, shows in the 2D view) */
  gedit: null as number | null, nodeMaps: null as ProcMaps | null, nodeGrey: false,
  /** The material file it was opened from or saved to (null: never saved as a file), and unsaved changes. */
  file: null as string | null, dirty: false,
};
try { const v = JSON.parse(localStorage.getItem('sp.matlab.view') || '{}'); Object.assign(ML, { swap: !!v.swap, view: v.view || ML.view, shape: v.shape || ML.shape, tiling: v.tiling || ML.tiling, disp: v.disp ?? ML.disp, env: v.env || 'room', envBg: !!v.envBg }); } catch { /* */ }
const keepView = () => { try { localStorage.setItem('sp.matlab.view', JSON.stringify({ view: ML.view, swap: ML.swap, shape: ML.shape, tiling: ML.tiling, disp: ML.disp, env: ML.env, envBg: ML.envBg })); } catch { /* */ } };
export const matLabActive = () => ML.active;
export const matLabState = () => ML;

// ---------------------------------------------------------------- undo
const undoS: string[] = [], redoS: string[] = []; let undoOpen = 0;
function touch() {
  if (!ML.doc) return;
  if (!undoOpen) { undoS.push(JSON.stringify(ML.doc)); if (undoS.length > 100) undoS.shift(); redoS.length = 0; }
  clearTimeout(undoOpen); undoOpen = window.setTimeout(() => (undoOpen = 0), 600);
}
function undo() { if (!undoS.length || !ML.doc) return; redoS.push(JSON.stringify(ML.doc)); ML.doc = JSON.parse(undoS.pop()!); keepSel(); keepNode(); changed(true); }
function redo() { if (!redoS.length || !ML.doc) return; undoS.push(JSON.stringify(ML.doc)); ML.doc = JSON.parse(redoS.pop()!); keepSel(); keepNode(); changed(true); }
/** After undo: the selected node may be gone. */
/** The graph being edited: the layer's, or the sub-graph gone into (ML.gpath). */
function curGraph(): GraphDoc | null {
  const root = graphLayer()?.p.graph as GraphDoc | undefined; if (!root) return null;
  const at = graphAt(root, ML.gpath); if (at) return at.doc;
  ML.gpath = []; return root;   // the way down is gone (undo, a deleted node)
}
function enterSub(id: number) { const G = curGraph(); const n = G?.nodes.find((x) => x.id === id); if (!n || n.type !== 'sub' || !n.p.graph) return; ML.gpath = [...ML.gpath, id]; ML.gsel = null; ML.gedit = null; dropNodeMaps(); renderProps(); renderTop(); gview.render(); requestAnimationFrame(() => gview.frame()); }
function leaveSub(depth: number) { if (depth >= ML.gpath.length) return; const back = ML.gpath[depth]; ML.gpath = ML.gpath.slice(0, depth); ML.gsel = null; ML.gedit = null; dropNodeMaps(); renderProps(); renderTop(); gview.render(); gview.select([back]); }
function keepNode() { const has = (id: number | null) => id != null && !!curGraph()?.nodes.some((n: GNode) => n.id === id); if (!has(ML.gsel)) ML.gsel = null; if (!has(ML.gedit)) ML.gedit = null; }
function keepSel() { if (ML.doc && !ML.doc.layers.some((L) => L.uid === ML.sel)) ML.sel = ML.doc.layers[ML.doc.layers.length - 1]?.uid ?? null; }

// ---------------------------------------------------------------- building
let buildT = 0, fullT = 0; const PREV = 512;
const tmpDef = (doc: MatDoc, o: Parameters<typeof buildStack>[2] = {}): ProcDef => ({ id: 'mlab', name: doc.name, group: '', desc: '', params: [], build: (_p, g) => buildStack(doc, g, o) });
const selIndex = () => ML.doc ? ML.doc.layers.findIndex((L) => L.uid === ML.sel) : -1;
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
    const i = selIndex();
    const maps = evaluate(tmpDef(d, { upTo: ML.solo && i >= 0 ? i : undefined, maskOf: ML.maskView && i >= 0 ? i : undefined }), { seed: d.seed }, n);
    const old = ML.maps; ML.maps = maps; if (old) disposeMaps(old);
    // the Emission / Opacity tabs come and go with the maps
    const xk = (m: ProcMaps | null) => (m?.emissive ? 'e' : '') + (m?.opacity ? 'o' : '');
    if (xk(old) !== xk(maps)) { if ((ML.ch2d === 'emissive' || ML.ch2d === 'opacity') && !maps[ML.ch2d]) ML.ch2d = 'color'; queueMicrotask(() => renderTop()); }
    // compare: the same without the selected layer, beside it in the tile view (built small)
    if (ML.compare && i >= 0) { const b = evaluate(tmpDef(d, { skip: i, upTo: ML.solo ? i : undefined }), { seed: d.seed }, Math.min(n, PREV)); if (ML.mapsB) disposeMaps(ML.mapsB); ML.mapsB = b; }
    else if (ML.mapsB) { disposeMaps(ML.mapsB); ML.mapsB = null; }
    ML.buildMs = Math.round(performance.now() - t0); setMaterialMaps(); updStat(n); if (ML.graphOf != null) gview.refreshPics();   // pictures that were still loading
  } catch (e) { console.error('Material Lab', e); }
  requestRender();
}
bus.on('tex-loaded', () => { if (ML.active && ML.doc && stackUrls(ML.doc).length) rebuild(); });
// ---- Material Lab and Material Graph are separate workspaces: each has its own material, file, unsaved changes,
// undo and draft. Opening one never asks about the other; the other's material waits, as it was, until you go back.
export type Kind = 'stack' | 'graph';
const kindOf = (d: MatDoc): Kind => (d.graph ? 'graph' : 'stack');
export const KIND_NAME: Record<Kind, string> = { stack: 'Material Lab', graph: 'Material Graph' };
const DRAFTS: Record<Kind, string> = { stack: 'sp.matlab.draft', graph: 'sp.matgraph.draft' };
type Draft = { doc: MatDoc; saved: string | null; file?: string | null; dirty?: boolean };
function saveDraft() { try { if (ML.doc) localStorage.setItem(DRAFTS[kindOf(ML.doc)], JSON.stringify({ doc: ML.doc, saved: ML.savedName, file: ML.file, dirty: ML.dirty })); } catch { /* */ } }
export function hasDraft(k: Kind = 'stack') { return !!loadDraft(k); }
function loadDraft(k: Kind): Draft | null {
  try {
    const v = JSON.parse(localStorage.getItem(DRAFTS[k]) || 'null'); if (v?.doc?.layers && kindOf(v.doc) === k) return v;
    // from before the two had their own drafts: Material Lab's draft may hold a graph
    if (k === 'graph') { const o = JSON.parse(localStorage.getItem(DRAFTS.stack) || 'null'); if (o?.doc?.layers && kindOf(o.doc) === 'graph') return o; }
    return null;
  } catch { return null; }
}
/** The other workspace's material while this one is open (kept in memory with its undo). */
interface Parked { doc: MatDoc; savedName: string | null; file: string | null; dirty: boolean; undo: string[]; redo: string[]; sel: number | null }
const parked: Partial<Record<Kind, Parked>> = {};
function park() {
  const d = ML.doc; if (!d) return; saveDraft();
  parked[kindOf(d)] = { doc: d, savedName: ML.savedName, file: ML.file, dirty: ML.dirty, undo: undoS.splice(0), redo: redoS.splice(0), sel: ML.sel };
  ML.doc = null; ML.graphOf = null; ML.gsel = null; ML.gedit = null;
}
function unpark(k: Kind) {
  const p = parked[k]; if (!p) return false; delete parked[k];
  ML.docN++; ML.doc = p.doc; ML.savedName = p.savedName; ML.file = p.file; ML.dirty = p.dirty; ML.sel = p.sel;
  undoS.length = 0; undoS.push(...p.undo); redoS.length = 0; redoS.push(...p.redo); return true;
}

// ---------------------------------------------------------------- 3D preview
let scene: THREE.Scene | null = null, cam: THREE.PerspectiveCamera, mesh: THREE.Mesh, mat: THREE.MeshStandardMaterial, rig: LightRig;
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
  else if (s === 'plane') { g = new THREE.PlaneGeometry(2.4, 2.4, 256, 256); g.rotateX(-Math.PI / 2 + 0.0001); }
  else {
    // one of your preview models (loaded by ensurePreviewModel), scaled to the preview's size
    g = previewGeometry(s).clone(); g.computeBoundingSphere(); const bs = g.boundingSphere!;
    g.translate(-bs.center.x, -bs.center.y, -bs.center.z); g.scale(1.25 / bs.radius, 1.25 / bs.radius, 1.25 / bs.radius);
    if (!g.attributes.normal) g.computeVertexNormals();
  }
  geos.set(s, g); return g;
}
const shapeTile = (s: Shape): [number, number] => (SHAPE_TILE[s] || previewTiling(s) || [1, 1]) as [number, number];
async function setShape(s: Shape) {
  if (!BUILTIN.includes(s)) { toast('Loading the preview model…'); if (!(await ensurePreviewModel(s))) { toast('Could not load that model', 'bad'); return; } }
  ML.shape = s; keepView(); geos.get(s) || geo(s); setMaterialMaps(); requestRender();
}
/** The light around the preview: a room (default) or one of the Library's skies (the same lighting as Texture
 *  Painting's viewport: gl/lighting.ts). */
async function setEnv(id: string) {
  if (!scene) setup();
  const hd = library.index?.hdris.find((x) => x.id === id);
  let e: EnvInfo;
  if (id === 'room' || !hd) { e = studioEnv(); id = 'room'; }
  else { if (!cachedEnv(id)) toast('Loading ' + hd.name + '…'); e = await loadEnv(id, hd.path); }
  ML.env = id; keepView(); rig.setEnv(e);
  requestRender();
}
/** The lights from the shared display settings (sun strength, shadows, balance, tone). Dragging the light turns the
 *  sun around the preview; with a sky that has a sun, it turns the sky and its sun together. */
function applyLights() {
  const d = S.disp as typeof S.disp & Record<string, any>; const skySun = d.sunFromSky !== false && !!rig.env.sun;
  const rot = skySun ? ML.light : 0;
  const dir = skySun ? rig.skySun(rot)! : new THREE.Vector3(Math.sin(ML.light) * 4, 3, Math.cos(ML.light) * 4).normalize();
  if (dir.y < 0.05) dir.y = 0.05;
  rig.apply({ sunDir: dir.normalize(), sun: d.light, envIntensity: d.envIntensity, fill: 0, envRot: rot, shadows: d.shadows !== false, softness: d.shadowSoft ?? LIGHT_DEFAULTS.softness,
    balance: d.envBalance !== false, sunColor: d.sunSkyColor !== false, background: { sky: ML.envBg, blur: 0.35, color: '#2a2a2a' } });
  applyTone(d.tone, d.exposure);
}
const SHAPE_TILE: Record<string, [number, number]> = { sphere: [2, 1], cloth: [2, 1], cube: [1, 1], cylinder: [2, 1], plane: [1, 1] };
function setup() {
  scene = new THREE.Scene(); scene.background = new THREE.Color('#2a2a2a');
  rig = new LightRig(scene, 1.7);
  if (ML.env !== 'room') void setEnv(ML.env);
  cam = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
  mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 }); decodeSrgbMap(mat);
  mesh = new THREE.Mesh(BUILTIN.includes(ML.shape) ? geo(ML.shape) : geo('cloth'), mat); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
  if (!BUILTIN.includes(ML.shape)) void setShape(ML.shape);
  scene2 = new THREE.Scene(); cam2 = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  quadMat = new THREE.ShaderMaterial({
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D uTex, uTexB; uniform float uReps, uGrey, uSplit; varying vec2 vUv; ${BG2D_GLSL}
      void main(){ vec2 q = vUv*uReps; vec4 t = uSplit > 0.0 && gl_FragCoord.x < uSplit ? texture2D(uTexB, fract(q)) : texture2D(uTex, fract(q)); vec3 c = uGrey > 0.5 ? vec3(t.r) : t.rgb;
        // the tile's border when it is shown repeated
        vec2 e = abs(fract(q + 0.5) - 0.5); float edge = uReps > 1.5 ? (1.0 - smoothstep(0.0, fwidth(q.x)*1.5, min(e.x, e.y)))*0.35 : 0.0;
        // another background than the default shows through the tile's see-through parts
        if(uBg > 0.5) c = mix(bgAt(gl_FragCoord.xy), c, t.a);
        gl_FragColor = vec4(mix(c, vec3(1.0, 0.75, 0.2), edge), 1.0); }`,
    uniforms: { uTex: { value: null }, uTexB: { value: null }, uReps: { value: 1 }, uGrey: { value: 0 }, uSplit: { value: -1 }, uBg: { value: 0 }, uVp: { value: new THREE.Vector4() } }, extensions: { derivatives: true } as any,
  });
  // the 2D view's background (behind the tile; Background swatches in the view's corner)
  bgMat = new THREE.ShaderMaterial({ vertexShader: `void main(){ gl_Position = vec4(position.xy*2.0, 1.0, 1.0); }`, fragmentShader: `${BG2D_GLSL} void main(){ gl_FragColor = vec4(bgAt(gl_FragCoord.xy), 1.0); }`,
    uniforms: { uBg: quadMat.uniforms.uBg, uVp: quadMat.uniforms.uVp }, depthTest: false, depthWrite: false });
  const bgq = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), bgMat); bgq.frustumCulled = false; bgq.renderOrder = -1; scene2.add(bgq);
  quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), quadMat); scene2.add(quad);
}
function setMaterialMaps() {
  if (!scene) setup(); const m = ML.maps; if (!m) return;
  const [tx, ty] = shapeTile(ML.shape); const rx = tx * ML.tiling, ry = ty * ML.tiling;
  for (const r of Object.values(m)) { r.texture.wrapS = r.texture.wrapT = THREE.RepeatWrapping; r.texture.repeat.set(rx, ry); }
  mat.map = m.color.texture; mat.roughnessMap = m.rough.texture; mat.metalnessMap = m.metal.texture; mat.normalMap = m.normal.texture; mat.aoMap = m.ao.texture;
  // emission and opacity (Graph outputs): the map lights the surface; opacity cuts it (soft edges blend)
  mat.emissiveMap = m.emissive?.texture || null; mat.emissive.set(m.emissive ? 0xffffff : 0x000000); mat.emissiveIntensity = 1;
  mat.alphaMap = m.opacity?.texture || null; mat.transparent = !!m.opacity; mat.alphaTest = m.opacity ? 0.02 : 0; mat.side = m.opacity ? THREE.DoubleSide : THREE.FrontSide; mat.depthWrite = true;
  mat.displacementMap = ML.disp && ML.shape !== 'cube' ? m.height.texture : null; mat.displacementScale = 0.03; mat.displacementBias = -0.015;
  mat.needsUpdate = true;
}
const BG2D_GLSL = `uniform float uBg; uniform vec4 uVp;
  vec3 bgAt(vec2 fc){
    vec2 p = fc - uVp.xy; float ck = mod(floor(p.x/(8.0*uVp.w)) + floor(p.y/(8.0*uVp.w)), 2.0);
    if(uBg < 0.5) return vec3(0.106); if(uBg < 1.5) return mix(vec3(0.11), vec3(0.17), ck); if(uBg < 2.5) return mix(vec3(1.0), vec3(0.8), ck);
    if(uBg < 3.5) return vec3(0.2); if(uBg < 4.5) return vec3(1.0);
    float y = p.y/max(uVp.z, 1.0); return y > 0.45 ? mix(vec3(0.91, 0.87, 0.78), vec3(0.61, 0.76, 0.93), (y - 0.45)/0.55) : mix(vec3(0.3, 0.29, 0.27), vec3(0.44, 0.42, 0.37), y/0.45);
  }`;
let bgMat: THREE.ShaderMaterial;
/** Material Lab / Graph's own 2D background (the same choices as Texture Painting's and UV Editing's). */
const ML_BG_IDS: Bg2D[] = ['default', 'dark', 'light', 'gray', 'white', 'env'];
let mlBg: Bg2D = (() => { try { const v = localStorage.getItem('sp.ml.bg2d') as Bg2D; return ML_BG_IDS.includes(v) ? v : 'default'; } catch { return 'default'; } })();
function setMlBg(b: Bg2D) { mlBg = b; try { localStorage.setItem('sp.ml.bg2d', b); } catch { /* */ } bgRow?.replaceWith(bgRow = bgSwatches(() => mlBg, setMlBg, { compact: true })); requestRender(); }
let bgRow: HTMLElement | null = null;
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
    applyLights();
    const gg = BUILTIN.includes(ML.shape) || geos.has(ML.shape) ? geo(ML.shape) : mesh.geometry; if (mesh.geometry !== gg) { mesh.geometry = gg; setMaterialMaps(); }
    mesh.visible = !!ML.maps;
    renderer.render(scene!, cam);
  }
  if (r2 && r2.width > 4 && r2.height > 4 && ML.view !== '3d' && ML.maps) {
    const x = r2.left - cr.left, y = cr.bottom - r2.bottom;
    renderer.setViewport(x, y, r2.width, r2.height); renderer.setScissor(x, y, r2.width, r2.height); renderer.setScissorTest(true);
    const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
    applyCam(ML.nav, r2, cam2);
    { const dpr = renderer.getPixelRatio(); quadMat.uniforms.uBg.value = ML_BG_IDS.indexOf(mlBg); quadMat.uniforms.uVp.value.set(x * dpr, y * dpr, r2.height * dpr, dpr); }
    // the tile is 0–1 (the 3 × 3 view adds one all round)
    const reps = ML.show3x3 ? 3 : 1; quad.scale.set(reps, reps, 1); quad.position.set(0.5, 0.5, 0);
    // Material Graph: the selected node's tile (as Designer's 2D view), else the material's channel
    const t = ML.nodeMaps ? ML.nodeMaps.color : ML.maps[ML.ch2d] || ML.maps.color; quadMat.uniforms.uTex.value = t.texture; quadMat.uniforms.uReps.value = reps;
    quadMat.uniforms.uGrey.value = ML.nodeMaps ? (ML.nodeGrey ? 1 : 0) : ['rough', 'metal', 'height', 'ao', 'opacity'].includes(ML.ch2d) && !ML.maskView && !!ML.maps[ML.ch2d] ? 1 : 0;
    // compare: left of the line without the selected layer (in canvas pixels)
    const dpr = renderer.getPixelRatio(); quadMat.uniforms.uSplit.value = ML.compare && ML.mapsB ? (x + r2.width * ML.split) * dpr : -1; quadMat.uniforms.uTexB.value = ML.mapsB ? (ML.mapsB[ML.ch2d] || ML.mapsB.color).texture : null;
    splitEl.hidden = !(ML.compare && ML.mapsB); splitEl.style.left = ML.split * 100 + '%';
    renderer.render(scene2, cam2); renderer.toneMapping = tm;   // the tile's bytes as they are
  }
  renderer.setScissorTest(false);
  xgiz?.draw(); sped?.draw();
  return true;
}

// ---------------------------------------------------------------- DOM
let gview: ReturnType<typeof createGraphView>;
let xgiz: ReturnType<typeof createXformGizmo> | null = null;
let sped: ReturnType<typeof createSplineEditor> | null = null;
/** The SVG editor window for a node (each Apply = one undo step). */
function editSvg(n: GNode) {
  const g = ML.doc; const title = (n.name || NODE_BY.get(n.type)?.label || 'SVG') + ' — SVG editor';
  return openSvgEditor({ title, text: svgOf(n), fileName: (n.name || 'drawing') + '.svg', apply: (v) => { if (ML.doc !== g || !curGraph()?.nodes.includes(n)) return; touch(); n.p.svg = v; changed(false); renderPropsSoon(); requestRender(); } });
}
/** The SVG code window for a node (Apply = one undo step). */
async function editSvgCode(n: GNode) {
  const v = await codeWindow({ title: (n.name || NODE_BY.get(n.type)?.label || 'SVG') + ' — SVG code', text: svgOf(n), fileName: (n.name || 'drawing') + '.svg' });
  if (v == null) return; touch(); n.p.svg = v; changed(false); renderPropsSoon(); requestRender();
}
bus.on('svg-ready', () => { if (!ML.active || !ML.doc) return; rebuild(); if (ML.graphOf != null && graphLayer()) { gview.refreshPics(); nodePreview(); } });
/** The spline node (Poly Quadratic, Cubic, Drawn) shown in the 2D view, whose points are edited there. */
function splineShown() {
  if (ML.graphOf == null || ML.view === '3d' || ML.gsel == null) return null;
  const n = curGraph()?.nodes.find((x) => x.id === ML.gsel); return n && EDITABLE.has(n.type) && !n.mute ? n : null;
}
/** The Transformation 2D node shown in the 2D view (its frame is drawn over it), or null. */
function xformShown(): Record<string, any> | null {
  if (ML.graphOf == null || ML.view === '3d' || ML.gsel == null || !ML.nodeMaps) return null;
  const n = curGraph()?.nodes.find((x) => x.id === ML.gsel); return n && n.type === 'transform' && !n.mute ? n.p : null;
}
let splitEl: HTMLElement, ringEl: HTMLElement, overlay: HTMLElement, side: HTMLElement, el3d: HTMLElement, el2d: HTMLElement, top: HTMLElement, layersEl: HTMLElement, propsEl: HTMLElement, xEl: HTMLElement, xpane: HTMLElement, statEl: HTMLElement, tabsEl: HTMLElement;
/** Build the workspace's elements (once): the overlay in the viewport and the column on the right. */
export function mountMatLab(viewport: HTMLElement, main: HTMLElement, before: HTMLElement) {
  top = h('div.ml-top'); statEl = h('div.ml-stat');
  el3d = h('div.ml-3d', { 'aria-label': '3D preview: right drag (or Alt + left) turns the camera, left drag turns the light, the wheel zooms' });
  tabsEl = h('div.ml-tabs');
  splitEl = h('div.ml-split', { hidden: true, title: 'Drag: left of the line is without the selected layer' }); ringEl = h('div.ml-ring', { hidden: true });
  el2d = h('div.ml-2d', { 'aria-label': 'The tile: wheel zooms, right or middle drag moves it (left drag too, unless you are painting), Alt + left drag turns it, F frames it' }, splitEl, ringEl, tabsEl);
  el2d.append(bgRow = bgSwatches(() => mlBg, setMlBg, { compact: true }));
  // Transformation 2D's frame over its result (the selected node's)
  xgiz = createXformGizmo({ el: el2d, nav: () => ML.nav, params: xformShown, begin: touch, apply: () => { changed(false); refreshWidgets(); } });
  // spline nodes: their points, handles and freehand drawing over their result
  sped = createSplineEditor({ el: el2d, nav: () => ML.nav, node: splineShown, begin: touch, apply: () => { changed(false); refreshWidgets(); }, props: () => { if (ML.gedit === ML.gsel) renderPropsSoon(); } });
  gview = createGraphView({
    doc: () => curGraph(), enter: enterSub,
    crumbs: () => { const root = graphLayer()?.p.graph as GraphDoc | undefined; if (!root) return []; const out = [{ name: isGraphDoc() ? ML.doc!.name : graphLayer()?.name || 'Graph', go: () => leaveSub(0) }]; let d = root;
      ML.gpath.forEach((id, i) => { const n = d.nodes.find((x) => x.id === id); if (!n) return; out.push({ name: nodeTitle(n), go: () => leaveSub(i + 1) }); d = n.p.graph; }); return out; },
    ext: (g) => { const root = graphLayer()?.p.graph as GraphDoc | undefined; return root && ML.gpath.length ? graphAt(root, ML.gpath, g)?.ext : undefined; },
    title: () => (isGraphDoc() ? ML.doc!.name : graphLayer()?.name || 'Graph'), seed: () => ML.doc?.seed ?? 0, size: () => ML.doc?.size ?? 1024, key: () => ML.docN + ':' + ML.graphOf + (ML.gpath.length ? '/' + ML.gpath.join('/') : ''),
    touch, changed: () => { changed(); renderProps(); renderLayers(); },
    show: (id) => { if (ML.gsel === id) return; ML.gsel = id; nodePreview(); renderTop(); },
    edit: (id) => { ML.gedit = id; renderProps(); }, editing: () => ML.gedit, close: closeGraph,
    rename: (n) => { ML.gedit = n.id; renderProps(); gview.render(); setTimeout(() => (propsEl.querySelector('input.ml-nname') as HTMLInputElement | null)?.select(), 0); },
  });
  const div3 = h('div.ml-div'), gdiv = h('div.ml-gdiv'), pv = h('div.ml-pv', {}, el3d, div3, el2d);
  overlay = h('div.ml-view', { hidden: true }, top, h('div.ml-area', {}, pv, gdiv, gview.el), statEl);
  viewport.append(overlay);
  layersEl = h('div.ml-layers'); propsEl = h('div.ml-props'); xEl = h('div.ml-props');
  side = h('aside.ml-side', { hidden: true, 'aria-label': 'Material Lab layers and properties' },
    h('section.ml-pane.ml-lpane', {}, h('div.ml-ph', {}, h('span', { text: 'LAYERS' }), h('div.grow'),
      iconBtn('plus', 'Add a layer', (e) => addMenu(e.currentTarget as HTMLElement)),
      iconBtn('duplicate', 'Duplicate the layer (Ctrl+D)', () => duplicate()), iconBtn('trash', 'Delete the layer (Delete)', () => removeSel())), layersEl),
    h('section.ml-pane.ml-ppane', {}, h('div.ml-ph', {}, h('span', { text: 'PROPERTIES' })), propsEl),
    xpane = h('section.ml-pane.ml-xpane', { hidden: true }, h('div.ml-ph', {}, h('span', { text: 'PARAMETERS' }), h('span.dim', { text: 'use the gear-arrow button next to a setting' })), xEl));
  main.insertBefore(side, before);
  // every section can be resized by dragging its edge (kept per layout)
  const lpane = side.querySelector('.ml-lpane') as HTMLElement, ppane = side.querySelector('.ml-ppane') as HTMLElement;
  const sdiv = h('div.ml-sdiv'), pdiv = h('div.ml-pdiv'); side.prepend(sdiv); lpane.after(pdiv);
  const mode = () => (isGraphDoc() ? 'graph' : overlay.dataset.graph ? 'glayer' : 'lab');
  const resized = () => { window.dispatchEvent(new Event('resize')); requestRender(); };
  splits = [
    splitter(div3, { pair: () => (ML.swap ? [el2d, el3d] : [el3d, el2d]), dir: () => 'h', key: () => `sp.ml.split.${mode()}${ML.swap ? '.swap' : ''}`, moved: resized }),
    splitter(gdiv, { pair: () => (isGraphDoc() ? [gview.el, pv] : [pv, gview.el]), dir: () => (isGraphDoc() ? 'v' : 'h'), key: () => `sp.ml.gsplit.${mode()}`, moved: resized }),
    splitter(sdiv, { pair: () => [side.previousElementSibling as HTMLElement, side], dir: () => 'h', key: () => `sp.ml.side.${isGraphDoc() ? 'graph' : 'lab'}`, px: { which: 'b', min: 240, max: () => Math.max(260, innerWidth * 0.6) }, moved: resized }),
    splitter(pdiv, { pair: () => [lpane, ppane], dir: () => 'v', key: () => 'sp.ml.layersH', px: { which: 'a', min: 60, max: () => Math.max(80, side.clientHeight - 140) } }),
  ];
  wireViews();
  setMaterialOpener(openMaterialFile);
  // Library materials dragged from the Assets panel become Material layers
  for (const t of [layersEl, overlay]) {
    t.addEventListener('dragover', (e) => { if (ML.active && (e.dataTransfer?.types.includes(ASSET_MIME) || e.dataTransfer?.types.includes('Files'))) { e.preventDefault(); e.stopPropagation(); e.dataTransfer!.dropEffect = 'copy'; } }, true);
    t.addEventListener('drop', (e) => {
      if (!ML.active) return;
      if (isGraphDoc()) { if (e.dataTransfer?.types.includes('application/x-sp-node')) return; e.preventDefault(); e.stopPropagation(); toast('In Material Graph, add nodes from the Nodes tab (or Shift+A); a Picture node takes a picture'); return; }
      const files = [...(e.dataTransfer?.files || [])].filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|tga|bmp)$/i.test(f.name));
      if (files.length) { e.preventDefault(); e.stopPropagation(); void imageFromFile(files[0]); return; }
      const id = e.dataTransfer?.getData(ASSET_MIME); if (!id) return; e.preventDefault(); e.stopPropagation(); dropAsset(id);
    }, true);
  }
  window.addEventListener('keydown', onKey, true);
  bus.on('matlab-open', (stack: MatDoc) => openMatLab(JSON.parse(JSON.stringify(stack))));
  bus.on('matgraph-open-builtin', (o: { id: string; params?: Record<string, any> }) => void openBuiltinGraph(o.id, o.params));
  renderOverride.fn = draw;
}

function renderTop() {
  const d = ML.doc!;
  const name = h('input.ml-name', { type: 'text', value: d.name, 'aria-label': 'Material name' }) as HTMLInputElement;
  name.addEventListener('change', () => { touch(); d.name = name.value.trim() || 'Material'; changed(); });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  const sizeSel = h('select.sel', { title: 'The size it is built and exported at (it builds a 512 preview while you drag)' }, ...[512, 1024, 2048, 4096].map((n) => h('option', { value: n, text: n >= 1024 ? n / 1024 + 'K' : String(n), selected: d.size === n ? '' : undefined }))) as HTMLSelectElement;
  sizeSel.addEventListener('change', () => { touch(); d.size = +sizeSel.value; changed(); });
  const shapes: { v: Shape; l: string }[] = [{ v: 'cloth', l: 'Cloth' }, { v: 'sphere', l: 'Sphere' }, { v: 'cube', l: 'Cube' }, { v: 'cylinder', l: 'Cylinder' }, { v: 'plane', l: 'Plane' },
    ...previewModelsOnly().map((o) => ({ v: o.v, l: o.l }))];
  const shapeSel = h('select.sel', { title: 'Preview shape (your models are added in Assets › right-click › Preview model › Add a model…)' }, ...shapes.map((s) => h('option', { value: s.v, text: s.l, selected: sameModel(ML.shape, s.v) ? '' : undefined }))) as HTMLSelectElement;
  shapeSel.addEventListener('change', () => void setShape(shapeSel.value));
  const envSel = h('select.sel', { title: 'The light around the preview: a room, or a sky from your Library' }, h('option', { value: 'room', text: 'Room light', selected: ML.env === 'room' ? '' : undefined }),
    ...(library.index?.hdris || []).map((x) => h('option', { value: x.id, text: x.name, selected: ML.env === x.id ? '' : undefined }))) as HTMLSelectElement;
  envSel.addEventListener('change', () => void setEnv(envSel.value));
  const tiling = h('select.sel', { title: 'How many times the tile repeats on the preview shape' }, ...[1, 2, 3, 4, 6, 8].map((n) => h('option', { value: n, text: n + '×', selected: ML.tiling === n ? '' : undefined }))) as HTMLSelectElement;
  tiling.addEventListener('change', () => { ML.tiling = +tiling.value; keepView(); setMaterialMaps(); requestRender(); });
  const views = seg([{ v: '3d', l: '3D', title: 'Only the 3D preview (F3)' }, { v: 'split', l: 'Both', title: '3D preview and the tile side by side (F1; F4 swaps them)' }, { v: '2d', l: '2D', title: 'Only the tile (F2)' }], () => ML.view, (v) => setView(v));
  top.replaceChildren(
    h('span.ml-brand', { html: icon(isGraphDoc() ? 'nodes' : 'sphere', 14) + `<b>${isGraphDoc() ? 'Material Graph' : 'Material Lab'}</b>` }), name,
    iconBtn('grid', 'Variations: the material with other random seeds, nine at a time', () => openVariations()),
    iconBtn('save', 'Save the material file (Ctrl+S): to carry on later or give to a friend, with its pictures inside · Save as: Ctrl+Shift+S', () => void saveFile()), h('span.dim', { text: 'Size' }), sizeSel,
    h('div.grow'), shapeSel, tiling, envSel,
    toggleRow('Sky', () => ML.envBg, (v) => { ML.envBg = v; keepView(); void setEnv(ML.env); }, 'Show the sky behind the preview'),
    toggleRow('Height', () => ML.disp, (v) => { ML.disp = v; keepView(); setMaterialMaps(); requestRender(); }, 'Push the surface out by the height (displacement)'),
    views,
    btn('Export maps', () => exportMaps(), 'small', 'Save the maps as PNG files'),
    btn('Save to Library', () => saveToLibrary(), 'small primary', 'Keep it as a material in your Library, to use on models'));
  const tabs: { v: typeof ML.ch2d; l: string }[] = [{ v: 'color', l: 'Base color' }, { v: 'normal', l: 'Normal' }, { v: 'rough', l: 'Roughness' }, { v: 'metal', l: 'Metallic' }, { v: 'height', l: 'Height' }, { v: 'ao', l: 'Occlusion' },
    ...(ML.maps?.emissive ? [{ v: 'emissive' as const, l: 'Emission' }] : []), ...(ML.maps?.opacity ? [{ v: 'opacity' as const, l: 'Opacity' }] : [])];
  const gn = isGraphDoc() && ML.gsel != null ? curGraph()?.nodes.find((x) => x.id === ML.gsel) : undefined;
  if (gn && gn.type !== 'output') { tabsEl.replaceChildren(h('span.ml-nodechip', { html: icon(NODE_BY.get(gn.type)?.icon || 'nodes', 13) + `<span>${esc(nodeTitle(gn))}</span>` }), h('div.grow'),
    h('button.ml-tab', { type: 'button', text: 'Show the material', title: 'Deselect the node: the 2D view shows the material again', onclick: () => gview.select([]) })); return; }
  tabsEl.replaceChildren(...tabs.map((t) => h('button.ml-tab' + (ML.ch2d === t.v ? '.on' : ''), { type: 'button', text: t.l, onclick: () => { ML.ch2d = t.v; renderTop(); requestRender(); } })),
    h('div.grow'),
    h('button.ml-tab.ml-ltab' + (ML.solo ? '.on' : ''), { type: 'button', text: 'Solo', title: 'Show the material only up to the selected layer (the layers above it are left out)', onclick: () => { ML.solo = !ML.solo; renderTop(); rebuild(); } }),
    h('button.ml-tab.ml-ltab' + (ML.maskView ? '.on' : ''), { type: 'button', text: 'Mask', title: 'Show the selected layer’s mask (white: where it shows)', onclick: () => { ML.maskView = !ML.maskView; renderTop(); rebuild(); } }),
    h('button.ml-tab.ml-ltab' + (ML.compare ? '.on' : ''), { type: 'button', text: 'Compare', title: 'Split the tile view: left of the line without the selected layer, right with it', onclick: () => { ML.compare = !ML.compare; renderTop(); rebuild(); } }),
    h('button.ml-tab' + (ML.show3x3 ? '.on' : ''), { type: 'button', text: 'Tiled 3×3', title: 'Show the tile repeated, to check its edges meet', onclick: () => { ML.show3x3 = !ML.show3x3; renderTop(); requestRender(); } }));
  layoutViews();
}
// ---------------------------------------------------------------- the graph editor (Material Graph)
const graphLayer = () => (ML.graphOf != null ? ML.doc?.layers.find((x) => x.uid === ML.graphOf && x.type === 'graph') : undefined);
/** Open a Graph layer's graph in place of the tile: the 3D preview stays beside it, node settings go in Properties. */
function openGraph(L: MLayer) {
  if (!L.p.graph) L.p.graph = newGraph();
  setMaterialChoices(PROC_DEFS.map((d) => ({ v: d.id, l: d.name })));
  const first = ML.graphOf !== L.uid; ML.graphOf = L.uid; ML.sel = L.uid; ML.gsel = null; ML.gedit = null; if (first) ML.gpath = []; dropNodeMaps();
  overlay.dataset.graph = '1'; layoutViews(); renderLayers(); renderProps(); gview.render();
  if (first) requestAnimationFrame(() => gview.frame());
}
function closeGraph() { if (ML.graphOf == null || isGraphDoc()) return; ML.gpath = []; ML.graphOf = null; ML.gsel = null; ML.gedit = null; dropNodeMaps(); delete overlay.dataset.graph; layoutViews(); renderProps(); }
/** The selected node's tile for the 2D view (built at the preview size, after each change). */
let nodeT = 0;
function dropNodeMaps() { clearTimeout(nodeT); if (ML.nodeMaps) { disposeMaps(ML.nodeMaps); ML.nodeMaps = null; } }
function nodePreview() {
  clearTimeout(nodeT);
  const G = curGraph() || undefined; const id = ML.gsel; const n = id != null ? G?.nodes.find((x) => x.id === id) : undefined;
  if (!G || !n || n.type === 'output' || !NODE_BY.get(n.type)?.out) { if (ML.nodeMaps) { dropNodeMaps(); requestRender(); } return; }
  nodeT = window.setTimeout(() => {
    if (!ML.active || ML.gsel !== id) return;
    const def: ProcDef = { id: 'node', name: '', group: '', desc: '', params: [], build: (_p, g: Graph) => { const root = graphLayer()?.p.graph as GraphDoc | undefined; const ext = root && ML.gpath.length ? graphAt(root, ML.gpath, g)?.ext : undefined; const r = compileGraph(G, g, [id!], ext); const v = r.nodes.get(id!) ?? g.constant(0.5); return { color: v, rough: v, metal: v, height: v, normal: v, ao: v }; } };
    try { const m = evaluate(def, { seed: ML.doc?.seed ?? 0 }, Math.min(1024, ML.doc?.size || 1024)); if (ML.nodeMaps) disposeMaps(ML.nodeMaps); ML.nodeMaps = m; ML.nodeGrey = outKind(G, id!) === 'gray'; }
    catch (e) { console.error('node preview', e); }
    requestRender();
  }, 40);
}
/** The selected node's settings, in the Properties panel. */
/** The Material output node's Properties: the material's own settings (size, normal and occlusion strength), then
 *  each map (Enabled, what it is while not linked, its file name) with Roughness's glossiness and the Normal format. */
function outputProps(n: GNode, xc?: XCtx): HTMLElement[] {
  const d = ML.doc!; const sizes = [512, 1024, 2048, 4096].map((v) => ({ v, l: v >= 1024 ? v / 1024 + 'K' : String(v) }));
  return [h('div.ml-sub', { text: 'Material' }),
    selectRow('Output size', sizes, () => d.size, (v) => { touch(); d.size = +v; changed(); renderTop(); }, 'The size it is built and exported at (also in the bar above)'),
    slider({ label: 'Normal strength', min: 0, max: 8, step: 0.01, def: 1, get: () => d.relief, set: (v: number) => { touch(); d.relief = v; changed(); }, title: 'How strongly the height shows as surface detail' }),
    slider({ label: 'Occlusion strength', min: 0, max: 4, step: 0.01, def: 1, get: () => d.aoStr, set: (v: number) => { touch(); d.aoStr = v; changed(); } }),
    ...controls(NODE_BY.get('output')!.params, n.p, undefined, true, xc),
    h('div.row', {}, btn('Export maps…', () => void exportMaps(), 'small', 'Build the enabled maps at the output size and save them as PNG files'))];
}
/** A Sub-graph node's Properties: which result it gives, a way in, and the settings of the nodes inside it. */
/** Other output: which of the linked card's outputs. */
function pickProps(G: GraphDoc, n: GNode): HTMLElement[] {
  const s = pickSource(G, n); if (!s) return [note('Link a card with several outputs into it (one with a Gives or Output setting, such as Erosion, Water level, Voronoi pro or Flood fill).', 'dim')];
  const opts = s.spec.opts!; const cur = () => (opts.some((o) => o.v === n.p.out) ? n.p.out : opts[Math.min(1, opts.length - 1)].v);
  return [h('div.ml-sub', { text: nodeTitle(s.src) }), selectRow('Gives', opts, cur, (v) => { touch(); n.p.out = typeof s.spec.def === 'number' ? +v : v; changed(true); }, 'Which output of the linked card this gives. Everything else follows that card’s settings')];
}
/** Formula: the text (checked as it is typed), examples and what can be written. */
function formulaProps(n: GNode): HTMLElement[] {
  const box = h('textarea.ml-formula', { rows: '4', spellcheck: 'false', 'aria-label': 'Formula', title: 'The last line is the result. The list below shows everything you can write' }) as HTMLTextAreaElement; box.value = String(n.p.f ?? FORMULA_DEF);
  const msg = h('div.ml-fmsg', { role: 'status' }); let tm = 0; let typed = false;
  const check = () => { const c = compileFormula(box.value); const bad = 'err' in c; msg.classList.toggle('bad', bad); box.classList.toggle('bad', bad);
    if (bad) { const line = box.value.slice(0, c.at).split('\n').length; msg.textContent = c.err + (box.value.includes('\n') ? ` (line ${line})` : ''); } else msg.textContent = ''; return !bad; };
  const put = () => { clearTimeout(tm); if (box.value === String(n.p.f ?? FORMULA_DEF)) { check(); return; } if (!check()) return; if (!typed) { touch(); typed = true; } n.p.f = box.value; changed(true); };
  box.addEventListener('keydown', (e) => e.stopPropagation()); box.addEventListener('input', () => { clearTimeout(tm); tm = window.setTimeout(put, 250); }); box.addEventListener('blur', () => { put(); typed = false; });
  const ex = selectRow('Examples', [{ v: '', l: 'Pick one…' }, ...FORMULA_PRESETS.map((x, k) => ({ v: String(k), l: x.name }))], () => '', (v) => { const x = v === '' ? undefined : FORMULA_PRESETS[+v]; if (x) { typed = false; box.value = x.f; put(); typed = false; } }, 'Puts a ready-made formula in the box (undo brings yours back)');
  check();
  return [h('div.ml-sub', { text: 'Formula' }), box, msg, ex, h('details.ml-fhelp', {}, h('summary', { text: 'What you can write' }), ...FORMULA_HELP.map(([k, t]) => h('div.ml-fh', {}, h('code', { text: k }), h('span', { text: t }))))];
}
function subProps(G: GraphDoc, n: GNode): HTMLElement[] {
  const src = n.type === 'sub' ? n : G.nodes.find((x) => x.id === G.links.find((l) => l.to === n.id && l.in === 'a')?.from);
  const sg = src?.type === 'sub' ? src.p.graph as GraphDoc : undefined; const kids: HTMLElement[] = [];
  if (!sg) return [note('Link a Sub-graph node into it.', 'dim')];
  const outs = subOuts(sg);
  kids.push(h('div.ml-sub', { text: 'Sub-graph' }),
    selectRow('Result', outs.map((o, i) => ({ v: i, l: nodeTitle(o) + (outs.length > 1 ? ` (${i + 1})` : '') })), () => Math.min(n.p.out || 0, Math.max(0, outs.length - 1)), (v) => { touch(); n.p.out = +v; changed(true); }, 'Which of the sub-graph’s Result nodes this node gives'));
  if (n.type !== 'sub') return kids;
  kids.push(h('div.row', {}, btn('Open the sub-graph', () => enterSub(n.id), 'small', 'Edit the nodes inside (Ctrl+Enter); the path at the top of the graph leads back')),
    note(`${sg.nodes.filter((x) => x.type !== 'subin' && x.type !== 'subout').length} nodes inside, ${subIns(sg).length} inputs, ${outs.length} result${outs.length === 1 ? '' : 's'}.`, 'dim'));
  // the settings of the nodes inside, node by node (Input and Result nodes have only their names)
  for (const x of sg.nodes) {
    if (x.type === 'subin' || x.type === 'subout' || x.type === 'reroute' || x.type === 'sub') continue;
    const def = NODE_BY.get(x.type); if (!def) continue;
    const rows = x.type === 'gen' ? genBlock(x.p.gen, nodeTitle(x)) : def.params.length ? [h('div.ml-sub', { text: nodeTitle(x) }), ...controls(def.params, x.p, undefined, true)] : [];
    kids.push(...rows);
  }
  return kids;
}
function nodeProps(G: GraphDoc, n: GNode): HTMLElement[] {
  const def = NODE_BY.get(n.type)!; const kids: HTMLElement[] = [];
  const name = h('input.ml-nname', { type: 'text', value: nodeTitle(n), 'aria-label': 'Node name' }) as HTMLInputElement;
  name.addEventListener('change', () => { touch(); n.name = name.value.trim() || undefined; changed(true); });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  kids.push(h('div.ml-ptitle', {}, h('span', { html: icon(def.icon, 16) }), name, h('span.dim', { text: def.label })), note(def.desc, 'dim'));
  // a search box over the settings (kept while the same node's settings are drawn again)
  if (nodeQ.id !== n.id) nodeQ = { id: n.id, q: '' };
  const body = h('div.ml-pbody'); const box = panelSearch('Search this node’s settings', (q) => { nodeQ.q = q.trim().toLowerCase(); filterFlat(body, nodeQ.q); });
  const qIn = box.el.querySelector('input') as HTMLInputElement; qIn.value = nodeQ.q;
  // settings inside a sub-graph cannot be material Parameters (they are reached through the Sub-graph node)
  const top = kids.length; const xc: XCtx | undefined = !ML.gpath.length && (graphLayer() || selLayer()) ? { uid: (graphLayer() || selLayer())!.uid, node: n.id } : undefined;
  if (n.type === 'sub' || n.type === 'subpick') kids.push(...subProps(G, n));
  if (n.type === 'pick') kids.push(...pickProps(G, n));
  if (n.type === 'formula') kids.push(...formulaProps(n));
  if (n.type === 'gen') kids.push(...genBlock(n.p.gen, 'Generator', xc));
  if (n.type === 'image') kids.push(h('button.ml-genpick', { type: 'button', title: 'Choose another image', onclick: (e: Event) => pickPicture(e.currentTarget as HTMLElement, (pic) => { touch(); Object.assign(n.p, { picId: pic.id, picName: pic.name, picUrl: pic.url }); changed(true); }) },
    n.p.picUrl ? h('img', { src: n.p.picUrl, alt: '' }) : h('span.ml-noimg'), h('span', {}, h('b', { text: n.p.picName || 'Choose an image…' }), h('small', { text: 'From the Library or your computer' })), h('span.ml-chev', { html: icon('chevronDown', 12) })));
  if (n.type === 'splquad' || n.type === 'splcubic') kids.push(h('div.ml-sub', { text: 'Points properties' }), pointsEditor(n, touch, () => { changed(false); sped?.draw(); }, () => renderPropsSoon()));
  if (n.type === 'splpaint') kids.push(h('div.row', {}, btn('Paste copied paths', () => { let c: any = null; try { c = JSON.parse(localStorage.getItem('sp.splineClip') || 'null'); } catch { /* */ }
    if (!c?.strokes?.length) { toast('Nothing copied yet: in Texture Painting, right-click a path in the Paths list › Copy as UV splines', 'bad'); return; }
    touch(); n.p.strokes = c.strokes; changed(false); renderPropsSoon(); }, 'small', 'Use the paths copied in Texture Painting'), btn((n.p.strokes?.length || 0) + ' · Clear', () => { touch(); n.p.strokes = []; changed(false); renderPropsSoon(); }, 'small ghost')));
  if (n.type === 'spldraw') kids.push(h('div.row', {}, btn((n.p.strokes?.length || 0) + ' strokes · Clear', () => { touch(); n.p.strokes = []; changed(false); sped?.draw(); renderPropsSoon(); }, 'small ghost', 'Remove every stroke')));
  if (SVG_EDITABLE.has(n.type)) kids.push(h('div.row', {}, btn('✎ SVG editor…', () => editSvg(n), 'small primary', 'Draw and edit the SVG in its own window: pen, shapes, live corners, shape builder, booleans…'),
    btn('</> Code…', () => editSvgCode(n), 'small ghost', 'The SVG as formatted code in a window'), btn('Load drawing…', () => loadSvgInto(n), 'small ghost', 'Use a VectorForge drawing or an SVG file (Inkscape, Illustrator, Figma…)')));
  if (EDITABLE.has(n.type)) kids.push(note('Select the node to edit its points in the 2D view: drag them, click the curve to add one, right-click to remove, ✎ Draw (D) to sketch freehand.', 'dim'));
  if (n.type === 'transform') kids.push(h('div.ml-sub', { text: 'Quick' }), quickRow((op) => { touch(); quickOps(n.p, op); changed(false); renderPropsSoon(); }), note('Select the node to edit it with the frame in the 2D view: drag inside to move, a corner to scale (Shift: evenly), a side to stretch, just outside a corner to turn (Shift: 15° steps).', 'dim'));
  if (n.type === 'curve') kids.push(h('div.ml-sub', { text: 'Curve' }), curveEditor(G, n));
  else if (n.type === 'levels') kids.push(h('div.ml-sub', { text: 'Levels' }), levelsEditor(G, n), h('div.ml-sub', { text: 'Values' }), ...controls(def.params, n.p, undefined, true, xc));
  else if (n.type === 'output') kids.push(...outputProps(n, xc));
  else if (def.params.length) kids.push(h('div.ml-sub', { text: 'Settings' }), ...controls(def.params, n.p, undefined, true, xc));
  const ins = insOf(n).filter((x) => G.links.some((l) => l.to === n.id && l.in === x.k)).map((x) => x.label);
  kids.push(note(insOf(n).length ? (ins.length ? 'Linked: ' + ins.join(', ') : 'Nothing linked yet: drag from another card’s dot into its inputs.') : 'Drag from its dot (right of the picture) into another card’s input.', 'dim'));
  if (n.type !== 'output') kids.push(h('div.row', {}, btn('Duplicate', () => { const c = { ...n, id: G.next++, x: n.x + 40, y: n.y + 40, p: JSON.parse(JSON.stringify(n.p)) }; touch(); G.nodes.push(c); ML.gedit = c.id; changed(true); gview.select([c.id]); }, 'small ghost'),
    btn('Delete', () => { touch(); G.nodes = G.nodes.filter((x) => x.id !== n.id); G.links = G.links.filter((l) => l.from !== n.id && l.to !== n.id); ML.gedit = null; changed(true); gview.select([]); }, 'small ghost'),
    btn('Close', () => { ML.gedit = null; renderProps(); gview.render(); }, 'small ghost', 'Back to the graph’s summary')));
  // everything under the title goes in the searchable body
  body.append(...kids.splice(top)); if (nodeQ.q) requestAnimationFrame(() => filterFlat(body, nodeQ.q));
  kids.push(box.el, body);
  return kids;
}
let nodeQ = { id: -1, q: '' };
/** SVG Path to Spline: every <path d> of a chosen file, joined. */
function loadSvgInto(n: GNode) {
  const inp = h('input', { type: 'file', accept: DRAWING_ACCEPT }) as HTMLInputElement;
  inp.onchange = async () => { const f = inp.files?.[0]; if (!f) return; let txt = ''; try { txt = await drawingShapes(f); } catch (e) { toast('Could not read that drawing: ' + (e as Error).message, 'bad'); return; }
    if (!parseSvg(txt)) { toast('That file is not a valid SVG', 'bad'); return; }
    touch(); n.p.svg = txt; changed(false); renderPropsSoon(); requestRender(); };
  inp.click();
}
/** The Levels node's editor (like Designer's): the histogram of what comes in, with the black, mid and white points
 *  in as triangles under it (the mid stays in its place between the other two), the output range as triangles under a
 *  black-to-white bar, Auto level and Reset. The numbers are under it for exact values. */
function levelsEditor(G: GraphDoc, n: GNode): HTMLElement {
  const p = n.p; if (p.mid == null) p.mid = GRAPH.levelsMid(p);
  const cv = h('canvas.lv-hist') as HTMLCanvasElement;
  const tri = (cls: string, title: string) => h('span.lv-tri.' + cls, { title, role: 'slider', tabindex: 0 });
  const tLo = tri('lo', 'In black: darker than this becomes black'), tMid = tri('mid', 'In mid: what becomes mid gray'), tHi = tri('hi', 'In white: lighter than this becomes white');
  const inTrack = h('div.lv-track', {}, tLo, tMid, tHi);
  const oLo = tri('lo', 'Out black: the darkest it gives'), oHi = tri('hi', 'Out white: the lightest it gives');
  const outBar = h('div.lv-bar'); const outTrack = h('div.lv-track.out', {}, oLo, oHi);
  const read = h('div.lv-read');
  const midAt = () => p.lo + p.mid * (p.hi - p.lo);
  let hist: { l: number[]; rgb: number[][] | null } | null = null;
  const compute = () => {
    const l = GRAPH.linkInto(G, n.id, 'a'); const r = l ? gview.pixels(l.from) : null; const px = r?.px;
    if (!px) { hist = null; return; }
    const L = new Array(256).fill(0); const R = new Array(256).fill(0), Gr = new Array(256).fill(0), B = new Array(256).fill(0); let color = false;
    for (let i = 0; i < px.length; i += 4) { const a = px[i], b = px[i + 1], c = px[i + 2]; if (a !== b || b !== c) color = true; L[Math.round(0.2126 * a + 0.7152 * b + 0.0722 * c)]++; R[a]++; Gr[b]++; B[c]++; }
    hist = { l: L, rgb: color ? [R, Gr, B] : null };
  };
  const draw = () => {
    const w = Math.max(120, cv.clientWidth || 300), ht = 90; const dpr = devicePixelRatio || 1; cv.width = w * dpr; cv.height = ht * dpr;
    const c = cv.getContext('2d')!; c.scale(dpr, dpr); c.fillStyle = '#161616'; c.fillRect(0, 0, w, ht);
    if (hist) {
      const sm = (a: number[]) => a.map((_, i) => (a[Math.max(0, i - 1)] + 2 * a[i] + a[Math.min(255, i + 1)]) / 4);
      const L = sm(hist.l); const mx = Math.max(1, ...L.slice(1, 255), (L[0] + L[255]) / 4);
      const path = (a: number[]) => { c.beginPath(); c.moveTo(0, ht); for (let i = 0; i < 256; i++) c.lineTo(i / 255 * w, ht - Math.min(1, a[i] / mx) * (ht - 4)); c.lineTo(w, ht); c.closePath(); };
      path(L); c.fillStyle = '#9a9a9a'; c.fill();
      if (hist.rgb) { c.globalCompositeOperation = 'screen'; ['rgba(230,60,60,.35)', 'rgba(60,200,80,.35)', 'rgba(70,110,240,.35)'].forEach((col, k) => { path(sm(hist!.rgb![k])); c.fillStyle = col; c.fill(); }); c.globalCompositeOperation = 'source-over'; }
    } else { c.fillStyle = '#6a6a6a'; c.font = '11px sans-serif'; c.textAlign = 'center'; c.fillText('Link something into In to see its histogram', w / 2, ht / 2 + 4); }
    // what is cut off, dimmed; the three points as lines
    c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(0, 0, p.lo * w, ht); c.fillRect(p.hi * w, 0, w - p.hi * w, ht);
    for (const [v, col] of [[p.lo, '#000'], [midAt(), '#888'], [p.hi, '#fff']] as [number, string][]) { c.strokeStyle = col; c.globalAlpha = 0.8; c.beginPath(); c.moveTo(v * w + 0.5, 0); c.lineTo(v * w + 0.5, ht); c.stroke(); c.globalAlpha = 1; }
    tLo.style.left = p.lo * 100 + '%'; tMid.style.left = midAt() * 100 + '%'; tHi.style.left = p.hi * 100 + '%';
    oLo.style.left = p.outLo * 100 + '%'; oHi.style.left = p.outHi * 100 + '%';
    outBar.style.background = `linear-gradient(90deg, #000, #fff)`;
    const f = (v: number) => v.toFixed(3);
    read.textContent = `In  ${f(p.lo)} · ${f(midAt())} · ${f(p.hi)}     Out  ${f(p.outLo)} · ${f(p.outHi)}`;
  };
  p.outLo ??= 0; p.outHi ??= 1; p.lo ??= 0; p.hi ??= 1;
  const dragOn = (el: HTMLElement, track: HTMLElement, set: (v: number) => void) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId); touch(); el.classList.add('drag');
      const mv = (ev: PointerEvent) => { const r = track.getBoundingClientRect(); set(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width))); draw(); changed(); };
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.classList.remove('drag'); renderProps(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
    });
    el.addEventListener('keydown', (e) => { const d = e.key === 'ArrowLeft' ? -0.01 : e.key === 'ArrowRight' ? 0.01 : 0; if (!d) return; e.preventDefault(); e.stopPropagation(); touch(); const r = track.getBoundingClientRect(); set(Math.max(0, Math.min(1, (el.getBoundingClientRect().left + 6 - r.left) / r.width + d))); draw(); changed(); });
  };
  dragOn(tLo, inTrack, (v) => { p.lo = Math.min(v, p.hi - 0.01); });
  dragOn(tHi, inTrack, (v) => { p.hi = Math.max(v, p.lo + 0.01); });
  dragOn(tMid, inTrack, (v) => { p.mid = Math.max(0.01, Math.min(0.99, (v - p.lo) / Math.max(1e-3, p.hi - p.lo))); });
  dragOn(oLo, outTrack, (v) => { p.outLo = v; });
  dragOn(oHi, outTrack, (v) => { p.outHi = v; });
  const auto = () => {
    compute(); if (!hist) return; const tot = hist.l.reduce((a, b) => a + b, 0); const clip = tot * 0.005; let acc = 0, lo = 0, hi = 255;
    for (let i = 0; i < 256; i++) { acc += hist.l[i]; if (acc > clip) { lo = i; break; } }
    acc = 0; for (let i = 255; i >= 0; i--) { acc += hist.l[i]; if (acc > clip) { hi = i; break; } }
    touch(); p.lo = lo / 255; p.hi = Math.max(p.lo + 0.01, hi / 255); p.mid = 0.5; changed(); renderProps();
  };
  const el = h('div.lv', {}, cv, inTrack, h('div.lv-out', {}, outBar, outTrack), read,
    h('div.row', {}, btn('Auto level', auto, 'small', 'Black and white points at the darkest and lightest values that come in'),
      btn('Reset', () => { touch(); Object.assign(p, { lo: 0, mid: 0.5, hi: 1, outLo: 0, outHi: 1, inv: false }); delete p.gamma; changed(); renderProps(); }, 'small ghost')));
  const onPics = () => { if (!el.isConnected) { window.removeEventListener('sp-graph-pics', onPics); return; } compute(); draw(); };
  window.addEventListener('sp-graph-pics', onPics);
  requestAnimationFrame(() => { compute(); draw(); });
  return el;
}
/** The Curve node's editor: the input's histogram behind a square with the curve in it; click an empty place to add a point,
 *  drag points, right-click (or Delete) one to remove it, double-click it to put it back on the line. Colors get tabs for
 *  the master curve and red, green and blue ones. Reset puts the shown curve back to the straight line. */
function curveEditor(G: GraphDoc, n: GNode): HTMLElement {
  const set: CurveSet = (n.p.curve ||= {} as CurveSet); type K = 'all' | 'r' | 'g' | 'b';
  let cur: K = 'all'; let sel = -1;
  const l0 = GRAPH.linkInto(G, n.id, 'a'); const isColor = !!l0 && GRAPH.outKind(G, l0.from) === 'color';
  const pts = (): CurvePt[] => (set[cur] ||= CURVE_DEF());
  const cv = h('canvas.cv-box') as HTMLCanvasElement; const read = h('div.lv-read');
  const SZ = 240; const PAD = 8;
  const X = (x: number) => PAD + x * (SZ - 2 * PAD), Y = (y: number) => SZ - PAD - y * (SZ - 2 * PAD);
  const fromX = (px: number) => (px - PAD) / (SZ - 2 * PAD), fromY = (py: number) => (SZ - PAD - py) / (SZ - 2 * PAD);
  const colOf: Record<K, string> = { all: '#e8e8e8', r: '#ff6a5f', g: '#6adf7a', b: '#6a9bff' };
  let hist: number[] | null = null;
  const compute = () => {
    const l = GRAPH.linkInto(G, n.id, 'a'); const px = l ? gview.pixels(l.from).px : null; if (!px) { hist = null; return; }
    const H = new Array(256).fill(0); for (let i = 0; i < px.length; i += 4) H[Math.round(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2])]++; hist = H;
  };
  const draw = () => {
    const dpr = devicePixelRatio || 1; cv.width = SZ * dpr; cv.height = SZ * dpr; cv.style.width = '100%'; cv.style.aspectRatio = '1';
    const c = cv.getContext('2d')!; c.scale(dpr, dpr); c.fillStyle = '#161616'; c.fillRect(0, 0, SZ, SZ);
    if (hist) { const mx = Math.max(1, ...hist.slice(1, 255)); c.fillStyle = '#2c2c2c'; for (let i = 0; i < 256; i++) { const hh = Math.min(1, hist[i] / mx) * (SZ - 2 * PAD); c.fillRect(X(i / 255), SZ - PAD - hh, Math.max(1, (SZ - 2 * PAD) / 256), hh); } }
    c.strokeStyle = '#2a2a2a'; c.lineWidth = 1; for (let i = 0; i <= 4; i++) { c.beginPath(); c.moveTo(X(i / 4) + .5, PAD); c.lineTo(X(i / 4) + .5, SZ - PAD); c.moveTo(PAD, Y(i / 4) + .5); c.lineTo(SZ - PAD, Y(i / 4) + .5); c.stroke(); }
    c.strokeStyle = '#3a3a3a'; c.beginPath(); c.moveTo(X(0), Y(0)); c.lineTo(X(1), Y(1)); c.stroke();
    // the other channels' curves, faint, then the shown one
    for (const k of ['r', 'g', 'b', 'all'] as K[]) {
      if (k !== 'all' && !isColor) continue; const pp = set[k]; if (!pp || (k !== cur && pp.length === 2 && pp[0][1] === 0 && pp[1][1] === 1)) continue;
      c.strokeStyle = colOf[k]; c.globalAlpha = k === cur ? 1 : 0.35; c.lineWidth = k === cur ? 2 : 1; c.beginPath();
      for (let i = 0; i <= 128; i++) { const x = i / 128, y = Math.max(0, Math.min(1, curveAt(pp, x))); i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)); } c.stroke(); c.globalAlpha = 1;
    }
    pts().forEach((q, i) => { c.beginPath(); c.arc(X(q[0]), Y(q[1]), i === sel ? 5.5 : 4, 0, 7); c.fillStyle = i === sel ? colOf[cur] : '#161616'; c.fill(); c.strokeStyle = colOf[cur]; c.lineWidth = 2; c.stroke(); });
    const q = sel >= 0 ? pts()[sel] : null; read.textContent = q ? `Point ${sel + 1}:  in ${q[0].toFixed(3)}  out ${q[1].toFixed(3)}` : `${pts().length} points · click to add, right-click a point to remove`;
  };
  const at = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return { x: fromX((e.clientX - r.left) * SZ / r.width), y: fromY((e.clientY - r.top) * SZ / r.height), s: SZ / r.width }; };
  const near = (e: PointerEvent) => { const m = at(e); let b = -1, bd = 9 * m.s; pts().forEach((q, i) => { const d = Math.hypot(X(q[0]) - X(m.x), Y(q[1]) - Y(m.y)); if (d < bd) { bd = d; b = i; } }); return b; };
  const clampY = (v: number) => Math.max(0, Math.min(1, v));
  cv.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return; e.preventDefault(); cv.setPointerCapture(e.pointerId); touch(); const P = pts();
    let i = near(e); const m = at(e);
    if (i < 0) { const x = Math.max(0.005, Math.min(0.995, m.x)); P.push([x, clampY(m.y)]); P.sort((a, b) => a[0] - b[0]); i = P.findIndex((q) => q[0] === x); }
    sel = i; draw();
    const mv = (ev: PointerEvent) => {
      const p = at(ev); const q = P[sel]; const last = sel === 0 || sel === P.length - 1;
      if (!last) q[0] = Math.max(P[sel - 1][0] + 0.01, Math.min(P[sel + 1][0] - 0.01, p.x));
      q[1] = clampY(p.y); draw(); changed();
    };
    const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); changed(); };
    cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up);
  });
  cv.addEventListener('contextmenu', (e) => { e.preventDefault(); const P = pts(); const i = near(e as any); if (i > 0 && i < P.length - 1) { touch(); P.splice(i, 1); sel = -1; draw(); changed(); } });
  cv.addEventListener('dblclick', (e) => { const i = near(e as any); if (i >= 0) { touch(); const P = pts(); P[i][1] = i === 0 ? 0 : i === P.length - 1 ? 1 : P[i][0]; draw(); changed(); } });
  cv.tabIndex = 0;
  cv.addEventListener('keydown', (e) => { const P = pts(); if ((e.key === 'Delete' || e.key === 'Backspace') && sel > 0 && sel < P.length - 1) { e.preventDefault(); e.stopPropagation(); touch(); P.splice(sel, 1); sel = -1; draw(); changed(); } });
  const tabs = isColor ? h('div.cv-tabs', {}, ...(['all', 'r', 'g', 'b'] as K[]).map((k) => { const b = h('button.cv-tab' + (k === cur ? '.on' : ''), { type: 'button', text: k === 'all' ? 'All' : k.toUpperCase(), title: k === 'all' ? 'The curve for every channel' : 'Only the ' + { r: 'red', g: 'green', b: 'blue' }[k] + ' channel, after the main curve' });
    b.style.setProperty('--cc', colOf[k]); b.addEventListener('click', () => { cur = k; sel = -1; tabs.querySelectorAll('.cv-tab').forEach((x) => x.classList.toggle('on', x === b)); draw(); }); return b; })) : null;
  const el = h('div.lv', {}, ...(tabs ? [tabs] : []), cv, read, h('div.row', {}, btn('Reset', () => { touch(); set[cur] = CURVE_DEF(); sel = -1; draw(); changed(); }, 'small ghost', 'Put this curve back to a straight line'), btn('Reset all', () => { touch(); for (const k of ['all', 'r', 'g', 'b'] as K[]) delete set[k]; sel = -1; draw(); changed(); }, 'small ghost')));
  const onPics = () => { if (!el.isConnected) { window.removeEventListener('sp-graph-pics', onPics); return; } compute(); draw(); };
  window.addEventListener('sp-graph-pics', onPics); requestAnimationFrame(() => { compute(); draw(); });
  return el;
}
/** A Material Graph material: a plain base under one Graph layer (the base keeps the channels the graph leaves out). */
export function graphDoc(name: string, build?: (g: GraphDoc) => void): MatDoc {
  const d = newDoc(name); d.graph = true; const L = newLayer('graph', { name: 'Graph' });
  if (build) { const g: GraphDoc = { nodes: [], links: [], next: 1 }; build(g); L.p.graph = g; } else L.p.graph = newGraph();
  d.layers.push(L); return d;
}
/** The Material Graph workspace (File › Material Graph, the start screen): the graph fills the top, the 3D preview
 *  and the tile sit under it (like Substance Designer), the node settings in Properties. It is Material Lab's engine,
 *  files and Library underneath, so a graph material saves, exports and paints like any other. */
export async function openMaterialGraph(doc?: MatDoc | null) { await openMatLab(doc || graphDoc('Graph material')); }
/** Back to the graph you were working on (or its draft). */
export async function continueMaterialGraph() { await openMatLab(null, null, null, false, 'graph'); }
/** Starting points for Material Graph (the start screen). */
/** A built-in procedural material opened as a Material Graph (its settings as Parameters), to change and save. */
export async function openBuiltinGraph(id: string, params?: Record<string, any>) {
  let d: MatDoc; try { d = procToGraph(id, params); } catch (e: any) { toast('This material can’t be opened as a graph: ' + e.message, 'bad'); return; }
  await openMaterialGraph(d);
  // the cards are laid out by depth; once they are drawn (their real sizes known) they are spaced out with the look's gap
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (ML.doc === d && gview) { gview.spaceOut(null, false); gview.frame(); }
}
export const GRAPH_TEMPLATES: { id: string; name: string; desc: string; make: () => MatDoc }[] = [
  { id: 'blank', name: 'Blank graph', desc: 'Only the Material output', make: () => graphDoc('Graph material', (g) => { newNode(g, 'output', 520, 40); }) },
  { id: 'tiles', name: 'Tiles', desc: 'A tile pattern through a gradient into the color and the height', make: () => graphDoc('Tiles', (g) => { Object.assign(g, newGraph()); }) },
  { id: 'cracked', name: 'Cracked earth', desc: 'Clouds and cracks blended into the height, colored through a gradient', make: () => graphDoc('Cracked earth', (g) => {
    const c = newNode(g, 'gen', 0, 0, { gen: { id: 'clouds', p: {} } }); const k = newNode(g, 'gen', 0, 260, { gen: { id: 'cracks', p: {} } });
    const b = newNode(g, 'blend', 240, 100, { mode: 1, amount: 1 }); const gm = newNode(g, 'gradmap', 480, -60, { stops: [[0, '#2b1d14'], [0.55, '#7a5a3c'], [1, '#c9a77a']] });
    const v = newNode(g, 'value', 480, 300, { v: 0.85 }); const o = newNode(g, 'output', 740, 60);
    g.links.push({ from: c.id, to: b.id, in: 'a' }, { from: k.id, to: b.id, in: 'b' }, { from: b.id, to: gm.id, in: 'a' }, { from: gm.id, to: o.id, in: 'color' }, { from: b.id, to: o.id, in: 'height' }, { from: v.id, to: o.id, in: 'rough' });
  }) },
  { id: 'fabric', name: 'Woven fabric (splines)', desc: 'A plain weave from splines: indigo warp and cream weft threads (two Spline Weave nodes: weft and warp, over and under from their point heights) laid out as yarn by Spline Mappers, the top thread chosen by Height blend', make: () => graphDoc('Woven fabric', (g) => {
    // Spline Weave makes the threads (their point heights take them over and under); weft and warp apart, for their colors
    const wf = newNode(g, 'splweave', 0, -140, { which: 1, t: 0.048, prevPts: false }); wf.name = 'Weft threads';
    const wp = newNode(g, 'splweave', 0, 220, { which: 2, t: 0.048, prevPts: false }); wp.name = 'Warp threads';
    // the yarn's twist: diagonal lines along each thread
    const ply = newNode(g, 'crosshatch', 0, 40, { count: 3, n: 1, size: 0.55, soft: 0.9, rnd: 0.25 });
    const map = (y: number) => newNode(g, 'splmapg', 260, y, { out: 1, shape: 1, thMode: 1, thMul: 1, cylK: 0.3, splK: 0.62, inK: 0.04, segs: 96, ux: 1 });
    const mw = map(-140), mp = map(220);
    const top = newNode(g, 'hblend', 520, 40, { off: 0.5, con: 1 });              // the higher thread wins
    const mask = newNode(g, 'hblend', 520, 260, { off: 0.5, con: 0.85, out: 1 });   // where the weft is on top
    const fuzz = newNode(g, 'fibers4', 520, -200, { count: 28, size: 0.12, soft: 0.6 });
    const hgt = newNode(g, 'blend', 760, 40, { mode: 2, amount: 0.06 });          // a little fuzz on the yarn
    const indigo = newNode(g, 'gradmap', 760, 300, { stops: [[0, '#0c1424'], [0.55, '#1f3558'], [1, '#4d6f9c']] });
    const cream = newNode(g, 'gradmap', 760, 520, { stops: [[0, '#2a2620'], [0.55, '#9b9180'], [1, '#e2dccb']] });
    const col = newNode(g, 'blend', 1000, 380, { mode: 0, amount: 1 });
    const rough = newNode(g, 'levels', 1000, 120, { outLo: 0.95, outHi: 0.72 });
    const o = newNode(g, 'output', 1240, 160);
    g.links.push({ from: wf.id, to: mw.id, in: 's' }, { from: wp.id, to: mp.id, in: 's' }, { from: ply.id, to: mw.id, in: 'hm' }, { from: ply.id, to: mp.id, in: 'hm' },
      { from: mw.id, to: top.id, in: 'a' }, { from: mp.id, to: top.id, in: 'b' }, { from: mw.id, to: mask.id, in: 'a' }, { from: mp.id, to: mask.id, in: 'b' },
      { from: top.id, to: hgt.id, in: 'a' }, { from: fuzz.id, to: hgt.id, in: 'b' },
      { from: mp.id, to: indigo.id, in: 'a' }, { from: mw.id, to: cream.id, in: 'a' }, { from: indigo.id, to: col.id, in: 'a' }, { from: cream.id, to: col.id, in: 'b' }, { from: mask.id, to: col.id, in: 'm' },
      { from: hgt.id, to: rough.id, in: 'a' }, { from: col.id, to: o.id, in: 'color' }, { from: hgt.id, to: o.id, in: 'height' }, { from: rough.id, to: o.id, in: 'rough' });
  }) },
  { id: 'rust', name: 'Rusty metal', desc: 'Grunge decides where rust eats the bare metal: color, metallic and roughness from one mask', make: () => graphDoc('Rusty metal', (g) => {
    const n = newNode(g, 'gen', 0, 60, { gen: { id: 'grunge', p: {} } }); const m = newNode(g, 'levels', 220, 60, { lo: 0.35, hi: 0.65 });
    const metal = newNode(g, 'color', 220, -220, { c: '#b9bcc0' }); const rust = newNode(g, 'gen', 0, -220, { gen: { id: 'clouds', p: {} } });
    const rc = newNode(g, 'gradmap', 220, -470, { stops: [[0, '#4a1d0c'], [1, '#b0521f']] });
    const col = newNode(g, 'blend', 480, -220, { mode: 0, amount: 1 }); const inv = newNode(g, 'invert', 480, 140);
    const r = newNode(g, 'levels', 480, 380, { outLo: 0.35, outHi: 0.9 }); const o = newNode(g, 'output', 760, 0);
    g.links.push({ from: n.id, to: m.id, in: 'a' }, { from: rust.id, to: rc.id, in: 'a' }, { from: metal.id, to: col.id, in: 'a' }, { from: rc.id, to: col.id, in: 'b' }, { from: m.id, to: col.id, in: 'm' },
      { from: col.id, to: o.id, in: 'color' }, { from: m.id, to: inv.id, in: 'a' }, { from: inv.id, to: o.id, in: 'metal' }, { from: m.id, to: r.id, in: 'a' }, { from: r.id, to: o.id, in: 'rough' });
  }) },
  ...SIM_GRAPHS.map((t) => ({ id: t.id, name: t.name, desc: t.desc, make: () => { const d = graphDoc(t.name, t.make); d.relief = t.relief; return d; } })),
];
/** What kind of material the draft is (for the start screen's Continue). */
/** Whether a workspace has a material to continue (open in it, waiting, or kept as its draft). */
export function canContinue(k: Kind) { return (ML.doc && kindOf(ML.doc) === k) || !!parked[k] || !!loadDraft(k); }
/** @deprecated: the kind of the Material Lab draft; use canContinue. */
export function draftKind(): Kind | null { return canContinue('stack') ? 'stack' : canContinue('graph') ? 'graph' : null; }
/** Mark the workspace on the page: Material Graph or Material Lab. */
function markMode() {
  const g = isGraphDoc(); setDockApp(g ? 'graph' : 'main'); overlay.dataset.mode = g ? 'graph' : 'lab'; side.dataset.mode = g ? 'graph' : 'lab'; document.body.classList.toggle('mg-on', g);
  side.setAttribute('aria-label', g ? 'Material Graph properties' : 'Material Lab layers and properties');
  if (g) { const L = ML.doc!.layers.find((x) => x.type === 'graph') || (() => { const x = newLayer('graph', { name: 'Graph' }); x.p.graph = newGraph(); ML.doc!.layers.push(x); return x; })(); openGraph(L); }
}

/** The views, as in Texture Painting: F1 both, F2 the tile (2D), F3 the 3D preview, F4 swaps the two sides (F2 only
 *  with the pointer over the previews: elsewhere it renames). */
function setView(v: typeof ML.view) { ML.view = v; keepView(); layoutViews(); renderTop(); requestRender(); }
function swapViews() { ML.swap = !ML.swap; keepView(); if (ML.view !== 'split') ML.view = 'split'; layoutViews(); renderTop(); requestRender(); }
const isGraphDoc = () => !!ML.doc?.graph;
let splits: { apply(): void }[] = [];
function layoutViews() { splits.forEach((x) => x.apply()); overlay.dataset.view = ML.view; if (ML.swap) overlay.dataset.swap = '1'; else delete overlay.dataset.swap; window.dispatchEvent(new Event('resize')); requestRender(); }
function updStat(n: number) { statEl.textContent = `${ML.buildMs} ms · ${n >= 1024 ? n / 1024 + 'K' : n}`; }

// ---------------------------------------------------------------- layers list
const LICON: Record<LType, string> = { material: 'sphere', image: 'texture', paint: 'brush', scatter: 'particle', fill: 'fillLayer', graph: 'nodes', instance: 'link', transform: 'gzMove', chswitch: 'link', colorize: 'palette', levels: 'levels', hsl: 'palette', variation: 'gen', blur: 'filter', warp: 'filter', slopeblur: 'ppDrop', pertile: 'grid', grow: 'raised', bevel: 'raised', mirror: 'mirrorH' };
const layerName = (uid: number | undefined) => ML.doc?.layers.find((x) => x.uid === uid)?.name;
/** The layer row's second line: what it is, and the warnings and notes about it. */
function rowSub(L: MLayer) {
  const d = ML.doc!;
  return sub(L) + (L.mask.type !== 'none' && !(L.type === 'instance' && L.p.maskFrom !== 'own') ? ' · masked' : '') + (L.opacity < 1 ? ` · ${Math.round(L.opacity * 100)}%` : '')
    + (brokenRefs(d, L).length ? ' · ⚠ missing link' : '') + (!L.on && usersOf(d, L.uid).length ? ' · source' : '');
}
function sub(L: MLayer) {
  if (L.type === 'instance') return 'Instance Link of ' + (layerName(L.p.of?.uid ?? L.p.of) || '…');
  if (L.type === 'graph') return 'Graph · ' + (L.p.graph?.nodes.length ?? 0) + ' nodes';
  if (L.type === 'fill') return L.p.patFrom === 'layer' ? 'Fill · pattern of ' + (layerName(L.p.ref?.uid) || '…') : GEN_BY.get(L.p.gen?.id)?.name || 'Fill';
  if (L.type === 'image') return 'Image · ' + (L.p.picName || 'no picture yet');
  if (L.type === 'scatter') return 'Scatter · ' + (L.p.src === 'pic' ? L.p.picName || 'no picture yet' : ['discs', 'leaves', 'pebbles'][L.p.shape ?? 1]);
  if (L.type === 'paint') return 'Paint · ' + (L.p.strokes?.length || 0) + ' strokes';
  if (L.type === 'material') return L.p.src === 'lib' ? (library.index?.materials.find((m) => m.id === L.p.libId)?.name || 'Library material') : L.p.src === 'proc' ? (PROC_DEFS.find((d) => d.id === L.p.procId)?.name || 'Procedural') : 'Plain';
  return LTYPE.get(L.type)!.label;
}
let dragUid: number | null = null;
function renderLayers() {
  const d = ML.doc!; const rows: HTMLElement[] = [];
  for (let i = d.layers.length - 1; i >= 0; i--) {
    const L = d.layers[i];
    const eye = h('button.ib' + (L.on ? '' : '.off'), { type: 'button', title: L.on ? 'Hide' : 'Show', html: icon(L.on ? 'eye' : 'eyeOff', 14), onclick: (e: Event) => { e.stopPropagation(); touch(); L.on = !L.on; changed(); renderLayers(); } });
    const pk = picking ? (picking.ok.has(L.uid) ? '.pickable' : L.uid === picking.home ? '.pick-home' : '.nopick') : '';
    const row = h('div.ml-row' + (ML.sel === L.uid ? '.on' : '') + (L.on ? '' : '.hid') + pk, { draggable: picking ? 'false' : 'true', 'data-uid': L.uid, onclick: () => {
      if (picking) { if (picking.ok.has(L.uid)) { const p = picking; picking = null; p.done(L.uid); hiRow(null); } else toast(L.uid === picking.home ? 'Pick a layer below this one (Esc cancels)' : 'Only layers below it can be used: pick one under it'); return; }
      ML.sel = L.uid; if (ML.graphOf != null && ML.graphOf !== L.uid) closeGraph(); renderLayers(); renderProps(); if (ML.solo || ML.maskView || ML.compare) rebuild(); } },
      eye, h('span.ml-ic', { html: icon(LICON[L.type] || 'texset', 16) }),
      h('div.ml-rt', {}, h('div.ml-rn', { text: L.name }), h('div.ml-rs', { text: rowSub(L) })));
    if (picking) { row.addEventListener('pointerenter', () => { if (picking?.ok.has(L.uid)) hiRow(L.uid); }); row.addEventListener('pointerleave', () => hiRow(null)); }
    row.addEventListener('dblclick', () => { if (!picking) renameLayer(L, row); });
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); if (picking) { endPick(); return; } ML.sel = L.uid; renderLayers(); renderProps();
      showMenu([{ label: 'Rename', run: () => renameLayer(L, row) }, { label: 'Duplicate', run: duplicate }, { label: 'Create Instance Link', run: () => instanceOf(L) }, { label: L.on ? 'Hide' : 'Show', run: () => { touch(); L.on = !L.on; changed(); renderLayers(); } }, { sep: true }, { label: 'Delete', run: removeSel }], e.clientX, e.clientY); });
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
  layersEl.classList.toggle('picking', !!picking);
  layersEl.replaceChildren(...rows, picking ? h('div.ml-hint.pick', { text: `Click a layer below ${ML.doc!.layers.find((x) => x.uid === picking!.home)?.name || 'it'} to use it · Esc cancels` })
    : h('div.ml-hint', { text: 'Drag Library materials here from Assets. Right-click a layer for more.' }));
}
function renameLayer(L: MLayer, _row?: HTMLElement) {
  // the row on screen now: a click (or the right-click) draws the list again first, so the row the event came from
  // is gone by the time this runs
  const row = layersEl.querySelector(`.ml-row[data-uid="${L.uid}"]`) as HTMLElement | null; const nm = row?.querySelector('.ml-rn'); if (!row || !nm) return;
  const inp = h('input.ml-ren', { type: 'text', value: L.name, spellcheck: 'false' }) as HTMLInputElement; nm.replaceWith(inp); row.draggable = false; inp.focus(); inp.select();
  for (const ev of ['click', 'dblclick', 'pointerdown', 'mousedown']) inp.addEventListener(ev, (e) => e.stopPropagation());
  // once only: drawing the list again takes the box away, and a focused box taken away fires blur a second time
  let over = false;
  const done = () => { if (over) return; over = true; const v = inp.value.trim(); if (v && v !== L.name) { touch(); (ML.doc!.layers.find((x) => x.uid === L.uid) || L).name = v; changed(); } renderLayers(); };
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = L.name; inp.blur(); } });
  inp.addEventListener('blur', done);
}
const selLayer = () => ML.doc?.layers.find((L) => L.uid === ML.sel) || null;
function insert(L: MLayer) {
  const d = ML.doc!; touch(); const i = d.layers.findIndex((x) => x.uid === ML.sel);
  d.layers.splice(i < 0 ? d.layers.length : i + 1, 0, L); ML.sel = L.uid; changed(true);
}
/** An instance of `L` right above it: it follows every change to L, with its own channels, blending and mask. */
function instanceOf(L: MLayer) {
  const base = instanceBase(ML.doc!, L) || L;
  const I = newLayer('instance', { name: base.name + ' link', ch: { ...L.ch }, blend: L.blend, opacity: L.opacity });
  I.p.of = { uid: L.uid, out: 'shape' }; ML.sel = L.uid; insert(I);
}
function duplicate() { const L = selLayer(); if (!L) return; const c: MLayer = JSON.parse(JSON.stringify(L)); c.uid = Date.now() % 1e9 + Math.floor(Math.random() * 1000); c.name = L.name + ' copy'; insert(c); }
function removeSel() { const d = ML.doc!; const i = d.layers.findIndex((x) => x.uid === ML.sel); if (i < 0) return; touch();
  const users = usersOf(d, d.layers[i].uid); if (users.length) toast(`${users.map((x) => x.name).join(', ')} used it: ${users.length > 1 ? 'their links are' : 'its link is'} missing now (Ctrl+Z brings it back)`);
  d.layers.splice(i, 1); ML.sel = d.layers[Math.min(i, d.layers.length - 1)]?.uid ?? null; changed(true); }
function dropAsset(id: string) {
  const im = [...(library.index?.decals || []), ...(library.index?.alphas || [])].find((x) => x.id === id);
  if (im) { insert(imageLayer({ id: im.id, name: im.name, url: api.libUrl(im.path) })); return; }
  const m = library.index?.materials.find((x) => x.id === id); if (!m) { toast('Materials and pictures (decals, alphas) can be dropped here', 'bad'); return; }
  const L = newLayer('material', { name: m.name });
  if ((m as any).stack) { toast('Material Lab materials open with Edit in Material Lab (right-click it)', 'bad'); return; }
  if ((m as any).proc) Object.assign(L.p, { src: 'proc', procId: (m as any).proc, procParams: {} }); else Object.assign(L.p, { src: 'lib', libId: m.id });
  insert(L);
}

// ---------------------------------------------------------------- pictures (Image to material, Scatter)
type Pic = { id: string; name: string; url: string };
function imageLayer(pic: Pic): MLayer { const L = newLayer('image', { name: pic.name }); Object.assign(L.p, { picId: pic.id, picName: pic.name, picUrl: pic.url }); return L; }
/** A picture from your computer: kept in the Library (Custom Imports › Decals), so saved materials find it again. */
async function uploadPicture(f: File): Promise<Pic | null> {
  const name = f.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Picture'; const ext = (f.name.split('.').pop() || 'png').toLowerCase(); const fname = name + '.' + ext;
  try {
    const r = await fetch('/api/import', { method: 'PUT', body: f, headers: { 'X-Import-Kind': encodeURIComponent('Decals'), 'X-Import-Folder': '', 'X-Import-Name': encodeURIComponent(fname) } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    await loadLibrary(true);
    const im = (library.index?.decals || []).find((x) => x.path.replace(/\\/g, '/').endsWith('/' + fname)) || (library.index?.decals || []).find((x) => x.name === name);
    if (im) return { id: im.id, name: im.name, url: api.libUrl(im.path) };
  } catch (e: any) { toast('Could not keep the picture in the Library (' + (e.message || e) + '); it is used for now only', 'bad'); }
  return { id: '', name, url: URL.createObjectURL(f) };
}
function chooseFile(): Promise<File | null> {
  return new Promise((res) => { const i = h('input', { type: 'file', accept: 'image/*' }) as HTMLInputElement; i.addEventListener('change', () => res(i.files?.[0] || null)); i.click(); });
}
async function imageFromFile(f: File) { toast('Adding ' + f.name + '…'); const pic = await uploadPicture(f); if (pic) insert(imageLayer(pic)); }
/** Pick a picture: the Library's decals and alphas, or one from your computer. */
function pickPicture(anchor: HTMLElement | null, pick: (p: Pic) => void) {
  const ims = [...(library.index?.decals || []).map((x) => ({ x, cat: 'Decals' })), ...(library.index?.alphas || []).map((x) => ({ x, cat: 'Alphas' }))];
  const cards = [{ id: '__file', name: 'From a file…', cat: 'Your computer', title: 'A photo or picture from your computer (it is kept in the Library)', img: () => null as string | null },
    ...ims.map(({ x, cat }) => ({ id: x.id, name: x.name, cat, img: () => api.libUrl(x.preview || x.path) }))];
  pickerPanel('Pictures', anchor, cards, async (id) => {
    if (id === '__file') { const f = await chooseFile(); if (!f) return; toast('Adding ' + f.name + '…'); const pic = await uploadPicture(f); if (pic) pick(pic); return; }
    const x = ims.find((y) => y.x.id === id)!.x; pick({ id: x.id, name: x.name, url: api.libUrl(x.path) });
  });
}
function picButton(L: MLayer): HTMLElement {
  return h('button.ml-genpick', { type: 'button', title: 'Choose another picture', onclick: (e: Event) => pickPicture(e.currentTarget as HTMLElement, (pic) => { touch(); Object.assign(L.p, { picId: pic.id, picName: pic.name, picUrl: pic.url }); if (L.type === 'image') L.name = pic.name; changed(); renderProps(); renderLayers(); }) },
    L.p.picUrl ? h('img', { src: L.p.picUrl, alt: '' }) : h('span.ml-noimg'), h('span', {}, h('b', { text: L.p.picName || 'Choose a picture…' }), h('small', { text: 'Drop a photo on the view, or pick one' })), h('span.ml-chev', { html: icon('chevronDown', 12) }));
}

// ---------------------------------------------------------------- add menu
/** The Add panel: every kind of layer as a card (its picture where one exists, else its icon), with a search over
 * names, descriptions and groups. Generators and procedurals are added straight away, already chosen. */
function addMenu(anchor: HTMLElement) {
  type Card = Parameters<typeof pickerPanel>[2][number] & { run: () => void };
  const cards: Card[] = [];
  const add = (cat: string, id: string, name: string, run: () => void, o: { img?: () => string | null; icon?: string; title?: string } = {}) =>
    cards.push({ id, name, cat, run, img: o.img || (() => null), icon: o.icon, title: o.title });
  add('Layers', 'plain', 'Plain material', () => insert(newLayer('material', { name: 'Material' })), { icon: 'sphere', title: 'One color, roughness, metallic and height' });
  add('Layers', 'image', 'Image to material…', () => pickPicture(null, (pic) => insert(imageLayer(pic))), { icon: 'texture', title: 'A photo made into a tiling material' });
  add('Layers', 'scatter', 'Scatter', () => insert(newLayer('scatter', { name: 'Scatter' })), { icon: 'particle', title: 'Shapes or pictures strewn over the material' });
  add('Layers', 'paint', 'Paint layer', () => insert(newLayer('paint', { name: 'Paint' })), { icon: 'brush', title: 'Paint on the tile or the preview' });
  add('Layers', 'instance', 'Instance Link of the selected layer', () => { const L = selLayer(); if (L) instanceOf(L); else toast('Select the layer to repeat first'); }, { icon: 'link', title: 'Repeats the selected layer and follows every change to it, with its own channels, blending and mask' });
  for (const d of PROC_DEFS) {
    const m = library.index?.materials.find((x) => x.id === 'mat:proc/' + d.id);
    add('Built-in procedurals', 'proc:' + d.id, d.name, () => { const L = newLayer('material', { name: d.name }); Object.assign(L.p, { src: 'proc', procId: d.id, procParams: {} }); insert(L); }, { img: () => (m ? matThumb(m) : null), icon: 'sphere', title: d.desc });
  }
  for (const g of GENS) add('Generators · ' + g.cat, 'gen:' + g.id, g.name, () => { const L = newLayer('fill', { name: g.name }); L.p.gen = { id: g.id, p: genDefaults(g.id) }; insert(L); }, { img: () => genPic(g.id), title: 'Fill: ' + g.desc });
  for (const t of LTYPES.filter((x) => x.cat === 'Filter')) add('Filters', 'f:' + t.type, t.label, () => insert(newLayer(t.type)), { icon: LICON[t.type], title: t.desc });
  WEAR.forEach((w, i) => add('Wear & weather', 'w:' + i, w.name, () => insert(w.make()), { icon: w.icon, title: w.desc }));
  for (const m of (library.index?.materials || []).filter((x) => !(x as any).proc))
    add('Library materials', 'lib:' + m.id, m.name, () => { const L = newLayer('material', { name: m.name }); Object.assign(L.p, { src: 'lib', libId: m.id }); insert(L); }, { img: () => matThumb(m), icon: 'sphere', title: 'Library material: its pictures repeated' });
  pickerPanel('Add a layer', anchor, cards, (id) => cards.find((c) => c.id === id)?.run(), { wide: true });
}
/** Wear layers: materials with a mask that follows the surface (edges, cavities, low or high spots). */
const WEAR: { name: string; icon: string; desc: string; make: () => MLayer }[] = [
  { name: 'Edge wear', icon: 'raised', desc: 'Bare metal on the raised edges', make: () => { const L = newLayer('material', { name: 'Edge wear' }); Object.assign(L.p, { color: '#b9b9b9', rough: 0.3, metal: 1 }); L.ch.height = false; L.mask = { ...noMask(), type: 'edges', lo: 0.05, hi: 0.35, breakup: 0.6, bscale: 12 }; return L; } },
  { name: 'Dirt in cavities', icon: 'sunk', desc: 'Dark grime in the creases and gaps', make: () => { const L = newLayer('material', { name: 'Dirt' }); Object.assign(L.p, { color: '#2e261c', rough: 0.9, metal: 0 }); L.ch.height = false; L.ch.metal = true; L.opacity = 0.85; L.mask = { ...noMask(), type: 'cavity', lo: 0.05, hi: 0.5, breakup: 0.5, bscale: 6 }; return L; } },
  { name: 'Dust on top', icon: 'ppGrit', desc: 'Light dust where the surface is high', make: () => { const L = newLayer('material', { name: 'Dust' }); Object.assign(L.p, { color: '#b8b0a2', rough: 0.95, metal: 0 }); L.ch.height = false; L.opacity = 0.6; L.mask = { ...noMask(), type: 'height', lo: 0.5, hi: 0.9, breakup: 0.7, bscale: 8 }; return L; } },
  { name: 'Rust patches', icon: 'ppBurn', desc: 'Rust in blotches and creases', make: () => { const L = newLayer('fill', { name: 'Rust' }); L.p.gen = { id: 'grunge', p: genDefaults('grunge') }; Object.assign(L.p, { colA: '#3b1d0e', colB: '#9a4a1c', roughA: 0.95, roughB: 0.8, hA: 0.5, hB: 0.53 }); L.ch.metal = true; L.p.metalA = 0; L.p.metalB = 0; L.mask = { ...noMask(), type: 'gen', gen: { id: 'stain', p: genDefaults('stain') }, lo: 0.3, hi: 0.6, breakup: 0.4, bscale: 10 }; return L; } },
  { name: 'Puddles', icon: 'ppPool', desc: 'Water filling the low spots', make: () => { const L = newLayer('material', { name: 'Puddles' }); Object.assign(L.p, { color: '#1c1c1c', rough: 0.04, metal: 0, height: 0.3 }); L.blend = 5; L.ch.color = true; L.mask = { ...noMask(), type: 'height', lo: 0.1, hi: 0.4, invert: true, breakup: 0.3, bscale: 4 }; return L; } },
  { name: 'Moss', icon: 'ppBranch', desc: 'Moss in the low, sheltered spots', make: () => { const L = newLayer('fill', { name: 'Moss' }); L.p.gen = { id: 'fractal', p: { ...genDefaults('fractal'), scale: 24 } }; Object.assign(L.p, { colA: '#26331a', colB: '#5f7a2c', roughA: 0.95, roughB: 0.85, hA: 0.5, hB: 0.62 }); L.mask = { ...noMask(), type: 'cavity', lo: 0.0, hi: 0.4, breakup: 0.6, bscale: 7 }; return L; } },
];

// pictures of generators (gray tiles) for the pickers
const genPics = new Map<string, string>(); let picRT: RT | null = null;
const copyGrey = passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(clamp(texture2D(uA, vUv).rgb, 0.0, 1.0), 1.0); }`, { uA: { value: null } });
function genPic(id: string, p?: Record<string, any>): string {
  const k = id + (p ? JSON.stringify(p) : ''); const c = genPics.get(k); if (c) return c;
  const def: ProcDef = { id: 'genpic', name: '', group: '', desc: '', params: [], build: (_q, g: Graph) => { const v = buildGen(g, { id, p: p || genDefaults(id) }); return { color: v, rough: v, height: v, metal: v, normal: v, ao: v }; } };
  const maps = evaluate(def, {}, 96); if (!picRT) picRT = makeRT(96, 96);
  copyGrey.uniforms.uA.value = maps.color.texture; pass(copyGrey, picRT); copyGrey.uniforms.uA.value = null; disposeMaps(maps);
  const url = pixelsToCanvas(readRT(picRT, 96, 96), 96, 96).toDataURL(); genPics.set(k, url); return url;
}
/** A card's picture in a frame that shows the icon (shimmering) until the picture is drawn. */
function pic(src: string, ic?: string) {
  const f = h('span.ml-pic'); if (ic) f.innerHTML = icon(ic, 26);
  f.append(h('img', { src, alt: '', loading: 'lazy' })); return f;
}
function pickerPanel(title: string, anchor: HTMLElement | null, cards: { id: string; name: string; img: () => string | null; cat?: string; title?: string; icon?: string }[], pick: (id: string) => void, o: { wide?: boolean } = {}) {
  document.querySelector('.ml-picker')?.remove();
  const close = () => { pane.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); };
  const search = h('input.ml-search', { type: 'search', placeholder: 'Search', 'aria-label': 'Search' }) as HTMLInputElement;
  const grid = h('div.ml-grid');
  const fill = () => {
    const q = search.value.trim().toLowerCase(); const groups = new Map<string, typeof cards>();
    // every word typed has to be found in the name, the description or the group
    const words = q.split(/\s+/).filter(Boolean); const hit = (c: (typeof cards)[number]) => { const t = (c.name + ' ' + (c.title || '') + ' ' + (c.cat || '')).toLowerCase(); return words.every((w) => t.includes(w)); };
    for (const c of cards) if (!words.length || hit(c)) { const g = c.cat || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(c); }
    const kids: HTMLElement[] = [];
    for (const [g, cs] of groups) {
      if (g) kids.push(h('div.ml-gh', { text: g }));
      kids.push(h('div.ml-gg', {}, ...cs.map((c) => { const im = c.img(); return h('button.ml-card', { type: 'button', title: c.title || c.name, onclick: () => { close(); pick(c.id); } }, im ? pic(im, c.icon) : c.icon ? h('span.ml-noimg.ml-icard', { html: icon(c.icon, 30) }) : h('span.ml-noimg'), h('span', { text: c.name })); })));
    }
    if (!kids.length) kids.push(h('div.ml-none', { text: 'Nothing called “' + search.value.trim() + '”' }));
    grid.replaceChildren(...kids);
  };
  search.addEventListener('input', fill); search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') (grid.querySelector('.ml-card') as HTMLElement | null)?.click(); });
  const pane = h('div.ml-picker' + (o.wide ? '.wide' : ''), { role: 'dialog', 'aria-label': title }, h('div.ml-pk-head', {}, h('b', { text: title }), search, iconBtn('close', 'Close', close)), grid);
  document.body.append(pane);
  const r = (anchor || side).getBoundingClientRect();
  const place = () => { pane.style.top = Math.max(8, Math.min(innerHeight - pane.offsetHeight - 8, r.top)) + 'px'; pane.style.left = Math.max(8, r.left - pane.offsetWidth - 10) + 'px'; };
  const away = (e: Event) => { if (!pane.contains(e.target as Node)) close(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc, true); }, 0);
  fill(); place(); search.focus();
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
/** Where a group of settings lives, so one of them can be exposed in the Settings panel. */
type XCtx = { uid: number; node?: number; gen?: boolean };
/**
 * A procedural material as a slot (like a fill layer's material slot): its picture, name and kind. Click it to pick
 * another in the floating material picker (with pictures, grouped like the Assets panel).
 */
export function procMaterialSlot(get: () => string, set: (id: string) => void, label = 'Material'): HTMLElement {
  const id = get() || PROC_DEFS[0]?.id; const d = PROC_DEFS.find((x) => x.id === id);
  const thumbOf = (pid: string) => matThumb(library.index?.materials.find((m) => m.id === 'mat:proc/' + pid) as any) || null;
  const tu = d ? thumbOf(d.id) : null;
  const slot = h('div.slot.mat.pick', { role: 'button', tabindex: 0, title: 'Click to pick another material' },
    h('span.slot-thumb', {}, tu ? h('img', { src: tu, alt: '' }) : h('span', { html: icon('sphere', 18) })),
    h('div.slot-text', {}, h('div.slot-name', { text: d?.name || 'Material' }), h('div.slot-sub', { text: d ? 'Procedural · ' + d.group : 'Click to pick one' })),
    h('span.slot-more', { html: icon('chevronDown', 11) }));
  const open = () => openPicker(slot, { title: label, current: id, tabs: true,
    items: PROC_DEFS.map((x) => ({ id: x.id, name: x.name, group: x.group, thumb: thumbOf(x.id), icon: 'sphere', title: x.desc })), onPick: (v) => set(v) });
  slot.addEventListener('click', open); slot.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  return h('div.ml-matslot', {}, h('div.ml-sub', { text: label }), slot);
}
function controls(ps: PSpec[], obj: Record<string, any>, after?: () => void, structural = false, xc?: XCtx): HTMLElement[] {
  const out: HTMLElement[] = []; let group = '';
  const shown = () => ps.map((x) => (!x.show || x.show(obj) ? 1 : 0)).join('');
  for (const s of ps) {
    if (s.show && !s.show(obj)) continue;
    if (s.group && s.group !== group) { group = s.group; out.push(h('div.ml-sub', { text: s.group })); }
    // the Y of an X / Y pair follows X while it is unset
    const xOf = ps.find((x) => x.pairY === s.k);
    const get = () => obj[s.k] ?? (xOf ? obj[xOf.k] ?? xOf.def : s.def);
    // the panel is built again only when the change shows or hides settings (or picks a new source): rebuilding it
    // under a slider being dragged would end the drag
    const slide = s.kind === 'num' || s.kind === 'int' || s.kind === 'angle' || s.kind === 'color';
    const set = (v: any) => { const was = shown(); touch(); obj[s.k] = v; changed(); after?.(); if (ML.doc?.exposed?.length) refreshWidgets(); if ((structural && !slide) || shown() !== was) renderPropsSoon(); };
    if (s.kind === 'num' || s.kind === 'int' || s.kind === 'angle') out.push(slider({ label: s.label, min: s.min ?? 0, max: s.max ?? 1, step: s.step ?? (s.kind === 'int' ? 1 : 0.001), def: xOf ? undefined : s.def, title: s.title, get, set: (v: number) => set(s.kind === 'int' ? Math.round(v) : v), fmt: s.kind === 'angle' ? (v: number) => v.toFixed(1) + '°' : undefined,
      // the pair's lock: closed while Y is unset; opening it gives Y the X value to start from
      lock: s.pairY ? { get: () => obj[s.pairY!] == null, set: (on: boolean) => { touch(); if (on) delete obj[s.pairY!]; else obj[s.pairY!] = obj[s.k] ?? s.def; changed(); } } : undefined }));
    else if (s.kind === 'color') out.push(colorRow(s.label, get, set, { def: s.def, title: s.title }));
    else if (s.kind === 'bool') out.push(toggleRow(s.label, () => !!get(), set, s.title));
    else if (s.kind === 'text') out.push(textRow(s.label, () => String(get() ?? ''), set, s.title, String(s.def ?? '')));
    else if (s.kind === 'select' && s.k === 'procId') out.push(procMaterialSlot(() => get(), (v) => set(v), s.label));
    else if (s.kind === 'select') out.push(selectRow(s.label, s.opts!, () => get(), (v) => set(typeof s.def === 'number' ? +v : v), s.title));
    else if (s.kind === 'stops') out.push(stopsEditor(obj, s.k));
    else if (s.kind === 'ref') out.push(...refPicker(obj, s.k, s.k === 'of' ? null : 'pattern', s.label, s.title));
    if (xc && s.kind !== 'stops' && s.kind !== 'ref' && s.kind !== 'text') markExposable(out[out.length - 1], { uid: xc.uid, node: xc.node, gen: xc.gen, k: s.k }, s, obj);
  }
  return out;
}
/** The layer whose settings are showing (references can only point below it). */
let refHome: MLayer | null = null;
// ---------------------------------------------------------------- choosing the layer a reference points at
/** Outline a layer row (and light up its name): the one a reference block or a menu option is about. */
function hiRow(uid: number | null) {
  layersEl.querySelectorAll('.ml-row.ref-hi').forEach((r) => r.classList.remove('ref-hi'));
  if (uid == null) return;
  const r = layersEl.querySelector(`.ml-row[data-uid="${uid}"]`) as HTMLElement | null; if (!r) return;
  r.classList.add('ref-hi'); r.scrollIntoView({ block: 'nearest' });
}
/** Picking in the layer stack: the layers that can be used light up as the pointer passes; a click takes one. */
let picking: { ok: Set<number>; home: number; done: (uid: number) => void } | null = null;
function startPick(ok: number[], home: number, done: (uid: number) => void) { picking = { ok: new Set(ok), home, done }; renderLayers(); renderPropsSoon(); }
function endPick() { if (!picking) return; picking = null; hiRow(null); renderLayers(); renderPropsSoon(); }
/** A layer's picture: its generator, material, picture or color, else its icon. */
function layerThumb(L: MLayer): HTMLElement {
  const b = (ML.doc && instanceBase(ML.doc, L)) || L; let url: string | null = null;
  if (b.type === 'fill' && b.p.patFrom !== 'layer' && b.p.gen?.id) url = genPic(b.p.gen.id, b.p.gen.p);
  else if (b.type === 'material' && b.p.src === 'lib') url = matThumb(library.index?.materials.find((x) => x.id === b.p.libId));
  else if (b.type === 'material' && b.p.src === 'proc') url = matThumb(library.index?.materials.find((x) => x.id === 'mat:proc/' + b.p.procId));
  else if ((b.type === 'image' || b.type === 'scatter') && b.p.picUrl) url = b.p.picUrl;
  if (url) return h('span.slot-thumb', {}, h('img', { src: url, alt: '' }));
  if (b.type === 'material' && b.p.src !== 'lib' && b.p.src !== 'proc') { const sw = h('span.swatch'); sw.style.background = b.p.color || '#8a8a8a'; return h('span.slot-thumb', {}, sw); }
  return h('span.slot-thumb.none', { html: icon(LICON[b.type] || 'texset', 20) });
}
/** Pick a layer below (and, unless `defOut` is null, what of it to use). Stored as { uid, out }. Shown as a block
 *  like a channel slot: click it for the list (each option outlines its layer in the stack as you pass it), or use
 *  the picker button and click the layer in the stack. */
function refPicker(obj: Record<string, any>, k: string, defOut: RefOut | null, label = 'Layer', title = ''): HTMLElement[] {
  const d = ML.doc!; const home = refHome; const i = home ? d.layers.indexOf(home) : d.layers.length;
  const below = d.layers.slice(0, Math.max(0, i)).reverse();
  const cur = () => obj[k] as LayerRef | null;
  if (!below.length) return [h('div.ml-reflab', { text: label }), note('There are no layers below this one to use. Add one under it first (a hidden layer works too: it can feed others without showing).', 'dim')];
  const choose = (uid: number) => { touch(); obj[k] = { uid, out: cur()?.out ?? defOut ?? 'shape' }; changed(); renderPropsSoon(); renderLayers(); };
  const linked = cur() ? below.find((x) => x.uid === cur()!.uid) : undefined;
  const target = cur() ? d.layers.find((x) => x.uid === cur()!.uid) : undefined;
  const pickingHere = !!picking && picking.home === home?.uid;
  const pickBtn = h('button.ib' + (pickingHere ? '.on' : ''), { type: 'button', html: icon('picker', 14), 'aria-pressed': String(pickingHere),
    title: pickingHere ? 'Stop picking (Esc)' : 'Pick it in the layer stack: click a layer below this one',
    onclick: (e: Event) => { e.stopPropagation(); if (pickingHere) endPick(); else startPick(below.map((x) => x.uid), home!.uid, choose); } });
  const open = () => {
    const r = block.getBoundingClientRect(); const c = cur()?.uid;
    const m = showMenu(below.map((x) => ({ label: x.name + (x.on ? '' : ' (hidden)'), checked: x.uid === c, icon: x.uid === c ? undefined : LICON[x.type], run: () => choose(x.uid), hover: (on: boolean) => hiRow(on ? x.uid : null) })), r.left, r.bottom + 2, block);
    m.style.minWidth = r.width + 'px';
  };
  const block = h('div.slot.chslot.mlref' + (linked ? '.mapped' : '') + (cur() && !linked ? '.broken' : '') + (pickingHere ? '.picking' : ''), { role: 'button', tabindex: 0, title: title || 'A layer below this one; it is built once and shared. Click to choose it from a list',
    onclick: open, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } } },
    h('span.chdot'), linked ? layerThumb(linked) : h('span.slot-thumb.none', { html: icon(cur() ? 'warn' : 'link', 20) }),
    h('div.slot-text', {}, h('div.slot-name', { text: linked ? linked.name : target ? target.name : cur() ? 'Missing layer' : 'Choose a layer…' }),
      h('div.slot-sub', { text: pickingHere ? 'Click a layer in the stack (Esc cancels)' : linked ? sub(linked) + (linked.on ? '' : ' · hidden') : target ? '⚠ Now above this layer: move it below, or pick another' : cur() ? '⚠ It was deleted: pick another' : 'Click to choose, or pick it in the stack' })),
    h('span.slot-btns', {}, pickBtn, h('span.ml-chev', { html: icon('chevronDown', 12) })));
  // the block outlines its layer in the stack while the pointer is over it
  block.addEventListener('pointerenter', () => { if (linked && !picking) hiRow(linked.uid); });
  block.addEventListener('pointerleave', () => { if (!picking) hiRow(null); });
  const out: HTMLElement[] = [h('div.ml-reflab', { text: label }), block];
  if (defOut != null && cur()) out.push(selectRow('Use its', REF_OUTS, () => cur()!.out, (v) => { touch(); obj[k] = { ...cur()!, out: v }; changed(); }, 'Where that layer shows, its own pattern, or a channel of the material right after it'));
  return out;
}
/** A gradient setting: the app's gradient editor (ui/gradient.ts), with this workspace's undo and rebuild. */
function stopsEditor(obj: Record<string, any>, k: string): HTMLElement { return gradientEditor(obj, k, { touch, changed: () => changed() }, { smooth: true, title: (() => { const n = isGraphDoc() && ML.gedit != null ? (graphLayer()?.p.graph as GraphDoc | undefined)?.nodes.find((x) => x.id === ML.gedit) : undefined; return n ? nodeTitle(n) : selLayer()?.name; })() }); }
function genBlock(ref: { id: string; p: Record<string, any> }, label: string, xc?: XCtx): HTMLElement[] {
  const g = GEN_BY.get(ref.id) || GENS[0];
  const pick = h('button.ml-genpick', { type: 'button', title: 'Choose another generator', onclick: (e: Event) => pickGen(e.currentTarget as HTMLElement, (id) => { touch(); ref.id = id; ref.p = genDefaults(id); changed(); renderProps(); }) },
    h('img', { src: genPic(g.id), alt: '' }), h('span', {}, h('b', { text: g.name }), h('small', { text: g.desc })), h('span.ml-chev', { html: icon('chevronDown', 12) }));
  return [h('div.ml-sub', { text: label }), pick, ...controls(g.params, ref.p, () => { /* picture of the settings */ }, false, xc && { ...xc, gen: true })];
}


// ---------------------------------------------------------------- variations
/** A picture (base color) of the material with another random seed. */
let varRT: RT | null = null;
function docPic(d: MatDoc, seed: number, n = 128): string {
  const maps = evaluate(tmpDef(d), { seed }, n); if (!varRT) varRT = makeRT(n, n);
  copyGrey.uniforms.uA.value = maps.color.texture; pass(copyGrey, varRT); copyGrey.uniforms.uA.value = null; disposeMaps(maps);
  return pixelsToCanvas(readRT(varRT, n, n), n, n).toDataURL();
}
/** Variations: the same material with other random seeds, nine at a time. Click one to use it (it can be undone). */
function openVariations() {
  const d = ML.doc; if (!d) return;
  const cur = d.seed; const used = new Set<number>([cur]); let alive = true;
  const grid = h('div.ml-vars');
  const more = btn('More', () => fillGrid(), 'small', 'Nine other seeds');
  const fillGrid = () => {
    grid.replaceChildren(); const seeds: number[] = [];
    while (seeds.length < 9 && used.size < 1000) { const v = Math.floor(Math.random() * 1000); if (!used.has(v)) { used.add(v); seeds.push(v); } }
    const cells = [cur, ...seeds.slice(0, 8)].map((sd) => {
      const c = h('button.ml-var' + (sd === cur ? '.cur' : ''), { type: 'button', title: sd === cur ? 'The seed it has now' : 'Use seed ' + sd,
        onclick: () => { if (sd !== cur) { touch(); d.seed = sd; changed(); renderProps(); } close(null); } }, h('span.ml-noimg'), h('small', { text: sd === cur ? 'Now · seed ' + sd : 'Seed ' + sd }));
      grid.append(c); return { c, sd };
    });
    // one picture per turn, so the window opens at once
    cells.forEach(({ c, sd }, i) => setTimeout(() => {
      if (!alive || ML.doc !== d) return;
      try { const im = h('img', { src: docPic(d, sd), alt: '' }); c.querySelector('.ml-noimg')?.replaceWith(im); } catch (e) { console.error('Variations', e); }
    }, 30 * i));
  };
  let close: (v: any) => void = () => {};
  const box = h('div', {}, note('The same material with other random seeds. Click one to use it · Ctrl+Z goes back.', 'dim'), grid, h('div.row', {}, more));
  void modal('Variations', box, [{ label: 'Close', value: null, primary: true }], { width: 520, onOpen: (_r, c) => { close = c; fillGrid(); } }).then(() => { alive = false; });
}

// ---------------------------------------------------------------- exposed settings
const resolveX = resolveExposed;
const sameX = (a: Exposed, b: Exposed) => a.uid === b.uid && a.node === b.node && !!a.gen === !!b.gen && a.k === b.k;
/** A button on a setting (and right-click): expose it as a parameter, in a dialog where it is named and ranged first. */
function markExposable(row: HTMLElement | undefined, x: Exposed, spec: PSpec, obj: Record<string, any>) {
  if (!row) return;
  const cur = () => ML.doc?.exposed?.find((e) => sameX(e, x));
  row.classList.toggle('xp-on', !!cur());
  const open = () => { void exposeDialog(x, spec, obj); };
  const btn = h('button.xp-btn', { type: 'button', html: icon('expose', 14), title: cur() ? 'Edit this parameter' : 'Expose this setting as a parameter', onclick: (e: Event) => { e.preventDefault(); e.stopPropagation(); open(); } });
  // beside the setting's name, shown while the pointer is anywhere over the row
  const lab = row.querySelector('.sl2-lab .sl-t, .sl-lab .sl-t, .tg-lab') as HTMLElement | null;
  if (lab) lab.after(btn); else { const l = row.querySelector('label.sl-lab, .sl-lab'); if (l) l.append(btn); else row.prepend(btn); }
  row.classList.add('xp-row');
  row.addEventListener('contextmenu', (e) => {
    if ((e.target as HTMLElement).closest('input')) return;
    e.preventDefault(); e.stopPropagation(); const was = !!cur();
    showMenu([{ label: was ? 'Edit parameter…' : 'Expose as parameter…', icon: 'expose', run: open },
      ...(was ? [{ label: 'Remove from Parameters', icon: 'close', run: () => { removeExposed(x); row.classList.remove('xp-on'); } }] : []),
      ...((row as any).__reset ? [{ sep: true } as any, { label: 'Reset to default', icon: 'refresh', run: () => (row as any).__reset() }] : [])], e.clientX, e.clientY);
  });
}
function removeExposed(x: Exposed) {
  const d = ML.doc; if (!d) return; touch(); d.exposed = (d.exposed || []).filter((q) => !sameX(q, x)); if (!d.exposed.length) delete d.exposed;
  renderSettings(); renderPropsSoon(); saveDraft(); if (!ML.dirty) { ML.dirty = true; bus.emit('project'); }
}
const slugId = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'parameter';
/** A name that is not taken yet: the same one, or with _1, _2… after it (Opacity, Opacity_1…). */
function freeName(base: string, taken: Set<string>) { if (!taken.has(base.toLowerCase())) return base; let n = 1; while (taken.has(`${base}_${n}`.toLowerCase())) n++; return `${base}_${n}`; }
/** The Expose Parameter dialog (like Designer's): identifier, label, group, description and, for a number, its default and range. */
async function exposeDialog(x: Exposed, spec: PSpec, obj: Record<string, any>) {
  const d = ML.doc; if (!d) return; const ex = d.exposed?.find((q) => sameX(q, x)); const others = (d.exposed || []).filter((q) => q !== ex);
  const labelOf = (q: Exposed) => (q.name && q.name.trim()) || resolveX(d, q)?.spec.label || q.k;
  const takenL = new Set(others.map((q) => labelOf(q).toLowerCase())); const takenI = new Set(others.map((q) => (q.id || slugId(labelOf(q))).toLowerCase()));
  const label0 = ex ? labelOf(ex) : freeName(spec.label, takenL); const id0 = ex?.id || freeName(slugId(label0), takenI);
  const num = spec.kind === 'num' || spec.kind === 'int' || spec.kind === 'angle'; const val = obj[spec.k] ?? spec.def;
  const text = (v: string, ph = '') => h('input', { type: 'text', value: v, placeholder: ph, spellcheck: 'false' }) as HTMLInputElement;
  const numIn = (v: number | undefined, step: string) => h('input', { type: 'number', value: v == null ? '' : String(v), step }) as HTMLInputElement;
  const idIn = text(id0), labIn = text(label0);
  const groups = [...new Set((d.exposed || []).map((q) => q.group?.trim()).filter(Boolean) as string[])];
  const dl = h('datalist', { id: 'xp-groups' }, ...groups.map((g) => h('option', { value: g })));
  const grpIn = text(ex?.group || '', 'the layer or node it belongs to'); grpIn.setAttribute('list', 'xp-groups');
  const descIn = h('textarea', { rows: 3, placeholder: 'What it does (shown as a tip in Texture Painting)' }) as HTMLTextAreaElement; descIn.value = ex?.desc ?? spec.title ?? '';
  const step0 = ex?.step ?? spec.step ?? (spec.kind === 'int' ? 1 : 0.01);
  const mnIn = numIn(ex?.min ?? spec.min ?? 0, 'any'), mxIn = numIn(ex?.max ?? spec.max ?? (spec.kind === 'angle' ? 360 : 1), 'any'), stIn = numIn(step0, 'any');
  const defNum = numIn(typeof val === 'number' ? val : 0, 'any');
  let defEl: HTMLElement; let readDef: () => any;
  if (num) { defEl = defNum; readDef = () => (defNum.value === '' ? val : +defNum.value); }
  else if (spec.kind === 'bool') { const c = h('input', { type: 'checkbox' }) as HTMLInputElement; c.checked = !!val; defEl = c; readDef = () => c.checked; }
  else if (spec.kind === 'color') { const c = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(String(val)) ? String(val) : '#808080' }) as HTMLInputElement; defEl = c; readDef = () => (/^#[0-9a-f]{6}$/i.test(String(val)) && c.value.toLowerCase() === String(val).toLowerCase() ? val : c.value); }
  else { const sl = h('select', {}, ...(spec.opts || []).map((o) => h('option', { value: String(o.v), text: o.l, selected: String(o.v) === String(val) ? '' : undefined }))) as HTMLSelectElement; defEl = sl; readDef = () => (spec.opts || []).find((o) => String(o.v) === sl.value)?.v ?? val; }
  const row = (t: string, el: HTMLElement) => h('label.xp-fr', {}, h('span', { text: t }), el);
  const kindName: Record<string, string> = { num: 'Float', int: 'Integer', angle: 'Angle', bool: 'Boolean', color: 'Color', select: 'Choice', seg: 'Choice' };
  const body = h('div.xp-form', {}, row('Identifier', idIn), row('Label', labIn), row('Group', grpIn), dl, row('Description', descIn), row('Type', h('span.dim', { text: kindName[spec.kind] || spec.kind })),
    row('Default', defEl), ...(num ? [row('Min', mnIn), row('Max', mxIn), row('Step', stIn)] : []),
    h('div.dim.small', { text: 'The default is the value the setting gets when the parameter is created. Parameters with the same label are numbered (Opacity, Opacity_1…).' }));
  const r = await modal(ex ? 'Edit Parameter' : 'Expose Parameter', body, [...(ex ? [{ label: 'Remove', value: 'rm', danger: true }] : []), { label: 'Cancel', value: null }, { label: ex ? 'OK' : 'Expose', value: 'ok', primary: true }], { width: 440 });
  if (r === 'rm') { removeExposed(x); renderPropsSoon(); return; }
  if (r !== 'ok') return;
  touch();
  const label = freeName((labIn.value.trim() || spec.label).replace(/\s+/g, ' '), takenL); const id = freeName(slugId(idIn.value.trim() || label), takenI);
  const e: Exposed = { uid: x.uid, node: x.node, gen: x.gen || undefined, k: x.k, id, name: label };
  const g = grpIn.value.trim(); if (g) e.group = g; const ds = descIn.value.trim(); if (ds && ds !== spec.title) e.desc = ds;
  let dv = readDef();
  if (num) { const lo = mnIn.value === '' ? spec.min : +mnIn.value, hi = mxIn.value === '' ? spec.max : +mxIn.value; if (lo != null) e.min = lo; if (hi != null) e.max = hi; if (stIn.value !== '' && +stIn.value > 0) e.step = +stIn.value;
    if (typeof dv === 'number') { if (e.min != null) dv = Math.max(e.min, dv); if (e.max != null) dv = Math.min(e.max, dv); if (spec.kind === 'int') dv = Math.round(dv); } }
  obj[spec.k] = dv;
  if (ex) Object.assign(ex, e, { group: e.group, desc: e.desc }); else (d.exposed ||= []).push(e);
  if (ex) { if (!e.group) delete ex.group; if (!e.desc) delete ex.desc; }
  changed(); renderSettings(); renderPropsSoon(); saveDraft(); if (!ML.dirty) { ML.dirty = true; bus.emit('project'); }
}
/** The Parameters panel: the settings exposed as parameters, in one place (only there when there are some). */
function renderSettings() {
  const d = ML.doc; if (!xpane) return;
  if (d?.exposed) { const keep = d.exposed.filter((x) => resolveX(d, x)); if (keep.length !== d.exposed.length) { d.exposed = keep; if (!keep.length) delete d.exposed; } }
  const list = d?.exposed || [];
  xpane.hidden = !list.length; if (!d || !list.length) { xEl.replaceChildren(); return; }
  const kids: HTMLElement[] = []; let last: string | null = null;
  const rs = list.map((x) => ({ x, r: resolveX(d, x)! })); const gname = (q: { x: Exposed; r: { owner: string } }) => (q.x.group && q.x.group.trim()) || q.r.owner + (q.x.gen ? ' · generator' : '');
  const order = [...new Set(rs.map(gname))];   // parameters with the same group sit together, in the order the groups were first used
  rs.sort((a, b) => order.indexOf(gname(a)) - order.indexOf(gname(b)));
  for (const { x, r } of rs) {
    const key = gname({ x, r });
    if (key !== last) { last = key; kids.push(h('div.ml-sub', { text: key })); }
    kids.push(...controls([{ ...r.spec, label: exposedLabel(x, r.spec), min: x.min ?? r.spec.min, max: x.max ?? r.spec.max, step: x.step ?? r.spec.step, title: x.desc || r.spec.title, show: undefined, group: undefined, pairY: undefined }], r.obj, undefined, true, { uid: x.uid, node: x.node, gen: x.gen }));
  }
  xEl.replaceChildren(...kids);
}
let propsT = 0; const renderPropsSoon = () => { clearTimeout(propsT); propsT = window.setTimeout(renderProps, 0); };
function renderProps() { renderPropsMain(); renderSettings(); }
function renderPropsMain() {
  const d = ML.doc!; const L = selLayer(); const kids: HTMLElement[] = [];
  const CG = L && L.type === 'graph' && ML.graphOf === L.uid ? curGraph() : null;
  const GN = CG && ML.gedit != null ? CG.nodes.find((x: GNode) => x.id === ML.gedit) : null;
  if (L && CG && GN) { kids.push(...nodeProps(CG, GN)); propsEl.replaceChildren(...kids); return; }
  if (isGraphDoc()) {
    const G = graphLayer()?.p.graph as GraphDoc | undefined;
    kids.push(h('div.ml-ptitle', {}, h('span', { html: icon('nodes', 16) }), h('b', { text: d.name }), h('span.dim', { text: 'Material Graph' })),
      note(`${G?.nodes.length ?? 0} nodes, ${G?.links.length ?? 0} links. Click a node to see it in the 2D view; <b>double-click</b> it for its settings here.`, 'dim'),
      h('div.ml-sub', { text: 'Adding and linking' }), keyRows([
        ['Shift+A', 'Add a node (also <b>Tab</b>, a double-click on the background, or the Nodes tab)'],
        ['Q', 'Add one of your favorite nodes'],
        ['drag a dot', 'From a card’s output dot to an input: link them (the wire snaps to the nearest circle)'],
        ['drop on nothing', 'Drop a wire on the background: add a node there, already linked'],
        ['F', 'Link the selected cards left to right'],
        ['right-click a wire', 'Add a reroute, or a node, on it'],
      ]),
      h('div.ml-sub', { text: 'Selecting' }), keyRows([
        ['drag', 'On the background: select a box of cards and wires (<b>Shift</b> / <b>Ctrl</b>: add)'],
        ['Alt+drag', 'Draw a line: select the wires it crosses'],
        ['Ctrl+A', 'Select all'],
        ['Ctrl+I', 'Invert the selection'],
        ['L / Shift+L', 'Select what feeds the selection / what it feeds'],
        ['Ctrl+F', 'Find a node (the view glides to it)'],
      ]),
      h('div.ml-sub', { text: 'Editing' }), keyRows([
        ['G', 'Grab the selection (a click puts it down, <b>Esc</b> cancels); <kbd>Shift</kbd>+<kbd>D</kbd> copies it first'],
        ['Ctrl+D', 'Duplicate'],
        ['Ctrl+C / V', 'Copy and paste'],
        ['Delete', 'Delete the selection'],
        ['Ctrl+X', 'Dissolve: delete, keeping the links through'],
        ['M', 'Mute (bypass) a card'],
        ['H', 'Collapse a card (or the arrow on its title)'],
        ['X', 'Swap the selected wires'],
        ['Ctrl+G', 'Group the selection in a frame'],
        ['Ctrl+Shift+G', 'Ungroup'],
        ['Alt+right drag', 'Cut the links the line crosses (also <b>Ctrl</b>+right drag)'],
        ['right-click', 'More: space out, cable manage, mute, collapse…'],
      ]),
      h('div.ml-sub', { text: 'Moving around' }), keyRows([
        ['middle / right drag', 'Move the view'],
        ['wheel', 'Zoom'],
        ['Home', 'Frame the graph'],
        ['Num .', 'Frame the selected cards'],
      ]),
      tips(['The <b>magnet</b> snaps cards to the grid (<b>Ctrl</b> while dragging: the opposite).', 'The <b>gear</b> sets the look: colors, corners, connector size, wires, Space out gap.']),
      h('div.ml-sub', { text: 'Views' }), keyRows([['F1', '3D and 2D'], ['F2', 'The tile'], ['F3', 'The 3D preview'], ['F4', 'Swap them']]));
    propsEl.replaceChildren(...kids); return;
  }
  if (L) {
    const def = LTYPE.get(L.type)!; refHome = L;
    el2d?.classList.toggle('brushing', L.type === 'paint'); el3d?.classList.toggle('brushing', L.type === 'paint'); if (L.type !== 'paint') hideRing3();
    kids.push(h('div.ml-ptitle', {}, h('span', { html: icon(LICON[L.type], 16) }), h('b', { text: L.name }), h('span.dim', { text: def.label })), note(def.desc, 'dim'));
    const users = usersOf(d, L.uid);
    if (users.length) kids.push(note('Used by ' + users.map((x) => esc(x.name)).join(', ') + (L.on ? '' : '. Hidden, it only feeds them.'), 'dim'));
    if (brokenRefs(d, L).length) kids.push(note('⚠ A layer this one uses is gone or now above it: pick another below, or move it back under this one.', 'warn-t'));
    if (L.type === 'instance') {
      const base = instanceBase(d, L);
      if (base) kids.push(h('div.row', {}, btn('Select the original', () => { ML.sel = base.uid; renderLayers(); renderProps(); }, 'small ghost', 'Its settings are the Instance Link’s settings: change them there')));
    }
    if (L.type === 'graph') kids.push(h('div.row', {}, btn(ML.graphOf === L.uid ? 'Back to the tile' : 'Edit graph', () => (ML.graphOf === L.uid ? closeGraph() : openGraph(L)), 'small' + (ML.graphOf === L.uid ? ' ghost' : ' primary'), 'The graph opens in place of the tile: click a node for its settings here')),
      note(`${L.p.graph?.nodes.length ?? 0} nodes. Channels it does not link into the Material output keep the material under it.`, 'dim'));
    // what it is
    // a fill: where its pattern comes from first, then the generator (when it makes its own)
    const fillHead = L.type === 'fill' ? def.params.filter((s) => s.k === 'patFrom' || s.k === 'ref') : [];
    if (fillHead.length) kids.push(...controls(fillHead, L.p, undefined, true));
    if (L.type === 'fill' && L.p.patFrom !== 'layer') kids.push(...genBlock(L.p.gen, 'Generator', { uid: L.uid }));
    if (L.type === 'material' && L.p.src === 'lib') {
      const m = library.index?.materials.find((x) => x.id === L.p.libId);
      kids.push(h('button.ml-genpick', { type: 'button', onclick: (e: Event) => pickLibMaterial((id) => { touch(); L.p.libId = id; changed(); renderProps(); renderLayers(); }, e.currentTarget as HTMLElement) },
        m ? h('img', { src: matThumb(m) || '', alt: '' }) : h('span.ml-noimg'), h('span', {}, h('b', { text: m?.name || 'Choose a material…' }), h('small', { text: 'Library material' })), h('span.ml-chev', { html: icon('chevronDown', 12) })));
    }
    if (L.type === 'image' || (L.type === 'scatter' && L.p.src === 'pic')) kids.push(picButton(L));
    if (L.type === 'paint') kids.push(seg([{ v: false, l: 'Paint', icon: 'brush' }, { v: true, l: 'Erase', icon: 'eraser' }], () => ML.erase, (v) => { ML.erase = v; }, 'Brush'),
      note('Left drag on the tile or on the preview shape paints; strokes cross the tile’s edges seamlessly.', 'dim'),
      keyRows([['Shift+drag', 'A straight line (15° steps; <b>Ctrl</b>: any angle)'], ['Shift+click', 'Go on from the last stroke'], ['Ctrl+right drag', 'Brush size and hardness'], ['Ctrl+left drag', 'Flow'],
        ['Alt+drag', 'Turn the view (on the tile)'], ['wheel', 'Zoom'], ['right drag', 'Move the view'], ['F', 'Frame the tile']]),
      h('div.row', {}, btn('Clear strokes', () => { touch(); L.p.strokes = []; changed(); renderLayers(); }, 'small ghost', 'Remove everything painted on this layer')));
    const ps = def.params.filter((s) => !(L.type === 'fill' && s.group === 'Values' && !valueShown(L, s.k)) && !fillHead.includes(s));
    kids.push(...controls(ps, L.p, undefined, L.type === 'material', { uid: L.uid }));
    if (L.type === 'material' && L.p.src === 'proc') {
      const opts = PROC_DEFS.map((x) => ({ v: x.id, l: x.name }));
      void opts; kids.push(procMaterialSlot(() => L.p.procId || PROC_DEFS[0].id, (v) => { touch(); L.p.procId = v; L.p.procParams = {}; changed(); renderProps(); renderLayers(); }));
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
    // mask (an instance keeps the original's unless it is set to its own)
    const mk = L.mask; const mtypes = [{ v: 'none', l: 'No mask' }, { v: 'gen', l: 'Generator' }, { v: 'height', l: 'Height (high spots)' }, { v: 'edges', l: 'Edges' }, { v: 'cavity', l: 'Cavities' }, { v: 'channel', l: 'A channel' }, { v: 'layer', l: 'Another layer' }];
    if (!(L.type === 'instance' && L.p.maskFrom !== 'own')) kids.push(h('div.ml-sub', { text: 'Mask' }), selectRow('Mask', mtypes, () => mk.type, (v) => { touch(); mk.type = v; if (v === 'gen' && !mk.gen) mk.gen = { id: 'clouds', p: genDefaults('clouds') }; changed(); renderProps(); renderLayers(); }, 'Where the layer shows: everywhere, or only where the mask is white'));
    if (mk.type !== 'none' && !(L.type === 'instance' && L.p.maskFrom !== 'own')) {
      if (mk.type === 'gen') kids.push(...genBlock(mk.gen!, 'Mask generator'));
      if (mk.type === 'layer') kids.push(...refPicker(mk as any, 'ref', 'shape', 'Layer', 'The layer below whose shape, pattern or channel is the mask'));
      if (mk.type === 'channel') kids.push(selectRow('Channel', CHS.map((c) => ({ v: c, l: CH_LABEL[c] })), () => mk.ch || 'height', (v) => { touch(); mk.ch = v; changed(); }));
      kids.push(slider({ label: 'Range from', min: 0, max: 1, step: 0.001, def: 0, get: () => mk.lo, set: (v: number) => { touch(); mk.lo = v; changed(); } }),
        slider({ label: 'Range to', min: 0, max: 1, step: 0.001, def: 1, get: () => mk.hi, set: (v: number) => { touch(); mk.hi = v; changed(); } }),
        toggleRow('Invert mask', () => mk.invert, (v) => { touch(); mk.invert = v; changed(); }, mk.type === 'height' ? 'On: the low spots instead' : ''),
        slider({ label: 'Breakup', min: 0, max: 1, step: 0.001, def: 0, get: () => mk.breakup, set: (v: number) => { touch(); mk.breakup = v; changed(); }, title: 'Roughens the mask’s edges with a noise' }),
        slider({ label: 'Breakup scale', min: 1, max: 64, step: 1, def: 6, get: () => mk.bscale, set: (v: number) => { touch(); mk.bscale = Math.round(v); changed(); } }));
    }
  } else { kids.push(note('Select a layer, or add one with +.', 'dim')); el2d?.classList.remove('brushing'); el3d?.classList.remove('brushing'); }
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
  if (!ML.dirty) { ML.dirty = true; bus.emit('project'); }
  rebuild(); saveDraft();
  if (ML.graphOf != null) { if (!graphLayer()) closeGraph(); else { if (structural) gview.render(); else gview.refreshPics(); nodePreview(); } }
  if (structural) { renderTop(); renderLayers(); renderProps(); }
  else { const row = layersEl.querySelector(`.ml-row[data-uid="${ML.sel}"]`); const L = selLayer(); if (row && L) { const n = row.querySelector('.ml-rn'), sb = row.querySelector('.ml-rs'); if (n) n.textContent = L.name; if (sb) sb.textContent = rowSub(L); } }   // (no name label while it is being renamed)
}

// ---------------------------------------------------------------- views: orbit, light, 2D pan / zoom
// painting: left drag with a Paint layer selected, on the tile or on the preview shape
const ray = new THREE.Raycaster();
function uv2d(ev: { clientX: number; clientY: number }): [number, number] | null {
  const p = toUV(ML.nav, el2d.getBoundingClientRect(), ev.clientX, ev.clientY); const lo = ML.show3x3 ? -1 : 0, hi = ML.show3x3 ? 2 : 1;
  return p.u < lo || p.v < lo || p.u > hi || p.v > hi ? null : [p.u, p.v];
}
function uv3d(ev: PointerEvent): [number, number] | null {
  if (!scene || !ML.maps) return null; const r = el3d.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2), cam);
  const hit = ray.intersectObject(mesh, false)[0]; if (!hit?.uv) return null;
  const [tx, ty] = shapeTile(ML.shape); return [hit.uv.x * tx * ML.tiling, hit.uv.y * ty * ML.tiling];
}
/** With a spline node drawing (✎ Draw / D), a left drag on the 3D preview draws on the shape: its UVs make the
 *  stroke (split where it crosses a UV seam or the tile's edge). The ink shows over the preview while drawing. */
function splineDraw3D(e: PointerEvent): boolean {
  const n = splineShown() || (() => { const x = curGraph()?.nodes.find((q) => q.id === ML.gsel); return x && EDITABLE.has(x.type) ? x : null; })();
  if (!n || !sped?.drawMode || e.button !== 0 || e.altKey) return false;
  e.preventDefault(); e.stopPropagation(); el3d.setPointerCapture(e.pointerId);
  const r = el3d.getBoundingClientRect(); const ink = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); ink.classList.add('spl-ink3d');
  const pl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'); ink.append(pl); el3d.append(ink); const scr: string[] = [];
  const lines: { x: number; y: number }[][] = [[]];
  const add = (ev: PointerEvent) => { scr.push(`${ev.clientX - r.left},${ev.clientY - r.top}`); pl.setAttribute('points', scr.join(' '));
    const uv = uv3d(ev); const cur = lines[lines.length - 1]; if (!uv) { if (cur.length) lines.push([]); return; }
    const q = { x: uv[0] - Math.floor(uv[0]), y: uv[1] - Math.floor(uv[1]) }; const l = cur[cur.length - 1];
    if (l && Math.hypot(q.x - l.x, q.y - l.y) > 0.2) lines.push([q]); else cur.push(q); };
  add(e);
  const up = () => { el3d.removeEventListener('pointermove', add); el3d.removeEventListener('pointerup', up); ink.remove();
    if (strokeInto(n, lines, touch)) { changed(false); sped?.draw(); if (ML.gedit === n.id) renderPropsSoon(); } };
  el3d.addEventListener('pointermove', add); el3d.addEventListener('pointerup', up);
  return true;
}
function paintStroke(e: PointerEvent, el: HTMLElement, at: (ev: PointerEvent) => [number, number] | null): boolean {
  const L = selLayer(); if (!L || L.type !== 'paint' || e.button !== 0 || e.altKey) return false;
  e.preventDefault(); el.setPointerCapture(e.pointerId); touch();
  const strokes: any[] = L.p.strokes || (L.p.strokes = []);
  let cur: any = null; let last: [number, number] | null = null;
  const add = (ev: PointerEvent) => {
    const p = at(ev); if (!p) { cur = null; last = null; return; }
    // a jump (across a seam of the shape, or off and back on) starts a new stroke instead of a line across the tile
    if (!cur || (last && (Math.abs(p[0] - last[0]) > 0.3 || Math.abs(p[1] - last[1]) > 0.3))) {
      cur = { r: (L.p.bSize ?? 0.03) / 2, hard: L.p.bHard ?? 0.5, flow: L.p.bFlow ?? 1, erase: ML.erase, pts: [] }; strokes.push(cur);
    }
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < cur.r * 0.15) return;
    cur.pts.push([+p[0].toFixed(5), +p[1].toFixed(5)]); last = p; rebuild();
  };
  add(e);
  const mv = (ev: PointerEvent) => { add(ev); ring(ev); };
  const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); for (let i = strokes.length - 1; i >= 0; i--) if (!strokes[i].pts.length) strokes.splice(i, 1); if (last && el === el2d) lastEnd = [last[0], last[1]]; changed(); renderLayers(); };
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  return true;
}
/** Where the last stroke on the tile view ended (Shift + click goes on from there, like Texture Painting). */
let lastEnd: [number, number] | null = null;
/** Shift + drag on the tile view: a straight line (15° steps, Ctrl: any angle); Shift + click: a line on from where
 *  the last stroke ended. The same gesture and line preview as Texture Painting's 2D view. */
function lineStroke(e: PointerEvent): boolean {
  const L = selLayer(); if (!L || L.type !== 'paint' || e.button !== 0 || !e.shiftKey || e.altKey) return false;
  e.preventDefault(); el2d.setPointerCapture(e.pointerId);
  const x0 = e.clientX, y0 = e.clientY; let ex = x0, ey = y0; drawLine(x0, y0, x0, y0);
  const mv = (ev: PointerEvent) => { [ex, ey] = snapLine(x0, y0, ev.clientX, ev.clientY, !(ev.ctrlKey || ev.metaKey)); drawLine(x0, y0, ex, ey); ring(ev); };
  const up = () => {
    el2d.removeEventListener('pointermove', mv); el2d.removeEventListener('pointerup', up); drawLine(0, 0, 0, 0, true);
    const a = uv2d({ clientX: x0, clientY: y0 }), b = uv2d({ clientX: ex, clientY: ey }); if (!a) return;
    const click = Math.hypot(ex - x0, ey - y0) < 4;
    const from = click ? lastEnd : a, to = click ? a : b; if (!from || !to) { lastEnd = a; return; }
    touch(); (L.p.strokes ||= []).push({ r: (L.p.bSize ?? 0.03) / 2, hard: L.p.bHard ?? 0.5, flow: L.p.bFlow ?? 1, erase: ML.erase, pts: [[+from[0].toFixed(5), +from[1].toFixed(5)], [+to[0].toFixed(5), +to[1].toFixed(5)]] });
    lastEnd = [to[0], to[1]]; changed(); renderLayers();
  };
  el2d.addEventListener('pointermove', mv); el2d.addEventListener('pointerup', up);
  return true;
}
/** Substance's brush keys, as in Texture Painting: Ctrl + right drag = size (sideways) and hardness (up / down);
 *  Ctrl + left drag = flow (sideways). */
function brushAdjust(e: PointerEvent, el: HTMLElement): boolean {
  const L = selLayer(); if (!L || L.type !== 'paint' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (e.button !== 0 && e.button !== 2)) return false;
  e.preventDefault(); el.setPointerCapture(e.pointerId);
  const sh = e.button === 2; const x0 = e.clientX, y0 = e.clientY; const s0 = L.p.bSize ?? 0.03, h0 = L.p.bHard ?? 0.5, f0 = L.p.bFlow ?? 1; let moved = false;
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const mv = (ev: PointerEvent) => {
    const dx = ev.clientX - x0, dy = y0 - ev.clientY; if (Math.abs(dx) + Math.abs(dy) > 3 && !moved) { moved = true; touch(); }
    if (sh) { L.p.bSize = +clamp(s0 * Math.pow(2, dx / 160), 0.002, 0.3).toFixed(4); L.p.bHard = +clamp(h0 + dy / 250, 0, 1).toFixed(3); }
    else L.p.bFlow = +clamp(f0 + dx / 400, 0.05, 1).toFixed(3);
    ringAt(x0, y0);
  };
  const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); if (moved) { saveDraft(); renderProps(); } };
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  return true;
}
/** The brush's outline over the tile view. */
/** The brush on the 3D preview: Texture Painting's surface cursor (ring and hardness disc), laid on the shape where
 *  the pointer is, as big as the brush is on the tile there. */
let ring3: ReturnType<typeof makeBrushRing> | null = null;
function hideRing3() { if (ring3 && ring3.ring.visible) { ring3.ring.visible = ring3.inner.visible = false; requestRender(); } }
function ring3d(ev: PointerEvent) {
  const L = selLayer(); if (!L || L.type !== 'paint' || !scene || !ML.maps || (ev.buttons & 6) || ev.altKey) { hideRing3(); return; }
  const r = el3d.getBoundingClientRect(); if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) { hideRing3(); return; }
  ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2), cam);
  const hit = ray.intersectObject(mesh, false)[0]; if (!hit || !hit.face || !hit.uv) { hideRing3(); return; }
  if (!ring3) { ring3 = makeBrushRing(); scene.add(ring3.ring, ring3.inner); }
  // world size of one tile at the hit: from the triangle's area in the world and in tile units
  const g = mesh.geometry; const P = g.attributes.position, U = g.attributes.uv; const [tx, ty] = shapeTile(ML.shape); const k = ML.tiling;
  const f = hit.face; const w = [f.a, f.b, f.c].map((i) => new THREE.Vector3().fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld));
  const t = [f.a, f.b, f.c].map((i) => [U.getX(i) * tx * k, U.getY(i) * ty * k]);
  const aw = new THREE.Vector3().crossVectors(w[1].clone().sub(w[0]), w[2].clone().sub(w[0])).length();
  const at = Math.abs((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1]));
  const perTile = at > 1e-12 ? Math.sqrt(aw / at) : 1;
  const n = f.normal.clone().transformDirection(mesh.matrixWorld);
  if (n.dot(ray.ray.direction) > 0) n.negate();   // facing the camera
  placeBrushRing(ring3, hit.point, n, ((L.p.bSize ?? 0.03) / 2) * perTile, L.p.bHard ?? 0.5); requestRender();
}
function ringAt(x: number, y: number) { const e = { clientX: x, clientY: y, buttons: 0, altKey: false } as PointerEvent; ring(e); ring3d(e); }
function ring(ev: PointerEvent) {
  const L = selLayer(); if (!L || L.type !== 'paint') { ringEl.hidden = true; return; }
  const r = el2d.getBoundingClientRect(); if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) { ringEl.hidden = true; return; }
  const px = pxPerUnit(ML.nav, r) * (L.p.bSize ?? 0.03);
  ringEl.hidden = false; ringEl.style.width = ringEl.style.height = px + 'px'; ringEl.style.left = ev.clientX - r.left - px / 2 + 'px'; ringEl.style.top = ev.clientY - r.top - px / 2 + 'px';
}
function wireViews() {
  el2d.addEventListener('pointermove', ring); el2d.addEventListener('pointerleave', () => (ringEl.hidden = true));
  el3d.addEventListener('pointermove', ring3d); el3d.addEventListener('pointerleave', hideRing3);
  el3d.addEventListener('pointerdown', (e) => {
    if (splineDraw3D(e) || brushAdjust(e, el3d) || paintStroke(e, el3d, uv3d)) return;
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
    if ((e.target as HTMLElement).closest('.ml-split')) { splitDrag(e); return; }
    if (e.button === 0 && e.altKey) {   // Alt + left drag turns the view (Shift: 15° steps), like Texture Painting's 2D view
      e.preventDefault(); el2d.setPointerCapture(e.pointerId); const r = el2d.getBoundingClientRect(); const st = rotStart(ML.nav, r, e.clientX, e.clientY); el2d.classList.add('turning');
      const mv = (ev: PointerEvent) => { rotMove(ML.nav, r, st, ev.clientX, ev.clientY, ev.shiftKey); requestRender(); };
      const up = () => { el2d.removeEventListener('pointermove', mv); el2d.removeEventListener('pointerup', up); el2d.classList.remove('turning'); };
      el2d.addEventListener('pointermove', mv); el2d.addEventListener('pointerup', up); return;
    }
    if (brushAdjust(e, el2d) || lineStroke(e) || paintStroke(e, el2d, uv2d)) return;
    // any other drag moves the tile
    e.preventDefault(); el2d.setPointerCapture(e.pointerId); let x0 = e.clientX, y0 = e.clientY; const r = el2d.getBoundingClientRect(); el2d.classList.add('panning');
    const mv = (ev: PointerEvent) => { panBy(ML.nav, r, ev.clientX - x0, ev.clientY - y0); x0 = ev.clientX; y0 = ev.clientY; requestRender(); };
    const up = () => { el2d.removeEventListener('pointermove', mv); el2d.removeEventListener('pointerup', up); el2d.classList.remove('panning'); };
    el2d.addEventListener('pointermove', mv); el2d.addEventListener('pointerup', up);
  });
  el2d.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(ML.nav, el2d.getBoundingClientRect(), e.clientX, e.clientY, e.deltaY, -3, 6); ring(e as any); requestRender(); }, { passive: false });
  el2d.addEventListener('contextmenu', (e) => e.preventDefault());
  el2d.addEventListener('dblclick', (e) => { if (e.shiftKey || selLayer()?.type === 'paint') return; frameNav(ML.nav); requestRender(); });
}
function splitDrag(e: PointerEvent) {
  e.preventDefault(); splitEl.setPointerCapture(e.pointerId);
  const mv = (ev: PointerEvent) => { const r = el2d.getBoundingClientRect(); ML.split = Math.max(0.02, Math.min(0.98, (ev.clientX - r.left) / r.width)); requestRender(); };
  const up = () => { splitEl.removeEventListener('pointermove', mv); splitEl.removeEventListener('pointerup', up); };
  splitEl.addEventListener('pointermove', mv); splitEl.addEventListener('pointerup', up);
}
function onKey(e: KeyboardEvent) {
  if (!ML.active) return;
  const t = e.target as HTMLElement; const typing = t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable);
  if (document.querySelector('.modal-back')) return;
  // a widget that takes its own keys (the gradient editor: Delete, arrows) keeps them
  if (t && t.closest?.('.gd') && !e.ctrlKey && !e.metaKey) return;
  const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey; let done = true;
  if (!typing && ML.graphOf != null && gview.onKey(e)) { e.preventDefault(); e.stopPropagation(); return; }
  // Material Graph has no layers: the layer keys (Delete, Ctrl+D…) do nothing outside the graph
  if (isGraphDoc() && !typing && !mod && (k === 'delete' || k === 'backspace')) { e.preventDefault(); return; }
  if (isGraphDoc() && mod && (k === 'd' || k === 'g')) { e.preventDefault(); return; }
  if (picking && k === 'escape') endPick();
  else if (k === 'f1' && !mod) setView('split');
  else if (k === 'f2' && !mod) {
    // over the previews F2 shows only the tile; anywhere else (the Layers panel, Properties…) it renames, like Texture Painting
    if (document.querySelector('.ml-3d:hover, .ml-2d:hover')) setView('2d');
    else if (ML.graphOf != null && gview.renameSelected()) { /* the selected node */ }
    else { const L = selLayer(); if (L && !isGraphDoc()) renameLayer(L); }
  }
  else if (k === 'f3' && !mod) setView('3d');
  else if (k === 'f4' && !mod) swapViews();
  else if (mod && k === 'z' && !e.shiftKey) undo();
  else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
  else if (mod && k === 's') void saveFile(e.shiftKey);
  else if (mod && k === 'd' && !typing) duplicate();
  else if ((k === 'delete' || k === 'backspace') && !typing) removeSel();
  else if (k === 'f' && !mod && !typing) { frameNav(ML.nav); requestRender(); }   // frame the tile, like F in Texture Painting
  else if (typing) done = false;
  else if (!mod && !e.altKey && k.length === 1) done = true;    // the painting tools' letters do nothing here
  else done = false;
  if (done) { e.preventDefault(); e.stopPropagation(); }
}

// ---------------------------------------------------------------- open, leave, save, export
/** Open Material Lab with a material (a new one, a template, a saved one, or the last draft). */
export async function openMatLab(doc?: MatDoc | null, savedName: string | null = null, file: string | null = null, asked = false, kind?: Kind) {
  const want: Kind = doc ? kindOf(doc) : kind ?? 'stack';
  // a project open in Texture Painting is closed first (asking to save it)
  if (M.model && !(await matHooks.paintingAside())) return;
  // the other workspace's material steps aside, as it is: no question about it
  if (ML.doc && kindOf(ML.doc) !== want) park();
  // another material in place of one with unsaved changes in this workspace: ask first
  if (doc && !asked && !(await confirmMaterialDiscard(want))) return;
  if (doc) { delete parked[want]; ML.docN++; ML.doc = doc; ML.savedName = savedName; ML.file = file; ML.dirty = false; undoS.length = 0; redoS.length = 0; }
  else if (ML.doc && kindOf(ML.doc) === want) { /* still open here (left and back): keep it with its undo */ }
  else if (!unpark(want)) {
    const draft = loadDraft(want);
    ML.docN++; ML.doc = draft?.doc || (want === 'graph' ? graphDoc('Graph material') : newDoc()); ML.savedName = draft?.saved ?? null;
    ML.file = draft?.file ?? null; ML.dirty = !!draft?.dirty; undoS.length = 0; redoS.length = 0;
  }
  ML.graphOf = null; ML.gsel = null; delete overlay.dataset.graph;
  if (!ML.doc!.layers.some((x) => x.uid === ML.sel)) ML.sel = ML.doc!.layers[ML.doc!.layers.length - 1]?.uid ?? null;
  ML.active = true; nodeCache.on = true; document.body.classList.add('ml-on'); overlay.hidden = false; side.hidden = false;
  document.querySelector('.ss-back')?.remove();
  renderTop(); renderLayers(); renderProps(); markMode(); layoutViews(); saveDraft(); rebuild();
  // the view selector (axis gizmo) turns the preview's camera while Material Lab is open
  setGizmoDriver({
    camera: () => cam, rect: () => { if (!scene || !cam || ML.view === '2d') return null; const r = el3d.getBoundingClientRect(); return r.width ? r : null; },
    getDir: () => { const c = ML.cam; return new THREE.Vector3(Math.sin(c.ph) * Math.sin(c.th), Math.cos(c.ph), Math.sin(c.ph) * Math.cos(c.th)); },
    setDir: (d) => { ML.cam.ph = Math.acos(THREE.MathUtils.clamp(d.y, -1, 1)); ML.cam.th = Math.atan2(d.x, d.z); },
    reset: () => { ML.cam.th = 0.6; ML.cam.ph = 1.2; },
  });
  window.dispatchEvent(new Event('resize')); requestRender(); bus.emit('project');
}
export function exitMatLab() {
  picking = null; ML.graphOf = null; ML.gsel = null; ML.gedit = null; dropNodeMaps(); if (overlay) delete overlay.dataset.graph; document.body.classList.remove('mg-on'); setDockApp('main');
  ML.active = false; nodeCache.on = false; document.body.classList.remove('ml-on'); overlay.hidden = true; side.hidden = true;
  setGizmoDriver(null);
  document.querySelector('.ml-picker')?.remove();
  unloadGpu();
  window.dispatchEvent(new Event('resize')); bus.emit('project'); requestRender();
}
/** Free everything Material Lab holds on the GPU (its tiles, preview scene, pictures), when leaving it. */
function unloadGpu() {
  clearTimeout(buildT); clearTimeout(fullT);
  if (ML.maps) { disposeMaps(ML.maps); ML.maps = null; }
  if (ML.mapsB) { disposeMaps(ML.mapsB); ML.mapsB = null; }
  if (scene) {
    mat.dispose(); quadMat.dispose(); quad.geometry.dispose();
    for (const g of geos.values()) g.dispose(); geos.clear();
    scene = null; ring3 = null;   // the cursor went with the scene
  }
  picRT?.dispose(); picRT = null; trimPool(); trimTileFx();
}
// opening or starting a project leaves Material Lab
bus.on('model', (md: any) => { if (md && ML.active) exitMatLab(); });
/** Save to Library: a window to check and change what goes in (name, description, tags, favorite, size) before it
 *  is saved; it says whether this makes a new Library material or replaces one of yours. */
async function saveToLibrary(...a: Parameters<typeof saveToLibrary_>): ReturnType<typeof saveToLibrary_> { return busy('Saving to the Library…', () => saveToLibrary_(...a)) as any; }
async function saveToLibrary_() {
  const d = ML.doc; if (!d) return;
  const graph = isGraphDoc(); const where = graph ? 'Material Graph Editor' : 'Material Lab';
  const mine = () => (library.index?.materials || []).filter((m: any) => m.stack) as any[];
  const find = (n: string) => mine().find((m) => m.name.trim().toLowerCase() === n.trim().toLowerCase());
  const clean = (n: string) => n.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const was = ML.savedName ? find(ML.savedName) : null; const first = find(d.name) || was;
  const nameIn = h('input.txt', { type: 'text', value: d.name.trim() || 'Material', 'aria-label': 'Name', maxlength: '80', spellcheck: 'false' }) as HTMLInputElement;
  const descIn = h('textarea.txt.sv-desc', { rows: '2', 'aria-label': 'Description', placeholder: 'Made in ' + (graph ? 'the ' : '') + where }) as HTMLTextAreaElement; descIn.value = d.desc || '';
  const tagsIn = h('input.txt', { type: 'text', value: (first ? assetMeta(first.id).tags : []).join(', '), 'aria-label': 'Tags', placeholder: 'metal, worn, sci-fi', spellcheck: 'false' }) as HTMLInputElement;
  for (const el of [nameIn, descIn, tagsIn]) el.addEventListener('keydown', (e: any) => { if (e.key !== 'Enter' && e.key !== 'Escape') e.stopPropagation(); });
  let fav = first ? assetMeta(first.id).fav : false; let size = d.size; let dropOld = false;
  const state = h('p.note.sv-state'); const oldRow = h('div');
  // save under a name (new, or replacing the same name), or update one of your materials in place
  let mode = 'name' as 'name' | 'update'; const list = mine().sort((a, b) => a.name.localeCompare(b.name)); let target: any = was || first || list[0] || null;
  // the material to update: a picture slot like a fill layer's material, opening the Library's pictures
  const where2 = (m: any) => (m.stack.graph ? 'Material Graph' : 'Material Lab');
  const targetSel = h('div.slot.mat.pick', { role: 'button', tabindex: 0, 'aria-label': 'Material to update', title: 'Click to pick which of your materials to update' });
  const drawSlot = () => { const tu = target ? matThumb(target) : null;
    targetSel.replaceChildren(h('span.slot-thumb', {}, tu ? h('img', { src: tu, alt: '' }) : h('span', { html: icon('sphere', 18) })),
      h('div.slot-text', {}, h('div.slot-name', { text: target?.name || 'Pick a material' }), h('div.slot-sub', { text: target ? where2(target) + ' · in your Library' : 'Click to pick one' })), h('span.slot-more', { html: icon('chevronDown', 11) })); };
  const pickTarget = () => openPicker(targetSel, { title: 'Material to update', current: target?.id, tabs: true, empty: 'No materials of yours in the Library yet.',
    items: list.map((m) => ({ id: m.id, name: m.name, group: where2(m), thumb: matThumb(m), icon: 'sphere', title: m.stack?.desc || '' })),
    onPick: (id) => { target = list.find((m) => m.id === id) || null; if (target) { const mt = assetMeta(target.id); tagsIn.value = mt.tags.join(', '); fav = mt.fav; if (!descIn.value.trim()) descIn.value = target.stack?.desc || ''; } drawSlot(); upd(); } });
  targetSel.addEventListener('click', pickTarget); targetSel.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickTarget(); } }); drawSlot();
  const nameField = h('label.field', {}, h('span', { text: 'Name' }), nameIn); const targetField = h('div.sv-target', {}, h('span.dim', { text: 'Material to update' }), targetSel);
  const modeBtn = (m: typeof mode, label: string, title: string) => h('button.btn.small' + (mode === m ? '.on' : ''), { type: 'button', text: label, title, 'aria-pressed': String(mode === m), onclick: () => { mode = m; modeRow.querySelectorAll('button').forEach((b, i) => { const on = (i === 0) === (m === 'name'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); upd(); } });
  const modeRow = h('div.row.sv-mode', {}, modeBtn('name', 'Save by name', 'A new material, or the one with the same name replaced'), list.length ? modeBtn('update', 'Update an existing material', 'Pick one of your materials and overwrite it with this one (its name stays)') : null);
  const upd = () => {
    nameField.hidden = mode === 'update'; targetField.hidden = mode !== 'update';
    if (mode === 'update') { state.className = 'note sv-state ' + (target ? 'warn-t' : 'warn-t'); state.innerHTML = target ? `Updates <b>${esc(target.name)}</b> in your Library with this material (made in ${target.stack.graph ? 'the Material Graph Editor' : 'Material Lab'}). Its name stays.` : 'Pick a material.'; oldRow.replaceChildren(); dropOld = false; return; }
    const n = clean(nameIn.value); const hit = n ? find(n) : null; const renamed = !!was && !!n && was.name.trim().toLowerCase() !== n.toLowerCase();
    state.className = 'note sv-state ' + (!n ? 'warn-t' : hit ? 'warn-t' : 'ok-t');
    state.innerHTML = !n ? 'Give it a name.' : hit ? `Replaces <b>${esc(hit.name)}</b> in your Library (made in ${hit.stack.graph ? 'the Material Graph Editor' : 'Material Lab'}).` : `A new material in your Library, under <b>Custom imports</b>.`;
    oldRow.replaceChildren(...(renamed && !hit ? [toggleRow(`Remove the old “${was.name}” (rename it)`, () => dropOld, (v) => { dropOld = v; }, 'On: the earlier save goes to the Recycle Bin, so the Library holds only the new name. Off: both stay, as two materials.')] : []));
    if (!renamed || hit) dropOld = false;
  };
  nameIn.addEventListener('input', upd); upd();
  let pic: HTMLElement; try { pic = h('img.sv-pic', { src: docPic(d, d.seed, 160), alt: '' }); } catch { pic = h('div.sv-pic'); }
  const G = graph ? graphLayer()?.p.graph as GraphDoc | undefined : undefined; const nx = (d.exposed || []).length;
  const body = h('div.form.sv-form', {},
    h('div.sv-top', {}, pic, h('div.sv-main', {},
      modeRow, nameField, targetField, state,
      h('p.note.dim', { text: `${where} · ${graph ? (G?.nodes.length ?? 0) + ' nodes' : d.layers.length + ' layers'} · ${nx ? nx + (nx === 1 ? ' parameter' : ' parameters') : 'no parameters'}` }))),
    h('label.field', {}, h('span', { text: 'Description' }), descIn),
    h('label.field', {}, h('span', { text: 'Tags (separated by commas)' }), tagsIn),
    selectRow('Size', [512, 1024, 2048, 4096].map((v) => ({ v, l: v >= 1024 ? v / 1024 + 'K' : String(v) })), () => size, (v) => { size = +v; }, 'The size the material is built at when you use it'),
    toggleRow('Add to favorites', () => fav, (v) => { fav = v; }, 'Shows it under Favorites in the Library'),
    oldRow);
  const ok = await modal('Save to Library', body, [{ label: 'Cancel', value: false }, { label: 'Save', value: true, primary: true }], { width: 520, onOpen: (r) => setTimeout(() => { r.querySelector<HTMLInputElement>('input.txt')?.select(); }, 0) });
  if (!ok) return;
  const updating = mode === 'update' && target; const name = updating ? target.name : clean(nameIn.value); if (!name) { toast('The material needs a name', 'bad'); return; }
  const desc = descIn.value.trim();
  if (name !== d.name || desc !== (d.desc || '') || size !== d.size) { touch(); d.name = name; if (desc) d.desc = desc; else delete d.desc; d.size = size; changed(); renderTop(); }
  try {
    const r = await api.saveSmart(name, { kind: 'smart-material', version: 1, name, description: desc || 'Made in ' + (graph ? 'the ' : '') + where, materialStack: true, stack: d, layers: [] });
    // updating saves under the material's own name, so the same file is overwritten (nothing to remove)
    if (dropOld && was?.stackPath) { try { await api.deleteAsset(was.stackPath); setAssetMeta(was.id, { fav: false, tags: [] }); } catch (e) { console.warn('remove old', e); } }
    ML.savedName = name; ML.dirty = false; saveDraft(); bus.emit('project');
    await loadLibrary(true);
    const it = find(name); setAssetMeta(it?.id || 'mat:stack/' + r.path, { fav, tags: tagsIn.value.split(',') });
    bus.emit('library');
    toast(updating ? `Updated “${name}” in your Library` : `Saved “${name}” to your Library: it is with the materials (Custom imports)`, 'ok');
  } catch (err: any) { toast('Could not save: ' + err.message, 'bad'); }
}
// ---------------------------------------------------------------- material files (.sfp with material.json)
const FILES_KEY = 'sp.matlab.files';
const normPath = (p: string) => p.replace(/\//g, '\\').toLowerCase();
function knownFiles(): string[] { try { return JSON.parse(localStorage.getItem(FILES_KEY) || '[]'); } catch { return []; } }
function noteFile(path: string) { try { localStorage.setItem(FILES_KEY, JSON.stringify([normPath(path), ...knownFiles().filter((x) => x !== normPath(path))].slice(0, 200))); } catch { /* */ } }
/** Whether a recent .sfp file is a material (saved or opened here), for the start screen's two lists. */
export const isMaterialFile = (path: string) => knownFiles().includes(normPath(path));
/** The name shown in the title bar while Material Lab is open. */
/** Workspace tabs (ui/wstabs.ts): a material open in a workspace this session (in it now, or set aside), or null. */
export function materialSession(k: Kind): { name: string; dirty: boolean; active: boolean } | null {
  const nm = (file: string | null, doc: MatDoc) => (file ? file.split(/[\\/]/).pop()!.replace(/\.sfp$/i, '') : doc.name || 'New material');
  if (ML.doc && kindOf(ML.doc) === k) return { name: nm(ML.file, ML.doc), dirty: ML.dirty, active: ML.active };
  const p = parked[k]; return p ? { name: nm(p.file, p.doc), dirty: p.dirty, active: false } : null;
}
/** Close a workspace's material (asking about unsaved changes). */
export async function closeMaterialSession(k: Kind): Promise<boolean> {
  if (!(await confirmMaterialDiscard(k))) return false;
  if (ML.doc && kindOf(ML.doc) === k) { if (ML.active) exitMatLab(); ML.doc = null; ML.file = null; ML.savedName = null; ML.dirty = false; undoS.length = 0; redoS.length = 0; }
  delete parked[k]; try { localStorage.removeItem(DRAFTS[k]); } catch { /* */ }
  bus.emit('project'); return true;
}
/** What happens to a project open in Texture Painting when a material workspace opens: ui/wstabs.ts sets it aside
 *  (kept, its GPU memory freed); without the tabs it is closed, asking to save it first. */
export const matHooks = { paintingAside: async (): Promise<boolean> => { if (!(await confirmDiscard())) return false; closeProject(); return true; } };
export const matLabTitle = () => ({ name: ML.file ? ML.file.split(/[\\/]/).pop()!.replace(/\.sfp$/i, '') : ML.doc?.name || 'New material', dirty: ML.dirty });
async function previewPng(n = 256): Promise<Blob | null> { try { return await (await fetch(materialPicture(ML.doc!, n))).blob(); } catch { return null; } }
/** Save the material as a file you can open again or give to someone (asks where the first time, or with `as`). */
export async function saveFile(as = false): Promise<boolean> {
  const d = ML.doc; if (!d) return false;
  const name = (ML.file ? ML.file.split(/[\\/]/).pop()!.replace(/\.sfp$/i, '') : d.name.trim()) || 'Material';
  let path = as ? null : ML.file;
  if (!path) {
    try {
      const r = await api.browseSave(name, ML.file ? ML.file.replace(/[\\/][^\\/]*$/, '') : null, 'Save material as');
      if (!r.path) return false;
      path = r.path;
    } catch {
      // no save dialog (the browser): download it instead
      const { blob } = await packMaterial(d, await previewPng());
      const a = h('a', { href: URL.createObjectURL(blob), download: safeFileName(name) + '.sfp' }) as HTMLAnchorElement; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      ML.dirty = false; saveDraft(); bus.emit('project'); return true;
    }
  }
  try {
    toast('Saving ' + name + '…');
    const preview = await previewPng();
    const { blob, missing } = await packMaterial(d, preview);
    const r = await api.saveProjectFile(path, blob);
    ML.file = r.path || path; ML.dirty = false; saveDraft(); noteFile(ML.file); bus.emit('project');
    api.noteRecentProject(ML.file).catch(() => {});
    if (preview) api.putThumb(pathKey(ML.file), preview).catch(() => {});
    toast(`Saved ${ML.file}` + (missing.length ? ` (not in it: ${missing.join(', ')})` : ''), missing.length ? 'bad' : 'ok', { label: 'Open folder', run: () => api.openPath(ML.file!.replace(/[\\/][^\\/]*$/, '')).catch(() => {}) }, 5000);
    return true;
  } catch (e: any) {
    // a file in the Projects folder that was listed, not picked, may not be written back: ask where
    if (!as && /403|Save as/i.test(e.message || '')) return saveFile(true);
    toast('Could not save: ' + (e.message || e), 'bad'); return false;
  }
}
const safeFileName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Material';
/** Unsaved changes in the material (open, or kept as the draft): save them, leave them, or stay. */
async function confirmMaterialDiscard(k: Kind): Promise<boolean> {
  // the material of that workspace: open, waiting, or its draft
  const open = ML.doc && kindOf(ML.doc) === k; const p = parked[k]; const dr = open || p ? null : loadDraft(k);
  const dirty = open ? ML.dirty : p ? p.dirty : !!dr?.dirty; if (!dirty) return true;
  const file = open ? ML.file : p ? p.file : dr?.file; const docName = open ? ML.doc!.name : p ? p.doc.name : dr?.doc.name;
  const name = file ? file.split(/[\\/]/).pop()!.replace(/\.sfp$/i, '') : docName || 'the material';
  const v = await modal(`${KIND_NAME[k]}: save changes to ${name}?`, `<p>The ${k === 'graph' ? 'graph' : 'material'} you were making in <b>${KIND_NAME[k]}</b> has changes that are not saved in a file. Opening another one in ${KIND_NAME[k]} replaces it.</p>`,
    [{ label: 'Cancel', value: null }, { label: 'Don’t save', value: 'discard' }, { label: 'Save', value: 'save', primary: true }], { width: 440 });
  if (v === 'save') {
    if (!open) { if (ML.doc) park(); if (!unpark(k)) { ML.docN++; ML.doc = dr!.doc; ML.file = dr!.file ?? null; ML.savedName = dr!.saved; ML.dirty = true; } }
    return saveFile();
  }
  if (v === 'discard') { delete parked[k]; try { localStorage.removeItem(DRAFTS[k]); } catch { /* */ } }
  return v === 'discard';
}
/** A material file opened anywhere (File › Open, a recent file, a double-click, a drop). */
async function openMaterialFile(zip: JSZip, path: string | null, name: string) {
  // ask about unsaved work before anything is put in the Library
  if (M.model && !(await matHooks.paintingAside())) return;
  // (which workspace it opens in: Material Graph for a graph, Material Lab for layers)
  let k: Kind = 'stack'; try { const j = JSON.parse(await zip.file('material.json')!.async('string')); if (j?.doc?.graph) k = 'graph'; } catch { /* unpack says what is wrong */ }
  if (!(await confirmMaterialDiscard(k))) return;
  const { doc, pics, mats, notes } = await unpackMaterial(zip);
  await openMatLab(doc, null, path, true);
  if (!ML.active || ML.doc !== doc) return;
  if (path) { noteFile(path); api.noteRecentProject(path).catch(() => {}); }
  const n = (k: number, w: string) => (k ? `${k} ${w}${k > 1 ? 's' : ''}` : '');
  const brought = [n(pics, 'picture'), n(mats, 'material')].filter(Boolean).join(' and ');
  toast(`Opened ${name}` + (brought ? ` · the ${brought} it brought ${pics + mats > 1 ? 'were' : 'was'} added to your Library (Custom Imports)` : '') + (notes.length ? ' · ' + notes.join('; ') : ''), notes.length ? 'bad' : 'ok', undefined, notes.length || brought ? 8000 : 3000);
}
const toBytes = passMat(`uniform sampler2D uA, uAl; uniform vec3 uInv; uniform float uHasAl, uLum; varying vec2 vUv; void main(){ vec3 c = clamp(texture2D(uA, vUv).rgb, 0.0, 1.0); c = mix(c, 1.0 - c, uInv);
  if(uLum > 0.5) c = vec3(dot(c, vec3(0.299, 0.587, 0.114)));   // emission as a mask
  gl_FragColor = vec4(c, uHasAl > 0.5 ? clamp(texture2D(uAl, vUv).r, 0.0, 1.0) : 1.0); }`, { uA: { value: null }, uAl: { value: null }, uHasAl: { value: 0 }, uLum: { value: 0 }, uInv: { value: new THREE.Vector3() } });
/** Which maps Export writes and how: a Material graph's output node decides which go out, their file names, glossiness
 *  and the normal format. */
function exportPlan() {
  const d = ML.doc!;
  const o = d.layers.filter((L) => L.type === 'graph' && L.on).map((L) => (L.p.graph as GraphDoc | undefined)?.nodes.find((x) => x.type === 'output')).filter(Boolean).pop()?.p;
  const extra = extraMaps(d); const outKey = (k: keyof ProcMaps) => (k === 'emissive' ? 'emis' : k);
  const opPack = o?.opPack || 'both';
  const names: [keyof ProcMaps, string][] = (['color', 'normal', 'rough', 'metal', 'height', 'ao', 'emissive', 'opacity'] as const)
    .filter((k) => (k !== 'emissive' && k !== 'opacity') || extra.includes(k)).filter((k) => outOn(o, outKey(k))).filter((k) => k !== 'opacity' || opPack !== 'alpha').map((k) => [k, outFile(o, outKey(k))]);
  const inv = (k: string): [number, number, number] => (k === 'rough' && o?.glossOut ? [1, 1, 1] : k === 'normal' && o?.nfmt === 'dx' ? [0, 1, 0] : [0, 0, 0]);
  /** opacity goes into the base color's alpha (Roblox's ColorMap) */
  const alphaIn = extra.includes('opacity') && outOn(o, 'opacity') && opPack !== 'file' ? 'color' : null;
  return { names, inv, alphaIn, lum: (k: string) => k === 'emissive' && !!o?.emMask };
}
async function exportMaps(...a: Parameters<typeof exportMaps_>): ReturnType<typeof exportMaps_> { return busy('Exporting maps…', () => exportMaps_(...a)) as any; }
async function exportMaps_() {
  const d = ML.doc; if (!d) return;
  toast('Building the maps at ' + d.size + '…', 'ok');
  await new Promise((r) => setTimeout(r, 30));
  const n = d.size; const maps = evaluate(tmpDef(d), { seed: d.seed }, n); const out = makeRT(n, n);
  const { names, inv, alphaIn, lum } = exportPlan();
  const base = (d.name || 'Material').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Material';
  const files: { name: string; data: Blob }[] = [];
  try {
    for (const [k, suf] of names) {
      const src = maps[k]; if (!src) continue; const al = k === alphaIn ? maps.opacity : undefined; const U = toBytes.uniforms;
      U.uA.value = src.texture; U.uInv.value.set(...inv(k)); U.uAl.value = al?.texture ?? null; U.uHasAl.value = al ? 1 : 0; U.uLum.value = lum(k) ? 1 : 0;
      pass(toBytes, out); U.uA.value = null; U.uAl.value = null; U.uHasAl.value = 0; U.uLum.value = 0; U.uInv.value.set(0, 0, 0);
      const blob: Blob | null = await new Promise((r) => pixelsToCanvas(readRT(out, n, n), n, n).toBlob(r, 'image/png'));
      if (blob) files.push({ name: `${base}_${suf}.png`, data: blob });
    }
  } finally { disposeMaps(maps); out.dispose(); trimPool(); }
  // asks where to save (starting in the Exports folder, or the last folder used), then offers to open it
  await deliver(base, files, base + '.zip');
}

/** A small picture of a material (its base color tile), for the start screen's templates. */
const tplPics = new Map<string, string>();
export function materialPicture(doc: MatDoc, n = 128): string {
  const k = n + '|' + doc.seed + JSON.stringify(doc.layers); const c = tplPics.get(k); if (c) return c;
  // only the base color is shown: the other maps (and the nodes only they need) are not drawn
  const def = tmpDef(doc); const maps = evaluate({ ...def, build: (p, g) => { const o = def.build(p, g); const z = g.constant(0); return { color: o.color, rough: z, metal: z, height: z, normal: z, ao: z }; } }, { seed: doc.seed }, n); const out = makeRT(n, n);
  toBytes.uniforms.uA.value = maps.color.texture; pass(toBytes, out); toBytes.uniforms.uA.value = null;
  const url = pixelsToCanvas(readRT(out, n, n), n, n).toDataURL(); disposeMaps(maps); out.dispose(); tplPics.set(k, url); return url;
}
/** A template's picture for the start screen: the stored one, or drawn in the background and kept on disk (a graph with
 *  simulations takes a while, and the page must not wait for it). */
export const templateThumb = (doc: MatDoc) => thumbUrl(thumbKey('template', doc.seed, doc.layers.map(({ uid: _uid, ...L }) => L)), async () => (await fetch(materialPicture(doc))).blob());
export { newDoc, defaultsOf };
/** For tests. */
/** For tests: how many graph nodes a stack makes, and its built tiles as bytes (8-bit maps; height shows in the normal). */
const testNodes = (d: MatDoc, o: Parameters<typeof buildStack>[2] = {}) => { const g = new Graph(); buildStack(d, g, o); return g.nodes.length; };
const testPixels = (d: MatDoc, n = 128, o: Parameters<typeof buildStack>[2] = {}) => {
  const m = evaluate(tmpDef(d, o), { seed: d.seed }, n); const out: Record<string, Uint8Array> = {};
  for (const k of ['color', 'rough', 'metal', 'normal', 'ao', 'emissive', 'opacity'] as const) { const r = m[k]; if (r) out[k] = readRT(r, n, n); }
  disposeMaps(m); return out;
};
export const mlTest = { graph: GRAPH, procToGraph, gview: () => gview, exportNames: () => exportPlan(), openGraph: (L: MLayer) => openGraph(L), nodes: testNodes, pixels: testPixels, ring3: () => (ring3 ? { on: ring3.ring.visible, r: ring3.ring.scale.x, inScene: !!ring3.ring.parent } : null), pack: async () => (await packMaterial(ML.doc!, await previewPng())).blob, openBlob: (b: Blob) => openProjectBlob(b, null), state: () => ML, probe: async (u: string) => { const m = await import('../core/textures'); const t = m.getTex(u); return { has: !!t, err: m.texError(u), w: (t?.image as any)?.width }; }, insert, imageLayer, newLayer, changed: () => changed(true), renderTop, setEnv, setShape };

/** The Nodes tab of the dock (only in Material Graph's layout): the node library. */
export function nodesPanelDef() {
  const lib = createNodeLibrary((key) => { if (ML.active && isGraphDoc()) gview.addKey(key); });
  return { id: 'nodes', title: 'Nodes', icon: 'nodes', el: lib.el, app: 'graph' as const };
}
