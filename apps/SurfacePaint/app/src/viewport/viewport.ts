// The 3D (and optional 2D texture) viewport: camera, lighting, environment, overlays and pointer input.
import type { PathStroke } from '../core/state';
import { SL, guideLoops, sliceThrough } from '../paths/slice';
import { GL, startGradient, moveGradientEnd, applyGradient, cancelGradient, gradGroup, addStop, moveStop, removeStop, setStopColor } from '../painting/gradlive';
import { openColorPicker } from '../ui/colorpicker';
import { pxPerUnit, toUV, fromUV, applyCam, zoomAt, panBy, rotStart, rotMove, frameNav, snapLine, drawLine } from './nav2d';
import * as THREE from 'three';
import { setPick, setHover, endPick, setNotice } from './sethighlight';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LightRig, studioEnv, loadEnv, cachedEnv, applyTone, sunAngles, LIGHT_DEFAULTS, type EnvInfo } from '../gl/lighting';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { viewTex } from '../core/snapshot';
import { particleRelease, particleFinishNow, particleFrame } from '../painting/particlesim';
bus.on('tool', () => particleFinishNow());
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { renderer, fsCam, makeRT, readRT, pass as gpuPass } from '../gl/gpu';
import { matInspect, mat2D, matCopy , PIX_U } from '../gl/shaders';
import { S, Ch, allLayers, activeLayer, appBusy, toolLock, type Layer } from '../core/state';
import { partNameOfFace, facesOfPart, partOn, togglePart, soloPart } from '../layers/geomask';
import { HIDDEN, partOfFace, facesOfName, togglePartHidden, isolatePart } from './hideparts';
import { syncMultiEdit } from '../layers/layers';
import '../decals/decals';
import { initDecalTool, decalDown, decalMove, decalUp, decalHandleAt, depthArrowsView } from '../decals/decaltool';
import { initDecalGizmo, gizmoDown, gizmoMove, gizmoUp, gizmoHover } from '../decals/decalgizmo';
import { initFillGizmo, fillGizmoDown, fillGizmoMove, fillGizmoUp, fillGizmoHover } from '../layers/fillgizmo';
import { PREFS, setPrefs } from '../core/prefs';
import { G, RES, flags, view, modelGroup, modelMesh, wireMesh, wireMat, emisOnly, requestRender, meshMaps, bakeLive, setTexPreview } from '../core/core';
import { TS, applySetMaterials, refreshStaleSets } from '../layers/sets';
import { updateSymVisuals, symHandleAt, symDragStart, symDragMove, symDragEnd, setSymHover } from '../painting/symmetry';
import { snapScreen, snap2D, hideSnapDot, snapHooks } from '../painting/snap';
import { pathEdit, flushPathRenders, syncSelectedPath, layerPaths, selectPath, movePathBy, pathGate, finishPath, schedulePaths } from '../paths/paths';
import { M, modelScale, uvLineGeometry } from '../core/model';
import { composite } from '../layers/compositor';
import { updateThumbs } from '../layers/layers';
import { applyPath, live, flushDabs, raycastAt, worldPerPixel, symVariants, beginStroke, endStroke, strokeStart, strokeTo, drag, pathDabs, straightLine, path, pathCurve, pathSegments, pathSnap, commitPathEdit, Anchor, polyFacesAt, polyFillFaces, rayPlaneAt, colorFill, facesGeometry, pickAt, readAt, dab2D, pickHook, polyFacesFrom, faceAtUV, facesUVGeometry, edgeDistUV, polyInfo, stampTangent, PT, facesInScreenShape, withSymmetryFaces, brushLocalR, brushUVR, surfaceAtUV, uvPerUnit } from '../painting/stroke';
import { selectUVPolygon, selectFaces, selectIsland, selectColor, initSelectionView, type SelOp } from '../painting/selection';
import { getTex } from '../core/textures';
import { xsel, xformHit, xformStart, xformMove, xformEnd, drawXform, clearXform, XF_CURSOR, arcOf, arcDragPoint, moveArcBy, newArcAt, setArc, regenArc, arcFromScreenBox , type ShapeKind } from '../paths/pathshape';

/** The Arc button arms this: the next click on the model places an arc there. */
/** The next box drag on the model draws an arc or a shape (Path tool › Shapes). */
export const arcPlace = { on: false, kind: 'arc' as ShapeKind };
import { bus, clamp, hexToRgb, esc } from '../util';
import { toast } from '../ui/toast';
import { api } from '../io/api';

export const scene = new THREE.Scene();
export let camera: THREE.PerspectiveCamera;
export let controls: OrbitControls;
let canvas: HTMLCanvasElement;
/** The lights (shared with Material Lab and Material Graph: gl/lighting.ts): the environment, the sun with its soft
 *  shadows, and the fill from the sky and ground (the Roblox preview's outdoor ambient). */
const rig = new LightRig(scene, 1.9);
const sun = rig.sun;
let composer: EffectComposer | null = null; let bloomPass: UnrealBloomPass; let glowComposer: EffectComposer | null = null; let mixPass: ShaderPass;
let renderPass: RenderPass; let bokehPass: BokehPass | null = null; let gradePass: ShaderPass | null = null;
const black1 = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black1.needsUpdate = true;
const postOn = () => { const p = S.disp.post; return !!p && (p.dof || p.grade || p.vignette > 0); };

/** Alt+click a mask thumbnail: the 3D and 2D views show that layer's mask in gray until you Alt+click it again or
 *  press Esc (or pick another view). */
export const maskView = { L: null as Layer | null };
let maskBadge: HTMLElement | null = null;
export function setMaskView(L: Layer | null) {
  maskView.L = L && L.mask ? L : null;
  if (!maskBadge) { maskBadge = document.createElement('div'); maskBadge.className = 'mask-badge'; canvas.parentElement?.appendChild(maskBadge); }
  maskBadge.hidden = !maskView.L;
  if (maskView.L) maskBadge.innerHTML = `<b>Mask</b> of ${maskView.L.name.replace(/[<&]/g, '')} <span>Alt+click the mask again or press Esc to go back</span>`;
  requestRender(); bus.emit('mask-view');
}
const soloTex = () => { const L = maskView.L; if (!L) return null; if (!L.mask || !allLayers().includes(L)) { setMaskView(null); return null; } return L.mask.rt.texture; };
export const VIEWS: Record<string, { label: string; ch?: Ch; mode?: number; key?: string }> = {
  pbr: { label: 'Material', key: 'M' },
  color: { label: 'Base color', ch: 'color', mode: 0 }, rough: { label: 'Roughness', ch: 'rough', mode: 1 },
  metal: { label: 'Metallic', ch: 'metal', mode: 1 }, normal: { label: 'Normal', ch: 'normal', mode: 0 },
  height: { label: 'Height', ch: 'height', mode: 1 }, emis: { label: 'Emissive mask', ch: 'emis', mode: 1 }, opacity: { label: 'Opacity', ch: 'opacity', mode: 1 },
  checker: { label: 'UV checker', mode: 3 }, overlap: { label: 'UV overlap', mode: 4 }, density: { label: 'Texel density', mode: 5 },
};

// ---------------------------------------------------------------- environment
let currentEnv: EnvInfo | null = null;
/** Light the scene with the studio or a Library sky. With "sun from the sky" on, the sun moves to where the sky's
 *  own sun is (and turns with the sky), so the shadows and highlights match the picture. */
export async function setEnvironment(id: string, path?: string, o: { keepSun?: boolean } = {}) {
  let e: EnvInfo;
  if (id === 'studio' || !path) { e = studioEnv(); id = 'studio'; }
  else { if (!cachedEnv(id)) toast('Loading environment…'); e = await loadEnv(id, path); }
  currentEnv = e; S.disp.envId = id; rig.setEnv(e); if (S.disp.bg2d === 'env') apply2DBackground();
  const d = S.disp;
  if (e.sun && !o.keepSun && (d as any).sunFromSky !== false && !(d as any).roblox) { const a = sunAngles(e.sun.dir); Object.assign(d, { sunFollowEnv: true, sunCam: false, sunAz: a.az, sunEl: Math.round(THREE.MathUtils.clamp(a.el, 3, 89) * 10) / 10 }); bus.emit('display-panel'); }
  applyDisplay();
}
/** Put the sun back where the sky's sun is (the "Sun from the sky" button). False when the sky has none. */
export function sunToSky() {
  const e = currentEnv; if (!e?.sun) return false; const a = sunAngles(e.sun.dir);
  Object.assign(S.disp, { sunFollowEnv: true, sunCam: false, sunAz: a.az, sunEl: Math.round(THREE.MathUtils.clamp(a.el, 3, 89) * 10) / 10 }); applyDisplay(); bus.emit('display-panel'); bus.emit('sun'); return true;
}
export const envHasSun = () => !!currentEnv?.sun;

// ---------------------------------------------------------------- sun
/** Camera axes in world space: right, up, and back (towards the viewer). */
function camAxes() { const m = camera.matrixWorld; return [new THREE.Vector3().setFromMatrixColumn(m, 0), new THREE.Vector3().setFromMatrixColumn(m, 1), new THREE.Vector3().setFromMatrixColumn(m, 2)]; }
/** Where the sun shines from (world space, unit). With "follow the camera" it keeps its angle to the view
 * (over your shoulder) while you orbit; otherwise it is fixed in the world (and may turn with the environment). */
export function sunDirection() {
  const d = S.disp;
  if (d.sunCam && camera) {
    const [r, u, b] = camAxes(); const az = THREE.MathUtils.degToRad(d.sunCamAz), el = THREE.MathUtils.degToRad(d.sunCamEl);
    return b.multiplyScalar(Math.cos(el) * Math.cos(az)).addScaledVector(r, Math.cos(el) * Math.sin(az)).addScaledVector(u, Math.sin(el)).normalize();
  }
  const az = (d.sunFollowEnv ? THREE.MathUtils.degToRad(d.envRot) : 0) + d.sunAz, el = THREE.MathUtils.degToRad(d.sunEl);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
}
function placeSun() { applyLights(); placeSunGizmo(); }
/** Everything about the lights from the display settings (through the shared rig). */
function applyLights() {
  const d = S.disp as typeof S.disp & Record<string, any>;
  rig.apply({ sunDir: sunDirection(), sun: d.light, envIntensity: d.envIntensity, fill: d.ambient || 0, envRot: THREE.MathUtils.degToRad(d.envRot),
    shadows: d.shadows !== false, softness: d.shadowSoft ?? LIGHT_DEFAULTS.softness, balance: d.envBalance !== false && !d.roblox, sunColor: d.sunSkyColor !== false && !d.roblox,
    background: { sky: d.bg === 'env', blur: d.bgBlur, color: d.bgColor, toneMapped: (d.bloom && d.bloomStrength > 0) || postOn(), tone: d.tone, exposure: d.exposure } });
}
/** Point the sun along a world direction (stored in the current mode: world angles, or angles to the camera). */
export function setSunDirection(dir: THREE.Vector3, emit = true) {
  const d = S.disp; const v = dir.clone().normalize();
  if (d.sunCam) {
    const [r, u, b] = camAxes();
    d.sunCamAz = Math.round(THREE.MathUtils.radToDeg(Math.atan2(v.dot(r), v.dot(b))) * 10) / 10;
    d.sunCamEl = THREE.MathUtils.clamp(Math.round(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.dot(u), -1, 1))) * 10) / 10, -85, 89);
  } else {
    const rot = d.sunFollowEnv ? THREE.MathUtils.degToRad(d.envRot) : 0;
    d.sunAz = Math.atan2(v.x, v.z) - rot; d.sunEl = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.y, -1, 1))), -85, 89);
  }
  applyDisplay(); if (emit) { bus.emit('display-panel'); bus.emit('sun'); }
}
/** Sun tool: turn the sun so it shines straight onto the surface under the cursor. */
function aimSun(x: number, y: number) {
  const hit = raycastAt(x, y); if (!hit) return false;
  setSunDirection(hit.n.clone().transformDirection(modelMesh.matrixWorld).normalize()); return true;
}

// ---- gizmo: a small sun on a dome around the model, with its path to the center and the horizon ring
const GIZMO_R = 2.15;
const sunGizmo = new THREE.Group(); sunGizmo.visible = false; sunGizmo.renderOrder = 40;
const sunSprite = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.translate(64, 64); g.strokeStyle = '#ffd25c'; g.lineWidth = 7; g.lineCap = 'round';
  for (let i = 0; i < 8; i++) { g.save(); g.rotate((i * Math.PI) / 4); g.beginPath(); g.moveTo(0, 36); g.lineTo(0, 54); g.stroke(); g.restore(); }
  g.fillStyle = '#ffd25c'; g.beginPath(); g.arc(0, 0, 26, 0, Math.PI * 2); g.fill(); g.lineWidth = 3; g.strokeStyle = '#7a5300'; g.stroke();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true }));
  s.scale.setScalar(0.06); s.renderOrder = 42; return s;
})();
const sunRay = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: 0xffd25c, dashSize: 0.08, gapSize: 0.06, transparent: true, opacity: 0.75 }));
sunRay.renderOrder = 41;
const horizon = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 96 }, (_, i) => new THREE.Vector3(Math.cos((i / 96) * Math.PI * 2) * GIZMO_R, 0, Math.sin((i / 96) * Math.PI * 2) * GIZMO_R))), new THREE.LineBasicMaterial({ color: 0xffd25c, transparent: true, opacity: 0.22 }));
horizon.renderOrder = 40;
const arcLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd25c, transparent: true, opacity: 0.4 }));
arcLine.renderOrder = 40;
sunGizmo.add(horizon, arcLine, sunRay, sunSprite);
let sunGizmoHot = false; // a Shift+right drag shows it from any tool
bus.on('tool', () => { placeSunGizmo(); requestRender(); }); bus.on('model', () => { placeSunGizmo(); requestRender(); });
function placeSunGizmo() {
  if (!sunGizmo.parent && typeof scene !== 'undefined') scene.add(sunGizmo);
  sunGizmo.visible = !!M.model && S.disp.sunGizmo !== false && (S.tool === 'sun' || sunGizmoHot) && S.mode !== 'bake';
  if (!sunGizmo.visible) return;
  const dir = sunDirection(); const p = dir.clone().multiplyScalar(GIZMO_R);
  sunSprite.position.copy(p);
  (sunRay.geometry as THREE.BufferGeometry).setFromPoints([p, new THREE.Vector3()]); sunRay.computeLineDistances();
  // the vertical arc from the horizon up to the sun, so its height reads at a glance
  const flat = new THREE.Vector3(dir.x, 0, dir.z); if (flat.lengthSq() < 1e-6) flat.set(1, 0, 0); flat.normalize();
  const el = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)); const pts = [];
  for (let i = 0; i <= 24; i++) { const a = (el * i) / 24; pts.push(flat.clone().multiplyScalar(Math.cos(a) * GIZMO_R).setY(Math.sin(a) * GIZMO_R)); }
  arcLine.geometry.dispose(); arcLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
}
function sunGizmoAt(x: number, y: number) {
  if (!sunGizmo.visible) return false;
  const r = view.rect3D(); const w = sunSprite.position.clone().project(camera);
  const sx = ((w.x + 1) / 2) * r.width + r.left, sy = ((1 - w.y) / 2) * r.height + r.top;
  return w.z < 1 && Math.hypot(sx - x, sy - y) < 18;
}
/** Dragging the gizmo: the sun follows the cursor over the dome (or its rim when the cursor is outside it). */
function dragSunGizmo(x: number, y: number) {
  const r = view.rect3D(); const ndc = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, camera);
  const o = rc.ray.origin, d = rc.ray.direction; const b = o.dot(d), c = o.lengthSq() - GIZMO_R * GIZMO_R; const disc = b * b - c;
  let p: THREE.Vector3;
  if (disc >= 0) p = o.clone().addScaledVector(d, -b - Math.sqrt(disc)); // the front of the dome
  else p = o.clone().addScaledVector(d, -b); // outside: the nearest point on the ray, pulled onto the dome's rim
  setSunDirection(p.normalize());
}
export function applyDisplay() {
  const d = S.disp;
  if (!currentEnv) { currentEnv = studioEnv(); rig.setEnv(currentEnv); }
  placeSun();
  applyTone(d.tone, d.exposure);
  for (const t of TS.sets) { const m = t.display.mat; m.emissive.set(d.tint); m.emissiveIntensity = d.strength; m.color.set(d.colorTint); m.needsUpdate = true; }
  wireMesh.visible = d.wire;
  apply2DBackground();
  mat2D.uniforms.uPix.value = d.pixelView ? 1 : 0; mat2D.uniforms.uGrid.value = d.pixelGrid ? 1 : 0; PIX_U.uPixView.value = d.pixelView ? 1 : 0;
  requestRender();
}

