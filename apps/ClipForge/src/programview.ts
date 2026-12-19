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
import { seq } from './sequence';
import { frameX, showingVertical } from './vertical';
import { FrameCache } from './framecache';
import { proxyState } from './proxies';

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
    this.feed = new Feed(find, 1, 1, true);
    tr.on(() => this.follow());
    cut.on(() => { this.checkCache(); this.changed(); });
  }
  scene(): Scene { return { clips: cut.clips, off: cut.off, trackOrder: TRACKS.map((t) => t.id), find: this.find }; }
  /** The clip Program shows on top at `t` (tests, the Timeline). */
  topAt(t: number): Clip | null { return shownAt(this.scene(), t).at(-1)?.clip ?? null; }
  resized() { this.feed.reset(); this.side?.feed.reset(); this.side = null; this.request(this.tr.t); }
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
  /** Fetch every picture first, then draw them all at once (nothing half-drawn reaches the screen). A picture already in
   *  the frame cache shows at once; one drawn while paused (or playing) goes into it. */
  private async draw(t0: number, playing: boolean) {
    const W = this.canvas.width, H = this.canvas.height; if (W < 2 || H < 2) return;
    const fps = seq.cur?.fps ?? 30, f = Math.round(t0 * fps + 1e-6), t = f / fps, key = this.cache.key(f, W, H, this.look());
    this.comp.resize(W, H);
    const hit = this.cache.get(key);
    if (hit) { this.comp.setView(null); this.comp.begin(); this.comp.overlay(hit, W, H); this.hits++; }
    else {
      await this.compose(this.comp, this.feed, t, W, H, playing);
      const rev = this.cache.rev;
      void createImageBitmap(this.canvas).then((b) => { if (rev === this.cache.rev) this.cache.put(key, b, f, Math.round(this.tr.t * fps)); else b.close(); }, () => undefined);
    }
    if (this.overlay.width !== W || this.overlay.height !== H) { this.overlay.width = W; this.overlay.height = H; }
    const g = this.overlay.getContext('2d')!; g.clearRect(0, 0, W, H);
    this.captionBoxes = drawCaptions(g, W, H, t);
    this.onDraw?.();
    if (!playing) this.idle(f); else this.keepingUp(t);
  }
  /** Program can't keep up (it showed under 60 % of the frames for 2 s while playing): the video files showing then. */
  onSlow: ((ms: Media[]) => void) | null = null;
  private pace = { from: 0, n: 0 };
  private keepingUp(t: number) {
    const now = performance.now(), fps = seq.cur?.fps ?? 30;
    if (!this.pace.n || now - this.pace.from > 4000) { this.pace = { from: now, n: 1 }; return; }
    this.pace.n++;
    const took = now - this.pace.from;
    if (took < 2000) return;
    if ((this.pace.n / took) * 1000 < fps * 0.6) {
      const ms = shownAt(this.scene(), t).map((x) => this.find(x.clip.media)).filter((m): m is Media => !!m && m.kind === 'video');
      if (ms.length) this.onSlow?.(ms);
    }
    this.pace = { from: now, n: 1 };
  }
  /** The sequence at `t` drawn on `comp` (`W` × `H`), its pictures from `feed`. */
  private async compose(comp: Compositor, feed: Feed, t: number, W: number, H: number, playing: boolean) {
    // The vertical copy: the sequence laid out at this height, its 9:16 frame cut out where it is at `t`.
    const s = seq.cur, vert = showingVertical() && s ? cut.vertical : null;
    comp.setView(vert && s ? { w: s.w, h: s.h, x: frameX(vert, t) } : null);
    const L = comp.layoutSize(); feed.frameW = L.w; feed.frameH = L.h;
    const shown = shownAt(this.scene(), t), pics = [];
    for (const x of shown) pics.push(x.clip.kind === 'title' ? null : await feed.frame(x.clip, x.src, playing));
    comp.begin();
    shown.forEach((x, i) => {
      if (x.clip.kind === 'title') { const p = this.title(x.clip, Math.round(L.w), Math.round(L.h)); comp.draw({ ...p, clip: x.clip, t, mix: x.mix }); return; }
      const p = pics[i]; if (p) comp.draw({ ...p, clip: x.clip, t, mix: x.mix });
    });
  }
  private titleCanvas: OffscreenCanvas | null = null;
  private title(c: Clip, W: number, H: number) {
    const cv = (this.titleCanvas ??= new OffscreenCanvas(W, H)); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d')!; g.clearRect(0, 0, W, H);
    drawTitle(g, c, W, H);
    return { src: cv, w: W, h: H };
  }

  // ── the frame cache
  readonly cache = new FrameCache();
  /** Pictures shown from the cache (tests). */
  hits = 0;
  private sig = '';
  /** What else changes the picture besides the edit: the vertical copy shown, proxies. */
  private look() { return `${showingVertical() ? 'v' : 'w'}|${proxyState()}`; }
  /** The edit changed in a way that shows: what is cached goes (a new selection keeps it). */
  private checkCache() {
    const sig = JSON.stringify([cut.clips.filter((c) => c.kind !== 'caption' && c.kind !== 'audio'), [...cut.off], cut.vertical, TRACKS.map((x) => x.id)]);
    if (sig !== this.sig) { this.sig = sig; this.cache.changed(); }
  }
  /** Files changed on the disk (an animation saved again, a proxy made): nothing cached shows them. */
  forget() { this.cache.changed(); this.request(this.tr.t); }
  private idleTimer = 0; private prefilling = 0;
  /** Paused at frame `f`: after a moment, the second around it is drawn into the cache, ahead first. */
  private idle(f: number) {
    clearTimeout(this.idleTimer); const g = ++this.prefilling;
    this.idleTimer = window.setTimeout(() => void this.prefill(f, g), 350);
  }
  private side: { comp: Compositor; feed: Feed; canvas: OffscreenCanvas } | null = null;
  private async prefill(f: number, g: number) {
    const W = this.canvas.width, H = this.canvas.height, fps = seq.cur?.fps ?? 30, n = Math.round(fps * 0.75), end = Math.round(cut.end() * fps);
    if (W < 2 || H < 2 || !cut.clips.length) return;
    // Its own canvas and decoders, so what is on the screen stays as it is.
    if (!this.side) { const canvas = new OffscreenCanvas(W, H); this.side = { canvas, comp: new Compositor(canvas, true), feed: new Feed(this.find, 1, 1, true) }; }
    const sd = this.side; sd.comp.resize(W, H);
    const still = () => g === this.prefilling && !this.running && Math.round(this.tr.t * fps) === f && this.canvas.width === W;
    const look = this.look(), rev = this.cache.rev;
    for (const [a, b] of [[f + 1, Math.min(end, f + n)], [Math.max(0, f - n), f - 1]]) {
      for (let i = a; i <= b; i++) {
        if (!still() || rev !== this.cache.rev) { sd.feed.rest(); return; }
        const key = this.cache.key(i, W, H, look); if (this.cache.has(key)) continue;
        await this.compose(sd.comp, sd.feed, i / fps, W, H, true);
        if (!still() || rev !== this.cache.rev) { sd.feed.rest(); return; }
        this.cache.put(key, await createImageBitmap(sd.canvas), i, f);
        await sleep(0);
      }
      sd.feed.rest();
    }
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
