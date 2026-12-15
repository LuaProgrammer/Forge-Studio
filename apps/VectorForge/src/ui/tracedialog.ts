// Path › Trace Bitmap… (Inkscape Shift+Alt+B), with VectorCraft's Image Trace extras: turn pictures into vector
// paths with a live preview.
//  • It traces the current selection and follows it while open: every selected image, and anything else as the
//    picture it draws (so a group of art can be retraced too). The preview shows one of them (‹ › for the others).
//  • Presets (Black and White Logo, Line Art, Outline, 3 / 6 / 16 Colors, Photos, Shades of Gray, Pixel Art…).
//  • Single scan: Alpha channel (transparent icons, white ones too), Brightness cutoff (transparency composited
//    onto white), Edge detection, Color quantization, Center lines (strokes, VectorCraft's). Multiple scans: Colors
//    (k-means palette, stacked so neighbours share their edges without gaps), Brightness steps, Grays. Pixel art.
//    Every shape is filled with the color sampled from the picture. A picture with transparency opens on Alpha.
//  • Curves (Rust engine): Corner threshold, Curve smoothness, Speckle filter; the node count shows under the preview.
//  • Clean-up: blur first, speckles, smooth corners, optimize, snap curves to lines; leave out the background (the
//    lightest color or one you pick, everywhere or only where it reaches the edges); detail (resolution).
//  • Preview: result, over the original, or the original; live or with Update. Apply can replace the original.
import { Slider } from '@forge/controls/slider';
import { trace, traceMaxSide } from '../io/trace-run';
import { ColorInput } from './components/colorinput';
import { colorHost } from './components/painthost';
import type { Editor } from '../core/editor';
import { topLevelSelection } from '@forge/drawing/commands';
import { busy } from './busy';
import { placeTrace, TRACE_DEFAULTS, TRACE_PRESETS, type TraceLayer, type TraceOptions } from '../core/extensions';
import { hasTransparency } from '../core/trace';
import { engine } from '@forge/drawing/geometry/boolean';
import { toPath2D } from '@forge/drawing/geometry/path';
import { modal } from './dialogs';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import { selectField } from './fields';
import type { Rect } from '@forge/drawing/math/matrix';

let last: TraceOptions = { ...TRACE_DEFAULTS };
let lastView: 'result' | 'over' | 'original' = 'result';
let lastLive = true;
let lastReplace = false;

