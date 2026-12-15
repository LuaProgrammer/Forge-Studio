// The easing curve: presets, a graph you can shape, and its numbers. A plain easing has two handles; double-click the
// curve to add a point and it becomes an easing graph with as many points as you like (core/easing.ts). Bounce, spring and
// elastic are graphs made from two settings. Curves can be saved to the library and are listed under the presets.
import { EASES, EASE_NAMES, cloneEase, cubicEase, easeName, graphEase, isGraph, toGraph, type EaseGraph, type EasePoint } from '../../core/easing';
import { $$, clamp, cx, fmtNum, h } from '../../core/util';
import { addItem, libraries, loadLibraries, onLibraries, removeItem, writable } from '../../io/library';
import { Prefs } from '../../state/prefs';
import { promptBox } from '../components/dialog';
import { Menu } from '../components/menu';
import { numInput } from '../components/number-input';
import { toast } from '../components/toast';
import { cssVar } from '../theme';
import { drawKey } from '../timeline/key-look';

/** A small picture of an easing. */
export function easePicture(e, w = 30, hh = 22) {
  const X = (v: number) => (3 + v * (w - 6)).toFixed(2);
  if (e === 'hold') return `<svg viewBox="0 0 ${w} ${hh}"><path d="M${X(0)} ${hh - 5}H${X(1)}V5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
  let lo = 0, hi = 1; const ys: number[] = [];
  for (let i = 0; i <= 48; i++) { const v = cubicEase(e, i / 48); ys.push(v); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const Y = (v: number) => (hh - 4 - ((v - lo) / (hi - lo)) * (hh - 8)).toFixed(2);
  return `<svg viewBox="0 0 ${w} ${hh}"><path d="${ys.map((v, i) => `${i ? 'L' : 'M'}${X(i / 48)} ${Y(v)}`).join('')}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}
/** Add a point on the curve at x, without changing its shape. */
export function splitGraph(g: EaseGraph, x: number): number {
  const p = g.p; let i = 0; while (i < p.length - 2 && p[i + 1][0] <= x) i++;
  const a = p[i], b = p[i + 1]; let lo = 0, hi = 1;
  const X = (t: number) => { const u = 1 - t; return u * u * u * a[0] + 3 * u * u * t * a[4] + 3 * u * t * t * b[2] + t * t * t * b[0]; };
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (X(m) < x) lo = m; else hi = m; }
  const t = (lo + hi) / 2, mix = (u: number[], v: number[]) => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
  const A = [a[0], a[1]], B = [a[4], a[5]], C = [b[2], b[3]], D = [b[0], b[1]], ab = mix(A, B), bc = mix(B, C), cd = mix(C, D), abc = mix(ab, bc), bcd = mix(bc, cd), q = mix(abc, bcd);
  a[4] = ab[0]; a[5] = ab[1]; b[2] = cd[0]; b[3] = cd[1];
  p.splice(i + 1, 0, [q[0], q[1], abc[0], abc[1], bcd[0], bcd[1]]);
  delete g.g;
  return i + 1;
}
/** Every easing saved in a library, yours first. */
export const savedCurves = () => libraries().filter((l) => !l.builtin).flatMap((l) => l.items.filter((it) => it.kind === 'ease').map((it) => ({ lib: l.id, it })));

type Hit = { kind: 'cb'; i: number } | { kind: 'pt' | 'in' | 'out'; i: number };
const GEN = { bounce: ['Bounces', 'Height'], spring: ['Swings', 'Size'], elastic: ['Swings', 'Size'] };

