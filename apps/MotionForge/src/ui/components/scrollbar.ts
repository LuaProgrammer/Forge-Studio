// VectorForge's canvas scroll bar, for surfaces that pan instead of scrolling (the canvas, the timeline): an arrow at
// each end that steps the view (held: it keeps stepping), a thumb to drag, a click on the track pages toward it, and
// the wheel scrolls. Native scrolling areas get the same look from CSS (styles/scrollbars.css).
import { h } from '@forge/motion/core/util';

/** What the view shows: where it starts (from the start of what can be scrolled), its length and the whole length. */
export interface ScrollState { pos: number; len: number; total: number }

export function scrollBar(dir: 'h' | 'v', get: () => ScrollState, by: (d: number) => void, step: () => number) {
  const horiz = dir === 'h';
  const dec = h('button', { class: 'sb-dec', tabindex: '-1', 'aria-label': horiz ? 'Scroll left' : 'Scroll up' });
  const inc = h('button', { class: 'sb-inc', tabindex: '-1', 'aria-label': horiz ? 'Scroll right' : 'Scroll down' });
  const thumb = h('i'), track = h('div', { class: 'sb-track' }, thumb);
  const el = h('div', { class: `cv-sb ${dir}` }, dec, track, inc) as HTMLElement;
  const update = () => {
    const { pos, len, total } = get();
    const size = horiz ? track.clientWidth : track.clientHeight;
    const t = Math.min(size, Math.max(24, (len / Math.max(1e-9, total)) * size));
    const at = Math.max(0, Math.min(size - t, (pos / Math.max(1e-9, total - len)) * (size - t)));
    thumb.style[horiz ? 'width' : 'height'] = `${t}px`;
    thumb.style[horiz ? 'left' : 'top'] = `${at}px`;
    el.classList.toggle('full', len >= total - 1e-6);
  };
  for (const [b, sign] of [[dec, -1], [inc, 1]] as const) {
    b.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const run = () => { by(sign * step()); update(); };
      run();
      let timer = window.setTimeout(function again() { run(); timer = window.setTimeout(again, 40); }, 350);
      const stop = () => { clearTimeout(timer); window.removeEventListener('pointerup', stop); };
      window.addEventListener('pointerup', stop);
    });
  }
  track.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const { pos, len, total } = get();
    if (len >= total) return;
    if (e.target === track) {
      const r = thumb.getBoundingClientRect(), before = horiz ? e.clientX < r.left : e.clientY < r.top;
      by((before ? -1 : 1) * len * 0.9); update();
      return;
    }
    const size = horiz ? track.clientWidth : track.clientHeight, tsize = horiz ? thumb.offsetWidth : thumb.offsetHeight;
    const perPx = (total - len) / Math.max(1, size - tsize), p0 = horiz ? e.clientX : e.clientY;
    let moved = 0;
    track.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    const mv = (ev: PointerEvent) => {
      const want = Math.max(-pos, Math.min(total - len - pos, ((horiz ? ev.clientX : ev.clientY) - p0) * perPx));
      by(want - moved); moved = want; update();
    };
    const up = () => { el.classList.remove('drag'); track.removeEventListener('pointermove', mv); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up); };
    track.addEventListener('pointermove', mv); track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
  });
  el.addEventListener('wheel', (e: WheelEvent) => {
    e.preventDefault(); e.stopPropagation();
    const px = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 16 : 1);
    by(px * (step() / 40)); update();
  }, { passive: false });
  return { el, update };
}
