// Copied from VectorForge (src/core/geometry/perspective.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Perspective warp geometry (MotionForge's four-corner warp): the unit square mapped onto any convex quad so that
// straight lines stay straight (a homography). Shared by the Perspective Warp tool and the live `perspective` path
// effect. Pure functions.
import type { PathData } from '../model/types';
import type { Mat, Rect, Vec } from '../math/matrix';
import { mapPath, type Surface } from './envelope';

/** Four corners: top left, top right, bottom right, bottom left. */
export type Quad = Vec[];

export const flatQuad = (b: Rect): Quad => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }];

/** x = (a u + b v + c) / (g u + h v + 1), y = (d u + e v + f) / (g u + h v + 1). */
function coefficients(q: Quad) {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
    g = (dx3 * dy2 - dx2 * dy3) / den; h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return { a: p1.x - p0.x + g * p1.x, b: p3.x - p0.x + h * p3.x, c: p0.x, d: p1.y - p0.y + g * p1.y, e: p3.y - p0.y + h * p3.y, f: p0.y, g, h };
}

/** The surface over a quad. Far outside the square the divisor is kept away from zero (the horizon). */
export function perspectiveSurface(q: Quad): Surface {
  const k = coefficients(q);
  return (u, v) => {
    const w = Math.max(0.05, k.g * u + k.h * v + 1);
    const x = (k.a * u + k.b * v + k.c) / w, y = (k.d * u + k.e * v + k.f) / w;
    return { p: { x, y }, du: { x: (k.a - k.g * x) / w, y: (k.d - k.g * y) / w }, dv: { x: (k.b - k.h * x) / w, y: (k.e - k.h * y) / w } };
  };
}

/** A quad that can be shown in perspective: convex, with the corners in order (either way round). */
export function convexQuad(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9 || (sign && Math.sign(z) !== sign)) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** Map path data through the perspective: `D` takes the path's points to the square's u, v; `q` is in path space. */
export function perspectivePath(d: PathData, D: Mat, q: Quad): PathData { return mapPath(d, D, perspectiveSurface(q), true); }
