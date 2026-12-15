// Texture set highlight and picking, like Substance: hovering a set in the Texture set list shows it on the model
// (blue hatching); with Ctrl+Alt held, the set under the cursor lights up and Ctrl+Alt+click switches to it. With a
// brush over another set, a notice says that set is not the one being painted.
import * as THREE from 'three';
import { M } from '../core/model';
import { modelMesh, requestRender } from '../core/core';
import { TS, switchSet } from '../layers/sets';
import { S } from '../core/state';
import { h, bus } from '../util';
import { raycastAt } from '../painting/stroke';
import { camera, controls } from './viewport';

const hatch = new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color(0x3d8bfd) } },
  vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform vec3 uColor;
void main(){
  float s = mod(gl_FragCoord.x + gl_FragCoord.y, 6.0);   // diagonal hatching in screen space
  float a = s < 2.0 ? 0.62 : 0.28;
  gl_FragColor = vec4(uColor, a);
}`,
  transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide,
});
const mesh = new THREE.Mesh(new THREE.BufferGeometry(), hatch);
mesh.renderOrder = 5; mesh.visible = false; mesh.frustumCulled = false;
let shown = -1;
/** Show one set's triangles hatched on the model (-1: none). */
export function highlightSet(i: number) {
  if (i === shown) return;
  shown = i;
  const t = TS.sets[i];
  if (!t || !M.model || !t.visible) { mesh.visible = false; requestRender(); return; }
  if (mesh.parent !== modelMesh) modelMesh.add(mesh);
  mesh.geometry = t.uvGeo; mesh.visible = true; requestRender();
}

// ---------------------------------------------------------------- wireframe of one set (an asset dragged over it)
const wireMat = new THREE.LineBasicMaterial({ color: 0x5aa2ff, transparent: true, opacity: 0.85, depthTest: true, depthFunc: THREE.LessEqualDepth });
const wireCache = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
const wire = new THREE.LineSegments(new THREE.BufferGeometry(), wireMat);
wire.renderOrder = 6; wire.visible = false; wire.frustumCulled = false;
let wired = -1;
/** Outline one set's triangles as a wireframe on the model (-1: none): where a dragged material will land. */
export function wireSet(i: number) {
  if (i === wired) return;
  wired = i;
  const t = TS.sets[i];
  if (!t || !M.model) { wire.visible = false; requestRender(); return; }
  if (wire.parent !== modelMesh) modelMesh.add(wire);
  let g = wireCache.get(t.uvGeo);
  if (!g) { g = new THREE.WireframeGeometry(t.uvGeo); for (const [k, v] of wireCache) if (!TS.sets.some((x) => x.uvGeo === k)) { v.dispose(); wireCache.delete(k); } wireCache.set(t.uvGeo, g); }
  wire.geometry = g; wire.visible = true; requestRender();
}

/** The texture set a face belongs to. */
export function setOfFace(f: number) { return TS.sets.findIndex((t) => f >= t.range.start && f < t.range.start + t.range.count); }
export function setAtScreen(x: number, y: number) { const hit = raycastAt(x, y); return hit ? setOfFace(hit.face) : -1; }

// ---------------------------------------------------------------- the notice (bottom left of the 3D view, like Substance's)
let note: HTMLElement | null = null; let noteTimer = 0;
export function setNotice(text: string | null, ms = 0) {
  if (!note) { note = h('div.vp-notice', { role: 'status' }); document.querySelector('.viewport')?.append(note); }
  clearTimeout(noteTimer);
  if (!text) { note.classList.remove('on'); return; }
  note.textContent = text; note.classList.add('on');
  if (ms) noteTimer = window.setTimeout(() => note?.classList.remove('on'), ms);
}

const BRUSHY = ['brush', 'eraser', 'clone', 'smudge', 'particle', 'stencil', 'polyfill', 'decal', 'path'];
let picking = false;
/** Pointer moves over the 3D view (no button held). */
export function setHover(e: PointerEvent | MouseEvent) {
  if (!M.model || TS.sets.length < 2) return;
  const i = setAtScreen(e.clientX, e.clientY);
  if (e.ctrlKey && e.altKey) {
    picking = true; highlightSet(i);
    setNotice(i < 0 ? 'Ctrl+Alt: point at a texture set' : i === TS.cur ? `Texture set “${TS.sets[i].name}” (painting it now)` : `Texture set “${TS.sets[i].name}”: Ctrl+Alt+click to paint it`);
    return;
  }
  if (picking) { picking = false; highlightSet(listHover); }
  if (i >= 0 && i !== TS.cur && BRUSHY.includes(S.tool)) setNotice(`Texture set “${TS.sets[i].name}” isn’t selected for painting. Ctrl+Alt+click to switch to it.`);
  else setNotice(null);
}
/** Ctrl+Alt+click (left or right) on the model: paint the set under the cursor. True when it took the click. */
export function setPick(e: PointerEvent): boolean {
  if (!(e.ctrlKey && e.altKey) || !M.model || TS.sets.length < 2) return false;
  const i = setAtScreen(e.clientX, e.clientY); if (i < 0) return true;
  if (i !== TS.cur) switchSet(i);
  focusSet(i);   // and the camera turns to it, like the Texture set list's Focus
  setNotice(`Now painting “${TS.sets[i].name}”`, 1800);
  return true;
}
export function endPick() { if (picking) { picking = false; highlightSet(listHover); setNotice(null); } }
window.addEventListener('keyup', (e) => { if (e.key === 'Control' || e.key === 'Alt') endPick(); });
window.addEventListener('blur', endPick);

/** The Texture set list says which row the pointer is over. */
let listHover = -1;
export function listHoverSet(i: number) { listHover = i; if (!picking) highlightSet(i); }
bus.on('texset', () => { const s = shown; shown = -2; highlightSet(s); });

/** Turn the camera to look at one set: same viewing direction, its triangles filling the view. */
export function focusSet(i: number) {
  const t = TS.sets[i]; const g = M.model?.geometry; if (!t || !g?.index) return;
  const P = g.attributes.position as THREE.BufferAttribute; const idx = g.index.array;
  const box = new THREE.Box3(); const v = new THREE.Vector3();
  for (let k = t.range.start * 3; k < (t.range.start + t.range.count) * 3; k++) box.expandByPoint(v.fromBufferAttribute(P, idx[k]));
  if (box.isEmpty()) return;
  modelMesh.updateMatrixWorld(true); box.applyMatrix4(modelMesh.matrixWorld);
  const c = box.getCenter(new THREE.Vector3()); const r = Math.max(1e-3, box.getSize(new THREE.Vector3()).length() / 2);
  const dir = camera.position.clone().sub(controls.target); if (dir.lengthSq() < 1e-9) dir.set(0, 0, 1);
  const vf = THREE.MathUtils.degToRad(camera.fov / 2); const hf = Math.atan(Math.tan(vf) * Math.max(0.2, camera.aspect));
  const to = c.clone().add(dir.normalize().multiplyScalar((r / Math.sin(Math.min(vf, hf))) * 1.05));
  const p0 = camera.position.clone(), t0 = controls.target.clone(); const start = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - start) / 280); const e = 1 - Math.pow(1 - k, 3);
    camera.position.lerpVectors(p0, to, e); controls.target.lerpVectors(t0, c, e); controls.update(); requestRender();
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
