// One clip on one screen, following a playhead: the picture at the playhead's time, and its sound while it plays.
// Playing forward at 1× the sound card's clock moves the playhead (Transport.clock), and pictures are drawn when their
// time comes, so they stay in sync with the sound; frames that come too late are skipped, never slowed down. Faster,
// backward or paused, it shows the frame at the playhead, one decode at a time, always the newest asked for.
type WrappedCanvas = { canvas: HTMLCanvasElement | OffscreenCanvas; timestamp: number; duration: number };
type WrappedAudioBuffer = { buffer: AudioBuffer; timestamp: number; duration: number };
import { hasPictures, pictures, readerOf, sounds, type Media, type PictureSink, type SoundSink } from './media';
import type { Transport } from './transport';

let audioCtx: AudioContext | null = null;
/** The one sound output (Source and Program share it). */
export const ears = () => (audioCtx ??= new AudioContext({ latencyHint: 'playback' }));
/** How far ahead sound is handed to the sound card. */
export const AHEAD = 0.6;
/** How long after the sound card's clock a sample is actually heard (its buffer and the speakers' delay; Bluetooth
 *  headphones can add a fifth of a second). The playhead follows what is heard, so pictures land with their sound. */
export const heardLate = (ctx: AudioContext) => Math.min(0.5, Math.max(0, ctx.outputLatency || ctx.baseLatency || 0));

export class ClipView {
  media: Media | null = null;
  private pics: PictureSink | null = null; private snd: SoundSink | null = null; private sinkW = 0;
  private gen = 0;                              // bumps on every start / stop / new clip: old loops end
  private want: number | null = null; private busy = false;
  private frames: AsyncGenerator<WrappedCanvas, void, unknown> | null = null; private next: WrappedCanvas | null = null; private fetching = false;
  private playing: AudioBufferSourceNode[] = [];
  private shown = -1;
  /** Called after each picture is drawn (tests read the canvas then). */
  onDraw: (() => void) | null = null;
  constructor(readonly canvas: HTMLCanvasElement, readonly tr: Transport) {
    tr.on(() => this.follow());
  }
  /** Show a clip (null: nothing). */
  show(m: Media | null) {
    this.halt(); this.media = m; this.pics = null; this.snd = m ? sounds(m) : null; this.sinkW = 0; this.shown = -1;
    this.clear(); if (m) this.frameAt(this.tr.t);
  }
  /** The canvas changed size: decode at the new size. */
  /** The canvas changed size (which clears it): draw again, at the new size if that needs another decoder. */
  resized() { if (!this.media) return; this.sinkFor(); if (!this.tr.speed) { this.shown = -1; this.frameAt(this.tr.t); } }

  private sinkFor() {
    const m = this.media!, want = Math.min(m.w ?? 1920, Math.max(256, Math.ceil(this.canvas.width / 256) * 256));
    if (!this.pics || want !== this.sinkW) { this.pics = pictures(m, want); this.sinkW = want; return true; }
    return false;
  }
  private follow() {
    const tr = this.tr; if (!this.media) return;
    if (tr.speed === 1 && !this.running) this.start();
    else if (tr.speed !== 1 && this.running) this.halt();
    if (this.running) this.drawDue();
    else this.frameAt(tr.t);
  }
  private running = false;
  /** Play forward at 1×: sound from the playhead on, pictures in step with it. */
  private start() {
    const tr = this.tr, g = ++this.gen, t0 = tr.t; this.running = true;
    if (this.snd) {
      const ctx = ears(); void ctx.resume();
      const c0 = ctx.currentTime + 0.05;            // a little room to get the first sound ready
      tr.clock = () => t0 + Math.max(0, ctx.currentTime - c0 - heardLate(ctx));
      void this.feed(g, this.snd.buffers(t0), ctx, c0, t0);
    }
    if (this.media!.kind !== 'audio' && this.media!.kind !== 'image') { this.sinkFor(); this.frames = this.pics?.canvases(t0) ?? null; this.next = null; this.pull(g); }
  }
  private async feed(g: number, it: AsyncGenerator<WrappedAudioBuffer, void, unknown>, ctx: AudioContext, c0: number, t0: number) {
    try {
      for await (const { buffer, timestamp } of it) {
        if (g !== this.gen) break;
        const at = c0 + (timestamp - t0), node = ctx.createBufferSource(); node.buffer = buffer; node.connect(ctx.destination);
        if (at >= ctx.currentTime) node.start(at); else { const skip = ctx.currentTime - at; if (skip < buffer.duration) node.start(ctx.currentTime, skip); }
        this.playing.push(node); node.onended = () => { this.playing = this.playing.filter((n) => n !== node); };
        while (g === this.gen && timestamp - t0 - (ctx.currentTime - c0) > AHEAD) await new Promise((r) => setTimeout(r, 60));
      }
    } finally { await it.return(undefined); }
  }
  /** Get the next picture ready (one at a time). */
  private pull(g: number) {
    if (this.fetching || !this.frames) return; this.fetching = true;
    const it = this.frames;
    void it.next().then((r) => { this.fetching = false; if (g !== this.gen) { void it.return(undefined); return; } this.next = r.done ? null : (r.value as WrappedCanvas); if (r.done) this.frames = null; this.drawDue(); });
  }
  /** Draw the newest picture whose time has come; far behind (a slow PC): jump ahead instead of crawling. */
  private drawDue() {
    if (!this.next) return;
    const t = this.tr.t, g = this.gen;
    if (t - this.next.timestamp > 0.5 && this.pics) { void this.frames?.return(undefined); this.frames = this.pics.canvases(t); this.next = null; this.pull(g); return; }
    if (this.next.timestamp <= t + 1e-3) { this.paint(this.next.canvas); this.shown = this.next.timestamp; this.next = null; this.pull(g); }
  }
  private halt() {
    this.gen++; this.running = false; this.tr.clock = null;
    for (const n of this.playing) { try { n.stop(); } catch { /* already over */ } }
    this.playing = []; void this.frames?.return(undefined); this.frames = null; this.next = null; this.fetching = false;
  }
  /** Paused, scrubbing or shuttling: the frame at `t` (the newest asked for wins). */
  private frameAt(t: number) {
    const m = this.media; if (!m) return;
    const still = readerOf(m)?.still;
    if (still) { this.paint(still); return; }
    if (m.kind === 'audio' || !(readerOf(m)?.video || readerOf(m)?.motion)) { this.clear(); return; }
    this.want = t; if (this.busy) return;
    if (!this.pics) this.sinkFor();
    const go = async () => {
      this.busy = true;
      while (this.want !== null) {
        const at = this.want; this.want = null;
        if (Math.abs(at - this.shown) < 1e-4) continue;
        const pic = await this.pics!.getCanvas(at).catch(() => null);
        if (pic && this.media === m) { this.paint(pic.canvas); this.shown = at; }
      }
      this.busy = false;
    };
    void go();
  }
  private paint(src: CanvasImageSource & { width: number; height: number }) {
    const c = this.canvas, g = c.getContext('2d')!; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    const k = Math.min(c.width / src.width, c.height / src.height), w = src.width * k, h = src.height * k;
    g.imageSmoothingQuality = 'high'; g.drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h);
    this.onDraw?.();
  }
  private clear() { const c = this.canvas, g = c.getContext('2d')!; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); }
}
