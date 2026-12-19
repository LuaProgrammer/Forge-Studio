// The Timeline: video tracks above, audio tracks below (Premiere's layout), and the clips on them (spec step 4).
// Tracks: drag a track's lower edge to change its height, drag the line between video and audio to share the height,
// Shift+wheel over the track names resizes all of them. The ruler shows timecode and markers; click or drag it to move the
// playhead. The wheel scrolls sideways, Ctrl+wheel up and down, Alt+wheel zooms.
// Clips: drag them in from the Bin (Ctrl while letting go inserts), or put Source's clip in with , and . (main.ts).
// The tools work as in Premiere: Selection moves clips (Alt: one of a linked pair alone, Ctrl while letting go: insert) and
// trims their edges (Ctrl: ripple trim), Ripple and Rolling edit trim edges, Razor cuts (Shift: every track), Slip and
// Slide move a clip's content or the clip between its neighbors, Hand scrolls. Clicking an empty stretch between clips
// selects the gap, for ripple delete; dragging from an empty place selects the clips it touches. Snapping pulls what is
// dragged to cuts, the playhead, In and Out and markers. Every drag is one undo step; Esc puts it back.
import { h } from '@forge/controls/dom';
import { reach } from '@forge/controls/dragflow';
import { drawPlayhead, drawRuler as rulerOn } from '@forge/controls/timeruler';
import { cut, dur, endOf, newId, onCut, srcAt, TRACKS, type Clip, type Edge, type Track, type TrimMode } from '../edit';
import { icon } from '../icons';
import { keys } from '../keys';
import type { Media } from '../media';
import { fxDrag, type Item } from './effects';
import { TRANSITION_LENGTH, val } from '../clipprops';
import { levelAt } from '../audio';
import { analyze, onSoundInfo, peakSpan, PEAKS_PER_SEC, soundInfo, waveHeight } from '../soundinfo';
import { PREFS, setPrefs } from '../prefs';
import { onSequence, seq, timecode } from '../sequence';
import { T, onTime } from '../transport';

export { TRACKS, type Track };
const MIN_H = 24, MAX_H = 240, DEF_H = { video: 46, audio: 42, caption: 30 };
/** The video area holds the captions track and the video tracks; the audio area the audio tracks. */
const areaOf = (t: Track) => (t.kind === 'audio' ? 'audio' : 'video');
export const trackH = (t: Track) => PREFS.trackH?.[t.id] ?? DEF_H[t.kind];
function setTrackH(id: string, v: number) { setPrefs({ trackH: { ...(PREFS.trackH ?? {}), [id]: Math.round(Math.max(MIN_H, Math.min(MAX_H, v))) } }); }
/** The video tracks (top to bottom) and audio tracks, as they are now (tracks can be added). */
const VIDEO = () => TRACKS.filter((t) => t.kind === 'video').map((t) => t.id), AUDIO = () => TRACKS.filter((t) => t.kind === 'audio').map((t) => t.id), CAPS = () => TRACKS.filter((t) => t.kind === 'caption').map((t) => t.id);
const listOf = (kind: string) => (kind === 'video' || kind === 'title' ? VIDEO() : kind === 'audio' ? AUDIO() : CAPS());
/** The audio track that goes with a video track (V1 and A1, V2 and A2), and the other way round. */
const partner = (id: string) => (id.startsWith('V') ? `A${id.slice(1)}` : `V${id.slice(1)}`);

/** The tool in use (the timeline's bar shows it); `snap` is the magnet. */
export const TL = { tool: 'select', snap: true, pxPerSec: 60, scroll: 0 };
export const TOOLS: [id: string, label: string, letter: string][] = [['select', 'Selection', 'V'], ['ripple', 'Ripple edit', 'B'], ['roll', 'Rolling edit', 'N'], ['razor', 'Razor', 'C'], ['slip', 'Slip', 'Y'], ['slide', 'Slide', 'U'], ['hand', 'Hand', 'H']];

/** The clips a piece of media makes on the timeline: its picture on a video track, its sound on an audio track, linked. */
export function clipsOf(m: Media, start: number, range: [number, number], vTrack: string | null, aTrack: string | null): Clip[] {
  const link = newId('l'), out: Clip[] = [];
  const hasV = m.kind === 'video' || m.kind === 'image' || m.kind === 'motion', hasA = !!m.acodec;
  const base = { media: m.id, start, in: range[0], out: range[1] };
  if (hasV && vTrack) out.push({ ...base, id: newId(), kind: 'video', track: vTrack });
  if (hasA && aTrack) out.push({ ...base, id: newId(), kind: 'audio', track: aTrack });
  if (out.length > 1) for (const c of out) c.link = link;
  return out;
}
/** The tracks a piece of media goes on when dropped over `lane` (its picture on the video track, its sound on the partner). */
export function tracksFor(m: Media, lane: string): [string | null, string | null] {
  const hasV = m.kind === 'video' || m.kind === 'image' || m.kind === 'motion', hasA = !!m.acodec, onV = lane.startsWith('V');
  const v = hasV ? (onV ? lane : partner(lane)) : null;
  const a = hasA ? (onV ? (hasV ? partner(lane) : 'A1') : lane) : null;
  return [v && VIDEO().includes(v) ? v : hasV ? 'V1' : null, a && AUDIO().includes(a) ? a : hasA ? 'A1' : null];
}

