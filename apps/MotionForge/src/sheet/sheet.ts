import { setTime } from '../anim/playback';
import { commit } from '../core/history';
import { P } from '../core/model/project';
import { $, clamp, cx, fmtNum, h, mkCanvas } from '../core/util';
import { Exporter } from '../io/exporter';
import { readFileAs } from '../io/persistence';
import { drawBackdrop } from '../render/backdrop';
import { renderFrameCanvas } from '../render/draw';
import { defSheet, fitFrameSize } from './sheet-layout';
import { S, frames, tf } from '../state/app-state';
import { dd } from '../ui/components/dropdown-field';
import { numInput } from '../ui/components/number-input';
import { sizePair } from '../ui/components/size-pair';
import { toast } from '../ui/components/toast';
import { icon } from '../ui/icons';
import { Props } from '../ui/properties/panel';
import { cssVar } from '../ui/theme';
import { KINDS, canPickFolders, openFiles } from '../io/files';


export const Sheet = {
  seq: [], sheets: [], plan: null, cache: new Map(), cacheSig: '', zoom: 1, previewRaf: 0, dirty: true,
  cfg() { if (!P.sheet) P.sheet = defSheet(); const s = P.sheet, d = defSheet(); for (const k in d) if (!(k in s)) s[k] = d[k]; const F = frames(); s.end = clamp(s.end, 0, F - 1); s.start = clamp(s.start, 0, s.end); return s; },
  srcFrames() {
    const s = this.cfg();
    if (s.source === 'seq') return this.seq.map((_, i) => i);
    const out: any[] = []; for (let f = s.start; f <= s.end; f += Math.max(1, s.step)) out.push(f); return out;
  },
  srcSize() { return this.cfg().source === 'seq' && this.seq[0] ? [this.seq[0].img.naturalWidth, this.seq[0].img.naturalHeight] : [P.w, P.h]; },
  /* compute layout */
  layout() {
    const s = this.cfg(); let list = this.srcFrames();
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
    const maxCols = Math.max(1, Math.floor(s.max / cw)), maxRows = Math.max(1, Math.floor(s.max / ch));
    let cols = s.cols > 0 ? Math.min(s.cols, maxCols) : Math.min(maxCols, Math.max(1, Math.ceil(Math.sqrt(N * ch / cw))));
    cols = Math.max(1, Math.min(cols, Math.max(1, N)));
    const capPerSheet = cols * maxRows, tooBig = cw > s.max || ch > s.max;
    let perSheet = capPerSheet, nSheets = Math.max(1, Math.ceil(N / perSheet));
    if (!s.split) { perSheet = N; nSheets = 1; }
    const sheets: any[] = [];
    for (let i = 0; i < nSheets; i++) {
      const count = Math.min(perSheet, N - i * perSheet), rows = Math.max(1, Math.ceil(count / cols));
      let w = cols * cw, hh = rows * ch; if (s.pow2) { w = pow2(w); hh = pow2(hh); }
      sheets.push({ w, h: hh, start: i * perSheet, count });
    }
    const maxPossible = maxCols * maxRows;
    return { mode: 'grid', frames: list, all: list, cols, rows: Math.ceil(Math.min(perSheet, N) / cols), cellW: cw, cellH: ch, fw, fh, perSheet, capPerSheet, maxPossible, sheets, W: sheets[0].w, H: sheets[0].h, tooBig, overLimit: !s.split && (sheets[0].w > s.max || sheets[0].h > s.max) };
  },
  sig() { return JSON.stringify([P.layers, P.w, P.h, P.fps, P.bg, P.duration]) + this.seq.length; },
  frameImage(f, w, hh) {
    const s = this.cfg();
    if (s.source === 'seq') { const it = this.seq[f]; if (!it) return mkCanvas(w, hh); const c = mkCanvas(w, hh), x = cx(c); x.imageSmoothingQuality = 'high'; x.drawImage(it.img, 0, 0, w, hh); return c; }
    const sg = this.sig(); if (sg !== this.cacheSig) { this.cache.clear(); this.cacheSig = sg; }
    const key = f + '|' + w + 'x' + hh; let c = this.cache.get(key);
    if (!c) { c = renderFrameCanvas(tf(f), w, hh); this.cache.set(key, c); if (this.cache.size > 600) this.cache.delete(this.cache.keys().next().value); }
    return c;
  },
  renderSheets(plan = this.layout()) {
    const s = this.cfg();
    return plan.sheets.map(sh => {
      const c = mkCanvas(sh.w, sh.h), x = cx(c);
      for (let i = 0; i < sh.count; i++) {
        const f = plan.frames[sh.start + i], col = i % plan.cols, row = Math.floor(i / plan.cols);
        const img = this.frameImage(f, plan.fw, plan.fh);
        const ox = col * plan.cellW + (plan.cellW - plan.fw) / 2, oy = row * plan.cellH + (plan.cellH - plan.fh) / 2;
        x.drawImage(img, Math.round(ox), Math.round(oy));
      }
      return c;
    });
  },
  rebuild() { this.plan = this.layout(); this.sheets = this.renderSheets(this.plan); const s = this.cfg(); s.page = clamp(s.page, 0, this.sheets.length - 1); this.draw(); this.panelStatus(); },
  /* ---------- big view ---------- */
  resize() { const c = $('#sheetview'); if (!c) return; const r = $('#viewport').getBoundingClientRect(), d = devicePixelRatio || 1; c.width = Math.max(1, r.width * d); c.height = Math.max(1, r.height * d); this.draw(); },
  draw() {
    const c = $('#sheetview'); if (!c || S.mode !== 'sheet') return; const x = cx(c), d = devicePixelRatio || 1, W = c.width / d, H = c.height / d;
    x.setTransform(d, 0, 0, d, 0, 0); x.fillStyle = cssVar('paste'); x.fillRect(0, 0, W, H);
    const s = this.cfg(), sh = this.sheets[s.page]; if (!sh || !this.plan) return;
    const z = Math.min((W - 60) / sh.width, (H - 70) / sh.height, 4), w = sh.width * z, hh = sh.height * z, ox = Math.round((W - w) / 2), oy = Math.round((H - hh) / 2) + 8;
    this.geo = { ox, oy, z, page: s.page };
    this.bindView(c);
    x.save(); x.beginPath(); x.rect(ox, oy, w, hh); x.clip();
    drawBackdrop(x, ox, oy, w, hh, 10);
    x.imageSmoothingEnabled = z < 1; x.drawImage(sh, ox, oy, w, hh);
    if (s.grid) {
      const p = this.plan, meta = p.sheets[s.page]; x.strokeStyle = 'rgba(123,97,255,.85)'; x.lineWidth = 1;
      for (let i = 0; i < (p.mode === 'flipbook' ? p.cap : meta.count); i++) { const col = i % p.cols, row = Math.floor(i / p.cols); x.strokeRect(ox + col * p.cellW * z + .5, oy + row * p.cellH * z + .5, p.cellW * z - 1, p.cellH * z - 1); }
      x.fillStyle = 'rgba(123,97,255,.9)'; x.font = '10px system-ui';
      if (p.cellW * z > 26) for (let i = 0; i < meta.count; i++) { const col = i % p.cols, row = Math.floor(i / p.cols); x.fillText(String(meta.start + i + 1), ox + col * p.cellW * z + 3, oy + row * p.cellH * z + 11); }
    }
    const V = this.pv, p0 = this.plan; if (V && V.hl !== false && this.pvCell != null && p0.perSheet) { const si = Math.floor(this.pvCell / p0.perSheet), j = this.pvCell % p0.perSheet; if (si === s.page) { const col = j % p0.cols, row = Math.floor(j / p0.cols); x.strokeStyle = '#ff4fa3'; x.lineWidth = 2; x.strokeRect(ox + col * p0.cellW * z + 1, oy + row * p0.cellH * z + 1, p0.cellW * z - 2, p0.cellH * z - 2); x.lineWidth = 1; } }
    x.restore();
    x.strokeStyle = 'rgba(0,0,0,.6)'; x.strokeRect(ox - .5, oy - .5, w + 1, hh + 1);
    x.fillStyle = cssVar('dim'); x.font = '11px system-ui'; x.textAlign = 'center';
    x.fillText(`${this.sheets.length > 1 ? `Sheet ${s.page + 1} of ${this.sheets.length} · ` : ''}${sh.width} × ${sh.height} px${z !== 1 ? ` · shown at ${Math.round(z * 100)}%` : ''}`, W / 2, oy - 10); x.textAlign = 'left';
  },
  /* ---------- side panel ---------- */
  panel() {
    const host = $('#sheetpanel'); host.innerHTML = ''; const s = this.cfg();
    const up = (k, v, rebuildPanel) => { s[k] = v; commit('Sheet settings'); if (rebuildPanel) this.panel(); else this.rebuild(); };
    const seg = (k, opts) => dd(opts, s[k], v => up(k, typeof s[k] === 'number' ? +v : v, true));
    const row = (label, ...kids) => h('div', { class: 'prow', style: 'grid-template-columns:0 92px 1fr' }, h('span'), h('div', { class: 'pl' }, label), h('div', { class: 'pv', style: 'flex-wrap:wrap' }, ...kids));
    const sec = (t, id, kids) => Props.section(t, 'sheet-' + id, kids);
    const F = frames();
    // source
    const srcKids = [row('Frames from', seg('source', [['comp', 'Animation'], ['seq', 'PNG sequence']]))];
    if (s.source === 'comp') {
      srcKids.push(row('Range', numInput({ value: s.start, min: 0, max: F - 1, int: true, width: 50, dec: 0, onChange: v => up('start', Math.min(v, s.end), true) }), h('span', { class: 'unit' }, 'to'), numInput({ value: s.end, min: 0, max: F - 1, int: true, width: 50, dec: 0, onChange: v => up('end', Math.max(v, s.start), true) }), h('button', { class: 'btn sm', onclick: () => { s.start = 0; s.end = F - 1; commit('Sheet range'); this.panel(); } }, 'All')));
      srcKids.push(row('Every', numInput({ value: s.step, min: 1, max: 60, int: true, width: 44, dec: 0, onChange: v => up('step', v, true) }), h('span', { class: 'unit' }, `frame${s.step > 1 ? 's' : ''} → plays at ${fmtNum(P.fps / s.step, 2)} fps`)));
    } else {
      const list = h('div', { class: 'seqlist' }, this.seq.length ? this.seq.map((f, i) => h('div', null, `${i + 1}. ${f.name}`)) : h('div', null, 'No images yet'));
      srcKids.push(h('div', { style: 'display:flex;gap:6px;margin:4px 0' }, h('button', { class: 'btn sm primary', onclick: async () => { const files = await openFiles('Add frames', KINDS.images, true); if (files.length) this.addSeqFiles(files); } }, 'Add images…'), h('button', { class: 'btn sm', onclick: () => { this.seq = []; this.panel(); } }, 'Clear')), list, h('div', { class: 'unit', style: 'margin-top:4px' }, 'Sorted by file name. You can also drop PNGs here while in Sheet mode.'));
    }
    host.append(sec('Frames', 'src', srcKids));
    // layout
    const lay = [row('Layout', seg('layout', [['grid', 'Grid (ImageLabel)'], ['flipbook', 'Particle flipbook']])), h('div', { class: 'unit', style: 'margin:-2px 0 4px 92px;line-height:1.4' }, s.layout === 'grid' ? 'For ImageLabels / ImageButtons (any frame count, any size).' : 'For ParticleEmitter flipbooks: square texture, 2×2 / 4×4 / 8×8 grid.')];
    if (s.layout === 'grid') {
      const [fw, lk, fh] = sizePair({ w: s.fw, h: s.fh, min: 1, max: 4096, getLock: () => s.lock, setLock: v => { s.lock = v; }, onChange: (a, b) => { s.fw = a; s.fh = b; commit('Frame size'); this.panel(); } });
      const fitBtn = h('button', { class: 'btn sm', title: 'Largest frame size that fits every frame on one sheet', onclick: () => { const [sw, sh] = this.srcSize(); const [a, b] = fitFrameSize(this.srcFrames().length, sw, sh, s.max, s.pad); s.fw = a; s.fh = b; commit('Frame size'); this.panel(); } }, 'Fit 1 sheet');
      const quick = dd([['', 'Size preset…'], ...[32, 48, 64, 96, 128, 192, 256].map(v => [v, v + ' px'])], '', v => { if (!v) return; const [sw, sh] = this.srcSize(); const k = +v / Math.max(sw, sh); s.fw = Math.max(1, Math.round(sw * k)); s.fh = Math.max(1, Math.round(sh * k)); commit('Frame size'); this.panel(); });
      lay.push(row('Frame size', fw, lk, fh), row('', quick, fitBtn));
      lay.push(row('Padding', numInput({ value: s.pad, min: 0, max: 32, int: true, width: 44, dec: 0, onChange: v => up('pad', v, true) }), h('span', { class: 'unit' }, 'px (stops bleeding)')));
      lay.push(row('Columns', numInput({ value: s.cols, min: 0, max: 256, int: true, width: 44, dec: 0, onChange: v => up('cols', v, true) }), h('span', { class: 'unit' }, '0 = automatic')));
      lay.push(row('Max sheet', dd([512, 1024, 2048, 4096].map(v => [v, v + ' px' + (v === 1024 ? ' (Roblox)' : '')]), s.max, v => up('max', +v, true))));
      lay.push(row('', h('label', { class: 'chkl' }, h('input', { type: 'checkbox', checked: s.pow2, onchange: e => up('pow2', e.target.checked, true) }), 'Power-of-two size')), row('', h('label', { class: 'chkl' }, h('input', { type: 'checkbox', checked: s.split, onchange: e => up('split', e.target.checked, true) }), 'Split into several sheets when full')));
    } else {
      lay.push(row('Grid', seg('flipGrid', [[2, '2×2'], [4, '4×4'], [8, '8×8']])));
      lay.push(row('Texture', dd([128, 256, 512, 1024].map(v => [v, `${v} × ${v}`]), s.flipSize, v => up('flipSize', +v, true))));
      lay.push(row('Padding', numInput({ value: s.pad, min: 0, max: 32, int: true, width: 44, dec: 0, onChange: v => up('pad', v, true) }), h('span', { class: 'unit' }, 'px')));
      lay.push(row('', h('label', { class: 'chkl' }, h('input', { type: 'checkbox', checked: s.resample, onchange: e => up('resample', e.target.checked, true) }), `Resample to exactly ${s.flipGrid * s.flipGrid} frames`)));
    }
    host.append(sec('Layout', 'layout', lay));
    // status
    const status = h('div', { id: 'sheetstatus' });
    host.append(sec('Budget', 'budget', [status]));
    // preview
    const pv = h('canvas', { class: 'sprev', id: 'sheetanim' });
    const grid = h('label', { class: 'chkl' }, h('input', { type: 'checkbox', checked: s.grid, onchange: e => { s.grid = e.target.checked; this.draw(); } }), 'Show grid');
    const pages = h('div', { id: 'sheetpages', style: 'display:flex;gap:4px;align-items:center' });
    const V = this.pv = Object.assign({ playing: true, fps: 0, mode: 'loop', size: 150, frame: 0 }, this.pv || {});
    const playB = h('button', { class: 'btn sm', style: 'width:30px' }); const setPB = () => { playB.innerHTML = icon(V.playing ? 'pause' : 'play', 12); }; setPB();
    playB.onclick = () => { V.playing = !V.playing; if (V.playing) { const n = this.plan ? this.plan.frames.length : 1; V.pos = V.mode === 'once' && V.frame >= n - 1 ? 0 : Math.round(V.frame || 0); V.acc = 0; } setPB(); }; this.pvSetPB = setPB;
    const scrub = h('input', { type: 'range', min: 0, max: 0, value: 0, style: 'flex:1;min-width:60px;accent-color:var(--accent)' }); scrub.oninput = () => { V.playing = false; setPB(); V.frame = +scrub.value; V.t0 = null; };
    const fpsIn = numInput({ value: V.fps || 0, min: 0, max: 120, width: 44, dec: 1, onChange: v => { V.fps = v; V.t0 = null; }, title: '0 = the real speed of this export' });
    const counter = h('span', { class: 'unit', id: 'sheetpvcount', style: 'font-variant-numeric:tabular-nums;min-width:52px' });
    const mode = dd([['loop', 'Loop'], ['pingpong', 'Ping-pong'], ['once', 'Play once']], V.mode, v => { V.mode = v; V.t0 = null; }, { style: 'width:96px' });
    const size = dd([['110', 'Small'], ['150', 'Medium'], ['240', 'Large']], String(V.size), v => { V.size = +v; }, { style: 'width:84px' });
    const hl = h('label', { class: 'chkl', title: 'Outline the frame that is playing on the big sheet' }, h('input', { type: 'checkbox', checked: V.hl !== false, onchange: e => { V.hl = e.target.checked; this.draw(); } }), 'Highlight cell');
    this.pvUI = { scrub, counter };
    host.append(sec('Preview (played from the sheet)', 'prev', [h('div', { class: 'sprevbox' }, pv),
      h('div', { class: 'sheetplay', style: 'margin-top:6px' }, playB, scrub, counter),
      h('div', { style: 'display:flex;gap:6px;align-items:center;margin-top:6px;flex-wrap:wrap' }, mode, h('span', { class: 'unit' }, 'FPS'), fpsIn, h('span', { class: 'unit', id: 'sheetpvfps' }, ''), size),
      h('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap' }, grid, hl, pages),
      h('div', { class: 'tipline', style: 'margin:6px 0 0' }, h('b', null, 'This is exactly what Roblox shows:'), ' each frame is cut from the exported sheet, so padding, cropping and resampling are all visible here.')]));
    // export
    const ex = [
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:6px' },
        h('button', { class: 'btn primary', onclick: () => Exporter.sheets() }, 'Export sheet PNG…'),
        h('button', { class: 'btn', onclick: () => Exporter.luaDialog() }, 'Roblox Lua…')),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:6px;margin-top:6px' },
        h('button', { class: 'btn sm', onclick: () => Exporter.sequence('zip') }, 'PNG sequence (.zip)'),
        canPickFolders() ? h('button', { class: 'btn sm', onclick: () => Exporter.sequence('folder') }, 'PNG sequence to folder…') : null),
      h('div', { class: 'unit', style: 'margin-top:6px;line-height:1.4' }, 'The PNG sequence uses the frames and frame size above.')
    ];
    host.append(sec('Export', 'export', ex));
    this.rebuild();
    this.startPreview();
  },
  panelStatus() {
    const el = $('#sheetstatus'); if (!el || !this.plan) return; const p = this.plan, s = this.cfg(); el.innerHTML = '';
    const line = (cls, txt) => h('div', { class: 'okline ' + cls }, h('span', { class: 'b' }), h('span', null, txt));
    if (p.mode === 'grid') {
      const N = p.frames.length, cap = p.capPerSheet, pct = Math.min(1, N / Math.max(1, cap));
      el.append(h('div', { style: 'display:flex;justify-content:space-between;margin-bottom:4px' }, h('span', null, `${N} frames`), h('span', { class: 'unit' }, `${cap} fit on one ${s.max}px sheet at ${p.fw}×${p.fh}`)), h('div', { class: 'meter' + (N > cap ? ' over' : '') }, h('i', { style: `width:${pct * 100}%` })));
      if (!N) el.append(line('bad', 'No frames to export.'));
      else if (p.tooBig) el.append(line('bad', `A single frame (${p.cellW}×${p.cellH} with padding) is bigger than ${s.max}px. Make the frame size smaller.`));
      else if (N <= cap) el.append(line('', `Fits on one ${p.W}×${p.H} sheet (${p.cols} × ${p.rows} grid).`));
      else if (s.split) el.append(line('warn', `Split into ${p.sheets.length} sheets of up to ${cap} frames. To fit one sheet: use every ${Math.ceil(N / cap * s.step)} frames, or a frame size around ${Math.floor(p.fw * Math.sqrt(cap / N))}px.`));
      else if (p.overLimit) el.append(line('bad', `Sheet is ${p.W}×${p.H}: bigger than ${s.max}px, so Roblox will downscale it. Turn on splitting or reduce frames/size.`));
      const tiers = [32, 64, 128, 256].map(v => { const c = Math.floor(s.max / (v + 2 * s.pad)); return `${v}px: ${c * c}`; }).join(' · ');
      el.append(h('div', { class: 'unit', style: 'margin-top:6px' }, `Square frames per ${s.max}px sheet — ${tiers}`));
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
  /** Show frame `i` in the preview, outline it on the sheet and move the playhead to it (this stops playback). */
  showFrame(i: number) {
    const V = this.pv = this.pv || {}; V.playing = false; V.frame = i; V.pos = i; if (this.pvSetPB) this.pvSetPB(); this.pvCell = i; this.draw();
    const s = this.cfg(), p = this.plan, f = p.frames && p.frames[i]; if (s.source !== 'seq' && f != null) { const fr = typeof f === 'number' ? f : (f.f ?? f.frame ?? f.t * P.fps); if (isFinite(fr)) setTime(fr / P.fps); }
  },
  /** Click a cell, or press and drag the pink box across the sheet to run through the frames by hand. */
  bindView(c) {
    if (c._bound) return;
    c._bound = true;
    let drag: number | null = null, last = -1;
    c.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const i = this.cellAt(ev); if (i == null) return;
      ev.preventDefault(); c.setPointerCapture(ev.pointerId); drag = ev.pointerId; last = i; c.style.cursor = 'grabbing'; c.title = '';
      this.showFrame(i);
    });
    c.addEventListener('pointermove', (ev) => {
      if (drag === ev.pointerId) { const i = this.cellAt(ev, true); if (i != null && i !== last) { last = i; this.showFrame(i); } return; }
      const i = this.cellAt(ev), on = i != null && i === this.pvCell && this.pv?.hl !== false;
      c.style.cursor = i == null ? 'default' : on ? 'grab' : 'pointer';
      c.title = i == null ? '' : `Frame ${i + 1} — click to show it, or drag to run through the frames`;
    });
    const end = (ev) => { if (drag !== ev.pointerId) return; drag = null; c.style.cursor = 'grab'; };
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
        const s = this.cfg(), n = p.frames.length || 1, real = s.source === 'seq' ? P.fps : n / Math.max(1e-6, p.all.length * s.step / P.fps), fps = V.fps > 0 ? V.fps : real;
        const lab = $('#sheetpvfps'); if (lab) lab.textContent = V.fps > 0 ? `(real ${fmtNum(real, 1)})` : `(real speed ${fmtNum(real, 1)})`;
        if (V.playing) { V.acc = (V.acc || 0) + (ts - last) / 1000 * fps; const steps = Math.floor(V.acc); if (steps) { V.acc -= steps; V.pos = (V.pos || 0) + steps; } }
        last = ts;
        const per = V.mode === 'pingpong' ? Math.max(1, 2 * n - 2) : n; let k = V.playing ? (V.pos || 0) : V.frame;
        if (V.playing) { if (V.mode === 'once' && k >= n - 1) { k = n - 1; V.playing = false; V.frame = k; if (this.pvSetPB) this.pvSetPB(); } else k = k % per; if (V.mode === 'pingpong' && k >= n) k = per - k; V.frame = k; }
        const i = clamp(Math.round(V.frame || 0), 0, n - 1);
        const si = Math.floor(i / p.perSheet), j = i % p.perSheet, col = j % p.cols, row = Math.floor(j / p.cols), sh = this.sheets[si];
        const box = V.size || 150, sc = Math.min(box / p.fw, box / p.fh, 8), w = Math.round(p.fw * sc), hh = Math.round(p.fh * sc);
        if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; }
        const x = cx(c); x.clearRect(0, 0, w, hh); drawBackdrop(x, 0, 0, w, hh, 8); x.imageSmoothingEnabled = sc < 1;
        if (sh) x.drawImage(sh, col * p.cellW + (p.cellW - p.fw) / 2, row * p.cellH + (p.cellH - p.fh) / 2, p.fw, p.fh, 0, 0, w, hh);
        const ui = this.pvUI; if (ui) { ui.scrub.max = n - 1; if (document.activeElement !== ui.scrub) ui.scrub.value = i; ui.counter.textContent = `${i + 1} / ${n}`; }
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
