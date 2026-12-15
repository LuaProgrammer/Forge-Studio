// Copied from VectorForge (src/core/math/matrix.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
/** 2D affine matrix in canvas order: [a, b, c, d, e, f] → x' = a·x + c·y + e, y' = b·x + d·y + f */
export type Mat = [number, number, number, number, number, number];
export interface Vec { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

export interface Transform {
  x: number;
  y: number;
  rotation: number; // degrees
  scaleX: number;
  scaleY: number;
  pivotX: number; // local coordinates
  pivotY: number;
}

export const DEG = Math.PI / 180;
export const identity = (): Mat => [1, 0, 0, 1, 0, 0];

export function multiply(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return identity();
  const id = 1 / det;
  return [
    m[3] * id,
    -m[1] * id,
    -m[2] * id,
    m[0] * id,
    (m[2] * m[5] - m[3] * m[4]) * id,
    (m[1] * m[4] - m[0] * m[5]) * id,
  ];
}

export const apply = (m: Mat, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export const applyVec = (m: Mat, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y });
export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const scale = (sx: number, sy: number): Mat => [sx, 0, 0, sy, 0, 0];
export function rotate(deg: number): Mat {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  return [c, s, -s, c, 0, 0];
}
export const about = (m: Mat, p: Vec): Mat => multiply(translate(p.x, p.y), multiply(m, translate(-p.x, -p.y)));

export const defaultTransform = (): Transform => ({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 });

/**
 * Local matrix: M = T(x+px, y+py) · R(rot) · S(sx, sy) · T(-px, -py).
 * The pivot's parent-space position is always (x+px, y+py), so rotating or scaling
 * never moves the pivot — exactly the Figma/AE "anchor point" behavior.
 */
export function transformToMatrix(t: Transform): Mat {
  const c = Math.cos(t.rotation * DEG), s = Math.sin(t.rotation * DEG);
  const a = c * t.scaleX, b = s * t.scaleX, cc = -s * t.scaleY, d = c * t.scaleY;
  const e = t.x + t.pivotX - (a * t.pivotX + cc * t.pivotY);
  const f = t.y + t.pivotY - (b * t.pivotX + d * t.pivotY);
  return [a, b, cc, d, e, f];
}

/** Decompose an affine matrix (skew is discarded) into a Transform keeping the given pivot. */
export function matrixToTransform(m: Mat, pivotX = 0, pivotY = 0): Transform {
  const sx = Math.hypot(m[0], m[1]);
  const det = m[0] * m[3] - m[1] * m[2];
  const rotation = Math.atan2(m[1], m[0]) / DEG;
  const sy = sx === 0 ? 0 : det / sx;
  const lin: Mat = [m[0], m[1], m[2], m[3], 0, 0];
  // Rebuild the linear part without skew so the translation solve is consistent.
  const c = Math.cos(rotation * DEG), s = Math.sin(rotation * DEG);
  lin[0] = c * sx; lin[1] = s * sx; lin[2] = -s * sy; lin[3] = c * sy;
  const ap = applyVec(lin, { x: pivotX, y: pivotY });
  return { x: m[4] - pivotX + ap.x, y: m[5] - pivotY + ap.y, rotation: normAngle(rotation), scaleX: sx, scaleY: sy, pivotX, pivotY };
}

/** Change a node's pivot without visually moving it. */
export function movePivot(t: Transform, px: number, py: number): Transform {
  const m = transformToMatrix(t);
  const lin: Mat = [m[0], m[1], m[2], m[3], 0, 0];
  const dp = { x: t.pivotX - px, y: t.pivotY - py };
  const adp = applyVec(lin, dp);
  return { ...t, x: t.x + dp.x - adp.x, y: t.y + dp.y - adp.y, pivotX: px, pivotY: py };
}

export function normAngle(a: number): number {
  let r = a % 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

export function rectUnion(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function transformRect(m: Mat, r: Rect): Rect {
  const pts = [apply(m, { x: r.x, y: r.y }), apply(m, { x: r.x + r.w, y: r.y }), apply(m, { x: r.x, y: r.y + r.h }), apply(m, { x: r.x + r.w, y: r.y + r.h })];
  return boundsOfPoints(pts)!;
}

export function boundsOfPoints(pts: Vec[]): Rect | null {
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const rectsIntersect = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const round = (v: number, p = 3) => Math.round(v * 10 ** p) / 10 ** p;

export function matrixToSVG(m: Mat): string {
  const r = (v: number) => +v.toFixed(6);
  if (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1) return m[4] || m[5] ? `translate(${r(m[4])},${r(m[5])})` : '';
  return `matrix(${m.map(r).join(',')})`;
}
