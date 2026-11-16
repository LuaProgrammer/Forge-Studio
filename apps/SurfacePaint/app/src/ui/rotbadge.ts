// Rotating things on screen (UV islands, path transform boxes, decals): the rotate cursor shown just outside a box's
// corners, and a small readout beside the pointer with the current angle while a rotation is dragged. One component
// for every place that rotates, so they look and behave the same.
import { h } from '../util';

/** The cursor over the rotate zone (just outside a corner). */
export const ROT_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M5 12a7 7 0 1 1 3 5.7" fill="none" stroke="#000" stroke-width="4"/><path d="M5 12a7 7 0 1 1 3 5.7" fill="none" stroke="#fff" stroke-width="2"/><path d="M2 9l3 4 4-3" fill="none" stroke="#fff" stroke-width="2"/></svg>')}") 12 12, crosshair`;

/** How far outside a corner (screen px) the rotate zone reaches. */
export const ROT_ZONE = 30;

let el: HTMLElement | null = null;
const fmt = (d: number) => { const r = Math.round(d * 10) / 10; return (Object.is(r, -0) ? 0 : r).toFixed(1).replace(/\.0$/, '') + '°'; };
/** Show (or move) the readout at the pointer: `deg` is the angle; `turn` (optional) how far this drag has turned it. */
export function showRotBadge(x: number, y: number, deg: number, turn?: number) {
  if (!el) { el = h('div.rot-badge', { role: 'status', 'aria-live': 'off' }); document.body.appendChild(el); }
  el.textContent = fmt(deg) + (turn !== undefined && Math.abs(turn - deg) > 1e-6 ? `  (${turn >= 0 ? '+' : ''}${fmt(turn)})` : '');
  const w = el.offsetWidth || 60, hgt = el.offsetHeight || 22;
  el.style.left = Math.min(innerWidth - w - 4, x + 18) + 'px'; el.style.top = Math.min(innerHeight - hgt - 4, y + 18) + 'px';
  el.hidden = false;
}
export function hideRotBadge() { if (el) el.hidden = true; }
/** Wrap an angle to −180…180. */
export const wrapDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Is (x, y) in the rotate zone of a box given by its four screen corners: near a corner but outside the box? */
export function inRotZone(corners: ({ x: number; y: number } | null)[], x: number, y: number, inside: boolean): boolean {
  if (inside) return false;
  return corners.some((p) => !!p && Math.hypot(p.x - x, p.y - y) < ROT_ZONE);
}
