// 24-unit glyph icons, filled and dual tone (the SurfacePaint style): fill = currentColor, no outlines; holes use
// fill-rule="evenodd" and the softer second tone uses opacity. Shapes are built by small helpers so geometry stays exact.
import { setIcons } from '@forge/controls/host';
const f = (n: number) => +n.toFixed(2);
/** Rounded rectangle as path data (clockwise). */
const rr = (x: number, y: number, w: number, h: number, r: number) => { r = Math.min(r, w / 2, h / 2); return `M${f(x + r)} ${f(y)}h${f(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${f(h - 2 * r)}a${r} ${r} 0 0 1-${r} ${r}h${f(-(w - 2 * r))}a${r} ${r} 0 0 1-${r}-${r}v${f(-(h - 2 * r))}a${r} ${r} 0 0 1 ${r}-${r}Z`; };
/** Circle as path data. */
const ci = (cx: number, cy: number, r: number) => `M${f(cx - r)} ${f(cy)}a${r} ${r} 0 1 0 ${f(2 * r)} 0a${r} ${r} 0 1 0 ${f(-2 * r)} 0Z`;
/** Ellipse as path data. */
const el = (cx: number, cy: number, rx: number, ry: number) => `M${f(cx - rx)} ${f(cy)}a${rx} ${ry} 0 1 0 ${f(2 * rx)} 0a${rx} ${ry} 0 1 0 ${f(-2 * rx)} 0Z`;
/** Polygon through points. */
const pg = (...p: number[]) => 'M' + p.map(f).reduce((s, v, i) => s + (i ? (i % 2 ? ' ' : 'L') : '') + v, '') + 'Z';
/** Rectangle (x, y, w, h relative to the pivot) turned by deg around (cx, cy), as a polygon. */
function rotRect(cx: number, cy: number, deg: number, x: number, y: number, w: number, hh: number) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
  return pg(...[[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]].flatMap(([px, py]) => [cx + px * c - py * sn, cy + px * sn + py * c]));
}
/** Regular star / polygon points (n points, outer R, inner r; r = 0 → polygon). */
function starPg(cx: number, cy: number, n: number, R: number, r: number) {
  const p: number[] = [];
  const k = r ? n * 2 : n;
  for (let i = 0; i < k; i++) { const a = (Math.PI * 2 * i) / k - Math.PI / 2, rad = r && i % 2 ? r : R; p.push(cx + rad * Math.cos(a), cy + rad * Math.sin(a)); }
  return pg(...p);
}
const P_ = (d: string, extra = '') => `<path d="${d}"${extra}/>`;
const EO = ' fill-rule="evenodd"';
const SOFT = ' opacity=".45"';
const FAINT = ' opacity=".25"';
/** A stroked line in the glyph style (round ends), for curves that can't be filled shapes. */
const SK = (w: number, extra = '') => ` fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra}`;
const plusD = (cx: number, cy: number, len: number, t: number) => { const a = cx - t / 2, b = cy - len / 2, s = len / 2 - t / 2; return `M${f(a)} ${f(b)}h${t}v${f(s)}h${f(s)}v${t}h${f(-s)}v${f(s)}h${-t}v${f(-s)}h${f(-s)}v${-t}h${f(s)}Z`; };
const minusD = (cx: number, cy: number, len: number, t: number) => rr(cx - len / 2, cy - t / 2, len, t, t / 2);
const gear = (cx = 12, cy = 12, R = 9.6, r = 7.2, hole = 3.2) => {
  const n = 8; let d = '';
  for (let i = 0; i < n * 2; i++) {
    const a0 = (Math.PI * 2 * i) / (n * 2) - (Math.PI / (n * 2)) * 0.55, a1 = (Math.PI * 2 * (i + 1)) / (n * 2) - (Math.PI / (n * 2)) * 0.55, rad = i % 2 ? r : R;
    d += (i ? 'L' : 'M') + f(cx + rad * Math.cos(a0)) + ' ' + f(cy + rad * Math.sin(a0)) + 'L' + f(cx + rad * Math.cos(a1)) + ' ' + f(cy + rad * Math.sin(a1));
  }
  return P_(d + 'Z' + ci(cx, cy, hole), EO);
};
/**
 * A polyline as a filled band (fill-style icons have no outlines): one quad per segment and a dot at every point, all
 * in one path so they merge (nonzero). `pts` is x, y, x, y…
 */
function band(pts: number[], w: number) {
  const r = w / 2; let d = '';
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const [x0, y0, x1, y1] = pts.slice(i, i + 4), L = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (-(y1 - y0) / L) * r, ny = ((x1 - x0) / L) * r;
    // Every piece turns the same way as `ci`'s circles (counterclockwise on screen), so overlaps never cancel out.
    const q = [x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny];
    let area = 0; for (let k = 0; k < 8; k += 2) area += q[k] * q[(k + 3) % 8] - q[(k + 2) % 8] * q[k + 1];
    d += area > 0 ? pg(q[6], q[7], q[4], q[5], q[2], q[3], q[0], q[1]) : pg(...q);
  }
  for (let i = 0; i + 1 < pts.length; i += 2) d += ci(pts[i], pts[i + 1], r);
  return d;
}
/** Points along a cubic Bézier, for `band`. */
function cubicPts(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, n = 10) {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; out.push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3); }
  return out;
}
/** An Archimedean spiral from the center out, for `band`. */
function spiralPts(cx: number, cy: number, r0: number, r1: number, turns: number, n = 40) {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) { const t = i / n, a = t * turns * Math.PI * 2, r = r0 + (r1 - r0) * t; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  return out;
}
const zigzag = (y: number) => { const p: number[] = []; for (let i = 0; i <= 8; i++) p.push(3.2 + i * 2.2, y + (i % 2 ? -1.1 : 1.1)); return p; };

/** Small square node marker. */
const node = (x: number, y: number, s = 4.2) => rr(x - s / 2, y - s / 2, s, s, 0.8);

// Two overlapping squares (A behind-left, B front-right) for the boolean / path operation glyphs.
const A_ = rr(3, 3, 12, 12, 1.6), B_ = rr(9, 9, 12, 12, 1.6);
const UNION = pg(3, 3, 15, 3, 15, 9, 21, 9, 21, 21, 9, 21, 9, 15, 3, 15);
const A_MINUS_B = pg(3, 3, 15, 3, 15, 9, 9, 9, 9, 15, 3, 15);
const B_MINUS_A = pg(15, 9, 21, 9, 21, 21, 9, 21, 9, 15, 15, 15);
const OVERLAP = pg(9, 9, 15, 9, 15, 15, 9, 15);
const RING_B = rr(9, 9, 12, 12, 1.6) + rr(10.8, 10.8, 8.4, 8.4, 0.6);
const RING_A = rr(3, 3, 12, 12, 1.6) + rr(4.8, 4.8, 8.4, 8.4, 0.6);

// The arrow cursor and the pen nib, reused by several tools.
const ARROW = 'M5 2.5 19 13.2l-6.3.9 3.6 6.6-2.4 1.3-3.6-6.6L5.6 19.8Z';
const PEN = `<g transform="rotate(-38 12 12)">${P_('M12 22.4L6.4 12.9C6 12.2 6.1 11.3 6.6 10.7L8.9 7.9H15.1L17.4 10.7C17.9 11.3 18 12.2 17.6 12.9Z' + ci(12, 13.4, 1.6) + 'M11.55 15.2h.9v6.1h-.9Z', EO)}${P_(rr(8.2, 2.6, 7.6, 3.9, 1.1))}</g>`;
const smallPen = `<g transform="translate(-1.5 -1) scale(.8)">${PEN}</g>`;
const LAYER_TOP = pg(12, 3, 21.5, 8, 12, 13, 2.5, 8);
const LAYER_LOW = 'M2.5 12.2 12 17.2l9.5-5v2.7L12 19.9 2.5 14.9Z';

