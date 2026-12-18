// The Timeline: video tracks above, audio tracks below (Premiere's layout). Drag a track's lower edge to change that
// track's height, drag the line between video and audio to share the height, Shift+wheel over the track names resizes all
// of them. The ruler shows timecode; click or drag it to move the playhead. Tools sit in the timeline's own bar.
// (Clips arrive with step 4: cutting. The parts here are the ones that don't need them.)
import { h } from '@forge/controls/dom';
import { icon } from '../icons';
import { keys } from '../keys';
import { PREFS, setPrefs } from '../prefs';
import { onSequence, seq, timecode } from '../sequence';
import { drawPlayhead, drawRuler as rulerOn } from '@forge/controls/timeruler';
import { T, onTime } from '../transport';
const seek = (t: number) => T.seek(t);

export interface Track { id: string; kind: 'video' | 'audio'; name: string }
export const TRACKS: Track[] = [{ id: 'V2', kind: 'video', name: 'V2' }, { id: 'V1', kind: 'video', name: 'V1' }, { id: 'A1', kind: 'audio', name: 'A1' }, { id: 'A2', kind: 'audio', name: 'A2' }];
const MIN_H = 24, MAX_H = 240, DEF_H = { video: 46, audio: 42 };
export const trackH = (t: Track) => PREFS.trackH?.[t.id] ?? DEF_H[t.kind];
function setTrackH(id: string, v: number) { setPrefs({ trackH: { ...(PREFS.trackH ?? {}), [id]: Math.round(Math.max(MIN_H, Math.min(MAX_H, v))) } }); }

/** The tool in use (the timeline's bar shows it); `snap` is the magnet. */
export const TL = { tool: 'select', snap: true, pxPerSec: 60, scroll: 0 };
export const TOOLS: [id: string, label: string, letter: string][] = [['select', 'Selection', 'V'], ['ripple', 'Ripple edit', 'B'], ['roll', 'Rolling edit', 'N'], ['razor', 'Razor', 'C'], ['slip', 'Slip', 'Y'], ['slide', 'Slide', 'U'], ['hand', 'Hand', 'H']];

