// 2D view navigation, shared by Texture Painting's 2D view and Material Lab's tile view: a center (in texture
// units), a zoom (powers of two) and a turn. Wheel zooms about the cursor, a drag pans, Alt + left drag turns the
// view about its center (Shift: 15° steps). Also the straight-line helpers for Shift + drag strokes.
import * as THREE from 'three';

export interface Nav2D { cx: number; cy: number; zoom: number; rot: number }
/** Pixels per texture unit. */
export function pxPerUnit(n: Nav2D, r: DOMRect) { return Math.min(r.width, r.height) * 0.9 * Math.pow(2, n.zoom); }
/** The texture point under a screen point (`z`: pixels per unit). */
export function toUV(n: Nav2D, r: DOMRect, x: number, y: number) {
  const z = pxPerUnit(n, r);
  const sx = (x - (r.left + r.width / 2)) / z, sy = -(y - (r.top + r.height / 2)) / z; const c = Math.cos(n.rot), s = Math.sin(n.rot);
  return { u: n.cx + c * sx + s * sy, v: n.cy - s * sx + c * sy, z };
}
/** Where a texture point is on the screen. */
export function fromUV(n: Nav2D, r: DOMRect, u: number, v: number) {
  const z = pxPerUnit(n, r);
  const du = u - n.cx, dv = v - n.cy; const c = Math.cos(n.rot), s = Math.sin(n.rot);
  return { x: r.left + r.width / 2 + (c * du - s * dv) * z, y: r.top + r.height / 2 - (s * du + c * dv) * z };
}
/** Point an orthographic camera (texture units, +y up) at the view, for a viewport of w × h pixels. */
export function applyCam(n: Nav2D, r: DOMRect, cam: THREE.OrthographicCamera, w = r.width, h = r.height) {
  const z = pxPerUnit(n, r);
  cam.left = -w / 2 / z; cam.right = w / 2 / z; cam.top = h / 2 / z; cam.bottom = -h / 2 / z;
  cam.position.set(n.cx, n.cy, 0); cam.rotation.set(0, 0, -n.rot); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
}
/** Wheel: zoom in or out a step about the point under the cursor (it stays put). */
export function zoomAt(n: Nav2D, r: DOMRect, x: number, y: number, deltaY: number, min = -2, max = 6) {
  const a = toUV(n, r, x, y);
  n.zoom = Math.min(max, Math.max(min, n.zoom - Math.sign(deltaY) * 0.25));
  const b = toUV(n, r, x, y); n.cx += a.u - b.u; n.cy += a.v - b.v;
}
/** Drag: move the view with the pointer by (dx, dy) screen pixels. */
export function panBy(n: Nav2D, r: DOMRect, dx: number, dy: number) {
  const z = pxPerUnit(n, r); const ux = dx / z, uy = -dy / z; const c = Math.cos(n.rot), s = Math.sin(n.rot);
  n.cx -= c * ux + s * uy; n.cy -= -s * ux + c * uy;
}
/** Alt + left drag: start turning (remember the turn and the pointer's angle about the center)… */
export function rotStart(n: Nav2D, r: DOMRect, x: number, y: number) { return { rot: n.rot, a: Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) }; }
/** …and follow the pointer round the center (Shift: 15° steps). */
export function rotMove(n: Nav2D, r: DOMRect, st: { rot: number; a: number }, x: number, y: number, steps: boolean) {
  const a = Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2));
  let rot = st.rot - (a - st.a);
  if (steps) { const k = Math.PI / 12; rot = Math.round(rot / k) * k; }
  n.rot = Math.atan2(Math.sin(rot), Math.cos(rot));
}
/** Centered, fitted and straight again. */
export function frameNav(n: Nav2D) { n.cx = 0.5; n.cy = 0.5; n.zoom = 0; n.rot = 0; }

// ---------------------------------------------------------------- straight lines (Shift + drag)
/** The line's end, in 15° steps unless `snap` is off (Ctrl). */
export function snapLine(x0: number, y0: number, x1: number, y1: number, snap: boolean): [number, number] {
  if (!snap) return [x1, y1];
  const d = Math.hypot(x1 - x0, y1 - y0); const step = Math.PI / 12; const a = Math.round(Math.atan2(y1 - y0, x1 - x0) / step) * step;
  return [x0 + Math.cos(a) * d, y0 + Math.sin(a) * d];
}
let lineSvg: SVGSVGElement | null = null;
/** The line being drawn, over everything, with its angle (screen pixels). */
export function drawLine(x0: number, y0: number, x1: number, y1: number, hide = false) {
  if (!lineSvg) { lineSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); lineSvg.setAttribute('class', 'poly-shape'); document.body.appendChild(lineSvg); }
  if (hide) { lineSvg.innerHTML = ''; return; }
  const ang = Math.round((Math.atan2(-(y1 - y0), x1 - x0) * 180) / Math.PI);
  lineSvg.innerHTML = `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" class="sline"/><circle cx="${x0}" cy="${y0}" r="3" class="sdot"/><text x="${x1 + 10}" y="${y1 - 8}" class="stxt">${(ang + 360) % 360}°</text>`;
}