// ---------------------------------------------------------------- 2D view
const v2 = { cx: 0.5, cy: 0.5, zoom: 0, /** view turn in radians (Alt + left drag) */ rot: 0, scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1), lines: null as THREE.LineSegments | null };
const plane2D = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0), mat2D);
v2.scene.add(plane2D);
const border2D = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0)), new THREE.LineBasicMaterial({ color: 0x777777 }));
v2.scene.add(border2D);
v2.scene.background = new THREE.Color('#1d1d1d');
// the chosen 2D background, behind the square (screen-sized checkers like Photoshop's, a flat color, or the environment)
const BG2D_MODES = ['default', 'dark', 'light', 'gray', 'white', 'env'];
const bg2DMat = new THREE.ShaderMaterial({
  vertexShader: `void main(){ gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `uniform int uMode; uniform sampler2D uEnv; uniform float uHasEnv, uExp; uniform vec3 uSky, uGround; uniform vec4 uVp;
  void main(){
    vec2 p = gl_FragCoord.xy - uVp.xy; vec2 s = p/uVp.zw; vec3 c;
    float k = mod(floor(p.x/8.0) + floor(p.y/8.0), 2.0);
    if(uMode == 1) c = mix(vec3(0.11), vec3(0.17), k);
    else if(uMode == 2) c = mix(vec3(1.0), vec3(0.8), k);
    else if(uMode == 3) c = vec3(0.2);
    else if(uMode == 4) c = vec3(1.0);
    else if(uHasEnv > 0.5){
      // the panorama's middle band, filling the view (no stretching), toned for the screen
      float a = uVp.z/uVp.w; vec2 uv = vec2(0.5 + (s.x - 0.5)*0.5, 0.5 + (s.y - 0.5)*0.5/a*2.0);
      vec3 h = texture2D(uEnv, clamp(uv, vec2(0.0, 0.02), vec2(1.0, 0.98))).rgb*uExp; c = pow(1.0 - exp(-h), vec3(1.0/2.2));
    } else c = mix(uGround, uSky, s.y)*0.85;
    gl_FragColor = vec4(c, 1.0);
  }`,
  uniforms: { uMode: { value: 0 }, uEnv: { value: null }, uHasEnv: { value: 0 }, uExp: { value: 1 }, uSky: { value: new THREE.Color() }, uGround: { value: new THREE.Color() }, uVp: { value: new THREE.Vector4(0, 0, 1, 1) } },
  depthTest: false, depthWrite: false,
});
const bg2D = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).translate(0.5, 0.5, 0), bg2DMat);
bg2D.renderOrder = -10; bg2D.visible = false; bg2D.frustumCulled = false;
const _vp = new THREE.Vector4();
bg2D.onBeforeRender = (r) => { r.getCurrentViewport(_vp); bg2DMat.uniforms.uVp.value.copy(_vp); };
v2.scene.add(bg2D);
/** Apply the 2D background (S.disp.bg2d); the texture is hidden too when `hideTex` (UV Editing's choice). */
export const bg2DHooks = { hideTex: () => false };
export function apply2DBackground() {
  const mode = BG2D_MODES.indexOf(S.disp.bg2d || 'default'); const u = bg2DMat.uniforms; const hide = (() => { try { return bg2DHooks.hideTex(); } catch { return false; } })();
  bg2D.visible = mode > 0 || hide; u.uMode.value = Math.max(0, mode);
  if (mode === 5) { const e = currentEnv; u.uEnv.value = e?.bg || null; u.uHasEnv.value = e?.bg ? 1 : 0; u.uExp.value = (S.disp.envIntensity ?? 1) * (e?.gain ?? 1); if (e) { u.uSky.value.copy(e.sky); u.uGround.value.copy(e.ground); } }
  if (mode <= 0 && hide) u.uMode.value = 3;   // texture hidden on the usual background: dark gray
  mat2D.uniforms.uSeeBg.value = mode > 0 ? 1 : 0; mat2D.uniforms.uHideTex.value = hide ? 1 : 0;
  requestRender();
}

/** How much of the viewport the left view takes when 2D and 3D are side by side (drag the bar between them; double-click: 42%). */
const SPLIT0 = 0.42;
let splitFrac = (() => { try { const v = +(localStorage.getItem('sp.view.split') || 0); return v >= 0.1 && v <= 0.9 ? v : SPLIT0; } catch { return SPLIT0; } })();
export const getSplit = () => splitFrac;
export function setSplit(f: number | null) {
  splitFrac = f == null ? SPLIT0 : Math.max(0.1, Math.min(0.9, f));
  try { if (f == null) localStorage.removeItem('sp.view.split'); else localStorage.setItem('sp.view.split', String(splitFrac)); } catch { /* */ }
  requestRender(); bus.emit('viewrects');
}
export function rects() {
  const r = canvas.getBoundingClientRect();
  const mode = S.disp.viewMode;
  if (mode === '3d') return { r3: r, r2: null as DOMRect | null };
  if (mode === '2d') return { r3: null as DOMRect | null, r2: r };
  // Substance layout: 2D on the left, 3D on the right (F4 swaps)
  const w2 = Math.round(r.width * splitFrac);
  const left = new DOMRect(r.left, r.top, w2, r.height), right = new DOMRect(r.left + w2 + 1, r.top, r.width - w2 - 1, r.height);
  return S.disp.swap ? { r3: left, r2: right } : { r3: right, r2: left };
}
export function viewRects() { return canvas ? rects() : { r3: null, r2: null }; }
snap2D.rect = () => (canvas ? rects().r2 : null); snap2D.toUV = (x, y) => screenToUV(x, y); snap2D.toScreen = (u, v) => uvToScreen(u, v);
/** Pixels per UV unit in the 2D view, and the UV under a screen point. */
function zoom2D(r: DOMRect) { return pxPerUnit(v2, r); }
export function screenToUV(x: number, y: number) { const { r2 } = rects(); return r2 ? toUV(v2, r2, x, y) : null; }
export function uvToScreen(u: number, v: number) { const { r2 } = rects(); return r2 ? fromUV(v2, r2, u, v) : null; }
/** The 2D view's scene (0–1 UV space), for overlays such as the UV check. */
export const v2Scene = () => v2.scene;
/** Frame the texture: centered, fitted and straight again. */
export function frame2D() { frameNav(v2); requestRender(); }

// ---------------------------------------------------------------- overlays
const ringGeo = new THREE.RingGeometry(0.93, 1, 64);
const sqGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(2, 2));
const rings = Array.from({ length: 64 }, (_, i) => {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: i ? 0x8db8ff : 0xffffff, transparent: true, opacity: i ? 0.5 : 0.85, depthTest: false, side: THREE.DoubleSide }));
  m.renderOrder = 30; m.visible = false; scene.add(m);
  const sq = new THREE.LineSegments(sqGeo, new THREE.LineBasicMaterial({ color: i ? 0x8db8ff : 0xffffff, transparent: true, opacity: 0.7, depthTest: false }));
  sq.visible = false; m.add(sq); (m as any).sq = sq;
  return m;
});
// the selected alpha, shown under the cursor the way it will stamp (instead of an empty square)
const alphaPrevMat = () => new THREE.ShaderMaterial({
  transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  uniforms: { uTex: { value: null }, uA: { value: 0 }, uOp: { value: 0.55 }, uCol: { value: new THREE.Color(0xffffff) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform sampler2D uTex; uniform float uA, uOp; uniform vec3 uCol; varying vec2 vUv; void main(){ vec4 t = texture2D(uTex, vUv); float a = uA > 0.5 ? t.a : dot(t.rgb, vec3(0.299, 0.587, 0.114)); if (a < 0.02) discard; gl_FragColor = vec4(uCol, a * uOp); }',
});
const alphaGeo = new THREE.PlaneGeometry(2, 2);
const alphaPrev = rings.map((r, i) => { const m = new THREE.Mesh(alphaGeo, alphaPrevMat()); m.visible = false; m.renderOrder = 31; if (i) (m.material as THREE.ShaderMaterial).uniforms.uCol.value.set(0x8db8ff); scene.add(m); return m; });
const alphaPrev2D = new THREE.Mesh(alphaGeo, alphaPrevMat()); alphaPrev2D.visible = false; alphaPrev2D.renderOrder = 6; v2.scene.add(alphaPrev2D);
/** The texture of the current brush alpha, or null while it loads / when there is none. */
function brushAlphaTex() { const al = S.brush.alpha; if (!al) return null; const t = al.tex || getTex(al.url); if (t) al.tex = t; return t; }
function setAlphaPrev(m: THREE.Mesh, tex: THREE.Texture) { const u = (m.material as THREE.ShaderMaterial).uniforms; u.uTex.value = tex; u.uA.value = S.brush.alpha?.useAlphaChannel ? 1 : 0; m.visible = true; }
const ringIn = new THREE.Mesh(new THREE.RingGeometry(0, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, depthTest: false, side: THREE.DoubleSide }));
ringIn.renderOrder = 29; ringIn.visible = false; scene.add(ringIn);
/** The brush cursor's look on a surface, for other 3D views (Material Lab's preview): the same ring and the faint
 *  inner disc that shows the hardness. Both lie in their XY plane with radius 1; place them with placeBrushRing. */
export function makeBrushRing() {
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide }));
  const inner = new THREE.Mesh(ringIn.geometry, (ringIn.material as THREE.Material).clone());
  ring.renderOrder = 30; inner.renderOrder = 29; ring.visible = inner.visible = false; ring.frustumCulled = inner.frustumCulled = false;
  return { ring, inner };
}
/** Lay the cursor on a surface: at `pos` (world), facing `n`, radius `r` (world), the inner disc at `hardness`. */
export function placeBrushRing(c: { ring: THREE.Mesh; inner: THREE.Mesh }, pos: THREE.Vector3, n: THREE.Vector3, r: number, hardness: number) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n.clone().normalize());
  const p = pos.clone().addScaledVector(n, r * 0.02);
  c.ring.position.copy(p); c.ring.quaternion.copy(q); c.ring.scale.setScalar(r);
  c.inner.position.copy(p); c.inner.quaternion.copy(q); c.inner.scale.setScalar(r * Math.max(0.02, hardness));
  c.ring.visible = c.inner.visible = true;
}
/** The 2D brush cursor, its alpha preview and the linked rings (UV Editing has none of them). */
export function hideCursors2D() { cursor2D.visible = false; alphaPrev2D.visible = false; link2D.visible = false; link3D.visible = false; requestRender(); }
function hideRings() { rings.forEach((r) => (r.visible = false)); alphaPrev.forEach((m) => (m.visible = false)); ringIn.visible = false; }

/** Symmetry planes, cut lines, radial axis and handles live in ./symmetry. */
export const updateSymPlane = () => updateSymVisuals();

const pathGroup = new THREE.Group(); modelMesh.add(pathGroup);
const anchorGeo = new THREE.SphereGeometry(1, 14, 10);
// paths, their points and the preview are depth tested: the model hides whatever is on its far side (no x-ray)
const mk = (color: number, depth: boolean, opacity: number) => new THREE.MeshBasicMaterial({ color, depthTest: depth, depthWrite: false, transparent: true, opacity });
const anchorMat = mk(0x4f8fe6, true, 1), anchorSharpMat = mk(0xffffff, true, 1), anchorHoverMat = mk(0xffb547, true, 1);
const ghostMat = mk(0xffb547, true, 0.85);
const lineFront = new THREE.LineBasicMaterial({ color: 0x6aa7ff, transparent: true, opacity: 0.95, depthWrite: false });
/** The next segment, from the last point to the cursor (dashed, like Substance's pen preview). */
const previewMat = new THREE.LineDashedMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, dashSize: 1, gapSize: 1 });
const previewLine = new THREE.Line(new THREE.BufferGeometry(), previewMat); previewLine.renderOrder = 20; previewLine.frustumCulled = false; previewLine.visible = false;
/** Where the next point would go (model space), or null when no preview shows. */
let previewAt: { p: THREE.Vector3; n: THREE.Vector3 } | null = null;
// the Path tool's cursor: a two-toned Bézier pen nib (hot spot at its tip), with a + over a line and a ring over a closable first point
const penSvg = (badge: string) => `<svg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 26 26'>`
  + `<path d='M2 2 L6.5 15 L11 18.5 L18.5 11 L15 6.5 Z' fill='white' stroke='black' stroke-width='1.3' stroke-linejoin='round'/>`
  + `<path d='M2 2 L6.5 15 L11 18.5 L8.6 8.6 Z' fill='%23333'/><path d='M2 2 L8.6 8.6' stroke='black' stroke-width='1.1'/><circle cx='8.6' cy='8.6' r='1.6' fill='white' stroke='black' stroke-width='1'/>`
  + `<path d='M11 18.5 L13.5 21 L21 13.5 L18.5 11 Z' fill='%234f8fe6' stroke='black' stroke-width='1.1' stroke-linejoin='round'/>${badge}</svg>`;
const penCur = (badge = '') => `url("data:image/svg+xml,${penSvg(badge).replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, "'")}") 2 2, crosshair`;
const PEN = penCur(), PEN_ADD = penCur(`<path d='M18 21h7M21.5 17.5v7' stroke='black' stroke-width='3'/><path d='M18 21h7M21.5 17.5v7' stroke='white' stroke-width='1.4'/>`),
  PEN_CLOSE = penCur(`<circle cx='21' cy='21' r='3.6' fill='none' stroke='black' stroke-width='3'/><circle cx='21' cy='21' r='3.6' fill='none' stroke='%23ffb547' stroke-width='1.5'/>`);
export const PATH_CURSORS = { PEN, PEN_ADD, PEN_CLOSE };
const otherFront = new THREE.LineBasicMaterial({ color: 0xb0b0b0, transparent: true, opacity: 0.55, depthWrite: false });
const otherHover = new THREE.LineBasicMaterial({ color: 0xffb547, transparent: true, opacity: 0.95, depthWrite: false });
const ghost = new THREE.Mesh(anchorGeo, ghostMat); ghost.renderOrder = 22; ghost.visible = false;
/** What the cursor is over in path mode: an anchor (drag it), a spot on the line (insert a point), or another path (select it). */
const pathHover = { anchor: -1, seg: -1, at: null as THREE.Vector3 | null, other: null as any };
/** Curve points pulled onto the surface and lifted a little along its normal, so depth testing shows what is hidden. */
/** The path's line on the surface: points every so often (so straight bits do not cut through curved parts), each
 *  laid onto the surface and lifted off it, so the whole path stays in sight like Substance's. */
function surfacePts(pts: THREE.Vector3[]) {
  const sc = modelScale() || 1; const lift = 0.009 / sc; const maxLen = 0.012 / sc; const out: THREE.Vector3[] = [];
  const put = (p: THREE.Vector3) => { const sn = snapPoint(p); out.push(sn ? sn.p.addScaledVector(sn.n, lift) : p.clone()); };
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) { const a = pts[i - 1], b = pts[i]; const n = Math.min(64, Math.floor(a.distanceTo(b) / maxLen)); for (let k = 1; k <= n; k++) put(a.clone().lerp(b, k / (n + 1))); }
    put(pts[i]);
  }
  return out;
}
function snapPoint(p: THREE.Vector3) {
  const g = M.model?.geometry as any; if (!g?.boundsTree) return null;
  const res = g.boundsTree.closestPointToPoint(p, {}); if (!res) return null;
  const idx = g.index.array, P = g.attributes.position; const f = res.faceIndex;
  const a = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3]), b = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 1]), c = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 2]);
  const n = b.sub(a).cross(c.sub(a)).normalize();
  return { p: (res.point as THREE.Vector3).clone(), n };
}
function addLine(pts: THREE.Vector3[], front: THREE.Material, back: THREE.Material | null) {
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const l1 = new THREE.Line(geo, front); l1.renderOrder = 19; l1.frustumCulled = false; pathGroup.add(l1);
  if (back) { const l2 = new THREE.Line(geo, back); l2.renderOrder = 18; l2.frustumCulled = false; pathGroup.add(l2); }
}
function rebuildPathVisual() {
  for (const m of [...pathGroup.children]) { pathGroup.remove(m); if ((m as any).isLine && m !== previewLine) (m as THREE.Line).geometry.dispose(); }
  pathGroup.visible = S.tool === 'path' && S.mode !== 'bake';
  if (!M.model || !pathGroup.visible) { requestRender(); return; }
  const r = (0.02 * (PREFS.pointSize || 1)) / (modelScale() || 1);
  // other live paths of this layer: dim, click to select
  for (const ps of layerPaths()) {
    if (ps === pathEdit.ps || ps.anchors.length < 2) continue;
    addLine(surfacePts(pathCurve(ps.anchors, ps.opts.closed)), ps === pathHover.other ? otherHover : otherFront, null);
  }
  path.anchors.forEach((a, i) => {
    const hov = i === pathHover.anchor; const sc = (a.sharp ? r * 0.85 : r) * (hov ? 1.45 : 1);
    const m = new THREE.Mesh(anchorGeo, hov ? anchorHoverMat : a.sharp ? anchorSharpMat : anchorMat); m.scale.setScalar(sc); m.position.copy(a.p); m.renderOrder = 21; pathGroup.add(m);
  });
  const pts = pathCurve();
  if (pts.length > 1) addLine(surfacePts(pts), lineFront, null);
  pathGroup.add(previewLine); drawPreview();
  drawXform();
  ghost.visible = pathHover.seg >= 0 && !!pathHover.at;
  if (ghost.visible) { ghost.position.copy(pathHover.at!); ghost.scale.setScalar(r * 0.75); }
  pathGroup.add(ghost);
  requestRender();
}
function toScreen(p: THREE.Vector3) { const r = view.rect3D(); const w = modelMesh.localToWorld(p.clone()).project(camera); return { x: ((w.x + 1) / 2) * r.width + r.left, y: ((1 - w.y) / 2) * r.height + r.top, z: w.z }; }
function nearCurve(segs: THREE.Vector3[][], x: number, y: number, maxPx: number) {
  let seg = -1, at: THREE.Vector3 | null = null, best = maxPx;
  segs.forEach((pts, si) => {
    for (let k = 1; k < pts.length; k++) {
      const a = toScreen(pts[k - 1]), b = toScreen(pts[k]); const dx = b.x - a.x, dy = b.y - a.y; const L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2)); const d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
      if (d < best) { best = d; seg = si; at = pts[k - 1].clone().lerp(pts[k], t); }
    }
  });
  return { seg, at, dist: best };
}
function pathPick(x: number, y: number) {
  let anchor = -1, bestA = 11;
  path.anchors.forEach((a, i) => { const s2 = toScreen(a.p); const d = Math.hypot(s2.x - x, s2.y - y); if (d < bestA) { bestA = d; anchor = i; } });
  if (anchor >= 0) return { anchor, seg: -1, at: null as THREE.Vector3 | null, other: null as any };
  const mine = nearCurve(pathSegments(), x, y, 7);
  if (mine.seg >= 0) return { anchor: -1, seg: mine.seg, at: mine.at, other: null };
  for (const ps of layerPaths()) {
    if (ps === pathEdit.ps || !ps.visible) continue;   // a hidden path is picked from the list, not the model
    const o = nearCurve(pathSegments(ps.anchors, ps.opts.closed), x, y, 7);
    if (o.seg >= 0) return { anchor: -1, seg: -1, at: null, other: ps };
  }
  return { anchor: -1, seg: -1, at: null, other: null };
}
/** Ctrl (⌘) held under the pointer: on the first point of an open path, a click closes it. */
let pathCtrl = false, pathAt: { x: number; y: number; alt: boolean } | null = null;
// Pressing or letting go of Ctrl without moving: the pointer and its hint change at once.
for (const ev of ['keydown', 'keyup'] as const) window.addEventListener(ev, (e) => {
  if ((e.key !== 'Control' && e.key !== 'Meta') || S.tool !== 'path' || !pathAt || gesture) return;
  const on = ev === 'keydown';
  if (on === pathCtrl) return;
  pathCtrl = on; setPathHover(pathAt.x, pathAt.y); pathTip(pathAt.x, pathAt.y, pathAt.alt);
});
function setPathHover(x: number, y: number) {
  const h = S.tool === 'path' ? pathPick(x, y) : { anchor: -1, seg: -1, at: null, other: null };
  if (h.anchor !== pathHover.anchor || h.seg !== pathHover.seg || h.other !== pathHover.other || (h.at && (!pathHover.at || h.at.distanceToSquared(pathHover.at) > 1e-10))) {
    Object.assign(pathHover, h); rebuildPathVisual();
  }
  const xh = S.tool === 'path' ? xformHit(x, y) : null;
  const closable = h.anchor === 0 && canClose() && pathCtrl;
  setPreview(S.tool === 'path' && !xh && !arcPlace.on && !xsel.on && h.anchor < 0 && h.seg < 0 && !h.other ? x : null, y);
  canvas.style.cursor = S.tool !== 'path' ? '' : xh ? XF_CURSOR[xh] : arcPlace.on ? 'crosshair' : closable ? PEN_CLOSE : h.anchor >= 0 ? 'grab' : h.seg >= 0 ? (arcOf() ? 'move' : PEN_ADD) : h.other ? 'pointer' : PEN;
}
/** The open path being drawn can take its next point (it is not closed or an arc). */
const canGrow = () => path.anchors.length >= 1 && !S.path.closed && !arcOf();
/** Clicking the first point would close the path. */
const canClose = () => path.anchors.length >= 3 && !S.path.closed && !arcOf();
/** Move the next-segment preview to the model under (x, y); null x hides it. */
function setPreview(x: number | null, y: number) {
  let at: typeof previewAt = null;
  if (x != null && canGrow() && M.model && S.mode !== 'bake') { const sp = S.snap.on ? snapScreen(x, y) : { x, y }; const hit = raycastAt(sp.x, sp.y); if (hit) at = { p: hit.local.clone(), n: hit.n.clone() }; }
  if (!at && !previewAt) return;
  previewAt = at; drawPreview(); requestRender();
}
function drawPreview() {
  previewLine.visible = false;
  if (!previewAt || !canGrow() || S.tool !== 'path') return;
  const A = [...path.anchors, { p: previewAt.p, n: previewAt.n, sharp: false }] as Anchor[];
  const segs = pathSegments(A, false); const last = segs[segs.length - 1]; if (!last || last.length < 2) return;
  const pts = surfacePts(last);
  previewLine.geometry.dispose(); previewLine.geometry = new THREE.BufferGeometry().setFromPoints(pts); previewLine.computeLineDistances();
  const d = 0.012 / (modelScale() || 1); previewMat.dashSize = d; previewMat.gapSize = d * 0.8;
  previewLine.visible = true;
}
/** Delete / Backspace in the Path tool: the point under the cursor, or else the last one. */
export function deletePathPoint() {
  const i = pathHover.anchor >= 0 && pathHover.anchor < path.anchors.length ? pathHover.anchor : path.anchors.length - 1; if (i < 0) return;
  const b = pathSnap(); path.anchors.splice(i, 1); pathHover.anchor = -1; bus.emit('path'); commitPathEdit(b, 'delete path point'); rebuildPathVisual();
}
let pathBefore: Anchor[] | null = null;

