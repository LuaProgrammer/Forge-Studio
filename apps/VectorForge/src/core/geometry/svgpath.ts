import type { Anchor, PathData, SubPath } from '../model/types';
import { anchor } from './path';

/** Full SVG path-data parser (M L H V C S Q T A Z, absolute & relative) → cubic anchors. */
export function parsePathData(d: string): PathData {
  const tokens = d.match(/[a-df-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const out: PathData = [];
  let i = 0, cmd = '';
  let cx = 0, cy = 0, sx = 0, sy = 0;
  let lastCtrl: { x: number; y: number } | null = null, lastQuad: { x: number; y: number } | null = null;
  let sub: SubPath | null = null;
  const isCmd = (t: string) => /^[a-z]$/i.test(t);
  const num = () => parseFloat(tokens[i++]);
  // Arc flags may be packed without separators ("a1 1 0 00 1 1"): read one char.
  const flag = () => {
    const t = tokens[i];
    if (t.length > 1 && (t[0] === '0' || t[0] === '1')) { tokens[i] = t.slice(1); return t[0] === '1' ? 1 : 0; }
    i++;
    return parseFloat(t) ? 1 : 0;
  };
  const cur = () => sub!.nodes[sub!.nodes.length - 1];
  const ensure = () => { if (!sub) { sub = { closed: false, nodes: [anchor(cx, cy)] }; out.push(sub); } };
  const lineTo = (x: number, y: number) => { ensure(); sub!.nodes.push(anchor(x, y)); cx = x; cy = y; };
  const cubicTo = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => {
    ensure();
    const p = cur(); p.ox = x1; p.oy = y1;
    sub!.nodes.push({ x, y, ix: x2, iy: y2, ox: x, oy: y });
    cx = x; cy = y;
  };

  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? cx : 0, oy = rel ? cy : 0;
    if (C !== 'Z' && i >= tokens.length) break;
    switch (C) {
      case 'M': {
        const x = num() + ox, y = num() + oy;
        sub = { closed: false, nodes: [anchor(x, y)] };
        out.push(sub);
        cx = sx = x; cy = sy = y;
        cmd = rel ? 'l' : 'L';
        lastCtrl = lastQuad = null;
        continue;
      }
      case 'L': lineTo(num() + ox, num() + oy); lastCtrl = lastQuad = null; break;
      case 'H': lineTo(num() + ox, cy); lastCtrl = lastQuad = null; break;
      case 'V': lineTo(cx, num() + oy); lastCtrl = lastQuad = null; break;
      case 'C': {
        const x1 = num() + ox, y1 = num() + oy, x2 = num() + ox, y2 = num() + oy, x = num() + ox, y = num() + oy;
        cubicTo(x1, y1, x2, y2, x, y); lastCtrl = { x: x2, y: y2 }; lastQuad = null; break;
      }
      case 'S': {
        const x1 = lastCtrl ? 2 * cx - lastCtrl.x : cx, y1 = lastCtrl ? 2 * cy - lastCtrl.y : cy;
        const x2 = num() + ox, y2 = num() + oy, x = num() + ox, y = num() + oy;
        cubicTo(x1, y1, x2, y2, x, y); lastCtrl = { x: x2, y: y2 }; lastQuad = null; break;
      }
      case 'Q': {
        const qx = num() + ox, qy = num() + oy, x = num() + ox, y = num() + oy;
        cubicTo(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
        lastQuad = { x: qx, y: qy }; lastCtrl = null; break;
      }
      case 'T': {
        const qx: number = lastQuad ? 2 * cx - lastQuad.x : cx, qy: number = lastQuad ? 2 * cy - lastQuad.y : cy;
        const x = num() + ox, y = num() + oy;
        cubicTo(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
        lastQuad = { x: qx, y: qy }; lastCtrl = null; break;
      }
      case 'A': {
        const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag(), x = num() + ox, y = num() + oy;
        const cs = arcToCubics(cx, cy, rx, ry, rot, large, sweep, x, y);
        for (const c of cs) cubicTo(c[0], c[1], c[2], c[3], c[4], c[5]);
        if (!cs.length) lineTo(x, y);
        cx = x; cy = y; lastCtrl = lastQuad = null; break;
      }
      case 'Z': {
        if (sub) {
          const s: SubPath = sub;
          const first = s.nodes[0], last = s.nodes[s.nodes.length - 1];
          if (s.nodes.length > 1 && Math.abs(first.x - last.x) < 1e-6 && Math.abs(first.y - last.y) < 1e-6) {
            first.ix = last.ix; first.iy = last.iy;
            s.nodes.pop();
          }
          s.closed = true;
        }
        cx = sx; cy = sy;
        sub = null;
        lastCtrl = lastQuad = null;
        // A following command without M starts a new subpath at the start point.
        if (i < tokens.length && !isCmd(tokens[i])) cmd = '';
        break;
      }
      default: i++;
    }
  }
  for (const s of out) markSmooth(s.nodes);
  return out.filter((s) => s.nodes.length > 0);
}

function markSmooth(nodes: Anchor[]) {
  for (const n of nodes) {
    const ax = n.ix - n.x, ay = n.iy - n.y, bx = n.ox - n.x, by = n.oy - n.y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    n.smooth = la > 1e-6 && lb > 1e-6 && Math.abs((ax * by - ay * bx) / (la * lb)) < 0.02 && ax * bx + ay * by < 0;
  }
}

/** SVG elliptical arc → cubic Bézier list ([c1x,c1y,c2x,c2y,x,y]). */
export function arcToCubics(x1: number, y1: number, rx: number, ry: number, angleDeg: number, large: number, sweep: number, x2: number, y2: number): number[][] {
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  const phi = (angleDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9);
  const delta = dt / segs;
  const k = (4 / 3) * Math.tan(delta / 4);
  const out: number[][] = [];
  let t = t1;
  const pt = (a: number) => {
    const ex = rx * Math.cos(a), ey = ry * Math.sin(a);
    return [cos * ex - sin * ey + cx, sin * ex + cos * ey + cy];
  };
  const der = (a: number) => {
    const ex = -rx * Math.sin(a), ey = ry * Math.cos(a);
    return [cos * ex - sin * ey, sin * ex + cos * ey];
  };
  for (let s = 0; s < segs; s++) {
    const a0 = t, a1 = t + delta;
    const p0 = pt(a0), p1 = pt(a1), d0 = der(a0), d1 = der(a1);
    out.push([p0[0] + k * d0[0], p0[1] + k * d0[1], p1[0] - k * d1[0], p1[1] - k * d1[1], s === segs - 1 ? x2 : p1[0], s === segs - 1 ? y2 : p1[1]]);
    t = a1;
  }
  return out;
}