export function CurveEditor(o: { get: () => any; set: (e: any, final: boolean) => void; h?: number; preview?: boolean; info?: () => string }) {
  const el = h('div', { class: 'curvewrap' }), cur = () => o.get();
  const presets = h('div', { class: 'presets' });
  for (const k in EASES) { const b = h('div', { class: 'pset', title: EASE_NAMES[k], 'data-k': k, html: easePicture(EASES[k]) + `<span>${EASE_NAMES[k]}</span>` }); b.onclick = () => { o.set(cloneEase(EASES[k]), true); refresh(); }; presets.append(b); }
  const mine = h('div', { class: 'presets mine' });
  const box = h('div', { class: 'curvebox', style: `height:${o.h || 170}px`, title: 'Drag the handles. Double-click the curve to add a point, double-click a point to remove it. Shift keeps a handle flat, Alt moves it alone.' }), cv = h('canvas'); box.append(cv);
  const vals = h('div', { class: 'cbvals', title: 'cubic-bezier(x1, y1, x2, y2)' });
  const inps = [0, 1, 2, 3].map(i => numInput({ value: 0, step: 0.01, width: 48, onChange: v => { const e = cur(); if (!e || isGraph(e)) return; const n = e === 'hold' ? [0.33, 0, 0.67, 1] : e.slice(); n[i] = i % 2 === 0 ? clamp(v, 0, 1) : clamp(v, -1, 2); o.set(n, true); refresh(); } }));
  vals.append(...inps);
  // Bounce, spring and elastic: how many and how strong.
  const gen = (i: 1 | 2, final: boolean) => (v: number) => { const e = cur(); if (!isGraph(e) || !e.g) return; const g = [...e.g] as [string, number, number]; g[i] = i === 1 ? v : v / 100; o.set(graphEase(...g), final); refresh(); };
  const many = numInput({ value: 3, min: 1, max: 12, int: true, dec: 0, width: 46, live: gen(1, false), onChange: gen(1, true) }), much = numInput({ value: 35, min: 2, max: 95, int: true, dec: 0, width: 46, live: gen(2, false), onChange: gen(2, true) });
  const l1 = h('span', { class: 'unit' }), l2 = h('span', { class: 'unit' }), gens = h('div', { class: 'easegen' }, l1, many, l2, much, h('span', { class: 'unit' }, '%'));
  const flip = h('button', { class: 'btn sm', title: 'Turn the curve around: an ease-in becomes an ease-out' }, 'Reverse');
  flip.onclick = () => { const e = cur(); if (!e || e === 'hold') return; o.set(isGraph(e) ? { p: [...e.p].reverse().map(([x, y, ix, iy, ox, oy]) => [1 - x, 1 - y, 1 - ox, 1 - oy, 1 - ix, 1 - iy]) } : [1 - e[2], 1 - e[3], 1 - e[0], 1 - e[1]], true); refresh(); };
  const keep = h('button', { class: 'btn sm', title: 'Save this curve to your library; it is then listed here too' }, 'Save curve…');
  keep.onclick = async () => { const e = cur(); if (!e) return toast('Select a keyframe first'); const name = await promptBox('Save easing curve', 'Name', isGraph(e) ? 'My curve' : 'My easing', { spell: true }); if (!name) return; addItem(Prefs.library || 'my', { name, kind: 'ease', ease: cloneEase(e) }); toast(`Curve saved to ${writable(Prefs.library || 'my').name}`); };
  const tools = h('div', { class: 'easetools' }, flip, keep);
  const prev = o.preview ? h('div', { class: 'easeprev' }, h('div', { class: 'pdot' })) : null;
  const info = h('div', { class: 'unit', style: 'line-height:1.4' });
  el.append(presets, mine, box, vals, gens, tools); if (prev) el.append(prev); el.append(info);

  const fillMine = () => {
    mine.replaceChildren(...savedCurves().map(({ lib, it }) => {
      const b = h('div', { class: 'pset', title: `${it.name} · right-click to delete`, html: easePicture(it.ease) }); b.append(h('span', null, it.name));
      b.onclick = () => { o.set(cloneEase(it.ease), true); refresh(); };
      b.oncontextmenu = (e) => Menu.context([{ header: it.name }, { label: 'Delete from the library', run: () => removeItem(lib, it.id) }], e);
      return b;
    }));
    mine.hidden = !mine.childElementCount;
  };
  onLibraries(() => { if (el.isConnected) fillMine(); }); void loadLibraries(); fillMine();

  let drag: Hit | null = null, range: [number, number] = [-0.33, 1.33];
  const fitRange = () => { const e = cur(); let lo = 0, hi = 1; if (isGraph(e)) for (const p of e.p) { lo = Math.min(lo, p[1], p[3], p[5]); hi = Math.max(hi, p[1], p[3], p[5]); } else if (e && e !== 'hold') { lo = Math.min(lo, e[1], e[3]); hi = Math.max(hi, e[1], e[3]); } range = [Math.min(-0.2, lo - 0.1), Math.max(1.2, hi + 0.1)]; };
  const geo = () => { const W = box.clientWidth, H = box.clientHeight, pad = 14, [lo, hi] = range; return { W, H, X: v => pad + v * (W - 2 * pad), Y: v => H - 8 - ((v - lo) / (hi - lo)) * (H - 16), iX: x => (x - pad) / (W - 2 * pad), iY: y => lo + ((H - 8 - y) / (H - 16)) * (hi - lo) }; };
  function draw() {
    const e = cur(), d = devicePixelRatio || 1, W = box.clientWidth, H = box.clientHeight; if (!W) return;
    if (!drag) fitRange();
    cv.width = W * d; cv.height = H * d; const x = cx(cv); x.setTransform(d, 0, 0, d, 0, 0);
    const g = geo(), line = cssVar('line'), dim = cssVar('dim'), text = cssVar('text');
    x.strokeStyle = line; x.lineWidth = 1; x.strokeRect(g.X(0), g.Y(1), g.X(1) - g.X(0), g.Y(0) - g.Y(1));
    x.setLineDash([2, 3]); x.beginPath(); for (const v of [0.25, 0.5, 0.75]) { x.moveTo(g.X(v), g.Y(0)); x.lineTo(g.X(v), g.Y(1)); x.moveTo(g.X(0), g.Y(v)); x.lineTo(g.X(1), g.Y(v)); } x.stroke(); x.setLineDash([]);
    x.fillStyle = dim; x.font = '10px system-ui'; x.fillText('time →', g.X(1) - 34, g.Y(0) + 12); x.save(); x.translate(g.X(0) - 4, g.Y(0.5) + 18); x.rotate(-Math.PI / 2); x.fillText('value →', 0, 0); x.restore();
    if (!e) { x.fillStyle = dim; x.textAlign = 'center'; x.fillText('Select a keyframe', W / 2, H / 2); x.textAlign = 'left'; return; }
    if (e === 'hold') { x.strokeStyle = text; x.lineWidth = 2; x.beginPath(); x.moveTo(g.X(0), g.Y(0)); x.lineTo(g.X(1), g.Y(0)); x.lineTo(g.X(1), g.Y(1)); x.stroke(); return; }
    const dot = (px, py, r = 3) => { x.fillStyle = text; x.beginPath(); x.arc(g.X(px), g.Y(py), r, 0, 7); x.fill(); };
    if (isGraph(e)) {
      const p = e.p, n = p.length;
      x.strokeStyle = dim; x.lineWidth = 1; x.beginPath();
      p.forEach((q, i) => { if (i) { x.moveTo(g.X(q[0]), g.Y(q[1])); x.lineTo(g.X(q[2]), g.Y(q[3])); } if (i < n - 1) { x.moveTo(g.X(q[0]), g.Y(q[1])); x.lineTo(g.X(q[4]), g.Y(q[5])); } }); x.stroke();
      x.strokeStyle = text; x.lineWidth = 2; x.beginPath(); x.moveTo(g.X(p[0][0]), g.Y(p[0][1]));
      for (let i = 1; i < n; i++) x.bezierCurveTo(g.X(p[i - 1][4]), g.Y(p[i - 1][5]), g.X(p[i][2]), g.Y(p[i][3]), g.X(p[i][0]), g.Y(p[i][1])); x.stroke();
      p.forEach((q, i) => { if (i) dot(q[2], q[3], 2.5); if (i < n - 1) dot(q[4], q[5], 2.5); });
      p.forEach((q, i) => drawKey(x, g.X(q[0]), g.Y(q[1]), i === 0 || i === n - 1 ? 4 : 6, 'ease', drag?.kind === 'pt' && drag.i === i));
      return;
    }
    const [a, b, c, dd] = e;
    x.strokeStyle = dim; x.lineWidth = 1; x.beginPath(); x.moveTo(g.X(0), g.Y(0)); x.lineTo(g.X(a), g.Y(b)); x.moveTo(g.X(1), g.Y(1)); x.lineTo(g.X(c), g.Y(dd)); x.stroke();
    x.strokeStyle = text; x.lineWidth = 2; x.beginPath(); x.moveTo(g.X(0), g.Y(0)); x.bezierCurveTo(g.X(a), g.Y(b), g.X(c), g.Y(dd), g.X(1), g.Y(1)); x.stroke();
    // The handles look like the keyframes (the one being dragged takes the selected color).
    [[a, b], [c, dd]].forEach(([px, py], i) => drawKey(x, g.X(px), g.Y(py), 7, 'ease', drag?.kind === 'cb' && drag.i === i));
    dot(0, 0); dot(1, 1);
  }
  const at = (ev) => { const r = box.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  /** The handle or point under the pointer. Points win over handles lying on them. */
  const hit = (mx, my, reach = 12): Hit | null => {
    const e = cur(), g = geo(); if (!e) return null;
    let best: Hit | null = null, bd = reach; const tryAt = (px, py, h2: Hit, bias = 0) => { const d = Math.hypot(g.X(px) - mx, g.Y(py) - my) + bias; if (d < bd) { bd = d; best = h2; } };
    if (isGraph(e)) e.p.forEach((q, i) => { const n = e.p.length; if (i && i < n - 1) tryAt(q[0], q[1], { kind: 'pt', i }); if (i) tryAt(q[2], q[3], { kind: 'in', i }, 1); if (i < n - 1) tryAt(q[4], q[5], { kind: 'out', i }, 1); });
    else (e === 'hold' ? [[0.33, 0], [0.67, 1]] : [[e[0], e[1]], [e[2], e[3]]]).forEach((p, i) => tryAt(p[0], p[1], { kind: 'cb', i }));
    return best;
  };
  box.addEventListener('pointerdown', ev => {
    const e = cur(); if (!e || ev.button !== 0) return; const [mx, my] = at(ev), g = geo();
    let got = hit(mx, my, 14);
    if (!got && !isGraph(e)) got = { kind: 'cb', i: Math.hypot(mx - g.X(0), my - g.Y(0)) < Math.hypot(mx - g.X(1), my - g.Y(1)) ? 0 : 1 };
    if (!got) return;
    // A press may be the start of a double-click: nothing moves until the pointer does.
    drag = got; box.setPointerCapture(ev.pointerId); start = [ev.clientX, ev.clientY]; moved = false; draw();
  });
  let start = [0, 0], moved = false;
  box.addEventListener('pointermove', ev => {
    if (!drag) { const [mx, my] = at(ev); box.style.cursor = cur() && hit(mx, my) ? 'grab' : 'default'; return; }
    if (!moved && Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 3) return; moved = true;
    const [mx, my] = at(ev), g = geo(), r2 = v => Math.round(v * 1000) / 1000, px = r2(clamp(g.iX(mx), 0, 1)), e = cur(); let py = r2(clamp(g.iY(my), -3, 4));
    if (drag.kind === 'cb') {
      py = clamp(py, -1, 2); if (ev.shiftKey) py = drag.i === 0 ? 0 : 1;
      const n = e === 'hold' ? [0.33, 0, 0.67, 1] : e.slice(); n[drag.i * 2] = Math.round(px * 100) / 100; n[drag.i * 2 + 1] = Math.round(py * 100) / 100; o.set(n, false); refresh(); return;
    }
    const n = cloneEase(e) as EaseGraph, p = n.p, q = p[drag.i]; delete n.g;
    if (drag.kind === 'pt') {
      const a = p[drag.i - 1][0] + 0.005, b = p[drag.i + 1][0] - 0.005, dx = clamp(px, a, b) - q[0], dy = (ev.shiftKey ? Math.round(py * 20) / 20 : py) - q[1];
      for (let k = 0; k < 6; k += 2) { q[k] += dx; q[k + 1] += dy; }
    } else {
      const I = drag.kind === 'in' ? 2 : 4, J = 6 - I, prevX = p[drag.i - 1]?.[0] ?? 0, nextX = p[drag.i + 1]?.[0] ?? 1;
      const hx = I === 2 ? clamp(px, prevX, q[0]) : clamp(px, q[0], nextX), hy = ev.shiftKey ? q[1] : py;
      const u = [q[I] - q[0], q[I + 1] - q[1]], v = [q[J] - q[0], q[J + 1] - q[1]], lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
      // A smooth point stays smooth: the other handle turns with this one (Alt: alone).
      const smooth = !ev.altKey && drag.i > 0 && drag.i < p.length - 1 && lu > 1e-4 && lv > 1e-4 && (u[0] * v[0] + u[1] * v[1]) / (lu * lv) < -0.995;
      q[I] = hx; q[I + 1] = hy;
      if (smooth) { const w = [hx - q[0], hy - q[1]], lw = Math.hypot(w[0], w[1]); if (lw > 1e-4) { q[J] = clamp(q[0] - w[0] / lw * lv, J === 2 ? prevX : q[0], J === 2 ? q[0] : nextX); q[J + 1] = q[1] - w[1] / lw * lv; } }
    }
    // What lies between two points stays between them.
    for (let i = 0; i < p.length; i++) { if (i) p[i][2] = clamp(p[i][2], p[i - 1][0], p[i][0]); if (i < p.length - 1) p[i][4] = clamp(p[i][4], p[i][0], p[i + 1][0]); }
    o.set(n, false); refresh();
  });
  const end = () => { if (!drag) return; drag = null; if (moved) o.set(cloneEase(cur()), true); refresh(); };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  const removePoint = (i: number) => { const n = cloneEase(cur()) as EaseGraph; n.p.splice(i, 1); delete n.g; o.set(n.p.length === 2 ? [n.p[0][4], n.p[0][5], n.p[1][2], n.p[1][3]] : n, true); refresh(); };
  box.addEventListener('dblclick', ev => {
    const e = cur(); if (!e) return; const [mx, my] = at(ev), got = hit(mx, my, 10);
    if (got?.kind === 'pt') return removePoint(got.i);
    const x = geo().iX(mx); if (x <= 0.01 || x >= 0.99) return;
    const n = toGraph(e); splitGraph(n, x); o.set(n, true); refresh();
  });
  box.addEventListener('contextmenu', ev => {
    const e = cur(); ev.preventDefault(); if (!e) return; const [mx, my] = at(ev), got = hit(mx, my, 10), x = clamp(geo().iX(mx), 0.02, 0.98);
    const pt = got && got.kind !== 'cb' && got.i > 0 && isGraph(e) && got.i < e.p.length - 1 ? got.i : 0;
    const edit = (fn: (q: EasePoint, p: EasePoint[]) => void) => { const n = cloneEase(e) as EaseGraph; delete n.g; fn(n.p[pt], n.p); o.set(n, true); refresh(); };
    Menu.context([{ header: 'Easing graph' }, { label: 'Add a point here', run: () => { const n = toGraph(e); splitGraph(n, x); o.set(n, true); refresh(); } },
      ...(pt ? ['-', { label: 'Make the point smooth', run: () => edit((q, p) => { const a = p[pt - 1], b = p[pt + 1], dx = b[0] - a[0], s = (b[1] - a[1]) / Math.max(1e-6, dx), l = (q[0] - a[0]) / 3, r = (b[0] - q[0]) / 3; q[2] = q[0] - l; q[3] = q[1] - s * l; q[4] = q[0] + r; q[5] = q[1] + s * r; }) },
        { label: 'Make the point a corner', run: () => edit((q, p) => { const a = p[pt - 1], b = p[pt + 1]; q[2] = q[0] + (a[0] - q[0]) / 3; q[3] = q[1] + (a[1] - q[1]) / 3; q[4] = q[0] + (b[0] - q[0]) / 3; q[5] = q[1] + (b[1] - q[1]) / 3; }) },
        { label: 'Flatten its handles', run: () => edit((q) => { q[3] = q[5] = q[1]; }) },
        { label: 'Remove the point', run: () => removePoint(pt) }] : [])] as any, ev);
  });
  function refresh() {
    const e = cur(), k = e ? easeName(e) : null, graph = isGraph(e);
    $$('.pset', presets).forEach(b => b.classList.toggle('on', b.dataset.k === k));
    vals.hidden = graph; gens.hidden = !(graph && e.g);
    if (graph && e.g) { const t = GEN[e.g[0]] || GEN.spring; l1.textContent = t[0]; l2.textContent = t[1]; if (document.activeElement !== many) many.value = String(e.g[1]); if (document.activeElement !== much) much.value = String(Math.round(e.g[2] * 100)); }
    inps.forEach((inp, i) => { inp.disabled = !e || e === 'hold'; if (document.activeElement !== inp) inp.value = e && e !== 'hold' && !graph ? fmtNum(e[i], 2) : ''; });
    info.textContent = o.info ? o.info() : '';
    draw();
  }
  if (prev) { const dot = prev.firstChild; const loop = ts => { const e = el.isConnected && el.offsetParent ? cur() : null; if (e) { const u = (ts % 1900) / 1300, v = u > 1 ? 1 : e === 'hold' ? (u >= 1 ? 1 : 0) : cubicEase(e, u); dot.style.left = `calc(${clamp(v, -0.15, 1.15) * 70 + 15}% - 5px)`; } requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
  new ResizeObserver(() => draw()).observe(box);
  refresh();
  return { el, refresh };
}
