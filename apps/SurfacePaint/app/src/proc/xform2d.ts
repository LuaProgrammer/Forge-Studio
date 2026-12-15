// Transformation 2D's editor in Material Graph's 2D view (like Designer's): the frame where the input tile lands,
// drawn over the node's result. Drag inside it to move, a corner to scale (Shift: both ways alike), a side to stretch
// one way, just outside a corner to turn (Shift: 15° steps). The settings stay the node's own (rot, sx, sy, ox, oy,
// kx, ky, mx, my), so the sliders, the buttons and the frame all edit the same thing.
import { type Nav2D, fromUV, toUV } from '../viewport/nav2d';
import { ROT_CURSOR, ROT_ZONE, showRotBadge, hideRotBadge } from '../ui/rotbadge';
import { h } from '../util';

type P = Record<string, any>;
type M2 = [number, number, number, number];   // row-major a b / c d
export interface XformHost {
  el: HTMLElement; nav: () => Nav2D;
  /** the node whose frame shows (null: none) */
  params: () => P | null;
  begin: () => void; apply: () => void;
}
/** The engine's matrix (source = M · (uv − ½) + ½ − offset): scale · skew · turn, mirrors as negative scale. */
export function xformM(p: P): M2 {
  const r = ((p.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const sx = (p.sx || 1) * (p.mx ? -1 : 1), sy = (p.sy || 1) * (p.my ? -1 : 1), kx = p.kx ?? 0, ky = p.ky ?? 0;
  // K · R
  const a = c - kx * s, b = s + kx * c, cc = ky * c - s, d = ky * s + c;
  return [sx * a, sx * b, sy * cc, sy * d];
}
const inv = (m: M2): M2 => { const det = m[0] * m[3] - m[1] * m[2] || 1e-9; return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det]; };
const mul = (m: M2, x: number, y: number) => [m[0] * x + m[1] * y, m[2] * x + m[3] * y];
/** Where the input tile's point (s, t) lands in the result. */
export function landed(p: P, s: number, t: number) {
  const mi = inv(xformM(p)); const [x, y] = mul(mi, s - 0.5 + (p.ox ?? 0), t - 0.5 + (p.oy ?? 0)); return { u: x + 0.5, v: y + 0.5 };
}
/** The quick buttons under the settings (Designer's 90cw, 180, 90ccw, mirrors, ×2, /2, reset). */
export function quickOps(p: P, op: string) {
  const norm = (a: number) => { a = ((a + 180) % 360 + 360) % 360 - 180; return Math.abs(a + 180) < 1e-6 ? 180 : a; };
  if (op === 'cw') p.rot = norm((p.rot ?? 0) - 90);
  else if (op === 'ccw') p.rot = norm((p.rot ?? 0) + 90);
  else if (op === '180') p.rot = norm((p.rot ?? 0) + 180);
  else if (op === 'mh') p.mx = !p.mx;
  else if (op === 'mv') p.my = !p.my;
  else if (op === 'x2') { p.sx = (p.sx || 1) * 2; p.sy = (p.sy || 1) * 2; }
  else if (op === 'h2') { p.sx = (p.sx || 1) / 2; p.sy = (p.sy || 1) / 2; }
  else if (op === 'reset') { Object.assign(p, { rot: 0, sx: 1, sy: 1, ox: 0, oy: 0, kx: 0, ky: 0, mx: false, my: false }); }
}

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, a: Record<string, any>) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); return e; };
const CORNERS: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
const SIDES: [number, number][] = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];

