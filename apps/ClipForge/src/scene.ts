// What the sequence shows at a moment, and the pictures for it; Program and export both draw with this (on the
// Compositor). Every video track that isn't hidden, bottom to top, so clips with a smaller zoom or less opacity show what
// is under them; a transition draws the clips on both sides of its cut; titles are drawn as text. Frames are decoded at
// the size they are shown (never larger than the file), one after the other while playing or exporting.
import { CanvasSink, type WrappedCanvas } from 'mediabunny';
import { CAPTION } from './captions';
import { DEFS, TRANSITION_LENGTH, val, type Transition } from './clipprops';
import { endOf, srcAt, type Clip } from './edit';
import type { Mix } from './compositor';
import { readerOf, type Media } from './media';
import { drawMotion } from './motion';
import { proxyTrack } from './proxies';

export interface Scene { clips: Clip[]; off: Set<string>; trackOrder: string[]; find: (id: string) => Media | undefined }
export interface Shown { clip: Clip; src: number; mix?: Mix }

const hits = (c: Clip, t: number) => c.start <= t + 1e-6 && endOf(c) > t + 1e-6;
/** How far into a transition `t` is (0…1), and the clip on its other side; null: not in one. */
function transitionAt(s: Scene, track: Clip[], t: number): { a: Clip | null; b: Clip | null; p: number; tr: Transition } | null {
  for (const b of track) {
    if (b.tin) {
      const d = b.tin.dur || TRANSITION_LENGTH, a = track.find((x) => x !== b && Math.abs(endOf(x) - b.start) < 1e-4) ?? null;
      const from = a ? b.start - d / 2 : b.start;
      if (t >= from - 1e-6 && t < from + d - 1e-6) return { a, b, p: (t - from) / d, tr: b.tin };
    }
    if (b.tout) {
      const d = b.tout.dur || TRANSITION_LENGTH, from = endOf(b) - d;
      if (t >= from - 1e-6 && t < endOf(b) - 1e-6) return { a: b, b: null, p: (t - from) / d, tr: b.tout };
    }
  }
  return null;
}
/** The two sides of a transition, drawn as its kind says (`a` going, `b` coming; either may be missing: from or to nothing). */
function mixes(kind: string, p: number): [Mix, Mix] {
  switch (kind) {
    case 'dipBlack': case 'dipWhite': { const c = kind === 'dipBlack' ? 0 : 1; return p < 0.5 ? [{ dim: [c, c, c, p * 2] }, { opacity: 0 }] : [{ opacity: 0 }, { dim: [c, c, c, (1 - p) * 2] }]; }
    case 'wipe': return [{}, { wipe: p }];
    case 'push': return [{ shiftX: -p }, { shiftX: 1 - p }];
    case 'zoom': return [{}, { opacity: p, zoom: 0.75 + 0.25 * p }];
    default: return [{}, { opacity: p }];
  }
}
/** What shows at `t`, bottom to top. */
export function shownAt(s: Scene, t: number): Shown[] {
  const out: Shown[] = [];
  const video = s.trackOrder.filter((id) => id[0] === 'V').reverse();   // V1 first: the higher tracks cover it
  for (const tr of video) {
    if (s.off.has(tr)) continue;
    const track = s.clips.filter((c) => c.track === tr && (c.kind === 'video' || c.kind === 'title')).sort((a, b) => a.start - b.start);
    const x = transitionAt(s, track, t);
    if (x) {
      const [ma, mb] = mixes(x.tr.kind, x.p);
      // No clip on one side: that side is nothing (a fade from or to what is under it, or black).
      if (x.a && x.b) { out.push({ clip: x.a, src: srcAt(x.a, t), mix: ma }, { clip: x.b, src: srcAt(x.b, t), mix: mb }); }
      else if (x.b) out.push({ clip: x.b, src: srcAt(x.b, t), mix: x.tr.kind === 'dipBlack' || x.tr.kind === 'dipWhite' ? { dim: [x.tr.kind === 'dipBlack' ? 0 : 1, x.tr.kind === 'dipBlack' ? 0 : 1, x.tr.kind === 'dipBlack' ? 0 : 1, 1 - x.p] } : mixes(x.tr.kind, x.p)[1] });
      else if (x.a) { const q = 1 - x.p; out.push({ clip: x.a, src: srcAt(x.a, t), mix: x.tr.kind === 'dipBlack' || x.tr.kind === 'dipWhite' ? { dim: [x.tr.kind === 'dipBlack' ? 0 : 1, x.tr.kind === 'dipBlack' ? 0 : 1, x.tr.kind === 'dipBlack' ? 0 : 1, x.p] } : x.tr.kind === 'wipe' ? { wipe: q } : x.tr.kind === 'push' ? { shiftX: -x.p } : { opacity: q } }); }
      continue;
    }
    const c = track.find((k) => hits(k, t));
    if (c) out.push({ clip: c, src: srcAt(c, t) });
  }
  return out;
}
/** The audio clips heard at some point between `a` and `b` (tracks that aren't muted). */
export const heardIn = (s: Scene, a: number, b: number) => s.clips.filter((c) => c.kind === 'audio' && !s.off.has(c.track) && endOf(c) > a + 1e-6 && c.start < b - 1e-6);

