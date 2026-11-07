// The axis selector in the corner of the 3D view (like Blender's navigation gizmo): the three axes as coloured balls
// that turn with the camera. Click a ball to look along that axis (click it again to look from the other side),
// drag the gizmo to orbit, double-click its middle to go back to the usual three-quarter view.
import * as THREE from 'three';
import { h } from '../util';
import { S } from '../core/state';
import { M } from '../core/model';
import { view, requestRender } from '../core/core';
import { camera, controls, resetCameraAngle } from './viewport';

const SIZE = 96, R = 34, BALL = 9;
const AX = [
  { n: 'X', d: new THREE.Vector3(1, 0, 0), c: '#e65d5d' },
  { n: 'Y', d: new THREE.Vector3(0, 1, 0), c: '#67c768' },
  { n: 'Z', d: new THREE.Vector3(0, 0, 1), c: '#5b9bf0' },
];
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, a: Record<string, string | number>) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); return e; };

let root: HTMLElement; let svg: SVGSVGElement; let host: HTMLElement;
let hover = -1; let lastKey = ''; let anim = 0;

/** Another 3D view can borrow the gizmo (Material Lab's preview): its camera, where it sits, and how to turn it. The
 * camera there circles the origin; `dir` is the unit direction from the middle to the camera. */
export interface GizmoDriver {
  camera: () => THREE.Camera; rect: () => DOMRect | null;
  getDir: () => THREE.Vector3; setDir: (d: THREE.Vector3) => void; reset: () => void;
}
let driver: GizmoDriver | null = null;
export function setGizmoDriver(d: GizmoDriver | null) { driver = d; lastKey = ''; cancelAnimationFrame(anim); }
const cam = () => (driver ? driver.camera() : camera);

export function mountAxisGizmo(viewport: HTMLElement) {
  host = viewport;
  svg = document.createElementNS(NS, 'svg') as SVGSVGElement; svg.setAttribute('width', String(SIZE)); svg.setAttribute('height', String(SIZE)); svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
  root = h('div.axisgizmo', { role: 'group', 'aria-label': 'View axis: click an axis to look along it, drag to orbit', title: 'Click an axis to look along it (again: from the other side) · drag to orbit · double-click the middle: default view' }, svg);
  viewport.appendChild(root);
  let drag: { x: number; y: number; moved: boolean; id: number } | null = null;
  root.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); root.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId }; });
  root.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true; drag.x = e.clientX; drag.y = e.clientY; orbitBy(dx, dy); return;
    }
    const k = pick(e); if (k !== hover) { hover = k; lastKey = ''; draw(); }
  });
  root.addEventListener('pointerup', (e) => {
    if (!drag) return; const was = drag; drag = null; root.releasePointerCapture(e.pointerId);
    if (!was.moved) { const k = pick(e); if (k >= 0) lookAlong(k); }
  });
  root.addEventListener('pointerleave', () => { if (hover !== -1) { hover = -1; lastKey = ''; draw(); } });
  root.addEventListener('dblclick', (e) => { e.stopPropagation(); if (pick(e) < 0) { if (driver) { driver.reset(); requestRender(); } else resetCameraAngle(); } });
  root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  const loop = () => { requestAnimationFrame(loop); place(); draw(); };
  requestAnimationFrame(loop);
}

/** Top right of the 3D view (it moves when the 2D view is shown beside it). */
function place() {
  const r3 = driver ? driver.rect() : view.rect3D(); const show = !!r3 && (driver ? true : !!M.model) && r3.width > 140 && r3.height > 140;
  root.hidden = !show; if (!show || !r3) return;
  const hr = host.getBoundingClientRect();
  const left = r3.right - hr.left - SIZE - 10, top = r3.top - hr.top + (driver ? 10 : 40);
  root.style.left = left + 'px'; root.style.top = top + 'px';
}