export function createXformGizmo(host: XformHost) {
  const svg = svgEl('svg', { class: 'xf-giz' }) as SVGSVGElement;
  host.el.append(svg);
  let dragging = false;
  const screen = (p: P, s: number, t: number) => { const r = host.el.getBoundingClientRect(); const q = landed(p, s, t); const o = fromUV(host.nav(), r, q.u, q.v); return { x: o.x - r.left, y: o.y - r.top }; };
  function draw() {
    const p = host.params(); svg.replaceChildren();
    if (!p) { svg.style.display = 'none'; return; }
    svg.style.display = '';
    const cs = CORNERS.map(([s, t]) => screen(p, s, t)), ss = SIDES.map(([s, t]) => screen(p, s, t)), c = screen(p, 0.5, 0.5);
    svg.append(svgEl('polygon', { class: 'xf-box', points: cs.map((q) => q.x + ',' + q.y).join(' ') }));
    // the rotate zones (invisible rings round the corners) under the handles
    cs.forEach((q, i) => { const z = svgEl('circle', { class: 'xf-rot', cx: q.x, cy: q.y, r: ROT_ZONE, 'data-h': 'r' + i }); (z as SVGElement).style.cursor = ROT_CURSOR; svg.append(z); });
    svg.append(svgEl('polygon', { class: 'xf-in', points: cs.map((q) => q.x + ',' + q.y).join(' '), 'data-h': 'm' }));
    ss.forEach((q, i) => svg.append(svgEl('rect', { class: 'xf-h side', x: q.x - 4, y: q.y - 4, width: 8, height: 8, 'data-h': 's' + i })));
    cs.forEach((q, i) => svg.append(svgEl('rect', { class: 'xf-h', x: q.x - 5, y: q.y - 5, width: 10, height: 10, 'data-h': 'c' + i })));
    svg.append(svgEl('circle', { class: 'xf-c', cx: c.x, cy: c.y, r: 6, 'data-h': 'm' }));
  }
  svg.addEventListener('pointerdown', (e) => {
    const t = (e.target as Element).closest('[data-h]') as Element | null; const p = host.params(); if (!t || !p || e.button !== 0 || e.altKey) return;
    e.preventDefault(); e.stopPropagation(); svg.setPointerCapture(e.pointerId);
    const kind = t.getAttribute('data-h')!; const p0 = { ...p }; const r = host.el.getBoundingClientRect(); const nav = host.nav();
    const uv0 = toUV(nav, r, e.clientX, e.clientY); const ctr = landed(p0, 0.5, 0.5); const cScr = fromUV(nav, r, ctr.u, ctr.v);
    const a0 = Math.atan2(e.clientY - cScr.y, e.clientX - cScr.x);
    // which way a +1° turn moves the frame on screen (the view may be turned or the frame mirrored)
    const k0 = fromUV(nav, r, landed(p0, 1, 1).u, landed(p0, 1, 1).v), k1 = (() => { const q = landed({ ...p0, rot: (p0.rot ?? 0) + 1 }, 1, 1); return fromUV(nav, r, q.u, q.v); })();
    const turnSign = Math.sign((Math.atan2(k1.y - cScr.y, k1.x - cScr.x) - Math.atan2(k0.y - cScr.y, k0.x - cScr.x) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) || 1;
    host.begin(); dragging = true;
    const M0 = xformM(p0);
    const mv = (ev: PointerEvent) => {
      const uv = toUV(nav, r, ev.clientX, ev.clientY);
      if (kind === 'm') {   // move: the point grabbed stays under the pointer
        const [dx, dy] = mul(M0, uv.u - uv0.u, uv.v - uv0.v); p.ox = +((p0.ox ?? 0) + dx).toFixed(4); p.oy = +((p0.oy ?? 0) + dy).toFixed(4);
        if (ev.ctrlKey) { p.ox = Math.round(p.ox * 16) / 16; p.oy = Math.round(p.oy * 16) / 16; }
      } else if (kind[0] === 'r') {
        let d = ((Math.atan2(ev.clientY - cScr.y, ev.clientX - cScr.x) - a0) * 180) / Math.PI * turnSign; let rot = (p0.rot ?? 0) + d;
        if (ev.shiftKey) rot = Math.round(rot / 15) * 15;
        rot = ((rot + 180) % 360 + 360) % 360 - 180; p.rot = +rot.toFixed(2);
        // keep the frame's center where it was (offset is in the input's space)
        const keep = mul(xformM(p), ctr.u - 0.5, ctr.v - 0.5); p.ox = +keep[0].toFixed(4); p.oy = +keep[1].toFixed(4);
        showRotBadge(ev.clientX, ev.clientY, p.rot);
      } else {               // corners and sides scale about the frame's center
        const g = mul(M0, uv.u - ctr.u, uv.v - ctr.v); const side = kind[0] === 's'; const i = +kind[1];
        let kx = Math.abs(g[0]) > 1e-4 ? 0.5 / Math.abs(g[0]) : 1, ky = Math.abs(g[1]) > 1e-4 ? 0.5 / Math.abs(g[1]) : 1;
        if (side) { if (i === 1 || i === 3) ky = 1; else kx = 1; }
        else if (ev.shiftKey) { const k = Math.sqrt(kx * ky); kx = ky = k; }
        const sx = Math.max(0.01, (p0.sx || 1) * kx), sy = Math.max(0.01, (p0.sy || 1) * ky);
        p.sx = +sx.toFixed(4); p.sy = +sy.toFixed(4);
        const keep = mul(xformM(p), ctr.u - 0.5, ctr.v - 0.5); p.ox = +keep[0].toFixed(4); p.oy = +keep[1].toFixed(4);
      }
      host.apply(); draw();
    };
    const up = () => { svg.removeEventListener('pointermove', mv); svg.removeEventListener('pointerup', up); svg.removeEventListener('pointercancel', up); dragging = false; hideRotBadge(); };
    svg.addEventListener('pointermove', mv); svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  });
  return { draw, get dragging() { return dragging; }, el: svg };
}
/** The quick-button row for the node's Properties. */
export function quickRow(run: (op: string) => void) {
  const b = (op: string, label: string, title: string) => h('button.btn.small.ghost', { type: 'button', text: label, title, onclick: () => run(op) });
  return h('div.xf-quick', {},
    h('div.row', {}, b('cw', '90° cw', 'Turn a quarter clockwise'), b('180', '180°', 'Turn half round'), b('ccw', '90° ccw', 'Turn a quarter counterclockwise')),
    h('div.row', {}, b('mh', 'Mirror H', 'Mirror left to right'), b('mv', 'Mirror V', 'Mirror top to bottom'), b('x2', '×2', 'Twice as many (half the size)'), b('h2', '/2', 'Half as many (twice the size)'), b('reset', 'Reset', 'Back to no change')));
}