export const ICONS = {
  // ───── tools ─────
  select: P_(ARROW),
  direct: P_(ARROW, SOFT) + P_(node(16.8, 17.6, 5.2) + rr(15.6, 16.4, 2.4, 2.4, 0.4), EO),
  lasso: P_('M12 3c5.2 0 9.5 2.9 9.5 6.6S17.2 16.2 12 16.2c-1.3 0-2.6-.2-3.7-.5l1-1.8c.9.2 1.8.3 2.7.3 4.2 0 7.3-2.2 7.3-4.6S16.2 5 12 5 4.7 7.2 4.7 9.6c0 1.1.6 2.1 1.7 2.9l-1.2 1.6C3.5 12.9 2.5 11.3 2.5 9.6 2.5 5.9 6.8 3 12 3Z') + P_(ci(7.2, 17.6, 2.6), SOFT) + P_('M6.4 19.8c-.5 1-1.4 1.7-2.7 1.9l-.3-1.6c.6-.1 1-.4 1.3-.9Z'),
  pen: PEN + P_('M2 21.2c2.4-.2 3.6-1.4 4.4-3.3l1.4.6c-1 2.4-2.7 4-5.7 4.2Z', SOFT),
  addAnchor: smallPen + P_(plusD(18.2, 18.2, 8.4, 2.4)),
  deleteAnchor: smallPen + P_(minusD(18.2, 18.2, 8.4, 2.4)),
  convertAnchor: P_(pg(12, 4, 21.2, 18.6, 18.6, 20.2, 12, 9.8, 5.4, 20.2, 2.8, 18.6)) + P_(rr(2, 3, 20, 2, 1), SOFT) + P_(node(12, 4.3, 5)),
  curvature: P_('M3 19c3-9 6-12 9-12s6 3 9 12', SK(2.2, SOFT)) + P_(ci(3.6, 18.4, 2.4) + ci(12, 7, 2.6) + ci(20.4, 18.4, 2.4)),
  pencil: `<g transform="rotate(45 12 12)">${P_(rr(9.6, 1.4, 4.8, 3.4, 1.2), SOFT)}${P_(rr(9.6, 5.4, 4.8, 12, 0.6))}${P_(pg(9.6, 18, 14.4, 18, 12, 22.6))}</g>`,
  line: P_(rotRect(4.2, 19.8, -45, 0, -1.2, 22.4, 2.4)) + P_(ci(4.2, 19.8, 2.4) + ci(19.8, 4.2, 2.4), SOFT),
  arc: P_('M4 20V4h16Z', FAINT) + P_('M3 21V18.4A15.4 15.4 0 0 1 18.4 3H21v2.6h-2.6A12.8 12.8 0 0 0 5.6 18.4V21Z'),
  spiral: P_('M12.2 12.4a1.6 1.6 0 0 1-1.5-2 3.4 3.4 0 0 1 4.3-2.3 5.2 5.2 0 0 1 3.1 6.6 7 7 0 0 1-8.8 4.2A8.8 8.8 0 0 1 3.7 7.9', SK(2.3)) + P_(ci(12.2, 12.4, 1.6), SOFT),
  rect: P_(rr(3, 4.5, 18, 15, 1.4) + rr(5.2, 6.7, 13.6, 10.6, 0.4), EO) + P_(rr(5.2, 6.7, 13.6, 10.6, 0.4), SOFT),
  roundrect: P_(rr(3, 4.5, 18, 15, 5) + rr(5.2, 6.7, 13.6, 10.6, 2.9), EO) + P_(rr(5.2, 6.7, 13.6, 10.6, 2.9), SOFT),
  ellipse: P_(el(12, 12, 9.5, 8) + el(12, 12, 7.3, 5.8), EO) + P_(el(12, 12, 7.3, 5.8), SOFT),
  polygon: P_(starPg(12, 12.6, 6, 10, 0) + starPg(12, 12.6, 6, 7.6, 0), EO) + P_(starPg(12, 12.6, 6, 7.6, 0), SOFT),
  star: P_(starPg(12, 12.8, 5, 10.4, 4.6) + starPg(12, 12.8, 5, 7.2, 3.2), EO) + P_(starPg(12, 12.8, 5, 7.2, 3.2), SOFT),
  shapes: P_('M12 20.6 C6.4 16.4 3 13.1 3 8.9 C3 6.2 5.1 4 7.7 4 C9.5 4 11 5 12 6.5 C13 5 14.5 4 16.3 4 C18.9 4 21 6.2 21 8.9 C21 13.1 17.6 16.4 12 20.6Z M 12 17.18 C 8.53 14.58 6.42 12.53 6.42 9.93 C 6.42 8.25 7.72 6.89 9.33 6.89 C 10.45 6.89 11.38 7.51 12 8.44 C 12.62 7.51 13.55 6.89 14.67 6.89 C 16.28 6.89 17.58 8.25 17.58 9.93 C 17.58 12.53 15.47 14.58 12 17.18 Z', EO) + P_('M 12 17.18 C 8.53 14.58 6.42 12.53 6.42 9.93 C 6.42 8.25 7.72 6.89 9.33 6.89 C 10.45 6.89 11.38 7.51 12 8.44 C 12.62 7.51 13.55 6.89 14.67 6.89 C 16.28 6.89 17.58 8.25 17.58 9.93 C 17.58 12.53 15.47 14.58 12 17.18 Z', SOFT),
  snapShapeCenter: P_(starPg(12, 12.6, 5, 10.4, 4.6), SOFT) + P_(plusD(12, 12.6, 8, 2.2)),
  text: P_('M3.5 3h17v4.6h-2.4l-.7-2.1h-4.1v13l2.3.6V21h-7.2v-1.9l2.3-.6v-13H6.6l-.7 2.1H3.5Z'),
  rotateT: P_(ci(12, 12, 2.6), SOFT) + P_('M12 3.2a8.8 8.8 0 1 1-8.8 8.8h2.2a6.6 6.6 0 1 0 6.6-6.6Z' + pg(12, 0.4, 16.2, 4.3, 12, 8.2)),
  reflect: P_(pg(2.5, 5, 10, 12, 2.5, 19), SOFT) + P_(pg(21.5, 5, 14, 12, 21.5, 19) + rr(11.2, 2.5, 1.6, 4, 0.8) + rr(11.2, 10, 1.6, 4, 0.8) + rr(11.2, 17.5, 1.6, 4, 0.8)),
  scaleT: P_(rr(3, 3, 18, 18, 2.2), SOFT) + P_(rr(3, 12.5, 8.5, 8.5, 1.6) + rotRect(13.2, 10.8, -45, -0.9, -6.2, 1.8, 7) + pg(21, 3, 21, 10.2, 13.8, 3)),
  shear: P_(pg(9.3, 7.3, 18.6, 7.3, 14.7, 16.7, 5.4, 16.7), SOFT) + P_(pg(8, 5, 22, 5, 16, 19, 2, 19) + pg(9.3, 7.3, 18.6, 7.3, 14.7, 16.7, 5.4, 16.7), EO),
  eraser: P_('M13.9 3.4a1.5 1.5 0 0 1 2.1 0l5.6 5.6a1.5 1.5 0 0 1 0 2.1l-7.3 7.3-7.7-7.7Z') + P_('M5.5 11.8l7.7 7.7-1.5 1.5H8.4l-6-6a1.5 1.5 0 0 1 0-2.1Z', SOFT) + P_(rr(14, 19.2, 8, 1.8, 0.9)),
  scissors: P_(pg(9.3, 14.2, 17.4, 2.4, 19.2, 3.6, 11.2, 15.4), SOFT) + P_(pg(14.7, 14.2, 6.6, 2.4, 4.8, 3.6, 12.8, 15.4) + ci(7, 18, 3.4) + ci(7, 18, 1.7) + ci(17, 18, 3.4) + ci(17, 18, 1.7), EO),
  knife: P_(rotRect(12, 12, -45, -1, -2.4, 12, 4.4) + rotRect(12, 12, -45, 11, -2.4, 0.01, 4.4)) + P_('M19.8 4.2c.6 2.6-1.4 5.6-4.9 8.1l-3.1-3.1Z') + P_(rotRect(12, 12, -45, -11, -2, 9, 4), SOFT),
  builder: P_(ci(8.5, 10, 6.5), SOFT) + P_(ci(15.5, 10, 6.5), SOFT) + P_('M12 4.8a6.5 6.5 0 0 1 0 10.4 6.5 6.5 0 0 1 0-10.4Z') + P_(plusD(17.5, 18.5, 7, 2.2)),
  radial: [...Array(8)].map((_, i) => { const a = (i * Math.PI) / 4; return P_(ci(12 + 8 * Math.cos(a), 12 + 8 * Math.sin(a), 2.2), i % 2 ? SOFT : ''); }).join('') + P_(ci(12, 12, 2.6)),
  gradientT: P_(rr(2.5, 5, 19, 14, 2.5) + rr(4, 6.5, 16, 11, 1.2), EO) + P_('M5.5 8h5v8h-5ZM12 8h2.6v8H12ZM16 8h1.3v8H16ZM18.4 8h.6v8h-.6Z'),
  eyedropper: P_('M17.4 2.7a2.7 2.7 0 0 1 3.9 3.9l-2.3 2.3.9.9-1.8 1.8-6.6-6.6 1.8-1.8.9.9Z') + P_('M11.3 8l4.7 4.7-8 8c-.7.7-1.6 1-2.5 1H3.3l-.6-.6v-2.2c0-.9.3-1.8 1-2.5Z', SOFT),
  measure: P_(rotRect(12, 12, -45, -11, -4, 22, 8) + [-7, -3.5, 0, 3.5, 7].map((x, i) => rotRect(12, 12, -45, x - 0.6, -4.1, 1.2, i % 2 ? 2.6 : 4)).join(''), EO),
  hand: P_(rr(7.6, 5.4, 2.9, 9, 1.45)) + P_(rr(10.9, 3.2, 2.9, 9.5, 1.45)) + P_(rr(14.2, 5, 2.9, 8.5, 1.45)) + P_('M7.6 11h9.5v2.6c0 4.3-2.7 7.9-6.6 7.9-2.6 0-4.3-1.1-5.9-3.7l-2.2-3.9a1.6 1.6 0 0 1 2.7-1.6l2.5 3.5Z', SOFT),
  zoomT: P_(ci(10.5, 10.5, 7.8) + ci(10.5, 10.5, 5), EO) + P_(ci(10.5, 10.5, 5), FAINT) + P_('M15.2 17.2l2-2 4.7 4.7a1.4 1.4 0 0 1-2 2Z') + P_(plusD(10.5, 10.5, 6.2, 1.8)),

  // ───── path operations (Inkscape's Path menu) ─────
  union: P_(UNION),
  subtract: P_(A_MINUS_B) + P_(RING_B, EO + FAINT),
  intersect: P_(A_ + B_, SOFT) + P_(OVERLAP),
  exclude: P_(A_MINUS_B + B_MINUS_A),
  division: P_(pg(3, 3, 15, 3, 15, 8.2, 8.2, 8.2, 8.2, 15, 3, 15)) + P_(pg(9, 9, 15, 9, 15, 15, 9, 15), SOFT) + P_(pg(15.8, 9, 21, 9, 21, 21, 9, 21, 9, 15.8, 15.8, 15.8)),
  cutPath: P_(B_, FAINT) + P_(rr(3, 3, 12, 2, 1) + rr(3, 3, 2, 12, 1) + rr(3, 13, 6, 2, 1) + rr(13, 3, 2, 6, 1)) + P_(rr(10, 13, 5, 2, 1) + rr(13, 10, 2, 5, 1), SOFT),
  combine: P_(rr(2, 2, 20, 20, 2.4), FAINT) + P_(rr(4.5, 4.5, 8, 8, 1.4) + ci(15.5, 15.5, 4.2)),
  breakApart: P_(rr(3, 3, 8.5, 8.5, 1.4) + ci(16.5, 16.5, 4.5)) + P_(rotRect(12, 12, 45, -5.5, -0.8, 11, 1.6), SOFT),
  splitPath: P_(rr(2.5, 5, 7.8, 14, 2)) + P_(rr(13.7, 5, 7.8, 14, 2)) + P_(rr(11.2, 3, 1.6, 3, 0.8) + rr(11.2, 10.5, 1.6, 3, 0.8) + rr(11.2, 18, 1.6, 3, 0.8), SOFT),
  fracture: P_('M3.8 10.3a7 7 0 0 1 12.2-4.6l-3.7 4.6Z') + P_('M12.3 10.3 16 5.7a7 7 0 0 1 4.2 4.6Z', SOFT) + P_('M3.8 11.7h16.4a7 7 0 0 1-8.2 8.2 7 7 0 0 1-8.2-8.2Z'),
  flatten: P_(pg(3, 3, 15, 3, 15, 8.2, 8.2, 8.2, 8.2, 15, 3, 15), SOFT) + P_(rr(9, 9, 12, 12, 1.6)),
  toPath: P_(rr(4, 4, 16, 16, 0.6), SOFT) + P_(node(4, 4, 5.4) + node(20, 4, 5.4) + node(20, 20, 5.4) + node(4, 20, 5.4)),
  strokeToPath: P_('M3 17c3-9 7-12 18-12', SK(5.2, SOFT)) + P_('M2.8 19.2 1 17.4C4.4 7.9 9.4 3 21 3v2.6C10.8 5.6 6.4 10 3.6 18.4Z M4.6 16.6C7.4 8.8 11.4 6.4 21 6.4V9c-8.2 0-11.6 2.2-14.2 9.4Z') + P_(node(3.2, 18.1, 4) + node(21, 4.6, 4)),
  inset: P_(rr(2.5, 2.5, 19, 19, 2.4) + rr(4.5, 4.5, 15, 15, 1.6), EO + SOFT) + P_(rr(7, 7, 10, 10, 1.4)),
  outset: P_(rr(7, 7, 10, 10, 1.4), SOFT) + P_(rr(2.5, 2.5, 19, 19, 2.4) + rr(4.6, 4.6, 14.8, 14.8, 1.4), EO),
  // Clean Up Path: a path (soft) with its two real nodes, a stray node being swept away and a sparkle.
  cleanPath: P_('M3 18.5c3-8 7.5-11.5 13.5-11.5', SK(2.2, SOFT)) + P_(node(3, 18.5, 3.8) + node(16.5, 7, 3.8)) + P_(rr(18.4, 2.2, 3.6, 3.6, 0.6), FAINT) + P_(starPg(18.2, 16.8, 4, 4.4, 1.3)),
  simplify: P_('M3 16 6 9l3 7 3-8 3 8 3-7 3 7', SK(1.6, FAINT)) + P_('M3 15c4.5-9 13.5-9 18 0', SK(2.4)),
  reverse: P_('M4 18c0-7 5-11 13-11', SK(2.4, SOFT)) + P_(pg(15.6, 2.8, 21.5, 7, 15.6, 11.2)) + P_(ci(4, 18.5, 2.4)),
  bake: P_(rr(4, 4, 16, 16, 0.6), SOFT) + P_(node(4, 4, 5.4) + node(20, 4, 5.4) + node(20, 20, 5.4) + node(4, 20, 5.4)),
  boolean: P_(UNION, SOFT) + P_(RING_A, EO) + P_(RING_B, EO),
  pfDivide: P_(pg(3, 3, 15, 3, 15, 8.2, 8.2, 8.2, 8.2, 15, 3, 15)) + P_(OVERLAP, SOFT) + P_(pg(15.8, 9, 21, 9, 21, 21, 9, 21, 9, 15.8, 15.8, 15.8)),
  pfTrim: P_(A_MINUS_B, SOFT) + P_(B_),
  pfMerge: P_(UNION),
  pfCrop: P_(RING_A, EO + FAINT) + P_(OVERLAP),
  pfOutline: P_(RING_A, EO) + P_(RING_B, EO + SOFT),
  pfMinusBack: P_(B_MINUS_A) + P_(RING_A, EO + FAINT),

  // ───── objects / layers ─────
  layer: P_(LAYER_LOW, SOFT) + P_(LAYER_TOP),
  group: P_('M3 4.2A1.2 1.2 0 0 1 4.2 3H9v2.2H5.2V9H3ZM21 4.2A1.2 1.2 0 0 0 19.8 3H15v2.2h3.8V9H21ZM21 19.8a1.2 1.2 0 0 1-1.2 1.2H15v-2.2h3.8V15H21ZM3 19.8A1.2 1.2 0 0 0 4.2 21H9v-2.2H5.2V15H3Z') + P_(rr(7, 7, 6, 6, 1)) + P_(ci(14.5, 14.5, 3), SOFT),
  path: P_('M4 18C6 8 18 16 20 6', SK(2, SOFT)) + P_(node(4, 18, 5) + node(20, 6, 5)) + P_(ci(12, 12, 2.2)),
  image: P_(rr(2.5, 3.5, 19, 17, 2.2), SOFT) + P_(pg(4.5, 18.5, 10, 10.5, 13.4, 15, 15.6, 12.4, 19.5, 18.5) + ci(16.4, 7.8, 1.9)),
  folder: P_('M2.5 6a1.8 1.8 0 0 1 1.8-1.8h5.5l2.1 2.6h7.8a1.8 1.8 0 0 1 1.8 1.8V18a1.8 1.8 0 0 1-1.8 1.8H4.3A1.8 1.8 0 0 1 2.5 18Z'),
  newLayer: P_(LAYER_LOW, SOFT) + P_(LAYER_TOP) + P_(plusD(18.5, 18.5, 7, 2.2)),
  target: P_(ci(12, 12, 8) + ci(12, 12, 5.8), EO),
  targetOn: P_(ci(12, 12, 8) + ci(12, 12, 5.8), EO) + P_(ci(12, 12, 3.6)),
  locate: P_(ci(12, 12, 7) + ci(12, 12, 4.6), EO) + P_(rr(11, 1.5, 2, 5, 1) + rr(11, 17.5, 2, 5, 1) + rr(1.5, 11, 5, 2, 1) + rr(17.5, 11, 5, 2, 1)) + P_(ci(12, 12, 2.2), SOFT),
  clipMask: P_(rr(3, 3, 18, 18, 2.4), SOFT) + P_(rr(3, 3, 18, 18, 2.4) + ci(12, 12, 5.6), EO),

  // ───── panels (icons on the quick-access strip) ─────
  properties: P_(rr(3, 5, 18, 2, 1) + rr(3, 11, 18, 2, 1) + rr(3, 17, 18, 2, 1), SOFT) + P_(ci(8, 6, 2.6) + ci(16, 12, 2.6) + ci(10, 18, 2.6)),
  layers: P_(LAYER_LOW, SOFT) + P_(LAYER_TOP),
  color: P_('M12 2.6c5.4 0 9.6 3.8 9.6 8.4 0 3-2.3 4.6-4.6 4.6h-1.6c-1 0-1.6.9-1.2 1.8l.4.8c.6 1.4-.4 3.2-2.4 3.2C6.8 21.4 2.4 17.2 2.4 12 2.4 6.8 6.7 2.6 12 2.6Z', SOFT) + P_(ci(7.4, 11.4, 1.7) + ci(9.9, 7, 1.7) + ci(14.8, 6.7, 1.7) + ci(17.9, 10.4, 1.7)),
  swatches: [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => P_(rr(3 + c * 6.3, 3 + r * 6.3, 5.4, 5.4, 1), (r + c) % 2 ? SOFT : ''))).join(''),
  gradient: P_(rr(3, 3, 18, 18, 2.4) + rr(4.8, 4.8, 14.4, 14.4, 1.2), EO) + P_('M6.3 6.3h4.6v11.4H6.3ZM12.3 6.3h2.6v11.4h-2.6ZM16.2 6.3h1.3v11.4h-1.3Z'),
  // Inkscape's transform toggles: a small shape grows into a big one, its stroke (or its corners) growing with it.
  scaleStroke: P_(rr(2.5, 13, 8.5, 8.5, 1) + rr(3.7, 14.2, 6.1, 6.1, 0.4), EO + SOFT) + P_(rr(8, 2.5, 13.5, 13.5, 1.6) + rr(11.4, 5.9, 6.7, 6.7, 0.5), EO) + P_('M5.5 9.5 9.2 5.8', SK(1.6, SOFT)),
  scaleCorners: P_(rr(2.5, 13, 8.5, 8.5, 2.2) + rr(4, 14.5, 5.5, 5.5, 1), EO + SOFT) + P_(rr(8, 2.5, 13.5, 13.5, 5.4) + rr(10.2, 4.7, 9.1, 9.1, 3.4), EO) + P_('M5.5 9.5 9.2 5.8', SK(1.6, SOFT)),
  stroke: P_(rr(3, 4.5, 18, 1.6, 0.8) + rr(3, 9, 18, 3, 1.5) + rr(3, 15, 18, 5, 2.5)),
  transparency: P_(ci(15, 12, 7), SOFT) + P_(ci(9, 12, 7)),
  transform: P_(rr(5, 5, 14, 14, 0.5), SOFT) + P_(node(5, 5, 5) + node(19, 5, 5) + node(19, 19, 5) + node(5, 19, 5) + ci(12, 12, 2)),
  align: P_(rr(3, 2.5, 2.2, 19, 1.1)) + P_(rr(7, 5, 14, 5, 1)) + P_(rr(7, 14, 9, 5, 1), SOFT),
  pathfinder: P_(A_) + P_(B_MINUS_A, SOFT),
  info: P_(ci(12, 12, 10) + ci(12, 12, 8.2), EO) + P_(rr(10.9, 10.4, 2.2, 7, 1.1) + ci(12, 7.4, 1.4)),

  // ───── align & distribute ─────
  // Rich text: the letters solid, their counters / serifs / underline in the softer tone.
  bold: P_('M6 3h6.5a4 4 0 0 1 0 8H6Zm0 8h7.5a5 5 0 0 1 0 10H6ZM9.6 6.2h2.6a1.4 1.4 0 0 1 0 2.8H9.6Zm0 8h3.4a1.8 1.8 0 0 1 0 3.6H9.6Z', EO) + P_('M9.6 6.2h2.6a1.4 1.4 0 0 1 0 2.8H9.6Zm0 8h3.4a1.8 1.8 0 0 1 0 3.6H9.6Z', SOFT),
  italic: P_(pg(11.2, 5.6, 14.8, 5.6, 12.8, 18.4, 9.2, 18.4)) + P_(rr(9, 3, 10, 2.6, 1.3) + rr(5, 18.4, 10, 2.6, 1.3), SOFT),
  underline: P_(band([7, 3.2, 7, 11.5], 2.8) + band(cubicPts(7, 11.5, 7, 17.2, 17, 17.2, 17, 11.5), 2.8) + band([17, 11.5, 17, 3.2], 2.8)) + P_(rr(4, 19.4, 16, 2.4, 1.2), SOFT),
  // Gradient tools: a drop half drained of color (desaturate); a disc half swapped to its opposite (invert colors).
  desaturate: P_('M12 2.5C8 7.5 5 11 5 14.5a7 7 0 0 0 14 0C19 11 16 7.5 12 2.5Z', SOFT) + P_('M12 2.5C8 7.5 5 11 5 14.5a7 7 0 0 0 7 7Z'),
  invertColors: P_(ci(12, 12, 9), SOFT) + P_('M12 3a9 9 0 0 1 0 18Z'),
  alignL: P_(rr(3, 2.5, 2.2, 19, 1.1)) + P_(rr(7, 5, 14, 5, 1)) + P_(rr(7, 14, 9, 5, 1), SOFT),
  alignHC: P_(rr(4, 5, 16, 5, 1)) + P_(rr(6.5, 14, 11, 5, 1), SOFT) + P_(rr(10.9, 2.5, 2.2, 19, 1.1), ' opacity=".75"'),
  alignR: P_(rr(18.8, 2.5, 2.2, 19, 1.1)) + P_(rr(3, 5, 14, 5, 1)) + P_(rr(8, 14, 9, 5, 1), SOFT),
  alignT: P_(rr(2.5, 3, 19, 2.2, 1.1)) + P_(rr(5, 7, 5, 14, 1)) + P_(rr(14, 7, 5, 9, 1), SOFT),
  alignVC: P_(rr(5, 4, 5, 16, 1)) + P_(rr(14, 6.5, 5, 11, 1), SOFT) + P_(rr(2.5, 10.9, 19, 2.2, 1.1), ' opacity=".75"'),
  alignB: P_(rr(2.5, 18.8, 19, 2.2, 1.1)) + P_(rr(5, 3, 5, 14, 1)) + P_(rr(14, 8, 5, 9, 1), SOFT),
  // Inkscape's "edge to edge" aligns: the objects end up just outside the anchor's edge (dashed = the anchor line).
  alignLOut: P_(rr(13.5, 2.5, 2.2, 19, 1.1)) + P_(rr(2.5, 5, 11, 5, 1)) + P_(rr(6.5, 14, 7, 5, 1), SOFT) + P_(rr(17, 7, 4.5, 10, 1), FAINT),
  alignROut: P_(rr(8.3, 2.5, 2.2, 19, 1.1)) + P_(rr(10.5, 5, 11, 5, 1)) + P_(rr(10.5, 14, 7, 5, 1), SOFT) + P_(rr(2.5, 7, 4.5, 10, 1), FAINT),
  alignTOut: P_(rr(2.5, 13.5, 19, 2.2, 1.1)) + P_(rr(5, 2.5, 5, 11, 1)) + P_(rr(14, 6.5, 5, 7, 1), SOFT) + P_(rr(7, 17, 10, 4.5, 1), FAINT),
  alignBOut: P_(rr(2.5, 8.3, 19, 2.2, 1.1)) + P_(rr(5, 10.5, 5, 11, 1)) + P_(rr(14, 10.5, 5, 7, 1), SOFT) + P_(rr(7, 2.5, 10, 4.5, 1), FAINT),
  distL: P_(rr(2.5, 2.5, 1.8, 19, 0.9) + rr(10, 2.5, 1.8, 19, 0.9) + rr(17.5, 2.5, 1.8, 19, 0.9), FAINT) + P_(rr(2.5, 5, 4, 5, 1) + rr(10, 10, 6, 5, 1) + rr(17.5, 15, 4, 5, 1)),
  distR: P_(rr(4.7, 2.5, 1.8, 19, 0.9) + rr(14.2, 2.5, 1.8, 19, 0.9) + rr(19.7, 2.5, 1.8, 19, 0.9), FAINT) + P_(rr(2.5, 5, 4, 5, 1) + rr(10, 10, 6, 5, 1) + rr(17.5, 15, 4, 5, 1)),
  distT: P_(rr(2.5, 2.5, 19, 1.8, 0.9) + rr(2.5, 10, 19, 1.8, 0.9) + rr(2.5, 17.5, 19, 1.8, 0.9), FAINT) + P_(rr(5, 2.5, 5, 4, 1) + rr(10, 10, 5, 6, 1) + rr(15, 17.5, 5, 4, 1)),
  distB: P_(rr(2.5, 4.7, 19, 1.8, 0.9) + rr(2.5, 14.2, 19, 1.8, 0.9) + rr(2.5, 19.7, 19, 1.8, 0.9), FAINT) + P_(rr(5, 2.5, 5, 4, 1) + rr(10, 10, 5, 6, 1) + rr(15, 17.5, 5, 4, 1)),
  gapH: P_(rr(2.5, 5, 6, 14, 1) + rr(15.5, 5, 6, 14, 1)) + P_('M9.5 12l2.5-2.5v1.7h0v1.6V14.5Z M14.5 12 12 9.5v5Z', SOFT),
  gapV: P_(rr(5, 2.5, 14, 6, 1) + rr(5, 15.5, 14, 6, 1)) + P_('M12 9.5l2.5 2.5h-5Z M12 14.5 9.5 12h5Z', SOFT),
  exchange: P_(rr(2.5, 3, 8, 8, 1.5)) + P_(ci(17.5, 17, 4.2), SOFT) + P_('M14 4.5h3.5a3 3 0 0 1 3 3V10l1.6-1.6 1.1 1.1L19.7 13 16.2 9.5l1.1-1.1 1.6 1.6V7.5a1.4 1.4 0 0 0-1.4-1.4H14ZM10 19.5H6.5a3 3 0 0 1-3-3V14l-1.6 1.6L.8 14.5 4.3 11l3.5 3.5-1.1 1.1L5.1 14v2.5a1.4 1.4 0 0 0 1.4 1.4H10Z'),
  randomize: P_(rr(2.5, 2.5, 19, 19, 4), SOFT) + P_(ci(7.5, 7.5, 1.8) + ci(16.5, 7.5, 1.8) + ci(12, 12, 1.8) + ci(7.5, 16.5, 1.8) + ci(16.5, 16.5, 1.8)),
  overlaps: P_(rr(2.5, 6, 9, 9, 1.5)) + P_(rr(12.5, 9, 9, 9, 1.5), SOFT) + P_(rr(10.8, 3, 1.4, 18, 0.7)),
  distH: P_(rr(2.5, 6, 4, 12, 1) + rr(10, 3, 4, 18, 1) + rr(17.5, 7.5, 4, 9, 1)) + P_(rr(6.5, 11.2, 3.5, 1.6, 0.8) + rr(14, 11.2, 3.5, 1.6, 0.8), SOFT),
  distV: P_(rr(6, 2.5, 12, 4, 1) + rr(3, 10, 18, 4, 1) + rr(7.5, 17.5, 9, 4, 1)) + P_(rr(11.2, 6.5, 1.6, 3.5, 0.8) + rr(11.2, 14, 1.6, 3.5, 0.8), SOFT),
  flipH: P_(pg(2.5, 5, 10, 12, 2.5, 19), SOFT) + P_(pg(21.5, 5, 14, 12, 21.5, 19) + rr(11.2, 2.5, 1.6, 4, 0.8) + rr(11.2, 10, 1.6, 4, 0.8) + rr(11.2, 17.5, 1.6, 4, 0.8)),
  flipV: P_(pg(5, 2.5, 12, 10, 19, 2.5), SOFT) + P_(pg(5, 21.5, 12, 14, 19, 21.5) + rr(2.5, 11.2, 4, 1.6, 0.8) + rr(10, 11.2, 4, 1.6, 0.8) + rr(17.5, 11.2, 4, 1.6, 0.8)),

  // ───── view / snapping ─────
  grid: [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => P_(rr(3 + c * 6.3, 3 + r * 6.3, 5.4, 5.4, 1), (r + c) % 2 ? SOFT : ''))).join(''),
  magnet: P_('M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0Z', SOFT) + P_(rr(5, 3, 4, 4, 0.6) + rr(15, 3, 4, 4, 0.6)),
  guides: P_(rr(3, 3, 18, 18, 2.2), FAINT) + P_(rr(8, 1.5, 2, 21, 1) + rr(1.5, 14, 21, 2, 1)),
  slice: P_(rr(3, 3, 18, 18, 2.4), SOFT) + P_(rr(8, 2, 1.8, 20, 0.9) + rr(14.2, 2, 1.8, 20, 0.9) + rr(2, 8, 20, 1.8, 0.9) + rr(2, 14.2, 20, 1.8, 0.9)),
  outline: P_(rr(3, 3, 18, 18, 2.4) + rr(4.8, 4.8, 14.4, 14.4, 1.2), EO) + P_(ci(12, 12, 4.8) + ci(12, 12, 3.2), EO + SOFT),
  snapBBox: P_(rr(5, 5, 14, 14, 0.5), SOFT) + P_(node(5, 5, 5) + node(19, 5, 5) + node(19, 19, 5) + node(5, 19, 5)),
  snapNodes: P_('M4 18C6 8 18 16 20 6', SK(2, SOFT)) + P_(node(4, 18, 5.4) + node(20, 6, 5.4)),
  snapSmooth: P_('M3 17C7 5 17 19 21 7', SK(2, SOFT)) + P_(rotRect(12, 12, -8, -6, -0.8, 12, 1.6)) + P_(ci(12, 12, 2.9)),
  snapMid: P_(rr(2.5, 11.1, 19, 1.8, 0.9), SOFT) + P_(node(3.5, 12, 4.4) + node(20.5, 12, 4.4)) + P_(pg(12, 7.6, 16.4, 12, 12, 16.4, 7.6, 12)),
  snapPath: P_('M3 18C5 6 19 6 21 18', SK(2.2, SOFT)) + P_(node(17.7, 9.6, 5.6)),
  snapIntersection: P_(rotRect(12, 12, 35, -10.5, -0.9, 21, 1.8) + rotRect(12, 12, -35, -10.5, -0.9, 21, 1.8), SOFT) + P_(ci(12, 12, 3.4)),
  snapBBoxMid: P_(rr(5, 5, 14, 14, 0.5), SOFT) + P_(node(12, 5, 4.6) + node(19, 12, 4.6) + node(12, 19, 4.6) + node(5, 12, 4.6)),
  snapSmart: P_(rr(3, 6, 7, 7, 1.2) + rr(14, 6, 7, 12, 1.2), SOFT) + P_(rr(1.5, 5.2, 21, 1.6, 0.8)),
  snapSpacing: P_(rr(2.5, 6, 5, 12, 1) + rr(16.5, 6, 5, 12, 1), SOFT) + P_(rr(7.5, 11.2, 9, 1.6, 0.8) + rr(7.5, 8.5, 1.6, 7, 0.8) + rr(14.9, 8.5, 1.6, 7, 0.8)),
  snapMeasure: P_(rr(2.5, 13, 19, 7, 1.4), SOFT) + P_('M5 4h14v6H5Z' + rr(6.4, 5.4, 11.2, 3.2, 0.4), EO) + P_(rr(8, 6.2, 1.4, 1.6, 0.3) + rr(11.3, 6.2, 1.4, 1.6, 0.3) + rr(14.6, 6.2, 1.4, 1.6, 0.3)),
  snapGrid: [0, 1, 2, 3].map((i) => P_(rr(3 + i * 5.33, 2.5, 1.4, 19, 0.7) + rr(2.5, 3 + i * 5.33, 19, 1.4, 0.7), SOFT)).join('') + P_(ci(8.3, 8.3, 2.6)),
  snapPixel: [0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => P_(rr(3 + c * 4.6, 3 + r * 4.6, 3.8, 3.8, 0.4), (r === 1 && c === 1) || (r === 2 && c === 2) || (r === 1 && c === 2) ? '' : FAINT))).join(''),
  snapArtboard: P_(rr(4, 4, 16, 16, 0.8), FAINT) + P_('M2.5 2.5h7v2.2H4.7v4.8H2.5ZM21.5 21.5h-7v-2.2h4.8v-4.8h2.2Z'),
  snapCenter: P_(rr(4, 4, 16, 16, 1.4), SOFT) + P_(plusD(12, 12, 9, 2.2)),
  // Construction guides: rays fanning out of a point at fixed angles, one of them carrying a snapped node.
  snapAngle: P_(rotRect(4, 19, 0, 0, -0.8, 17, 1.6) + rotRect(4, 19, -45, 0, -0.8, 17, 1.6) + rotRect(4, 19, -90, 0, -0.8, 15, 1.6), SOFT) + P_(ci(4, 19, 2.6) + node(14.6, 8.4, 5)),
  // Perpendicular contact: a line standing square on another, its right-angle mark solid.
  snapPerp: P_(rr(2.5, 18, 19, 2, 1), SOFT) + P_(rr(11, 3, 2, 16, 1) + 'M13 13.5h4.5V18H16v-3H13Z') + P_(ci(12, 4, 2.4)),
  // Handles: a node with its two Bézier handles.
  snapHandles: P_(rr(3, 11.2, 18, 1.6, 0.8), SOFT) + P_(node(12, 12, 5.4) + ci(4, 12, 2.4) + ci(20, 12, 2.4)),
  // Gradient stops: a gradient bar with stop chips under it.
  snapStops: P_(rr(2.5, 4, 19, 7, 1.4), SOFT) + P_(pg(5, 13, 8, 17, 2, 17) + pg(12, 13, 15, 17, 9, 17) + pg(19, 13, 22, 17, 16, 17) + rr(2, 17, 6, 4, 0.6) + rr(9, 17, 6, 4, 0.6) + rr(16, 17, 6, 4, 0.6)),
  // Gradient stop actions: the picked stop (solid) moving one place along the bar (soft).
  stopLeft: P_(rr(2.5, 4, 19, 6, 1.2), SOFT) + P_(pg(16, 13, 19, 17, 13, 17) + rr(13, 17, 6, 4, 0.6), SOFT) + P_(pg(3, 15.5, 8, 12, 8, 19) + rr(8, 14.6, 4.5, 1.8, 0.9)),
  stopRight: P_(rr(2.5, 4, 19, 6, 1.2), SOFT) + P_(pg(8, 13, 11, 17, 5, 17) + rr(5, 17, 6, 4, 0.6), SOFT) + P_(pg(21, 15.5, 16, 12, 16, 19) + rr(11.5, 14.6, 4.5, 1.8, 0.9)),
  // Harmonize: three stops evened out into one smooth ramp.
  harmonize: P_(rr(2.5, 4, 19, 7, 1.4), SOFT) + P_('M3 19.5c3-5 6-6 9-6s6 1 9-6', SK(2.2)) + P_(ci(3.5, 19, 2.2) + ci(12, 13.6, 2.2) + ci(20.5, 7.6, 2.2)),
  // A kept measurement (dimension line with end ticks), for the Layers panel and the tool.
  measureLine: P_(rr(3.5, 11.1, 17, 1.8, 0.9), SOFT) + P_(rr(2.5, 6, 2, 12, 1) + rr(19.5, 6, 2, 12, 1) + pg(5, 12, 8.5, 9, 8.5, 15) + pg(19, 12, 15.5, 9, 15.5, 15)),
  // Notifications.
  bell: P_('M12 2.5a6.5 6.5 0 0 0-6.5 6.5v4.4L3.5 17h17l-2-3.6V9A6.5 6.5 0 0 0 12 2.5Z', SOFT) + P_('M9.2 18.5h5.6a2.8 2.8 0 0 1-5.6 0Z' + ci(12, 2.6, 1.4)),
  folderOpen: P_('M2.5 6a1.8 1.8 0 0 1 1.8-1.8h5.5l2.1 2.6h7.8a1.8 1.8 0 0 1 1.8 1.8v1.6H2.5Z', SOFT) + P_('M2.5 18.4 5 10.6a1.6 1.6 0 0 1 1.5-1.1h15a1 1 0 0 1 1 1.3l-2.6 8a1.6 1.6 0 0 1-1.5 1.1H3.6a1.1 1.1 0 0 1-1.1-1.5Z'),

  // ───── interface ─────
  eye: P_('M12 4.5c-6.2 0-10.5 7.5-10.5 7.5S5.8 19.5 12 19.5 22.5 12 22.5 12 18.2 4.5 12 4.5Z' + ci(12, 12, 4.4), EO) + P_(ci(12, 12, 2.3)),
  eyeOff: P_('M12 4.5c-6.2 0-10.5 7.5-10.5 7.5S5.8 19.5 12 19.5 22.5 12 22.5 12 18.2 4.5 12 4.5Z' + ci(12, 12, 4.4), EO + ' opacity=".4"') + P_('M3.4 1.9 22.1 20.6l-1.5 1.5L1.9 3.4Z'),
  lock: P_(rr(4.5, 10.2, 15, 11.3, 2.2) + ci(12, 15.3, 1.7), EO) + P_('M7.3 10.2V7.6a4.7 4.7 0 0 1 9.4 0v2.6h-2.3V7.6a2.4 2.4 0 0 0-4.8 0v2.6Z'),
  unlock: P_(rr(4.5, 10.2, 15, 11.3, 2.2) + ci(12, 15.3, 1.7), EO) + P_('M7.3 10.2V7.1a4.7 4.7 0 0 1 9.2-1.4l-2.2.7a2.4 2.4 0 0 0-4.7.7v3.1Z', SOFT),
  link: `<g transform="rotate(-45 12 12)">${P_(rr(1.5, 8.3, 11.5, 7.4, 3.7) + rr(4, 10.8, 6.5, 2.4, 1.2), EO)}${P_(rr(11, 8.3, 11.5, 7.4, 3.7) + rr(13.5, 10.8, 6.5, 2.4, 1.2), EO)}</g>`,
  unlink: `<g transform="rotate(-45 12 12)">${P_(rr(0.5, 8.3, 10, 7.4, 3.7) + rr(3, 10.8, 5, 2.4, 1.2), EO)}${P_(rr(13.5, 8.3, 10, 7.4, 3.7) + rr(16, 10.8, 5, 2.4, 1.2), EO + SOFT)}</g>`,
  plus: P_(plusD(12, 12, 17, 2.8)),
  minus: P_(minusD(12, 12, 17, 2.8)),
  close: `<g transform="rotate(45 12 12)">${P_(plusD(12, 12, 20, 2.8))}</g>`,
  check: P_('M9.5 16.2 4.8 11.5l-1.9 1.9 6.6 6.6L21.1 8.4l-1.9-1.9Z'),
  trash: P_('M9.2 2.5h5.6l.8 2H20a1 1 0 0 1 1 1V7H3V5.5a1 1 0 0 1 1-1h4.4Z') + P_('M4.8 8.5h14.4l-1.1 12a1.7 1.7 0 0 1-1.7 1.5H7.6a1.7 1.7 0 0 1-1.7-1.5Z' + rr(9.1, 11, 1.8, 7.5, 0.9) + rr(13.1, 11, 1.8, 7.5, 0.9), EO),
  duplicate: P_(rr(2.5, 2.5, 13, 13, 2), SOFT) + P_(rr(8.5, 8.5, 13, 13, 2)),
  // Clipboard and zoom commands (Commands bar)
  copy: P_(rr(3, 3, 12, 14, 2), SOFT) + P_(rr(9, 7, 12, 14, 2)),
  cut: P_(ci(6.5, 17.5, 3.6) + ci(17.5, 17.5, 3.6), EO + SOFT) + P_('M6 3.5l1.9-.8L13.4 14l-1.9 1.4ZM18 3.5l-1.9-.8L10.6 14l1.9 1.4Z') + P_(ci(6.5, 17.5, 3.6) + ci(6.5, 17.5, 1.8) + ci(17.5, 17.5, 3.6) + ci(17.5, 17.5, 1.8), EO),
  paste: P_(rr(4, 4, 16, 18, 2), SOFT) + P_(rr(8, 2, 8, 5, 1.5)) + P_(rr(8, 11, 8, 2, 1) + rr(8, 15, 6, 2, 1)),
  /** Paste Style: the clipboard with a paint drop on it (the appearance, not the object). */
  pasteStyle: P_(rr(4, 4, 16, 18, 2), SOFT) + P_(rr(8, 2, 8, 5, 1.5)) + P_('M12 9.2c2.3 2.8 3.6 4.8 3.6 6.5a3.6 3.6 0 0 1-7.2 0c0-1.7 1.3-3.7 3.6-6.5Z'),
  /** Paste Path Effects: the clipboard with a wave (the path effect) on it. */
  pasteEffects: P_(rr(4, 4, 16, 18, 2), SOFT) + P_(rr(8, 2, 8, 5, 1.5)) + P_('M7 15c1.7-3.4 3.3-3.4 5 0s3.3 3.4 5 0', SK(2.2)),
  zoomSel: P_(ci(10, 10, 7.5) + ci(10, 10, 5.3), EO + SOFT) + P_('M15.2 16.8l1.6-1.6 5.6 5.6a1.1 1.1 0 0 1-1.6 1.6Z') + P_(rr(7, 7, 6, 6, 1)),
  zoomPage: P_(ci(10, 10, 7.5) + ci(10, 10, 5.3), EO + SOFT) + P_('M15.2 16.8l1.6-1.6 5.6 5.6a1.1 1.1 0 0 1-1.6 1.6Z') + P_(rr(7.5, 6.5, 5, 7, 0.6) + rr(8.6, 7.6, 2.8, 4.8, 0.3), EO),
  zoomDrawing: P_(ci(10, 10, 7.5) + ci(10, 10, 5.3), EO + SOFT) + P_('M15.2 16.8l1.6-1.6 5.6 5.6a1.1 1.1 0 0 1-1.6 1.6Z') + P_(ci(8.5, 11, 2) + pg(11, 6.5, 13.5, 11, 8.5, 11)),
  ungroup: P_(rr(2.5, 2.5, 9, 9, 1.6) + rr(12.5, 12.5, 9, 9, 1.6)) + P_('M14 4h6v6h-2V6h-4ZM4 14h2v4h4v2H4Z', SOFT),
  // Clone: the original (solid) and its live copy (soft) joined by a link chain.
  clone: P_(ci(7, 7, 5.2)) + P_(ci(17, 17, 5.2), SOFT) + P_('M9.6 12.6l3-3 1.8 1.8-3 3Z'),
  // A clone's property, replicated from its original: the original's swatch (solid) joined to the clone's (soft).
  cloneSync: P_(rr(2, 2, 8.5, 8.5, 2)) + P_(rr(13.5, 13.5, 8.5, 8.5, 2), SOFT) + P_(rotRect(12, 12, 45, -4.6, -1.4, 9.2, 2.8)),
  // A clone's property excluded from the replication: the clone's own swatch (solid), the original faint, the link cut.
  cloneOwn: P_(rr(2, 2, 8.5, 8.5, 2), FAINT) + P_(rr(13.5, 13.5, 8.5, 8.5, 2)) + P_(rotRect(12, 12, -45, -5, -1.2, 10, 2.4)),
  // Paint bucket, calligraphy nib, spray can, tweak (a push brush)
  bucket: P_('M3.2 10.5 10.5 3.2l8.8 8.8-7.3 7.3a2 2 0 0 1-2.8 0l-6-6a2 2 0 0 1 0-2.8Z', SOFT) + P_('M3.6 11.8h15.2l-6.8 6.8a2 2 0 0 1-2.8 0Z') + P_('M20.6 14.5c1.2 1.8 2 3 2 4a2 2 0 0 1-4 0c0-1 .8-2.2 2-4Z'),
  calligraphy: P_('M14.4 2.6l7 7-8.6 8.6-7-7Z', SOFT) + P_('M5.1 12.6l6.3 6.3-6.7 2.5a1.2 1.2 0 0 1-1.6-1.6Z') + P_('M15.2 1.8a1.5 1.5 0 0 1 2.1 0l4.9 4.9a1.5 1.5 0 0 1 0 2.1l-.8.8-7-7Z'),
  spray: P_(rr(5, 9, 9, 13, 2)) + P_(rr(7.5, 5.5, 4, 3.5, 0.8), SOFT) + P_(ci(17.5, 5, 1.2) + ci(20.5, 3, 1) + ci(20.5, 7.5, 1.1) + ci(17.8, 9.5, .9) + ci(21.6, 10.8, .8), SOFT),
  // Text along a path: the path (soft) and letters standing on it, turning with it.
  textPath: P_('M2.2 20.5C5 11 12 6.5 21.8 6.8l-.1 2C13 8.6 7.4 12.5 4.2 21Z', SOFT) + P_(rotRect(5.6, 13.8, -62, -2.2, -6, 4.4, 5.2) + rotRect(10.6, 8.6, -35, -2.2, -6, 4.4, 5.2) + rotRect(17, 6, -8, -2.2, -6, 4.4, 5.2)),
  // Mesh gradient: a soft patch with curved mesh lines and two mesh points.
  mesh: P_(rr(2.5, 2.5, 19, 19, 3), SOFT) + P_(band(cubicPts(2.8, 10.2, 8.4, 7.8, 15, 11.8, 21.2, 9.8), 1.3) + band(cubicPts(9.4, 2.8, 7.4, 8.6, 11.4, 15.2, 9.4, 21.2), 1.3) + band(cubicPts(2.8, 15.6, 8.8, 13.6, 15, 16.8, 21.2, 15), 1.3) + band(cubicPts(15.2, 2.8, 16.8, 8.8, 13.4, 15, 15.2, 21.2), 1.3) + ci(9.3, 9.9, 2) + ci(15.3, 10.6, 2)),
  // Envelope warp: a sheet bent like a flag (soft) with its warped top and bottom edges and the four corner points.
  envelope: P_('M3 7C8 2 16 12 21 7V17C16 22 8 12 3 17Z', SOFT) + P_(band(cubicPts(3, 7, 8, 2, 16, 12, 21, 7), 1.4) + band(cubicPts(3, 17, 8, 12, 16, 22, 21, 17), 1.4) + ci(3, 7, 2) + ci(21, 7, 2) + ci(3, 17, 2) + ci(21, 17, 2)),
  // Liquify tools: the shape being reshaped (soft) and the brush (solid).
  // Width tool: a stroke that swells in the middle and tapers to its ends, with its width handle across it.
  width: P_('M2.5 16C6 6.5 18 6.5 21.5 16 18 11 6 11 2.5 16Z') + P_(rr(11.3, 3, 1.4, 11, 0.7) + pg(12, 1.6, 14, 3.6, 12, 5.6, 10, 3.6) + pg(12, 11.4, 14, 13.4, 12, 15.4, 10, 13.4), SOFT),
  // Blend: a circle turning into a rounded square, the in-between steps in the softer tone.
  blend: P_(ci(5, 12, 3.6) + rr(15.5, 7.5, 7, 9, 2)) + P_(ci(9, 12, 3.7) + rr(11, 8.2, 7.4, 7.6, 3), SOFT),
  // Symmetry: one half drawn, its mirror image across the line.
  symmetry: P_('M10.8 3.5C6.5 3.5 3 7.2 3 11.6S6.5 20.5 10.8 20.5Z' + rr(11.4, 1.5, 1.2, 21, 0.6)) + P_('M13.2 3.5c4.3 0 7.8 3.7 7.8 8.1s-3.5 8.9-7.8 8.9Z', SOFT),
  warp: P_('M2.5 15.5c3-4 5.5-1 8.5-3.5s5.5-6 10.5-4v9.5c-4.5 3-8 0-11 1.8S5 21 2.5 20Z', SOFT) + P_(ci(14.5, 8, 5) + ci(14.5, 8, 3.3), EO) + P_('M5 4.5h5.5l-1.6-1.6 1.1-1.1 3.5 3.5-3.5 3.5-1.1-1.1 1.6-1.6H5Z'),
  twirl: P_(ci(12, 12, 9.8), FAINT) + P_(band(spiralPts(12, 12, 0.6, 8.6, 2.1), 2)),
  pucker: P_(rr(4, 4, 16, 16, 1), FAINT) + P_('M3.5 3.5Q12 9.5 20.5 3.5 14.5 12 20.5 20.5 12 14.5 3.5 20.5 9.5 12 3.5 3.5Z'),
  bloat: P_('M3.5 3.5Q12-.5 20.5 3.5 24.5 12 20.5 20.5 12 24.5 3.5 20.5-.5 12 3.5 3.5Z', SOFT) + P_(rr(6.5, 6.5, 11, 11, 1.2)),
  wrinkle: P_(rr(2.5, 4, 19, 16, 2.5), FAINT) + P_(band(zigzag(7.8), 1.6) + band(zigzag(12.4), 1.6) + band(zigzag(17), 1.6)),
  // Path Eraser: a path with a piece taken out, and the eraser tip over the gap.
  pathEraser: P_(band(cubicPts(2.5, 19.5, 4, 19.2, 5.6, 18, 6.9, 15.9, 4), 1.8) + band(cubicPts(15.6, 9.3, 17, 6.7, 18.6, 3.9, 21.6, 3, 4), 1.8)) + P_('M11.2 6.8a1.4 1.4 0 0 1 2 0l3.9 3.9a1.4 1.4 0 0 1 0 2l-5.8 5.8-5.9-5.9Z') + P_('M4.8 13.2l5.9 5.9-1.1 1.1H6.9L3.7 17a1.4 1.4 0 0 1 0-2Z', SOFT),
  tweak: P_(ci(12, 12, 9.5), FAINT) + P_(ci(12, 12, 5.8), SOFT) + P_('M12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6Z'),
  // Path effects (a wavy line with a sparkle), symbols, markers (an arrowhead), arrange (a grid), find
  pathEffects: P_('M2 15.5c3-6 6-6 8 0s5 6 8 0', SK(2.4)) + P_('M18 2.5l1.2 2.8 2.8 1.2-2.8 1.2-1.2 2.8-1.2-2.8-2.8-1.2 2.8-1.2Z', SOFT),
  library: P_(rr(3, 4, 4, 14.5, 1)) + P_(rr(8.2, 2.5, 4, 16, 1), SOFT) + P_(rotRect(17.2, 10.5, 14, -2.1, -7.6, 4.2, 15.2)) + P_(rr(2, 19.6, 20, 2.4, 1.1), SOFT),
  symbols: P_(rr(2.5, 2.5, 8.5, 8.5, 1.6)) + P_(ci(17.3, 6.8, 4.3), SOFT) + P_(pg(6.8, 13, 11.3, 21.3, 2.3, 21.3), SOFT) + P_(starPg(17.3, 17.3, 5, 4.6, 2)),
  markers: P_(rr(2, 10.8, 13, 2.4, 1.2), SOFT) + P_('M12.5 5.5 22 12l-9.5 6.5Z'),
  arrange: P_(rr(2.5, 2.5, 8, 8, 1.6) + rr(13.5, 13.5, 8, 8, 1.6)) + P_(rr(13.5, 2.5, 8, 8, 1.6) + rr(2.5, 13.5, 8, 8, 1.6), SOFT),
  find: P_(ci(10, 10, 7.5) + ci(10, 10, 4.8), EO + SOFT) + P_('M14.6 16.5l1.9-1.9 5.6 5.6a1.3 1.3 0 0 1-1.9 1.9Z'),
  caret: P_('M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z'),
  chevronDown: `<g transform="rotate(90 12 12)">${P_('M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z')}</g>`,
  chevrons: P_('M3.3 5.2 5.2 3.3 13.9 12l-8.7 8.7-1.9-1.9L10.1 12Z') + P_('M10.3 5.2 12.2 3.3 20.9 12l-8.7 8.7-1.9-1.9L17.1 12Z', SOFT),
  more: P_(ci(5, 12, 2.1) + ci(12, 12, 2.1) + ci(19, 12, 2.1)),
  grip: [7, 12, 17].flatMap((y) => [9, 15].map((x) => P_(ci(x, y, 1.6)))).join(''),
  menu: P_(rr(4, 5.5, 16, 2.2, 1.1) + rr(4, 10.9, 16, 2.2, 1.1) + rr(4, 16.3, 16, 2.2, 1.1)),
  float: P_(rr(2.5, 8, 13.5, 13, 1.8), SOFT) + P_(rr(8, 3, 13.5, 12, 1.8)),
  dock: P_(rr(2.5, 3.5, 19, 17, 2), SOFT) + P_(rr(14, 3.5, 7.5, 17, 1.6)),
  pin: P_('M14.6 2.6 21.4 9.4l-1.8 1.8-1.2-.4-3.6 3.6.6 4.2-1.8 1.8-3.4-3.4L4.6 21.6 3 22l.4-1.6 4.6-5.6-3.4-3.4 1.8-1.8 4.2.6 3.6-3.6-.4-1.2Z'),
  settings: gear(),
  search: P_(ci(10.5, 10.5, 7.8) + ci(10.5, 10.5, 5), EO) + P_('M15.2 17.2l2-2 4.7 4.7a1.4 1.4 0 0 1-2 2Z'),
  filter: P_(pg(3, 4, 21, 4, 14, 12.5, 14, 19.5, 10, 21.5, 10, 12.5)),
  workspace: P_(rr(2.5, 3.5, 4.5, 17, 1.2) + rr(17, 3.5, 4.5, 17, 1.2)) + P_(rr(8.5, 3.5, 7, 17, 1.2), SOFT),
  docSetup: P_('M5.5 2.5h8.4l4.6 4.6V12h-2.4V8.2h-3.5V4.9H7.9v14.2H11v2.4H5.5Z', SOFT) + gear(17.2, 17.2, 5.6, 4.2, 1.8),
  newDoc: P_('M5.5 2.5h8.4l4.6 4.6v14.4h-13Z' + 'M7.9 4.9v14.2h8.2V8.2h-3.5V4.9Z', EO + SOFT) + P_(plusD(12, 13.5, 7.4, 2.2)),
  home: P_('M12 3 2.5 11.2l1.4 1.6L12 6l8.1 6.8 1.4-1.6Z') + P_('M5.5 12.6 12 7.2l6.5 5.4V20a1 1 0 0 1-1 1h-3.7v-5.4h-3.6V21H6.5a1 1 0 0 1-1-1Z', SOFT),
  // History: a clock face (soft) with its hands and a tick at twelve (full tone).
  history: P_(ci(12, 12, 9.5), SOFT) + P_(rr(11, 6, 2, 7.2, 1) + rotRect(12, 12, -50, -1, -1, 2, 6.2) + rr(11.2, 3.2, 1.6, 1.8, 0.6)),
  undo: P_('M8.5 3.3 2.3 9.4l6.2 6.1v-4.1H14a3.8 3.8 0 0 1 0 7.6h-3V21.6h3a6.6 6.6 0 0 0 0-13.2H8.5Z'),
  // Reload: a circular arrow (the first soft ring is what's being read again).
  reload: P_(ci(12, 12, 2.3), SOFT) + P_('M12 3.6a8.4 8.4 0 1 0 8.1 10.6h-2.3A6.2 6.2 0 1 1 12 5.8c1.6 0 3 .6 4.2 1.6L13.6 10H20.4V3.2l-2.6 2.6A8.4 8.4 0 0 0 12 3.6Z'),
  redo: `<g transform="translate(24 0) scale(-1 1)">${P_('M8.5 3.3 2.3 9.4l6.2 6.1v-4.1H14a3.8 3.8 0 0 1 0 7.6h-3V21.6h3a6.6 6.6 0 0 0 0-13.2H8.5Z')}</g>`,
  download: P_('M12 15.5 6.6 10.1l1.9-1.9 2.2 2.2V2.8h2.6v7.6l2.2-2.2 1.9 1.9Z') + P_('M3.2 13.3h2.7v5.1h12.2v-5.1h2.7V20a1.5 1.5 0 0 1-1.5 1.5H4.7A1.5 1.5 0 0 1 3.2 20Z', SOFT),
  exportI: P_('M12 2.3l5.4 5.4-1.9 1.9-2.2-2.2V15h-2.6V7.4L8.5 9.6 6.6 7.7Z') + P_('M3.2 13.3h2.7v5.1h12.2v-5.1h2.7V20a1.5 1.5 0 0 1-1.5 1.5H4.7A1.5 1.5 0 0 1 3.2 20Z', SOFT),
  motion: P_(ci(4.5, 12, 2.2), FAINT) + P_(ci(10, 12, 3.4), SOFT) + P_(ci(17, 12, 4.6)),
  keyboard: P_(rr(1.5, 5.5, 21, 13, 2) + [0, 1, 2, 3, 4].map((i) => rr(4 + i * 3.4, 8, 2.2, 2.2, 0.4) + rr(4 + i * 3.4, 11.3, 2.2, 2.2, 0.4)).join('') + rr(6.5, 14.6, 11, 1.9, 0.5), EO),
  swap: P_('M5 4.5h9.5a4.5 4.5 0 0 1 4.5 4.5v5.5h2.5L17.8 19l-3.7-4.5h2.5V9a2.1 2.1 0 0 0-2.1-2.1H5Z') + P_(pg(2.5, 5.7, 7, 1.8, 7, 9.6), SOFT),
  none: P_(ci(12, 12, 9) + ci(12, 12, 6.8), EO) + P_(rotRect(12, 12, -45, -9, -1.1, 18, 2.2)),
  edit: P_(rotRect(12, 12, -45, -7, -2.6, 13, 5.2)) + P_(pg(3, 21, 4.2, 15.8, 8.2, 19.8), SOFT) + P_(rotRect(12, 12, -45, 7.2, -2.6, 3, 5.2), SOFT),
  // Stroke alignment: the outline (dashed area = the shape) and the stroke centered, inside or outside it.
  alignStrokeC: P_(rr(5, 5, 14, 14, 1), FAINT) + P_(rr(3.5, 3.5, 17, 17, 2) + rr(6.5, 6.5, 11, 11, 0.5), EO),
  alignStrokeI: P_(rr(3, 3, 18, 18, 1.5), FAINT) + P_(rr(3, 3, 18, 18, 1.5) + rr(6.5, 6.5, 11, 11, 0.5), EO),
  alignStrokeO: P_(rr(6.5, 6.5, 11, 11, 1), FAINT) + P_(rr(3, 3, 18, 18, 2) + rr(6.5, 6.5, 11, 11, 0.5), EO),
  capButt: P_(rr(2, 9, 12, 6, 0), SOFT) + P_(rr(14, 4, 2, 16, 1)) + P_(ci(14, 12, 1.6)),
  capRound: P_('M2 9h12a3 3 0 0 1 0 6H2Z', SOFT) + P_(rr(13.4, 4, 1.6, 16, 0.8)),
  capSquare: P_(rr(2, 9, 15, 6, 0), SOFT) + P_(rr(13.4, 4, 1.6, 16, 0.8)),
  joinMiter: P_('M4 20V4h16v6H10v10Z', SOFT) + P_('M4 20V4h16v1.8H5.8V20Z'),
  joinRound: P_('M4 20V11a7 7 0 0 1 7-7h9v6H11a1 1 0 0 0-1 1v9Z', SOFT) + P_('M4 20V11a7 7 0 0 1 7-7h9v1.8h-9A5.2 5.2 0 0 0 5.8 11v9Z'),
  joinBevel: P_('M4 20V8l4-4h12v6H10v10Z', SOFT) + P_('M4 20V8l4-4h12v1.8H8.7L5.8 8.7V20Z'),
  cornerTL: P_(rr(4, 4, 16, 16, 1), FAINT) + P_('M4 20V11a7 7 0 0 1 7-7h9v2.2h-9A4.8 4.8 0 0 0 6.2 11v9Z'),
  cornerInvTL: P_(rr(4, 4, 16, 16, 1), FAINT) + P_('M4 20V11a7 7 0 0 0 7-7h9v2.2h-6.8a9.2 9.2 0 0 1-7 7V20Z'),
  cornerChamTL: P_(rr(4, 4, 16, 16, 1), FAINT) + P_('M4 20V11l7-7h9v2.2h-8.1l-5.7 5.7V20Z'),
  cornerCustTL: P_(rr(4, 4, 16, 16, 1), FAINT) + P_('M4 20v-9l3.2-.6.6-3.2 3.2-.6L11.6 4H20v2.2h-6.6l-.6 3.2-3.2.6-.6 3.2-2.8.5V20Z'),
  /** The swatch bar's None: a hollow square crossed by a red line (Illustrator). */
  // Color selector (new): paint kinds, pattern tiling and the image crop.
  paintSolid: P_(rr(3, 3, 18, 18, 3.2), SOFT) + P_(rr(6.5, 6.5, 11, 11, 2.2)),
  pattern: P_(rr(3, 3, 18, 18, 2.6), SOFT) + P_(rr(5.6, 5.6, 5.2, 5.2, 1.2) + rr(13.2, 5.6, 5.2, 5.2, 1.2) + rr(5.6, 13.2, 5.2, 5.2, 1.2) + rr(13.2, 13.2, 5.2, 5.2, 1.2)),
  tileGrid: P_(rr(3, 4, 8, 7, 1.4) + rr(13, 4, 8, 7, 1.4) + rr(3, 13, 8, 7, 1.4) + rr(13, 13, 8, 7, 1.4)),
  /** Icon Boxes: a box (soft) with a star sized into it (solid). */
  iconBox: P_(rr(2.5, 2.5, 19, 19, 3.5), SOFT) + P_('M12 6.2l1.75 3.6 3.95.55-2.86 2.8.68 3.93L12 15.2l-3.52 1.88.68-3.93-2.86-2.8 3.95-.55Z'),
  /** Custom extensions: a puzzle piece (soft) with its knob (solid). */
  extensions: P_('M4 7.5h4.2a2.6 2.6 0 1 1 5 0H17.5v4.2a2.6 2.6 0 1 1 0 5V20.5H4Z', SOFT) + P_('M10.7 4.2a2.4 2.4 0 0 1 2.4 2.4V7.5h-4.8v-.9a2.4 2.4 0 0 1 2.4-2.4ZM20.5 12.7a2.4 2.4 0 0 1-2.4 2.4h-.6v-4.8h.6a2.4 2.4 0 0 1 2.4 2.4Z'),
  tileBrick: P_(rr(3, 4, 8, 7, 1.4) + rr(13, 4, 8, 7, 1.4) + rr(8, 13, 8, 7, 1.4)) + P_(rr(2, 13, 4, 7, 1.2) + rr(18, 13, 4, 7, 1.2), SOFT),
  tileColumn: P_(rr(4, 3, 7, 8, 1.4) + rr(4, 13, 7, 8, 1.4) + rr(13, 8, 7, 8, 1.4)) + P_(rr(13, 2, 7, 4, 1.2) + rr(13, 18, 7, 4, 1.2), SOFT),
  crop: P_('M5.5 2.5h2.6v13.4h13.4v2.6H5.5Z') + P_('M2.5 5.5h13.4a2.6 2.6 0 0 1 2.6 2.6v13.4h-2.6V8.1H2.5Z', SOFT),
  noneSwatch: P_(rr(3, 3, 18, 18, 1.5) + rr(5.4, 5.4, 13.2, 13.2, 0.5), EO) + '<path d="M3.3 19.2 19.2 3.3l1.5 1.5L4.8 20.7Z" fill="#e5484d"/>',
  // Node tool controls (Inkscape's node toolbar): the curve or line in the soft tone, the nodes solid.
  nodeInsert: P_(rr(3, 15.2, 18, 1.6, 0.8), SOFT) + P_(node(3.5, 16, 4.6) + node(20.5, 16, 4.6)) + P_(pg(12, 12.2, 15.8, 16, 12, 19.8, 8.2, 16) + plusD(12, 6.5, 8, 2.2)),
  nodeDelete: P_(rr(3, 15.2, 18, 1.6, 0.8), SOFT) + P_(node(3.5, 16, 4.6) + node(20.5, 16, 4.6)) + P_(rotRect(12, 7.5, 45, -4.6, -1.1, 9.2, 2.2) + rotRect(12, 7.5, -45, -4.6, -1.1, 9.2, 2.2)),
  nodeJoin: P_('M2.5 18C4 9 8 7 12 7C16 7 20 9 21.5 18', SK(1.8, SOFT)) + P_(pg(12, 3.2, 15.8, 7, 12, 10.8, 8.2, 7)) + P_(pg(5, 15.4, 9.4, 13.6, 8.4, 16.2) + pg(19, 15.4, 14.6, 13.6, 15.6, 16.2), SOFT),
  nodeBreak: P_('M2.5 18C4 9 7 7.4 9.6 7.2M14.4 7.2C17 7.4 20 9 21.5 18', SK(1.8, SOFT)) + P_(node(9.2, 7.6, 4.4) + node(14.8, 7.6, 4.4)) + P_(rr(11.2, 11, 1.6, 9.5, 0.8)),
  nodeJoinSeg: P_('M2.5 19C3 12 5 9 7 8M17 8C19 9 21 12 21.5 19', SK(1.8, SOFT)) + P_(node(7, 8, 4.6) + node(17, 8, 4.6) + rr(7, 7.1, 10, 1.8, 0.9)),
  nodeDelSeg: P_('M2.5 19C3 12 5 9 7 8M17 8C19 9 21 12 21.5 19', SK(1.8, SOFT)) + P_(node(7, 8, 4.6) + node(17, 8, 4.6)) + P_(rr(9.2, 7.3, 1.8, 1.4, 0.4) + rr(11.1, 7.3, 1.8, 1.4, 0.4) + rr(13, 7.3, 1.8, 1.4, 0.4), SOFT) + P_(rotRect(12, 15.5, 45, -3.6, -1, 7.2, 2) + rotRect(12, 15.5, -45, -3.6, -1, 7.2, 2)),
  nodeCusp: P_(pg(2.5, 20, 12, 6, 21.5, 20, 19.3, 21.2, 12, 10.4, 4.7, 21.2), SOFT) + P_(pg(12, 2.6, 15.6, 6.2, 12, 9.8, 8.4, 6.2)),
  nodeSmooth: P_('M2.5 19C5 10 8 7.5 12 7.5S19 10 21.5 19', SK(1.8, SOFT)) + P_(rr(3.5, 6.6, 17, 1.8, 0.9)) + P_(node(12, 7.5, 5.2) + ci(3.6, 7.5, 1.9) + ci(20.4, 7.5, 1.9)),
  nodeSymmetric: P_('M2.5 19C5 10 8 7.5 12 7.5S19 10 21.5 19', SK(1.8, SOFT)) + P_(rr(4.5, 6.6, 15, 1.8, 0.9)) + P_(ci(12, 7.5, 2.9) + ci(4.6, 7.5, 1.9) + ci(19.4, 7.5, 1.9)),
  nodeAuto: P_('M2.5 19C5 10 8 7.5 12 7.5S19 10 21.5 19', SK(1.8, SOFT)) + P_(ci(12, 7.5, 3.2)) + P_(ci(12, 7.5, 5.4) + ci(12, 7.5, 4.2), EO + SOFT),
  segLine: P_(rotRect(12, 12, -45, -9, -1, 18, 2), SOFT) + P_(node(5.6, 18.4, 5) + node(18.4, 5.6, 5)),
  segCurve: P_('M5.6 18.4C5.6 9 9 5.6 18.4 5.6', SK(2, SOFT)) + P_(node(5.6, 18.4, 5) + node(18.4, 5.6, 5)),
  nodeXfHandles: P_(rr(6, 6, 12, 12, 0.6), FAINT) + P_(node(6, 6, 3.6) + node(18, 18, 3.6) + node(18, 6, 3.6) + node(6, 18, 3.6), SOFT) + P_(pg(1.5, 1.5, 6.5, 1.5, 4.9, 3.1, 7.4, 5.6, 5.6, 7.4, 3.1, 4.9, 1.5, 6.5) + pg(22.5, 22.5, 17.5, 22.5, 19.1, 20.9, 16.6, 18.4, 18.4, 16.6, 20.9, 19.1, 22.5, 17.5)),
  nodeBezier: P_('M3 20C5 11 9 9 12 9', SK(1.8, SOFT)) + P_(rr(5, 8.2, 14, 1.6, 0.8)) + P_(node(12, 9, 4.6) + ci(4.6, 9, 2) + ci(19.4, 9, 2)),
  // Selector tool controls.
  selectAll: P_(rr(2.5, 2.5, 19, 19, 1.6) + rr(4.3, 4.3, 15.4, 15.4, 0.6), EO + SOFT) + P_(rr(6.5, 6.5, 5, 5, 1) + rr(12.5, 12.5, 5, 5, 1) + rr(12.5, 6.5, 5, 5, 1) + rr(6.5, 12.5, 5, 5, 1)),
  deselect: P_(rr(2.5, 2.5, 19, 19, 1.6) + rr(4.3, 4.3, 15.4, 15.4, 0.6), EO + SOFT) + P_(rotRect(12, 12, 45, -6.5, -1.1, 13, 2.2) + rotRect(12, 12, -45, -6.5, -1.1, 13, 2.2)),
  rotCW: P_(rr(8.5, 8.5, 11, 11, 1.4), SOFT) + P_('M4.2 12A8 8 0 0 1 16 5.1l1.2-1.6.9 6-5.9-.9 1.6-1.3A5.8 5.8 0 0 0 6.4 12Z'),
  rotCCW: P_(rr(4.5, 8.5, 11, 11, 1.4), SOFT) + P_('M19.8 12A8 8 0 0 0 8 5.1L6.8 3.5l-.9 6 5.9-.9-1.6-1.3A5.8 5.8 0 0 1 17.6 12Z'),
  raiseTop: P_(rr(4, 12, 16, 9.5, 1.4), SOFT) + P_(rr(4, 2.5, 16, 2, 1) + pg(12, 6, 17.5, 11.5, 13.2, 11.5, 13.2, 17, 10.8, 17, 10.8, 11.5, 6.5, 11.5)),
  raise: P_(rr(4, 12, 16, 9.5, 1.4), SOFT) + P_(pg(12, 3, 17.5, 8.5, 13.2, 8.5, 13.2, 15, 10.8, 15, 10.8, 8.5, 6.5, 8.5)),
  lower: P_(rr(4, 2.5, 16, 9.5, 1.4), SOFT) + P_(pg(12, 21, 17.5, 15.5, 13.2, 15.5, 13.2, 9, 10.8, 9, 10.8, 15.5, 6.5, 15.5)),
  lowerBottom: P_(rr(4, 2.5, 16, 9.5, 1.4), SOFT) + P_(rr(4, 19.5, 16, 2, 1) + pg(12, 18, 17.5, 12.5, 13.2, 12.5, 13.2, 7, 10.8, 7, 10.8, 12.5, 6.5, 12.5)),
  sharpCorners: P_(rr(4, 4, 16, 16, 4), FAINT) + P_('M4 20V4h16v2.2H6.2V20Z'),
  gradLinear: P_(rr(3, 3, 18, 18, 2), FAINT) + [0, 1, 2, 3, 4].map((i) => P_(rr(4.5 + i * 3, 4.5, 3, 15, 0.4), ` opacity="${(0.2 + i * 0.2).toFixed(1)}"`)).join(''),
  gradRadial: P_(ci(12, 12, 9.5), FAINT) + P_(ci(12, 12, 7) + ci(12, 12, 4.6), EO + SOFT) + P_(ci(12, 12, 2.6)),
  artboard: P_(rr(5.5, 5.5, 13, 13, 0.8), SOFT) + P_('M5.5 1.5h2.2v20h-2.2ZM16.3 1.5h2.2v20h-2.2ZM1.5 5.5v2.2h20v-2.2ZM1.5 16.3v2.2h20v-2.2Z'),
  // Focus the main artboard: a soft artboard inside four solid corner brackets (the view snapping onto it).
  focusArtboard: P_(rr(7, 6, 10, 12, 1), SOFT) + P_('M2 2h7v2.4H4.4V9H2ZM22 2h-7v2.4h4.6V9H22ZM2 22h7v-2.4H4.4V15H2ZM22 22h-7v-2.4h4.6V15H22Z'),
  // Placeholder text: a paragraph of soft lines under a bold first line.
  lorem: P_(rr(3, 4, 18, 3.2, 1.6)) + P_(rr(3, 9.5, 18, 2.4, 1.2) + rr(3, 14, 15, 2.4, 1.2) + rr(3, 18.5, 10, 2.4, 1.2), SOFT),
  // CMYK readout: three overlapping ink dots (soft) and the solid key dot.
  cmyk: P_(ci(8.6, 8.6, 5) + ci(15.4, 8.6, 5), SOFT) + P_(ci(12, 14.6, 5), SOFT) + P_(ci(12, 11.2, 2.6)),
  // 3D handles: three axes from a soft center, each ending in a solid ball.
  gizmo3d: P_(ci(9, 15, 2.6), SOFT) + P_(rotRect(9, 15, 0, -0.8, -10.5, 1.6, 10.5) + rotRect(9, 15, 0, 0, -0.8, 10.5, 1.6) + rotRect(9, 15, 135, 0, -0.8, 6.6, 1.6), SOFT) + P_(ci(9, 3.6, 2.4) + ci(20.4, 15, 2.4) + ci(4.1, 19.9, 2.4)),
  // Move: four arrows out of a soft square.
  move4: P_(rr(8.5, 8.5, 7, 7, 1.4), SOFT) + P_(pg(12, 1.5, 15.6, 5.6, 8.4, 5.6) + pg(12, 22.5, 8.4, 18.4, 15.6, 18.4) + pg(1.5, 12, 5.6, 8.4, 5.6, 15.6) + pg(22.5, 12, 18.4, 15.6, 18.4, 8.4) + rr(11.1, 5, 1.8, 14, 0.9) + rr(5, 11.1, 14, 1.8, 0.9)),
  // 3D model: a cube with a solid top face and soft sides.
  // Hue Changer: the hue ring (soft) with a turned segment (solid) and an arrow head showing the turn.
  hueShift: P_(ci(12, 12, 10) + ci(12, 12, 6.2), SOFT + EO) + P_('M12 2a10 10 0 0 1 10 10h-3.8A6.2 6.2 0 0 0 12 5.8Z') + P_(pg(19.2, 13.4, 23.4, 13.4, 21.3, 17.2)) + P_(ci(12, 12, 2.6)),
  // Sticker Outline: a star (solid) inside two stacked outlines (soft rings).
  sticker: P_(rr(1.5, 1.5, 21, 21, 7) + rr(4.5, 4.5, 15, 15, 5), SOFT + EO) + P_(starPg(12, 12.4, 5, 6.2, 2.8)),
  // Long Shadow: a solid square and its long shadow running off down-right (soft).
  longShadow: P_(pg(5, 13, 13, 5, 22, 14, 22, 22, 14, 22), SOFT) + P_(rr(3, 3, 10, 10, 2)),
  model3d: P_(pg(12, 2.5, 20.5, 7, 12, 11.5, 3.5, 7)) + P_(pg(3.5, 8.8, 11.2, 13.1, 11.2, 21.5, 3.5, 17.2) + pg(12.8, 13.1, 20.5, 8.8, 20.5, 17.2, 12.8, 21.5), SOFT),
  // 3D and Materials (fill-style, two tones): the four 3D types, the panel, Materials and Lighting.
  solidPlane: P_(pg(7.5, 5.5, 21, 5.5, 16.5, 18.5, 3, 18.5)) + P_(pg(3, 18.5, 16.5, 18.5, 16.5, 21, 3, 21), SOFT),
  solidExtrude: P_(pg(3, 9, 15, 9, 15, 21, 3, 21)) + P_(pg(3, 9, 8, 3.5, 20, 3.5, 15, 9) + pg(15, 9, 20, 3.5, 20, 15.5, 15, 21), SOFT),
  solidRevolve: P_('M7 5.5h10c0 3.4-1.7 5.4-1.7 6.5s1.7 3.1 1.7 6.5H7c0-3.4 1.7-5.4 1.7-6.5S7 8.9 7 5.5Z') + P_(el(12, 5, 5, 2) + el(12, 19, 5, 2), SOFT) + P_(pg(11.2, 2, 12.8, 2, 12.8, 22, 11.2, 22), FAINT),
  solidInflate: P_(el(12, 11, 8.5, 7.5)) + P_(pg(12, 17.5, 9.2, 21.5, 14.8, 21.5), SOFT) + P_(el(9, 8, 2.6, 1.7), SOFT),
  solid3d: P_(pg(12, 2.5, 20.5, 7, 12, 11.5, 3.5, 7)) + P_(pg(3.5, 8.8, 11.2, 13.1, 11.2, 21.5, 3.5, 17.2), SOFT) + P_(pg(12.8, 13.1, 20.5, 8.8, 20.5, 17.2, 12.8, 21.5), FAINT),
  solidMaterials: P_(ci(12, 12, 9.5) + ci(8.6, 8.6, 2.6), EO) + P_(ci(8.6, 8.6, 2.6), SOFT),
  solidLighting: P_(ci(12, 9, 6) + rr(9.2, 16, 5.6, 5.5, 1.6)) + P_(pg(10, 14.6, 14, 14.6, 14.4, 16.4, 9.6, 16.4), SOFT) + P_(pg(11.2, 0.5, 12.8, 0.5, 12.8, 2, 11.2, 2) + pg(2.5, 9.2, 4, 9.2, 4, 10.8, 2.5, 10.8) + pg(20, 9.2, 21.5, 9.2, 21.5, 10.8, 20, 10.8), SOFT),
  halftone: [[0, 0, 3.4], [1, 0, 2.6], [2, 0, 1.8], [0, 1, 2.6], [1, 1, 1.9], [2, 1, 1.2], [0, 2, 1.8], [1, 2, 1.2], [2, 2, 0.7]].map(([i, j, r]) => P_(ci(5 + i * 7, 5 + j * 7, r), i + j > 2 ? SOFT : '')).join(''),
  rotateMode: P_('M12 3.2a8.8 8.8 0 1 1-8.8 8.8h2.2a6.6 6.6 0 1 0 6.6-6.6Z' + pg(12, 0.4, 16.2, 4.3, 12, 8.2)) + P_(rr(9, 9, 6, 6, 0.6), SOFT),
  // ───── MotionForge ─────
  // Null object: a soft dashed box with a solid cross.
  mfNull: P_(rr(3, 3, 5, 2, 1) + rr(9.5, 3, 5, 2, 1) + rr(16, 3, 5, 2, 1) + rr(3, 19, 5, 2, 1) + rr(9.5, 19, 5, 2, 1) + rr(16, 19, 5, 2, 1) + rr(3, 5, 2, 3, 1) + rr(3, 9.5, 2, 5, 1) + rr(3, 16, 2, 3, 1) + rr(19, 5, 2, 3, 1) + rr(19, 9.5, 2, 5, 1) + rr(19, 16, 2, 3, 1), SOFT) + P_(plusD(12, 12, 8, 2)),
  // Burst: long solid rays and short soft ones.
  mfBurst: [0, 90, 180, 270].map((a) => P_(rotRect(12, 12, a, 3, -1.4, 7.5, 2.8))).join('') + [45, 135, 225, 315].map((a) => P_(rotRect(12, 12, a, 3.5, -1, 5.5, 2), SOFT)).join('') + P_(ci(12, 12, 2)),
  // Wave: a solid crest over soft water.
  mfWave: P_('M2.5 12.5c3.2-5 6.3 3.4 9.5 0s6.3-5 9.5 0V20h-19Z', SOFT) + P_('M2.5 12.5c3.2-5 6.3 3.4 9.5 0s6.3-5 9.5 0v3c-3.2-5-6.3-3.4-9.5 0s-6.3 5-9.5 0Z'),
  // Anchor point: a solid dot in a soft cross-hair.
  mfAnchor: P_(rr(11, 2, 2, 6, 1) + rr(11, 16, 2, 6, 1) + rr(2, 11, 6, 2, 1) + rr(16, 11, 6, 2, 1), SOFT) + P_(ci(12, 12, 3.4)),
  mfPlay: P_(pg(7, 4, 20, 12, 7, 20)),
  mfPause: P_(rr(6, 4.5, 4, 15, 1) + rr(14, 4.5, 4, 15, 1)),
  mfPrev: P_(pg(18, 5, 8.5, 12, 18, 19)) + P_(rr(5.5, 5, 2.4, 14, 1), SOFT),
  mfNext: P_(pg(6, 5, 15.5, 12, 6, 19)) + P_(rr(16.1, 5, 2.4, 14, 1), SOFT),
  mfFirst: P_(pg(12.5, 5, 4, 12, 12.5, 19)) + P_(pg(20.5, 5, 12, 12, 20.5, 19), SOFT),
  mfLast: P_(pg(11.5, 5, 20, 12, 11.5, 19)) + P_(pg(3.5, 5, 12, 12, 3.5, 19), SOFT),
  mfLoop: P_('M7.5 5.5H17V3l5 4-5 4V8.5H8A2.5 2.5 0 0 0 5.5 11v1.5h-3V11a5 5 0 0 1 5-5.5Z') + P_('M16.5 18.5H7V21l-5-4 5-4v2.5h9a2.5 2.5 0 0 0 2.5-2.5v-1.500h3V13a5 5 0 0 1-5 5.500Z', SOFT),
  // Keyframes: solid diamond (a key here), ringed diamond (no key).
  mfKey: P_(pg(12, 2, 22, 12, 12, 22, 2, 12)),
  mfKeyOff: P_(pg(12, 2, 22, 12, 12, 22, 2, 12) + pg(12, 5.8, 5.8, 12, 12, 18.2, 18.2, 12), SOFT + EO),
  // Auto-key: a keyframe inside a "records by itself" ring with its arrow head.
  mfAutoKey: P_('M12 2.2a9.8 9.8 0 1 0 9.8 9.8h-2.4A7.4 7.4 0 1 1 12 4.6Z', SOFT) + P_(pg(13.2, 0.9, 19.4, 3.6, 13.8, 7.5)) + P_(pg(12, 7, 17, 12, 12, 17, 7, 12)),
  mfKeyPrev: P_(pg(14.5, 3.5, 17.5, 6.5, 12, 12, 17.5, 17.5, 14.5, 20.5, 6, 12)),
  mfKeyNext: P_(pg(9.5, 3.5, 18, 12, 9.5, 20.5, 6.5, 17.5, 12, 12, 6.5, 6.5)),
  mfZoomIn: P_(ci(10, 10, 7.5) + ci(10, 10, 5.3), EO + SOFT) + P_('M15.2 16.8l1.6-1.6 5.6 5.6a1.1 1.1 0 0 1-1.6 1.6Z') + P_(plusD(10, 10, 7, 1.8)),
  mfZoomOut: P_(ci(10, 10, 7.5) + ci(10, 10, 5.3), EO + SOFT) + P_('M15.2 16.8l1.6-1.6 5.6 5.6a1.1 1.1 0 0 1-1.6 1.6Z') + P_(rr(6.5, 9.1, 7, 1.8, 0.9)),
  mfFit: P_(rr(6.5, 6.5, 11, 11, 1.5), SOFT) + P_('M2.5 2.5h6.5v2.4H4.9V9H2.5ZM15 2.5h6.5V9h-2.4V4.9H15ZM2.5 15h2.4v4.1H9v2.4H2.5ZM19.1 15h2.4v6.5H15v-2.4h4.1Z'),
  // Film strip: solid sprocket rails, soft frame.
  mfFilm: P_(rr(2.5, 4, 19, 16, 2) + rr(7.5, 6, 9, 12, 0.5), SOFT + EO) + P_([6, 10.8, 15.6].map((y) => rr(3.8, y, 2.4, 2.4, 0.5) + rr(17.8, y, 2.4, 2.4, 0.5)).join('')),
  // Play picked cells: a row of cells with the picked ones solid and the others soft, and a play triangle under them.
  mfPlaySel: P_(rr(2, 3.5, 5.6, 8, 1.2), SOFT) + P_(rr(9.2, 3.5, 5.6, 8, 1.2) + rr(16.4, 3.5, 5.6, 8, 1.2)) + P_(pg(8, 14.2, 17.2, 18.6, 8, 23)),
  // Sheet views (Substance's 2D/3D switch): a frame split in two, the sheet (a grid of cells) and the preview (a play
  // triangle). Split shows both halves; each "only" view fills the frame with its own half, the other side soft.
  // The two editors. Animation: a keyframe on its timeline, and the way it moves from there to a play head. Sprite sheet:
  // four cells with a ball that jumps from one to the next, the last one lit.
  modeAnimate: P_('M4.6 13.2C4.6 8 8.600 4.400 14 4.400V7.300C10.200 7.300 7.500 9.700 7.500 13.2Z' + pg(13.4, 1.6, 22, 5.85, 13.4, 10.1)) + P_(pg(6, 14, 10.4, 18.4, 6, 22.8, 1.6, 18.4) + pg(6, 16.6, 4.2, 18.4, 6, 20.2, 7.8, 18.4), EO) + P_(rr(11.6, 17, 10.6, 2.8, 1.4) + rr(16.6, 12.8, 5.6, 2.4, 1.2), SOFT),
  modeSheet: P_(rr(1.8, 1.8, 9.6, 9.6, 1.9) + 'M3.900 8.4a2.700 1.500 0 1 0 5.400 0a2.700 1.500 0 1 0 -5.400 0Z' + rr(12.6, 1.8, 9.6, 9.6, 1.9) + ci(17.4, 7, 2) + rr(1.8, 12.6, 9.6, 9.6, 1.9) + ci(6.6, 16.6, 2), EO + SOFT) + P_(rr(12.6, 12.6, 9.6, 9.6, 1.9) + ci(17.4, 15.6, 2) + rr(15.2, 19, 4.4, 1.2, 0.6), EO),
  mfViewSplit: P_(rr(2, 4, 20, 16, 2) + rr(3.6, 5.6, 7.6, 12.8, 0.9) + rr(12.8, 5.6, 7.6, 12.8, 0.9), EO) + P_(rr(4.8, 7, 2.4, 2.4, 0.4) + rr(7.8, 7, 2.4, 2.4, 0.4) + rr(4.8, 10.4, 2.4, 2.4, 0.4) + rr(7.8, 10.4, 2.4, 2.4, 0.4) + rr(4.8, 13.8, 2.4, 2.4, 0.4) + rr(7.8, 13.8, 2.4, 2.4, 0.4), SOFT) + P_(pg(14.8, 8.6, 19.2, 12, 14.8, 15.4)),
  mfViewSheet: P_(rr(2, 4, 20, 16, 2) + rr(3.6, 5.6, 16.8, 12.8, 0.9), EO) + P_([5, 8.7, 12.4, 16.1].flatMap((x) => [6.9, 10.7, 14.5].map((y) => rr(x, y, 2.9, 2.8, 0.5))).join(''), SOFT),
  mfViewPreview: P_(rr(2, 4, 20, 16, 2) + rr(3.6, 5.6, 16.8, 12.8, 0.9), EO) + P_(rr(5, 6.9, 14, 10.4, 0.6), FAINT) + P_(pg(9.8, 8.2, 15.8, 12, 9.8, 15.8)),
  // Perspective warp: a plane in perspective with its four corners.
  mfPerspective: P_('M7 6.5h10l3 11H4Z', SOFT) + P_(rr(5, 4.5, 4, 4, 0.8) + rr(15, 4.5, 4, 4, 0.8) + rr(2, 15.5, 4, 4, 0.8) + rr(18, 15.5, 4, 4, 0.8)),
  // 3D model: a cube, its lid and one side solid.
  mfModel: P_('M12 2.2 20.8 7 12 11.8 3.2 7Z') + P_('M3.2 8.9 11 13.2v8.6l-7.8-4.3Z') + P_('M20.8 8.9 13 13.2v8.6l7.8-4.3Z', SOFT),
  // Particles: dots of several sizes.
  // A speaker and its sound waves.
  mfSound: P_('M3 9.2h3.6L11.4 5v14l-4.8-4.2H3Z') + P_('M14.2 8.4a5 5 0 0 1 0 7.2l-1.3-1.3a3.2 3.2 0 0 0 0-4.6Zm2.7-2.7a8.8 8.8 0 0 1 0 12.6l-1.3-1.3a7 7 0 0 0 0-10Z', SOFT),
  mfParticles: P_(ci(11, 13, 3.4)) + P_(ci(18.5, 6, 2.4) + ci(5, 6, 1.9)) + P_(ci(18, 18.5, 1.8) + ci(5.5, 19, 1.3) + ci(11.5, 4, 1.1) + ci(21, 12.5, 1), SOFT),
  // Effects: a sparkle.
  mfFx: P_('M11 3c.9 5 3 7.100 8 8-5 .9-7.1 3-8 8-.9-5-3-7.1-8-8 5-.9 7.1-3 8-8Z') + P_('M18.5 2c.4 2 1.100 2.800 3 3.200-1.9 .4-2.6 1.100-3 3.200-.4-2-1.100-2.800-3-3.200 1.900-.4 2.600-1.200 3-3.200Z', SOFT),
  mfRepeat: P_(rr(2, 7.5, 6, 9, 1.5)) + P_(rr(9.5, 7.5, 5.5, 9, 1.5), SOFT) + P_(rr(16.5, 7.5, 5, 9, 1.5), FAINT),
  mfWiggle: P_('M2.500 12c1.2-3.800 2.4-5.700 3.9-5.700 2.8 0 3.4 8.800 5.6 8.800 1.100 0 1.900-1.900 3.1-5.700', SK(2.6)) + P_('M15.100 9.400c1.200-2.100 1.7-3.100 2.5-3.100 1.500 0 2.700 1.900 3.900 5.700', SK(2.6, SOFT)),
  // Graph editor: a curve with its two handles over soft axes.
  // Fit up and down: a curve between two bars, with arrows to both.
  mfFitY: P_('M3 2.500h18v2.500H3zM3 19h18v2.500H3z') + P_('M12 6.300l3.800 4H13.300v3.400h2.500L12 17.700l-3.800-4h2.500v-3.400H8.200Z', SOFT),
  mfGraph: P_('M3 2.5h2v16.5h16.500v2H3Z', SOFT) + P_(band(cubicPts(7, 16, 13, 16, 12, 5.5, 19, 5.5), 2.2)) + P_(ci(7, 16, 2.2) + ci(19, 5.5, 2.2)),
  // An easing curve in its box.
  mfEaseCurve: P_(rr(2.5, 2.5, 19, 19, 2.5), FAINT) + P_(band(cubicPts(5.5, 18, 13, 18, 11, 6, 18.5, 6), 2.6)),
  // Marker: a flag on the ruler.
  mfMarker: P_('M5 2.5h11.500l4 4.700-4 4.700H7v9.600H5Z') + P_(rr(2, 20, 20, 2, 1), SOFT),
  // Save an animation: a key diamond leaving a trail.
  mfAnimSave: P_('M15.500 5.500 22 12l-6.500 6.500L9 12Z') + P_('M9.500 5.500 11.200 7.200 6.400 12l4.800 4.800-1.700 1.700L3 12Z', SOFT),
  // A style: a filled swatch with its outline.
  mfStyle: P_(rr(2.5, 2.5, 19, 19, 4) + rr(5.3, 5.3, 13.4, 13.4, 2), EO) + P_(rr(7, 7, 10, 10, 1.2), SOFT),
  // Motion blur: a ball and the smear behind it.
  mfBlur: P_(ci(16, 12, 5.500)) + P_(rr(2, 7.400, 10, 2.200, 1.100) + rr(4.500, 14.400, 7.500, 2.200, 1.100), SOFT) + P_(rr(1, 10.900, 9, 2.200, 1.100), FAINT),
  mfVideo: P_(rr(2, 5, 14, 14, 2.5)) + P_('M17.200 10.300 22 7v10l-4.800-3.300Z', SOFT),
  mfOnion: P_(ci(8.5, 12, 6), FAINT) + P_(ci(12, 12, 6), SOFT) + P_(ci(15.5, 12, 6)),
  mfChecker: P_(rr(3, 3, 9, 9, 1) + rr(12, 12, 9, 9, 1)) + P_(rr(12, 3, 9, 9, 1) + rr(3, 12, 9, 9, 1), FAINT),
  mfChevronUp: `<g transform="rotate(-90 12 12)">${P_('M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z')}</g>`,
  mfRuler: P_(rotRect(12, 12, -45, -11, -3.6, 22, 7.2), SOFT) + P_([-7, -2.4, 2.2, 6.8].map((x) => rotRect(12, 12, -45, x - 0.7, -3.6, 1.4, 3.8)).join('')),
};

export type IconName = keyof typeof ICONS;
// The shared controls (packages/controls) draw these by name.
setIcons((name) => (ICONS as Record<string, string>)[name]);
