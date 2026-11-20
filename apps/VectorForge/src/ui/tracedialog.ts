// Path › Trace Bitmap… (Inkscape Shift+Alt+B), with VectorCraft's Image Trace extras: turn pictures into vector
// paths with a live preview.
//  • It traces the current selection and follows it while open: every selected image, and anything else as the
//    picture it draws (so a group of art can be retraced too). The preview shows one of them (‹ › for the others).
//  • Presets (Black and White Logo, Line Art, Outline, 3 / 6 / 16 Colors, Photos, Shades of Gray, Pixel Art…).
//  • Modes: Brightness cutoff, Edge detection, Color quantization (one scan); Brightness steps, Colors, Grays
//    (several scans, stacked or side by side); Center lines (strokes, VectorCraft's); Pixel art.
//  • Clean-up: blur first, speckles, smooth corners, optimize, snap curves to lines; leave out the background (the
//    lightest color or one you pick, everywhere or only where it reaches the edges); detail (resolution).
//  • Preview: result, over the original, or the original; live or with Update. Apply can replace the original.
import { Slider } from './components/slider';
import { ColorInput } from './components/colorinput';
import { colorHost } from './components/painthost';
import type { Editor } from '../core/editor';
import { topLevelSelection } from '../core/commands';
import { busy } from './busy';
import { placeTrace, traceImage, TRACE_DEFAULTS, TRACE_PRESETS, type TraceLayer, type TraceOptions } from '../core/extensions';
import { toPath2D } from '../core/geometry/path';
import { modal } from './dialogs';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import { selectField } from './fields';
import type { Rect } from '../core/math/matrix';

let last: TraceOptions = { ...TRACE_DEFAULTS };
let lastView: 'result' | 'over' | 'original' = 'result';
let lastLive = true;
let lastReplace = false;

/** The full-size picture of one selected object (an image's own pixels, else what it draws), cached per object. */
interface Source { id: string; name: string; full: HTMLCanvasElement; box?: Rect }
const MODES: [TraceOptions['mode'], string][] = [
  ['brightness', 'Brightness cutoff'], ['edges', 'Edge detection'], ['quantize', 'Color quantization'],
  ['steps', 'Brightness steps (scans)'], ['colors', 'Colors (scans)'], ['grays', 'Grays (scans)'],
  ['centerline', 'Center lines (strokes)'], ['pixel', 'Pixel art'],
];

