import { MAX_SIDE } from '../core/limits';
import { setTime } from '../anim/playback';
import { applyOrder } from '../ui/sortsections';
import { Keys } from '../app/keymap';
import { commit } from '../core/history';
import { P } from '@forge/motion/core/model/project';
import { $, clamp, cx, fmtNum, h, mkCanvas } from '@forge/motion/core/util';
import { Exporter } from '../io/exporter';
import { readFileAs } from '../io/persistence';
import { drawBackdrop } from '../render/backdrop';
import { renderComp, renderFrameCanvas } from '@forge/motion/render/draw';
import { MAX_HOLD, clipCells, clipHue, clipName, defaultLoop, flagFrames, holdOf, keepFrames, pixelSig, playList, removeFlagged, type Clip, type FrameFlag } from './frame-plan';
import { defSheet, fitFrameSize, sheetMax } from './sheet-layout';
import { Prefs } from '../state/prefs';
import { S, frames, tf } from '../state/app-state';
import { checkField } from '../ui/components/check-field';
import { dd } from '../ui/components/dropdown-field';
import { numInput } from '../ui/components/number-input';
import { sizePair } from '../ui/components/size-pair';
import { textField } from '../ui/components/text-field';
import { toast } from '../ui/components/toast';
import { icon } from '../ui/icons';
import { Props } from '../ui/properties/panel';
import { accentA, cssVar } from '../ui/theme';
import { UI } from '../ui/ui';
import { KINDS, canPickFolders, openFiles } from '../io/files';
import { imgBgColor, imgFormat } from '../io/image-encode';
import { SheetSplit } from './sheet-split';
import { openExportPanel } from '../io/export-panel';