// straight lines (Shift+drag): snapLine and drawLine live in nav2d (shared with Material Lab)
let arcSvg: SVGSVGElement | null = null;
// vector snapping: the points of the other paths here and of this one (not the point being dragged)
let snapSkip = -1;
snapHooks.on = () => S.tool === 'path';
snapHooks.lines = () => guideLoops();
snapHooks.points = () => {
  const out: THREE.Vector3[] = [];
  const L = activeLayer(); const lists: PathStroke[][] = [];
  if (L?.type === 'paint' && L.paths) lists.push(L.paths);
  for (const e of L?.mask?.effects || []) if ((e as any).paths) lists.push((e as any).paths);
  for (const list of lists) for (const ps of list) if (ps !== pathEdit.ps && ps.visible) for (const a of ps.anchors) out.push(a.p);
  path.anchors.forEach((a, i) => { if (i !== snapSkip) out.push(a.p); });
  return out;
};
const SHAPE_NAME: Record<string, string> = { rect: 'rectangle', ellipse: 'ellipse', polygon: 'polygon', star: 'star', arc: 'arc' };
function drawArcBox(x0: number, y0: number, x1: number, y1: number, hide = false) {
  if (!arcSvg) { arcSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); arcSvg.setAttribute('class', 'poly-shape pxf'); document.body.appendChild(arcSvg); }
  if (hide) { arcSvg.innerHTML = ''; return; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
  arcSvg.innerHTML = `<rect x="${Math.min(x0, x1)}" y="${Math.min(y0, y1)}" width="${rx * 2}" height="${ry * 2}" class="box"/><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" class="box"/>`;
}
// ---------------------------------------------------------------- rectangle / lasso for polygon fill
let shapePts: [number, number][] = []; let shapeSvg: SVGSVGElement | null = null;
function drawShape() {
  if (!shapeSvg) { shapeSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); shapeSvg.setAttribute('class', 'poly-shape'); document.body.appendChild(shapeSvg); }
  if (!shapePts.length) { shapeSvg.innerHTML = ''; return; }
  const rect = S.tool === 'select' ? S.select.mode === 'rect' : S.poly.shape === 'rect';
  const pts = rect && shapePts.length === 2 ? [shapePts[0], [shapePts[1][0], shapePts[0][1]], shapePts[1], [shapePts[0][0], shapePts[1][1]]] : shapePts;
  shapeSvg.innerHTML = `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" class="${S.tool === 'select' ? (selOp === 'sub' ? 'erase' : 'sel') : polyErase ? 'erase' : ''}"/>`;
}

// ---------------------------------------------------------------- gradient tool
/** The drag of the Gradient tool: start on the model (model space), the two screen ends, erase with Shift. */
let gradDrag: { a: THREE.Vector3; s: [number, number]; e: [number, number]; erase: boolean; uv?: boolean } | null = null;
/** The view a gradient lives in (3D or the 2D view), and keeping things inside it: a drag that wanders over the other
 *  view or the panels stops at the edge, and the handles are clipped to it, never drawn over the menus. */
function gradRect(uv: boolean): DOMRect | null { const r = rects(); return (uv ? r.r2 : r.r3) || null; }
function clampTo(r: DOMRect | null, x: number, y: number): [number, number] {
  if (!r) return [x, y]; return [Math.min(r.right - 2, Math.max(r.left + 2, x)), Math.min(r.bottom - 2, Math.max(r.top + 2, y))];
}
function clipToRect(el: Element, r: DOMRect | null) {
  (el as HTMLElement).style.clipPath = r ? `inset(${r.top}px ${Math.max(0, window.innerWidth - r.right)}px ${Math.max(0, window.innerHeight - r.bottom)}px ${r.left}px)` : '';
}
/** Shift while laying or editing a gradient: the end turns around the start in steps of S.grad.snapDeg (on screen). */
function snapAngle(sx: number, sy: number, ex: number, ey: number): [number, number] {
  const step = (Math.max(1, Math.min(90, +S.grad.snapDeg || 15)) * Math.PI) / 180;
  const dx = ex - sx, dy = ey - sy, l = Math.hypot(dx, dy); const an = Math.round(Math.atan2(dy, dx) / step) * step;
  return [sx + Math.cos(an) * l, sy + Math.sin(an) * l];
}
function drawGradLine() {
  if (!shapeSvg) { shapeSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); shapeSvg.setAttribute('class', 'poly-shape'); document.body.appendChild(shapeSvg); }
  const g = gradDrag; if (!g) { shapeSvg.innerHTML = ''; clipToRect(shapeSvg, null); return; }
  clipToRect(shapeSvg, gradRect(!!g.uv));
  const [x1, y1] = g.s, [x2, y2] = g.e; const r = Math.hypot(x2 - x1, y2 - y1); const c = g.erase ? '#ff5a4a' : '#ffffff';
  const ln = (w: number, col: string, extra = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="${w}" ${extra}/>`;
  const dot = (x: number, y: number, fill: string) => `<circle cx="${x}" cy="${y}" r="4.5" fill="${fill}" stroke="#000" stroke-width="1"/>`;
  shapeSvg.innerHTML = (S.grad.shape === 'radial' ? `<circle cx="${x1}" cy="${y1}" r="${r}" fill="none" stroke="${c}" stroke-opacity=".6" stroke-dasharray="5 4"/>` : '')
    + (S.grad.shape === 'reflected' ? `<line x1="${x1}" y1="${y1}" x2="${2 * x1 - x2}" y2="${2 * y1 - y2}" stroke="${c}" stroke-opacity=".6" stroke-dasharray="5 4"/>` : '')
    + ln(3, '#000', 'stroke-opacity=".55"') + ln(1.5, c) + dot(x1, y1, S.grad.reverse ? '#000' : c) + dot(x2, y2, S.grad.reverse ? c : '#000');
}
/** Ends the drag and lays a live gradient (editable with the gizmo until applied). In 3D the far end lies on the
 *  plane through the start that faces the camera, so the fade runs as it looks on screen; in the 2D view the ends are UVs. */
function gradientDrop() {
  const g = gradDrag; gradDrag = null; drawGradLine(); if (!g) return;
  if (Math.hypot(g.e[0] - g.s[0], g.e[1] - g.s[1]) < 4) { toast('Drag across the ' + (g.uv ? 'texture' : 'model') + ' to lay a gradient.'); return; }
  if (g.uv) { const b = screenToUV(g.e[0], g.e[1]); if (b) startGradient('uv', g.a, new THREE.Vector3(b.u, b.v, 0), g.erase); return; }
  const b = rayPlaneAt(g.e[0], g.e[1], g.a, camDirLocal()); if (b) startGradient('3d', g.a, b, g.erase);
}
const camDirLocal = () => view.camera.getWorldDirection(new THREE.Vector3()).transformDirection(modelMesh.matrixWorld.clone().invert());

// ---- the live gradient's gizmo: start (filled), end (ring) and the middle (moves both), over the view it was drawn in
let gizmo: SVGSVGElement | null = null; let gizmoRaf = 0;
type GEnd = 'a' | 'b' | 'both';
function gScreen(p: THREE.Vector3): [number, number] | null {
  const g = GL.cur!;
  if (g.space === 'uv') { const q = uvToScreen(p.x, p.y); return q ? [q.x, q.y] : null; }
  const r = view.rect3D(); const w = modelMesh.localToWorld(p.clone()).project(view.camera);
  if (w.z > 1 || w.z < -1) return null;
  return [r.left + ((w.x + 1) / 2) * r.width, r.top + ((1 - w.y) / 2) * r.height];
}
function gPoint(x: number, y: number, near: THREE.Vector3, snap: boolean): THREE.Vector3 | null {
  const g = GL.cur!;
  if (g.space === 'uv') { const q = screenToUV(x, y); return q ? new THREE.Vector3(q.u, q.v, 0) : null; }
  if (snap) { const hit = raycastAt(x, y); if (hit) return hit.local.clone(); }
  return rayPlaneAt(x, y, near, camDirLocal());
}
function drawGizmo() {
  gizmoRaf = 0;
  const g = GL.cur;
  if (!g || S.tool !== 'gradient') { if (gizmo) gizmo.innerHTML = ''; return; }
  if (!gizmo) {
    gizmo = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); gizmo.setAttribute('class', 'grad-gizmo'); document.body.appendChild(gizmo);
    gizmo.addEventListener('pointerdown', gradGizmoDown); gizmo.addEventListener('dblclick', gradGizmoDbl);
    // right-click a color: its picker
    gizmo.addEventListener('contextmenu', (c) => { const t = c.target as Element; if (t.getAttribute?.('data-h') !== 'stop') return; c.preventDefault(); c.stopPropagation(); const i = +t.getAttribute('data-i')!; selStop = i; recolorStop(i, t); });
  }
  clipToRect(gizmo, gradRect(g.space === 'uv'));
  const A = gScreen(g.a), B = gScreen(g.b);
  if (!A || !B) { gizmo.innerHTML = ''; gizmoRaf = requestAnimationFrame(drawGizmo); return; }
  const M2: [number, number] = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]; const R = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const sh = S.grad.shape; const c = g.erase ? '#ff5a4a' : '#ffffff';
  gizmo.innerHTML = (sh === 'radial' ? `<circle cx="${A[0]}" cy="${A[1]}" r="${R}" class="gz-guide"/>` : '')
    + (sh === 'reflected' ? `<line x1="${A[0]}" y1="${A[1]}" x2="${2 * A[0] - B[0]}" y2="${2 * A[1] - B[1]}" class="gz-guide"/>` : '')
    + `<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" class="gz-hit" data-h="rail"><title>Click to add a color here</title></line>`
    + `<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" class="gz-shadow"/><line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" class="gz-line" style="stroke:${c}"/>`
    + `<rect x="${M2[0] - 6}" y="${M2[1] - 6}" width="12" height="12" transform="rotate(45 ${M2[0]} ${M2[1]})" class="gz-h gz-mid" data-h="both"><title>Move the gradient</title></rect>`
    + `<circle cx="${A[0]}" cy="${A[1]}" r="7" class="gz-h gz-a" data-h="a"><title>Start: drag it (snaps to the surface; Alt: off it)</title></circle>`
    + `<circle cx="${B[0]}" cy="${B[1]}" r="7" class="gz-h gz-b" data-h="b"><title>End: drag it (snaps to the surface; Alt: off it)</title></circle>`
    + stopsSvg(A, B);
  gizmoRaf = requestAnimationFrame(drawGizmo);   // follows the camera while the gradient is open
}
// color stops on the canvas, like a vector program's gradient annotator: a rail beside the line with a swatch per color
// (drag along it to move, drag away to remove, double-click a swatch to recolor, double-click the rail to add one)
let selStop = -1; let stopOff = -1;
const STOP_GAP = 18;
function railOf(A: [number, number], B: [number, number]) {
  const dx = B[0] - A[0], dy = B[1] - A[1]; const L = Math.max(1e-6, Math.hypot(dx, dy)); const nx = -dy / L, ny = dx / L;
  const at = (t: number): [number, number] => [A[0] + dx * t + nx * STOP_GAP, A[1] + dy * t + ny * STOP_GAP];
  // t of a screen point along the line (and how far it is from the rail)
  const tOf = (x: number, y: number) => { const t = ((x - A[0]) * dx + (y - A[1]) * dy) / (L * L); const p = at(Math.max(0, Math.min(1, t))); return { t, off: Math.hypot(x - p[0], y - p[1]) }; };
  return { at, tOf };
}
const showT = (t: number) => (S.grad.reverse ? 1 - t : t);
function stopsSvg(A: [number, number], B: [number, number]) {
  if ((S.grad.colors || 'stops') !== 'stops' || Math.hypot(B[0] - A[0], B[1] - A[1]) < 24) return '';
  const r = railOf(A, B); const p0 = r.at(0), p1 = r.at(1);
  let out = `<line x1="${p0[0]}" y1="${p0[1]}" x2="${p1[0]}" y2="${p1[1]}" class="gz-rail" data-h="rail"><title>Click to add a color</title></line>`;
  S.grad.stops.forEach(([t, c], i) => {
    const p = r.at(showT(t)); const tick = [p[0] + (A[0] - r.at(0)[0]), p[1] + (A[1] - r.at(0)[1])];
    const off = i === stopOff;
    out += `<line x1="${tick[0]}" y1="${tick[1]}" x2="${p[0]}" y2="${p[1]}" class="gz-tick"/>`
      + `<rect x="${p[0] - 6}" y="${p[1] - 6}" width="12" height="12" rx="2" fill="${c}" class="gz-h gz-stop${i === selStop ? ' sel' : ''}${off ? ' off' : ''}" data-h="stop" data-i="${i}"><title>${c.toUpperCase()} at ${Math.round(t * 100)}%: drag along to move, away to remove; right-click (or double-click) to change the color${i === selStop ? ' (Delete removes it)' : ''}</title></rect>`;
  });
  return out;
}
let stopInput: HTMLInputElement | null = null;
function recolorStop(i: number, at: Element) {
  if (!stopInput) { stopInput = document.createElement('input'); stopInput.type = 'color'; stopInput.className = 'gz-color'; document.body.appendChild(stopInput); }
  const inp = stopInput; inp.value = S.grad.stops[i]?.[1] || '#ffffff';
  const r = at.getBoundingClientRect(); Object.assign(inp.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', opacity: '0', pointerEvents: 'none' });
  const id = ++gradGroup.id;
  inp.oninput = () => { gradGroup.id = id; setStopColor(i, inp.value); };
  inp.onchange = () => { setStopColor(i, inp.value); gradGroup.id = 0; bus.emit('gradient-edit'); };
  openColorPicker(inp, at as HTMLElement);
}
function gradGizmoDbl(e: MouseEvent) {
  const t = e.target as Element; const h = t.getAttribute?.('data-h'); const g = GL.cur; if (!g || !h) return;
  e.preventDefault(); e.stopPropagation();
  if (h === 'stop') { const i = +t.getAttribute('data-i')!; selStop = i; recolorStop(i, t); return; }
}
/** A click (no drag) on the rail or the gradient line adds a color there. */
function railClick(e: PointerEvent) {
  const g = GL.cur; if (!g) return; const x0 = e.clientX, y0 = e.clientY;
  const up = (u: PointerEvent) => {
    window.removeEventListener('pointerup', up);
    if (Math.hypot(u.clientX - x0, u.clientY - y0) > 4 || !GL.cur) return;
    const A = gScreen(g.a), B = gScreen(g.b); if (!A || !B) return;
    const tt = railOf(A, B).tOf(u.clientX, u.clientY).t; const i = addStop(showT(Math.max(0, Math.min(1, tt)))); if (i >= 0) selStop = i;
  };
  window.addEventListener('pointerup', up);
}
function stopDrag(e: PointerEvent, i: number) {
  const g = GL.cur; if (!g) return; selStop = i; const id = ++gradGroup.id;
  const move = (m: PointerEvent) => {
    const A = gScreen(g.a), B = gScreen(g.b); if (!A || !B || !GL.cur) return;
    const { t, off } = railOf(A, B).tOf(m.clientX, m.clientY);
    stopOff = off > 48 && S.grad.stops.length > 2 ? i : -1;
    gradGroup.id = id; moveStop(i, showT(Math.max(0, Math.min(1, t))));
  };
  const up = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('contextmenu', rc, true);
    if (stopOff === i) { stopOff = -1; selStop = -1; removeStop(i); } else bus.emit('gradient-edit');
    gradGroup.id = 0;
  };
  // right-click while holding it: its color picker (the drag ends where it is)
  const rc = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); stopOff = -1; up(); const el = document.querySelector(`.grad-gizmo .gz-stop[data-i="${i}"]`); if (el) recolorStop(i, el); };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('contextmenu', rc, true);
}
function gradGizmoDown(e: PointerEvent) {
  if ((e.target as Element).getAttribute?.('data-h') === 'stop') { e.preventDefault(); e.stopPropagation(); if (e.button === 0 && e.detail < 2) stopDrag(e, +(e.target as Element).getAttribute('data-i')!); return; }
  if ((e.target as Element).getAttribute?.('data-h') === 'rail') { e.preventDefault(); e.stopPropagation(); if (e.button === 0) railClick(e); return; }
  const which = (e.target as Element).getAttribute?.('data-h') as GEnd | null; const g = GL.cur; if (!which || !g) return;
  e.preventDefault(); e.stopPropagation();
  const el = e.target as Element; (el as any).setPointerCapture?.(e.pointerId);
  const mid = g.a.clone().add(g.b).multiplyScalar(0.5); const start = gPoint(e.clientX, e.clientY, which === 'b' ? g.b : which === 'a' ? g.a : mid, false);
  gradGroup.id++; const gid = gradGroup.id;
  const move = (m: PointerEvent) => {
    const cur = GL.cur; if (!cur) return; gradGroup.id = gid;
    if (which === 'both') { const [bx, by] = clampTo(gradRect(cur.space === 'uv'), m.clientX, m.clientY); const p = gPoint(bx, by, mid, false); if (p && start) { const d = p.clone().sub(start); start.copy(p); mid.add(d); moveGradientEnd('both', p, d); } return; }
    const other = which === 'a' ? cur.b : cur.a;
    const gr = gradRect(cur.space === 'uv'); let [mx, my] = clampTo(gr, m.clientX, m.clientY);
    if (m.shiftKey) { const o = gScreen(other); if (o) [mx, my] = clampTo(gr, ...snapAngle(o[0], o[1], mx, my)); }
    const p = gPoint(mx, my, which === 'a' ? cur.a : cur.b, !m.altKey && !m.shiftKey) || gPoint(mx, my, other, false);
    if (p) moveGradientEnd(which, p);
  };
  const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); gradGroup.id = 0; bus.emit('gradient-live'); };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
}
bus.on('gradient-live', () => { if (!GL.cur) selStop = -1; if (!gizmoRaf) gizmoRaf = requestAnimationFrame(drawGizmo); });
bus.on('tool', () => { if (!gizmoRaf) gizmoRaf = requestAnimationFrame(drawGizmo); });
// Enter applies the gradient being edited, Esc drops it (not while typing in a box)
window.addEventListener('keydown', (e) => {
  if (!GL.cur || (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('.cpk')) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selStop >= 0 && S.grad.stops[selStop]) { e.preventDefault(); e.stopPropagation(); removeStop(selStop); selStop = -1; return; }
  if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyGradient(); toast('Gradient applied'); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelGradient(); toast('Gradient dropped'); }
}, true);

