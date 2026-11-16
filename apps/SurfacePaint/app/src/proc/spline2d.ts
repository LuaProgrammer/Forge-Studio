// Editing spline nodes in Material Graph's 2D view (like Designer's): the selected Poly Quadratic / Cubic / Drawn
// node's points over its result. Drag a point (Ctrl: snap to a 1/32 grid), click the curve to add one there, double-
// click empty space to add one at the end, right-click (or Alt+click) a point to remove it; Cubic points have handles
// (Alt breaks the pair). Draw (the button, or D) sketches freehand: a Poly Quadratic is replaced by the stroke, a
// Drawn node gets another one. Also the point list for Properties (Designer's p# Properties).
import { type Nav2D, fromUV, toUV } from '../viewport/nav2d';
import { h } from '../util';
import { slider } from '../ui/widgets';
import { flatten } from './splines';
import { ownSplines, DEF_QUAD, DEF_CUBIC } from './splinenodes';
import type { GNode } from './graph';

export const EDITABLE = new Set(['splquad', 'splcubic', 'spldraw']);
export interface SplineHost { el: HTMLElement; nav: () => Nav2D; node: () => GNode | null; begin: () => void; apply: () => void; props?: () => void }
const NS = 'http://www.w3.org/2000/svg';
const S = (tag: string, a: Record<string, any> = {}) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); return e; };
const ptsOf = (n: GNode) => { if (!n.p.pts) n.p.pts = JSON.parse(JSON.stringify(n.type === 'splcubic' ? DEF_CUBIC : DEF_QUAD)); return n.p.pts as any[]; };
/** Douglas–Peucker on uv points. */
function simplify(pts: { x: number; y: number }[], tol: number) {
  if (pts.length < 3) return pts; const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st: [number, number][] = [[0, pts.length - 1]];
  while (st.length) { const [a, b] = st.pop()!; let md = 0, mi = -1; const A = pts[a], B = pts[b]; const L = Math.hypot(B.x - A.x, B.y - A.y) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((B.x - A.x) * (A.y - pts[i].y) - (A.x - pts[i].x) * (B.y - A.y)) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); } }
  return pts.filter((_, i) => keep[i]);
}