export interface TimelineOptions {
  find: (id: string) => Media | undefined;
  /** The part of a clip that goes on the timeline: its In to its Out (the whole clip without them). */
  range: (m: Media) => [number, number];
  /** The clip being dragged from the Bin. */
  dragged: () => Media | null;
  open: (m: Media) => void;
  /** An item from the Effects library dropped on a clip, a cut, or a place. */
  dropItem: (it: Item, to: { clip?: string; edge?: 'tin' | 'tout'; at?: number; track?: string }) => void;
  /** A double-click on the Captions track: edit that caption, or write a new one at `t`. */
  caption: (c: Clip | null, track: string, t: number) => void;
  tell: (msg: string) => void;
}

export function timelinePanel(o: TimelineOptions): { el: HTMLElement; redraw: () => void; zoom: (k: number | 'fit') => void; focused: () => boolean; reveal: (track: string) => void } {
  const el = h('div', { class: 'tl', tabindex: '-1' });
  const bar = h('div', { class: 'tl-bar' });
  const ruler = h('canvas', { class: 'tl-ruler', title: 'Click or drag to move the playhead' }) as HTMLCanvasElement;
  const heads = { video: h('div', { class: 'tl-heads video' }), audio: h('div', { class: 'tl-heads audio' }) };
  const lanes = { video: h('div', { class: 'tl-lanes video' }), audio: h('div', { class: 'tl-lanes audio' }) };
  const vArea = h('div', { class: 'tl-area video' }, heads.video, lanes.video), aArea = h('div', { class: 'tl-area audio' }, heads.audio, lanes.audio);
  const split = h('div', { class: 'tl-split', title: 'Drag to share the height between video and audio tracks' });
  const playhead = h('div', { class: 'tl-ph' }), snapLine = h('div', { class: 'tl-snapline', hidden: true });
  const marquee = h('div', { class: 'tl-marquee', hidden: true });
  const body = h('div', { class: 'tl-body' }, vArea, split, aArea, playhead, snapLine, marquee);
  const empty = h('div', { class: 'tl-empty' }, 'Drag clips here from the Bin, or open one in Source and press , (insert) or . (overwrite)');
  el.append(bar, h('div', { class: 'tl-top' }, h('div', { class: 'tl-tc', title: 'The playhead’s time' }), ruler), body, empty);

  // ── the bar: tools, snapping, zoom
  const drawBar = () => {
    bar.replaceChildren(
      ...TOOLS.map(([id, label, letter]) => h('button', { type: 'button', class: `tl-tool${TL.tool === id ? ' on' : ''}`, title: `${label} (${keys.label(`tool.${id}`) || letter})`, onclick: () => keys.run(`tool.${id}`) }, letter)),
      h('span', { class: 'tl-gap' }),
      h('button', { type: 'button', class: 'tl-tool wide', title: `Undo: ${cut.undoLabel() || 'nothing to undo'} (${keys.label('edit.undo')})`, disabled: !cut.canUndo(), onclick: () => keys.run('edit.undo') }, '↶'),
      h('button', { type: 'button', class: 'tl-tool wide', title: `Redo: ${cut.redoLabel() || 'nothing to redo'} (${keys.label('edit.redo')})`, disabled: !cut.canRedo(), onclick: () => keys.run('edit.redo') }, '↷'),
      h('button', { type: 'button', class: `tl-tool wide${TL.snap ? ' on' : ''}`, title: `Snapping: clips snap to cuts, markers, In and Out and the playhead (${keys.label('view.snap')})`, onclick: () => keys.run('view.snap') }, 'Snap'),
      h('button', { type: 'button', class: 'tl-tool', title: `Zoom out (${keys.label('view.zoomOut')})`, onclick: () => keys.run('view.zoomOut') }, '−'),
      h('button', { type: 'button', class: 'tl-tool', title: `Zoom in (${keys.label('view.zoomIn')})`, onclick: () => keys.run('view.zoomIn') }, '+'),
      h('button', { type: 'button', class: 'tl-tool wide', title: `The whole sequence (${keys.label('view.zoomFit')})`, onclick: () => keys.run('view.zoomFit') }, 'Fit'));
    body.dataset.tool = TL.tool;
  };

  // ── tracks: names on the left, lanes on the right, a grip on each lower edge
  const drawTracks = () => {
    for (const kind of ['video', 'audio'] as const) {
      const list = TRACKS.filter((t) => areaOf(t) === kind);
      heads[kind].replaceChildren(...list.map((t) => {
        const grip = h('div', { class: 'tl-grip', title: `Drag to change ${t.name}’s height (Shift+wheel over the names: all of them)` });
        grip.addEventListener('pointerdown', (e) => {
          e.preventDefault(); grip.setPointerCapture(e.pointerId);
          const y0 = e.clientY, h0 = trackH(t);
          const move = (m: PointerEvent) => { setTrackH(t.id, h0 + (m.clientY - y0)); sizeTracks(); };
          grip.addEventListener('pointermove', move);
          grip.addEventListener('pointerup', () => grip.removeEventListener('pointermove', move), { once: true });
        });
        const off = cut.off.has(t.id);
        const eye = h('button', { type: 'button', class: `tl-ic${off ? ' off' : ''}`, title: kind === 'video' ? `${off ? 'Show' : 'Hide'} ${t.name} in Program` : `${off ? 'Unmute' : 'Mute'} ${t.name}` },
          icon(t.kind === 'caption' ? 'title' : kind === 'video' ? 'film' : off ? 'mute' : 'volume', 13));
        eye.onclick = () => { if (cut.off.has(t.id)) cut.off.delete(t.id); else cut.off.add(t.id); drawTracks(); drawClips(); cut.tell(); };
        return h('div', { class: `tl-head ${t.kind}${off ? ' off' : ''}`, 'data-track': t.id, title: t.kind === 'caption' ? 'Captions: double-click an empty place to write one, or Sequence › Add Caption' : '', style: { height: `${trackH(t)}px` } }, h('b', {}, t.name), eye, grip);
      }));
      lanes[kind].replaceChildren(...list.map((t) => h('div', { class: `tl-lane ${t.kind}${cut.off.has(t.id) ? ' off' : ''}`, 'data-track': t.id, style: { height: `${trackH(t)}px` } })));
    }
    drawClips(); keepBottom();
  };
  // The video area shows its lowest tracks (nearest the divider) until it is scrolled up; then it stays where it was put.
  let atBottom = true;
  const keepBottom = () => requestAnimationFrame(() => { if (atBottom) vArea.scrollTop = vArea.scrollHeight; });
  vArea.addEventListener('scroll', () => { atBottom = vArea.scrollTop + vArea.clientHeight >= vArea.scrollHeight - 2; });
  const sizeTracks = () => {
    for (const t of TRACKS) for (const x of el.querySelectorAll<HTMLElement>(`[data-track="${t.id}"]`)) x.style.height = `${trackH(t)}px`;
  };
  // Shift+wheel over the names: every track of that kind taller or shorter.
  for (const kind of ['video', 'audio'] as const) heads[kind].addEventListener('wheel', (e) => {
    if (!e.shiftKey) return; e.preventDefault(); e.stopPropagation();
    for (const t of TRACKS.filter((x) => areaOf(x) === kind)) setTrackH(t.id, trackH(t) - Math.sign(e.deltaY || e.deltaX) * 6);
    sizeTracks();
  }, { passive: false });
  const share = () => { const v = PREFS.videoShare ?? 0.55; vArea.style.flex = `${v} 1 0`; aArea.style.flex = `${1 - v} 1 0`; };
  split.addEventListener('pointerdown', (e) => {
    e.preventDefault(); split.setPointerCapture(e.pointerId);
    const r = body.getBoundingClientRect();
    const move = (m: PointerEvent) => { setPrefs({ videoShare: Math.max(0.12, Math.min(0.88, (m.clientY - r.top) / r.height)) }); share(); };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', () => split.removeEventListener('pointermove', move), { once: true });
  });

  // ── time and place
  const x0 = () => (heads.video.offsetWidth || 96);
  const laneLeft = () => ruler.getBoundingClientRect().left;
  const timeAt = (clientX: number) => (clientX - laneLeft() + TL.scroll) / TL.pxPerSec;
  const xOf = (t: number) => t * TL.pxPerSec - TL.scroll;
  const fps = () => seq.cur?.fps ?? 30;
  const q = (t: number) => Math.round(t * fps()) / fps();
  /** The lane under a point (by its track id), if any. */
  const laneAt = (x: number, y: number) => {
    for (const l of el.querySelectorAll<HTMLElement>('.tl-lane')) { const r = l.getBoundingClientRect(); if (y >= r.top && y < r.bottom && x >= r.left - 200 && x < r.right + 200) return l.dataset.track!; }
    return null;
  };
  /** Snapping: the nearest of these times within reach of any of `times` (seconds; null: nothing near). */
  const snapPoints = (skip: Set<string>) => {
    const pts = cut.edits(skip); pts.push(T.t, ...cut.markers);
    if (T.markIn !== null) pts.push(T.markIn); if (T.markOut !== null) pts.push(T.markOut);
    return pts;
  };
  const snapBy = (times: number[], skip: Set<string>, force = false): number => {
    snapLine.hidden = true;
    if (!TL.snap && !force) return 0;
    const far = reach(4, 14) / TL.pxPerSec; let best = Infinity, at = 0;
    for (const p of snapPoints(skip)) for (const t of times) if (Math.abs(p - t) < Math.abs(best) && Math.abs(p - t) <= far) { best = p - t; at = p; }
    if (best === Infinity) return 0;
    snapLine.hidden = false; snapLine.style.left = `${x0() + xOf(at)}px`;
    return best;
  };

  // ── clips
  const drawClips = () => {
    const w = ruler.getBoundingClientRect().width || 2000;
    for (const lane of el.querySelectorAll<HTMLElement>('.tl-lane')) {
      const tr = lane.dataset.track!;
      const items: HTMLElement[] = [];
      for (const c of cut.onTrack(tr)) {
        const a = xOf(c.start), b = xOf(endOf(c)); if (b < -2 || a > w + 2) continue;
        const m = c.kind === 'caption' || c.kind === 'title' ? null : o.find(c.media), name = c.kind === 'caption' ? (c.text || '(empty caption)') : c.kind === 'title' ? (c.text?.split('\n')[0] || (c.style === 'lower' ? 'Lower third' : 'Title')) : m ? `${m.offline ? 'Offline: ' : ''}${m.name}` : 'Missing media';
        const div = h('div', { class: `tl-clip ${c.kind}${cut.sel.has(c.id) ? ' sel' : ''}${c.link ? ' linked' : ''}${c.kind === 'caption' || c.kind === 'title' || (m && !m.offline) ? '' : ' missing'}`, 'data-id': c.id,
          title: `${name}\n${timecode(c.start, fps())} – ${timecode(endOf(c), fps())} (${timecode(dur(c), fps())})\nSource ${timecode(c.in, fps())} – ${timecode(c.out, fps())}${c.link ? '\nLinked: Alt acts on this one alone' : ''}\nDouble-click: open in Source`,
          style: { left: `${a}px`, width: `${Math.max(2, b - a)}px` } }, h('span', { class: 'tl-clip-name' }, name));
        if (c.kind === 'video' && m?.thumb) div.style.backgroundImage = `url("${m.thumb}")`;
        if (c.kind === 'audio' && m && !m.offline) soundOn(div, c, m, lane, a, b, w);
        if (c.fx?.some((e) => e.on)) div.append(h('span', { class: 'tl-fxb', title: `Effects: ${c.fx.filter((e) => e.on).length}` }, 'fx'));
        if (c.speed) div.append(h('span', { class: 'tl-fxb', title: 'Speed' }, `${Math.round(c.speed * 100)} %`));
        // Transitions: a mark over the stretch they take (the clip before it shares the first half).
        for (const which of ['tin', 'tout'] as const) {
          const tr = c[which]; if (!tr) continue;
          const d = tr.dur || TRANSITION_LENGTH, before = which === 'tin' && cut.clips.some((o) => o !== c && o.track === c.track && Math.abs(endOf(o) - c.start) < 1e-4);
          const from = which === 'tin' ? (before ? c.start - d / 2 : c.start) : endOf(c) - d;
          items.push(h('div', { class: `tl-tr ${which}`, 'data-clip': c.id, title: `${tr.kind === 'dissolve' ? 'Cross dissolve' : tr.kind} · ${d.toFixed(2)} s: click for its settings`, style: { left: `${xOf(from)}px`, width: `${Math.max(4, d * TL.pxPerSec)}px` } }));
        }
        items.push(div);
      }
      if (cut.gap?.track === tr) items.push(h('div', { class: 'tl-gapsel', title: 'A gap: Ripple Delete closes it', style: { left: `${xOf(cut.gap.a)}px`, width: `${Math.max(2, xOf(cut.gap.b) - xOf(cut.gap.a))}px` } }));
      lane.replaceChildren(...items);
    }
    empty.hidden = cut.clips.length > 0;
  };

  // ── sound clips (step 8): the waveform of the part that shows, the fades (a handle at each end), the volume line
  const DB_TOP = 12, DB_BOTTOM = -48;
  /** Where a volume (percent) sits in a lane: +12 dB at the top, −48 dB at the bottom (100 % a fifth of the way down). */
  const yOfVolume = (v: number) => { const d = v > 0 ? 20 * Math.log10(v / 100) : DB_BOTTOM; return Math.max(0, Math.min(1, (DB_TOP - d) / (DB_TOP - DB_BOTTOM))); };
  const volumeOfY = (f: number) => { const d = DB_TOP - Math.max(0, Math.min(1, f)) * (DB_TOP - DB_BOTTOM); return f >= 0.999 ? 0 : Math.round(100 * Math.pow(10, d / 20)); };
  function soundOn(div: HTMLElement, c: Clip, m: Media, lane: HTMLElement, a: number, b: number, w: number) {
    const info = soundInfo(m); if (!info) void analyze(m);
    const H = lane.clientHeight || 40, dpr = devicePixelRatio || 1, va = Math.max(a, 0), vb = Math.min(b, w), vw = Math.max(1, Math.round(vb - va));
    if (info && vw > 1 && H > 8) {
      const cv = h('canvas', { class: 'tl-wave', style: { left: `${va - a}px`, width: `${vw}px`, height: '100%' } }) as HTMLCanvasElement;
      cv.width = Math.min(16384, Math.round(vw * dpr)); cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d')!, chs = info.peaks.length, band = cv.height / chs, k = cv.width / vw;
      g.fillStyle = 'rgba(190, 235, 200, .75)';
      for (let x = 0; x < cv.width; x++) {
        // The source seconds this pixel column covers (speed in), and the loudest sample there.
        const t0 = (va + x / k + TL.scroll) / TL.pxPerSec, t1 = (va + (x + 1) / k + TL.scroll) / TL.pxPerSec;
        const s0 = srcAt(c, t0) * PEAKS_PER_SEC, s1 = Math.max(s0 + 1, srcAt(c, t1) * PEAKS_PER_SEC), gain = levelAt(c, (t0 + t1) / 2)[0];
        for (let ch = 0; ch < chs; ch++) {
          const pk = peakSpan(info.peaks[ch], s0, s1);
          const v = waveHeight(pk * gain) * (band / 2 - dpr), mid = band * ch + band / 2;
          if (v > 0.2) g.fillRect(x, mid - v, 1, v * 2);
        }
      }
      // The volume line (keyframes followed), drawn here when it moves; one line to drag when it doesn't.
      const vol = c.p?.volume, anim = !!vol?.k?.length;
      if (anim) {
        g.strokeStyle = '#f0c94a'; g.lineWidth = dpr; g.beginPath();
        for (let x = 0; x <= cv.width; x += 2) { const t = (va + x / k + TL.scroll) / TL.pxPerSec, y = yOfVolume(val(c, 'volume', t)) * cv.height; x ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
      }
      div.append(cv);
      div.append(h('div', { class: `tl-level${anim ? ' anim' : ''}`, 'data-clip': c.id, title: anim ? `Volume: keyframed (change it in Properties › Sound)` : `Volume ${Math.round(vol?.v ?? 100)} %: drag up or down`, style: { top: `${yOfVolume(vol?.v ?? 100) * 100}%` } }));
    }
    for (const which of ['fadeIn', 'fadeOut'] as const) {
      const f = c[which] ?? 0, x = which === 'fadeIn' ? f * TL.pxPerSec : b - a - f * TL.pxPerSec;
      div.append(h('div', { class: `tl-fade ${which}${f ? ' set' : ''}`, 'data-clip': c.id, 'data-fade': which, title: `${which === 'fadeIn' ? 'Fade in' : 'Fade out'}${f ? `: ${f.toFixed(2)} s` : ''}: drag ${which === 'fadeIn' ? 'right' : 'left'} to fade`, style: { left: `${Math.max(4, Math.min(b - a - 4, x))}px` } }));
      if (f) {
        const sh = h('div', { class: 'tl-fadeshade', style: { position: 'absolute', top: '0', bottom: '0', pointerEvents: 'none', left: which === 'fadeIn' ? '0' : `${x}px`, width: `${f * TL.pxPerSec}px`, background: `linear-gradient(to ${which === 'fadeIn' ? 'top right' : 'top left'}, rgba(0,0,0,.45) 50%, transparent 50%)` } });
        div.append(sh);
      }
    }
  }
  onSoundInfo(() => drawClips());
  // Dragging a fade handle or the volume line.
  body.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement, fade = t.closest<HTMLElement>('.tl-fade'), lvl = t.closest<HTMLElement>('.tl-level');
    if (e.button !== 0 || !(fade || lvl) || (lvl && lvl.classList.contains('anim'))) return;
    const id = (fade ?? lvl)!.dataset.clip!, c0 = cut.byId(id); if (!c0) return;
    e.stopPropagation(); e.preventDefault();
    if (!cut.sel.has(id)) { cut.sel = new Set([id]); cut.gap = null; }
    cut.begin();
    if (fade) {
      const which = fade.dataset.fade as 'fadeIn' | 'fadeOut';
      pointerDrag(e, (m) => cut.live(() => { const c = cut.byId(id); if (!c) return; const tt = timeAt(m.clientX), f = Math.max(0, Math.min(dur(c), which === 'fadeIn' ? tt - c.start : endOf(c) - tt)); if (f > 0.02) c[which] = +f.toFixed(3); else delete c[which]; }), () => cut.finish(which === 'fadeIn' ? 'Fade in' : 'Fade out'), () => cut.cancel());
    } else {
      const laneEl = lvl!.closest<HTMLElement>('.tl-lane')!;
      pointerDrag(e, (m) => cut.live(() => { const c = cut.byId(id); if (!c) return; const r = laneEl.getBoundingClientRect(), v = Math.min(400, volumeOfY((m.clientY - r.top) / r.height)); c.p = { ...(c.p ?? {}), volume: { v } }; }), () => cut.finish('Volume'), () => cut.cancel());
    }
  }, true);

  // ── clicking and dragging on the lanes
  type Hit = { track: string | null; clip: Clip | null; edge: Edge | null };
  const hit = (e: PointerEvent | MouseEvent): Hit => {
    const t = e.target as HTMLElement, track = t.closest<HTMLElement>('.tl-lane')?.dataset.track ?? null, ce = t.closest<HTMLElement>('.tl-clip');
    const clip = ce ? cut.byId(ce.dataset.id!) ?? null : null; let edge: Edge | null = null;
    if (ce && clip) { const r = ce.getBoundingClientRect(), x = e.clientX - r.left, k = Math.min(8, r.width / 3); edge = x < k ? 'head' : x > r.width - k ? 'tail' : null; }
    return { track, clip, edge };
  };
  /** What pressing here would do, for the pointer's look. */
  const doing = (hh: Hit, e: { ctrlKey: boolean }): string => {
    const tool = TL.tool;
    if (tool === 'hand') return 'hand';
    if (tool === 'razor') return hh.clip ? 'razor' : '';
    if (!hh.clip) return '';
    if (tool === 'slip') return 'slip'; if (tool === 'slide') return 'slide';
    if (!hh.edge) return tool === 'select' ? 'move' : '';
    if (tool === 'roll') return 'roll';
    return tool === 'ripple' || e.ctrlKey ? `ripple-${hh.edge}` : `trim-${hh.edge}`;
  };
  body.addEventListener('pointermove', (e) => { if (!e.buttons) body.dataset.doing = doing(hit(e), e); });
  body.addEventListener('pointerleave', () => { delete body.dataset.doing; });
  const select = (c: Clip, e: { shiftKey: boolean; altKey: boolean }) => {
    const ids = cut.group([c.id], e.altKey);
    if (e.shiftKey) { const on = cut.sel.has(c.id); for (const id of ids) on ? cut.sel.delete(id) : cut.sel.add(id); }
    else if (!cut.sel.has(c.id) || e.altKey) { cut.sel.clear(); for (const id of ids) cut.sel.add(id); }
    cut.gap = null; cut.tell();
  };
  const LABEL: Record<string, string> = { move: 'Move', roll: 'Rolling edit', slip: 'Slip', slide: 'Slide', 'trim-head': 'Trim', 'trim-tail': 'Trim', 'ripple-head': 'Ripple trim', 'ripple-tail': 'Ripple trim' };
  body.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.tl-split, .tl-grip')) return;
    const hh = hit(e); if (!hh.track && TL.tool !== 'hand') return;
    const what = doing(hh, e), x0p = e.clientX, y0 = e.clientY, t0 = timeAt(e.clientX);
    e.preventDefault(); el.focus({ preventScroll: true });
    if (what === 'hand') {
      const s0 = TL.scroll;
      return pointerDrag(e, (m) => { TL.scroll = Math.max(0, s0 - (m.clientX - x0p)); redraw(); });
    }
    if (what === 'razor') {
      const c = hh.clip!, t = q(t0 + snapBy([t0], new Set(), true)); snapLine.hidden = true;
      cut.run('Razor', () => { if (e.shiftKey) cut.razor(t); else if (e.altKey) cut.split(cut.byId(c.id)!, t); else cut.razor(t, null, new Set([c.id])); });
      return;
    }
    if (!hh.clip) {
      // An empty place: a click selects the gap there, a drag selects the clips it touches.
      if (!e.shiftKey) cut.sel.clear();
      cut.gap = hh.track && TL.tool === 'select' ? cut.gapAt(hh.track, t0) : null; cut.tell();
      const keep = new Set(cut.sel), br = body.getBoundingClientRect();
      return pointerDrag(e, (m) => {
        const a = Math.min(x0p, m.clientX), b = Math.max(x0p, m.clientX), top = Math.min(y0, m.clientY), bot = Math.max(y0, m.clientY);
        Object.assign(marquee.style, { left: `${a - br.left}px`, top: `${top - br.top}px`, width: `${b - a}px`, height: `${bot - top}px` }); marquee.hidden = false;
        const ta = timeAt(a), tb = timeAt(b), tracks = [...el.querySelectorAll<HTMLElement>('.tl-lane')].filter((l) => { const r = l.getBoundingClientRect(); return r.bottom > top && r.top < bot; }).map((l) => l.dataset.track);
        cut.sel = new Set(keep); cut.gap = null;
        for (const c of cut.clips) if (tracks.includes(c.track) && endOf(c) > ta && c.start < tb) cut.sel.add(c.id);
        cut.tell();
      }, () => { marquee.hidden = true; });
    }
    const c = hh.clip!;
    if (TL.tool !== 'razor') select(c, e);
    if (!what) return;
    // A press that becomes a drag after a few pixels; every move redoes the edit from where it began.
    const alone = e.altKey, ids = what === 'move' ? new Set(cut.sel) : new Set([c.id]);
    const edgeT = hh.edge === 'head' ? c.start : endOf(c);
    let started = false;
    pointerDrag(e, (m) => {
      if (!started) { if (Math.abs(m.clientX - x0p) < 3 && Math.abs(m.clientY - y0) < 3) return; started = true; cut.begin(); }
      let dt = q(timeAt(m.clientX) - t0);
      cut.live(() => {
        if (what === 'move') {
          const moving = cut.clips.filter((x) => ids.has(x.id));
          dt += snapBy(moving.flatMap((x) => [x.start + dt, endOf(x) + dt]), ids);
          const over = laneAt(m.clientX, m.clientY), kinds = over && over[0] === c.track[0] ? listOf(c.kind) : null;
          const shiftBy = kinds ? kinds.indexOf(over!) - kinds.indexOf(c.track) : 0;
          const trackOf = (x: Clip) => { if (x.kind !== c.kind || !shiftBy) return x.track; const list = listOf(x.kind); return list[Math.max(0, Math.min(list.length - 1, list.indexOf(x.track) + shiftBy))]; };
          if (m.ctrlKey) cut.moveInsert(ids, q(dt), trackOf); else cut.move(ids, q(dt), trackOf);
        } else if (what === 'slip') { snapLine.hidden = true; cut.slip(ids, -dt, alone); }
        else if (what === 'slide') { dt += snapBy([c.start + dt, endOf(c) + dt], cut.group(ids, alone)); cut.slide(ids, q(dt), alone); }
        else {
          dt += snapBy([edgeT + dt], cut.group(ids, alone));
          const mode: TrimMode = what === 'roll' ? 'roll' : what.startsWith('ripple') ? 'ripple' : 'trim';
          cut.trim(ids, hh.edge!, q(dt), mode, alone);
        }
      });
    }, () => { snapLine.hidden = true; if (started) cut.finish(LABEL[what] ?? 'Edit'); }, () => { snapLine.hidden = true; cut.cancel(); });
  });
  /** Follow the pointer until it lets go; Esc stops and calls `cancel`. */
  function pointerDrag(e: PointerEvent, move: (m: PointerEvent) => void, done?: () => void, cancel?: () => void) {
    const target = e.target as HTMLElement; try { target.setPointerCapture(e.pointerId); } catch { /* gone */ }
    let last: PointerEvent | null = null, raf = 0;
    const mv = (m: PointerEvent) => { last = m; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (last) move(last); }); };
    const end = (ok: boolean) => {
      cancelAnimationFrame(raf); if (ok && last) move(last);
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('keydown', key, true);
      if (ok) done?.(); else (cancel ?? done)?.();
    };
    const up = () => end(true);
    const key = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('keydown', key, true);
  }
  body.addEventListener('dblclick', (e) => {
    const hh = hit(e);
    if (hh.clip?.kind === 'caption' || (!hh.clip && hh.track?.startsWith('T'))) { o.caption(hh.clip, hh.track!, q(timeAt(e.clientX))); return; }
    const m = hh.clip && o.find(hh.clip.media); if (m && TL.tool === 'select') o.open(m);
  });

  // ── items from the Effects library: what they would land on lights up
  const fxTarget = (e: DragEvent) => {
    const it = fxDrag.item, lane = laneAt(e.clientX, e.clientY); if (!it || !lane) return null;
    const t = q(timeAt(e.clientX)), onTrack = cut.onTrack(lane);
    if (it.kind === 'title' || it.kind === 'anim') return lane[0] === 'V' ? { it, to: { at: t, track: lane } } : null;
    if (it.kind === 'caption') return { it, to: { at: t } };
    if (it.kind === 'transition') {
      // The nearest clip edge on that lane, within reach.
      const far = reach(10, 30) / TL.pxPerSec; let best: { clip: string; edge: 'tin' | 'tout'; x: number } | null = null, gapBest = far;
      for (const c of onTrack) {
        if (c.kind !== 'video' && c.kind !== 'title') continue;
        if (Math.abs(c.start - t) < gapBest) { gapBest = Math.abs(c.start - t); best = { clip: c.id, edge: 'tin', x: c.start }; }
        if (!onTrack.some((o) => Math.abs(o.start - endOf(c)) < 1e-4) && Math.abs(endOf(c) - t) < gapBest) { gapBest = Math.abs(endOf(c) - t); best = { clip: c.id, edge: 'tout', x: endOf(c) }; }
      }
      return best ? { it, to: { clip: best.clip, edge: best.edge }, x: best.x } : null;
    }
    const c = onTrack.find((k) => k.start <= t && endOf(k) > t);
    return c ? { it, to: { clip: c.id } } : null;
  };
  const unlight = () => { for (const x of el.querySelectorAll('.tl-clip.drop-on')) x.classList.remove('drop-on'); snapLine.hidden = true; };
  body.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('text/x-cf-effect')) return;
    const g = fxTarget(e); unlight(); if (!g) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    if (g.to.clip && !('x' in g)) el.querySelector(`.tl-clip[data-id="${g.to.clip}"]`)?.classList.add('drop-on');
    if ('x' in g && g.x !== undefined) { snapLine.hidden = false; snapLine.style.left = `${x0() + xOf(g.x)}px`; }
  });
  body.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types.includes('text/x-cf-effect')) return;
    const g = fxTarget(e); unlight(); fxDrag.item = null; if (!g) return;
    e.preventDefault(); e.stopPropagation(); o.dropItem(g.it, g.to);
  });
  body.addEventListener('dragleave', (e) => { if (!body.contains(e.relatedTarget as Node)) unlight(); });
  // A transition's mark selects its clip (its settings show in Properties).
  body.addEventListener('pointerdown', (e) => { const tr = (e.target as HTMLElement).closest<HTMLElement>('.tl-tr'); if (!tr) return; e.stopPropagation(); cut.sel = new Set([tr.dataset.clip!]); cut.gap = null; cut.tell(); }, true);

  // ── clips dragged in from the Bin: where they would go shows while dragging; Ctrl while letting go inserts
  const ghosts: HTMLElement[] = [];
  const unghost = () => { for (const g of ghosts.splice(0)) g.remove(); snapLine.hidden = true; };
  const dropPlan = (e: DragEvent) => {
    const m = o.dragged(), lane = laneAt(e.clientX, e.clientY); if (!m || !lane || !(m.ready || m.kind === 'image')) return null;
    const range = o.range(m), [v, a] = tracksFor(m, lane);
    let t = Math.max(0, timeAt(e.clientX)); t = q(t + snapBy([t, t + range[1] - range[0]], new Set()));
    return { m, t, clips: clipsOf(m, Math.max(0, t), range, v, a) };
  };
  body.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('text/x-cf-media')) return;
    const plan = dropPlan(e); if (!plan) { unghost(); return; }
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    unghost();
    for (const c of plan.clips) {
      const lane = el.querySelector<HTMLElement>(`.tl-lane[data-track="${c.track}"]`); if (!lane) continue;
      const g = h('div', { class: `tl-ghost${e.ctrlKey ? ' insert' : ''}`, style: { left: `${xOf(c.start)}px`, width: `${Math.max(2, dur(c) * TL.pxPerSec)}px` } }, e.ctrlKey ? 'Insert' : '');
      lane.append(g); ghosts.push(g);
    }
  });
  body.addEventListener('dragleave', (e) => { if (!body.contains(e.relatedTarget as Node)) unghost(); });
  body.addEventListener('drop', (e) => {
    const plan = dropPlan(e); unghost(); if (!plan) return;
    e.preventDefault(); e.stopPropagation();
    if (!plan.clips.length) { o.tell(`${plan.m.name} has nothing to place`); return; }
    cut.run(e.ctrlKey ? 'Insert' : 'Overwrite', () => { if (e.ctrlKey) cut.insert(plan.clips); else cut.place(plan.clips); cut.sel = new Set(plan.clips.map((c) => c.id)); cut.gap = null; });
  });

  // ── ruler and playhead
  const drawRuler = () => {
    const r = ruler.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (!r.width) return;
    ruler.width = Math.round(r.width * dpr); ruler.height = Math.round(r.height * dpr);
    const g = ruler.getContext('2d')!; g.scale(dpr, dpr);
    const cs = getComputedStyle(el), f = fps(), ppf = TL.pxPerSec / f, len = Math.max(T.length(), (TL.scroll + r.width) / TL.pxPerSec);
    rulerOn(g, { width: r.width, height: r.height, fps: f, ppf, frames: Math.round(len * f), x: (n) => n * ppf - TL.scroll, frameAt: (x) => (x + TL.scroll) / ppf }, 'timecode',
      { label: cs.getPropertyValue('--muted') || '#999', tick: cs.getPropertyValue('--line-2') || '#555' });
    const accent = cs.getPropertyValue('--accent') || '#c9a227';
    // The sequence's end, In and Out, markers
    const end = cut.end();
    if (end > 0) { g.fillStyle = cs.getPropertyValue('--faint') || '#777'; g.globalAlpha = 0.5; g.fillRect(xOf(end), 0, 1, r.height); g.globalAlpha = 1; }
    if (T.markIn !== null || T.markOut !== null) {
      g.globalAlpha = 0.35; g.fillStyle = accent;
      const a = xOf(T.markIn ?? 0), b = xOf(T.markOut ?? T.length()); g.fillRect(a, 0, Math.max(1, b - a), 5); g.globalAlpha = 1;
    }
    g.fillStyle = '#4fb3a9';
    for (const m of cut.markers) { const x = xOf(m); g.beginPath(); g.moveTo(x - 4, 0); g.lineTo(x + 4, 0); g.lineTo(x + 4, 6); g.lineTo(x, 10); g.lineTo(x - 4, 6); g.fill(); }
    drawPlayhead(g, xOf(T.t), r.height, accent);
  };
  const drawHead = () => {
    const x = xOf(T.t);
    playhead.style.left = `${x0() + x}px`; playhead.hidden = x < 0;
    (el.querySelector('.tl-tc') as HTMLElement).textContent = timecode(T.t, fps());
  };
  ruler.addEventListener('pointerdown', (e) => {
    ruler.setPointerCapture(e.pointerId); T.stop();
    const at = (x: number) => { const t = timeAt(x); T.seek(t + (e.shiftKey ? snapBy([t], new Set(), true) : 0)); };
    at(e.clientX);
    const move = (m: PointerEvent) => at(m.clientX);
    ruler.addEventListener('pointermove', move);
    ruler.addEventListener('pointerup', () => { snapLine.hidden = true; ruler.removeEventListener('pointermove', move); }, { once: true });
  });
  // The wheel scrolls sideways (as in Premiere), Ctrl+wheel up and down, Alt+wheel zooms around the pointer.
  el.addEventListener('wheel', (e) => {
    if (e.altKey) { e.preventDefault(); const t = timeAt(e.clientX); zoom(e.deltaY < 0 ? 1.25 : 0.8); TL.scroll = Math.max(0, t * TL.pxPerSec - (e.clientX - laneLeft())); redraw(); }
    else if (e.ctrlKey) { e.preventDefault(); ((e.target as HTMLElement).closest('.tl-area') ?? vArea).scrollTop += e.deltaY; }
    else if (!e.shiftKey || !(e.target as HTMLElement).closest('.tl-heads')) { e.preventDefault(); TL.scroll = Math.max(0, TL.scroll + (e.deltaX || e.deltaY)); redraw(); }
  }, { passive: false });

  function zoom(k: number | 'fit') {
    const w = ruler.getBoundingClientRect().width || 600, end = cut.end();
    TL.pxPerSec = k === 'fit' ? Math.max(0.5, w / Math.max(1, end ? end * 1.05 : seq.cur?.length ?? 60)) : Math.max(0.5, Math.min(3000, TL.pxPerSec * k));
    if (k === 'fit') TL.scroll = 0;
    redraw();
  }
  function redraw() { drawBar(); drawRuler(); drawHead(); drawClips(); el.classList.toggle('no-seq', !seq.cur); }
  drawTracks(); share();
  onTime(() => {
    if (T.speed) { const x = xOf(T.t), w = ruler.getBoundingClientRect().width; if (x > w - 20 || x < 0) { TL.scroll = Math.max(0, T.t * TL.pxPerSec - w * 0.1); drawClips(); } }
    drawHead(); drawRuler();
  });
  let trackCount = TRACKS.length;
  onCut(() => { if (TRACKS.length !== trackCount) { trackCount = TRACKS.length; drawTracks(); } drawBar(); drawClips(); drawRuler(); });
  onSequence(() => { drawTracks(); requestAnimationFrame(() => zoom('fit')); });
  new ResizeObserver(() => { drawRuler(); drawHead(); drawClips(); keepBottom(); }).observe(el);
  /** Scroll so a track shows (its area scrolls up and down on its own). */
  const reveal = (track: string) => requestAnimationFrame(() => revealNow(track));
  const revealNow = (track: string) => { const l = el.querySelector<HTMLElement>(`.tl-lane[data-track="${track}"]`), area = l?.closest<HTMLElement>('.tl-area'); if (!l || !area) return; const a = area.getBoundingClientRect(), r = l.getBoundingClientRect(); if (r.top < a.top) area.scrollTop -= a.top - r.top; else if (r.bottom > a.bottom) area.scrollTop += r.bottom - a.bottom; };
  return { el, redraw, zoom, reveal, focused: () => el.contains(document.activeElement) };
}
