// A gradient's stops on a bar you can work on directly (as in VectorForge): drag a stop to move it, click the bar to
// add one, drag a stop away to remove it, click a stop to change its color.
import { css, lerpColor } from '../../core/color';
import { clamp, h } from '../../core/util';
import { pickColor } from './color-popup';

export type Stop = [number, number[]];
export interface GradientBarOptions {
  /** The stops now, in the order the paint keeps them. */
  stops: () => Stop[];
  /** While dragging or picking. */
  live: (stops: Stop[]) => void;
  /** A change is finished (one undo step). */
  done: () => void;
}

/** True while a stop is being dragged (panels hold off rebuilding). */
export let gradDragging = false;

/** The gradient's color at a position (stops in any order). */
export function colorAt(stops: Stop[], at: number): number[] {
  const s = [...stops].sort((a, b) => a[0] - b[0]);
  if (at <= s[0][0]) return s[0][1].slice();
  for (let i = 1; i < s.length; i++) {
    if (at <= s[i][0]) return lerpColor(s[i - 1][1], s[i][1], (at - s[i - 1][0]) / Math.max(1e-9, s[i][0] - s[i - 1][0]));
  }
  return s[s.length - 1][1].slice();
}

export function gradientBar(o: GradientBarOptions) {
  let stops: Stop[] = o.stops().map((s) => [s[0], s[1].slice()]);
  let away = -1;
  const strip = h('div', { class: 'gbar' }), knobs = h('div', { class: 'gstops' });
  const el = h('div', { class: 'gradbar', title: 'Drag a stop to move it · drag it away to remove it · click the bar to add one · click a stop to change its color' }, strip, knobs) as HTMLElement;
  const draw = () => {
    const list = stops.filter((_, i) => i !== away).sort((a, b) => a[0] - b[0]);
    strip.style.background = `linear-gradient(90deg,${list.map((s) => `${css(s[1])} ${s[0] * 100}%`).join(',')}),repeating-conic-gradient(#bbb 0 25%,#fff 0 50%) 0 0/8px 8px`;
    knobs.replaceChildren(...stops.map((s, i) => h('div', { class: `gstop${i === away ? ' away' : ''}`, 'data-i': String(i), style: `left:${s[0] * 100}%` }, h('i', { style: `background:${css(s[1])}` }))));
  };
  const posOf = (x: number) => { const r = strip.getBoundingClientRect(); return Math.round(clamp((x - r.left) / Math.max(1, r.width), 0, 1) * 1000) / 1000; };
  el.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const knob = (e.target as HTMLElement).closest('.gstop') as HTMLElement | null;
    let i = knob ? Number(knob.dataset.i) : -1, moved = false;
    const added = i < 0;
    stops = o.stops().map((s) => [s[0], s[1].slice()]);
    if (added) { const at = posOf(e.clientX); stops.push([at, colorAt(stops, at)]); i = stops.length - 1; o.live(stops); draw(); }
    const x0 = e.clientX, y0 = e.clientY, mid = el.getBoundingClientRect();
    gradDragging = true;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      stops[i][0] = posOf(ev.clientX);
      away = stops.length > 2 && (ev.clientY < mid.top - 24 || ev.clientY > mid.bottom + 24) ? i : -1;
      o.live(stops.filter((_, k) => k !== away)); draw();
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      gradDragging = false;
      if (away >= 0) { stops.splice(away, 1); away = -1; o.live(stops); draw(); o.done(); return; }
      if (moved || added) { o.done(); return; }
      pickColor(stops[i][1], (c: number[]) => { stops[i][1] = c; o.live(stops); draw(); }, () => o.done());
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });
  draw();
  return el;
}
