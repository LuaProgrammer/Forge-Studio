// Where a playhead is and how it moves: play, J / K / L shuttling, frame steps, In and Out. There are two, as in
// Premiere: Source (the clip opened from the Bin) and Program (the sequence). The keys drive the one in front (`active`):
// the player last clicked, or Source right after a clip is opened. Every panel that shows time listens here.
// While sound plays, the sound card's clock moves the playhead (`clock`), so pictures follow the sound and stay in sync.
import { cut } from './edit';
import { seq } from './sequence';

export class Transport {
  t = 0; speed = 0;
  markIn: number | null = null; markOut: number | null = null;
  /** The time the sound is at, while it plays; null: the screen's clock moves the playhead. */
  clock: (() => number) | null = null;
  /** Play without sound (while the desktop sound is recorded, so the sequence's own isn't recorded again). */
  quiet = false;
  private listeners: (() => void)[] = [];
  private last = 0; private raf = 0; private limit = 0;
  /** `playEnd`: where playing stops (the end of the last clip on the sequence); the playhead itself can go to `length`. */
  constructor(readonly name: 'source' | 'program', readonly length: () => number, readonly fps: () => number, readonly playEnd: () => number = length) { }
  on(f: () => void) { this.listeners.push(f); }
  tell() { for (const f of this.listeners) f(); }
  private snap(t: number) { return Math.round(t * this.fps()) / this.fps(); }
  seek(t: number) { this.t = Math.max(0, Math.min(this.length(), this.snap(t))); this.tell(); }
  step(frames: number) { this.stop(); this.seek(this.t + frames / this.fps()); }
  private tick = (now: number) => {
    if (!this.speed) return;
    const dt = (now - this.last) / 1000; this.last = now;
    const c = this.clock?.();
    this.t = Math.max(0, Math.min(this.limit, c ?? this.t + dt * this.speed));
    if ((this.speed < 0 && this.t <= 0) || (this.speed > 0 && this.t >= this.limit)) { this.speed = 0; this.clock = null; this.t = this.snap(this.t); }
    this.tell();
    if (this.speed) this.raf = requestAnimationFrame(this.tick);
  };
  play(speed = 1) {
    const end = this.playEnd() || this.length();
    if (speed && this.speed === 0 && speed > 0 && this.t >= end - 1e-6 && this.t < end + 1e-6) this.t = 0;   // at the end: from the start
    this.limit = this.t < end - 1e-6 ? end : this.length();
    for (const o of [source, program]) if (o !== this && o.speed) o.stop();
    cancelAnimationFrame(this.raf); this.speed = speed; this.clock = null; this.last = performance.now();
    if (speed) this.raf = requestAnimationFrame(this.tick);
    this.tell();
  }
  stop() { if (!this.speed) return; this.speed = 0; this.clock = null; cancelAnimationFrame(this.raf); this.t = this.snap(this.t); this.tell(); }
  toggle() { if (this.speed) this.stop(); else this.play(1); }
  /** J and L: each press goes faster in that direction (1×, 2×, 4×, 8×), as in Premiere; K stops. */
  shuttle(dir: 1 | -1) { const s = this.speed; this.play(Math.sign(s) === dir ? Math.max(-8, Math.min(8, s * 2)) : dir); }
  mark(which: 'in' | 'out' | 'clear') {
    if (which === 'clear') this.markIn = this.markOut = null;
    else if (which === 'in') { this.markIn = this.t; if (this.markOut !== null && this.markOut < this.t) this.markOut = null; }
    else { this.markOut = this.t; if (this.markIn !== null && this.markIn > this.t) this.markIn = null; }
    this.tell();
  }
}

/** What Source shows; set by the player when a clip is opened. */
export const sourceClip: { length: number; fps: number } = { length: 0, fps: 30 };
export const source = new Transport('source', () => sourceClip.length, () => sourceClip.fps);
/** The sequence goes on past its last clip (room to place more), playing stops at the last clip's end. */
export const program = new Transport('program', () => Math.max(seq.cur?.length ?? 60, cut.end() + 30), () => seq.cur?.fps ?? 30, () => cut.end());
/** The sequence's playhead (the Timeline's). */
export const T = program;
export const onTime = (f: () => void) => program.on(f);

let front: Transport = program;
const focusListeners: (() => void)[] = [];
export const active = () => front;
export function focus(t: Transport) { if (front === t) return; front = t; for (const f of focusListeners) f(); }
export const onFocus = (f: () => void) => focusListeners.push(f);
