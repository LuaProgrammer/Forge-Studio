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

/** Inkscape rotate-mode corner handle: a curved double arrow facing away from the center (angle = outward, radians). */
export function rotateHandle(ctx: CanvasRenderingContext2D, p: Vec, out: number, s: number) {
  const R = 9 * s, A = 0.72;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(out);
  const path = () => { ctx.beginPath(); ctx.arc(-R + 3 * s, 0, R, -A, A); };
  path(); ctx.lineWidth = 5 * s; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke();
  path(); ctx.lineWidth = 2 * s; ctx.strokeStyle = COLORS.accent; ctx.stroke();
  for (const sgn of [-1, 1]) {
    const a = A * sgn, ex = -R + 3 * s + R * Math.cos(a), ey = R * Math.sin(a);
    const tx = -Math.sin(a) * sgn, ty = Math.cos(a) * sgn, nx = Math.cos(a), ny = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(ex + tx * 5 * s, ey + ty * 5 * s);
    ctx.lineTo(ex + nx * 4 * s, ey + ny * 4 * s);
    ctx.lineTo(ex - nx * 4 * s, ey - ny * 4 * s);
    ctx.closePath();
    ctx.lineWidth = 2 * s; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke();
    ctx.fillStyle = COLORS.accent; ctx.fill();
  }
  ctx.restore();
}

/** Inkscape rotate-mode side handle: a skew double arrow along the edge (angle = edge direction, radians). */
export function skewHandle(ctx: CanvasRenderingContext2D, p: Vec, along: number, s: number) {
  const L = 8 * s;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(along);
  ctx.beginPath(); ctx.moveTo(-L, 0); ctx.lineTo(L, 0);
  ctx.lineWidth = 4.5 * s; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.lineWidth = 2 * s; ctx.strokeStyle = COLORS.accent; ctx.stroke();
  ctx.fillStyle = COLORS.accent;
  for (const sgn of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sgn * (L + 4 * s), 0); ctx.lineTo(sgn * (L - 2 * s), -4.5 * s); ctx.lineTo(sgn * (L - 2 * s), 4.5 * s); ctx.closePath(); ctx.lineWidth = 2 * s; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke(); ctx.fill(); }
  ctx.restore();
}