export function createSplineEditor(host: SplineHost) {
  const svg = S('svg', { class: 'spl-ed' }) as SVGSVGElement;
  const bar = h('div.spl-bar', {}) as HTMLElement;
  const drawBtn = h('button.btn.small', { type: 'button', text: '✎ Draw', title: 'Draw a spline freehand (D)' }) as HTMLButtonElement;
  const hint = h('span.spl-hint', { text: '' });
  bar.append(drawBtn, hint); host.el.append(svg, bar);
  bar.addEventListener('pointerdown', (e) => e.stopPropagation());   // the 2D view's own drag (pan) would take the press
  let drawMode = false;
  drawBtn.addEventListener('click', () => { drawMode = !drawMode; draw(); });
  const scr = (u: number, v: number) => { const r = host.el.getBoundingClientRect(); const o = fromUV(host.nav(), r, u, v); return { x: o.x - r.left, y: o.y - r.top }; };
  const uvAt = (e: { clientX: number; clientY: number }) => { const q = toUV(host.nav(), host.el.getBoundingClientRect(), e.clientX, e.clientY); return { x: q.u, y: q.v }; };
  function draw() {
    const n = host.node(); svg.replaceChildren();
    const on = !!n; svg.style.display = bar.style.display = on ? '' : 'none'; if (!n) return;
    drawBtn.classList.toggle('on', drawMode); svg.classList.toggle('drawing', drawMode);
    hint.textContent = drawMode ? 'Drag to draw, here or on the 3D preview · D or the button to stop' : n.type === 'spldraw' ? 'Draw to add strokes' : 'Drag points · click the curve to add · right-click to remove · double-click to add at the end';
    // the background catches drawing (only while drawing) and double-clicks
    svg.append(S('rect', { class: 'spl-bg', x: 0, y: 0, width: '100%', height: '100%' }));
    for (const sp of ownSplines(n.type, n.p)) {
      const f = flatten(sp, 20); const pts = Array.from(f.x, (x, i) => scr(x, f.y[i]));
      svg.append(S('polyline', { class: 'spl-hit', points: pts.map((q) => q.x + ',' + q.y).join(' '), 'data-c': 1 }), S('polyline', { class: 'spl-curve', points: pts.map((q) => q.x + ',' + q.y).join(' ') }));
    }
    if (n.type === 'splquad') {
      const P = ptsOf(n); const sp = P.map((q) => scr(q.x, q.y));
      svg.append(S(n.p.closed ? 'polygon' : 'polyline', { class: 'spl-ctrl', points: sp.map((q) => q.x + ',' + q.y).join(' ') }));
      sp.forEach((q, i) => { svg.append(S('circle', { class: 'spl-pt', cx: q.x, cy: q.y, r: 6, 'data-i': i })); const t = S('text', { class: 'spl-lab', x: q.x + 9, y: q.y - 8 }); t.textContent = 'p' + (i + 1); svg.append(t); });
    } else if (n.type === 'splcubic') {
      const P = ptsOf(n);
      P.forEach((q, i) => {
        const a = scr(q.x, q.y); const ii = scr(q.x + (q.ix ?? 0), q.y + (q.iy ?? 0)), oo = scr(q.x + (q.ox ?? 0), q.y + (q.oy ?? 0));
        svg.append(S('line', { class: 'spl-hl', x1: ii.x, y1: ii.y, x2: oo.x, y2: oo.y }), S('circle', { class: 'spl-hd', cx: ii.x, cy: ii.y, r: 4, 'data-h': i + ':i' }), S('circle', { class: 'spl-hd', cx: oo.x, cy: oo.y, r: 4, 'data-h': i + ':o' }),
          S('circle', { class: 'spl-pt', cx: a.x, cy: a.y, r: 6, 'data-i': i }));
      });
    }
  }
  const snap = (q: { x: number; y: number }, e: { ctrlKey: boolean }) => (e.ctrlKey ? { x: Math.round(q.x * 32) / 32, y: Math.round(q.y * 32) / 32 } : q);
  function drag(e: PointerEvent, move: (q: { x: number; y: number }, ev: PointerEvent) => void, end?: () => void) {
    svg.setPointerCapture(e.pointerId); host.begin(); let moved = false;
    const mv = (ev: PointerEvent) => { moved = true; move(uvAt(ev), ev); host.apply(); draw(); };
    const up = () => { svg.removeEventListener('pointermove', mv); svg.removeEventListener('pointerup', up); svg.removeEventListener('pointercancel', up); end?.(); if (moved) host.props?.(); };
    svg.addEventListener('pointermove', mv); svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  }
  svg.addEventListener('contextmenu', (e) => { if ((e.target as Element).closest('[data-i]')) e.preventDefault(); });
  svg.addEventListener('pointerdown', (e) => {
    const n = host.node(); if (!n) return; const tg = e.target as Element;
    if (drawMode && e.button === 0 && !e.altKey) {   // freehand
      e.preventDefault(); e.stopPropagation(); const line: { x: number; y: number }[] = [uvAt(e)];
      const path = S('polyline', { class: 'spl-ink', points: '' }); svg.append(path);
      svg.setPointerCapture(e.pointerId);
      const mv = (ev: PointerEvent) => { line.push(uvAt(ev)); path.setAttribute('points', line.map((q) => { const s = scr(q.x, q.y); return s.x + ',' + s.y; }).join(' ')); };
      const up = () => { svg.removeEventListener('pointermove', mv); svg.removeEventListener('pointerup', up);
        if (!strokeInto(n, [line], host.begin)) { draw(); return; }
        host.apply(); draw(); host.props?.(); };
      svg.addEventListener('pointermove', mv); svg.addEventListener('pointerup', up); return;
    }
    const pi = tg.getAttribute('data-i'), hd = tg.getAttribute('data-h');
    if (pi != null) {
      e.preventDefault(); e.stopPropagation(); const P = ptsOf(n); const i = +pi;
      if (e.button === 2 || e.altKey) { if (P.length > 2) { host.begin(); P.splice(i, 1); host.apply(); draw(); host.props?.(); } return; }
      if (e.button !== 0) return;
      drag(e, (q, ev) => { const s = snap(q, ev); P[i].x = +s.x.toFixed(4); P[i].y = +s.y.toFixed(4); });
      return;
    }
    if (hd != null && e.button === 0) {
      e.preventDefault(); e.stopPropagation(); const [is, w] = hd.split(':'); const P = ptsOf(n); const q0 = P[+is];
      if (e.altKey) q0.brk = true;
      drag(e, (q) => { const dx = q.x - q0.x, dy = q.y - q0.y; if (w === 'i') { q0.ix = +dx.toFixed(4); q0.iy = +dy.toFixed(4); if (!q0.brk) { const L = Math.hypot(q0.ox ?? 0, q0.oy ?? 0), l = Math.hypot(dx, dy) || 1; q0.ox = +(-dx / l * L).toFixed(4); q0.oy = +(-dy / l * L).toFixed(4); } }
        else { q0.ox = +dx.toFixed(4); q0.oy = +dy.toFixed(4); if (!q0.brk) { const L = Math.hypot(q0.ix ?? 0, q0.iy ?? 0), l = Math.hypot(dx, dy) || 1; q0.ix = +(-dx / l * L).toFixed(4); q0.iy = +(-dy / l * L).toFixed(4); } } });
      return;
    }
    if (tg.getAttribute('data-c') != null && e.button === 0 && n.type !== 'spldraw') {   // a click on the curve adds a point there
      e.preventDefault(); e.stopPropagation(); const q = uvAt(e); const P = ptsOf(n); host.begin();
      let at = P.length; let best = Infinity;
      const N = P.length; const segs = n.p.closed ? N : N - 1;
      if (n.type === 'splquad') for (let k = 0; k < segs; k++) { const a = P[k], b = P[(k + 1) % N]; const d = segDist(q, a, b); if (d < best) { best = d; at = k + 1; } }
      else { const f = flatten(ownSplines('splcubic', { ...n.p, flip: false })[0], 20); let bk = 0, bd = Infinity; for (let k = 0; k < f.x.length; k++) { const d = Math.hypot(f.x[k] - q.x, f.y[k] - q.y); if (d < bd) { bd = d; bk = k; } } at = Math.min(N, Math.floor(bk / 20) + 1); }
      P.splice(at, 0, n.type === 'splquad' ? { x: +q.x.toFixed(4), y: +q.y.toFixed(4), h: P[at - 1]?.h ?? 1, s: 1, t: P[at - 1]?.t ?? 0.05 } : { x: +q.x.toFixed(4), y: +q.y.toFixed(4), h: 1, t: 0.05 });
      host.apply(); draw(); host.props?.();
      const i = at; drag(e, (qq, ev) => { const s = snap(qq, ev); P[i].x = +s.x.toFixed(4); P[i].y = +s.y.toFixed(4); });
    }
  });
  svg.addEventListener('dblclick', (e) => {
    const n = host.node(); if (!n || drawMode || n.type === 'spldraw' || (e.target as Element).closest('[data-i],[data-h]')) return;
    const q = uvAt(e); const P = ptsOf(n); host.begin(); P.push(n.type === 'splquad' ? { x: +q.x.toFixed(4), y: +q.y.toFixed(4), h: 1, s: 1, t: 0.05 } : { x: +q.x.toFixed(4), y: +q.y.toFixed(4), h: 1, t: 0.05 }); host.apply(); draw(); host.props?.();
  });
  window.addEventListener('keydown', (e) => {
    if (!host.node() || (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable]')) return;
    if ((e.key === 'd' || e.key === 'D') && !e.ctrlKey && !e.metaKey && document.querySelector('.ml-2d:hover')) { drawMode = !drawMode; draw(); e.preventDefault(); e.stopPropagation(); }
    if (e.key === 'Escape' && drawMode) { drawMode = false; draw(); }
  }, true);
  return { draw, get drawMode() { return drawMode; } };
}
function segDist(q: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x, dy = b.y - a.y; const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1e-9)));
  return Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
}