export async function traceBitmapDialog(ed: Editor) {
  const s = ed.store;
  const o: TraceOptions = { ...TRACE_DEFAULTS, ...last };
  const cache = new Map<string, Promise<Source | null>>();
  let sources: Source[] = [];
  let cur = 0;
  let live = lastLive, view = lastView, replace = lastReplace;
  let result: TraceLayer[] = [];
  let W = 1, H = 1, px: Uint8ClampedArray = new Uint8ClampedArray(4);
  let small: HTMLCanvasElement | null = null;

  const sourceOf = (id: string): Promise<Source | null> => {
    let p = cache.get(id);
    if (p) return p;
    p = (async () => {
      const n = s.get(id);
      if (!n || n.type === 'layer') return null;
      if (n.type === 'image') {
        const img = new Image();
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = s.doc.assets[n.asset]; }).catch(() => null);
        if (!img.naturalWidth) return null;
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d')!.drawImage(img, 0, 0);
        return { id, name: n.name, full: c };
      }
      // Anything else: the picture it draws, at 2 px per document px (at most 2400 px), on its page box.
      const { renderRaster } = await import('../io/png-export');
      const b0 = (await import('../core/geometry/compute')).selectionBounds(s, [id]);
      if (!b0) return null;
      const scale = Math.min(2, 2400 / Math.max(b0.w, b0.h, 1));
      const r = renderRaster(ed, { ids: [id], scale, bleed: false });
      if (!r) return null;
      return { id, name: n.name, full: r.canvas, box: r.origin };
    })();
    cache.set(id, p);
    return p;
  };

  // ───── UI ─────
  const preview = h('canvas', { class: 'trace-preview' });
  const info = h('div', { class: 'hint' });
  const which = h('span', { class: 'trace-which' });
  const prevBtn = h('button', { class: 'icon-btn small', title: 'Preview the previous selected object' }, svgIcon(ICONS.chevronDown, 11));
  const nextBtn = h('button', { class: 'icon-btn small', title: 'Preview the next selected object' }, svgIcon(ICONS.chevronDown, 11));
  prevBtn.style.transform = 'rotate(90deg)'; nextBtn.style.transform = 'rotate(-90deg)';
  prevBtn.onclick = () => { if (sources.length) { cur = (cur + sources.length - 1) % sources.length; void load(); } };
  nextBtn.onclick = () => { if (sources.length) { cur = (cur + 1) % sources.length; void load(); } };

  const draw = () => {
    const pw = 340, ph = Math.max(40, Math.round((340 * H) / W));
    const k = window.devicePixelRatio > 1 ? 2 : 1;
    preview.width = pw * k; preview.height = ph * k; preview.style.width = `${pw}px`; preview.style.height = `${ph}px`;
    const p = preview.getContext('2d')!;
    p.setTransform(1, 0, 0, 1, 0, 0);
    p.fillStyle = '#fff'; p.fillRect(0, 0, preview.width, preview.height);
    if (small && view !== 'result') { p.globalAlpha = view === 'over' ? 0.35 : 1; p.drawImage(small, 0, 0, preview.width, preview.height); p.globalAlpha = 1; }
    if (view === 'original') return;
    p.setTransform((pw * k) / W, 0, 0, (ph * k) / H, 0, 0);
    for (const l of result) {
      if (l.stroke) { p.strokeStyle = l.color; p.lineWidth = l.stroke; p.lineCap = 'round'; p.lineJoin = 'round'; p.stroke(toPath2D(l.d)); }
      else { p.fillStyle = l.color; p.fill(toPath2D(l.d), 'evenodd'); }
    }
  };
  const run = () => {
    if (!small) { result = []; draw(); return; }
    const t0 = performance.now();
    result = traceImage(px, W, H, o);
    const paths = result.reduce((a, l) => a + l.d.length, 0);
    const nodes = result.reduce((a, l) => a + l.d.reduce((b, sp) => b + sp.nodes.length, 0), 0);
    info.textContent = `${result.length} layer${result.length === 1 ? '' : 's'}, ${paths} paths, ${nodes} nodes · ${W} × ${H} px · ${Math.round(performance.now() - t0)} ms`;
    draw();
  };
  /** The previewed source at the traced resolution. */
  const sample = (src: Source) => {
    const res = Math.max(100, o.resolution ?? 900);
    const k = Math.min(1, res / Math.max(src.full.width, src.full.height));
    const w = Math.max(1, Math.round(src.full.width * k)), hh = Math.max(1, Math.round(src.full.height * k));
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const cx = c.getContext('2d', { willReadFrequently: true })!;
    cx.imageSmoothingEnabled = o.mode !== 'pixel';
    cx.drawImage(src.full, 0, 0, w, hh);
    return { c, w, h: hh, px: cx.getImageData(0, 0, w, hh).data };
  };
  const load = async () => {
    const src = sources[cur];
    which.textContent = sources.length ? `${src?.name ?? ''}${sources.length > 1 ? ` (${cur + 1} of ${sources.length})` : ''}` : 'Select an image (or any art) to trace';
    prevBtn.hidden = nextBtn.hidden = sources.length < 2;
    if (!src) { small = null; W = H = 1; run(); return; }
    const sm = sample(src);
    small = sm.c; W = sm.w; H = sm.h; px = sm.px;
    run();
  };
  /** The selection changed (or the dialog opened): what will be traced. */
  const follow = async () => {
    const ids = topLevelSelection(s).filter((id) => !id.startsWith('__'));
    const got = (await Promise.all(ids.map(sourceOf))).filter((x): x is Source => !!x);
    const keep = sources[cur]?.id;
    sources = got;
    cur = Math.max(0, sources.findIndex((x) => x.id === keep));
    applyBtn.disabled = !sources.length;
    applyBtn.textContent = sources.length > 1 ? `Apply to ${sources.length}` : 'Apply';
    await load();
  };

  let timer = 0;
  const later = (resample = false) => {
    if (!live) { upd.classList.add('primary'); return; }
    clearTimeout(timer);
    timer = window.setTimeout(() => { if (resample) void load(); else run(); }, 120);
  };
  const range = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, suffix = '', resample = false, title = '') => {
    const sl = new Slider({ label, min, max, step, get, set: (v) => { set(v); later(resample); }, suffix, decimals: step < 1 ? 2 : 0, hardMax: max, prop: null });
    if (title) sl.el.title = title;
    return sl.el;
  };
  const check = (label: string, get: () => boolean, set: (v: boolean) => void, title = '') => {
    const c = h('input', { type: 'checkbox' }); c.checked = get();
    c.onchange = () => { set(c.checked); later(); };
    return h('label', { class: 'check', title }, c, h('span', {}, label));
  };
  const opts = h('div', { class: 'form trace-opts' });
  const build = () => {
    const m = o.mode;
    const scans = m === 'steps' || m === 'colors' || m === 'grays';
    const ignore = new ColorInput({ host: colorHost('Background color to leave out', () => ({ color: o.ignoreColor ?? '#ffffff', alpha: 1 }), (c) => { o.ignoreColor = c; later(); }), noOpacity: true });
    const preset = selectField('Preset', [['', 'Custom'], ...TRACE_PRESETS.map((p, i) => [String(i), p.name] as [string, string])], () => '', (v) => {
      if (v === '') return;
      Object.assign(o, TRACE_DEFAULTS, TRACE_PRESETS[Number(v)].o);
      build(); later(true);
    });
    const mode = selectField('Mode', MODES, () => o.mode, (v) => { o.mode = v; build(); later(true); });
    opts.replaceChildren(
      preset.el, mode.el,
      ...(m === 'brightness' || m === 'centerline' ? [range('Threshold', 0, 1, 0.01, () => o.threshold, (v) => { o.threshold = v; }, '', false, 'Pixels darker than this are traced')] : []),
      ...(m === 'edges' ? [range('Edge strength', 0.01, 1, 0.01, () => o.edge ?? 0.25, (v) => { o.edge = v; }, '', false, 'How sharp a change in brightness counts as an edge')] : []),
      ...(m === 'quantize' || scans ? [range(m === 'colors' || m === 'quantize' ? 'Colors' : 'Scans', 2, m === 'colors' ? 64 : 32, 1, () => o.scans, (v) => { o.scans = v; })] : []),
      ...(scans ? [check('Stack scans', () => o.stack, (v) => { o.stack = v; }, 'Each scan covers the ones above it: no gaps between colors (off: shapes side by side)')] : []),
      ...(m === 'centerline' ? [range('Max line width', 1, 60, 1, () => o.maxStroke ?? 12, (v) => { o.maxStroke = v; }, ' px', false, 'Wider shapes are traced as filled outlines, thinner ones as center lines')] : []),
      ...(m === 'pixel' ? [check('Curves', () => !!o.pixelCurves, (v) => { o.pixelCurves = v; }, 'Round the pixel staircase into curves (off: every pixel corner stays)')] : []),
      ...(scans || m === 'pixel' ? [
        check('Remove background', () => o.removeBackground, (v) => { o.removeBackground = v; build(); }, m === 'pixel' ? 'Leave out the color in the corners' : 'Leave out the lightest color, or the one picked below'),
        ...(o.removeBackground && scans ? [
          h('div', { class: 'row trace-ignore' }, check('Pick the color', () => !!o.ignoreColor, (v) => { o.ignoreColor = v ? (o.ignoreColor ?? '#ffffff') : null; build(); }), o.ignoreColor ? ignore.el : h('span', { class: 'hint' }, 'the lightest')),
          check('Only where it reaches the edges', () => !!o.edgeBackground, (v) => { o.edgeBackground = v; }, 'The same color enclosed by others is still traced'),
        ] : []),
      ] : []),
      h('div', { class: 'plabel' }, 'Clean up'),
      check('Invert', () => o.invert, (v) => { o.invert = v; }),
      range('Blur first', 0, 8, 0.5, () => o.blur ?? 0, (v) => { o.blur = v; }, ' px', false, 'Soften the picture before tracing: smoother outlines from noisy pictures and photos'),
      range('Speckles', 0, 200, 1, () => o.speckles, (v) => { o.speckles = v; }, ' px', false, 'Spots smaller than this are left out'),
      ...(m === 'pixel' && !o.pixelCurves ? [] : [
        range('Smooth corners', 0, 1, 0.05, () => o.smooth, (v) => { o.smooth = v; }),
        range('Optimize', 0, 3, 0.05, () => o.optimize, (v) => { o.optimize = v; }, '', false, 'How closely the curves follow the pixels (higher: fewer nodes)'),
        check('Snap curves to lines', () => !!o.snapLines, (v) => { o.snapLines = v; }, 'Nearly straight curves become lines, nearly level or upright lines exactly so'),
      ]),
      range('Detail', 100, 3000, 50, () => o.resolution ?? 900, (v) => { o.resolution = v; }, ' px', true, 'The largest side of the picture as it is traced: more is finer and slower'),
      h('div', { class: 'plabel' }, 'Result'),
      check('Replace the original', () => replace, (v) => { replace = v; }, 'Delete the traced image (or art) when applying'),
    );
  };
  build();

  const seg = h('div', { class: 'xp-tabs trace-view' }, ...(['result', 'over', 'original'] as const).map((v) => {
    const b = h('button', { class: `xp-tab${view === v ? ' on' : ''}` }, v === 'result' ? 'Result' : v === 'over' ? 'Over original' : 'Original');
    b.onclick = () => { view = lastView = v; seg.querySelectorAll('.xp-tab').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
    return b;
  }));
  const liveBox = h('input', { type: 'checkbox' }); liveBox.checked = live;
  liveBox.onchange = () => { live = lastLive = liveBox.checked; if (live) run(); };
  const upd = h('button', { class: 'btn small', title: 'Trace again with these settings' }, 'Update');
  upd.onclick = () => { upd.classList.remove('primary'); void load(); };
  const applyBtn = h('button', { class: 'btn primary' }, 'Apply');
  const apply = () => void busy('Tracing', async () => {
    if (!sources.length) return;
    last = { ...o }; lastReplace = replace;
    const groups: string[] = [];
    for (const src of sources) {
      const sm = sample(src);
      const layers = traceImage(sm.px, sm.w, sm.h, o);
      if (!layers.length) continue;
      groups.push(placeTrace(s, src.id, layers, sm.w, sm.h, { replace, commit: false, box: src.box }));
    }
    if (!groups.length) { toast('Nothing to trace with these settings', 'error'); return; }
    s.setSelection(groups);
    s.commit(groups.length > 1 ? `Trace ${groups.length} bitmaps` : 'Trace bitmap');
    close();
  });
  applyBtn.onclick = apply;
  const reset = h('button', { class: 'btn', title: 'Back to the default settings' }, 'Reset');
  reset.onclick = () => { Object.assign(o, TRACE_DEFAULTS); build(); later(true); };

  const off = s.on('selection', () => { void follow(); });
  const close = modal('Trace Bitmap', h('div', { class: 'trace' },
    h('div', { class: 'trace-left' }, opts,
      h('div', { class: 'row end trace-btns' }, reset, h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => close() }, 'Close'), applyBtn)),
    h('div', { class: 'trace-side' },
      h('div', { class: 'row trace-src' }, prevBtn, which, nextBtn),
      preview, seg,
      h('div', { class: 'row trace-live' }, h('label', { class: 'check' }, liveBox, h('span', {}, 'Live preview')), upd),
      info)), { wide: true, onClose: () => { off(); last = { ...o }; } });
  await follow();
}
