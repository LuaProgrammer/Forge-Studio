// Program: the sequence on one screen, following its playhead. At each moment it shows the clip on the highest video track
// that isn't hidden, and plays the sound of every clip on audio tracks that aren't muted. As in Source, the sound card's
// clock moves the playhead while sound plays at 1×, and pictures are drawn when their time comes; at a cut the next clip's
// pictures start from where that clip shows its source. Paused, scrubbing or shuttling it shows the frame at the
// playhead, the newest asked for. Clips are fitted into the sequence's frame (Motion's scale and position come with
// effects, step 6).
import type { CanvasSink, WrappedCanvas } from 'mediabunny';
import { AHEAD, ears, heardLate } from './clipview';
import { captionsAt, drawCaptions, type CaptionBox } from './captions';
import { cut, endOf, TRACKS, type Clip } from './edit';
import { pictures, readerOf, sounds, type Media } from './media';
import type { Transport } from './transport';

const EPS = 1e-6;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
interface Segment { clip: Clip | null; from: number; to: number; it: AsyncGenerator<WrappedCanvas, void, unknown> | null; next: WrappedCanvas | null; fetching: boolean; painted: boolean }

export class ProgramView {
  private sinks = new Map<string, { w: number; s: CanvasSink; r: unknown }>();
  private gen = 0; private running = false;
  private want: number | null = null; private busy = false; private shown = '';
  private seg: Segment | null = null;
  private playing: AudioBufferSourceNode[] = [];
  /** Called after each picture is drawn (tests read the canvas then). */
  onDraw: (() => void) | null = null;
  /** Where the captions showing are (0…1 of the frame), for dragging them in the player. */
  captionBoxes: CaptionBox[] = [];
  private capKey = '';
  private lastPic: (CanvasImageSource & { width: number; height: number }) | null = null;
  constructor(readonly canvas: HTMLCanvasElement, readonly tr: Transport, readonly find: (id: string) => Media | undefined) {
    tr.on(() => this.follow());
    cut.on(() => this.changed());
  }
  /** The clip Program shows at `t` (null: black). */
  topAt(t: number): Clip | null {
    for (const tk of TRACKS) {
      if (tk.kind !== 'video' || cut.off.has(tk.id)) continue;
      const c = cut.at(tk.id, t), m = c && this.find(c.media), r = m && readerOf(m);
      if (c && r && (r.video || r.still)) return c;
    }
    return null;
  }
  /** The next time after `t` where what shows may change (a clip's edge on a video track). */
  private nextChange(t: number) {
    let n = Infinity;
    for (const c of cut.clips) if (c.kind === 'video' && !cut.off.has(c.track)) for (const x of [c.start, endOf(c)]) if (x > t + EPS && x < n) n = x;
    return n;
  }
  private srcT = (c: Clip, t: number) => c.in + (t - c.start);
  private sinkOf(m: Media): CanvasSink | null {
    const w = Math.min(m.w ?? 1920, Math.max(256, Math.ceil(this.canvas.width / 256) * 256)), had = this.sinks.get(m.id), r = readerOf(m);
    if (had && had.w === w && had.r === r) return had.s;   // (a relinked file has a new reader)
    const s = pictures(m, w); if (s) this.sinks.set(m.id, { w, s, r }); return s;
  }
  resized() { this.shown = ''; if (!this.running) this.frameAt(this.tr.t); }
  /** Clips changed (an edit, a track hidden or muted): show the change. */
  changed() {
    // Only captions changed (typed, dragged, moved): draw them again, nothing to decode or restart.
    const key = JSON.stringify([cut.clips.filter((c) => c.kind !== 'caption'), [...cut.off]]);
    if (key === this.lastKey) { this.recaption(); return; }
    this.lastKey = key;
    if (this.running) { this.halt(); this.start(); } else { this.shown = ''; this.frameAt(this.tr.t); }
  }
  private lastKey = '';

