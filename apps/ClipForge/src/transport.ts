// Where the playhead is and how it moves: play, J / K / L shuttling, frame steps, In and Out. Every panel that shows time
// listens here. (Nothing is decoded yet: playing moves the playhead at the sequence's frame rate.)
import { seq } from './sequence';

export const T = { t: 0, speed: 0, markIn: null as number | null, markOut: null as number | null, listeners: [] as (() => void)[] };
export const onTime = (f: () => void) => T.listeners.push(f);
const tell = () => { for (const f of T.listeners) f(); };
const fps = () => seq.cur?.fps ?? 30, length = () => seq.cur?.length ?? 60;
const snap = (t: number) => Math.round(t * fps()) / fps();

export function seek(t: number) { T.t = Math.max(0, Math.min(length(), snap(t))); tell(); }
export function step(frames: number) { stop(); seek(T.t + frames / fps()); }
let last = 0, raf = 0;
function tick(now: number) {
  if (!T.speed) return;
  const dt = (now - last) / 1000; last = now;
  T.t = Math.max(0, Math.min(length(), T.t + dt * T.speed));
  if ((T.speed < 0 && T.t <= 0) || (T.speed > 0 && T.t >= length())) T.speed = 0;
  tell();
  if (T.speed) raf = requestAnimationFrame(tick);
}
export function play(speed = 1) { cancelAnimationFrame(raf); T.speed = speed; last = performance.now(); if (speed) raf = requestAnimationFrame(tick); tell(); }
export function stop() { if (!T.speed) return; T.speed = 0; cancelAnimationFrame(raf); T.t = snap(T.t); tell(); }
export const toggle = () => (T.speed ? stop() : play(1));
/** J and L: each press goes faster in that direction (1×, 2×, 4×, 8×), as in Premiere; K stops. */
export function shuttle(dir: 1 | -1) { const s = T.speed; play(Math.sign(s) === dir ? Math.max(-8, Math.min(8, s * 2)) : dir); }
export function mark(which: 'in' | 'out' | 'clear') { if (which === 'clear') { T.markIn = T.markOut = null; } else if (which === 'in') T.markIn = T.t; else T.markOut = T.t; tell(); }