export function timelinePanel(): { el: HTMLElement; redraw: () => void; zoom: (k: number | 'fit') => void } {
  const el = h('div', { class: 'tl' });
  const bar = h('div', { class: 'tl-bar' });
  const ruler = h('canvas', { class: 'tl-ruler', title: 'Click or drag to move the playhead' }) as HTMLCanvasElement;
  const heads = { video: h('div', { class: 'tl-heads video' }), audio: h('div', { class: 'tl-heads audio' }) };
  const lanes = { video: h('div', { class: 'tl-lanes video' }), audio: h('div', { class: 'tl-lanes audio' }) };
  const vArea = h('div', { class: 'tl-area video' }, heads.video, lanes.video), aArea = h('div', { class: 'tl-area audio' }, heads.audio, lanes.audio);
  const split = h('div', { class: 'tl-split', title: 'Drag to share the height between video and audio tracks' });
  const playhead = h('div', { class: 'tl-ph' });
  const body = h('div', { class: 'tl-body' }, vArea, split, aArea, playhead);
  const empty = h('div', { class: 'tl-empty' }, 'Clips go on the timeline with step 4 (cutting). For now: double-click a clip in the Bin to play it in Source.');
  el.append(bar, h('div', { class: 'tl-top' }, h('div', { class: 'tl-tc', title: 'The playhead’s time' }), ruler), body, empty);

  // ── the bar: tools, snapping, zoom
  const drawBar = () => {
    bar.replaceChildren(
      ...TOOLS.map(([id, label, letter]) => h('button', { type: 'button', class: `tl-tool${TL.tool === id ? ' on' : ''}`, title: `${label} (${keys.label(`tool.${id}`) || letter})`, onclick: () => keys.run(`tool.${id}`) }, letter)),
      h('span', { class: 'tl-gap' }),
      h('button', { type: 'button', class: `tl-tool wide${TL.snap ? ' on' : ''}`, title: `Snapping: clips snap to cuts, markers and the playhead (${keys.label('view.snap')})`, onclick: () => keys.run('view.snap') }, 'Snap'),
      h('button', { type: 'button', class: 'tl-tool', title: `Zoom out (${keys.label('view.zoomOut')})`, onclick: () => keys.run('view.zoomOut') }, '−'),
      h('button', { type: 'button', class: 'tl-tool', title: `Zoom in (${keys.label('view.zoomIn')})`, onclick: () => keys.run('view.zoomIn') }, '+'),
      h('button', { type: 'button', class: 'tl-tool wide', title: `The whole sequence (${keys.label('view.zoomFit')})`, onclick: () => keys.run('view.zoomFit') }, 'Fit'));
  };

  // ── tracks: names on the left, lanes on the right, a grip on each lower edge
  const drawTracks = () => {
    for (const kind of ['video', 'audio'] as const) {
      const list = TRACKS.filter((t) => t.kind === kind);
      heads[kind].replaceChildren(...list.map((t) => {
        const grip = h('div', { class: 'tl-grip', title: `Drag to change ${t.name}’s height (Shift+wheel over the names: all of them)` });
        grip.addEventListener('pointerdown', (e) => {
          e.preventDefault(); grip.setPointerCapture(e.pointerId);
          const y0 = e.clientY, h0 = trackH(t);
          const move = (m: PointerEvent) => { setTrackH(t.id, h0 + (m.clientY - y0)); sizeTracks(); };
          grip.addEventListener('pointermove', move);
          grip.addEventListener('pointerup', () => grip.removeEventListener('pointermove', move), { once: true });
        });
        return h('div', { class: `tl-head ${kind}`, 'data-track': t.id, style: { height: `${trackH(t)}px` } },
          h('b', {}, t.name), h('button', { type: 'button', class: 'tl-ic', title: kind === 'video' ? `Show or hide ${t.name}` : `Mute ${t.name}` }, icon(kind === 'video' ? 'film' : 'volume', 13)), grip);
      }));
      lanes[kind].replaceChildren(...list.map((t) => h('div', { class: `tl-lane ${kind}`, 'data-track': t.id, style: { height: `${trackH(t)}px` } })));
    }
  };
  const sizeTracks = () => {
    for (const t of TRACKS) for (const x of el.querySelectorAll<HTMLElement>(`[data-track="${t.id}"]`)) x.style.height = `${trackH(t)}px`;
  };
  // Shift+wheel over the names: every track of that kind taller or shorter.
  for (const kind of ['video', 'audio'] as const) heads[kind].addEventListener('wheel', (e) => {
    if (!e.shiftKey) return; e.preventDefault();
    for (const t of TRACKS.filter((x) => x.kind === kind)) setTrackH(t.id, trackH(t) - Math.sign(e.deltaY || e.deltaX) * 6);
    sizeTracks();
  }, { passive: false });
  // Video and audio scroll together sideways, each on its own up and down.
  const share = () => { const v = PREFS.videoShare ?? 0.55; vArea.style.flex = `${v} 1 0`; aArea.style.flex = `${1 - v} 1 0`; };
  split.addEventListener('pointerdown', (e) => {
    e.preventDefault(); split.setPointerCapture(e.pointerId);
    const r = body.getBoundingClientRect();
    const move = (m: PointerEvent) => { setPrefs({ videoShare: Math.max(0.12, Math.min(0.88, (m.clientY - r.top) / r.height)) }); share(); };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', () => split.removeEventListener('pointermove', move), { once: true });
  });

  // ── ruler and playhead
  const x0 = () => (heads.video.offsetWidth || 72);
  const timeAt = (clientX: number) => (clientX - ruler.getBoundingClientRect().left + TL.scroll) / TL.pxPerSec;
  const drawRuler = () => {
    const r = ruler.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (!r.width) return;
    ruler.width = Math.round(r.width * dpr); ruler.height = Math.round(r.height * dpr);
    const g = ruler.getContext('2d')!; g.scale(dpr, dpr);
    const cs = getComputedStyle(el), fps = seq.cur?.fps ?? 30, ppf = TL.pxPerSec / fps, len = seq.cur?.length ?? 60;
    rulerOn(g, { width: r.width, height: r.height, fps, ppf, frames: Math.round(len * fps), x: (f) => f * ppf - TL.scroll, frameAt: (x) => (x + TL.scroll) / ppf }, 'timecode',
      { label: cs.getPropertyValue('--muted') || '#999', tick: cs.getPropertyValue('--line-2') || '#555' });
    // In and Out
    if (T.markIn !== null || T.markOut !== null) {
      g.globalAlpha = 0.35; g.fillStyle = cs.getPropertyValue('--accent');
      const a = (T.markIn ?? 0) * TL.pxPerSec - TL.scroll, b = (T.markOut ?? len) * TL.pxPerSec - TL.scroll; g.fillRect(a, 0, Math.max(1, b - a), 5); g.globalAlpha = 1;
    }
    drawPlayhead(g, T.t * TL.pxPerSec - TL.scroll, r.height, cs.getPropertyValue('--accent') || '#c9a227');
  };
  const drawHead = () => {
    const x = T.t * TL.pxPerSec - TL.scroll;
    playhead.style.left = `${x0() + x}px`; playhead.hidden = x < 0;
    (el.querySelector('.tl-tc') as HTMLElement).textContent = timecode(T.t, seq.cur?.fps ?? 30);
  };
  ruler.addEventListener('pointerdown', (e) => {
    ruler.setPointerCapture(e.pointerId); seek(timeAt(e.clientX));
    const move = (m: PointerEvent) => seek(timeAt(m.clientX));
    ruler.addEventListener('pointermove', move);
    ruler.addEventListener('pointerup', () => ruler.removeEventListener('pointermove', move), { once: true });
  });
  // Alt+wheel zooms around the pointer (Premiere); the wheel alone scrolls sideways over the ruler.
  el.addEventListener('wheel', (e) => {
    if (e.altKey) { e.preventDefault(); const t = timeAt(e.clientX); zoom(e.deltaY < 0 ? 1.25 : 0.8); TL.scroll = Math.max(0, t * TL.pxPerSec - (e.clientX - ruler.getBoundingClientRect().left)); redraw(); }
    else if (e.target === ruler) { e.preventDefault(); TL.scroll = Math.max(0, TL.scroll + (e.deltaX || e.deltaY)); redraw(); }
  }, { passive: false });

  function zoom(k: number | 'fit') {
    const w = ruler.getBoundingClientRect().width || 600;
    TL.pxPerSec = k === 'fit' ? Math.max(0.5, w / Math.max(1, seq.cur?.length ?? 60)) : Math.max(0.5, Math.min(3000, TL.pxPerSec * k));
    if (k === 'fit') TL.scroll = 0;
    redraw();
  }
  function redraw() { drawBar(); drawRuler(); drawHead(); el.classList.toggle('no-seq', !seq.cur); }
  drawTracks(); share();
  onTime(() => {
    if (T.speed) { const x = T.t * TL.pxPerSec - TL.scroll, w = ruler.getBoundingClientRect().width; if (x > w - 20 || x < 0) TL.scroll = Math.max(0, T.t * TL.pxPerSec - w * 0.1); }
    drawHead(); drawRuler();
  });
  // Clips dropped from the Bin: placing them comes with step 4.
  el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('text/x-cf-media')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
  onSequence(() => { drawTracks(); requestAnimationFrame(() => zoom('fit')); });
  new ResizeObserver(() => { drawRuler(); drawHead(); }).observe(el);
  return { el, redraw, zoom };
}
