// The View Selector (SurfacePaint's axis gizmo, after Blender's): the model's three axes as colored balls in the
// corner of the 3D view, turning with it. Click a ball to look along that axis (again: from the other side), drag it to
// turn the model, double-click its middle for the starting three-quarter view. Here the camera stays put and the model
// turns, so a ball shows where the model's axis points.
import * as THREE from 'three';
import { h } from '../dom';

const SIZE = 96, R = 34, BALL = 9;
const AX = [
  { n: 'X', d: new THREE.Vector3(1, 0, 0), c: '#e65d5d' },
  { n: 'Y', d: new THREE.Vector3(0, 1, 0), c: '#67c768' },
  { n: 'Z', d: new THREE.Vector3(0, 0, 1), c: '#5b9bf0' },
];
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, a: Record<string, string | number>) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); return e; };

/** Yaw / pitch that turn the model's axis k (0…2 +X +Y +Z, 3…5 the minus ones) toward the camera. */
export function facing(k: number): { yaw: number; pitch: number; roll: number } {
  return [{ yaw: -90, pitch: 0 }, { yaw: 0, pitch: -90 }, { yaw: 0, pitch: 0 }, { yaw: 90, pitch: 0 }, { yaw: 0, pitch: 90 }, { yaw: 180, pitch: 0 }].map((x) => ({ ...x, roll: 0 }))[k];
}

export interface ViewSelectorHost {
  /** The model's turn (the turntable's quaternion). */
  quat: () => THREE.Quaternion;
  /** Turn to a view, eased (`final`: the end of it). */
  turnTo: (v: { yaw: number; pitch: number; roll: number }, final: boolean) => void;
  current: () => { yaw: number; pitch: number; roll: number };
  orbit: (dx: number, dy: number, final: boolean) => void;
  reset: () => void;
}

export function viewSelector(host: ViewSelectorHost) {
  const svg = document.createElementNS(NS, 'svg') as SVGSVGElement;
  svg.setAttribute('width', String(SIZE)); svg.setAttribute('height', String(SIZE)); svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
  const root = h('div', { class: 'axisgizmo m3-axes', role: 'group', title: 'View selector: click an axis to look along it (again: from the other side) · drag to turn the model · double-click the middle: starting view' });
  root.append(svg);
  let hover = -1, lastKey = '', anim = 0;
  const balls = () => {
    const q = host.quat(), out: { k: number; x: number; y: number; z: number }[] = [];
    AX.forEach((a, i) => {
      const v = a.d.clone().applyQuaternion(q);
      out.push({ k: i, x: SIZE / 2 + v.x * R, y: SIZE / 2 - v.y * R, z: v.z }, { k: i + 3, x: SIZE / 2 - v.x * R, y: SIZE / 2 + v.y * R, z: -v.z });
    });
    return out.sort((a, b) => a.z - b.z);
  };
  const pick = (e: { clientX: number; clientY: number }) => {
    const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = -1, bd = BALL + 3;
    for (const b of balls().reverse()) { const d = Math.hypot(b.x - x, b.y - y); if (d < bd) { bd = d; best = b.k; } }
    return best;
  };
  const draw = () => {
    const key = host.quat().toArray().map((v) => v.toFixed(4)).join() + hover;
    if (key === lastKey) return; lastKey = key;
    svg.replaceChildren();
    svg.appendChild(svgEl('circle', { cx: SIZE / 2, cy: SIZE / 2, r: R + BALL + 3, class: 'ag-bg' + (hover >= 0 ? ' on' : '') }));
    for (const b of balls()) {
      const a = AX[b.k % 3], pos = b.k < 3;
      if (pos) svg.appendChild(svgEl('line', { x1: SIZE / 2, y1: SIZE / 2, x2: b.x, y2: b.y, stroke: a.c, 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.9 }));
      const g = svgEl('g', { class: 'ag-ball' + (hover === b.k ? ' hot' : '') });
      g.appendChild(svgEl('circle', pos ? { cx: b.x, cy: b.y, r: BALL, fill: a.c } : { cx: b.x, cy: b.y, r: BALL - 1, fill: a.c, 'fill-opacity': 0.28, stroke: a.c, 'stroke-width': 1.5 }));
      if (pos || hover === b.k) { const t = svgEl('text', { x: b.x, y: b.y + 3.6, 'text-anchor': 'middle', class: 'ag-lab' + (pos ? '' : ' neg') }); t.textContent = (pos ? '' : '−') + a.n; g.appendChild(t); }
      svg.appendChild(g);
    }
  };
  /** Ease from the current turn to `to` (the shortest way round for each angle). */
  const glide = (to: { yaw: number; pitch: number; roll: number }) => {
    const from = host.current(), t0 = performance.now();
    const near = (a: number, b: number) => a + ((((b - a) % 360) + 540) % 360) - 180;
    const end = { yaw: near(from.yaw, to.yaw), pitch: to.pitch, roll: near(from.roll, to.roll) };
    cancelAnimationFrame(anim);
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / 260), e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      const v = { yaw: from.yaw + (end.yaw - from.yaw) * e, pitch: from.pitch + (end.pitch - from.pitch) * e, roll: from.roll + (end.roll - from.roll) * e };
      const wrap = (a: number) => Math.round(((((a + 180) % 360) + 360) % 360 - 180) * 10) / 10;
      host.turnTo({ yaw: wrap(v.yaw), pitch: Math.round(v.pitch * 10) / 10, roll: wrap(v.roll) }, u >= 1);
      if (u < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };
  const lookAlong = (k: number) => {
    // Already looking along it: the other side.
    const v = AX[k % 3].d.clone().multiplyScalar(k < 3 ? 1 : -1).applyQuaternion(host.quat());
    glide(facing(v.z > 0.999 ? (k + 3) % 6 : k));
  };
  let drag: { x: number; y: number; moved: boolean } | null = null;
  root.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); root.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, moved: false }; });
  root.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true; drag.x = e.clientX; drag.y = e.clientY; host.orbit(dx, dy, false); return;
    }
    const k = pick(e); if (k !== hover) { hover = k; lastKey = ''; draw(); }
  });
  root.addEventListener('pointerup', (e) => {
    if (!drag) return; const was = drag; drag = null; root.releasePointerCapture(e.pointerId);
    if (was.moved) host.orbit(0, 0, true);
    else { const k = pick(e); if (k >= 0) lookAlong(k); }
  });
  root.addEventListener('pointerleave', () => { if (hover !== -1) { hover = -1; lastKey = ''; draw(); } });
  root.addEventListener('dblclick', (e) => { e.stopPropagation(); if (pick(e) < 0) host.reset(); });
  root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  draw();
  return { el: root, draw, dispose: () => cancelAnimationFrame(anim) };
}
