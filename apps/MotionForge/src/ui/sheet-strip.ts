// The frame strip under the sheet (a row panel in Sheet mode): every frame as a thumbnail, play controls, the range's
// start and end handles to drag, the clips as coloured bars, and the frames you skipped, held or that repeat.
import { commit } from '../core/history';
import { P } from '../core/model/project';
import { clamp, cx, h } from '../core/util';
import { clipHue, holdOf } from '../sheet/frame-plan';
import { Sheet } from '../sheet/sheet';
import { S, frames } from '../state/app-state';
import { KeyMap } from '../app/keymap';
import { icon } from './icons';

const tip = (label: string, id: string) => { const k = KeyMap.label(id); return k ? `${label} (${k})` : label; };

const GAP = 2;
let playBtn: HTMLElement | null = null;
let loopBtn: HTMLElement | null = null;
let wired = false;
let thumbJob = 0;
let built = '';
let obs: ResizeObserver | null = null;
let rangeRaf = 0;

const hostEl = () => document.getElementById('framestrip');

/** Frame numbers shown in the strip: the animation's, or the PNG sequence's. */
function items(): number[] { return Sheet.cfg().source === 'seq' ? Sheet.seq.map((_: unknown, i: number) => i) : Array.from({ length: frames() }, (_, i) => i); }