/* ───── titles: text clips on video tracks ───── */
export const TITLE = { size: 0.09, lowerSize: 0.05 };
/** A title drawn on a transparent canvas the size of the frame. */
export function drawTitle(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, c: Clip, W: number, H: number) {
  const text = (c.text ?? '').trim() || (c.style === 'lower' ? 'Name\nWhat they do' : 'Title');
  const lines = text.split('\n'), lower = c.style === 'lower';
  const px = (c.size ?? (lower ? TITLE.lowerSize : TITLE.size)) * H, lh = px * 1.2;
  g.save(); g.textBaseline = 'middle';
  if (lower) {
    const [x, y] = c.pos ?? [0.06, 0.8]; g.font = `700 ${px}px "Segoe UI", system-ui, sans-serif`;
    const w0 = g.measureText(lines[0]).width; g.font = `400 ${px * 0.72}px "Segoe UI", system-ui, sans-serif`;
    const w1 = lines[1] ? g.measureText(lines.slice(1).join(' ')).width : 0, bw = Math.max(w0, w1) + px * 1.2, bh = lh * (lines[1] ? 1.9 : 1.15);
    g.fillStyle = 'rgba(16,16,16,.82)'; g.fillRect(x * W, y * H - bh / 2, bw, bh);
    g.fillStyle = '#c9a227'; g.fillRect(x * W, y * H - bh / 2, px * 0.18, bh);
    g.fillStyle = '#fff'; g.font = `700 ${px}px "Segoe UI", system-ui, sans-serif`; g.textAlign = 'left';
    g.fillText(lines[0], x * W + px * 0.55, y * H - (lines[1] ? lh * 0.38 : 0));
    if (lines[1]) { g.fillStyle = 'rgba(255,255,255,.8)'; g.font = `400 ${px * 0.72}px "Segoe UI", system-ui, sans-serif`; g.fillText(lines.slice(1).join(' '), x * W + px * 0.55, y * H + lh * 0.45); }
  } else {
    const [x, y] = c.pos ?? [0.5, 0.5]; g.font = `800 ${px}px "Segoe UI", system-ui, sans-serif`; g.textAlign = 'center';
    g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = px * 0.25; g.shadowOffsetY = px * 0.05; g.fillStyle = '#fff';
    lines.forEach((l, i) => g.fillText(l, x * W, y * H + (i - (lines.length - 1) / 2) * lh));
  }
  g.restore();
}

