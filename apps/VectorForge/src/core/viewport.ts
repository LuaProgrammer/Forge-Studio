import type { Mat, Rect, Vec } from '@forge/drawing/math/matrix';

/** Infinite-canvas camera. Screen coords are CSS pixels relative to the canvas element. */
export class Viewport {
  zoom = 1;
  panX = 0;
  panY = 0;
  width = 1;
  height = 1;
  /**
   * Scrolling limit in document units (0 = none): the view's center stays within this distance of `home` (the page
   * center), and zooming out stops once that much shows on each side of it.
   */
  limit = 30000;
  home: Vec = { x: 0, y: 0 };
  /** The farthest the view can zoom out. */
  minZoom() { return this.limit > 0 ? Math.max(0.0005, Math.max(this.width, this.height) / (2 * this.limit)) : 0.02; }
  /** Keep the camera inside the limit; true when it had to move. */
  clamp(): boolean {
    if (!(this.limit > 0)) return false;
    const mid = { x: this.width / 2, y: this.height / 2 };
    let moved = false;
    const mz = this.minZoom();
    if (this.zoom < mz) { const w = this.toWorld(mid); this.zoom = mz; this.panX = mid.x - w.x * mz; this.panY = mid.y - w.y * mz; moved = true; }
    const c = this.toWorld(mid), L = this.limit;
    const cx = Math.max(this.home.x - L, Math.min(this.home.x + L, c.x)), cy = Math.max(this.home.y - L, Math.min(this.home.y + L, c.y));
    if (cx !== c.x || cy !== c.y) { this.panX = mid.x - cx * this.zoom; this.panY = mid.y - cy * this.zoom; moved = true; }
    return moved;
  }

  get matrix(): Mat { return [this.zoom, 0, 0, this.zoom, this.panX, this.panY]; }
  toScreen(p: Vec): Vec { return { x: p.x * this.zoom + this.panX, y: p.y * this.zoom + this.panY }; }
  toWorld(p: Vec): Vec { return { x: (p.x - this.panX) / this.zoom, y: (p.y - this.panY) / this.zoom }; }
  visibleWorld(): Rect { const a = this.toWorld({ x: 0, y: 0 }); return { x: a.x, y: a.y, w: this.width / this.zoom, h: this.height / this.zoom }; }

  zoomAt(screen: Vec, factor: number) {
    const z = Math.min(256, Math.max(this.minZoom(), this.zoom * factor));
    const w = this.toWorld(screen);
    this.zoom = z;
    this.panX = screen.x - w.x * z;
    this.panY = screen.y - w.y * z;
  }

  fit(r: Rect, padding = 48) {
    if (r.w <= 0 || r.h <= 0) return;
    const z = Math.min((this.width - padding * 2) / r.w, (this.height - padding * 2) / r.h);
    this.zoom = Math.min(64, Math.max(this.minZoom(), z));
    this.panX = this.width / 2 - (r.x + r.w / 2) * this.zoom;
    this.panY = this.height / 2 - (r.y + r.h / 2) * this.zoom;
  }
}