/** Ball positions on the gizmo (0..2 the + axes, 3..5 the − axes), farthest first. */
function balls() {
  const inv = cam().quaternion.clone().invert(); const out: { k: number; x: number; y: number; z: number }[] = [];
  AX.forEach((a, i) => {
    const v = a.d.clone().applyQuaternion(inv);
    out.push({ k: i, x: SIZE / 2 + v.x * R, y: SIZE / 2 - v.y * R, z: v.z }, { k: i + 3, x: SIZE / 2 - v.x * R, y: SIZE / 2 + v.y * R, z: -v.z });
  });
  return out.sort((a, b) => a.z - b.z);
}
function pick(e: { clientX: number; clientY: number }) {
  const r = svg.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
  let best = -1, bd = BALL + 3;
  for (const b of balls().reverse()) { const d = Math.hypot(b.x - x, b.y - y); if (d < bd) { bd = d; best = b.k; } }
  return best;
}
function draw() {
  if (!cam() || root.hidden) return;
  const key = cam().quaternion.toArray().map((v) => v.toFixed(4)).join() + hover;
  if (key === lastKey) return; lastKey = key;
  svg.innerHTML = '';
  svg.appendChild(svgEl('circle', { cx: SIZE / 2, cy: SIZE / 2, r: R + BALL + 3, class: 'ag-bg' + (hover >= 0 ? ' on' : '') }));
  for (const b of balls()) {
    const a = AX[b.k % 3]; const pos = b.k < 3;
    if (pos) svg.appendChild(svgEl('line', { x1: SIZE / 2, y1: SIZE / 2, x2: b.x, y2: b.y, stroke: a.c, 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.9 }));
    const g = svgEl('g', { class: 'ag-ball' + (hover === b.k ? ' hot' : '') });
    g.appendChild(svgEl('circle', pos ? { cx: b.x, cy: b.y, r: BALL, fill: a.c } : { cx: b.x, cy: b.y, r: BALL - 1, fill: a.c, 'fill-opacity': 0.28, stroke: a.c, 'stroke-width': 1.5 }));
    if (pos || hover === b.k) { const t = svgEl('text', { x: b.x, y: b.y + 3.6, 'text-anchor': 'middle', class: 'ag-lab' + (pos ? '' : ' neg') }); t.textContent = (pos ? '' : '−') + a.n; g.appendChild(t); }
    svg.appendChild(g);
  }
}

/** Look along an axis: from + (k 0..2) or − (3..5); a second click on the axis you look along turns to the other side. */
function lookAlong(k: number) {
  if (driver) {
    const D = driver; const from = D.getDir(); let dir = AX[k % 3].d.clone().multiplyScalar(k < 3 ? 1 : -1);
    if (from.dot(dir) > 0.999) dir.negate();
    if (Math.abs(dir.y) > 0.99) dir = new THREE.Vector3(0, Math.sign(dir.y), 0.0015).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(from, dir); const t0 = performance.now(); cancelAnimationFrame(anim);
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / 260); const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      D.setDir(from.clone().applyQuaternion(new THREE.Quaternion().slerp(q, e))); requestRender();
      if (u < 1 && driver === D) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step); return;
  }
  const t = controls.target.clone(); const off = camera.position.clone().sub(t); const dist = off.length() || 4;
  let dir = AX[k % 3].d.clone().multiplyScalar(k < 3 ? 1 : -1);
  if (off.clone().normalize().dot(dir) > 0.999) dir.negate();
  // straight up or down: a hair off the pole so the orbit controls keep a sensible "up"
  if (Math.abs(dir.y) > 0.99) dir = new THREE.Vector3(0, Math.sign(dir.y), 0.0015).normalize();
  const from = off.clone().normalize(), to = dir; const t0 = performance.now(); const dur = 260; cancelAnimationFrame(anim);
  const q = new THREE.Quaternion().setFromUnitVectors(from, to);
  const step = (now: number) => {
    const u = Math.min(1, (now - t0) / dur); const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    const d = from.clone().applyQuaternion(new THREE.Quaternion().slerp(q, e));
    camera.position.copy(t).addScaledVector(d, dist); camera.lookAt(t); controls.update(); requestRender();
    if (u < 1) anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}
function orbitBy(dx: number, dy: number) {
  if (driver) {
    const s = new THREE.Spherical().setFromVector3(driver.getDir());
    s.theta -= dx * 0.012; s.phi = THREE.MathUtils.clamp(s.phi - dy * 0.012, 0.002, Math.PI - 0.002);
    driver.setDir(new THREE.Vector3().setFromSpherical(s)); requestRender(); return;
  }
  const t = controls.target; const off = camera.position.clone().sub(t);
  const s = new THREE.Spherical().setFromVector3(off);
  s.theta -= dx * 0.012; s.phi = THREE.MathUtils.clamp(s.phi - dy * 0.012, 0.001, Math.PI - 0.001);
  off.setFromSpherical(s); camera.position.copy(t).add(off); camera.lookAt(t); controls.update(); requestRender();
}
