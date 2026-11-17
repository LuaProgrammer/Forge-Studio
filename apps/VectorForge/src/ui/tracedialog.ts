// Extensions › Trace Bitmap… (Inkscape Shift+Alt+B): turn the selected image into vector paths, with a live preview.
import type { Editor } from '../core/editor';
import { topLevelSelection } from '../core/commands';
import { busy } from './busy';
import { placeTrace, traceImage, TRACE_DEFAULTS, type TraceLayer, type TraceOptions } from '../core/extensions';
import { toPath2D } from '../core/geometry/path';
import { modal } from './dialogs';
import { h, toast } from './dom';

let last: TraceOptions = { ...TRACE_DEFAULTS };
const MAX = 900;

export async function traceBitmapDialog(ed: Editor) {
  const s = ed.store;
  const id = topLevelSelection(s).find((x) => s.get(x)?.type === 'image');
  const n = id ? s.get(id) : null;
  if (!id || n?.type !== 'image') { toast('Select an image to trace', 'error'); return; }
  const src = s.doc.assets[n.asset];
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = src; }).catch(() => null);
  if (!img.naturalWidth) { toast('Could not read the image', 'error'); return; }
  const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.max(1, Math.round(img.naturalWidth * k)), H = Math.max(1, Math.round(img.naturalHeight * k));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true })!;
  cx.drawImage(img, 0, 0, W, H);
  const px = cx.getImageData(0, 0, W, H).data;

  const o: TraceOptions = { ...last };
  let result: TraceLayer[] = [];
  const preview = h('canvas', { class: 'trace-preview' });
  const info = h('div', { class: 'hint' });
  const run = () => {
    const t0 = performance.now();
    result = traceImage(px, W, H, o);
    const nodes = result.reduce((a, l) => a + l.d.reduce((b, sp) => b + sp.nodes.length, 0), 0);
    info.textContent = `${result.length} layer${result.length === 1 ? '' : 's'}, ${result.reduce((a, l) => a + l.d.length, 0)} paths, ${nodes} nodes · ${Math.round(performance.now() - t0)} ms`;
    const pw = 320, ph = Math.round((320 * H) / W);
    preview.width = pw * 2; preview.height = ph * 2; preview.style.width = `${pw}px`; preview.style.height = `${ph}px`;
    const p = preview.getContext('2d')!;
    p.setTransform(1, 0, 0, 1, 0, 0);
    p.fillStyle = '#fff'; p.fillRect(0, 0, preview.width, preview.height);
    p.setTransform((pw * 2) / W, 0, 0, (ph * 2) / H, 0, 0);
    for (const l of result) { p.fillStyle = l.color; p.fill(toPath2D(l.d), 'evenodd'); }
  };
  let timer = 0;
  const later = () => { clearTimeout(timer); timer = window.setTimeout(run, 120); };
  const row = (label: string, el: HTMLElement) => h('div', { class: 'prow' }, h('label', {}, label), el);
  const range = (min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt = (v: number) => String(v)) => {
    const r = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(get()) });
    const out = h('span', { class: 'pv' }, fmt(get()));
    r.oninput = () => { set(+r.value); out.textContent = fmt(+r.value); later(); };
    return h('div', { class: 'row' }, r, out);
  };
  const check = (label: string, get: () => boolean, set: (v: boolean) => void) => {
    const c = h('input', { type: 'checkbox' }); c.checked = get();
    c.onchange = () => { set(c.checked); later(); };
    return h('label', { class: 'check' }, c, h('span', {}, label));
  };
  const mode = h('select', {}, h('option', { value: 'brightness' }, 'Brightness cutoff'), h('option', { value: 'colors' }, 'Colors (multiple scans)'), h('option', { value: 'grays' }, 'Grays (multiple scans)'));
  mode.value = o.mode;
  const single = h('div', { class: 'form' }, row('Threshold', range(0, 1, 0.01, () => o.threshold, (v) => { o.threshold = v; }, (v) => v.toFixed(2))));
  const multi = h('div', { class: 'form' }, row('Scans', range(2, 16, 1, () => o.scans, (v) => { o.scans = v; })),
    check('Stack scans', () => o.stack, (v) => { o.stack = v; }), check('Remove background', () => o.removeBackground, (v) => { o.removeBackground = v; }));
  const syncMode = () => { single.hidden = o.mode !== 'brightness'; multi.hidden = o.mode === 'brightness'; };
  mode.onchange = () => { o.mode = mode.value as TraceOptions['mode']; syncMode(); later(); };
  syncMode();
  const apply = () => void busy('Tracing', () => { run(); if (!result.length) { toast('Nothing to trace with these settings', 'error'); return; } last = { ...o }; placeTrace(s, id, result, W, H); close(); });
  const close = modal('Trace Bitmap', h('div', { class: 'trace' },
    h('div', { class: 'form trace-opts' }, row('Mode', mode), single, multi,
      check('Invert', () => o.invert, (v) => { o.invert = v; }),
      row('Speckles', range(0, 200, 1, () => o.speckles, (v) => { o.speckles = v; }, (v) => `${v} px`)),
      row('Smooth corners', range(0, 1, 0.05, () => o.smooth, (v) => { o.smooth = v; }, (v) => v.toFixed(2))),
      row('Optimize', range(0, 3, 0.05, () => o.optimize, (v) => { o.optimize = v; }, (v) => v.toFixed(2))),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Close'), h('button', { class: 'btn primary', onclick: apply }, 'Apply'))),
    h('div', { class: 'trace-side' }, preview, info)), { wide: true });
  run();
}
