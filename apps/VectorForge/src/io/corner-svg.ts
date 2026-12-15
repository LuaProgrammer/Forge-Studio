// Custom corners from a pasted SVG (Custom Corners window). The SVG is one corner tile with its outer corner at the
// top left: either a filled corner piece (the outline follows its edge from the top side to the left side) or a
// single open line (used as the outline itself). The result is a polyline in a unit tile, from ≈(1,0) to ≈(0,1).
import type { Vec } from '@forge/drawing/math/matrix';
import { Store } from '@forge/drawing/model/store';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { flattenPath } from '@forge/drawing/geometry/path';
import { svgToDocument } from './svg-import';

export interface CornerOpts { rot?: number; mirror?: boolean }

/** Turn and mirror points in the unit tile (quarter turns clockwise, then a mirror across the diagonal). */
function orient(p: Vec, o: CornerOpts): Vec {
  let q = p;
  for (let k = 0; k < ((o.rot ?? 0) % 4 + 4) % 4; k++) q = { x: 1 - q.y, y: q.x };
  return o.mirror ? { x: q.y, y: q.x } : q;
}

/** Douglas-Peucker in the unit tile. */
function simplify(pts: Vec[], tol: number): Vec[] {
  if (pts.length < 3) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  let far = 0, at = 0;
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((pts[i].x - a.x) * dy - (pts[i].y - a.y) * dx) / L;
    if (d > far) { far = d; at = i; }
  }
  if (far <= tol) return [a, b];
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}

export function cornerFromSVG(text: string, o: CornerOpts = {}): [number, number][] | null {
  let doc;
  try { doc = svgToDocument(text, 'Corner'); } catch { return null; }
  const s = new Store();
  s.load(doc);
  const rings: { pts: Vec[]; closed: boolean }[] = [];
  for (const id of Object.keys(doc.nodes)) {
    const n = doc.nodes[id];
    if (n.type === 'group' || n.type === 'layer') continue;
    const d = nodeGeometry(s, id);
    if (d) rings.push(...flattenPath(d, 0.05, s.worldMatrix(id)).filter((r) => r.pts.length > 1));
  }
  if (!rings.length) return null;
  // The tile: the SVG's page (viewBox), or the drawing's bounds when it has none.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r.pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const page = doc.width > 0 && doc.height > 0 && /viewBox|width=/.test(text);
  const tx = page ? 0 : x0, ty = page ? 0 : y0, tw = page ? doc.width : x1 - x0 || 1, th = page ? doc.height : y1 - y0 || 1;
  const unit = (p: Vec) => orient({ x: (p.x - tx) / tw, y: (p.y - ty) / th }, o);
  const A = { x: 1, y: 0 }, B = { x: 0, y: 1 }, C = { x: 1, y: 1 };
  const dist = (p: Vec, q: Vec) => Math.hypot(p.x - q.x, p.y - q.y);
  let line: Vec[];
  const open = rings.filter((r) => !r.closed).sort((a, b) => b.pts.length - a.pts.length)[0];
  if (open) {
    line = open.pts.map(unit);
    if (dist(line[0], A) > dist(line[line.length - 1], A)) line.reverse();
  } else {
    // The biggest filled piece: walk its edge from the point nearest the top side's end to the one nearest the left
    // side's end, the way that stays away from the inner corner (1,1).
    const area = (r: Vec[]) => Math.abs(r.reduce((s2, p, i) => { const q = r[(i + 1) % r.length]; return s2 + p.x * q.y - q.x * p.y; }, 0));
    const poly = rings.map((r) => r.pts.map(unit)).sort((a, b) => area(b) - area(a))[0];
    const n = poly.length;
    let ia = 0, ib = 0;
    poly.forEach((p, i) => { if (dist(p, A) < dist(poly[ia], A)) ia = i; if (dist(p, B) < dist(poly[ib], B)) ib = i; });
    const walk = (step: number) => { const out: Vec[] = []; for (let i = ia; ; i = (i + step + n) % n) { out.push(poly[i]); if (i === ib || out.length > n) break; } return out; };
    const f = walk(1), b = walk(-1);
    const avg = (l: Vec[]) => l.reduce((s2, p) => s2 + dist(p, C), 0) / l.length;
    line = avg(f) >= avg(b) ? f : b;
  }
  if (line.length < 2) return null;
  // Pin the ends to the tile edges so the corner meets the sides exactly.
  const e0 = { x: A.x - line[0].x, y: A.y - line[0].y }, e1 = { x: B.x - line[line.length - 1].x, y: B.y - line[line.length - 1].y };
  line = line.map((p, i) => { const t = i / (line.length - 1); return { x: p.x + e0.x * (1 - t) + e1.x * t, y: p.y + e0.y * (1 - t) + e1.y * t }; });
  return simplify(line, 0.002).slice(0, 400).map((p) => [Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4]);
}