// ---------------------------------------------------------------- clone source marker
const cloneMarker = new THREE.Mesh(new THREE.RingGeometry(0.55, 1, 32), new THREE.MeshBasicMaterial({ color: 0x3fb6ff, depthTest: false, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
cloneMarker.renderOrder = 30; cloneMarker.visible = false; cloneMarker.frustumCulled = false;
let cloneHit: { local: THREE.Vector3; n: THREE.Vector3 } | null = null;
function cloneMark(hit: { local: THREE.Vector3; n: THREE.Vector3 }) { cloneHit = { local: hit.local.clone(), n: hit.n.clone() }; placeCloneMarker(); placeCloneMark2D(); }
/** Clone: a Ctrl+click (no drag) sets where it copies from, on the model or in the 2D view. */
function setCloneSource(x: number, y: number) {
  if (inRect(rects().r2, x, y)) {
    const uv = screenToUV(x, y); if (!uv) return;
    PT.cloneSrc = new THREE.Vector2(uv.u, uv.v); PT.cloneOff = null;
    const sp = surfaceAtUV(uv.u, uv.v); if (sp) cloneMark({ local: sp.p, n: sp.n }); else placeCloneMark2D();
  } else { const hit = raycastAt(x, y); if (!hit?.uv) return; PT.cloneSrc = hit.uv.clone(); PT.cloneOff = null; cloneMark(hit); }
  toast('Clone source set. Paint somewhere else to copy it there.', 'ok');
}
const cloneMark2D = new THREE.Mesh(new THREE.RingGeometry(0.55, 1, 32), new THREE.MeshBasicMaterial({ color: 0x3fb6ff, depthTest: false, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
cloneMark2D.renderOrder = 30; cloneMark2D.visible = false; cloneMark2D.frustumCulled = false;
/** The clone source in the 2D view (a ring at its UV point, the brush's size there). */
function placeCloneMark2D() {
  if (!cloneMark2D.parent) v2.scene.add(cloneMark2D);
  const src = PT.cloneSrc; cloneMark2D.visible = !!src && S.tool === 'clone'; if (!src) return;
  cloneMark2D.position.set(src.x, src.y, 0); cloneMark2D.scale.setScalar(Math.max(0.004, brushUVR(S.brush.size, 1) * 0.6)); requestRender();
}
bus.on('tool', () => placeCloneMark2D());
function placeCloneMarker() {
  if (!cloneMarker.parent) modelMesh.add(cloneMarker);
  cloneMarker.visible = !!cloneHit && S.tool === 'clone' && !!PT.cloneSrc; if (!cloneMarker.visible) return;
  const wp = modelMesh.localToWorld(cloneHit!.local.clone()); const r = 9 * worldPerPixel(wp) / modelScale();
  cloneMarker.position.copy(cloneHit!.local).addScaledVector(cloneHit!.n, r * 0.05); cloneMarker.lookAt(modelMesh.localToWorld(cloneHit!.local.clone().add(cloneHit!.n)));
  cloneMarker.scale.setScalar(r); requestRender();
}
bus.on('tool', () => placeCloneMarker());

// ---------------------------------------------------------------- polygon fill preview
const polyHiMat = new THREE.MeshBasicMaterial({ color: 0xffa940, transparent: true, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
const polyHi = new THREE.Mesh(new THREE.BufferGeometry(), polyHiMat); polyHi.renderOrder = 18; polyHi.visible = false; polyHi.frustumCulled = false; modelMesh.add(polyHi);
let polyHoverKey = ''; let polySel: Set<number> | null = null; let polyErase = false;
/** While a Rectangle or Lasso is drawn: light up the faces it would fill (at most every 60 ms). */
let shapePrevT = 0, shapePrevQueued = false;
function polyShapePreview() {
  const now = performance.now();
  if (now - shapePrevT < 60) { if (!shapePrevQueued) { shapePrevQueued = true; setTimeout(() => { shapePrevQueued = false; polyShapePreview(); }, 70); } return; }
  shapePrevT = now; if (shapePts.length < 2) return;
  const pts: [number, number][] = S.poly.shape === 'rect' ? [[shapePts[0][0], shapePts[0][1]], [shapePts[1][0], shapePts[0][1]], [shapePts[1][0], shapePts[1][1]], [shapePts[0][0], shapePts[1][1]]] : shapePts;
  if (pts.length < 3) return;
  const faces = facesInScreenShape(pts, S.poly.visibleOnly);
  showPolyFaces(faces.size ? withSymmetryFaces(faces) : null, polyErase);
}
// the same faces lit up in the 2D view
const polyHi2Mat = new THREE.MeshBasicMaterial({ color: 0xffa940, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const polyHi2 = new THREE.Mesh(new THREE.BufferGeometry(), polyHi2Mat); polyHi2.renderOrder = 4; polyHi2.visible = false; polyHi2.frustumCulled = false; v2.scene.add(polyHi2);
function showPolyFaces(faces: Set<number> | null, erase = false) {
  polyHi.geometry.dispose(); polyHi2.geometry.dispose();
  if (!faces || !faces.size) { polyHi.geometry = new THREE.BufferGeometry(); polyHi2.geometry = new THREE.BufferGeometry(); polyHi.visible = polyHi2.visible = false; requestRender(); return; }
  polyHi.geometry = facesGeometry(faces); polyHi2.geometry = facesUVGeometry(faces);
  polyHiMat.color.set(erase ? PREFS.polyEraseColor : PREFS.polyColor); polyHi2Mat.color.set(erase ? PREFS.polyEraseColor : PREFS.polyColor); polyHiMat.opacity = PREFS.polyOpacity; polyHi2Mat.opacity = Math.min(1, PREFS.polyOpacity + 0.1); polyHi.visible = polyHi2.visible = true; requestRender();
}
// ---------------------------------------------------------------- Ctrl + drag a material: light up the part it would go on
// Every face gets the ID color at its center (read once from the ID map); dragging over the model lights up all faces
// of the color under the cursor, in the polygon fill highlight color.
let idFaces: { map: unknown; geo: unknown; col: Uint32Array } | null = null; let dropKey = '';
const ID_RES = 512; let idRT: ReturnType<typeof makeRT> | null = null;
function faceIdColours(): Uint32Array | null {
  const md = M.model; const g = md?.geometry; const map = meshMaps.id; if (!g || !map) return null;
  if (idFaces && idFaces.map === map && idFaces.geo === g) return idFaces.col;
  if (!idRT) idRT = makeRT(ID_RES, ID_RES);
  const c = matCopy.uniforms; c.uSrc.value = map.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; gpuPass(matCopy, idRT);
  const px = readRT(idRT, ID_RES, ID_RES); renderer.setRenderTarget(null);
  const idx = g.index!.array; const U = g.attributes.uv.array as Float32Array; const T = idx.length / 3; const col = new Uint32Array(T);
  for (let t = 0; t < T; t++) {
    let u = 0, v = 0; for (let k = 0; k < 3; k++) { const i = idx[t * 3 + k]; u += U[i * 2]; v += U[i * 2 + 1]; }
    const x = Math.min(ID_RES - 1, Math.max(0, Math.floor((u / 3) * ID_RES))), y = Math.min(ID_RES - 1, Math.max(0, Math.floor((v / 3) * ID_RES)));
    const o = (y * ID_RES + x) * 4; col[t] = (px[o] << 16) | (px[o + 1] << 8) | px[o + 2];
  }
  idFaces = { map, geo: g, col }; return col;
}
/** While a material is Ctrl+dragged over the model: light up the part (ID color) under the cursor. Returns its color. */
export function showDropPart(x: number, y: number): string | null {
  const hex = x < 0 ? null : idColorAtPoint(x, y); const col = hex ? faceIdColours() : null;
  if (!hex || !col) { if (dropKey) { dropKey = ''; showPolyFaces(null); } return hex; }
  if (hex === dropKey) return hex; dropKey = hex;
  const [r, g, b] = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  // the same closeness the Color selection mask uses (8%), so what lights up is what the mask will keep
  const tol = 0.08 * 255 * 1.732; const faces = new Set<number>();
  for (let t = 0; t < col.length; t++) { const c = col[t]; const dr = ((c >> 16) & 255) - r, dg = ((c >> 8) & 255) - g, db = (c & 255) - b; if (Math.sqrt(dr * dr + dg * dg + db * db) <= tol) faces.add(t); }
  showPolyFaces(faces); return hex;
}
export function hideDropPart() { if (dropKey) { dropKey = ''; showPolyFaces(null); } }
function idColorAtPoint(x: number, y: number): string | null {
  if (!meshMaps.id) return null; const hit = raycastAt(x, y); if (!hit?.uv) return null;
  const [r, g, b] = readAt(meshMaps.id, hit.uv); const h2 = (n: number) => Math.round(n * 255).toString(16).padStart(2, '0'); return '#' + h2(r) + h2(g) + h2(b);
}
/** Faces under the cursor in either view (3D raycast, or the UV triangle in the 2D view). */
/** (faces: the ones picked on the side under the cursor; the symmetry copy is added when filling, and to the
 *  highlight through withSymmetryFaces.) */
function polyFacesUnder(x: number, y: number): { faces: Set<number>; key: string } | null {
  const { r2 } = rects();
  if (inRect(r2, x, y)) { const uv = screenToUV(x, y); const f = uv ? faceAtUV(uv.u, uv.v) : -1; if (f < 0) return null; const faces = polyFacesFrom([f], [edgeDistUV(uv!.u, uv!.v)]); return { faces, key: '2d:' + f + polyInfo.key }; }
  const hit = raycastAt(x, y); if (!hit) return null; const faces = polyFacesAt(hit); return { faces, key: '3d:' + hit.face + polyInfo.key };
}
function polyHover(x: number, y: number) {
  // only clears its own highlight (others' tools draw theirs with the same overlay)
  // with Rectangle or Lasso nothing lights up under the pointer: the faces inside the shape do, while it is drawn
  if (S.tool === 'poly' && S.poly.shape !== 'click' && S.mode !== 'bake') { if (polyHoverKey && !polySel && !shapePts.length) showPolyFaces(null); polyHoverKey = ''; return; }
  if (S.tool !== 'poly' || S.mode === 'bake') { if (polyHoverKey && (polyHi.visible || polyHi2.visible) && !polySel) showPolyFaces(null); polyHoverKey = ''; return; }
  const pf = polyFacesUnder(x, y);
  const key = pf ? S.poly.mode + ':' + S.poly.angle + ':' + pf.key : '';
  if (key === polyHoverKey) return; polyHoverKey = key;
  if (polySel) { if (pf) { for (const f of pf.faces) polySel.add(f); showPolyFaces(withSymmetryFaces(polySel), polyErase); } return; }
  showPolyFaces(pf ? withSymmetryFaces(pf.faces) : null);
}
// ---------------------------------------------------------------- geometry mask tool: hover a part, click to hide/show it on the layer
let geoKey = '';
function geoPartUnder(x: number, y: number): string | null {
  const { r2 } = rects();
  if (inRect(r2, x, y)) { const uv = screenToUV(x, y); const f = uv ? faceAtUV(uv.u, uv.v) : -1; return f >= 0 ? partNameOfFace(f) : null; }
  const hit = raycastAt(x, y); return hit ? partNameOfFace(hit.face) : null;
}
function geoHover(x: number, y: number) {
  if (S.tool !== 'geo' || S.mode === 'bake') { if (geoKey) { geoKey = ''; showPolyFaces(null); } return; }
  const L = activeLayer(); const name = L ? geoPartUnder(x, y) : null;
  const on = !!(L && name && partOn(L, name));
  const key = name ? name + ':' + on + ':' + (L?.id ?? '') : '';
  if (name && L) showTip(`${name}: click to ${on ? 'hide it on' : 'show it on'} “${L.name}” · Shift+click: only this part`, x, y); else showTip(null);
  if (key === geoKey) return; geoKey = key;
  // red: a click hides this part on the layer; blue: a click brings it back
  showPolyFaces(name ? facesOfPart(name) : null, on);
}
function geoClick(x: number, y: number, shift: boolean) {
  const L = activeLayer(); const name = geoPartUnder(x, y); if (!L || !name) return;
  if (shift) soloPart(L, name); else togglePart(L, name);
  geoKey = ''; geoHover(x, y);
}
bus.on('geo', () => { geoKey = ''; });
function colorFillAt(uv: THREE.Vector2, erase: boolean) {
  if (!activeLayer()) { toast('Select a layer first.'); return; }
  if (!colorFill(uv, erase)) toast('Nothing matched there.');
}
// ---------------------------------------------------------------- Hide parts tool: hover a part, click hides it (view only)
let hideKey = '';
function hidePartUnder(x: number, y: number): string | null {
  const { r2 } = rects();
  if (inRect(r2, x, y)) { const uv = screenToUV(x, y); const f = uv ? faceAtUV(uv.u, uv.v) : -1; return f >= 0 ? partOfFace(f) : null; }
  const hit = raycastAt(x, y); return hit ? partOfFace(hit.face) : null;
}
function hideHover(x: number, y: number) {
  if (S.tool !== 'hide' || S.mode === 'bake') { if (hideKey) { hideKey = ''; showPolyFaces(null); showTip(null); } return; }
  const name = hidePartUnder(x, y);
  if (name) showTip(HIDDEN.has(name) ? `${name} (hidden in the 3D view) · click to show it` : `${name} · click to hide it · Shift+click: only this part`, x, y); else showTip(null);
  if ((name || '') === hideKey) return; hideKey = name || '';
  showPolyFaces(name && !HIDDEN.has(name) ? facesOfName(name) : null, true);
}
function hideClick(x: number, y: number, shift: boolean) {
  const name = hidePartUnder(x, y); if (!name) return;
  if (shift) isolatePart(name); else togglePartHidden(name);
  hideKey = '-'; hideHover(x, y);
}
bus.on('hidden-parts', () => { hideKey = '-'; });
// a part row hovered in Properties: red over a shown part (a click hides it), blue over a hidden one
bus.on('hide-hover', (name: string | null) => {
  if (S.tool !== 'hide') return;
  hideKey = name ? 'list:' + name : '';
  showPolyFaces(name ? facesOfName(name) : null, !!name && !HIDDEN.has(name));
});
bus.on('tool', () => { pathHover.anchor = -1; pathHover.seg = -1; pathHover.at = null; pathHover.other = null; previewAt = null; if (canvas) canvas.style.cursor = S.tool === 'path' ? PEN : ''; showPolyFaces(null); polyHoverKey = ''; geoKey = ''; hideKey = ''; showTip(null); rebuildPathVisual(); });
bus.on('paths', () => rebuildPathVisual());
function applyPrefColors() { lineFront.color.set(PREFS.pathColor); anchorMat.color.set(PREFS.pointColor || PREFS.pathColor); wireMat.opacity = PREFS.wireOpacity; wireMat.color.set(PREFS.wireColor || '#0b0b0b');
  if (v2.lines) { const lm = v2.lines.material as THREE.LineBasicMaterial; lm.color.set(PREFS.uvColor || '#ffffff'); lm.opacity = PREFS.uvOpacity ?? 0.22; }
  // mirrored / radial copies of the cursor take the symmetry color
  const sc = new THREE.Color(PREFS.symColor || '#8db8ff').lerp(new THREE.Color(1, 1, 1), 0.25);
  rings.forEach((r, i) => { if (!i) return; (r.material as THREE.MeshBasicMaterial).color.copy(sc); ((r as any).sq.material as THREE.LineBasicMaterial).color.copy(sc); (alphaPrev[i].material as THREE.ShaderMaterial).uniforms.uCol.value.copy(sc); });
  requestRender(); }
applyPrefColors(); bus.on('prefs', () => { applyPrefColors(); rebuildPathVisual(); });
// path points change many times a second while dragging: redraw the line once per frame
let pathVisDirty = false; bus.on('path', () => { pathVisDirty = true; });
bus.on('layers', () => { if (S.tool === 'path') rebuildPathVisual(); });

/** The pointer is over the fill gizmo (its cursor is taken back when it leaves). */
let fgHot = false;
export function updateCursor(x: number, y: number) {
  hideRings(); link2D.visible = false;
  if (!M.model || S.mode === 'bake' || !PAINT_TOOLS.includes(S.tool) || orbiting || toolLock.on) { requestRender(); return null; }
  const hit = raycastAt(x, y); showLink2D(hit, hit ? brushLocalR(S.brush.size, hit.world) : 0); if (!hit) { requestRender(); return null; }
  const wr = brushLocalR(S.brush.size, hit.world) * modelScale();
  const vars = symVariants(); const nm = new THREE.Matrix3().getNormalMatrix(modelMesh.matrixWorld);
  const square = !!S.brush.alpha; const atex = square ? brushAlphaTex() : null;
  const lone = PREFS.symHideCursors && !!live.stroke; // only the real cursor while a stroke is going
  vars.forEach((m, i) => {
    if (i >= rings.length || (i > 0 && lone)) return;
    const lp = hit.local.clone().applyMatrix4(m); const ln = hit.n.clone().transformDirection(m);
    const wp = modelMesh.localToWorld(lp); const wn = ln.applyMatrix3(nm).normalize();
    const r = rings[i]; r.visible = true;
    // the cursor takes the brush's real shape: oriented like the dab (camera-right on the surface, turned by the
    // angle), then stretched and skewed the same way the dab shader does
    const pos = wp.clone().addScaledVector(wn, wr * 0.02);
    const tl = stampTangent(ln.clone().normalize(), S.brush.angle); const tw = tl.transformDirection(modelMesh.matrixWorld).normalize();
    const bw = new THREE.Vector3().crossVectors(wn, tw).normalize();
    const shape = (k: number) => new THREE.Matrix4().makeTranslation(pos.x, pos.y, pos.z).multiply(new THREE.Matrix4().makeBasis(tw, bw, wn))
      .multiply(new THREE.Matrix4().set(Math.max(0.02, S.brush.stretch ?? 1), S.brush.skew ?? 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)).multiply(new THREE.Matrix4().makeScale(wr * k, wr * k, wr * k));
    const place = (o: THREE.Object3D, k = 1) => { o.matrixAutoUpdate = false; o.matrix.copy(shape(k)); o.matrix.decompose(o.position, o.quaternion, o.scale); o.matrixWorldNeedsUpdate = true; };
    place(r);
    (r as any).sq.visible = square && !atex; (r.material as THREE.Material).visible = !square;
    if (atex) { const ap = alphaPrev[i]; place(ap); setAlphaPrev(ap, atex); }
    if (i === 0 && !square) { ringIn.visible = true; place(ringIn, Math.max(0.02, S.brush.hardness)); }
  });
  requestRender(); return hit;
}

// 2D brush cursor
const cursor2D = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 48 }, (_, i) => new THREE.Vector3(Math.cos(i / 48 * Math.PI * 2), Math.sin(i / 48 * Math.PI * 2), 0))), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthTest: false }));
cursor2D.visible = false; cursor2D.renderOrder = 5; v2.scene.add(cursor2D); initSelectionView(v2.scene);
// 2D ↔ 3D cursor link: hovering one view shows where the brush is in the other (blue ring)
const LINK_COL = 0x3fb6ff;
const link2D = new THREE.LineLoop(cursor2D.geometry, new THREE.LineBasicMaterial({ color: LINK_COL, transparent: true, opacity: 0.95, depthTest: false }));
link2D.visible = false; link2D.renderOrder = 7; link2D.frustumCulled = false; v2.scene.add(link2D);
const link3D = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), new THREE.MeshBasicMaterial({ color: LINK_COL, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
link3D.visible = false; link3D.renderOrder = 30; link3D.frustumCulled = false;
const linkOn = () => S.disp.cursorLink !== false;
/** Show the 3D ring where a 2D point of the current set lies on the model (rUV = the brush's UV radius). */
function showLink3D(u: number, v: number, rUV: number) {
  const sp = linkOn() ? surfaceAtUV(u, v) : null; if (!sp) { if (link3D.visible) { link3D.visible = false; requestRender(); } return; }
  if (!link3D.parent) modelMesh.add(link3D);
  const r = rUV / sp.d; link3D.position.copy(sp.p).addScaledVector(sp.n, r * 0.03);
  link3D.lookAt(modelMesh.localToWorld(sp.p.clone().addScaledVector(sp.n, 1))); link3D.scale.setScalar(r); link3D.visible = true; requestRender();
}
/** Show the 2D ring where a 3D hit lies in the UVs (hidden when it is on another texture set). */
function showLink2D(hit: { uv: THREE.Vector2 | null; face: number } | null, localR: number) {
  const t = TS.sets[TS.cur]; const inSet = !!hit?.uv && (!t || TS.sets.length < 2 || (hit.face >= t.range.start && hit.face < t.range.start + t.range.count));
  if (!linkOn() || !inSet || !rects().r2) { link2D.visible = false; return; }
  const r = localR * uvPerUnit(hit!.face); link2D.position.set(hit!.uv!.x, hit!.uv!.y, 0); link2D.scale.setScalar(Math.max(r, 0.002)); link2D.visible = true;
}
/** The 2D cursor's placement: at (u, v), turned by the brush angle, stretched and skewed like the dabs. */
function cursor2DMatrix(u: number, v: number, r: number) {
  return new THREE.Matrix4().makeTranslation(u, v, 0.5).multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(S.brush.angle)))
    .multiply(new THREE.Matrix4().set(Math.max(0.02, S.brush.stretch ?? 1), S.brush.skew ?? 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)).multiply(new THREE.Matrix4().makeScale(r, r, 1));
}
function moveCursor2D(x: number, y: number) {
  const { r2 } = rects(); const on = inRect(r2, x, y) && (S.tool === 'brush' || S.tool === 'eraser' || S.tool === 'clone') && S.mode !== 'bake' && !toolLock.on;
  const m2 = new THREE.Matrix4();
  if (on) {
    const uv = screenToUV(x, y)!; cursor2D.userData.uv = [uv.u, uv.v];
    m2.copy(cursor2DMatrix(uv.u, uv.v, brushUVR(S.brush.size, uv.z)));
    cursor2D.matrixAutoUpdate = false; cursor2D.matrix.copy(m2); cursor2D.matrixWorldNeedsUpdate = true;
    showLink3D(uv.u, uv.v, brushUVR(S.brush.size, uv.z));
  } else if (link3D.visible) { link3D.visible = false; requestRender(); }
  const atex = on && S.brush.alpha ? brushAlphaTex() : null;
  if (atex) { alphaPrev2D.matrixAutoUpdate = false; alphaPrev2D.matrix.copy(m2); alphaPrev2D.matrixWorldNeedsUpdate = true; setAlphaPrev(alphaPrev2D, atex); } else alphaPrev2D.visible = false;
  if (on !== cursor2D.visible || on) { cursor2D.visible = on; requestRender(); }
}

// ---------------------------------------------------------------- bake visualization
export const bakeView = { map: 'neutral' as string, showHP: true, showCage: false };
// after a bake, keep showing the last baked map
let wasBaking = false;
bus.on('bake-progress', (running?: boolean) => { if (typeof running === 'boolean') noteBakeEnd(running); });
function noteBakeEnd(running: boolean) { if (wasBaking && !running && bakeLive.map) { bakeView.map = bakeLive.map; bakeLive.map = ''; bus.emit('bake-view'); } wasBaking = running; requestRender(); }
const neutralMat = new THREE.MeshStandardMaterial({ color: 0xc9c2a0, roughness: 0.7, metalness: 0 });
/** Other texture sets in single-channel views: plain gray, so overlapping UVs don't show the wrong texture. */
const otherSetMat = new THREE.MeshBasicMaterial({ color: 0x3a3a3a });
const hpPreview = new THREE.Group(); modelGroup.add(hpPreview);
const cageMat = new THREE.MeshBasicMaterial({ color: 0x4f8fe6, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide });
const cagePreview = new THREE.Mesh(new THREE.BufferGeometry(), cageMat); modelGroup.add(cagePreview);
export function setHighPolyPreview(sources: { pos: Float32Array; nrm: Float32Array }[]) {
  for (const c of [...hpPreview.children]) { hpPreview.remove(c); (c as THREE.Mesh).geometry.dispose(); }
  for (const s of sources) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(s.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(s.nrm, 3));
    hpPreview.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xe8c94a, wireframe: true, transparent: true, opacity: 0.35, depthWrite: false })));
  }
  requestRender();
}
/** The ray start shell: the low poly pushed out along its normals by the front distance. */
export function setCagePreview(front: number) {
  const md = M.model; if (!md) return;
  const pos = new Float32Array(md.pos.length); for (let i = 0; i < pos.length; i++) pos[i] = md.pos[i] + md.nrm[i] * front;
  cagePreview.geometry.dispose(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); cagePreview.geometry = g;
  requestRender();
}

