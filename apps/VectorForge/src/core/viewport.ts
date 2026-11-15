import type { Mat, Rect, Vec } from './math/matrix';

/** Infinite-canvas camera. Screen coords are CSS pixels relative to the canvas element. */
export class Viewport {
  zoom = 1;
  panX = 0;
  panY = 0;
  width = 1;
  height = 1;

  get matrix(): Mat { return [this.zoom, 0, 0, this.zoom, this.panX, this.panY]; }
  toScreen(p: Vec): Vec { return { x: p.x * this.zoom + this.panX, y: p.y * this.zoom + this.panY }; }
  toWorld(p: Vec): Vec { return { x: (p.x - this.panX) / this.zoom, y: (p.y - this.panY) / this.zoom }; }
  visibleWorld(): Rect { const a = this.toWorld({ x: 0, y: 0 }); return { x: a.x, y: a.y, w: this.width / this.zoom, h: this.height / this.zoom }; }

  zoomAt(screen: Vec, factor: number) {
    const z = Math.min(256, Math.max(0.02, this.zoom * factor));
    const w = this.toWorld(screen);
    this.zoom = z;
    this.panX = screen.x - w.x * z;
    this.panY = screen.y - w.y * z;
  }

  fit(r: Rect, padding = 48) {
    if (r.w <= 0 || r.h <= 0) return;
    const z = Math.min((this.width - padding * 2) / r.w, (this.height - padding * 2) / r.h);
    this.zoom = Math.min(64, Math.max(0.02, z));
    this.panX = this.width / 2 - (r.x + r.w / 2) * this.zoom;
    this.panY = this.height / 2 - (r.y + r.h / 2) * this.zoom;
  }
}
