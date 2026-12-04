// Copied from VectorForge (src/core/snapping/spatial-index.ts).
export interface Rect { x: number; y: number; w: number; h: number }

/** Uniform-grid spatial hash for AABBs — O(1) inserts, fast region queries for snapping and hit tests. */
export class SpatialIndex<T = string> {
  private cells = new Map<string, Set<T>>();
  private boxes = new Map<T, Rect>();
  constructor(private cell = 256) {}

  clear() { this.cells.clear(); this.boxes.clear(); }
  get size() { return this.boxes.size; }

  private keys(r: Rect): string[] {
    const x0 = Math.floor(r.x / this.cell), y0 = Math.floor(r.y / this.cell);
    const x1 = Math.floor((r.x + r.w) / this.cell), y1 = Math.floor((r.y + r.h) / this.cell);
    const out: string[] = [];
    // Guard against huge objects flooding the table.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) return ['*'];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(`${x},${y}`);
    return out;
  }

  insert(item: T, r: Rect) {
    this.remove(item);
    this.boxes.set(item, r);
    for (const k of this.keys(r)) {
      let s = this.cells.get(k);
      if (!s) this.cells.set(k, (s = new Set()));
      s.add(item);
    }
  }

  remove(item: T) {
    const r = this.boxes.get(item);
    if (!r) return;
    for (const k of this.keys(r)) this.cells.get(k)?.delete(item);
    this.boxes.delete(item);
  }

  bounds(item: T) { return this.boxes.get(item); }

  query(r: Rect): Map<T, Rect> {
    const out = new Map<T, Rect>();
    const visit = (s?: Set<T>) => s?.forEach((it) => {
      if (out.has(it)) return;
      const b = this.boxes.get(it)!;
      if (b.x <= r.x + r.w && r.x <= b.x + b.w && b.y <= r.y + r.h && r.y <= b.y + b.h) out.set(it, b);
    });
    const keys = this.keys(r);
    if (keys[0] === '*') { for (const [it, b] of this.boxes) if (b.x <= r.x + r.w && r.x <= b.x + b.w && b.y <= r.y + r.h && r.y <= b.y + b.h) out.set(it, b); return out; }
    for (const k of keys) visit(this.cells.get(k));
    visit(this.cells.get('*'));
    return out;
  }
}