// ---------------------------------------------------------------- camera
export function frameModel() {
  controls.target.set(0, 0, 0);
  const dir = camera.position.clone().sub(controls.target); if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
  const vf = THREE.MathUtils.degToRad(camera.fov / 2); const hf = Math.atan(Math.tan(vf) * Math.max(0.2, camera.aspect));
  dir.normalize().multiplyScalar((1.6 / Math.sin(Math.min(vf, hf))) * 1.05);
  camera.position.copy(dir); camera.near = 0.01; camera.far = 100; camera.updateProjectionMatrix(); controls.update(); requestRender();
}
/** A view of the whole model from the usual three-quarter angle, without moving the camera (for pictures). */
export function framedPose(fov = 32, aspect = 1.6) {
  // the model's real bounds in the world (projects keep their own scale)
  const g = modelMesh.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
  modelMesh.updateWorldMatrix(true, false);
  const sph = (g.boundingSphere || new THREE.Sphere(new THREE.Vector3(), 1.6)).clone().applyMatrix4(modelMesh.matrixWorld);
  const vf = THREE.MathUtils.degToRad(fov / 2); const hf = Math.atan(Math.tan(vf) * aspect);
  const pos = new THREE.Vector3(1.9, 1.2, 4.2).normalize().multiplyScalar((Math.max(1e-6, sph.radius) / Math.sin(Math.min(vf, hf))) * 1.02).add(sph.center);
  return { pos, target: sph.center.clone(), fov };
}
export function resetCameraAngle() { camera.position.set(1.9, 1.2, 4.2); frameModel(); }