/** What the big sheet can sit on. The checkerboard shows transparency; the plain colors show fringes and bleeding. */
export const SHEET_BGS: [string, string, string][] = [
  ['checker', 'Checkerboard', ''], ['white', 'White', '#ffffff'], ['black', 'Black', '#000000'], ['gray', 'Gray', '#808080'], ['magenta', 'Magenta (shows fringes)', '#ff00ff'],
];
export function sheetBg(x, x0, y0, W, H, size = 8) {
  const bg = SHEET_BGS.find((b) => b[0] === (P.sheet?.previewBg || 'checker'));
  if (!bg || !bg[2]) { drawBackdrop(x, x0, y0, W, H, size); return; }
  x.fillStyle = bg[2]; x.fillRect(x0, y0, W, H);
}
const ZOOMS = [0.05, 0.1, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
const zclamp = (z: number) => clamp(z, 0.05, 32);

export const Sheet = {
  seq: [], sheets: [], plan: null, cache: new Map(), cacheSig: '', zoom: 1, previewRaf: 0, dirty: true,
  /** The big sheet's own view, like the canvas: zoom, and where its corner is. `fit` follows the window until you zoom or pan. */
  view: { fit: true, z: 1, px: 0, py: 0 },
  vw: 0, vh: 0,
  /** The preview's own view: zoom, and how far the frame is moved off the pane's middle. `fit` follows the pane. */
  pview: { fit: true, z: 1, px: 0, py: 0 },
  /** The preview pane's size, and the zoom that fits the frame in it (whole steps when bigger than 100%). */
  pvW: 0, pvH: 0,
  /** Preview state (playing, position, clip…), the cell it shows, its widgets and the big view's geometry. */
  pv: null as any, pvCell: null as number | null, pvUI: null as any, pvSetPB: null as null | (() => void), geo: null as any,
  /** Cells picked with Shift+drag (indexes into the plan's frames). */
  sel: new Set<number>(),
  /** Where Shift+click ranges start: the cell last picked on its own (plain click or Ctrl+click). */
  anchor: null as number | null,
  band: null as null | { x0: number; y0: number; x1: number; y1: number },
  pl: null as number[] | null,
  aCache: null as null | { key: string; val: any },
  onPlay: new Set<() => void>(),
  cfg() {
    if (!P.sheet) P.sheet = defSheet(); const s = P.sheet, d = defSheet(); for (const k in d) if (!(k in s)) s[k] = d[k]; const F = frames(); s.end = clamp(s.end, 0, F - 1); s.start = clamp(s.start, 0, s.end);
    if (!Array.isArray(s.skip)) s.skip = []; if (!Array.isArray(s.clips)) s.clips = []; if (!s.hold || typeof s.hold !== 'object') s.hold = {};
    return s;
  },
  /** Every frame in the range, before any are skipped. */
  srcAll() {
    const s = this.cfg();
    if (s.source === 'seq') return this.seq.map((_, i) => i);
    const out: any[] = []; for (let f = s.start; f <= s.end; f += Math.max(1, s.step)) out.push(f); return out;
  },
  /** The frames that go on the sheet: the range, without the skipped ones. */
  srcFrames() { return keepFrames(this.srcAll(), this.cfg().skip); },
  srcSize() { return this.cfg().source === 'seq' && this.seq[0] ? [this.seq[0].img.naturalWidth, this.seq[0].img.naturalHeight] : [P.w, P.h]; },
  /* compute layout */
  /** The frames that will be exported, in export order: all of them or only the picked cells, forwards or backwards. `null` when
   *  "picked cells" is chosen but no cell is picked. Held frames and clips follow the frames, not the order. */
  exportList(): number[] | null {
    const s = this.cfg(); let list = s.expSel ? this.selFrames() : this.srcFrames();
    if (s.expSel && !list.length) return null;
    if (s.expRev) list = [...list].reverse();
    return list;
  },
  layout(only?: number[]) {
    const s = this.cfg(); let list = only ?? this.srcFrames();
    const [sw, sh] = this.srcSize();
    const pow2 = v => { let p = 1; while (p < v) p *= 2; return p; };
    if (s.layout === 'flipbook') {
      const g = s.flipGrid, cap = g * g, S2 = s.flipSize, cell = S2 / g;
      let frames2 = list;
      if (s.resample && list.length && list.length !== cap) { const n = list.length; frames2 = []; for (let i = 0; i < cap; i++) frames2.push(list[Math.min(n - 1, Math.floor(i * n / cap))]); }
      const used = frames2.slice(0, cap);
      const inner = Math.max(1, cell - 2 * s.pad), k = Math.min(inner / sw, inner / sh), fw = Math.max(1, Math.round(sw * k)), fh = Math.max(1, Math.round(sh * k));
      return { mode: 'flipbook', frames: used, all: list, cap, g, cols: g, rows: g, cellW: cell, cellH: cell, fw, fh, perSheet: cap, sheets: [{ w: S2, h: S2, start: 0, count: used.length }], W: S2, H: S2, overflow: !s.resample && list.length > cap, under: !s.resample && list.length < cap };
    }
    const fw = Math.max(1, Math.round(s.fw)), fh = Math.max(1, Math.round(s.fh)), cw = fw + 2 * s.pad, ch = fh + 2 * s.pad, N = list.length;
    const [mw, mh] = sheetMax(s), maxCols = Math.max(1, Math.floor(mw / cw)), maxRows = Math.max(1, Math.floor(mh / ch));
    // automatic columns aim for the shape of the page: a wide page gets wide rows, a tall page gets tall columns
    let cols = s.cols > 0 ? Math.min(s.cols, maxCols) : Math.min(maxCols, Math.max(1, Math.ceil(Math.sqrt(N * ch / cw * (mw / mh)))));
    cols = Math.max(1, Math.min(cols, Math.max(1, N)));
    const capPerSheet = cols * maxRows, tooBig = cw > mw || ch > mh;
    let perSheet = capPerSheet, nSheets = Math.max(1, Math.ceil(N / perSheet));
    if (!s.split) { perSheet = N; nSheets = 1; }
    const sheets: any[] = [];
    for (let i = 0; i < nSheets; i++) {
      const count = Math.min(perSheet, N - i * perSheet), rows = Math.max(1, Math.ceil(count / cols));
      let w = cols * cw, hh = rows * ch; if (s.pow2) { w = pow2(w); hh = pow2(hh); }
      sheets.push({ w, h: hh, start: i * perSheet, count });
    }
    const maxPossible = maxCols * maxRows;
    return { mode: 'grid', frames: list, all: list, cols, rows: Math.ceil(Math.min(perSheet, N) / cols), cellW: cw, cellH: ch, fw, fh, perSheet, capPerSheet, maxPossible, sheets, W: sheets[0].w, H: sheets[0].h, tooBig, overLimit: !s.split && (sheets[0].w > mw || sheets[0].h > mh) };
  },
  sig() { return JSON.stringify([P.layers, P.w, P.h, P.fps, P.bg, P.duration]) + this.seq.length; },
  /** What blend modes blend with. A frame is drawn on transparent pixels, so a blend mode has nothing to act on unless something
   *  sits behind it. The Animate view blends against its checkerboard; the sheet does the same against its own background, and an
   *  export blends against the background chosen in the Export window. The project's own background always counts. */
  viewBackdrop(): string | null {
    if (P.bg) return null;
    const bg = SHEET_BGS.find((b) => b[0] === (this.cfg().previewBg || 'checker'));
    return bg?.[2] || 'checker';
  },
  exportBackdrop(): string | null { const s = this.cfg(); return P.bg ? null : imgBgColor(imgFormat(s.expFmt).id, s.expBg); },
  frameImage(f, w, hh, bd: string | null = null) {
    const s = this.cfg();
    if (s.source === 'seq') { const it = this.seq[f]; if (!it) return mkCanvas(w, hh); const c = mkCanvas(w, hh), x = cx(c); x.imageSmoothingQuality = 'high'; x.drawImage(it.img, 0, 0, w, hh); return c; }
    const sg = this.sig(); if (sg !== this.cacheSig) { this.cache.clear(); this.cacheSig = sg; this.aCache = null; }
    const key = f + '|' + w + 'x' + hh + '|' + (bd || ''); let c = this.cache.get(key);
    if (!c) {
      if (bd) {
        c = mkCanvas(w, hh); const x = cx(c);
        if (bd === 'checker') drawBackdrop(x, 0, 0, w, hh, Math.max(2, Math.round(Math.max(w, hh) / 16))); else { x.fillStyle = bd; x.fillRect(0, 0, w, hh); }
        renderComp(x, tf(f), new DOMMatrix().scaleSelf(w / P.w, hh / P.h));
      } else c = renderFrameCanvas(tf(f), w, hh);
      this.cache.set(key, c); if (this.cache.size > 600) this.cache.delete(this.cache.keys().next().value);
    }
    return c;
  },
  renderSheets(plan = this.layout(), bd: string | null = null) {
    return plan.sheets.map(sh => {
      const c = mkCanvas(sh.w, sh.h), x = cx(c);
      for (let i = 0; i < sh.count; i++) {
        const f = plan.frames[sh.start + i], col = i % plan.cols, row = Math.floor(i / plan.cols);
        const img = this.frameImage(f, plan.fw, plan.fh, bd);
        const ox = col * plan.cellW + (plan.cellW - plan.fw) / 2, oy = row * plan.cellH + (plan.cellH - plan.fh) / 2;
        x.drawImage(img, Math.round(ox), Math.round(oy));
      }
      return c;
    });
  },
  rebuild() {
    this.plan = this.layout(); this.sheets = this.renderSheets(this.plan, this.viewBackdrop()); this.pl = null;
    for (const i of [...this.sel]) if (i >= this.plan.frames.length) this.sel.delete(i);
    if (this.anchor != null && this.anchor >= this.plan.frames.length) this.anchor = null;
    const s = this.cfg(); s.page = clamp(s.page, 0, this.sheets.length - 1); this.draw(); this.panelStatus(); this.selUI();
  },

  /* ---------- the frames: skips, holds, clips, what repeats ---------- */
  /** Which frames of the range are empty, or the same picture as an earlier one (cached until the animation changes). */
  analysis() {
    const s = this.cfg(), all = this.srcAll(), key = this.sig() + '|' + s.source + s.start + s.end + s.step + '|' + all.length;
    if (this.aCache && this.aCache.key === key) return this.aCache.val;
    const [sw, sh] = this.srcSize(), k = 96 / Math.max(sw, sh), w = Math.max(1, Math.round(sw * k)), hh = Math.max(1, Math.round(sh * k));
    const sigs = all.map(f => { const c = this.frameImage(f, w, hh); return pixelSig(cx(c).getImageData(0, 0, w, hh).data); });
    const flags = flagFrames(sigs), by = new Map<number, { kind: 'empty' | 'same'; as?: number }>();
    flags.forEach((fl, i) => by.set(all[i], fl.kind === 'empty' ? { kind: 'empty' } : { kind: 'same', as: all[(fl as { as: number }).as] }));
    const val = { all, flags, by }; this.aCache = { key, val }; return val;
  },
  /** Frames flagged among those still on the sheet. */
  flagged() {
    const a = this.analysis(), skip = new Set(this.cfg().skip), empty: number[] = [], same: number[] = [];
    a.all.forEach((f, i) => { if (skip.has(f)) return; const fl = a.flags.get(i) as FrameFlag | undefined; if (fl?.kind === 'empty') empty.push(f); else if (fl?.kind === 'same') same.push(f); });
    return { empty, same };
  },
  removeFlagged(what: { empty?: boolean; same?: boolean; keepTiming?: boolean }) {
    const s = this.cfg(), a = this.analysis(), r = removeFlagged(a.all, a.flags, s, what);
    if (!r.removed) return toast('Nothing to remove');
    s.skip = r.skip; s.hold = r.hold; this.sel.clear(); this.anchor = null; commit('Remove frames'); toast(`Removed ${r.removed} frame${r.removed === 1 ? '' : 's'}`); this.panel();
  },
  /** Make `next` the picked cells (and refresh everything that shows or uses them). */
  pickCells(next: Set<number>, anchor?: number | null) {
    this.sel = next; if (anchor !== undefined) this.anchor = anchor; else if (!next.size) this.anchor = null;
    this.pl = null; if (this.pv?.selOnly) this.restartList();
    this.selUI(); this.panelExport(); this.draw(); if (this.pvSetPB) this.pvSetPB();
  },
  /** Pick cells like a file manager: a plain click picks only that one; Ctrl+click adds or drops one; Shift+click picks everything
   *  from the cell picked last to this one (Ctrl+Shift+click adds that run to what is already picked). */
  clickCell(i: number, ev: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.shiftKey) {
      const a = this.anchor ?? i, lo = Math.min(a, i), hi = Math.max(a, i), next = mod ? new Set(this.sel) : new Set<number>();
      for (let k = lo; k <= hi; k++) next.add(k);
      this.pickCells(next, this.anchor ?? i);
    } else if (mod) {
      const next = new Set(this.sel); if (next.has(i)) next.delete(i); else next.add(i);
      this.pickCells(next, i);
    } else this.pickCells(new Set([i]), i);
  },
  /** The source frames of the picked cells. */
  selFrames(): number[] { const p = this.plan; return p ? [...this.sel].sort((a, b) => a - b).map(i => p.frames[i]).filter(f => f != null) : []; },
  selAction(kind: 'skip' | 'hold' | 'clip' | 'clear', n = 1) {
    const s = this.cfg(), fs = this.selFrames(); if (kind === 'clear') { this.pickCells(new Set()); return; }
    if (!fs.length) return;
    if (kind === 'skip') s.skip = [...new Set([...s.skip, ...fs])].sort((a, b) => a - b);
    else if (kind === 'hold') { for (const f of fs) { if (n > 1) s.hold[f] = n; else delete s.hold[f]; } }
    else if (kind === 'clip') { this.addClip(Math.min(...fs), Math.max(...fs)); return; }
    this.sel.clear(); this.anchor = null; commit(kind === 'hold' ? 'Hold frames' : 'Skip frames'); this.panel();
  },
  addClip(start?: number, end?: number) {
    const s = this.cfg(), names = s.clips.map(c => c.name), name = clipName(['idle', 'hover', 'click'].find(n => !names.includes(n)) || 'clip', names);
    const max = s.source === 'seq' ? Math.max(0, this.seq.length - 1) : frames() - 1;
    s.clips.push({ name, start: clamp(start ?? s.start, 0, max), end: clamp(end ?? s.end, 0, max), loop: defaultLoop(name) });
    this.sel.clear(); this.anchor = null; commit('Add clip'); this.panel();
  },

  /* ---------- big view: zoom and pan like the canvas ---------- */
  /** The sheet's pane of the split view (built on first use), then fit the canvas to it. */
  mountSplit() { if (SheetSplit.el) return; const c = $('#sheetview'), vp = $('#viewport'); if (!c || !vp) return; SheetSplit.mount(vp, c); SheetSplit.onResize(() => this.resize()); },
  resize() { this.mountSplit(); const c = $('#sheetview'); if (!c || !SheetSplit.sheetPane) return; const r = SheetSplit.sheetPane.getBoundingClientRect(), d = devicePixelRatio || 1; this.vw = r.width; this.vh = r.height; c.width = Math.max(1, r.width * d); c.height = Math.max(1, r.height * d); this.draw(); },
  /** The shown sheet's size on screen at zoom `z`. */
  sheetBox() { const sh = this.sheets[this.cfg().page]; return sh ? [sh.width, sh.height] : [1, 1]; },
  fit() { this.view.fit = true; this.draw(); UI.status(); if (SheetSplit.link) this.pvZoomAt(this.view.z, this.pvW / 2, this.pvH / 2, true); },
  zoomAt(z: number, sx: number, sy: number, fromLink = false) {
    const v = this.view; this.draw(); // a fitted view takes its numbers first
    z = zclamp(z); const k = z / v.z; v.px = sx - (sx - v.px) * k; v.py = sy - (sy - v.py) * k; v.z = z; v.fit = false; this.draw(); UI.status();
    if (!fromLink && SheetSplit.link) this.pvZoomAt(z, this.pvW / 2, this.pvH / 2, true);
  },
  /* ---------- the preview's zoom and pan (the same steps as the sheet's) ---------- */
  pvFitZ() { const p = this.plan; if (!p || !this.pvW) return 1; const fit = Math.min((this.pvW - 32) / p.fw, (this.pvH - 32) / p.fh); return zclamp(fit >= 1 ? Math.floor(fit) : fit); },
  pvZ() { return this.pview.fit ? this.pvFitZ() : this.pview.z; },
  pvZoomAt(z: number, sx: number, sy: number, fromLink = false) {
    const v = this.pview, cur = this.pvZ(); z = zclamp(z);
    const k = z / cur, cx0 = this.pvW / 2 + (v.fit ? 0 : v.px), cy0 = this.pvH / 2 + (v.fit ? 0 : v.py);
    v.px = sx - (sx - cx0) * k - this.pvW / 2; v.py = sy - (sy - cy0) * k - this.pvH / 2; v.z = z; v.fit = false;
    if (!fromLink && SheetSplit.link) this.zoomAt(z, this.vw / 2, this.vh / 2, true);
  },
  pvZoomStep(d: number) { const z = this.pvZ(), next = d > 0 ? ZOOMS.find(s => s > z + 1e-6) || 32 : [...ZOOMS].reverse().find(s => s < z - 1e-6) || 0.05; this.pvZoomAt(next, this.pvW / 2, this.pvH / 2); },
  pvFit() { this.pview = { fit: true, z: 1, px: 0, py: 0 }; if (SheetSplit.link) this.zoomAt(this.pvFitZ(), this.vw / 2, this.vh / 2, true); },
  pvActual() { this.pview = { fit: false, z: 1, px: 0, py: 0 }; if (SheetSplit.link) this.zoomAt(1, this.vw / 2, this.vh / 2, true); },
  /** Wheel zooms (Ctrl, or always with the wheel set to zoom) or pans; drag pans; double-click fits. */
  bindPreview(c: HTMLCanvasElement) {
    const rel = (ev: MouseEvent) => { const r = c.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
    const startPan = () => { if (this.pview.fit) { const v = this.pview; v.z = this.pvFitZ(); v.px = 0; v.py = 0; v.fit = false; } };
    c.addEventListener('wheel', (e) => {
      e.preventDefault(); const mult = e.deltaMode === 1 ? 16 : 1, [sx, sy] = rel(e);
      if (e.ctrlKey || e.metaKey || (Prefs.wheel === 'zoom' && !e.shiftKey)) { this.pvZoomAt(this.pvZ() * Math.exp(-e.deltaY * mult * (e.ctrlKey ? 0.0025 : 0.0018)), sx, sy); return; }
      startPan(); const v = this.pview;
      if (e.shiftKey && !e.deltaX) v.px -= e.deltaY * mult; else { v.px -= e.deltaX * mult; v.py -= e.deltaY * mult; }
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('dblclick', () => this.pvFit());
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return; e.preventDefault(); c.setPointerCapture(e.pointerId); startPan(); c.style.cursor = 'grabbing';
      const v = this.pview, x0 = e.clientX, y0 = e.clientY, px = v.px, py = v.py;
      const move = (ev: PointerEvent) => { v.px = px + ev.clientX - x0; v.py = py + ev.clientY - y0; };
      const up = () => { c.style.cursor = 'grab'; c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('lostpointercapture', up); };
      c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('lostpointercapture', up);
    });
    c.style.cursor = 'grab'; c.title = 'Wheel or Ctrl+wheel to zoom, drag to pan, double-click to fit';
  },
  center() { const v = this.view, [w, hh] = this.sheetBox(); v.px = (this.vw - w * v.z) / 2; v.py = (this.vh - hh * v.z) / 2; v.fit = false; this.draw(); },
  actual() { this.zoomAt(1, this.vw / 2, this.vh / 2); this.center(); UI.status(); },
  zoomStep(d: number) {
    this.draw(); const z = this.view.z;
    const next = d > 0 ? ZOOMS.find(s => s > z + 1e-6) || 32 : [...ZOOMS].reverse().find(s => s < z - 1e-6) || 0.05;
    this.zoomAt(next, this.vw / 2, this.vh / 2);
  },
  wheel(e: WheelEvent) {
    e.preventDefault(); this.draw();
    const c = $('#sheetview'), r = c.getBoundingClientRect(), mult = e.deltaMode === 1 ? 16 : 1, v = this.view;
    if (e.ctrlKey || e.metaKey || (Prefs.wheel === 'zoom' && !e.shiftKey)) { this.zoomAt(v.z * Math.exp(-e.deltaY * mult * (e.ctrlKey ? 0.0025 : 0.0018)), e.clientX - r.left, e.clientY - r.top); return; }
    if (e.shiftKey && !e.deltaX) v.px -= e.deltaY * mult; else { v.px -= e.deltaX * mult; v.py -= e.deltaY * mult; }
    v.fit = false; this.draw();
  },
  /** Where cell `i` of the shown sheet is on screen, or null when it is on another sheet. */
  cellRect(i: number) {
    const p = this.plan, g = this.geo; if (!p || !g || !p.perSheet) return null;
    if (Math.floor(i / p.perSheet) !== g.page) return null;
    const j = i % p.perSheet, col = j % p.cols, row = Math.floor(j / p.cols);
    return { x: g.ox + col * p.cellW * g.z, y: g.oy + row * p.cellH * g.z, w: p.cellW * g.z, h: p.cellH * g.z };
  },
  draw() {
    const c = $('#sheetview'); if (!c || S.mode !== 'sheet') return; const x = cx(c), d = devicePixelRatio || 1, W = c.width / d, H = c.height / d;
    x.setTransform(d, 0, 0, d, 0, 0); x.fillStyle = cssVar('paste'); x.fillRect(0, 0, W, H);
    const s = this.cfg(), sh = this.sheets[s.page]; if (!sh || !this.plan) return;
    const v = this.view;
    if (v.fit) { v.z = zclamp(Math.min((W - 60) / sh.width, (H - 70) / sh.height, 4)); v.px = Math.round((W - sh.width * v.z) / 2); v.py = Math.round((H - sh.height * v.z) / 2) + 8; }
    const z = v.z, w = sh.width * z, hh = sh.height * z, ox = Math.round(v.px), oy = Math.round(v.py);
    this.geo = { ox, oy, z, page: s.page };
    this.bindView(c);
    x.save(); x.beginPath(); x.rect(ox, oy, w, hh); x.clip();
    sheetBg(x, ox, oy, w, hh, 10);
    x.imageSmoothingEnabled = z < 1; x.drawImage(sh, ox, oy, w, hh);
    const p = this.plan, meta = p.sheets[s.page], vis = (r) => r && r.x < W && r.y < H && r.x + r.w > 0 && r.y + r.h > 0;
    const count = p.mode === 'flipbook' ? p.cap : meta.count;
    if (s.grid) {
      x.strokeStyle = accentA(0.85); x.lineWidth = 1;
      for (let i = 0; i < count; i++) { const r = this.cellRect(s.page * p.perSheet + i); if (vis(r)) x.strokeRect(r!.x + .5, r!.y + .5, r!.w - 1, r!.h - 1); }
    }
    x.font = '10px system-ui';
    const an = p.mode === 'grid' && this.checkOn() ? this.analysis() : null;
    for (let i = 0; i < meta.count; i++) {
      const gi = meta.start + i, r = this.cellRect(gi); if (!vis(r) || r!.w < 14) continue;
      const f = p.frames[gi];
      // clip colours: a bar along the foot of each cell that belongs to a clip
      if (p.mode === 'grid') s.clips.forEach((cl, k) => { const cc = clipCells(cl, p.frames); if (cc && gi >= cc[0] && gi <= cc[1]) { x.fillStyle = `hsl(${clipHue(cl.name)} 75% 55%)`; x.fillRect(r!.x + 1, r!.y + r!.h - 3 - k * 3, r!.w - 2, 2); } });
      if (s.nums && r!.w > 26) { x.fillStyle = accentA(0.95); x.fillText(String(gi + 1), r!.x + 3, r!.y + 11); }
      const hd = p.mode === 'grid' ? holdOf(s, f) : 1;
      if (hd > 1 && r!.w > 30) { x.fillStyle = '#ffb02e'; x.textAlign = 'right'; x.fillText('×' + hd, r!.x + r!.w - 3, r!.y + 11); x.textAlign = 'left'; }
      const fl = an?.by.get(f);
      if (fl) { x.strokeStyle = '#ffb02e'; x.setLineDash([3, 2]); x.strokeRect(r!.x + 1.5, r!.y + 1.5, r!.w - 3, r!.h - 3); x.setLineDash([]); }
    }
    for (const gi of this.sel) { const r = this.cellRect(gi); if (!vis(r)) continue; x.fillStyle = 'rgba(255,79,163,.22)'; x.fillRect(r!.x, r!.y, r!.w, r!.h); x.strokeStyle = '#ff4fa3'; x.lineWidth = 1; x.strokeRect(r!.x + .5, r!.y + .5, r!.w - 1, r!.h - 1); }
    const V = this.pv, p0 = this.plan; if (V && V.hl !== false && this.pvCell != null && p0.perSheet) { const r = this.cellRect(this.pvCell); if (r) { x.strokeStyle = '#ff4fa3'; x.lineWidth = 2; x.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2); x.lineWidth = 1; } }
    x.restore();
    x.strokeStyle = 'rgba(0,0,0,.6)'; x.strokeRect(ox - .5, oy - .5, w + 1, hh + 1);
    if (this.band) { const b = this.band; x.fillStyle = 'rgba(255,79,163,.12)'; x.strokeStyle = '#ff4fa3'; x.setLineDash([4, 3]); x.fillRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0)); x.strokeRect(Math.min(b.x0, b.x1) + .5, Math.min(b.y0, b.y1) + .5, Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0)); x.setLineDash([]); }
    x.fillStyle = cssVar('dim'); x.font = '11px system-ui'; x.textAlign = 'center';
    x.fillText(`${this.sheets.length > 1 ? `Sheet ${s.page + 1} of ${this.sheets.length} · ` : ''}${sh.width} × ${sh.height} px · shown at ${Math.round(z * 100)}%`, W / 2, 16); x.textAlign = 'left';
  },
  checkOn() { return this.cfg().checkFlags !== false; },

  /* ---------- side panel ---------- */
  panel() {
    const host = $('#sheetpanel'); host.innerHTML = ''; const s = this.cfg();
    const up = (k, v, rebuildPanel) => { s[k] = v; commit('Sheet settings'); if (rebuildPanel) this.panel(); else this.rebuild(); };
    const seg = (k, opts) => dd(opts, s[k], v => up(k, typeof s[k] === 'number' ? +v : v, true));
    const row = (label, ...kids) => h('div', { class: 'prow', style: 'grid-template-columns:0 92px 1fr' }, h('span'), h('div', { class: 'pl' }, label), h('div', { class: 'pv', style: 'flex-wrap:wrap' }, ...kids));
    const sec = (t, id, kids) => Props.section(t, 'sheet-' + id, kids, null, 'sheet');
    const F = frames();
    const mid = h('div', { class: 'sp-scroll' }), pinBot = h('div', { class: 'sp-pin sp-export' });
    host.append(mid, pinBot);
    // source
    const srcKids = [row('Frames from', seg('source', [['comp', 'Animation'], ['seq', 'PNG sequence']]))];
    if (s.source === 'comp') {
      srcKids.push(row('Range', numInput({ value: s.start, min: 0, max: F - 1, int: true, width: 50, dec: 0, onChange: v => up('start', Math.min(v, s.end), true) }), h('span', { class: 'unit' }, 'to'), numInput({ value: s.end, min: 0, max: F - 1, int: true, width: 50, dec: 0, onChange: v => up('end', Math.max(v, s.start), true) }), h('button', { class: 'btn sm', onclick: () => { s.start = 0; s.end = F - 1; commit('Sheet range'); this.panel(); } }, 'All')));
      srcKids.push(row('Every', numInput({ value: s.step, min: 1, max: 60, int: true, width: 44, dec: 0, onChange: v => up('step', v, true) }), h('span', { class: 'unit' }, `frame${s.step > 1 ? 's' : ''} → plays at ${fmtNum(P.fps / s.step, 2)} fps`)));
    } else {
      const list = h('div', { class: 'seqlist' }, this.seq.length ? this.seq.map((f, i) => h('div', null, `${i + 1}. ${f.name}`)) : h('div', null, 'No images yet'));
      srcKids.push(h('div', { style: 'display:flex;gap:6px;margin:4px 0' }, h('button', { class: 'btn sm primary', onclick: async () => { const files = await openFiles('Add frames', KINDS.images, true); if (files.length) this.addSeqFiles(files); } }, 'Add images…'), h('button', { class: 'btn sm', onclick: () => { this.seq = []; s.skip = []; s.hold = {}; this.panel(); } }, 'Clear')), list, h('div', { class: 'unit', style: 'margin-top:4px' }, 'Sorted by file name. You can also drop PNGs here while in Sheet mode.'));
    }
    mid.append(sec('Frames', 'src', srcKids));
    // layout
    const lay = [row('Layout', seg('layout', [['grid', 'Grid (ImageLabel)'], ['flipbook', 'Particle flipbook']])), h('div', { class: 'unit', style: 'margin:-2px 0 4px 92px;line-height:1.4' }, s.layout === 'grid' ? 'For ImageLabels / ImageButtons (any frame count, any size).' : 'For ParticleEmitter flipbooks: square texture, 2×2 / 4×4 / 8×8 grid.')];
    if (s.layout === 'grid') {
      const [fw, lk, fh] = sizePair({ w: s.fw, h: s.fh, min: 1, max: MAX_SIDE, getLock: () => s.lock, setLock: v => { s.lock = v; }, onChange: (a, b) => { s.fw = a; s.fh = b; commit('Frame size'); this.panel(); } });
      const fitBtn = h('button', { class: 'btn sm', title: 'Largest frame size that fits every frame on one sheet', onclick: () => { const [sw, sh] = this.srcSize(); const [a, b] = fitFrameSize(this.srcFrames().length, sw, sh, sheetMax(s)[0], s.pad, sheetMax(s)[1]); s.fw = a; s.fh = b; commit('Frame size'); this.panel(); } }, 'Fit 1 sheet');
      const quick = dd([['', 'Size preset…'], ...[32, 48, 64, 96, 128, 192, 256].map(v => [v, v + ' px'])], '', v => { if (!v) return; const [sw, sh] = this.srcSize(); const k = +v / Math.max(sw, sh); s.fw = Math.max(1, Math.round(sw * k)); s.fh = Math.max(1, Math.round(sh * k)); commit('Frame size'); this.panel(); });
      lay.push(row('Frame size', fw, lk, fh), row('', quick, fitBtn));
      lay.push(row('Padding', numInput({ value: s.pad, min: 0, max: 32, int: true, width: 44, dec: 0, onChange: v => up('pad', v, true) }), h('span', { class: 'unit' }, 'px (stops bleeding)')));
      lay.push(row('Columns', numInput({ value: s.cols, min: 0, max: 256, int: true, width: 44, dec: 0, onChange: v => up('cols', v, true) }), h('span', { class: 'unit' }, '0 = automatic')));
      const [mw, mh] = sheetMax(s), sizes = [128, 256, 512, 1024, 2048, 4096, 8192, 16384].filter(v => v <= MAX_SIDE).map(v => [v, v + ' px']);
      lay.push(row('Sheet shape', dd([['', 'Shape…'], ['sq', 'Square'], ['wide', 'Wide (2 : 1)'], ['tall', 'Tall (1 : 2)'], ['swap', 'Swap width / height']], '', v => {
        if (!v) return; const big = Math.max(mw, mh);
        if (v === 'sq') { s.max = big; s.maxH = big; } else if (v === 'wide') { s.max = big; s.maxH = Math.max(8, big / 2); } else if (v === 'tall') { s.max = Math.max(8, big / 2); s.maxH = big; } else { s.max = mh; s.maxH = mw; }
        commit('Sheet shape'); this.rebuild(); this.panel();
      })));
      lay.push(row('Max sheet', dd(sizes, mw, v => up('max', +v, true)), h('span', { class: 'unit' }, '×'), dd(sizes, mh, v => up('maxH', +v, true))), h('div', { class: 'unit', style: 'margin:-2px 0 4px 92px' }, 'Width × height of one sheet. Roblox shows up to 1024 × 1024.'));
      lay.push(row('', checkField({ label: 'Power-of-two size', value: s.pow2, onChange: v => up('pow2', v, true) })), row('', checkField({ label: 'Split into several sheets when full', value: s.split, onChange: v => up('split', v, true) })));
    } else {
      lay.push(row('Grid', seg('flipGrid', [[2, '2×2'], [4, '4×4'], [8, '8×8']])));
      lay.push(row('Texture', dd([128, 256, 512, 1024].map(v => [v, `${v} × ${v}`]), s.flipSize, v => up('flipSize', +v, true))));
      lay.push(row('Padding', numInput({ unit: ' px', value: s.pad, min: 0, max: 32, int: true, width: 44, dec: 0, onChange: v => up('pad', v, true) })));
      lay.push(row('', checkField({ label: `Resample to exactly ${s.flipGrid * s.flipGrid} frames`, value: s.resample, onChange: v => up('resample', v, true) })));
    }
    mid.append(sec('Layout', 'layout', lay));
    // cells picked on the sheet
    mid.append(sec('Cells', 'cells', [h('div', { id: 'sheetsel' })]));
    // named clips
    if (s.layout === 'grid') mid.append(sec('Clips', 'clips', this.clipRows(row)));
    // empty / repeated frames
    if (s.layout === 'grid') mid.append(sec('Frame check', 'check', this.checkRows(row)));
    // status
    const status = h('div', { id: 'sheetstatus' });
    mid.append(sec('Budget', 'budget', [status]));
    // playback: what the preview beside the sheet plays, and how
    const V = this.pv = Object.assign({ playing: true, fps: 0, mode: 'loop', frame: 0, clip: 'all' }, this.pv || {});
    if (V.clip !== 'all' && !s.clips.some(c => c.name === V.clip)) V.clip = 'all';
    const fpsIn = numInput({ value: V.fps || 0, min: 0, max: 120, width: 44, dec: 1, onChange: v => { V.fps = v; V.t0 = null; }, title: '0 = the real speed of this export' });
    const mode = dd([['loop', 'Loop'], ['pingpong', 'Ping-pong'], ['once', 'Play once']], V.mode, v => { V.mode = v; V.t0 = null; this.pvSetPB?.(); }, { style: 'width:110px' });
    const hl = checkField({ label: 'Highlight the playing cell', title: 'Outline the frame that is playing on the sheet', value: V.hl !== false, onChange: v => { V.hl = v; this.draw(); } });
    const clipSel = s.layout === 'grid' && s.clips.length ? dd([['all', 'All frames'], ...s.clips.map(c => [c.name, 'Clip: ' + c.name])], V.clip, v => { V.clip = v; V.frame = 0; V.pos = 0; V.acc = 0; this.pl = null; this.showClipStart(); this.pvSetPB?.(); }, { style: 'width:130px', title: 'Play the whole sheet, or just one clip' }) : null;
    mid.prepend(sec('Playback', 'prev', [
      clipSel ? row('Plays', clipSel) : null,
      row('Repeat', mode),
      row('Speed', fpsIn, h('span', { class: 'unit' }, 'fps'), h('span', { class: 'unit', id: 'sheetpvfps' }, '')),
      row('', hl)].filter(Boolean)));
    applyOrder(mid, 'sheet');
    this.player();
    // export: one section, pinned under the settings
    this.exportUI(pinBot);
    this.rebuild();
    this.startPreview();
  },
  /** The preview pane beside the sheet: the frame playing, big, and the player's controls under it. */
  player() {
    const host = SheetSplit.playPane; if (!host) return; const V = this.pv || {};
    const ctl = SheetSplit.controls({
      playing: !!V.playing, loop: this.previewMode() !== 'once', loopTitle: this.pvClip() ? ' — changes the loop setting of the clip being played' : '',
      first: () => this.goEdge(false), prev: () => this.stepCell(-1), play: () => this.togglePlay(), next: () => this.stepCell(1), last: () => this.goEdge(true), toggleLoop: () => this.toggleLoop(),
      togglePicked: () => this.togglePicked(),
      sheetZoom: { out: () => this.zoomStep(-1), in: () => this.zoomStep(1), fit: () => this.fit(), actual: () => this.actual(), set: (z) => this.zoomAt(z, this.vw / 2, this.vh / 2) },
      previewZoom: { out: () => this.pvZoomStep(-1), in: () => this.pvZoomStep(1), fit: () => this.pvFit(), actual: () => this.pvActual(), set: (z) => this.pvZoomAt(z, this.pvW / 2, this.pvH / 2) },
      onLink: () => this.pvZoomAt(this.view.z, this.pvW / 2, this.pvH / 2, true),
    });
    const stage = h('canvas', { id: 'sheetanim' }) as HTMLCanvasElement; this.bindPreview(stage);
    host.replaceChildren(h('div', { class: 'ss-stage' }, stage)); SheetSplit.barHost?.replaceChildren(ctl.bar);
    const sync = () => {
      const P2 = this.pv || {}; ctl.play.innerHTML = icon(P2.playing ? 'pause' : 'play', 15); ctl.loop.classList.toggle('on', this.previewMode() !== 'once');
      const has = this.sel.size > 0, on = !!P2.selOnly && has;
      ctl.picked.classList.toggle('dis', !has); ctl.picked.classList.toggle('on', on);
      ctl.picked.title = !has ? 'Play only the picked cells (pick cells on the sheet first)' : on ? `Playing the ${this.sel.size} picked cell${this.sel.size === 1 ? '' : 's'} — click to play them all again` : `Play only the ${this.sel.size} picked cell${this.sel.size === 1 ? '' : 's'}`;
    };
    this.onPlay.clear(); this.onPlay.add(sync); this.pvSetPB = () => this.onPlay.forEach(f => f()); sync();
    this.pvUI = { counter: ctl.counter, sheetZoom: ctl.sheetZoomBox, previewZoom: ctl.previewZoomBox };
  },
  /** The Export section: one big button. It opens the Export window (io/export-panel.ts) with the sheet shown, and every option. */
  exportUI(host: HTMLElement) {
    host.innerHTML = '';
    const big = h('button', { class: 'btn primary xp-open', title: 'Choose what to export, see the sheet, and save it (Ctrl+E)', onclick: () => openExportPanel() }, h('span', { html: icon('download', 16) }), 'Export…');
    host.append(h('div', { class: 'xp-bar' }, big));
  },
  /** The picked cells changed: the Export window reads them when it opens, so there is nothing to refresh here. */
  panelExport() { /* the Export section is one button */ },
  /** The clip list: a name, its frames, whether it loops. */
  clipRows(row) {
    const s = this.cfg(), max = s.source === 'seq' ? Math.max(0, this.seq.length - 1) : frames() - 1, kids: any[] = [];
    if (!s.clips.length) kids.push(h('div', { class: 'unit', style: 'line-height:1.4;margin-bottom:6px' }, 'Name stretches of frames — idle, hover, click — and the Roblox Lua gets each one’s frame numbers and a play() function.'));
    s.clips.forEach((c, i) => {
      const others = () => s.clips.filter((_, j) => j !== i).map(o => o.name);
      const cells = clipCells(c, this.plan ? this.plan.frames : this.srcFrames());
      kids.push(h('div', { class: 'cliprow' },
        h('i', { class: 'clipdot', style: `background:hsl(${clipHue(c.name)} 75% 55%)` }),
        textField({ value: c.name, width: 78, title: 'Clip name (letters, digits and _ for the Lua)', clean: t => clipName(t, others()), onChange: v => { c.name = v; if (this.pv?.clip) this.pv.clip = 'all'; commit('Rename clip'); this.panel(); } }),
        numInput({ value: c.start, min: 0, max, int: true, width: 42, dec: 0, title: 'First frame', onChange: v => { c.start = Math.min(v, c.end); commit('Clip frames'); this.panel(); } }),
        h('span', { class: 'unit' }, 'to'),
        numInput({ value: c.end, min: 0, max, int: true, width: 42, dec: 0, title: 'Last frame', onChange: v => { c.end = Math.max(v, c.start); commit('Clip frames'); this.panel(); } }),
        checkField({ label: 'Loop', value: c.loop, onChange: v => { c.loop = v; commit('Clip loop'); this.rebuild(); } }),
        h('button', { class: 'btn sm', title: 'Remove this clip', onclick: () => { s.clips.splice(i, 1); commit('Remove clip'); this.panel(); } }, '✕')));
      kids.push(h('div', { class: 'unit clipnote' }, cells ? `Sheet frames ${cells[0] + 1}–${cells[1] + 1}` : 'No frames of this clip are on the sheet (outside the range, or skipped).'));
    });
    kids.push(h('div', { style: 'display:flex;gap:6px;margin-top:4px' }, h('button', { class: 'btn sm', onclick: () => this.addClip() }, 'Add clip'), h('span', { class: 'unit', style: 'align-self:center' }, 'Frames are numbered like the range above.')));
    return kids;
  },
  /** Empty and repeated frames, with a way to take them out. */
  checkRows(row) {
    const s = this.cfg(), f = this.flagged(), kids: any[] = [];
    kids.push(row('', checkField({ label: 'Mark them on the sheet', value: this.checkOn(), onChange: v => { s.checkFlags = v; this.draw(); } })));
    if (!f.empty.length && !f.same.length) { kids.push(h('div', { class: 'okline' }, h('span', { class: 'b' }), h('span', null, 'No empty or repeated frames.'))); return kids; }
    const pick = (list: number[]) => { const p = this.plan; this.pickCells(new Set(list.map(fr => p.frames.indexOf(fr)).filter(i => i >= 0))); };
    const timing = { v: true };
    if (f.empty.length) kids.push(h('div', { class: 'okline warn' }, h('span', { class: 'b' }), h('span', null, `${f.empty.length} empty frame${f.empty.length === 1 ? '' : 's'}: ${this.listFrames(f.empty)}`)), h('div', { class: 'chkbtns' }, h('button', { class: 'btn sm', onclick: () => pick(f.empty) }, 'Select'), h('button', { class: 'btn sm primary', onclick: () => this.removeFlagged({ empty: true }) }, 'Remove empty')));
    if (f.same.length) kids.push(h('div', { class: 'okline warn' }, h('span', { class: 'b' }), h('span', null, `${f.same.length} frame${f.same.length === 1 ? ' repeats' : 's repeat'} an earlier one: ${this.listFrames(f.same)}`)), checkField({ label: 'Keep the timing (hold the earlier frame longer)', title: 'A repeat that follows its twin becomes a longer hold instead of being cut, so the animation lasts as long as before. Other repeats stay.', value: true, onChange: v => { timing.v = v; } }), h('div', { class: 'chkbtns' }, h('button', { class: 'btn sm', onclick: () => pick(f.same) }, 'Select'), h('button', { class: 'btn sm primary', onclick: () => this.removeFlagged({ same: true, keepTiming: timing.v }) }, 'Remove repeats')));
    return kids;
  },
  listFrames(list: number[]) { const n = list.slice(0, 8).join(', '); return list.length > 8 ? `${n}, … (+${list.length - 8})` : n; },
  /** The Cells section: what the picked cells can do, and what has been skipped or held. */
  selUI() {
    const el = $('#sheetsel'); if (!el) return; el.innerHTML = ''; const s = this.cfg(), n = this.sel.size, held = Object.keys(s.hold).length, skipped = s.skip.length;
    if (!n) el.append(h('div', { class: 'unit', style: 'line-height:1.4' }, h('b', null, 'Click'), ' a cell to pick it, ', h('b', null, 'Ctrl+click'), ' to add or drop one, ', h('b', null, 'Shift+click'), ' to pick a run (or drag a box). Then export only those, skip them, or hold them longer.'));
    else {
      const hold = numInput({ value: 2, min: 1, max: MAX_HOLD, int: true, width: 44, dec: 0, title: 'How many ticks each picked frame lasts (1 = normal)' });
      el.append(h('div', { style: 'margin-bottom:6px' }, `${n} cell${n === 1 ? '' : 's'} picked`),
        h('div', { class: 'chkbtns' }, h('button', { class: 'btn sm', title: 'Take the picked frames off the sheet', onclick: () => this.selAction('skip') }, 'Skip these')),
        h('div', { class: 'chkbtns', style: 'align-items:center' }, h('span', { class: 'unit' }, 'Hold ×'), hold, h('button', { class: 'btn sm', title: 'The cell stays on the sheet once; it just lasts longer when played', onclick: () => this.selAction('hold', Math.round(+hold.value) || 1) }, 'Apply')),
        h('div', { class: 'chkbtns' }, s.layout === 'grid' ? h('button', { class: 'btn sm', onclick: () => this.selAction('clip') }, 'Make a clip') : null, h('button', { class: 'btn sm', onclick: () => this.selAction('clear') }, 'Clear')));
    }
    if (skipped || held) el.append(h('div', { class: 'chkbtns', style: 'margin-top:6px;align-items:center' }, skipped ? h('button', { class: 'btn sm', onclick: () => { s.skip = []; commit('Restore frames'); this.panel(); } }, `Restore ${skipped} skipped`) : null, held ? h('button', { class: 'btn sm', onclick: () => { s.hold = {}; commit('Clear holds'); this.panel(); } }, `Clear ${held} hold${held === 1 ? '' : 's'}`) : null));
  },
  panelStatus() {
    const el = $('#sheetstatus'); if (!el || !this.plan) return; const p = this.plan, s = this.cfg(); el.innerHTML = '';
    const line = (cls, txt) => h('div', { class: 'okline ' + cls }, h('span', { class: 'b' }), h('span', null, txt));
    if (p.mode === 'grid') {
      const N = p.frames.length, cap = p.capPerSheet, pct = Math.min(1, N / Math.max(1, cap));
      el.append(h('div', { style: 'display:flex;justify-content:space-between;margin-bottom:4px' }, h('span', null, `${N} frames`), h('span', { class: 'unit' }, `${cap} fit on one ${sheetMax(s).join('×')} sheet at ${p.fw}×${p.fh}`)), h('div', { class: 'meter' + (N > cap ? ' over' : '') }, h('i', { style: `width:${pct * 100}%` })));
      if (!N) el.append(line('bad', 'No frames to export.'));
      else if (p.tooBig) el.append(line('bad', `A single frame (${p.cellW}×${p.cellH} with padding) is bigger than the ${sheetMax(s).join('×')} sheet. Make the frame size smaller.`));
      else if (N <= cap) el.append(line('', `Fits on one ${p.W}×${p.H} sheet (${p.cols} × ${p.rows} grid).`));
      else if (s.split) el.append(line('warn', `Split into ${p.sheets.length} sheets of up to ${cap} frames. To fit one sheet: use every ${Math.ceil(N / cap * s.step)} frames, or a frame size around ${Math.floor(p.fw * Math.sqrt(cap / N))}px.`));
      else if (p.overLimit) el.append(line('bad', `Sheet is ${p.W}×${p.H}: bigger than ${sheetMax(s).join('×')}, so Roblox will downscale it. Turn on splitting or reduce frames/size.`));
      const tiers = [32, 64, 128, 256].map(v => { const c = Math.floor(sheetMax(s)[0] / (v + 2 * s.pad)) * Math.floor(sheetMax(s)[1] / (v + 2 * s.pad)); return `${v}px: ${c}`; }).join(' · ');
      el.append(h('div', { class: 'unit', style: 'margin-top:6px' }, `Square frames per ${sheetMax(s).join('×')} sheet — ${tiers}`));
    } else {
      const g = p.g, cap = p.cap, n = p.all.length;
      el.append(h('div', { style: 'display:flex;justify-content:space-between;margin-bottom:4px' }, h('span', null, `${n} source frames → ${Math.min(n, cap)} cells`), h('span', { class: 'unit' }, `Grid${g}x${g}`)), h('div', { class: 'meter' + (n > cap && !s.resample ? ' over' : '') }, h('i', { style: `width:${Math.min(1, n / cap) * 100}%` })));
      if (s.resample && n !== cap) el.append(line('warn', `Resampled ${n} frames to ${cap} so every cell is used.`));
      else if (p.overflow) el.append(line('bad', `Only the first ${cap} frames fit. Use a bigger grid, every ${Math.ceil(n / cap)} frames, or resampling.`));
      else if (p.under) el.append(line('warn', `${cap - n} empty cells — particles will show blank frames. Turn on resampling or use a smaller grid.`));
      else el.append(line('', `Flipbook ready: ${s.flipSize}×${s.flipSize}, ParticleFlipbookLayout.Grid${g}x${g}.`));
      el.append(h('div', { class: 'unit', style: 'margin-top:6px' }, `Each cell is ${p.cellW}px; frames are ${p.fw}×${p.fh}.`));
    }
    const pg = $('#sheetpages'); if (pg) { pg.innerHTML = ''; if (this.sheets.length > 1) { pg.append(h('span', { class: 'unit' }, 'Sheet')); this.sheets.forEach((_, i) => pg.append(h('div', { class: 'chip' + (i === s.page ? ' on' : ''), onclick: () => { s.page = i; this.draw(); this.panelStatus(); } }, i + 1))); } }
  },

  /* ---------- the cell under the pointer, picking cells, playback ---------- */
  /** The frame whose cell is under the pointer. `nearest`: while dragging, the closest cell of the shown sheet. */
  cellAt(ev, nearest = false) {
    const g = this.geo, p = this.plan, c = $('#sheetview'); if (!g || !p || !c) return null; const r = c.getBoundingClientRect(), x = (ev.clientX - r.left - g.ox) / g.z, y = (ev.clientY - r.top - g.oy) / g.z;
    const meta = p.sheets[g.page]; if (!meta || !meta.count) return null;
    let col = Math.floor(x / p.cellW), row = Math.floor(y / p.cellH);
    if (nearest) { col = clamp(col, 0, p.cols - 1); row = clamp(row, 0, Math.ceil(meta.count / p.cols) - 1); }
    else if (x < 0 || y < 0 || col >= p.cols) return null;
    let j = row * p.cols + col;
    if (j >= meta.count) { if (!nearest) return null; j = meta.count - 1; }
    return g.page * p.perSheet + j;
  },
  /** Cell indexes in play order for what the preview plays now (all frames, or one clip), holds repeating. */
  playList(): number[] {
    if (this.pl) return this.pl; const s = this.cfg(), p = this.plan; if (!p) return [];
    const V = this.pv || {}, c = V.clip && V.clip !== 'all' ? s.clips.find(k => k.name === V.clip) : null, range = c ? clipCells(c, p.frames) : null;
    const all = playList(p.frames, p.mode === 'flipbook' ? { hold: {} } : s, range), only = V.selOnly && this.sel.size ? all.filter(i => this.sel.has(i)) : all;
    return (this.pl = only.length ? only : all);
  },
  /** Play only the picked cells (needs some picked), or all of them again. */
  togglePicked() {
    const V = this.pv = this.pv || {}; if (!this.sel.size) { toast('Pick cells on the sheet first'); return; }
    V.selOnly = !V.selOnly; this.restartList(); if (this.pvSetPB) this.pvSetPB();
  },
  /** The list of cells that play changed: start it from its first cell. */
  restartList() { const V = this.pv || {}; this.pl = null; V.frame = 0; V.pos = 0; V.acc = 0; V.t0 = null; const l = this.playList(); if (l.length) { this.pvCell = l[0]; this.draw(); } },
  /** The clip the preview is limited to, if any. */
  pvClip(): Clip | null { const V = this.pv || {}; return V.clip && V.clip !== 'all' ? this.cfg().clips.find(k => k.name === V.clip) || null : null; },
  togglePlay() {
    const V = this.pv = this.pv || {}; V.playing = !V.playing;
    if (V.playing) { const n = this.playList().length; V.pos = this.previewMode() === 'once' && V.frame >= n - 1 ? 0 : Math.round(V.frame || 0); V.acc = 0; }
    if (this.pvSetPB) this.pvSetPB();
  },
  previewMode() { const c = this.pvClip(), V = this.pv || {}; return c ? (c.loop ? 'loop' : 'once') : V.mode; },
  /** Step the preview to the previous (-1) or next (+1) cell. */
  stepCell(d: number) { const l = this.playList(); if (!l.length) return; const V = this.pv || {}, cur = l[clamp(Math.round(V.frame || 0), 0, l.length - 1)], cells = [...new Set(l)], at = cells.indexOf(cur); this.showFrame(cells[clamp(at + d, 0, cells.length - 1)]); },
  /** Step by several cells (Shift+arrow: 10). */
  stepBy(n: number) { const l = this.playList(); if (!l.length) return; const V = this.pv || {}, cells = [...new Set(l)], at = cells.indexOf(l[clamp(Math.round(V.frame || 0), 0, l.length - 1)]); this.showFrame(cells[clamp(at + n, 0, cells.length - 1)]); },
  /** Loop on / off for what plays: the clip's own setting while a clip plays, otherwise Loop ↔ Play once. */
  toggleLoop() {
    const V = this.pv = this.pv || {}, c = this.pvClip();
    if (c) { c.loop = !c.loop; commit('Clip loop'); } else V.mode = V.mode === 'once' ? 'loop' : 'once';
    V.t0 = null; this.panel(); toast(this.previewMode() === 'once' ? 'Play once' : 'Loop playback');
  },
  goEdge(last: boolean) { const l = this.playList(); if (l.length) this.showFrame(last ? l[l.length - 1] : l[0]); },
  showClipStart() { const l = this.playList(); if (l.length) { this.pvCell = l[0]; } this.draw(); },
  /** Show cell `i` in the preview, outline it on the sheet and move the playhead to it (this stops playback). */
  showFrame(i: number) {
    const V = this.pv = this.pv || {}; let l = this.playList(), k = l.indexOf(i);
    if (k < 0 && V.clip && V.clip !== 'all') { V.clip = 'all'; this.pl = null; l = this.playList(); k = l.indexOf(i); this.panel(); }
    V.playing = false; V.frame = Math.max(0, k); V.pos = V.frame; if (this.pvSetPB) this.pvSetPB(); this.pvCell = i; this.draw();
    const s = this.cfg(), p = this.plan, f = p.frames && p.frames[i]; if (s.source !== 'seq' && f != null) { const fr = typeof f === 'number' ? f : (f.f ?? f.frame ?? f.t * P.fps); if (isFinite(fr)) setTime(fr / P.fps); }
  },
  /** Click a cell, or press and drag the pink box across the sheet to run through the frames by hand.
   *  Wheel zooms and pans like the canvas; Space+drag or the middle button pans; Shift+drag picks cells. */
  bindView(c) {
    if (c._bound) return;
    c._bound = true;
    type D = { id: number; kind: 'cell' | 'pan' | 'band'; sx: number; sy: number; px: number; py: number; moved: boolean; base: Set<number> };
    let drag: D | null = null, last = -1;
    const rel = (ev) => { const r = c.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
    c.addEventListener('wheel', (ev) => this.wheel(ev), { passive: false });
    c.addEventListener('contextmenu', (ev) => ev.preventDefault());
    c.addEventListener('pointerdown', (ev) => {
      const [sx, sy] = rel(ev);
      if (ev.button === 1 || (ev.button === 0 && (Keys.space || S.tool === 'hand'))) {
        ev.preventDefault(); this.draw(); c.setPointerCapture(ev.pointerId); Keys.spaceUsed = true;
        drag = { id: ev.pointerId, kind: 'pan', sx, sy, px: this.view.px, py: this.view.py, moved: false, base: new Set() }; c.style.cursor = 'grabbing'; return;
      }
      if (ev.button !== 0) return;
      // Shift or Ctrl: a click picks (a run / one more); dragging out a box picks everything it touches.
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
        ev.preventDefault(); c.setPointerCapture(ev.pointerId);
        drag = { id: ev.pointerId, kind: 'band', sx, sy, px: 0, py: 0, moved: false, base: new Set(this.sel) };
        return;
      }
      // A plain click picks just that cell (and shows it); clicking away from the cells picks nothing.
      const i = this.cellAt(ev); if (i == null) { if (this.sel.size) this.pickCells(new Set()); return; }
      ev.preventDefault(); c.setPointerCapture(ev.pointerId); drag = { id: ev.pointerId, kind: 'cell', sx, sy, px: 0, py: 0, moved: false, base: new Set() }; last = i; c.style.cursor = 'grabbing'; c.title = '';
      this.pickCells(new Set([i]), i); this.showFrame(i);
    });
    c.addEventListener('pointermove', (ev) => {
      const [sx, sy] = rel(ev);
      if (drag && drag.id === ev.pointerId) {
        if (drag.kind === 'pan') { this.view.px = drag.px + sx - drag.sx; this.view.py = drag.py + sy - drag.sy; this.view.fit = false; this.draw(); return; }
        if (drag.kind === 'band') {
          if (!drag.moved && Math.hypot(sx - drag.sx, sy - drag.sy) < 4) return; drag.moved = true;
          this.band = { x0: drag.sx, y0: drag.sy, x1: sx, y1: sy };
          const next = (ev.ctrlKey || ev.metaKey) ? new Set(drag.base) : new Set<number>(), b = this.band, lo = [Math.min(b.x0, b.x1), Math.min(b.y0, b.y1)], hi = [Math.max(b.x0, b.x1), Math.max(b.y0, b.y1)], p = this.plan, meta = p.sheets[this.geo.page];
          for (let k = 0; k < meta.count; k++) { const gi = meta.start + k, r = this.cellRect(gi); if (r && r.x < hi[0] && r.x + r.w > lo[0] && r.y < hi[1] && r.y + r.h > lo[1]) next.add(gi); }
          this.pickCells(next); return;
        }
        const i = this.cellAt(ev, true); if (i != null && i !== last) { last = i; this.pickCells(new Set([i]), i); this.showFrame(i); } return;
      }
      const i = this.cellAt(ev), on = i != null && i === this.pvCell && this.pv?.hl !== false;
      c.style.cursor = Keys.space || S.tool === 'hand' ? 'grab' : ev.shiftKey ? 'crosshair' : i == null ? 'default' : on ? 'grab' : 'pointer';
      c.title = i == null ? '' : `Frame ${i + 1} — click to pick it, Ctrl+click to add or drop one, Shift+click to pick a run, drag to run through the frames`;
    });
    const end = (ev) => {
      if (!drag || drag.id !== ev.pointerId) return;
      const d = drag; drag = null; c.style.cursor = 'grab';
      if (d.kind === 'band') {
        this.band = null;
        if (!d.moved) { const i = this.cellAt(ev); if (i != null) this.clickCell(i, ev); else if (!(ev.ctrlKey || ev.metaKey || ev.shiftKey) && this.sel.size) this.pickCells(new Set()); }
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('lostpointercapture', end);
  },
  startPreview() {
    cancelAnimationFrame(this.previewRaf);
    let last = performance.now();
    const loop = ts => {
      if (S.mode !== 'sheet') return;
      const c = $('#sheetanim'), p = this.plan, V = this.pv || {}; if (c && p && this.sheets.length) {
        const s = this.cfg(), list = this.playList(), n = list.length || 1;
        const real = p.mode === 'flipbook' ? p.frames.length / Math.max(1e-6, p.all.length * s.step / P.fps) : s.source === 'seq' ? P.fps : P.fps / Math.max(1, s.step), fps = V.fps > 0 ? V.fps : real;
        const lab = $('#sheetpvfps'); if (lab) lab.textContent = V.fps > 0 ? `(real ${fmtNum(real, 1)})` : `(real speed ${fmtNum(real, 1)})`;
        if (V.playing) { V.acc = (V.acc || 0) + (ts - last) / 1000 * fps; const steps = Math.floor(V.acc); if (steps) { V.acc -= steps; V.pos = (V.pos || 0) + steps; } }
        last = ts;
        const mode = this.previewMode(), per = mode === 'pingpong' ? Math.max(1, 2 * n - 2) : n; let k = V.playing ? (V.pos || 0) : V.frame;
        if (V.playing) { if (mode === 'once' && k >= n - 1) { k = n - 1; V.playing = false; V.frame = k; if (this.pvSetPB) this.pvSetPB(); } else k = k % per; if (mode === 'pingpong' && k >= n) k = per - k; V.frame = k; }
        const kk = clamp(Math.round(V.frame || 0), 0, n - 1), i = list.length ? list[kk] : 0;
        const si = Math.floor(i / p.perSheet), j = i % p.perSheet, col = j % p.cols, row = Math.floor(j / p.cols), sh = this.sheets[si];
        // The frame at the preview's zoom; fitted, it takes whole-number steps when bigger than 100%, so pixels stay crisp.
        const d = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
        if (W && H) {
          if (c.width !== Math.round(W * d) || c.height !== Math.round(H * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
          this.pvW = W; this.pvH = H;
          const pv = this.pview, sc = this.pvZ(), w = Math.round(p.fw * sc), hh = Math.round(p.fh * sc), ox = Math.round((W - w) / 2 + (pv.fit ? 0 : pv.px)), oy = Math.round((H - hh) / 2 + (pv.fit ? 0 : pv.py));
          const x = cx(c); x.setTransform(d, 0, 0, d, 0, 0); x.fillStyle = cssVar('paste'); x.fillRect(0, 0, W, H);
          sheetBg(x, ox, oy, w, hh, 10); x.imageSmoothingEnabled = sc < 1;
          if (sh) x.drawImage(sh, col * p.cellW + (p.cellW - p.fw) / 2, row * p.cellH + (p.cellH - p.fh) / 2, p.fw, p.fh, ox, oy, w, hh);
          x.strokeStyle = 'rgba(0,0,0,.6)'; x.strokeRect(ox - .5, oy - .5, w + 1, hh + 1);
          x.fillStyle = cssVar('dim'); x.font = '11px system-ui'; x.textAlign = 'center'; x.fillText(`${p.fw} × ${p.fh} px · shown at ${Math.round(sc * 100)}%`, W / 2, 16); x.textAlign = 'left';
        }
        const ui = this.pvUI; if (ui) {
          ui.counter.textContent = `${i + 1} / ${p.frames.length}`;
          const show = (box: HTMLInputElement, z: number) => { if (box && document.activeElement !== box) { const t = String(Math.round(z * 100)); if (box.value !== t) { box.value = t; box.dataset.v = t; } } };
          show(ui.sheetZoom, this.view.z); show(ui.previewZoom, this.pvZ());
        }
        if (i !== this.pvCell) { this.pvCell = i; if (V.hl !== false) this.draw(); }
      }
      this.previewRaf = requestAnimationFrame(loop);
    };
    this.previewRaf = requestAnimationFrame(loop);
  },
  async addSeqFiles(files) {
    const list = [...files].filter(f => /^image\//.test(f.type)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const f of list) { const url = await readFileAs(f); const img = new Image(); await new Promise(r => { img.onload = r; img.onerror = r; img.src = url; }); if (img.naturalWidth) this.seq.push({ name: f.name, img }); }
    const s = this.cfg(); s.source = 'seq';
    if (this.seq[0]) { const w = this.seq[0].img.naturalWidth, hh = this.seq[0].img.naturalHeight; if (!P.sheet._seqSized) { s.fw = w; s.fh = hh; P.sheet._seqSized = true; } }
    toast(`${list.length} image${list.length === 1 ? '' : 's'} added`); this.panel();
  },
};
