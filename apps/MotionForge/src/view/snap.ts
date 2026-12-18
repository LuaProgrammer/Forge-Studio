// What the tools call: MotionForge's coordinates ([x, y]) over VectorForge's snapping engine (view/snapper.ts).
// `point` snaps a drawn or dragged point, `move` a dragged selection; `drawInd` shows what it landed on.
// Alt turns snapping off while held (VectorForge).
import { fmtNum } from '@forge/motion/core/util';
import { S } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { snapO } from './aids-settings';
import { Snapper, type DragSnapOpts, type SnapDistance, type SnapHint, type SnapKind, type SnapLine } from './snapper';
import { View } from './viewport';

export { worldBox } from './layer-box';

export interface PointOpts {
  /** Layers left out of the targets. */
  skip?: Set<string>;
  /** Single points left out: "layer:subpath:node", "layer:anchor". */
  exclude?: Set<string>;
  /** A handle (Snap › Handles turns it off), or what is being dragged for the label. */
  handle?: boolean;
  what?: SnapKind;
  /** Where the line to this point starts: construction guides and perpendicular / tangent contact. */
  from?: number[] | null;
  extra?: DragSnapOpts['extra'];
}

const snapper = new Snapper();
const PINK = '#ff4f5e';

export const Snap = {
  snapper,
  /** What the canvas shows: alignment lines, gap measurements and the snap that landed. */
  ind: null as null | { lines: SnapLine[]; distances: SnapDistance[]; hint: SnapHint | null },
  clear() { this.ind = null; snapper.hint = null; },
  settings() { const o = snapO(); o.enabled = Prefs.snap; return o; },
  active(e?: any) { return Prefs.snap && !(e && e.altKey); },
  th() { return (snapO().threshold || 6) / S.zoom; },
  /** The part of the composition the canvas shows. */
  view() { const a = View.s2c(0, 0), b = View.s2c(View.vw, View.vh); return { x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] }; },
  /** Gather the targets. During one drag nothing else moves, so the same request is answered from the last one. */
  prepare(skip: Iterable<string> = [], exclude?: Set<string>) {
    snapper.settings = this.settings();
    const ids = [...skip], key = ids.join(',') + '|' + (exclude ? [...exclude].join(',') : '') + '|' + S.t + '|' + S.zoom;
    if (View.drag && this.prepared?.drag === View.drag && this.prepared.key === key) return;
    this.prepared = { drag: View.drag, key };
    snapper.prepare(ids, this.view(), exclude);
  },
  prepared: null as null | { drag: unknown; key: string },
  point(c: number[], e?: any, opts: PointOpts = {}): number[] {
    this.ind = null; if (!this.active(e)) return c;
    this.prepare(opts.skip, opts.exclude);
    const r = snapper.snapDrag({ x: c[0], y: c[1] }, S.zoom, {
      what: opts.what ?? 'point', handle: opts.handle, extra: opts.extra,
      from: opts.from ? { x: opts.from[0], y: opts.from[1] } : null,
    });
    this.ind = { lines: r.lines, distances: [], hint: r.hint ?? null };
    return [r.p.x, r.p.y];
  },
  /** A moving selection: D.items are the dragged layers; returns the adjusted movement. */
  move(D, dx: number, dy: number, e: any, lock?: string | null): number[] {
    this.ind = null; if (!this.active(e)) return [dx, dy];
    if (!D.snapBox) {
      this.prepare(D.items.map((it) => it.L.id));
      D.snapBox = snapper.movingBox();
    }
    const b = D.snapBox; if (!b) return [dx, dy];
    const r = snapper.snapRect({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h }, S.zoom);
    const rdx = lock === 'x' ? dx : dx + r.dx, rdy = lock === 'y' ? dy : dy + r.dy;
    this.ind = { lines: r.lines.filter((l) => !(lock === 'x' && l.axis === 'x') && !(lock === 'y' && l.axis === 'y')), distances: r.distances, hint: r.hint ?? null };
    return [rdx, rdy];
  },
  drawInd(x: CanvasRenderingContext2D) {
    const si = this.ind; if (!si || (!View.drag && !View.hoverSnap)) return;
    const C = (a: number, b: number) => View.c2s(a, b);
    x.save(); x.strokeStyle = PINK; x.lineWidth = 1;
    for (const l of si.lines) {
      const from = Math.max(l.from, -1e5), to = Math.min(l.to, 1e5);
      const a = l.axis === 'x' ? C(l.pos, from) : C(from, l.pos), b = l.axis === 'x' ? C(l.pos, to) : C(to, l.pos);
      x.beginPath();
      if (l.axis === 'x') { const X = Math.round(a[0]) + 0.5; x.moveTo(X, a[1]); x.lineTo(X, b[1]); } else { const Y = Math.round(a[1]) + 0.5; x.moveTo(a[0], Y); x.lineTo(b[0], Y); }
      x.stroke();
    }
    const h = si.hint;
    if (h?.rays?.length) {
      x.setLineDash([5, 4]); x.beginPath();
      for (const [a, b] of h.rays) { const A = C(a.x, a.y), B = C(b.x, b.y), ux = B[0] - A[0], uy = B[1] - A[1], L = Math.hypot(ux, uy) || 1, ext = Math.max(View.vw, View.vh); x.moveTo(A[0], A[1]); x.lineTo(B[0] + (ux / L) * ext, B[1] + (uy / L) * ext); }
      x.stroke(); x.setLineDash([]);
    }
    for (const d of si.distances) {
      const a = C(d.x1, d.y1), b = C(d.x2, d.y2);
      x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke();
      this.pill(x, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, fmtNum(d.value, 1), PINK);
    }
    if (h) {
      const s = C(h.p.x, h.p.y);
      x.lineWidth = 3; x.strokeStyle = 'rgba(0,0,0,.55)'; x.strokeRect(s[0] - 5, s[1] - 5, 10, 10);
      x.lineWidth = 1.5; x.strokeStyle = PINK; x.strokeRect(s[0] - 5, s[1] - 5, 10, 10);
      x.font = '600 10.5px system-ui';
      this.pill(x, s[0] + 14 + x.measureText(h.text).width / 2, s[1] + 18, h.text, 'rgba(30,30,30,.9)');
    }
    x.restore();
  },
  pill(x: CanvasRenderingContext2D, X: number, Y: number, t: string, col: string) {
    x.font = '600 10px system-ui'; const w = x.measureText(t).width + 8;
    x.fillStyle = col; x.beginPath(); x.roundRect(X - w / 2, Y - 8, w, 16, 4); x.fill();
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(t, X, Y + 3.5); x.textAlign = 'start';
  },
};
