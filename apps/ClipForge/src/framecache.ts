// The frame cache (spec step 9): Program's finished pictures kept for a while, so going back and forth over the same
// stretch shows them at once instead of decoding and drawing again. Each is kept for one state of the edit (`rev`, raised
// by any change), one frame of the sequence and one size; the ones furthest from the playhead go first when the cache is
// full. While Program waits, the second around the playhead is drawn into it ahead of time (programview.ts `prefill`).
export class FrameCache {
  private map = new Map<string, { bmp: ImageBitmap; frame: number; bytes: number }>();
  private bytes = 0;
  rev = 0;
  constructor(public budget = 320 * 1024 * 1024) {}
  key(frame: number, w: number, h: number, look: string) { return `${this.rev}|${frame}|${w}x${h}|${look}`; }
  get(k: string) { return this.map.get(k)?.bmp ?? null; }
  has(k: string) { return this.map.has(k); }
  put(k: string, bmp: ImageBitmap, frame: number, near: number) {
    const old = this.map.get(k); if (old) { this.bytes -= old.bytes; old.bmp.close(); }
    const bytes = bmp.width * bmp.height * 4; this.map.set(k, { bmp, frame, bytes }); this.bytes += bytes;
    if (this.bytes > this.budget) {
      // Furthest from where the playhead is first (and anything from an older edit).
      const all = [...this.map.entries()].sort((a, b) => score(b, near, this.rev) - score(a, near, this.rev));
      for (const [kk, e] of all) { if (this.bytes <= this.budget * 0.85) break; e.bmp.close(); this.bytes -= e.bytes; this.map.delete(kk); }
    }
  }
  /** Something changed: what is kept no longer shows what Program would draw. */
  changed() { this.rev++; for (const e of this.map.values()) e.bmp.close(); this.map.clear(); this.bytes = 0; }
  get size() { return this.map.size; }
  get used() { return this.bytes; }
}
const score = ([k, e]: [string, { frame: number }], near: number, rev: number) => (k.startsWith(`${rev}|`) ? Math.abs(e.frame - near) : 1e12);
