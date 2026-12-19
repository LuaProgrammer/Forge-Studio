// Program: the sequence on one screen, following its playhead, drawn on the graphics card (compositor.ts) from what
// scene.ts says shows: every visible video track bottom to top with each clip's Motion, opacity and effects, transitions
// and titles; the captions on a layer above (so they can be dragged). Every unmuted audio clip plays with its volume, pan,
// fades and speed. As in Source, the sound card's clock moves the playhead while sound plays at 1×, and each picture is
// drawn for where the playhead is when the last one is done (a slow PC drops pictures, never slows down); paused,
// scrubbing or shuttling it draws the frame at the playhead, the newest asked for.
import { AHEAD, ears, heardLate } from './clipview';
import { drawCaptions, type CaptionBox } from './captions';
import { busOf, clipOutput, playPiece } from './audio';
import { noiseFinder, readyFor } from './soundinfo';
import { Compositor } from './compositor';
import { cut, endOf, srcAt, TRACKS, type Clip } from './edit';
import { sounds, type Media } from './media';
import { drawTitle, Feed, shownAt, type Scene } from './scene';
import type { Transport } from './transport';

const EPS = 1e-6;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ProgramView {
  readonly comp: Compositor;
  readonly overlay: HTMLCanvasElement;
  private feed: Feed;
  private gen = 0; private running = false;
  private want: number | null = null; private busy = false;
  private playing: AudioBufferSourceNode[] = [];
  private soundKey = '';
  /** Called after each picture is drawn (tests read it then). */
  onDraw: (() => void) | null = null;
  /** Where the captions showing are (0…1 of the frame), for dragging them in the player. */
  captionBoxes: CaptionBox[] = [];
  constructor(readonly canvas: HTMLCanvasElement, readonly tr: Transport, readonly find: (id: string) => Media | undefined) {
    this.comp = new Compositor(canvas, true);
    this.overlay = document.createElement('canvas'); this.overlay.className = 'pl-overlay'; canvas.after(this.overlay);
    this.feed = new Feed(find, 1, 1);
    tr.on(() => this.follow());
    cut.on(() => this.changed());
  }
  scene(): Scene { return { clips: cut.clips, off: cut.off, trackOrder: TRACKS.map((t) => t.id), find: this.find }; }
  /** The clip Program shows on top at `t` (tests, the Timeline). */
  topAt(t: number): Clip | null { return shownAt(this.scene(), t).at(-1)?.clip ?? null; }
  resized() { this.feed.reset(); this.request(this.tr.t); }
  /** Something changed: draw again; the sound starts again only when what is heard changed. */
  changed() {
    const key = JSON.stringify([cut.clips.filter((c) => c.kind === 'audio'), [...cut.off]]);
    if (this.running && key !== this.soundKey) { this.soundKey = key; this.stopSound(); this.startSound(); }
    this.soundKey = key;
    this.request(this.tr.t);
  }
  /** The same picture again (captions typed or dragged). */
  recaption() { this.request(this.tr.t); }
  private follow() {
    const tr = this.tr;
    if (tr.speed === 1 && !this.running) { this.running = true; this.startSound(); }
    else if (tr.speed !== 1 && this.running) { this.running = false; this.stopSound(); this.feed.rest(); }
    this.request(tr.t);
  }
  /** Draw the frame at `t` as soon as the one being drawn is done (the newest asked for wins). */
  private request(t: number) {
    this.want = t; if (this.busy) return;
    this.busy = true;
    void (async () => {
      try { while (this.want !== null) { const at = this.want; this.want = null; await this.draw(at, this.running); } }
      catch (e) { console.warn('program', e); }
      finally { this.busy = false; }
    })();
  }
  /** Fetch every picture first, then draw them all at once (nothing half-drawn reaches the screen). */
  private async draw(t: number, playing: boolean) {
    const W = this.canvas.width, H = this.canvas.height; if (W < 2 || H < 2) return;
    this.comp.resize(W, H); this.feed.frameW = W; this.feed.frameH = H;
    const shown = shownAt(this.scene(), t), pics = [];
    for (const s of shown) pics.push(s.clip.kind === 'title' ? null : await this.feed.frame(s.clip, s.src, playing));
    this.comp.begin();
    shown.forEach((s, i) => {
      if (s.clip.kind === 'title') { const p = this.title(s.clip, W, H); this.comp.draw({ ...p, clip: s.clip, t, mix: s.mix }); return; }
      const p = pics[i]; if (p) this.comp.draw({ ...p, clip: s.clip, t, mix: s.mix });
    });
    if (this.overlay.width !== W || this.overlay.height !== H) { this.overlay.width = W; this.overlay.height = H; }
    const g = this.overlay.getContext('2d')!; g.clearRect(0, 0, W, H);
    this.captionBoxes = drawCaptions(g, W, H, t);
    this.onDraw?.();
  }
  private titleCanvas: OffscreenCanvas | null = null;
  private title(c: Clip, W: number, H: number) {
    const cv = (this.titleCanvas ??= new OffscreenCanvas(W, H)); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d')!; g.clearRect(0, 0, W, H);
    drawTitle(g, c, W, H);
    return { src: cv, w: W, h: H };
  }

  // ── sound
  private startSound() {
    const tr = this.tr, g = ++this.gen, t0 = tr.t;
    const heard = tr.quiet ? [] : cut.clips.filter((c) => c.kind === 'audio' && !cut.off.has(c.track) && endOf(c) > t0 + EPS && (() => { const m = this.find(c.media); return !!m && !!sounds(m); })());
    if (!heard.length) return;
    const ctx = ears(); void ctx.resume();
    const c0 = ctx.currentTime + 0.08;
    tr.clock = () => t0 + Math.max(0, ctx.currentTime - c0 - heardLate(ctx));
    for (const c of heard) void this.feedSound(g, c, ctx, c0, t0);
  }
  private stopSound() {
    this.gen++; this.tr.clock = null;
    for (const n of this.playing) { try { n.stop(); } catch { /* already over */ } }
    this.playing = [];
  }
  /** One clip's sound, handed to the sound card a little ahead of its time. */
  private async feedSound(g: number, c: Clip, ctx: AudioContext, c0: number, t0: number) {
    const now = () => t0 + (ctx.currentTime - c0);
    while (g === this.gen && c.start - now() > AHEAD + 0.4) await sleep(100);
    if (g !== this.gen) return;
    const m = this.find(c.media), sink = m && sounds(m); if (!sink) return;
    await readyFor(ctx, c, this.find); if (g !== this.gen) return;
    const a = Math.max(c.start, t0), b = endOf(c), out = clipOutput(ctx, c, a, b, c0 + (a - t0), 1, busOf(ctx), noiseFinder(this.find));
    const it = sink.buffers(srcAt(c, a), srcAt(c, b));
    try {
      for await (const { buffer, timestamp } of it) {
        if (g !== this.gen) break;
        const n = playPiece(ctx, c, buffer, timestamp, a, b, c0 + (a - t0), out);
        if (n) { this.playing.push(n); n.onended = () => { this.playing = this.playing.filter((x) => x !== n); }; }
        const seqT = c.start + (timestamp - c.in) / (c.speed ?? 1);
        while (g === this.gen && seqT - now() > AHEAD) await sleep(60);
      }
    } finally { await it.return(undefined); }
  }
}
