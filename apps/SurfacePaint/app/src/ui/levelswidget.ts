// A Levels editor like Substance's / Photoshop's: the input's histogram drawn as filled waves, a black-to-white input bar
// with black point, midtone (gamma) and white point handles, and an output bar with its two handles. Every value can
// also be typed in. Drag the handles; double-click one to put it back.
import { accentColor } from './theme';
import { h } from '../util';

export interface LevelsVals { inMin: number; gamma: number; inMax: number; outMin: number; outMax: number }
export interface LevelsOpts {
  get: () => LevelsVals; set: (v: Partial<LevelsVals>) => void;
  /** Called before a drag or typed change starts (undo step) and when it ends. */
  start?: () => void; end?: () => void;
  /** 128 bins of the input, or null while it is not known yet; `rev` changes when the input changes. */
  hist: () => Float32Array | null; rev: () => number;
}
const H_HIST = 64, BAR = 8, TRI = 9, GAP = 8;
const HEIGHT = H_HIST + 4 + BAR + TRI + GAP + BAR + TRI + 2;
const midOf = (v: LevelsVals) => v.inMin + (v.inMax - v.inMin) * Math.pow(0.5, v.gamma);

export function levelsEditor(o: LevelsOpts): HTMLElement {
  const cv = h('canvas.lv-cv', { height: HEIGHT, 'aria-label': 'Levels: drag the handles' }) as HTMLCanvasElement;
  const num = (label: string, k: keyof LevelsVals, min: number, max: number, dec: number) => {
    const inp = h('input.lv-num', { type: 'text', inputmode: 'decimal', 'aria-label': label, title: label, spellcheck: 'false' }) as HTMLInputElement;
    const show = () => { if (document.activeElement !== inp) inp.value = o.get()[k].toFixed(dec); };
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { show(); inp.blur(); } });
    inp.addEventListener('change', () => { const v = parseFloat(inp.value.replace(',', '.')); if (isFinite(v)) { o.start?.(); o.set({ [k]: Math.max(min, Math.min(max, v)) } as any); o.end?.(); } show(); draw(); });
    (inp as any)._show = show; return inp;
  };
  const nums = [num('Input black', 'inMin', 0, 1, 3), num('Gamma', 'gamma', 0.1, 10, 2), num('Input white', 'inMax', 0, 1, 3), num('Output black', 'outMin', 0, 1, 3), num('Output white', 'outMax', 0, 1, 3)];
  const root = h('div.lv', {}, cv,
    h('div.lv-row', {}, h('span.lv-l', { text: 'Input' }), nums[0], nums[1], nums[2]),
    h('div.lv-row', {}, h('span.lv-l', { text: 'Output' }), nums[3], h('span'), nums[4]));
  let W = 280; const pad = 8;
  const X = (t: number) => pad + t * (W - 2 * pad), T = (x: number) => Math.max(0, Math.min(1, (x - pad) / (W - 2 * pad)));
  const yIn = H_HIST + 4, yOut = yIn + BAR + TRI + GAP;
  function tri(g: CanvasRenderingContext2D, x: number, y: number, fill: string, hot: boolean) {
    g.beginPath(); g.moveTo(x, y); g.lineTo(x - 6, y + TRI); g.lineTo(x + 6, y + TRI); g.closePath();
    g.fillStyle = fill; g.fill(); g.lineWidth = hot ? 2 : 1; g.strokeStyle = hot ? accentColor() : '#9a9a9a'; g.stroke();
  }
  let hot: string | null = null;
  function draw() {
    const dpr = window.devicePixelRatio || 1; const w = Math.max(160, root.clientWidth || 280); W = w;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(HEIGHT * dpr); cv.style.width = w + 'px'; cv.style.height = HEIGHT + 'px'; }
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, HEIGHT);
    const v = o.get();
    // histogram: soft log scale so a few big spikes do not flatten everything else
    g.fillStyle = '#161616'; g.fillRect(pad, 0, w - 2 * pad, H_HIST);
    const bins = o.hist();
    if (bins) {
      let mx = 0; for (const b of bins) mx = Math.max(mx, Math.log1p(b));
      const grad = g.createLinearGradient(0, 0, 0, H_HIST); grad.addColorStop(0, '#c8c8c8'); grad.addColorStop(1, '#5a5a5a');
      g.beginPath(); g.moveTo(X(0), H_HIST);
      for (let i = 0; i < bins.length; i++) { const t = (i + 0.5) / bins.length; g.lineTo(X(t), H_HIST - (mx ? (Math.log1p(bins[i]) / mx) * (H_HIST - 4) : 0)); }
      g.lineTo(X(1), H_HIST); g.closePath(); g.fillStyle = grad; g.fill();
    } else { g.fillStyle = '#6a6a6a'; g.font = '11px system-ui'; g.textAlign = 'center'; g.fillText('The histogram appears once the effect has run', w / 2, H_HIST / 2 + 4); }
    // what the input range cuts away
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(pad, 0, X(v.inMin) - pad, H_HIST); g.fillRect(X(v.inMax), 0, w - pad - X(v.inMax), H_HIST);
    g.strokeStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.moveTo(X(midOf(v)) + 0.5, 0); g.lineTo(X(midOf(v)) + 0.5, H_HIST); g.stroke();
    // input bar and handles
    const bar = (y: number, a: number, b: number) => { const gr = g.createLinearGradient(X(0), 0, X(1), 0); gr.addColorStop(0, `rgb(${a},${a},${a})`); gr.addColorStop(1, `rgb(${b},${b},${b})`); g.fillStyle = gr; g.fillRect(pad, y, w - 2 * pad, BAR); g.strokeStyle = '#0c0c0c'; g.strokeRect(pad + 0.5, y + 0.5, w - 2 * pad - 1, BAR - 1); };
    bar(yIn, 0, 255);
    tri(g, X(v.inMin), yIn + BAR, '#111', hot === 'inMin'); tri(g, X(midOf(v)), yIn + BAR, '#808080', hot === 'mid'); tri(g, X(v.inMax), yIn + BAR, '#f2f2f2', hot === 'inMax');
    // output bar: shows the range the result is squeezed into
    bar(yOut, 0, 255); g.fillStyle = 'rgba(0,0,0,0.5)';
    const lo = Math.min(v.outMin, v.outMax), hi = Math.max(v.outMin, v.outMax); g.fillRect(pad, yOut, X(lo) - pad, BAR); g.fillRect(X(hi), yOut, w - pad - X(hi), BAR);
    tri(g, X(v.outMin), yOut + BAR, '#111', hot === 'outMin'); tri(g, X(v.outMax), yOut + BAR, '#f2f2f2', hot === 'outMax');
    for (const n of nums) (n as any)._show();
  }
  const pick = (x: number, y: number): string | null => {
    const v = o.get(); const near = (t: number) => Math.abs(X(t) - x) <= 7;
    if (y >= yIn - 2 && y <= yIn + BAR + TRI + 3) { const c = [['mid', midOf(v)], ['inMin', v.inMin], ['inMax', v.inMax]] as [string, number][]; const f = c.filter(([, t]) => near(t)).sort((a, b) => Math.abs(X(a[1]) - x) - Math.abs(X(b[1]) - x)); return f[0]?.[0] || null; }
    if (y >= yOut - 2 && y <= yOut + BAR + TRI + 3) { const c = [['outMin', v.outMin], ['outMax', v.outMax]] as [string, number][]; const f = c.filter(([, t]) => near(t)).sort((a, b) => Math.abs(X(a[1]) - x) - Math.abs(X(b[1]) - x)); return f[0]?.[0] || null; }
    return null;
  };
  const DEF: LevelsVals = { inMin: 0, gamma: 1, inMax: 1, outMin: 0, outMax: 1 };
  const apply = (k: string, t: number) => {
    const v = o.get();
    if (k === 'inMin') o.set({ inMin: Math.min(t, v.inMax - 0.01) });
    else if (k === 'inMax') o.set({ inMax: Math.max(t, v.inMin + 0.01) });
    else if (k === 'mid') { const r = Math.max(0.01, Math.min(0.99, (t - v.inMin) / Math.max(1e-3, v.inMax - v.inMin))); o.set({ gamma: Math.max(0.1, Math.min(10, Math.log(r) / Math.log(0.5))) }); }
    else o.set({ [k]: t } as any);
  };
  let drag: string | null = null;
  cv.addEventListener('pointerdown', (e) => {
    const r = cv.getBoundingClientRect(); const k = pick(e.clientX - r.left, e.clientY - r.top); if (!k) return;
    e.preventDefault(); cv.setPointerCapture(e.pointerId); drag = k; o.start?.(); apply(k, T(e.clientX - r.left)); draw();
  });
  cv.addEventListener('pointermove', (e) => {
    const r = cv.getBoundingClientRect(); const x = e.clientX - r.left;
    if (drag) { apply(drag, T(x)); draw(); return; }
    const k = pick(x, e.clientY - r.top); if (k !== hot) { hot = k; cv.style.cursor = k ? 'ew-resize' : ''; draw(); }
  });
  const up = () => { if (drag) { drag = null; o.end?.(); draw(); } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('dblclick', (e) => {
    const r = cv.getBoundingClientRect(); const k = pick(e.clientX - r.left, e.clientY - r.top); if (!k) return;
    o.start?.(); o.set(k === 'mid' ? { gamma: 1 } : ({ [k]: (DEF as any)[k] } as any)); o.end?.(); draw();
  });
  // redraw when the panel resizes, and when the input changes (the histogram follows the layers underneath)
  new ResizeObserver(() => draw()).observe(root);
  let lastRev = -1;
  const tick = () => { if (!root.isConnected) return; const r = o.rev(); if (r !== lastRev) { lastRev = r; draw(); } setTimeout(tick, 350); };
  requestAnimationFrame(() => { draw(); tick(); });
  return root;
}