  private follow() {
    const tr = this.tr;
    if (tr.speed === 1 && !this.running) this.start();
    else if (tr.speed !== 1 && this.running) this.halt();
    if (this.running) this.drawDue(); else this.frameAt(tr.t);
  }
  private start() {
    const tr = this.tr, g = ++this.gen, t0 = tr.t; this.running = true;
    const heard = tr.quiet ? [] : cut.clips.filter((c) => c.kind === 'audio' && !cut.off.has(c.track) && endOf(c) > t0 + EPS && (() => { const m = this.find(c.media); return !!m && !!readerOf(m)?.audio; })());
    if (heard.length) {
      const ctx = ears(); void ctx.resume();
      const c0 = ctx.currentTime + 0.08;
      tr.clock = () => t0 + Math.max(0, ctx.currentTime - c0 - heardLate(ctx));
      for (const c of heard) void this.feed(g, c, ctx, c0, t0);
    }
    this.seg = null; this.drawDue();
  }
  /** One clip's sound, handed to the sound card a little ahead of its time, cut to the clip's In and Out. */
  private async feed(g: number, c: Clip, ctx: AudioContext, c0: number, t0: number) {
    const now = () => t0 + (ctx.currentTime - c0);
    while (g === this.gen && c.start - now() > AHEAD + 0.4) await sleep(100);
    if (g !== this.gen) return;
    const m = this.find(c.media), sink = m && sounds(m); if (!sink) return;
    const from = c.in + Math.max(0, t0 - c.start), it = sink.buffers(from, c.out);
    try {
      for await (const { buffer, timestamp } of it) {
        if (g !== this.gen) break;
        let off = Math.max(0, from - timestamp, c.in - timestamp);
        let len = Math.min(timestamp + buffer.duration, c.out) - (timestamp + off);
        let at = c0 + (c.start + (timestamp + off - c.in) - t0);
        if (at < ctx.currentTime) { const late = ctx.currentTime - at; off += late; len -= late; at = ctx.currentTime; }
        if (len > 1e-4) {
          const node = ctx.createBufferSource(); node.buffer = buffer; node.connect(ctx.destination); node.start(at, off, len);
          this.playing.push(node); node.onended = () => { this.playing = this.playing.filter((n) => n !== node); };
        }
        while (g === this.gen && c.start + (timestamp - c.in) - now() > AHEAD) await sleep(60);
      }
    } finally { await it.return(undefined); }
  }
  /** Playing: draw the newest picture whose time has come; at a cut, the next clip's pictures. */
  private drawDue() {
    const t = this.tr.t;
    if (!this.seg || t >= this.seg.to - EPS || t < this.seg.from - 0.05) this.newSeg(t);
    const s = this.seg!, c = s.clip, ck = captionsAt(t).map((x) => x.id).join();
    // Captions come and go between pictures: a still or black frame is drawn again when they change.
    if (ck !== this.capKey && (!c || readerOf(this.find(c.media)!)?.still)) { this.capKey = ck; if (!c) this.clear(); else s.painted = false; }
    if (!c) return;
    const m = this.find(c.media)!, still = readerOf(m)?.still;
    if (still) { if (!s.painted) { this.paint(still); s.painted = true; } return; }
    if (!s.next) { this.pull(s); return; }
    const at = c.start + (s.next.timestamp - c.in);
    if (t - at > 0.5) { this.newSeg(t); return; }       // far behind (a slow PC): jump ahead instead of crawling
    if (at <= t + 1e-3) { this.paint(s.next.canvas); s.next = null; this.pull(s); }
  }
  private newSeg(t: number) {
    void this.seg?.it?.return(undefined);
    const c = this.topAt(t), to = Math.min(this.nextChange(t), cut.end() || Infinity);
    let it: Segment['it'] = null;
    if (c) { const m = this.find(c.media)!, r = readerOf(m); if (r?.video) it = this.sinkOf(m)?.canvases(this.srcT(c, t), Math.min(c.out, this.srcT(c, to))) ?? null; }
    this.seg = { clip: c, from: t, to, it, next: null, fetching: false, painted: false };
    if (!c) this.clear();
    this.pull(this.seg);
  }
  private pull(s: Segment) {
    if (s.fetching || !s.it) return; s.fetching = true;
    const it = s.it, g = this.gen;
    void it.next().then((r) => {
      s.fetching = false;
      if (g !== this.gen || this.seg !== s) { void it.return(undefined); return; }
      s.next = r.done ? null : (r.value as WrappedCanvas); if (r.done) s.it = null;
      this.drawDue();
    }).catch(() => { s.fetching = false; s.it = null; });
  }
  private halt() {
    this.gen++; this.running = false; this.tr.clock = null;
    for (const n of this.playing) { try { n.stop(); } catch { /* already over */ } }
    this.playing = []; void this.seg?.it?.return(undefined); this.seg = null; this.shown = '';
  }
  /** Paused, scrubbing or shuttling: the frame at `t` (the newest asked for wins). */
  private frameAt(t: number) {
    this.want = t; if (this.busy) return;
    this.busy = true;
    void (async () => {
      try {
        while (this.want !== null) {
          const at = this.want; this.want = null;
          const c = this.topAt(at);
          const key = c ? `${c.media}@${this.srcT(c, at).toFixed(4)}` : 'none';
          if (key === this.shown) continue;
          if (!c) { this.clear(); this.shown = key; continue; }
          const m = this.find(c.media)!, still = readerOf(m)?.still;
          if (still) { this.paint(still); this.shown = key; continue; }
          const pic = await this.sinkOf(m)?.getCanvas(Math.max(c.in, this.srcT(c, at))).catch(() => null);
          if (pic && !this.running) { this.paint(pic.canvas); this.shown = key; }
        }
      } finally { this.busy = false; }
    })();
  }
  private paint(src: CanvasImageSource & { width: number; height: number }) {
    const c = this.canvas, g = c.getContext('2d')!; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    const k = Math.min(c.width / src.width, c.height / src.height), w = src.width * k, h = src.height * k;
    g.imageSmoothingQuality = 'high'; g.drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h);
    this.lastPic = src; this.overlay(); this.onDraw?.();
  }
  private clear() { const c = this.canvas, g = c.getContext('2d')!; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); this.lastPic = null; this.overlay(); this.onDraw?.(); }
  /** The captions over the picture. */
  private overlay() { const t = this.tr.t; this.capKey = captionsAt(t).map((x) => x.id).join(); this.captionBoxes = drawCaptions(this.canvas.getContext('2d')!, this.canvas.width, this.canvas.height, t); }
  /** Draw the same picture again with the captions as they are now (a caption being typed or dragged). */
  recaption() { if (this.running) return; if (this.lastPic) this.paint(this.lastPic); else this.clear(); }
}
