import type { Vec } from '../math/matrix';

export const COLORS = {
  accent: '#4c8dff',
  accentSoft: 'rgba(76,141,255,0.18)',
  snap: '#ff4f5e',
  handleFill: '#ffffff',
  hover: '#4c8dff',
  pivot: '#ffb547',
  slice: '#3ddc97',
  label: '#ff4f5e',
};

/** Small helpers that draw in device pixels; `s` is the device pixel ratio. */
export function handle(ctx: CanvasRenderingContext2D, p: Vec, s: number, fill = COLORS.handleFill, size = 7) {
  const h = (size * s) / 2;
  ctx.fillStyle = fill;
  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = s;
  ctx.fillRect(Math.round(p.x - h) + 0.5, Math.round(p.y - h) + 0.5, Math.round(h * 2), Math.round(h * 2));
  ctx.strokeRect(Math.round(p.x - h) + 0.5, Math.round(p.y - h) + 0.5, Math.round(h * 2), Math.round(h * 2));
}

export function dot(ctx: CanvasRenderingContext2D, p: Vec, s: number, r: number, fill: string, stroke = COLORS.accent) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r * s, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = s;
  ctx.stroke();
}

export function label(ctx: CanvasRenderingContext2D, text: string, p: Vec, s: number, bg = COLORS.label, fg = '#fff') {
  ctx.font = `${600} ${10.5 * s}px Inter, system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 8 * s, h = 16 * s;
  const x = Math.round(p.x - w / 2), y = Math.round(p.y - h / 2);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3 * s);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5 * s);
}

export function pivot(ctx: CanvasRenderingContext2D, p: Vec, s: number) {
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3 * s;
  const r = 5 * s, a = 10 * s;
  const draw = () => {
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.moveTo(p.x - a, p.y); ctx.lineTo(p.x + a, p.y);
    ctx.moveTo(p.x, p.y - a); ctx.lineTo(p.x, p.y + a);
    ctx.stroke();
  };
  draw();
  ctx.strokeStyle = COLORS.pivot;
  ctx.lineWidth = 1.5 * s;
  draw();
}

export const fmt = (v: number) => {
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
};

/** Cursor SVG for rotation, oriented by angle (deg). */
export function rotateCursor(angle: number): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'><g transform='rotate(${angle} 12 12)'><path d='M6 15a7 7 0 0 1 12 -6' fill='none' stroke='white' stroke-width='4'/><path d='M6 15a7 7 0 0 1 12 -6' fill='none' stroke='black' stroke-width='1.6'/><path d='M19.5 4.5 L19 10 L13.5 9.5 Z' fill='black' stroke='white' stroke-width='1'/></g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`;
}

export function resizeCursor(angle: number): string {
  const a = ((angle % 180) + 180) % 180;
  if (a < 22.5 || a >= 157.5) return 'ew-resize';
  if (a < 67.5) return 'nwse-resize';
  if (a < 112.5) return 'ns-resize';
  return 'nesw-resize';
}

// ───────────── Inkscape-style transform handles ─────────────
// Drawn in 'difference' mode with a vivid color, so they always contrast with what is under them: on white they
// turn blue, on dark art orange, on colors their complement (like the inverting Windows cursor, but colorful).
export const INVERT_COLOR = '#ffa31a';

function inverted(ctx: CanvasRenderingContext2D, p: Vec, angle: number, build: (q: Path2D) => void) {
  const q = new Path2D();
  build(q);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(angle);
  ctx.globalCompositeOperation = 'difference';
  ctx.fillStyle = INVERT_COLOR;
  ctx.fill(q, 'nonzero');
  ctx.restore();
}

/** A straight double arrow along `angle` (scale handles; skew handles point along the edge). */
export function doubleArrow(ctx: CanvasRenderingContext2D, p: Vec, angle: number, s: number, len = 17) {
  inverted(ctx, p, angle, (q) => {
    const L = (len * s) / 2, hl = 5.5 * s, hw = 4.6 * s, sw = 1.6 * s;
    q.moveTo(-L, 0); q.lineTo(-L + hl, -hw); q.lineTo(-L + hl, -sw); q.lineTo(L - hl, -sw); q.lineTo(L - hl, -hw);
    q.lineTo(L, 0); q.lineTo(L - hl, hw); q.lineTo(L - hl, sw); q.lineTo(-L + hl, sw); q.lineTo(-L + hl, hw); q.closePath();
  });
}

/** Inkscape's rotate handle: a curved double arrow around the corner (out = direction away from the center). */
export function rotateHandle(ctx: CanvasRenderingContext2D, p: Vec, out: number, s: number) {
  inverted(ctx, p, out, (q) => {
    const R = 8.5 * s, w = 1.6 * s, A = 0.85, cx = -R + 1.5 * s;
    q.arc(cx, 0, R + w, -A, A);
    q.arc(cx, 0, R - w, A, -A, true);
    q.closePath();
    for (const sg of [-1, 1]) {
      const a = A * sg, ex = cx + R * Math.cos(a), ey = R * Math.sin(a);
      const tx = -Math.sin(a) * sg, ty = Math.cos(a) * sg, nx = Math.cos(a), ny = Math.sin(a);
      q.moveTo(ex + tx * 5.5 * s, ey + ty * 5.5 * s);
      q.lineTo(ex + nx * 4.2 * s - tx * 0.5 * s, ey + ny * 4.2 * s - ty * 0.5 * s);
      q.lineTo(ex - nx * 4.2 * s - tx * 0.5 * s, ey - ny * 4.2 * s - ty * 0.5 * s);
      q.closePath();
    }
  });
}

/** Inkscape's skew handle: a double arrow along the side. */
export function skewHandle(ctx: CanvasRenderingContext2D, p: Vec, along: number, s: number) { doubleArrow(ctx, p, along, s, 14); }

/** Inkscape's rotation center: a ring with four ticks and a dot, drawn inverted like the handles. */
export function rotationCenter(ctx: CanvasRenderingContext2D, p: Vec, s: number) {
  inverted(ctx, p, 0, (q) => {
    const r1 = 4.6 * s, r0 = 2.8 * s, t = 1.2 * s, a = 8.5 * s;
    q.arc(0, 0, r1, 0, Math.PI * 2); q.closePath();
    q.moveTo(r0, 0); q.arc(0, 0, r0, 0, Math.PI * 2, true); q.closePath();
    q.rect(-t, -a, 2 * t, a - r1 + 0.3 * s); q.rect(-t, r1 - 0.3 * s, 2 * t, a - r1 + 0.3 * s);
    q.rect(-a, -t, a - r1 + 0.3 * s, 2 * t); q.rect(r1 - 0.3 * s, -t, a - r1 + 0.3 * s, 2 * t);
    q.moveTo(1.2 * s, 0); q.arc(0, 0, 1.2 * s, 0, Math.PI * 2); q.closePath();
  });
}

/** Inkscape's offset handle: a diamond, inverted like the other handles. */
export function offsetDiamond(ctx: CanvasRenderingContext2D, p: Vec, s: number) {
  inverted(ctx, p, Math.PI / 4, (q) => { const r = 4.5 * s; q.rect(-r, -r, 2 * r, 2 * r); });
}
