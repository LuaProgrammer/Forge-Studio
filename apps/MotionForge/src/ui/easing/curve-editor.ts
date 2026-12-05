import { EASES, EASE_NAMES, cubicEase, easeName } from '../../core/easing';
import { $$, clamp, cx, fmtNum, h } from '../../core/util';
import { numInput } from '../components/number-input';
import { cssVar } from '../theme';
import { drawKey } from '../timeline/key-look';

/* ================= curve (easing) editor ================= */
export function presetIcon(e) {
  if (e === 'hold') return '<svg viewBox="0 0 30 22"><path d="M3 19H22V3H27" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
  const [a, b, c, d] = e, X = v => 3 + v * 24, Y = v => 19 - v * 16;
  return `<svg viewBox="0 0 30 22"><path d="M${X(0)} ${Y(0)}C${X(a)} ${Y(b)} ${X(c)} ${Y(d)} ${X(1)} ${Y(1)}" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
}
export function CurveEditor(o) {
  const el = h('div', { class: 'curvewrap' });
  const presets = h('div', { class: 'presets' });
  for (const k of Object.keys(EASES)) { const b = h('div', { class: 'pset', title: EASE_NAMES[k], html: presetIcon(EASES[k]) + `<span>${EASE_NAMES[k]}</span>` }); b.dataset.k = k; b.onclick = () => { o.set(EASES[k] === 'hold' ? 'hold' : EASES[k].slice(), true); refresh(); }; presets.append(b); }
  const box = h('div', { class: 'curvebox', style: `height:${o.h || 170}px` }), cv = h('canvas'); box.append(cv);
  const vals = h('div', { class: 'cbvals', title: 'cubic-bezier(x1, y1, x2, y2)' });
  const inps = [0, 1, 2, 3].map(i => numInput({ value: 0, step: 0.01, width: 48, onChange: v => { const e = cur(); const n = e === 'hold' ? [0.33, 0, 0.67, 1] : e.slice(); n[i] = i % 2 === 0 ? clamp(v, 0, 1) : clamp(v, -1, 2); o.set(n, true); refresh(); } }));
  vals.append(...inps);
  const prev = o.preview ? h('div', { style: 'height:16px;position:relative;background:var(--input);border:1px solid var(--border);border-radius:8px' }, h('div', { class: 'pdot', style: 'position:absolute;top:2px;width:10px;height:10px;border-radius:50%;background:var(--accent)' })) : null;
  const info = h('div', { class: 'unit', style: 'line-height:1.4' });
  el.append(presets, box, vals); if (prev) el.append(prev); el.append(info);
  const cur = () => o.get();
  let dragI = -1;
  const geo = () => { const W = box.clientWidth, H = box.clientHeight, pad = 14, top = H * 0.2, bot = H * 0.2; return { W, H, X: v => pad + v * (W - 2 * pad), Y: v => H - bot - v * (H - top - bot), iX: x => (x - pad) / (W - 2 * pad), iY: y => (H - bot - y) / (H - top - bot) }; };
  function draw() {
    const e = cur(), d = devicePixelRatio || 1, W = box.clientWidth, H = box.clientHeight; if (!W) return;
    cv.width = W * d; cv.height = H * d; const x = cx(cv); x.setTransform(d, 0, 0, d, 0, 0);
    const g = geo(), line = cssVar('line'), dim = cssVar('dim'), text = cssVar('text');
    x.strokeStyle = line; x.lineWidth = 1; x.strokeRect(g.X(0), g.Y(1), g.X(1) - g.X(0), g.Y(0) - g.Y(1));
    x.setLineDash([2, 3]); x.beginPath(); for (const v of [0.25, 0.5, 0.75]) { x.moveTo(g.X(v), g.Y(0)); x.lineTo(g.X(v), g.Y(1)); x.moveTo(g.X(0), g.Y(v)); x.lineTo(g.X(1), g.Y(v)); } x.stroke(); x.setLineDash([]);
    x.fillStyle = dim; x.font = '10px system-ui'; x.fillText('time →', g.X(1) - 34, g.Y(0) + 12); x.save(); x.translate(g.X(0) - 4, g.Y(0.5) + 18); x.rotate(-Math.PI / 2); x.fillText('value →', 0, 0); x.restore();
    if (!e) { x.fillStyle = dim; x.textAlign = 'center'; x.fillText('Select a keyframe', W / 2, H / 2); x.textAlign = 'left'; return; }
    if (e === 'hold') { x.strokeStyle = text; x.lineWidth = 2; x.beginPath(); x.moveTo(g.X(0), g.Y(0)); x.lineTo(g.X(1), g.Y(0)); x.lineTo(g.X(1), g.Y(1)); x.stroke(); return; }
    const [a, b, c, dd] = e;
    x.strokeStyle = dim; x.lineWidth = 1; x.beginPath(); x.moveTo(g.X(0), g.Y(0)); x.lineTo(g.X(a), g.Y(b)); x.moveTo(g.X(1), g.Y(1)); x.lineTo(g.X(c), g.Y(dd)); x.stroke();
    x.strokeStyle = text; x.lineWidth = 2; x.beginPath(); x.moveTo(g.X(0), g.Y(0)); x.bezierCurveTo(g.X(a), g.Y(b), g.X(c), g.Y(dd), g.X(1), g.Y(1)); x.stroke();
    // The handles look like the keyframes (the one being dragged takes the selected color).
    [[a, b], [c, dd]].forEach(([px, py], i) => drawKey(x, g.X(px), g.Y(py), 7, 'ease', dragI === i));
    x.fillStyle = text; for (const [px, py] of [[0, 0], [1, 1]]) { x.beginPath(); x.arc(g.X(px), g.Y(py), 3, 0, 7); x.fill(); }
  }
  box.addEventListener('pointerdown', ev => {
    const e = cur(); if (!e) return; const r = box.getBoundingClientRect(), g = geo(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
    const pts = e === 'hold' ? [[0.33, 0], [0.67, 1]] : [[e[0], e[1]], [e[2], e[3]]];
    let best = -1, bd = 14; pts.forEach((p, i) => { const d = Math.hypot(g.X(p[0]) - mx, g.Y(p[1]) - my); if (d < bd) { bd = d; best = i; } });
    if (best < 0) best = Math.hypot(mx - g.X(0), my - g.Y(0)) < Math.hypot(mx - g.X(1), my - g.Y(1)) ? 0 : 1;
    dragI = best; box.setPointerCapture(ev.pointerId); move(ev);
  });
  const move = ev => {
    if (dragI < 0) return; const r = box.getBoundingClientRect(), g = geo();
    let px = clamp(g.iX(ev.clientX - r.left), 0, 1), py = clamp(g.iY(ev.clientY - r.top), -1, 2);
    if (ev.shiftKey) py = dragI === 0 ? 0 : 1;
    const e = cur(), n = e === 'hold' ? [0.33, 0, 0.67, 1] : e.slice(); n[dragI * 2] = Math.round(px * 100) / 100; n[dragI * 2 + 1] = Math.round(py * 100) / 100;
    o.set(n, false); refresh();
  };
  box.addEventListener('pointermove', move);
  box.addEventListener('pointerup', () => { if (dragI >= 0) { dragI = -1; o.set(cur(), true); refresh(); } });
  function refresh() {
    const e = cur(), k = e ? easeName(e) : null;
    $$('.pset', presets).forEach(b => b.classList.toggle('on', b.dataset.k === k));
    inps.forEach((inp, i) => { inp.disabled = !e || e === 'hold'; if (document.activeElement !== inp) inp.value = e && e !== 'hold' ? fmtNum(e[i], 2) : ''; });
    info.textContent = o.info ? o.info() : '';
    draw();
  }
  if (prev) { const dot = prev.firstChild; const loop = ts => { if (!el.isConnected) return requestAnimationFrame(loop); const e = cur(); if (e && el.offsetParent) { const u = (ts % 1600) / 1200; const v = u > 1 ? 1 : e === 'hold' ? (u >= 1 ? 1 : 0) : cubicEase(e, u); dot.style.left = `calc(${clamp(v, -0.2, 1.2) * 100}% * .94 + 1px)`; } requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
  new ResizeObserver(() => draw()).observe(box);
  refresh();
  return { el, refresh };
}