/* ───── decoding the pictures ───── */
type Pic = { src: TexImageSource; w: number; h: number };
/** Pictures of clips at any moment: one decoder per file and size, read in order while playing or exporting. */
export class Feed {
  private sinks = new Map<string, { sink: CanvasSink; reader: unknown }>();
  private runs = new Map<string, { it: AsyncGenerator<WrappedCanvas, void, unknown>; cur: WrappedCanvas | null; next: WrappedCanvas | null; last: number; sink: CanvasSink }>();
  /** Titles and animations are drawn by ClipForge, each clip on its own canvas (several can show at once). */
  private drawn = new Map<string, OffscreenCanvas | HTMLCanvasElement>();
  /** `proxies`: show proxies where there are (Source and Program; never exports). */
  constructor(private find: (id: string) => Media | undefined, public frameW: number, public frameH: number, public proxies = false) { }
  /** How wide to decode a clip: the frame's width at its largest zoom, never more than the file. */
  private width(m: Media, c: Clip) {
    const zooms = [c.p?.zoom?.v ?? DEFS.zoom.def, ...(c.p?.zoom?.k ?? []).map((k) => k.v)], z = Math.max(1, ...zooms);
    const fit = Math.min(this.frameW / (m.w ?? 1920), this.frameH / (m.h ?? 1080));
    return Math.max(16, Math.min(m.w ?? 1920, Math.ceil(((m.w ?? 1920) * fit * z) / 16) * 16));
  }
  private sinkFor(m: Media, c: Clip) {
    const px = this.proxies ? proxyTrack(m) : null, w = this.width(m, c), key = `${m.id}@${w}${px ? 'p' : ''}`, r = px ?? readerOf(m), had = this.sinks.get(key);
    if (had && had.reader === r) return had.sink;
    const sink = new CanvasSink(px ?? readerOf(m)!.video!, { width: px ? Math.min(w, px.displayWidth) : w, fit: 'contain', poolSize: 10 });
    this.sinks.set(key, { sink, reader: r }); return sink;
  }
  /** The picture of `c` at its source moment `src` (`playing`: the next one in order, decoded ahead). */
  async frame(c: Clip, src: number, playing: boolean, W = this.frameW, H = this.frameH): Promise<Pic | null> {
    if (c.kind === 'title') {
      const cv = this.canvasOf(c.id, W, H, false) as OffscreenCanvas;
      const g = cv.getContext('2d')!; g.clearRect(0, 0, W, H); drawTitle(g, c, W, H);
      return { src: cv, w: W, h: H };
    }
    const m = this.find(c.media), r = m && readerOf(m); if (!m || !r) return null;
    if (r.motion) {
      // Drawn as vectors at the size it shows (its largest zoom), never larger than needed: sharp, and as quick as can be.
      const mo = r.motion, w = this.width(m, c), h = Math.max(16, Math.round((mo.h * w) / Math.max(1, mo.w)));
      const cv = this.canvasOf(c.id, w, h, true);
      drawMotion(mo, src, w, h, cv, c.words);
      return { src: cv, w, h };
    }
    if (r.still) return { src: r.still, w: r.still.width, h: r.still.height };
    if (!r.video) return null;
    const length = m.duration ?? Infinity, at = Math.max(0, Math.min(src, length - 1e-3));
    const sink = this.sinkFor(m, c);
    if (!playing) { this.runs.delete(c.id); const w = await sink.getCanvas(at).catch(() => null); return w ? { src: w.canvas as HTMLCanvasElement, w: w.canvas.width, h: w.canvas.height } : null; }
    let run = this.runs.get(c.id);
    if (!run || run.sink !== sink || at < run.last - 1e-4 || (run.next && at - run.next.timestamp > 0.5)) {
      void run?.it.return(undefined);
      const it = sink.canvases(at), first = await it.next();
      run = { it, cur: null, next: first.done ? null : (first.value as WrappedCanvas), last: at, sink }; this.runs.set(c.id, run);
    }
    run.last = at;
    while (run.next && run.next.timestamp <= at + 1e-4) { run.cur = run.next; const n = await run.it.next(); run.next = n.done ? null : (n.value as WrappedCanvas); }
    const w = run.cur ?? run.next;
    return w ? { src: w.canvas as HTMLCanvasElement, w: w.canvas.width, h: w.canvas.height } : null;
  }
  private canvasOf(id: string, w: number, h: number, dom: boolean) {
    let cv = this.drawn.get(id);
    if (!cv || (cv instanceof OffscreenCanvas) === dom) { cv = dom ? document.createElement('canvas') : new OffscreenCanvas(w, h); this.drawn.set(id, cv); }
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return cv;
  }
  /** Stop reading ahead (playing stopped). */
  rest() { for (const r of this.runs.values()) void r.it.return(undefined); this.runs.clear(); }
  /** Forget everything (sizes changed, files relinked). */
  reset() { this.rest(); this.sinks.clear(); this.drawn.clear(); }
}
export { CAPTION };