/** Designer's p# Properties: each point's position, height, smoothness (Poly Quadratic) and thickness. */
export function pointsEditor(n: GNode, begin: () => void, apply: () => void, redraw: () => void): HTMLElement {
  const box = h('div.spl-pts');
  const P = ptsOf(n);
  P.forEach((q, i) => {
    const del = h('button.ib.spl-del', { type: 'button', title: 'Remove p' + (i + 1), text: '✕', onclick: () => { if (P.length <= 2) return; begin(); P.splice(i, 1); apply(); redraw(); } });
    const row = h('div.spl-prow', {}, h('div.spl-ph', {}, h('b', { text: 'p' + (i + 1) }), del));
    const sl = (label: string, k: string, def: number, min: number, max: number) => slider({ label, min, max, step: 0.001, get: () => q[k] ?? def, set: (v) => { q[k] = v; apply(); }, onStart: begin, onEnd: redraw, def, compact: true });
    row.append(sl('X', 'x', 0.5, 0, 1), sl('Y', 'y', 0.5, 0, 1), sl('Height', 'h', 1, 0, 1));
    if (n.type === 'splquad') row.append(sl('Smoothness', 's', 1, 0, 1));
    row.append(sl('Thickness', 't', 0.05, 0, 0.5));
    box.append(row);
  });
  box.append(h('div.row', {}, h('button.btn.small.ghost', { type: 'button', text: '+ Add point', onclick: () => { begin(); const l = P[P.length - 1]; P.push({ ...l, x: Math.min(0.95, l.x + 0.08) }); apply(); redraw(); } })));
  return box;
}

/** Freehand strokes (tile coordinates) into a spline node: a Drawn node gets each as a spline, a Poly Quadratic / Cubic
 *  takes the longest as its points. Used by the 2D view and the 3D preview. False when nothing was long enough. */
export function strokeInto(n: GNode, lines: { x: number; y: number }[][], begin: () => void): boolean {
  const done = lines.map((l) => simplify(l, n.p.tol ?? 0.004)).filter((l) => l.length > 1); if (!done.length) return false;
  begin(); const r = (q: { x: number; y: number }) => ({ x: +q.x.toFixed(4), y: +q.y.toFixed(4) });
  if (n.type === 'spldraw') n.p.strokes = [...(n.p.strokes || []), ...done.map((l) => l.map(r))];
  else { const best = done.reduce((a, b) => (b.length > a.length ? b : a)); n.p.pts = best.map((q) => (n.type === 'splquad' ? { ...r(q), h: 1, s: 1, t: 0.05 } : { ...r(q), h: 1, t: 0.05 })); }
  return true;
}
