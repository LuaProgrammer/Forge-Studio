// The time ruler and the playhead's mark, one copy for every timeline (MotionForge's, ClipForge's). Ticks are frames;
// labels are frame numbers (MotionForge) or timecode (ClipForge). A label is placed every 1, 2, 5, 10… frames or every
// half second, second, 5 seconds… so labels never crowd; small ticks in between when there is room.

export interface RulerView {
  /** Canvas pixels wide and high (CSS px; the context is already scaled). */
  width: number; height: number;
  /** Frames per second; with `timecode` labels it also picks round steps. */
  fps: number;
  /** Pixels per frame. */
  ppf: number;
  /** Where frame `f` is, and the frame at `x`. */
  x(f: number): number; frameAt(x: number): number;
  /** The last frame there is (ticks stop there). */
  frames: number;
}
export interface RulerColors { bg?: string; border?: string; label: string; tick: string }
export type RulerLabels = 'frames' | 'timecode';

/** "00:01:23:12": hours, minutes, seconds, frames. */
export function timecode(t: number, fps: number) {
  const f = Math.round(fps), fr = Math.floor(t * fps + 1e-6), sec = Math.floor(fr / f);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(sec / 3600))}:${p(Math.floor(sec / 60) % 60)}:${p(sec % 60)}:${p(fr % f)}`;
}

/** The frames between labels: the smallest round step that leaves room for a label. */
export function rulerStep(ppf: number, fps: number, labels: RulerLabels) {
  if (labels === 'frames') return [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * ppf >= 46) || 600;
  const F = Math.round(fps), secs = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].map((s) => s * F);
  const steps = [1, 2, 5, 10, ...(F >= 20 ? [Math.round(F / 2)] : []), ...secs];
  return steps.find((s) => s * ppf >= 78) || secs[secs.length - 1];
}

export function drawRuler(g: CanvasRenderingContext2D, v: RulerView, labels: RulerLabels, col: RulerColors) {
  const H = v.height;
  if (col.bg) { g.fillStyle = col.bg; g.fillRect(0, 0, v.width, H); }
  if (col.border) { g.fillStyle = col.border; g.fillRect(0, H - 1, v.width, 1); }
  const step = rulerStep(v.ppf, v.fps, labels);
  // Small ticks: every frame when frames are wide, else every fifth of a step when that leaves room.
  const minor = v.ppf >= 5 ? 1 : step >= 10 && (step / 5) * v.ppf >= 6 && Number.isInteger(step / 5) ? step / 5 : step;
  g.font = '10px system-ui'; g.textBaseline = 'top';
  const f0 = Math.max(0, Math.floor(v.frameAt(0))), f1 = Math.min(v.frames, Math.ceil(v.frameAt(v.width)));
  for (let f = Math.ceil(f0 / minor) * minor; f <= f1; f += minor) {
    const X = Math.round(v.x(f)) + 0.5;
    if (f % step === 0) { g.fillStyle = col.label; g.fillRect(X - 0.5, 12, 1, H - 13); g.fillText(labels === 'frames' ? String(f) : timecode(f / v.fps, v.fps), X + 3, 3); }
    else { g.fillStyle = col.tick; g.fillRect(X - 0.5, H - 6, 1, 5); }
  }
}

/** The playhead: a line down from a five-sided mark at the top. */
export function drawPlayhead(g: CanvasRenderingContext2D, x: number, height: number, color: string) {
  const px = Math.round(x) + 0.5;
  g.fillStyle = color; g.fillRect(px - 0.5, 0, 1, height);
  g.beginPath(); g.moveTo(px - 6, 0); g.lineTo(px + 6, 0); g.lineTo(px + 6, 10); g.lineTo(px, 16); g.lineTo(px - 6, 10); g.closePath(); g.fill();
}