// ---------------------------------------------------------------- render
// Selective bloom: only emissive light glows. The glow composer renders the model's emissive term alone,
// blurs it, and the main composer adds it on top of the normal render.
function ensureComposer(w: number, h: number) {
  if (!composer) {
    glowComposer = new EffectComposer(renderer); glowComposer.renderToScreen = false;
    glowComposer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), S.disp.bloomStrength, 0.45, 0.0);
    glowComposer.addPass(bloomPass);
    composer = new EffectComposer(renderer);
    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    mixPass = new ShaderPass(new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tGlow: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse, tGlow; varying vec2 vUv; void main(){ vec4 b = texture2D(tDiffuse, vUv); gl_FragColor = vec4(b.rgb + texture2D(tGlow, vUv).rgb, b.a); }',
    }), 'tDiffuse');
    composer.addPass(mixPass);
    // depth of field works on the linear image; color grading and vignette after tone mapping, on what you see
    bokehPass = new BokehPass(scene, camera, { focus: 4, aperture: 0.002, maxblur: 0.012 }); composer.addPass(bokehPass);
    composer.addPass(new OutputPass());
    gradePass = new ShaderPass(new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uSat: { value: 1 }, uCon: { value: 1 }, uTemp: { value: 0 }, uTint: { value: 0 }, uLift: { value: 0 }, uVig: { value: 0 }, uSoft: { value: 0.5 }, uAsp: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uSat, uCon, uTemp, uTint, uLift, uVig, uSoft, uAsp; varying vec2 vUv;
        void main(){ vec4 t = texture2D(tDiffuse, vUv); vec3 c = t.rgb;
          c *= vec3(1.0 + uTemp*0.25, 1.0 - uTint*0.12, 1.0 - uTemp*0.25);
          float l = dot(c, vec3(.2126,.7152,.0722)); c = mix(vec3(l), c, uSat);
          c = (c - 0.5)*uCon + 0.5; c = c*(1.0-uLift) + uLift;
          vec2 d = (vUv - 0.5)*vec2(uAsp, 1.0); float v = smoothstep(0.75, 0.75 - max(uSoft,0.02)*0.9, length(d)*1.25);
          c *= mix(1.0, v, uVig);
          gl_FragColor = vec4(clamp(c, 0.0, 1.0), t.a); }`,
    }), 'tDiffuse');
    composer.addPass(gradePass);
  }
  const pr = renderer.getPixelRatio();
  if ((composer as any)._w !== w || (composer as any)._h !== h) {
    composer.setPixelRatio(pr); composer.setSize(w, h); glowComposer!.setPixelRatio(pr); glowComposer!.setSize(w, h);
    (composer as any)._w = w; (composer as any)._h = h;
  }
}
function updatePost(w: number, hh: number) {
  const p = S.disp.post;
  if (bokehPass) {
    bokehPass.enabled = !!p?.dof;
    if (p?.dof) {
      // focus: the model center unless set, aperture as a share of a strong blur
      let f = p.focus; if (!f && M.model?.bbox) { const c = modelMesh.localToWorld(M.model.bbox.getCenter(new THREE.Vector3())); f = c.distanceTo(camera.position); }
      const u = (bokehPass as any).uniforms || (bokehPass as any).materialBokeh?.uniforms;
      if (u) { u.focus.value = f || 4; u.aperture.value = (p.aperture * 0.01) / Math.max(1, f || 4); u.maxblur.value = 0.012; }
    }
  }
  if (gradePass) {
    const on = !!p && (p.grade || p.vignette > 0); gradePass.enabled = on;
    const u = gradePass.uniforms as any;
    u.uSat.value = p?.grade ? p.saturation : 1; u.uCon.value = p?.grade ? p.contrast : 1; u.uTemp.value = p?.grade ? p.temperature : 0; u.uTint.value = p?.grade ? p.tintGM : 0; u.uLift.value = p?.grade ? p.lift : 0;
    u.uVig.value = p?.vignette || 0; u.uSoft.value = p?.vigSoft ?? 0.5; u.uAsp.value = w / Math.max(1, hh);
  }
}
function renderGlow() {
  // only the model, black background, emissive term only
  const hidden: THREE.Object3D[] = [];
  for (const o of scene.children) if (o !== modelGroup && o.visible) { o.visible = false; hidden.push(o); }
  for (const o of modelGroup.children) if (o !== modelMesh && o.visible) { o.visible = false; hidden.push(o); }
  const bg = scene.background; scene.background = null;
  const cc = new THREE.Color(); renderer.getClearColor(cc); const ca = renderer.getClearAlpha(); renderer.setClearColor(0x000000, 1);
  if (!(S.disp.bloom && S.disp.bloomStrength > 0)) { mixPass.uniforms.tGlow.value = black1; return; }
  emisOnly.value = 1; bloomPass.strength = S.disp.bloomStrength;
  glowComposer!.render();
  emisOnly.value = 0; scene.background = bg; renderer.setClearColor(cc, ca);
  for (const o of hidden) o.visible = true;
  mixPass.uniforms.tGlow.value = (bloomPass as any).renderTargetsHorizontal[0].texture; // bloom only, without the emissive core
}
/** Another workspace drawing the view instead (Material Lab): returns true when it drew. */
export const renderOverride: { fn: null | (() => boolean) } = { fn: null };
function render() {
  if (renderOverride.fn && renderOverride.fn()) return;
  const { r3, r2 } = rects(); const cr = canvas.getBoundingClientRect();
  setTexPreview(S.mode === 'bake' ? 0 : (S.disp as any).texPrev || 0);
  renderer.setRenderTarget(null);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, cr.width, cr.height);
  renderer.setClearColor(0x151515, 1); renderer.clear(); renderer.setClearColor(0x000000, 0);
  if (r3) {
    const x = r3.left - cr.left, w = r3.width, hh = r3.height;
    camera.aspect = w / Math.max(1, hh); camera.updateProjectionMatrix();
    renderer.setViewport(x, 0, w, hh); renderer.setScissor(x, 0, w, hh); renderer.setScissorTest(true);
    const vm = VIEWS[S.disp.view] || VIEWS.pbr; const solo = S.mode === 'bake' ? null : soloTex();
    hpPreview.visible = S.mode === 'bake' && bakeView.showHP; cagePreview.visible = S.mode === 'bake' && bakeView.showCage;
    if (S.mode === 'bake') {
      const mm = bakeLive.tex ? { texture: bakeLive.tex } : bakeView.map !== 'neutral' ? meshMaps[bakeView.map as keyof typeof meshMaps] : null;
      if (mm) { applySetMaterials((_t, i) => (i === TS.cur ? matInspect : neutralMat)); matInspect.uniforms.uMode.value = 0; matInspect.uniforms.uTex.value = mm.texture; }
      else applySetMaterials(() => neutralMat);
      const tm = renderer.toneMapping; renderer.toneMapping = mm ? THREE.NoToneMapping : tm;
      const bg = scene.background; scene.background = new THREE.Color('#262626');
      renderer.render(scene, camera); scene.background = bg; renderer.toneMapping = tm;
    } else if (S.disp.view === 'pbr' && !solo) {
      applySetMaterials();
      if ((S.disp.bloom && S.disp.bloomStrength > 0) || postOn()) { ensureComposer(w, hh); updatePost(w, hh); renderGlow(); composer!.render(); }
      else renderer.render(scene, camera);
    } else {
      applySetMaterials((_t, i) => (i === TS.cur ? matInspect : otherSetMat));
      matInspect.uniforms.uMode.value = solo ? 1 : vm.mode; if (!solo && vm.mode === 5) { matInspect.uniforms.uRes.value = RES; matInspect.uniforms.uTarget.value = texelDensity().avg; } matInspect.uniforms.uTex.value = solo || (vm.ch ? viewTex(vm.ch) : null); matInspect.uniforms.uOverlap.value = G.overlap.texture;
      const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
      const bg = scene.background; scene.background = new THREE.Color('#202020');
      renderer.render(scene, camera); scene.background = bg; renderer.toneMapping = tm;
    }
    renderer.setScissorTest(false);
  }
  if (r2 && M.model) {
    const x = r2.left - cr.left, w = r2.width, hh = r2.height;
    const vm = VIEWS[S.disp.view2d] || VIEWS.color;
    const ch: Ch = vm.ch || 'color';
    const mm = S.mode === 'bake' && bakeLive.tex ? { texture: bakeLive.tex } : S.mode === 'bake' && bakeView.map !== 'neutral' ? meshMaps[bakeView.map as keyof typeof meshMaps] : null;
    const solo2 = S.mode === 'bake' ? null : soloTex();
    mat2D.uniforms.uTex.value = solo2 || (mm ? mm.texture : G.out[ch].texture); mat2D.uniforms.uMask.value = G.mask.texture; mat2D.uniforms.uMode.value = solo2 ? 1 : vm.mode === 1 ? 1 : vm.mode === 3 ? 3 : 0;
    const zoom = zoom2D(r2);
    if (S.mode !== 'bake' && cursor2D.visible && cursor2D.userData.uv) { const m = cursor2DMatrix(cursor2D.userData.uv[0], cursor2D.userData.uv[1], brushUVR(S.brush.size, zoom)); cursor2D.matrix.copy(m); cursor2D.matrixWorldNeedsUpdate = true; alphaPrev2D.matrix.copy(m); alphaPrev2D.matrixWorldNeedsUpdate = true; }
    applyCam(v2, r2, v2.cam, w, hh);
    if (v2.lines) v2.lines.visible = S.disp.wire;
    const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
    renderer.setViewport(x, 0, w, hh); renderer.setScissor(x, 0, w, hh); renderer.setScissorTest(true);
    renderer.render(v2.scene, v2.cam); renderer.setScissorTest(false); renderer.toneMapping = tm;
  }
}

/** A picture of the 3D view as it is now (without the brush cursor), cropped to W × H: for the start screen's recent projects. */
/** With `through`, the picture is taken through that camera (world space) and the view is put straight back, in one task. */
export function captureView(W = 320, H = 200, through?: { pos: THREE.Vector3; target: THREE.Vector3; fov: number } | null): Promise<Blob | null> {
  return new Promise((res) => {
    const once = () => {
      afterRenderHooks.splice(afterRenderHooks.indexOf(once), 1);
      const keep = through ? { pos: camera.position.clone(), tgt: controls.target.clone(), fov: camera.fov } : null;
      const restore = () => { if (!keep) return; camera.position.copy(keep.pos); controls.target.copy(keep.tgt); camera.fov = keep.fov; camera.updateProjectionMatrix(); camera.lookAt(keep.tgt); camera.updateMatrixWorld(); requestRender(); };
      try {
        const { r3 } = rects(); if (!r3 || !M.model || r3.width < 8 || r3.height < 8) { res(null); return; }
        const cr = canvas.getBoundingClientRect(); const k = canvas.width / Math.max(1, cr.width);
        const sx = (r3.left - cr.left) * k, sy = (r3.top - cr.top) * k, sw = r3.width * k, sh = r3.height * k;
        const a = W / H; let cw = sw, ch = sw / a; if (ch > sh) { ch = sh; cw = sh * a; }
        if (through) {
          // the picture is a W × H crop of the view: widen the view's angle so the crop sees what the camera's angle covers
          // (a tall, narrow 3D view in the split layout would otherwise show only the middle of the model)
          const fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(through.fov / 2)) * (sh / ch)));
          camera.position.copy(through.pos); controls.target.copy(through.target); camera.fov = fov; camera.updateProjectionMatrix(); camera.lookAt(through.target); camera.updateMatrixWorld();
        }
        hideRings(); render();   // a clean frame, read in the same task (the canvas does not keep its picture)
        const c2 = document.createElement('canvas'); c2.width = W; c2.height = H;
        const g = c2.getContext('2d')!; g.imageSmoothingQuality = 'high';
        g.drawImage(canvas, sx + (sw - cw) / 2, sy + (sh - ch) / 2, cw, ch, 0, 0, W, H);
        restore();
        c2.toBlob((b) => res(b), 'image/png');
      } catch { restore(); res(null); }
    };
    afterRenderHooks.push(once); requestRender();
  });
}

let lastThumbs = 0, wasOpening = false;
function tick(now: number) {
  requestAnimationFrame(tick);
  // while a project opens, nothing is composited, drawn or given thumbnails: its layers arrive one by one, and
  // drawing the half-loaded stack every frame only made opening slower. It is all done once when it is in.
  // (decals and paths whose pictures just arrived are still drawn at once: they belong to the set being loaded)
  if (appBusy.opening) { wasOpening = true; if (!live.stroke) flushPathRenders(now); return; }
  if (wasOpening) { wasOpening = false; requestRender(); }
  particleFrame(now);
  if (live.stroke && live.stroke.pending.length) flushDabs();
  if (live.stroke && live.stroke.pending2.length) flushDabs();
  composite();
  if (pathVisDirty) { pathVisDirty = false; if (S.tool === 'path') rebuildPathVisual(); }
  if (!live.stroke) { syncMultiEdit(); refreshStaleSets(); flushPathRenders(now); syncSelectedPath(now); }
  // more left: come back in a couple of frames rather than in 300 ms
  if (!live.stroke && now - lastThumbs > 300) { lastThumbs = updateThumbs() ? now - 270 : now; }
  for (const f of frameHooks) f(now);
  if (flags.needsRender) { flags.needsRender = false; render(); for (const f of afterRenderHooks) f(); }
}
/** Called every frame before drawing, and right after the view was drawn. */
export const frameHooks: ((now: number) => void)[] = []; export const afterRenderHooks: (() => void)[] = [];
bus.on('tex-loaded', () => { for (const L of allLayers()) { if (L.type === 'fill' && L.mat) L.fillDirty = true; for (const e of L.mask?.effects || []) if (e.type === 'fill') { e.srcDirty = true; L.mask!.dirty = true; } } requestRender(); });

function resize() {
  const r = canvas.getBoundingClientRect();
  renderer.setSize(Math.max(1, r.width), Math.max(1, r.height), false);
  requestRender(); bus.emit('viewrects');
}

// ---------------------------------------------------------------- input
let orbiting = false;
let movePrev: THREE.Vector3 | null = null;
/** The Select tool's way of combining (Shift adds, Ctrl takes away) for the shape being drawn. */
let selOp: SelOp = 'set';
let gesture: null | { kind: 'selshape' | 'rot2d' | 'stroke' | 'stroke2d' | 'anchor' | 'pan2d' | 'zoom2d' | 'envrot' | 'poly' | 'gradient' | 'movepath' | 'decal' | 'sun' | 'stencil' | 'polyshape' | 'line' | 'line2d' | 'brushadj' | 'pxform' | 'arcbox' | 'sunswing' | 'sungizmo' | 'symdrag' | 'fgizmo' | 'gizmo'; id: number; mode?: string; v2?: number; moved?: boolean; ox?: number; oy?: number; idx?: number; x?: number; y?: number; v?: number; lu?: number; lv?: number; rem?: number; sx?: number; sy?: number; ss?: number; sr?: number } = null;
let lastStrokeEnd: THREE.Vector3 | null = null;
/** Where the last 2D stroke or line ended (Shift+click in the 2D view continues from there). */
let lastUVEnd: { u: number; v: number } | null = null;
const BRUSH_TOOLS = ['brush', 'eraser', 'stencil', 'clone', 'smudge', 'particle'];
/** Lazy mouse: the brush trails the cursor on a string this long (0: off). */
const lazyR = () => (S.brush.lazy ? S.brush.lazyDist : S.brush.smoothing || 0);
let lazySvg: SVGSVGElement | null = null;
/** The lazy-mouse string from the brush to the cursor while painting, inside a dark circle showing how far the
 *  cursor can move before the brush follows (color and strength in Preferences). */
function drawLazy(bx: number, by: number, mx: number, my: number, hide = false) {
  if (!lazySvg) { lazySvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); lazySvg.setAttribute('class', 'poly-shape'); document.body.appendChild(lazySvg); }
  if (hide) { lazySvg.innerHTML = ''; return; }
  const R = lazyR(); const op = Math.max(0, Math.min(1, PREFS.lazyOpacity ?? 0.3)); const col = esc(PREFS.lazyColor || '#000000');
  const circle = PREFS.lazyCircle !== false && R > 0 ? `<circle cx="${bx}" cy="${by}" r="${R}" fill="${col}" fill-opacity="${op}" stroke="${col}" stroke-opacity="${Math.min(1, op + 0.35)}" stroke-width="1"/>` : '';
  const line = Math.hypot(mx - bx, my - by) >= 1 ? `<line x1="${bx}" y1="${by}" x2="${mx}" y2="${my}" class="lazyline"/><circle cx="${mx}" cy="${my}" r="2.5" class="sdot"/>` : '';
  lazySvg.innerHTML = circle + line;
}
/** Hand (pan) and Zoom: left-drag navigates instead of using the tool. Space held = hand for a moment. */
export const nav = { mode: null as null | 'hand' | 'zoom', space: false };
export const navMode = () => (nav.space ? 'hand' : nav.mode);
export function setNav(m: null | 'hand' | 'zoom') { nav.mode = nav.mode === m ? null : m; canvasNavCursor(); bus.emit('nav'); }
function canvasNavCursor() { if (canvas) canvas.style.cursor = navMode() === 'hand' ? 'grab' : navMode() === 'zoom' ? 'zoom-in' : ''; }
export function setSpace(v: boolean) { if (nav.space === v) return; nav.space = v; canvasNavCursor(); bus.emit('nav'); }
bus.on('tool', () => { if (nav.mode && !['decal', 'path'].includes(S.tool)) { nav.mode = null; canvasNavCursor(); bus.emit('nav'); } });
let altHeld = false;
const PAINT_TOOLS = ['brush', 'eraser', 'path', 'stencil', 'clone', 'smudge', 'particle'];
/** S held with the projection tool: the mouse moves (left), scales (right) or turns (middle) the image. */
let stencilKey = false;
window.addEventListener('keydown', (e) => { if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey && !e.altKey && S.tool === 'stencil' && !(e.target as HTMLElement)?.closest?.('input, textarea, select')) { stencilKey = true; canvas.style.cursor = 'move'; } });
window.addEventListener('keyup', (e) => { if (e.key === 's' || e.key === 'S') { stencilKey = false; canvas.style.cursor = ''; } });
window.addEventListener('blur', () => { stencilKey = false; });
export function setAlt(v: boolean) { altHeld = v; controls.mouseButtons = v ? { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.DOLLY } : { LEFT: -1 as any, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }; }

function inRect(r: DOMRect | null, x: number, y: number) { return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; }

// a small hint next to the cursor (Alt over a path point: "Toggle curve")
let tipEl: HTMLElement | null = null;
export function showTip(text: string | null, x = 0, y = 0) {
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'vp-tip'; document.body.appendChild(tipEl); }
  if (!text) { tipEl.hidden = true; return; }
  tipEl.hidden = false; tipEl.textContent = text; tipEl.style.left = x + 14 + 'px'; tipEl.style.top = y + 16 + 'px';
}
function pathTip(x: number, y: number, alt: boolean) {
  if (S.tool !== 'path' || S.mode === 'bake' || gesture) { showTip(null); return; }
  const pk = pathPick(x, y);
  if (pk.anchor === 0 && path.anchors.length >= 3 && !S.path.closed && !arcOf() && !alt) showTip(pathCtrl ? 'Click to close the path' : 'Ctrl+click to close the path · Drag to move', x, y);
  else if (pk.anchor >= 0) { const a = path.anchors[pk.anchor]; showTip(alt ? (a.sharp ? 'Alt+click: make it a curve' : 'Alt+click: make it a corner') : 'Drag to move · Alt+click: curve / corner · Ctrl+click: delete', x, y); }
  else if (pk.seg >= 0) showTip('Click to add a point · Shift+drag moves the whole path', x, y);
  else showTip(null);
}
function onPointerDownCapture(e: PointerEvent) {
  // Ctrl+Alt+click (left or right): paint the texture set under the cursor, like Substance
  if (e.ctrlKey && e.altKey && (e.button === 0 || e.button === 2) && inRect(view.rect3D(), e.clientX, e.clientY) && setPick(e)) {
    e.stopImmediatePropagation(); e.preventDefault(); controls.enabled = false; setTimeout(() => { controls.enabled = true; }, 0);
    return;
  }
  if (S.tool === 'stencil' && !toolLock.on && stencilKey && S.stencil.url && S.mode !== 'bake' && inRect(view.rect3D(), e.clientX, e.clientY)) {
    e.stopImmediatePropagation(); e.preventDefault(); controls.enabled = false; canvas.setPointerCapture(e.pointerId);
    gesture = { kind: 'stencil', id: e.pointerId, x: e.clientX, y: e.clientY, idx: e.button, sx: S.stencil.x, sy: S.stencil.y, ss: S.stencil.scale, sr: S.stencil.rot };
    return;
  }
  // Alt+click on a path point switches it between curve and corner (instead of orbiting)
  if (S.tool === 'path' && !toolLock.on && e.button === 0 && e.altKey && S.mode !== 'bake' && M.model) {
    const pk = pathPick(e.clientX, e.clientY);
    if (pk.anchor >= 0 && !arcOf()) {
      e.stopImmediatePropagation(); e.preventDefault(); controls.enabled = false;
      const before = pathSnap(); path.anchors[pk.anchor].sharp = !path.anchors[pk.anchor].sharp; bus.emit('path'); commitPathEdit(before, path.anchors[pk.anchor].sharp ? 'corner point' : 'curve point');
      pathTip(e.clientX, e.clientY, true); setTimeout(() => { controls.enabled = true; }, 0);
      return;
    }
  }
  if (S.tool === 'decal' && !toolLock.on && e.button === 0 && e.altKey && S.mode !== 'bake' && decalHandleAt(e.clientX, e.clientY)) {
    e.stopImmediatePropagation(); e.preventDefault(); controls.enabled = false;
    if (decalDown(e.clientX, e.clientY)) { gesture = { kind: 'decal', id: e.pointerId }; canvas.setPointerCapture(e.pointerId); }
    setTimeout(() => { controls.enabled = true; }, 0);
    return;
  }
  // Substance's brush keys: Ctrl + right-drag = size (sideways) and hardness (up/down); Ctrl + left-drag = flow
  // (sideways) and angle (up/down). In the 3D and 2D views. Clone: a Ctrl+click that does not move sets the source.
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.button === 0 || e.button === 2) && BRUSH_TOOLS.includes(S.tool) && S.mode !== 'bake' && !navMode() && !toolLock.on) {
    controls.enabled = false; e.stopImmediatePropagation(); e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    const B = S.brush; const sh = e.button === 2;
    gesture = { kind: 'brushadj', id: e.pointerId, x: e.clientX, y: e.clientY, mode: sh ? 'sh' : 'fr', v: sh ? B.size : B.flow, v2: sh ? B.hardness : B.angle, moved: false };
    return;
  }
  const { r2 } = rects();
  const nm = navMode();
  if (nm && e.button === 0 && !e.altKey) {
    if (inRect(r2, e.clientX, e.clientY)) { // 2D view: drag pans, or zooms (drag up = in)
      controls.enabled = false; e.stopImmediatePropagation(); canvas.setPointerCapture(e.pointerId);
      gesture = { kind: nm === 'hand' ? 'pan2d' : 'zoom2d', id: e.pointerId, x: e.clientX, y: e.clientY, v: v2.zoom }; return;
    }
    controls.mouseButtons = { ...controls.mouseButtons, LEFT: nm === 'hand' ? THREE.MOUSE.PAN : THREE.MOUSE.DOLLY };
    controls.enabled = true; orbiting = true; hideRings(); if (nm === 'hand') canvas.style.cursor = 'grabbing';
    return;
  }
  // the 2D view handles its own navigation; keep the orbit camera out of it
  if (inRect(r2, e.clientX, e.clientY)) {
    controls.enabled = false; e.stopImmediatePropagation(); canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const paintable = e.button === 0 && !e.altKey && S.mode !== 'bake' && (S.tool === 'brush' || S.tool === 'eraser' || S.tool === 'picker' || S.tool === 'clone') && !!M.model;
    const uv = screenToUV(e.clientX, e.clientY)!;
    if (toolLock.on && e.button === 0 && !e.altKey) return;   // UV Editing: its own tools take the left button
    if (paintable && S.tool === 'picker') { pickAt(new THREE.Vector2(uv.u, uv.v)); bus.emit('set-tool', 'brush'); return; }
    if (e.button === 0 && !e.altKey && S.mode !== 'bake' && S.tool === 'select' && M.model) {
      selOp = e.shiftKey ? 'add' : e.ctrlKey || e.metaKey ? 'sub' : 'set';
      if (S.select.mode === 'island') selectIsland(uv.u, uv.v, selOp); else if (S.select.mode === 'wand') void selectColor(uv.u, uv.v, selOp);
      else { shapePts = [[e.clientX, e.clientY]]; drawShape(); gesture = { kind: 'selshape', id: e.pointerId, mode: '2d' }; return; }
      gesture = { kind: 'pan2d', id: e.pointerId, x: e.clientX, y: e.clientY }; return;
    }
    if (e.button === 0 && !e.altKey && S.mode !== 'bake' && S.tool === 'decal' && decalDown(e.clientX, e.clientY)) { gesture = { kind: 'decal', id: e.pointerId }; return; }
    // Alt + left drag turns the 2D view (Shift: 15° steps); the frame button straightens it again
    if (e.button === 0 && e.altKey) { const st = rotStart(v2, r2!, e.clientX, e.clientY); gesture = { kind: 'rot2d', id: e.pointerId, x: e.clientX, y: e.clientY, v: st.rot, v2: st.a }; canvas.style.cursor = 'grabbing'; return; }
    if (e.button === 0 && !e.altKey && S.mode !== 'bake' && S.tool === 'gradient' && M.model) { gradDrag = { a: new THREE.Vector3(uv.u, uv.v, 0), s: [e.clientX, e.clientY], e: [e.clientX, e.clientY], erase: e.ctrlKey || e.metaKey, uv: true }; drawGradLine(); gesture = { kind: 'gradient', id: e.pointerId }; canvas.setPointerCapture(e.pointerId); return; }
    if (e.button === 0 && !e.altKey && S.mode !== 'bake' && S.tool === 'cfill' && M.model) { colorFillAt(new THREE.Vector2(uv.u, uv.v), e.shiftKey); gesture = { kind: 'pan2d', id: e.pointerId, x: e.clientX, y: e.clientY }; return; }
    if (e.button === 0 && !e.altKey && S.mode !== 'bake' && S.tool === 'hide' && M.model) { hideClick(e.clientX, e.clientY, e.shiftKey); gesture = { kind: 'pan2d', id: e.pointerId, x: e.clientX, y: e.clientY }; return; }
    if (e.button === 0 && !e.altKey && S.mode !== 'bake' && S.tool === 'geo' && M.model) { geoClick(e.clientX, e.clientY, e.shiftKey); gesture = { kind: 'pan2d', id: e.pointerId, x: e.clientX, y: e.clientY }; return; }
    if (e.button === 0 && !e.altKey && S.mode !== 'bake' && S.tool === 'poly' && M.model) {
      const f = faceAtUV(uv.u, uv.v);
      if (f >= 0) { polySel = polyFacesFrom([f], [edgeDistUV(uv.u, uv.v)]); polyErase = e.shiftKey; polyHoverKey = ''; showPolyFaces(withSymmetryFaces(polySel), polyErase); gesture = { kind: 'poly', id: e.pointerId }; return; }
    }
    if (paintable && e.shiftKey && S.tool !== 'picker') {
      // Shift+drag: a straight line (15° steps, Ctrl: any angle); Shift+click: on from where the last 2D stroke ended
      const sp = snapScreen(e.clientX, e.clientY);
      gesture = { kind: 'line2d', id: e.pointerId, x: sp.x, y: sp.y, sx: sp.x, sy: sp.y }; drawLine(sp.x, sp.y, sp.x, sp.y); return;
    }
    if (paintable && beginStroke(S.tool === 'eraser' ? 'erase' : 'paint', { useDepth: false })) {
      const pr = e.pointerType === 'pen' ? e.pressure || 0.5 : 1;
      const sp = snapScreen(e.clientX, e.clientY); const su = sp.snapped ? screenToUV(sp.x, sp.y)! : uv;
      gesture = { kind: 'stroke2d', id: e.pointerId, lu: su.u, lv: su.v, rem: 0, ox: sp.x, oy: sp.y };
      dab2D(su.u, su.v, brushUVR(S.brush.size, uv.z), pr); return;
    }
    gesture = { kind: 'pan2d', id: e.pointerId, x: e.clientX, y: e.clientY };
    return;
  }
  controls.enabled = true;
  if (e.button === 2 && e.shiftKey && (e.ctrlKey || e.metaKey)) { // Ctrl + Shift + right drag turns the environment
    controls.enabled = false; e.stopImmediatePropagation(); canvas.setPointerCapture(e.pointerId);
    gesture = { kind: 'envrot', id: e.pointerId, x: e.clientX, v: S.disp.envRot }; return;
  }
  if (e.button === 2 && e.shiftKey) { // Shift + right drag swings the sun from any tool: sideways turns it, up and down raises it
    controls.enabled = false; e.stopImmediatePropagation(); canvas.setPointerCapture(e.pointerId);
    sunGizmoHot = true; placeSunGizmo(); requestRender();
    gesture = { kind: 'sunswing', id: e.pointerId, x: e.clientX, y: e.clientY }; return;
  }
  // symmetry handles: drag a plane or the radial origin (any tool)
  if (e.button === 0 && !e.altKey && S.mode !== 'bake' && !e.ctrlKey && !e.metaKey) {
    const hi = symHandleAt(e.clientX, e.clientY);
    if (hi >= 0 && symDragStart(hi, e.clientX, e.clientY)) {
      controls.enabled = false; e.stopImmediatePropagation(); canvas.setPointerCapture(e.pointerId); hideRings();
      gesture = { kind: 'symdrag', id: e.pointerId }; canvas.style.cursor = 'grabbing'; return;
    }
  }
  // the sun gizmo: grab the little sun and drag it over the dome
  if (e.button === 0 && !e.altKey && S.tool === 'sun' && sunGizmoAt(e.clientX, e.clientY)) {
    controls.enabled = false; e.stopImmediatePropagation(); canvas.setPointerCapture(e.pointerId);
    gesture = { kind: 'sungizmo', id: e.pointerId }; canvas.style.cursor = 'grabbing'; return;
  }
  if (e.button !== 0 || e.altKey) orbiting = true;
}
function onPointerDown(e: PointerEvent) {
  canvas.focus({ preventScroll: true });
  if (toolLock.on) return;
  if (gesture || e.pointerType === 'touch' || e.button !== 0 || e.altKey || !M.model || S.mode === 'bake' || navMode()) return;
  const x = e.clientX, y = e.clientY; const pr = e.pointerType === 'pen' ? e.pressure || 0.5 : 1;
  const tool = S.tool;
  if (pickHook.fn) { const hit = raycastAt(x, y); if (hit && hit.uv) { const f = pickHook.fn; pickHook.fn = null; canvas.style.cursor = ''; f(hit.uv); } return; }
  // a 3D fill's gizmo takes the click first, whatever the tool
  if (fillGizmoDown(x, y, e.shiftKey)) { gesture = { kind: 'fgizmo', id: e.pointerId }; canvas.setPointerCapture(e.pointerId); return; }
  if (tool === 'clone' && (e.ctrlKey || e.metaKey)) {
    const hit = raycastAt(x, y); if (hit?.uv) { PT.cloneSrc = hit.uv.clone(); PT.cloneOff = null; cloneMark(hit); toast('Clone source set. Paint somewhere else to copy it there.', 'ok'); }
    return;
  }
  if (tool === 'brush' || tool === 'eraser' || tool === 'stencil' || tool === 'clone' || tool === 'smudge' || tool === 'particle') {
    const mode = tool === 'eraser' ? 'erase' : 'paint';
    // snapping: the stroke or line starts on the nearest vertex / edge when close enough
    const sp = snapScreen(x, y);
    if (e.shiftKey && tool !== 'particle') {
      // Shift+drag: a straight line from here, snapped to 15° steps (hold Ctrl for any angle). Shift+click: from the last stroke.
      gesture = { kind: 'line', id: e.pointerId, x: sp.x, y: sp.y, sx: sp.x, sy: sp.y }; canvas.setPointerCapture(e.pointerId); drawLine(sp.x, sp.y, sp.x, sp.y);
      return;
    }
    if (!raycastAt(sp.x, sp.y)) return;
    particleFinishNow();
    if (!beginStroke(mode)) return;
    gesture = { kind: 'stroke', id: e.pointerId };
    strokeStart(sp.x, sp.y, pr);
    canvas.setPointerCapture(e.pointerId);
  } else if (tool === 'path') {
    // Slice › Pick a spot: the next click on the model cuts through it
    if (SL.armed) { const hit = raycastAt(x, y); SL.armed = false; bus.emit('slice'); bus.emit('layer-props'); if (hit) { if (!sliceThrough(hit.local)) toast('The plane cuts nothing there'); } return; }
    // Ctrl+A box: handles scale / turn / move every point together; a click elsewhere lets go of the box
    if (xsel.on) {
      const hnd = xformHit(x, y);
      if (hnd) { pathBefore = pathSnap(); if (xformStart(hnd, x, y)) { gesture = { kind: 'pxform', id: e.pointerId }; pathGate.dragging = true; canvas.setPointerCapture(e.pointerId); } return; }
      clearXform(); return;
    }
    if (arcPlace.on) {
      // drag a box for the arc's ellipse (a click gives a default-sized one)
      gesture = { kind: 'arcbox', id: e.pointerId, x, y, sx: x, sy: y }; canvas.setPointerCapture(e.pointerId); drawArcBox(x, y, x, y); return;
    }
    const pk = pathPick(x, y); pathBefore = pathSnap(); previewAt = null; previewLine.visible = false;
    const isArc = !!arcOf();
    if (isArc && pk.anchor >= 0) { gesture = { kind: 'anchor', idx: pk.anchor, id: e.pointerId }; pathGate.dragging = true; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; return; }
    if (isArc && pk.seg >= 0 && pk.at) {
      // an arc's line moves the whole arc
      const hit = raycastAt(x, y); if (!hit) { pathBefore = null; return; }
      gesture = { kind: 'movepath', id: e.pointerId }; pathGate.dragging = true; movePrev = hit.local.clone(); canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'move'; return;
    }
    // Ctrl+click on the first point of an open path (3 points or more): it closes, and stays selected to edit. A plain
    // click there only grabs the point, so you can't close a path by accident.
    if (pk.anchor === 0 && canClose() && !e.shiftKey && (e.ctrlKey || e.metaKey)) {
      const ps = pathEdit.ps;
      S.path.closed = true; if (ps) { pathEdit.fresh = false; schedulePaths(pathEdit.layer); }   // the path takes it with its settings (one undo step)
      bus.emit('path'); commitPathEdit(pathBefore, 'close path'); pathBefore = null;
      if (!ps) { applyPath(); S.path.closed = false; }   // no live path here (nothing to keep it on): painted now
      bus.emit('brush'); bus.emit('paths'); rebuildPathVisual(); return;
    }
    if (pk.anchor >= 0) {
      if (e.shiftKey) { path.anchors[pk.anchor].sharp = !path.anchors[pk.anchor].sharp; bus.emit('path'); commitPathEdit(pathBefore, 'corner point'); pathBefore = null; return; }
      if (e.ctrlKey || e.metaKey) { path.anchors.splice(pk.anchor, 1); pathHover.anchor = -1; bus.emit('path'); commitPathEdit(pathBefore, 'delete path point'); pathBefore = null; return; }
      gesture = { kind: 'anchor', idx: pk.anchor, id: e.pointerId }; pathGate.dragging = true; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; return;
    }
    if (pk.other) { selectPath(pk.other); pathBefore = null; pathHover.other = null; rebuildPathVisual(); return; }
    if (pk.seg >= 0 && pk.at && e.shiftKey && path.anchors.length) {
      // Shift-drag the line: move the whole path over the surface
      const hit = raycastAt(x, y); if (!hit) { pathBefore = null; return; }
      gesture = { kind: 'movepath', id: e.pointerId }; pathGate.dragging = true; movePrev = hit.local.clone(); canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'move'; return;
    }
    if (pk.seg >= 0 && pk.at) {
      // clicking the line inserts a point there; drag it to bend the curve
      const sn = raycastAt(x, y); const p = sn ? sn.local.clone() : pk.at.clone(); const n = sn ? sn.n.clone() : new THREE.Vector3(0, 1, 0);
      path.anchors.splice(pk.seg + 1, 0, { p, n, sharp: false });
      pathHover.anchor = pk.seg + 1; pathHover.seg = -1;
      gesture = { kind: 'anchor', idx: pk.seg + 1, id: e.pointerId }; pathGate.dragging = true; canvas.setPointerCapture(e.pointerId); bus.emit('path'); return;
    }
    // a closed path only has its points edited: clicking off it lets go of it (the next click starts a new path);
    // an open one picked again carries on from its last point
    if (pathEdit.ps && S.path.closed) { selectPath(null); pathBefore = null; rebuildPathVisual(); return; }
    const sp = snapScreen(x, y); const hit = raycastAt(sp.x, sp.y); if (!hit) { pathBefore = null; return; }
    path.anchors.push({ p: hit.local.clone(), n: hit.n.clone(), sharp: e.shiftKey });
    gesture = { kind: 'anchor', idx: path.anchors.length - 1, id: e.pointerId }; pathGate.dragging = true; canvas.setPointerCapture(e.pointerId);
    bus.emit('path');
  } else if (tool === 'select') {
    selOp = e.shiftKey ? 'add' : e.ctrlKey || e.metaKey ? 'sub' : 'set';
    if (S.select.mode === 'rect' || S.select.mode === 'lasso') { shapePts = [[x, y]]; drawShape(); gesture = { kind: 'selshape', id: e.pointerId, mode: '3d' }; canvas.setPointerCapture(e.pointerId); return; }
    const hit = raycastAt(x, y); const t = TS.sets[TS.cur];
    if (!hit?.uv || (t && TS.sets.length > 1 && (hit.face < t.range.start || hit.face >= t.range.start + t.range.count))) { toast('Click the current texture set’s part of the model.'); return; }
    if (S.select.mode === 'island') selectIsland(hit.uv.x, hit.uv.y, selOp); else void selectColor(hit.uv.x, hit.uv.y, selOp);
  } else if (tool === 'poly' && S.poly.shape !== 'click') {
    polyErase = e.shiftKey; shapePts = [[x, y]]; drawShape();
    gesture = { kind: 'polyshape', id: e.pointerId }; canvas.setPointerCapture(e.pointerId);
  } else if (tool === 'poly') {
    const hit = raycastAt(x, y); if (!hit) return;
    polySel = polyFacesAt(hit); polyErase = e.shiftKey; polyHoverKey = '';
    showPolyFaces(withSymmetryFaces(polySel), polyErase);
    gesture = { kind: 'poly', id: e.pointerId }; canvas.setPointerCapture(e.pointerId);
  } else if (tool === 'gradient') {
    const hit = raycastAt(x, y); if (!hit) { toast('Start the gradient on the model.'); return; }
    gradDrag = { a: hit.local.clone(), s: [x, y], e: [x, y], erase: e.ctrlKey || e.metaKey }; drawGradLine();
    gesture = { kind: 'gradient', id: e.pointerId }; canvas.setPointerCapture(e.pointerId);
  } else if (tool === 'picker') {
    const hit = raycastAt(x, y); if (hit && hit.uv) { pickAt(hit.uv); bus.emit('set-tool', 'brush'); }
  } else if (tool === 'cfill') {
    const hit = raycastAt(x, y); if (hit?.uv) colorFillAt(hit.uv, e.shiftKey);
  } else if (tool === 'hide') {
    hideClick(x, y, e.shiftKey);
  } else if (tool === 'geo') {
    geoClick(x, y, e.shiftKey);
  } else if (tool === 'sun') {
    if (aimSun(x, y)) { gesture = { kind: 'sun', id: e.pointerId }; canvas.setPointerCapture(e.pointerId); }
  } else if (tool === 'decal') {
    // the gizmo's handles first (move / rotate / scale), then the decal frame as usual
    if (gizmoDown(x, y, e.shiftKey)) { gesture = { kind: 'gizmo', id: e.pointerId }; canvas.setPointerCapture(e.pointerId); }
    else if (decalDown(x, y)) { gesture = { kind: 'decal', id: e.pointerId }; canvas.setPointerCapture(e.pointerId); }
  }
}
function onPointerMove(e: PointerEvent) {
  if (e.pointerType === 'touch') return;
  if (gesture && e.pointerId === gesture.id) {
    if (gesture.kind === 'stroke' && live.stroke) {
      const evs = (e as any).getCoalescedEvents ? (e as any).getCoalescedEvents() : [e];
      for (const ev of evs.length ? evs : [e]) {
        const pr = ev.pointerType === 'pen' ? ev.pressure || 0.5 : 1;
        const R = lazyR(); let tx = ev.clientX, ty = ev.clientY;
        if (R > 0) { const dx = tx - drag.lazy.x, dy = ty - drag.lazy.y, d = Math.hypot(dx, dy); if (d > R) { drag.lazy.x += (dx * (d - R)) / d; drag.lazy.y += (dy * (d - R)) / d; } tx = drag.lazy.x; ty = drag.lazy.y; }
        strokeTo(tx, ty, pr);
      }
      updateCursor(drag.last.x, drag.last.y);
      if (lazyR() > 0) drawLazy(drag.last.x, drag.last.y, e.clientX, e.clientY);
    } else if (gesture.kind === 'anchor') {
      snapSkip = gesture.idx!; const sp = snapScreen(e.clientX, e.clientY); const hit = raycastAt(sp.x, sp.y); if (hit) { if (arcOf()) arcDragPoint(gesture.idx!, hit.local); else { path.anchors[gesture.idx!].p.copy(hit.local); path.anchors[gesture.idx!].n.copy(hit.n); bus.emit('path'); } }
    } else if (gesture.kind === 'arcbox') {
      gesture.sx = e.clientX; gesture.sy = e.clientY;
      if (e.shiftKey) { const d = Math.max(Math.abs(e.clientX - gesture.x!), Math.abs(e.clientY - gesture.y!)); gesture.sx = gesture.x! + Math.sign(e.clientX - gesture.x! || 1) * d; gesture.sy = gesture.y! + Math.sign(e.clientY - gesture.y! || 1) * d; }
      drawArcBox(gesture.x!, gesture.y!, gesture.sx, gesture.sy);
    } else if (gesture.kind === 'pxform') {
      xformMove(e.clientX, e.clientY, e);
    } else if (gesture.kind === 'sun') {
      aimSun(e.clientX, e.clientY);
    } else if (gesture.kind === 'stencil') {
      const r = view.rect3D(); const dx = e.clientX - gesture.x!, dy = e.clientY - gesture.y!;
      if (gesture.idx === 0) { S.stencil.x = gesture.sx! + dx / r.width; S.stencil.y = gesture.sy! - dy / r.height; }
      else if (gesture.idx === 2) S.stencil.scale = clamp(gesture.ss! * Math.exp((dx - dy) / 250), 0.02, 20);
      else S.stencil.rot = gesture.sr! + dx * 0.4;
      bus.emit('stencil');
    } else if (gesture.kind === 'fgizmo') {
      fillGizmoMove(e.clientX, e.clientY, e.shiftKey);
    } else if (gesture.kind === 'gizmo') {
      gizmoMove(e.clientX, e.clientY, e.shiftKey);
    } else if (gesture.kind === 'decal') {
      decalMove(e.clientX, e.clientY, e);
    } else if (gesture.kind === 'gradient') {
      if (gradDrag) { const gr = gradRect(!!gradDrag.uv); let [ex, ey] = clampTo(gr, e.clientX, e.clientY);
        if (e.shiftKey) [ex, ey] = clampTo(gr, ...snapAngle(gradDrag.s[0], gradDrag.s[1], ex, ey));
        gradDrag.e = [ex, ey]; gradDrag.erase = e.ctrlKey || e.metaKey; drawGradLine(); }
    } else if (gesture.kind === 'poly') {
      polyHover(e.clientX, e.clientY);
    } else if (gesture.kind === 'line') {
      let [ex, ey] = snapLine(gesture.x!, gesture.y!, e.clientX, e.clientY, !(e.ctrlKey || e.metaKey));
      const sp = snapScreen(e.clientX, e.clientY); if (sp.snapped) [ex, ey] = [sp.x, sp.y];
      gesture.sx = ex; gesture.sy = ey; drawLine(gesture.x!, gesture.y!, ex, ey);
    } else if (gesture.kind === 'line2d') {
      let [ex, ey] = snapLine(gesture.x!, gesture.y!, e.clientX, e.clientY, !(e.ctrlKey || e.metaKey));
      const sp = snapScreen(e.clientX, e.clientY); if (sp.snapped) [ex, ey] = [sp.x, sp.y];
      gesture.sx = ex; gesture.sy = ey; drawLine(gesture.x!, gesture.y!, ex, ey);
    } else if (gesture.kind === 'brushadj') {
      const B = S.brush; const dx = e.clientX - gesture.x!, dy = gesture.y! - e.clientY;
      if (Math.abs(dx) + Math.abs(dy) > 3) gesture.moved = true;
      let tip = '';
      if (gesture.mode === 'sh') {
        B.size = clamp(Math.round(gesture.v! * Math.pow(2, dx / 160)), 2, 400); B.hardness = clamp(gesture.v2! + dy / 250, 0, 1);
        tip = `Size ${B.size}   ·   Hardness ${Math.round(B.hardness * 100)}%`;
      } else {
        B.flow = clamp(gesture.v! + dx / 400, 0.01, 1); B.angle = Math.round(((((gesture.v2! + dy * 0.6) + 180) % 360) + 360) % 360 - 180);
        tip = `Flow ${Math.round(B.flow * 100)}%   ·   Angle ${B.angle}°`;
      }
      showTip(tip, gesture.x!, gesture.y!); updateCursor(gesture.x!, gesture.y!); bus.emit('brush');
    } else if (gesture.kind === 'selshape') {
      const p: [number, number] = [e.clientX, e.clientY];
      if (S.select.mode === 'rect') shapePts = [shapePts[0], p];
      else { const l = shapePts[shapePts.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 3) shapePts.push(p); }
      drawShape();
    } else if (gesture.kind === 'polyshape') {
      const p: [number, number] = [e.clientX, e.clientY];
      if (S.poly.shape === 'rect') shapePts = [shapePts[0], p];
      else { const l = shapePts[shapePts.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 3) shapePts.push(p); }
      drawShape(); polyShapePreview();
    } else if (gesture.kind === 'movepath') {
      const hit = raycastAt(e.clientX, e.clientY);
      if (hit && movePrev) { const d = hit.local.clone().sub(movePrev); movePrev = hit.local.clone(); if (arcOf()) moveArcBy(d); else if (pathEdit.ps) movePathBy(pathEdit.ps, d, snapPoint); else { for (const a of path.anchors) { const sn = snapPoint(a.p.clone().add(d)); if (sn) { a.p.copy(sn.p); a.n.copy(sn.n); } } bus.emit('path'); } }
    } else if (gesture.kind === 'stroke2d' && live.stroke) {
      // lazy mouse: the brush follows on a string
      let mx = e.clientX, my = e.clientY; const R = lazyR();
      if (R > 0) { const dx = mx - gesture.ox!, dy = my - gesture.oy!, d = Math.hypot(dx, dy); if (d > R) { gesture.ox! += (dx * (d - R)) / d; gesture.oy! += (dy * (d - R)) / d; } mx = gesture.ox!; my = gesture.oy!; drawLazy(mx, my, e.clientX, e.clientY); }
      const uv = screenToUV(mx, my)!; const pr = e.pointerType === 'pen' ? e.pressure || 0.5 : 1;
      const r = brushUVR(S.brush.size, uv.z); const step = Math.max(r * 2 * S.brush.spacing, 1 / 4096);
      const du = uv.u - gesture.lu!, dv = uv.v - gesture.lv!, d = Math.hypot(du, dv);
      let t = gesture.rem! ? step - gesture.rem! : step;
      while (t <= d) { dab2D(gesture.lu! + du * (t / d), gesture.lv! + dv * (t / d), r, pr); t += step; }
      gesture.rem = d - (t - step); gesture.lu = uv.u; gesture.lv = uv.v;
      moveCursor2D(mx, my);
    } else if (gesture.kind === 'zoom2d') {
      v2.zoom = clamp(gesture.v! - (e.clientY - gesture.y!) / 120, -2, 6); requestRender();
    } else if (gesture.kind === 'pan2d') {
      const { r2 } = rects(); if (!r2) return;
      panBy(v2, r2, e.clientX - gesture.x!, e.clientY - gesture.y!); gesture.x = e.clientX; gesture.y = e.clientY; requestRender();
    } else if (gesture.kind === 'rot2d') {
      const { r2 } = rects(); if (!r2) return;
      // turn about the view's center, following the cursor around it
      rotMove(v2, r2, { rot: gesture.v!, a: gesture.v2! }, e.clientX, e.clientY, e.shiftKey); requestRender();
    } else if (gesture.kind === 'sunswing') {
      const d = S.disp; const dx = e.clientX - gesture.x!, dy = e.clientY - gesture.y!; gesture.x = e.clientX; gesture.y = e.clientY;
      if (d.sunCam) { d.sunCamAz = ((d.sunCamAz + dx * 0.4 + 540) % 360) - 180; d.sunCamEl = clamp(d.sunCamEl - dy * 0.3, -85, 89); }
      else { d.sunAz += THREE.MathUtils.degToRad(dx * 0.4); d.sunEl = clamp(d.sunEl - dy * 0.3, -85, 89); }
      applyDisplay(); bus.emit('sun');
    } else if (gesture.kind === 'sungizmo') {
      dragSunGizmo(e.clientX, e.clientY);
    } else if (gesture.kind === 'symdrag') {
      symDragMove(e.clientX, e.clientY, e.shiftKey);
    } else if (gesture.kind === 'envrot') {
      S.disp.envRot = ((gesture.v! + (e.clientX - gesture.x!) * 0.4) % 360 + 360) % 360; applyDisplay(); bus.emit('display');
    }
    return;
  }
  // tools locked (the UV editor): a plain pointer, no brush ring, path preview or tool hovers
  if (toolLock.on) { hideRings(); hideCursors2D(); showTip(null); if (previewAt) { previewAt = null; previewLine.visible = false; } canvas.style.cursor = navMode() ? canvas.style.cursor : 'default'; if (e.buttons === 0 && navMode()) canvasNavCursor(); requestRender(); return; }
  if (e.buttons === 0 && navMode()) { hideRings(); canvasNavCursor(); requestRender(); return; }
  if (e.buttons === 0 && S.tool === 'sun') canvas.style.cursor = sunGizmoAt(e.clientX, e.clientY) ? 'grab' : '';
  // over a symmetry handle: show it can be dragged (and no brush cursor)
  if (e.buttons === 0 && S.mode !== 'bake') {
    const hi = symHandleAt(e.clientX, e.clientY); setSymHover(hi);
    if (hi >= 0) { canvas.style.cursor = 'grab'; hideRings(); hideSnapDot(); requestRender(); return; }
    if (canvas.style.cursor === 'grab' && S.tool !== 'sun') canvas.style.cursor = '';
  }
  // snapping on: show where a click would land
  if (e.buttons === 0) { if (S.snap.on && (BRUSH_TOOLS.includes(S.tool) || S.tool === 'path' || S.tool === 'decal')) snapScreen(e.clientX, e.clientY); else hideSnapDot(); }
  if (e.buttons === 0) { const hot = fillGizmoHover(e.clientX, e.clientY); if (hot) { fgHot = true; canvas.style.cursor = 'pointer'; return; } if (fgHot) { fgHot = false; if (canvas.style.cursor === 'pointer') canvas.style.cursor = ''; } }
  if (e.buttons === 0) { updateCursor(e.clientX, e.clientY); moveCursor2D(e.clientX, e.clientY); if (S.tool === 'path') { pathCtrl = e.ctrlKey || e.metaKey; pathAt = { x: e.clientX, y: e.clientY, alt: e.altKey }; setPathHover(e.clientX, e.clientY); pathTip(e.clientX, e.clientY, e.altKey); } polyHover(e.clientX, e.clientY); geoHover(e.clientX, e.clientY); hideHover(e.clientX, e.clientY); if (S.tool === 'decal') { if (gizmoHover(e.clientX, e.clientY)) canvas.style.cursor = 'pointer'; else decalMove(e.clientX, e.clientY, e); } }
}
function onPointerUp(e: PointerEvent) {
  orbiting = false; controls.enabled = true;
  if (navMode() || controls.mouseButtons.LEFT !== (altHeld ? THREE.MOUSE.ROTATE : -1)) { setAlt(altHeld); canvasNavCursor(); }
  if (!gesture || e.pointerId !== gesture.id) return;
  if (gesture.kind === 'rot2d') canvas.style.cursor = '';
  if (gesture.kind === 'stroke') { lastStrokeEnd = drag.lastLocal ? drag.lastLocal.clone() : null; if (S.tool === 'particle' && live.stroke) particleRelease(); else endStroke(); }
  if (gesture.kind === 'stroke2d') { lastUVEnd = { u: gesture.lu!, v: gesture.lv! }; endStroke(); }
  if (gesture.kind === 'stroke' || gesture.kind === 'stroke2d') drawLazy(0, 0, 0, 0, true);
  hideSnapDot();
  if (gesture.kind === 'brushadj') {
    showTip(null);
    // Clone: a Ctrl+click without dragging still sets the source
    if (!gesture.moved && S.tool === 'clone' && gesture.mode === 'fr') setCloneSource(gesture.x!, gesture.y!);
    bus.emit('brush');
  }
  if (gesture.kind === 'line2d') {
    drawLine(0, 0, 0, 0, true);
    const mode = S.tool === 'eraser' ? 'erase' : 'paint';
    const a = screenToUV(gesture.x!, gesture.y!), b = screenToUV(gesture.sx!, gesture.sy!);
    if (a && b) {
      const click = Math.hypot(gesture.sx! - gesture.x!, gesture.sy! - gesture.y!) < 4;
      const from = click ? lastUVEnd : { u: a.u, v: a.v }; const to = click ? { u: a.u, v: a.v } : { u: b.u, v: b.v };
      if (from && beginStroke(mode, { useDepth: false })) {
        const r = brushUVR(S.brush.size, a.z); const step = Math.max(r * 2 * S.brush.spacing, 1 / 4096);
        const du = to.u - from.u, dv = to.v - from.v, d = Math.hypot(du, dv);
        for (let t = 0; t <= d + 1e-9; t += step) dab2D(from.u + (d ? (du * t) / d : 0), from.v + (d ? (dv * t) / d : 0), r, 1);
        endStroke('line');
      }
      lastUVEnd = to;
    }
  }
  if (gesture.kind === 'decal') decalUp();
  if (gesture.kind === 'gizmo') gizmoUp(e.clientX, e.clientY);
  if (gesture.kind === 'fgizmo') fillGizmoUp(e.clientX, e.clientY);
  if (gesture.kind === 'symdrag') { symDragEnd(); canvas.style.cursor = ''; }
  if (gesture.kind === 'sunswing' || gesture.kind === 'sungizmo') { sunGizmoHot = false; placeSunGizmo(); canvas.style.cursor = ''; bus.emit('display-panel'); bus.emit('sun'); requestRender(); }
  if (gesture.kind === 'arcbox') {
    const x0 = gesture.x!, y0 = gesture.y!, x1 = gesture.sx!, y1 = gesture.sy!; drawArcBox(0, 0, 0, 0, true);
    let arc = null;
    if (Math.hypot(x1 - x0, y1 - y0) < 6) {
      const hit = raycastAt(x0, y0);
      if (hit) arc = newArcAt(hit.local, hit.n, (90 * worldPerPixel(modelMesh.localToWorld(hit.local.clone()))) / (modelScale() || 1));
    } else arc = arcFromScreenBox(x0, y0, x1, y1, (x, y) => raycastAt(x, y));
    if (arc && arcPlace.kind !== 'arc') Object.assign(arc, { kind: arcPlace.kind, sweep: 360, start: 0, sides: arcPlace.kind === 'star' ? 5 : 6, inner: 0.45, round: 0, rot: 0 });
    if (arc) {
      arcPlace.on = false; if (pathEdit.ps) selectPath(null);
      const b = pathSnap(); setArc(path.anchors, arc); regenArc(); commitPathEdit(b, arc.kind && arc.kind !== 'arc' ? 'new ' + SHAPE_NAME[arc.kind] : 'new arc'); bus.emit('paths');
    } else toast('The shape has to touch the model somewhere');
  }
  if (gesture.kind === 'pxform') { xformEnd(); pathGate.dragging = false; if (pathBefore) commitPathEdit(pathBefore, 'transform path'); pathBefore = null; setPathHover(e.clientX, e.clientY); }
  if (gesture.kind === 'anchor' || gesture.kind === 'movepath') { snapSkip = -1; hideSnapDot(); pathGate.dragging = false; if (pathBefore) commitPathEdit(pathBefore, gesture.kind === 'movepath' ? 'move path' : 'path point'); pathBefore = null; movePrev = null; canvas.style.cursor = ''; setPathHover(e.clientX, e.clientY); }
  if (gesture.kind === 'line') {
    drawLine(0, 0, 0, 0, true);
    const mode = S.tool === 'eraser' ? 'erase' : 'paint'; const x0 = gesture.x!, y0 = gesture.y!, x1 = gesture.sx!, y1 = gesture.sy!;
    if (Math.hypot(x1 - x0, y1 - y0) < 4) {
      // a click: line from where the last stroke ended
      const hit = raycastAt(x0, y0);
      if (hit && lastStrokeEnd && beginStroke(mode, { useDepth: false })) { live.stroke!.pending.push(...pathDabs(straightLine(lastStrokeEnd, hit.local))); endStroke('line'); lastStrokeEnd = hit.local.clone(); }
      else if (hit) lastStrokeEnd = hit.local.clone();
    } else if (beginStroke(mode, { useDepth: false })) {
      // follow the surface under the screen line; gaps (off the model) split it
      const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3)); let seg: THREE.Vector3[] = []; let last: THREE.Vector3 | null = null;
      const flush = () => { if (seg.length > 1) live.stroke!.pending.push(...pathDabs(seg)); seg = []; };
      for (let i = 0; i <= n; i++) { const h = raycastAt(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n); if (h) { seg.push(h.local.clone()); last = h.local.clone(); } else flush(); }
      flush(); endStroke('line'); if (last) lastStrokeEnd = last;
    }
  }
  if (gesture.kind === 'selshape') {
    const rect = S.select.mode === 'rect';
    const pts: [number, number][] = rect && shapePts.length === 2 ? [[shapePts[0][0], shapePts[0][1]], [shapePts[1][0], shapePts[0][1]], [shapePts[1][0], shapePts[1][1]], [shapePts[0][0], shapePts[1][1]]] : shapePts;
    shapePts = []; drawShape();
    const big = pts.length >= 3 && Math.abs(pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) > 16;
    if (!big) { if (selOp === 'set') void import('../painting/selection').then((m) => m.deselect()); }
    else if (gesture.mode === '2d') selectUVPolygon(pts.map(([px, py]) => { const q = screenToUV(px, py)!; return { u: q.u, v: q.v }; }), selOp);
    else { const faces = facesInScreenShape(pts, true); if (faces.size) selectFaces(facesGeometry(faces), selOp); else toast('No faces inside the shape.'); }
  }
  if (gesture.kind === 'polyshape') {
    const pts: [number, number][] = S.poly.shape === 'rect' && shapePts.length === 2 ? [[shapePts[0][0], shapePts[0][1]], [shapePts[1][0], shapePts[0][1]], [shapePts[1][0], shapePts[1][1]], [shapePts[0][0], shapePts[1][1]]] : shapePts;
    shapePts = []; drawShape(); showPolyFaces(null);
    const faces = facesInScreenShape(pts, S.poly.visibleOnly);   // (the symmetry copy is added when filling)
    if (faces.size) polyFillFaces(faces, polyErase); else toast('No faces inside the shape.');
  }
  if (gesture.kind === 'gradient') gradientDrop();
  if (gesture.kind === 'poly') { const f = polySel; polySel = null; polyHoverKey = ''; showPolyFaces(null); if (f) polyFillFaces(f, polyErase); polyHover(e.clientX, e.clientY); }
  gesture = null;
}
function onWheel(e: WheelEvent) {
  const { r2 } = rects();
  if (inRect(r2, e.clientX, e.clientY)) {
    e.preventDefault(); e.stopImmediatePropagation();
    // zoom about the point under the cursor (it stays put)
    zoomAt(v2, r2!, e.clientX, e.clientY, e.deltaY); requestRender();
  }
}

// ---------------------------------------------------------------- init
export function initViewport(cv: HTMLCanvasElement) {
  // the view layout chosen last time
  if (['3d', 'split', '2d'].includes(PREFS.viewMode)) S.disp.viewMode = PREFS.viewMode; S.disp.swap = PREFS.viewSwap !== false;
  canvas = cv;
  camera = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
  camera.position.set(1.9, 1.2, 4.2);
  view.camera = camera; view.canvas = canvas;
  view.rect3D = () => rects().r3 || new DOMRect(-1, -1, 0, 0);
  canvas.addEventListener('pointerdown', onPointerDownCapture, { capture: true });
  canvas.addEventListener('wheel', onWheel, { capture: true, passive: false });
  initDecalTool({ scene2d: v2.scene, camera, canvas, toScreen, uvToScreen, screenToUV, in2D: (x, y) => inRect(rects().r2, x, y), tip: showTip });
  initDecalGizmo(scene); initFillGizmo(scene);
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false; controls.zoomSpeed = 1.1; controls.screenSpacePanning = true;
  setAlt(false);
  controls.addEventListener('change', () => { requestRender(); depthArrowsView(); if (xsel.on) drawXform(); if (S.disp.sunCam) placeSun(); });
  controls.addEventListener('start', () => { orbiting = true; hideRings(); });
  controls.addEventListener('end', () => { orbiting = false; });

  scene.add(modelGroup); modelMesh.castShadow = modelMesh.receiveShadow = true;
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  // texture set under the cursor: Ctrl+Alt highlights it; a brush over another set says so
  canvas.addEventListener('pointermove', (e) => { if (!gesture && e.buttons === 0 && e.pointerType !== 'touch') setHover(e); });
  canvas.addEventListener('pointerleave', () => { endPick(); setNotice(null); });
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('pointerleave', () => { showTip(null); if (previewAt) { previewAt = null; previewLine.visible = false; requestRender(); } if (!gesture) { hideRings(); if (!polySel) showPolyFaces(null); polyHoverKey = ''; geoKey = ''; requestRender(); } });
  bus.on('texset-switch', () => { showPolyFaces(null); polyHoverKey = ''; geoKey = ''; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  new ResizeObserver(resize).observe(canvas);
  const uvLines = () => {
    if (v2.lines) { v2.scene.remove(v2.lines); v2.lines.geometry.dispose(); v2.lines = null; }
    if (!M.model) return;
    v2.lines = new THREE.LineSegments(uvLineGeometry(M.model, TS.sets.length > 1 ? TS.cur : -1), new THREE.LineBasicMaterial({ color: PREFS.uvColor || '#ffffff', transparent: true, opacity: PREFS.uvOpacity ?? 0.22 }));
    v2.lines.renderOrder = 2; v2.scene.add(v2.lines); requestRender();
  };
  bus.on('texset-switch', uvLines);
  bus.on('model', () => {
    uvLines();
    selectPath(null); path.anchors = []; rebuildPathVisual(); updateSymPlane(); lastStrokeEnd = null;
  });
  applyDisplay();
  resize();
  requestAnimationFrame(tick);
}
/** `keep`: remember it as the chosen layout (baking switches to 3D only for a while without changing that). */
export function setViewMode(m: '3d' | 'split' | '2d', keep = true) { S.disp.viewMode = m; if (keep && PREFS.viewMode !== m) setPrefs({ viewMode: m }); if (composer) { (composer as any)._w = 0; } requestRender(); bus.emit('display'); bus.emit('viewrects'); }
export function swapViews() { S.disp.swap = !S.disp.swap; setPrefs({ viewSwap: S.disp.swap }); requestRender(); bus.emit('display'); bus.emit('viewrects'); }
export const hidePathOverlay = (v: boolean) => { pathGroup.visible = !v; requestRender(); };
export { hideRings };
export function envColorHex() { return hexToRgb(S.disp.bgColor); }
export { fsCam };

/** Average texel density of the current texture set: texture pixels per model unit (studs when the mesh is in studs). */
let tdCache: { key: string; avg: number; uvUsed: number } | null = null;
export function texelDensity() {
  const md = M.model; const g = md?.geometry; if (!md || !g) return { avg: 0, uvUsed: 0 };
  const t = TS.sets[TS.cur]; const r = t && TS.sets.length > 1 ? t.range : { start: 0, count: g.index!.count / 3 };
  const key = g.uuid + ':' + r.start + ':' + r.count + ':' + RES; if (tdCache?.key === key) return tdCache;
  const idx = g.index!.array; const P = g.attributes.position.array as Float32Array; const U = g.attributes.uv.array as Float32Array;
  let wa = 0, ua = 0;
  for (let f = r.start; f < r.start + r.count; f++) {
    const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2];
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    wa += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    ua += 0.5 * Math.abs((U[b * 2] - U[a * 2]) * (U[c * 2 + 1] - U[a * 2 + 1]) - (U[c * 2] - U[a * 2]) * (U[b * 2 + 1] - U[a * 2 + 1]));
  }
  tdCache = { key, avg: wa > 0 ? Math.sqrt(ua / wa) * RES : 0, uvUsed: ua };
  return tdCache;
}