export const FrameStrip = {
  /** Thumbnails' height follows the panel's height, so resizing the dock resizes them. */
  thumbH(): number { const hh = hostEl()?.clientHeight || 0; return hh ? clamp(hh - 96, 24, 120) : 48; },

  build() {
    const host = hostEl(); if (!host || S.mode !== 'sheet') return;
    const s = Sheet.cfg(), list = items(), [sw, sh] = Sheet.srcSize(), th = this.thumbH(), tw = Math.max(16, Math.round(th * sw / sh)), cw = tw + GAP;
    built = this.key();
    host.innerHTML = '';
    if (!obs) { obs = new ResizeObserver(() => { if (S.mode === 'sheet' && built && this.key() !== built) this.build(); }); obs.observe(host); }
    if (!list.length) { host.append(h('div', { class: 'pane-note' }, s.source === 'seq' ? 'Add images to see their frames here.' : 'No frames.')); return; }
    // The same buttons as the timeline's bar (div.ibtn: they light up under the pointer, and Loop shows when it is on).
    const btn = (ic: string, title: string, fn: () => void, on = false) => h('div', { class: 'ibtn' + (on ? ' on' : ''), title, html: icon(ic, 15), onclick: fn });
    playBtn = btn(Sheet.pv?.playing ? 'pause' : 'play', tip('Play / pause', 'play.toggle'), () => Sheet.togglePlay());
    loopBtn = btn('loop', tip('Loop playback', 'play.loop') + (Sheet.pvClip() ? ' — changes the loop setting of the clip being played' : ''), () => Sheet.toggleLoop(), Sheet.previewMode() !== 'once');
    if (!wired) { wired = true; Sheet.onPlay.add(() => this.syncButtons()); }
    const read = h('span', { class: 'fs-read unit' });
    const bar = h('div', { class: 'fs-bar' }, btn('first', tip('First frame', 'time.start'), () => Sheet.goEdge(false)), btn('prev', tip('Previous frame', 'frame.prev'), () => Sheet.stepCell(-1)), playBtn, btn('next', tip('Next frame', 'frame.next'), () => Sheet.stepCell(1)), btn('last', tip('Last frame', 'time.end'), () => Sheet.goEdge(true)), loopBtn, read,
      h('span', { class: 'fs-hint unit' }, 'Drag the handles to set the range · Ctrl+click a frame to skip it · Shift+drag cells on the sheet to hold or export only some'));
    const track = h('div', { class: 'fs-track', style: `width:${list.length * cw + 8}px;height:${th + 46}px` });
    const scroll = h('div', { class: 'fs-scroll' }, track);
    host.append(bar, scroll);

    // thumbnails
    const cells: HTMLElement[] = [];
    list.forEach((f, i) => {
      const cell = h('div', { class: 'fs-cell', 'data-f': String(f), style: `left:${i * cw}px;width:${tw}px` }, h('canvas', { width: tw, height: th, style: `width:${tw}px;height:${th}px` }), h('div', { class: 'fs-num' }, cw >= 20 || i % 2 === 0 ? String(f) : ''));
      track.append(cell); cells.push(cell);
    });
    // clip lane, range shades, handles, playhead
    const lane = h('div', { class: 'fs-lane', style: `top:${th + 17}px` }); track.append(lane);
    const dimL = h('div', { class: 'fs-dim', style: `height:${th}px` }), dimR = h('div', { class: 'fs-dim', style: `height:${th}px` });
    const hs = h('div', { class: 'fs-handle start', title: 'Start of the range — drag', style: `height:${th + 17}px` }), he = h('div', { class: 'fs-handle end', title: 'End of the range — drag', style: `height:${th + 17}px` });
    const head = h('div', { class: 'fs-head', style: `height:${th}px;width:${tw}px` });
    track.append(dimL, dimR, head);
    if (s.source === 'comp') track.append(hs, he);
    (track as HTMLElement & { _m: unknown })._m = { list, cw, tw, th, cells, lane, dimL, dimR, hs, he, head, read };

    // draw thumbnails a few at a time so a long animation doesn't freeze the panel
    const job = ++thumbJob; let at = 0;
    const step = () => {
      if (job !== thumbJob) return;
      for (let n = 0; n < 6 && at < list.length; n++, at++) {
        const c = cells[at].firstChild as HTMLCanvasElement, x = cx(c); x.clearRect(0, 0, tw, th);
        try { x.drawImage(Sheet.frameImage(list[at], tw, th), 0, 0); } catch { /* a frame that can't draw stays blank */ }
      }
      if (at < list.length) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);

    // handles: drag to set the range
    const grab = (which: 'start' | 'end') => (ev: PointerEvent) => {
      ev.preventDefault(); ev.stopPropagation(); const el = ev.currentTarget as HTMLElement; el.setPointerCapture(ev.pointerId);
      const move = (e: PointerEvent) => {
        const r = track.getBoundingClientRect(), f = clamp(Math.floor((e.clientX - r.left) / cw), 0, list.length - 1);
        if (which === 'start') s.start = Math.min(f, s.end); else s.end = Math.max(f, s.start);
        this.layoutOverlays();
        cancelAnimationFrame(rangeRaf); rangeRaf = requestAnimationFrame(() => Sheet.rebuild());
      };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); commit('Sheet range'); Sheet.panel(); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    };
    hs.addEventListener('pointerdown', grab('start')); he.addEventListener('pointerdown', grab('end'));

    // click a frame to show it (drag to scrub); Ctrl+click skips or restores it
    track.addEventListener('pointerdown', (ev: PointerEvent) => {
      if ((ev.target as HTMLElement).closest('.fs-handle')) return;
      const at = (e: PointerEvent) => { const r = track.getBoundingClientRect(); return clamp(Math.floor((e.clientX - r.left) / cw), 0, list.length - 1); };
      const f0 = list[at(ev)];
      if (ev.ctrlKey || ev.metaKey) {
        const i = s.skip.indexOf(f0); if (i >= 0) s.skip.splice(i, 1); else s.skip.push(f0);
        s.skip.sort((a: number, b: number) => a - b); commit('Skip frames'); Sheet.panel(); return;
      }
      track.setPointerCapture(ev.pointerId);
      const show = (e: PointerEvent) => { const cell = Sheet.plan?.frames.indexOf(list[at(e)]); if (cell != null && cell >= 0) Sheet.showFrame(cell); };
      show(ev);
      const move = (e: PointerEvent) => show(e);
      const up = () => { track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up); };
      track.addEventListener('pointermove', move); track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
    });
    this.refresh(true);
  },

  /** What a rebuild depends on: the frames, the thumbnail size and the animation itself. */
  key() { const s = Sheet.cfg(); return [s.source, items().length, this.thumbH(), Sheet.srcSize().join('x'), Sheet.sig()].join('|'); },

  /** Cheap update: rebuild if the frames changed, else move the overlays. */
  refresh(force = false) {
    const host = hostEl(); if (!host || S.mode !== 'sheet' || !Sheet.plan) return;
    if (!force && built !== this.key()) { this.build(); return; }
    this.layoutOverlays();
    this.syncButtons();
  },

  /** Play shows pause while playing; Loop is lit while the preview loops. */
  syncButtons() {
    if (playBtn) playBtn.innerHTML = icon(Sheet.pv?.playing ? 'pause' : 'play', 15);
    if (loopBtn) loopBtn.classList.toggle('on', Sheet.previewMode() !== 'once');
  },

  layoutOverlays() {
    const track = hostEl()?.querySelector('.fs-track') as (HTMLElement & { _m?: any }) | null; const m = track?._m; if (!m || !Sheet.plan) return;
    const s = Sheet.cfg(), { list, cw, tw, th, cells, lane, dimL, dimR, hs, he, head, read } = m, N = list.length, plan = Sheet.plan, analysis = plan.mode === 'grid' && Sheet.checkOn() ? Sheet.analysis() : null;
    const at = (f: number) => list.indexOf(f), skip = new Set(s.skip);
    const inRange = (f: number) => s.source === 'seq' || (f >= s.start && f <= s.end);
    cells.forEach((cell: HTMLElement, i: number) => {
      const f = list[i], out = !inRange(f) || (s.source === 'comp' && (f - s.start) % Math.max(1, s.step) !== 0), skipped = skip.has(f);
      cell.classList.toggle('out', out); cell.classList.toggle('skip', skipped && !out);
      cell.querySelectorAll('.fs-tag').forEach((t) => t.remove());
      if (out || plan.mode !== 'grid') return;
      const hd = holdOf(s, f); if (hd > 1) cell.append(h('div', { class: 'fs-tag hold', title: `Held for ${hd} ticks` }, '×' + hd));
      const fl = analysis?.by.get(f); if (fl && !skipped) cell.append(h('div', { class: 'fs-tag warn', title: fl.kind === 'empty' ? 'Nothing is drawn in this frame' : `Same picture as frame ${fl.as}` }));
    });
    const a = s.source === 'seq' ? 0 : s.start, b = s.source === 'seq' ? N - 1 : s.end;
    dimL.style.cssText += `;left:0;width:${a * cw}px`; dimR.style.cssText += `;left:${(b + 1) * cw}px;width:${Math.max(0, (N - b - 1) * cw)}px`;
    hs.style.left = `${a * cw - 4}px`; he.style.left = `${(b + 1) * cw - 6}px`;
    // clips
    lane.innerHTML = '';
    for (const c of s.clips) {
      const lo = clamp(Math.min(c.start, c.end), 0, N - 1), hi = clamp(Math.max(c.start, c.end), 0, N - 1);
      lane.append(h('div', { class: 'fs-clip', title: `${c.name}: frames ${lo}–${hi}${c.loop ? ' (loops)' : ''}`, style: `left:${lo * cw}px;width:${(hi - lo + 1) * cw - GAP}px;background:hsl(${clipHue(c.name)} 60% 42%)` }, c.name));
    }
    // playhead
    const cell = Sheet.pvCell, f = cell != null ? plan.frames[cell] : null, pi = f != null ? at(f) : -1;
    head.style.display = pi >= 0 ? 'block' : 'none'; if (pi >= 0) head.style.left = `${pi * cw}px`;
    if (pi >= 0 && Sheet.pv?.playing) { const sc = track.parentElement as HTMLElement; const x = pi * cw; if (x < sc.scrollLeft || x + tw > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = x - sc.clientWidth / 2; }
    const n = plan.frames.length;
    read.textContent = s.source === 'comp' ? `Range ${s.start}–${s.end} · ${n} frame${n === 1 ? '' : 's'} on the sheet${s.skip.length ? ` · ${s.skip.length} skipped` : ''}` : `${n} frame${n === 1 ? '' : 's'}`;
    void th; void P;
  },
};