/** The full-size picture of one selected object (an image's own pixels, else what it draws), cached per object. */
interface Source { id: string; name: string; full: HTMLCanvasElement; box?: Rect }
type Scan = 'single' | 'multiple' | 'pixel';
/** The modes on each tab (Inkscape's Single scan / Multiple scans / Pixel art). */
const MODES: Record<Scan, [TraceOptions['mode'], string][]> = {
  single: [['alpha', 'Alpha channel'], ['brightness', 'Brightness cutoff'], ['edges', 'Edge detection'], ['quantize', 'Color quantization'], ['centerline', 'Center lines (strokes)']],
  multiple: [['colors', 'Colors'], ['steps', 'Brightness steps'], ['grays', 'Grays']],
  pixel: [['pixel', 'Pixel art']],
};
const scanOf = (m: TraceOptions['mode']): Scan => (Object.keys(MODES) as Scan[]).find((k) => MODES[k].some(([v]) => v === m)) ?? 'single';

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
  let modeTouched = false, autoFor = '', autoNote = '';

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
      const b0 = (await import('@forge/drawing/geometry/compute')).selectionBounds(s, [id]);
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
    // A transparency checkerboard, dark when the trace is all light colors (white artwork stays visible).
    const lumOf = (c: string) => { const v = parseInt(c.slice(1), 16); return (0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255; };
    const dark = result.length > 0 && result.every((l) => lumOf(l.color) > 0.8);
    const sq = 8 * k;
    p.fillStyle = dark ? '#3c3c3c' : '#ffffff'; p.fillRect(0, 0, preview.width, preview.height);
    p.fillStyle = dark ? '#4a4a4a' : '#e8e8e8';
    for (let y = 0; y < preview.height; y += sq) for (let x = (y / sq) % 2 ? sq : 0; x < preview.width; x += sq * 2) p.fillRect(x, y, sq, sq);
    preview.dataset.bg = dark ? 'dark' : 'light';
    if (small && view !== 'result') { p.globalAlpha = view === 'over' ? 0.35 : 1; p.drawImage(small, 0, 0, preview.width, preview.height); p.globalAlpha = 1; }
    if (view === 'original') return;
    p.setTransform((pw * k) / W, 0, 0, (ph * k) / H, 0, 0);
    for (const l of result) {
      if (l.stroke) { p.strokeStyle = l.color; p.lineWidth = l.stroke; p.lineCap = 'round'; p.lineJoin = 'round'; p.stroke(toPath2D(l.d)); }
      else { p.fillStyle = l.color; p.fill(toPath2D(l.d), 'evenodd'); }
    }
  };
  let turn = 0;
  const run = async () => {
    const mine = ++turn;
    if (!small) { result = []; draw(); return; }
    const t0 = performance.now(), got = await trace(px, W, H, o);
    // Settings changed (or the window closed) meanwhile: a newer run is on its way.
    if (mine !== turn) return;
    result = got;
    const paths = result.reduce((a, l) => a + l.d.length, 0);
    const nodes = result.reduce((a, l) => a + l.d.reduce((b, sp) => b + sp.nodes.length, 0), 0);
    info.textContent = `${result.length} layer${result.length === 1 ? '' : 's'}, ${paths} paths, ${nodes} nodes · ${W} × ${H} px · ${Math.round(performance.now() - t0)} ms${autoNote ? ` · ${autoNote}` : ''}`;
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
    if (!src) { small = null; W = H = 1; await run(); return; }
    const sm = sample(src);
    small = sm.c; W = sm.w; H = sm.h; px = sm.px;
    // A picture with transparency is traced by its alpha channel (white icons on transparency would otherwise
    // vanish into the white they are composited on); an opaque one by brightness. Once per picture, until the
    // mode is picked by hand.
    autoNote = '';
    if (!modeTouched && autoFor !== src.id) {
      autoFor = src.id;
      const t = hasTransparency(px);
      if (t && o.mode === 'brightness') { o.mode = 'alpha'; autoNote = 'Transparent picture: tracing its alpha channel'; refresh(); }
      else if (!t && o.mode === 'alpha') { o.mode = 'brightness'; autoNote = 'No transparency: tracing by brightness'; refresh(); }
    }
    await run();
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
    timer = window.setTimeout(() => { if (resample) void load(); else void run(); }, 120);
  };
  const opts = h('div', { class: 'form trace-opts' });
  // The options are built once; picking a preset or a mode only shows, hides and refreshes them (the box you are
  // in keeps its focus, the list keeps its scroll). Each control: its element, when it shows, how it refreshes.
  const ctrls: { el: HTMLElement; show: () => boolean; sync: () => void }[] = [];
  const add = (el: HTMLElement, show: () => boolean = () => true, sync: () => void = () => {}) => { ctrls.push({ el, show, sync }); return el; };
  /** The preset whose settings are the current ones ('' = Custom). */
  const matchPreset = () => {
    const keys = Object.keys(TRACE_DEFAULTS) as (keyof TraceOptions)[];
    const i = TRACE_PRESETS.findIndex((p) => keys.every((k) => JSON.stringify(({ ...TRACE_DEFAULTS, ...p.o } as TraceOptions)[k] ?? null) === JSON.stringify(o[k] ?? null)));
    return i < 0 ? '' : String(i);
  };
  const changed = (resample = false) => { refresh(); later(resample); };
  const range = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, show?: () => boolean, suffix = '', resample = false, title = '') => {
    const sl = new Slider({ label, min, max, step, get, set: (v, f) => { set(v); if (f) refresh(); later(resample); }, suffix, decimals: step < 1 ? 2 : 0, hardMax: max, prop: null });
    if (title) sl.el.title = title;
    return add(sl.el, show, () => sl.sync());
  };
  const check = (label: string, get: () => boolean, set: (v: boolean) => void, show?: () => boolean, title = '') => {
    const c = h('input', { type: 'checkbox' }); c.checked = get();
    c.onchange = () => { set(c.checked); changed(); };
    return add(h('label', { class: 'check', title }, c, h('span', {}, label)), show, () => { c.checked = get(); });
  };
  const head = (t: string, show?: () => boolean) => add(h('div', { class: 'plabel' }, t), show);
  const M = (...ms: TraceOptions['mode'][]) => () => ms.includes(o.mode);
  const scans = M('steps', 'colors', 'grays');
  const curves = () => !(o.mode === 'pixel' && !o.pixelCurves);

  const preset = selectField('Preset', [['', 'Custom'], ...TRACE_PRESETS.map((p, i) => [String(i), p.name] as [string, string])], matchPreset, (v) => {
    if (v === '') return;
    Object.assign(o, TRACE_DEFAULTS, TRACE_PRESETS[Number(v)].o);
    if (TRACE_PRESETS[Number(v)].o.mode) modeTouched = true;
    changed(true);
  });
  add(preset.el, undefined, () => preset.bindings.forEach((b) => b.sync?.()));
  // Scan tabs, then the modes of the current tab.
  const firstOf = (k: Scan): TraceOptions['mode'] => (k === 'single' ? (hasTransparency(px) ? 'alpha' : 'brightness') : MODES[k][0][0]);
  const tabBtns = (Object.keys(MODES) as Scan[]).map((k) => {
    const b = h('button', { class: 'xp-tab', title: k === 'single' ? 'One traced shape' : k === 'multiple' ? 'One shape per color or brightness level' : 'Every pixel edge kept' },
      k === 'single' ? 'Single scan' : k === 'multiple' ? 'Multiple scans' : 'Pixel art');
    b.onclick = () => { if (scanOf(o.mode) === k) return; modeTouched = true; o.mode = firstOf(k); changed(true); };
    return { k, b };
  });
  add(h('div', { class: 'xp-tabs trace-scan' }, ...tabBtns.map((t) => t.b)), undefined, () => tabBtns.forEach((t) => t.b.classList.toggle('on', scanOf(o.mode) === t.k)));
  // One select per tab (the same field component), so each lists only its own modes.
  for (const k of ['single', 'multiple'] as Scan[]) {
    const mode = selectField('Mode', MODES[k], () => o.mode, (v) => { modeTouched = true; o.mode = v; changed(true); });
    add(mode.el, () => scanOf(o.mode) === k, () => mode.bindings.forEach((b) => b.sync?.()));
  }
  range('Alpha cutoff', 0.01, 0.99, 0.01, () => o.threshold, (v) => { o.threshold = v; }, M('alpha'), '', false, 'Pixels more opaque than this are traced (the outline follows the anti-aliasing in between)');
  range('Threshold', 0, 1, 0.01, () => o.threshold, (v) => { o.threshold = v; }, M('brightness', 'centerline'), '', false, 'Pixels darker than this are traced (transparent pixels count as white)');
  range('Edge strength', 0.01, 1, 0.01, () => o.edge ?? 0.25, (v) => { o.edge = v; }, M('edges'), '', false, 'How sharp a change in brightness counts as an edge');
  range('Colors', 2, 64, 1, () => o.scans, (v) => { o.scans = v; }, M('colors', 'quantize'));
  range('Scans', 2, 32, 1, () => o.scans, (v) => { o.scans = v; }, M('steps', 'grays'));
  check('Stack scans', () => o.stack, (v) => { o.stack = v; }, scans, 'Each scan covers the ones above it: no gaps between colors (off: shapes side by side)');
  range('Max line width', 1, 60, 1, () => o.maxStroke ?? 12, (v) => { o.maxStroke = v; }, M('centerline'), ' px', false, 'Wider shapes are traced as filled outlines, thinner ones as center lines');
  check('Curves', () => !!o.pixelCurves, (v) => { o.pixelCurves = v; }, M('pixel'), 'Round the pixel staircase into curves (off: every pixel corner stays)');
  check('Remove background', () => o.removeBackground, (v) => { o.removeBackground = v; }, () => scans() || o.mode === 'pixel', 'Leave out the lightest color (or the one picked), or for pixel art the color in the corners');
  const bgOn = () => scans() && o.removeBackground;
  const ignore = new ColorInput({ host: colorHost('Background color to leave out', () => ({ color: o.ignoreColor ?? '#ffffff', alpha: 1 }), (c) => { o.ignoreColor = c; changed(); }), noOpacity: true });
  const pickBox = h('input', { type: 'checkbox' });
  pickBox.onchange = () => { o.ignoreColor = pickBox.checked ? (o.ignoreColor ?? '#ffffff') : null; changed(); };
  const lightest = h('span', { class: 'hint' }, 'the lightest');
  add(h('div', { class: 'row trace-ignore' }, h('label', { class: 'check' }, pickBox, h('span', {}, 'Pick the color')), ignore.el, lightest), bgOn,
    () => { pickBox.checked = !!o.ignoreColor; ignore.el.hidden = !o.ignoreColor; lightest.hidden = !!o.ignoreColor; ignore.sync(); });
  check('Only where it reaches the edges', () => !!o.edgeBackground, (v) => { o.edgeBackground = v; }, bgOn, 'The same color enclosed by others is still traced');
  head('Clean up');
  check('Invert', () => o.invert, (v) => { o.invert = v; }, () => !scans() && o.mode !== 'pixel', 'Trace the other side: the light (or transparent) parts');
  range('Blur first', 0, 8, 0.5, () => o.blur ?? 0, (v) => { o.blur = v; }, undefined, ' px', false, 'Soften the picture before tracing: smoother outlines from noisy pictures and photos');
  range('Speckle filter', 0, 200, 1, () => o.speckles, (v) => { o.speckles = v; }, undefined, ' px²', false, 'Spots smaller than this area are left out (with colors: merged into their surroundings)');
  range('Corner threshold', 0, 180, 1, () => o.corners ?? 60, (v) => { o.corners = v; }, curves, '°', false, 'A bend sharper than this stays a sharp corner; lower: more corners, higher: rounder');
  range('Curve smoothness', 0, 1, 0.05, () => o.smooth, (v) => { o.smooth = v; }, curves, '', false, 'Spline precision: low follows the pixels closely, high gives smoother curves with fewer nodes');
  // The JS fitting's tolerance: center lines (and everything when the Rust engine isn't loaded).
  range('Optimize', 0, 3, 0.05, () => o.optimize, (v) => { o.optimize = v; }, () => curves() && (o.mode === 'centerline' || !engine().traceBitmap), '', false, 'How closely the curves follow the pixels (higher: fewer nodes)');
  check('Snap curves to lines', () => !!o.snapLines, (v) => { o.snapLines = v; }, curves, 'Nearly straight curves become lines, nearly level or upright lines exactly so');
  range('Detail', 100, traceMaxSide(), 50, () => o.resolution ?? 900, (v) => { o.resolution = v; }, undefined, ' px', true, 'The largest side of the picture as it is traced: more is finer and slower');
  head('Result');
  check('Replace the original', () => replace, (v) => { replace = v; }, undefined, 'Delete the traced image (or art) when applying');
  opts.replaceChildren(...ctrls.map((c) => c.el));
  /** Show what the mode uses and put every control's value in step with the settings (a preset changes many). */
  function refresh() { for (const c of ctrls) { c.el.hidden = !c.show(); c.sync(); } }
  refresh();

  const seg = h('div', { class: 'xp-tabs trace-view' }, ...(['result', 'over', 'original'] as const).map((v) => {
    const b = h('button', { class: `xp-tab${view === v ? ' on' : ''}` }, v === 'result' ? 'Result' : v === 'over' ? 'Over original' : 'Original');
    b.onclick = () => { view = lastView = v; seg.querySelectorAll('.xp-tab').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
    return b;
  }));
  const liveBox = h('input', { type: 'checkbox' }); liveBox.checked = live;
  liveBox.onchange = () => { live = lastLive = liveBox.checked; if (live) void run(); };
  const upd = h('button', { class: 'btn small', title: 'Trace again with these settings' }, 'Update');
  upd.onclick = () => { upd.classList.remove('primary'); void load(); };
  const applyBtn = h('button', { class: 'btn primary' }, 'Apply');
  const apply = () => void busy('Tracing', async () => {
    if (!sources.length) return;
    last = { ...o }; lastReplace = replace;
    const groups: string[] = [];
    for (const src of sources) {
      const sm = sample(src);
      const layers = await trace(sm.px, sm.w, sm.h, o);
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
  reset.onclick = () => { Object.assign(o, TRACE_DEFAULTS); modeTouched = false; autoFor = ''; changed(true); };

  const off = s.on('selection', () => { void follow(); });
  const close = modal('Trace Bitmap', h('div', { class: 'trace' },
    h('div', { class: 'trace-left' }, opts,
      h('div', { class: 'row end trace-btns' }, reset, h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => close() }, 'Close'), applyBtn)),
    h('div', { class: 'trace-side' },
      h('div', { class: 'row trace-src' }, prevBtn, which, nextBtn),
      preview, seg,
      h('div', { class: 'row trace-live' }, h('label', { class: 'check' }, liveBox, h('span', {}, 'Live preview')), upd),
      info)), { wide: true, onClose: () => { off(); turn++; last = { ...o }; } });
  await follow();
}
