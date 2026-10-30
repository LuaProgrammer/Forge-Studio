// Procedural brushes (like Substance's procedural alphas): brush shapes drawn from a few settings instead of an
// image file, so they can be changed any time with the orange gear.
//
//   Shapes          circle, square, polygon, star, ring, cross
//   Noise / grunge  clouds, grunge, speckles, spray, cells
//   Scratches/lines scratches, brushed lines, cracks
//   Stamps          height profiles (rivet, bolt, screw, dent, plate, panel seam, vent, hole) painted into Height,
//                   which the app turns into normal detail: raised or sunk
//
// A procedural brush is stored as a URL "proc:<json>": the texture loader draws it from that, so paths, presets and
// saved projects that keep the brush keep working without any image file.
import type { BrushAlpha } from '../core/state';

export type ProcKind = 'shape' | 'noise' | 'scratch' | 'stamp';
export interface ProcBrush { kind: ProcKind; type: string; p: Record<string, number>; seed: number }
export interface ProcCtl { k: string; label: string; min: number; max: number; step?: number; fmt?: (v: number) => string; title?: string }
export interface ProcDef { kind: ProcKind; type: string; name: string; p: Record<string, number>; ctls: ProcCtl[]; seeded?: boolean; help: string }

const pct = (v: number) => Math.round(v * 100) + '%';
const C = {
  size: { k: 'size', label: 'Size', min: 0.1, max: 1, fmt: pct, title: 'How much of the brush square the shape fills' },
  soft: { k: 'soft', label: 'Softness', min: 0, max: 1, fmt: pct, title: 'How gradually the edge fades out' },
  aspect: { k: 'aspect', label: 'Aspect', min: 0.1, max: 1, fmt: pct, title: 'Squash it into an oval / rectangle' },
  round: { k: 'round', label: 'Roundness', min: 0, max: 1, fmt: pct, title: 'Rounds the corners' },
  hollow: { k: 'hollow', label: 'Outline', min: 0, max: 0.5, step: 0.005, fmt: (v: number) => (v ? pct(v) : 'Filled'), title: 'Only the outline, this thick (0 is filled)' },
  scale: { k: 'scale', label: 'Scale', min: 1, max: 24, step: 0.1, fmt: (v: number) => v.toFixed(1), title: 'Size of the pattern (bigger is finer)' },
  contrast: { k: 'contrast', label: 'Contrast', min: 0.2, max: 4, step: 0.05, fmt: (v: number) => v.toFixed(2) },
  thresh: { k: 'thresh', label: 'Coverage', min: 0, max: 1, fmt: pct, title: 'How much of the brush is covered' },
  falloff: { k: 'falloff', label: 'Round edge', min: 0, max: 1, fmt: pct, title: 'Fades the pattern out towards a round edge so stamps blend into each other' },
  count: { k: 'count', label: 'Count', min: 1, max: 200, step: 1, fmt: (v: number) => String(Math.round(v)) },
  bevel: { k: 'bevel', label: 'Bevel', min: 0.01, max: 0.6, fmt: pct, title: 'Width of the sloped edge' },
} satisfies Record<string, ProcCtl>;

export const PROC_DEFS: ProcDef[] = [
  // ---------------- shapes
  { kind: 'shape', type: 'circle', name: 'Circle', p: { size: 0.9, soft: 0.1, aspect: 1, hollow: 0 }, ctls: [C.size, C.soft, C.aspect, C.hollow], help: 'A disc or oval.' },
  { kind: 'shape', type: 'square', name: 'Square', p: { size: 0.85, soft: 0.05, aspect: 1, round: 0.1, hollow: 0 }, ctls: [C.size, C.soft, C.aspect, C.round, C.hollow], help: 'A square or rectangle, optionally with round corners.' },
  { kind: 'shape', type: 'polygon', name: 'Polygon', p: { size: 0.9, soft: 0.05, sides: 6, round: 0, hollow: 0 }, ctls: [C.size, C.soft, { k: 'sides', label: 'Sides', min: 3, max: 12, step: 1, fmt: (v) => String(Math.round(v)) }, C.round, C.hollow], help: 'Triangle, hexagon or any number of sides.' },
  { kind: 'shape', type: 'star', name: 'Star', p: { size: 0.95, soft: 0.04, points: 5, inner: 0.45, hollow: 0 }, ctls: [C.size, C.soft, { k: 'points', label: 'Points', min: 3, max: 16, step: 1, fmt: (v) => String(Math.round(v)) }, { k: 'inner', label: 'Inner radius', min: 0.1, max: 0.95, fmt: pct }, C.hollow], help: 'A star with any number of points.' },
  { kind: 'shape', type: 'ring', name: 'Ring', p: { size: 0.9, soft: 0.06, width: 0.25 }, ctls: [C.size, C.soft, { k: 'width', label: 'Thickness', min: 0.02, max: 0.9, fmt: pct }], help: 'A ring (washer).' },
  { kind: 'shape', type: 'cross', name: 'Cross', p: { size: 0.9, soft: 0.05, width: 0.28, round: 0 }, ctls: [C.size, C.soft, { k: 'width', label: 'Bar width', min: 0.05, max: 0.9, fmt: pct }, C.round], help: 'A plus sign.' },
  // ---------------- noise / grunge
  { kind: 'noise', type: 'clouds', name: 'Clouds', p: { scale: 4, contrast: 1, detail: 5, falloff: 0.6 }, ctls: [C.scale, C.contrast, { k: 'detail', label: 'Detail', min: 1, max: 8, step: 1, fmt: (v) => String(Math.round(v)) }, C.falloff], seeded: true, help: 'Soft cloudy noise: dirt, discoloration, breaking up a flat colour.' },
  { kind: 'noise', type: 'grunge', name: 'Grunge', p: { scale: 6, thresh: 0.45, contrast: 2.2, falloff: 0.55 }, ctls: [C.scale, C.thresh, C.contrast, C.falloff], seeded: true, help: 'Blotchy, hard-edged grime: stains, worn paint.' },
  { kind: 'noise', type: 'speckles', name: 'Speckles', p: { count: 60, dot: 0.035, vary: 0.7, falloff: 0.3 }, ctls: [C.count, { k: 'dot', label: 'Dot size', min: 0.005, max: 0.15, step: 0.001, fmt: pct }, { k: 'vary', label: 'Size variation', min: 0, max: 1, fmt: pct }, C.falloff], seeded: true, help: 'Scattered dots: rust spots, paint flecks, pores.' },
  { kind: 'noise', type: 'spray', name: 'Spray', p: { count: 160, dot: 0.012, spread: 0.6, falloff: 0 }, ctls: [C.count, { k: 'dot', label: 'Dot size', min: 0.003, max: 0.06, step: 0.001, fmt: pct }, { k: 'spread', label: 'Spread', min: 0.1, max: 1, fmt: pct, title: 'Small keeps the dots near the middle, like a spray can' }, C.falloff], seeded: true, help: 'Fine dots thick in the middle: spray paint and overspray.' },
  { kind: 'noise', type: 'cells', name: 'Cells', p: { scale: 6, edge: 0.12, contrast: 1, falloff: 0.5 }, ctls: [C.scale, { k: 'edge', label: 'Crack width', min: 0, max: 0.5, fmt: pct, title: 'Lines between the cells (0: smooth cells)' }, C.contrast, C.falloff], seeded: true, help: 'Cell pattern: dried mud, scales, cracked paint.' },
  // ---------------- scratches / lines
  { kind: 'scratch', type: 'scratches', name: 'Scratches', p: { count: 18, length: 0.7, width: 0.012, spread: 25, wave: 0.15, falloff: 0.4 }, ctls: [C.count, { k: 'length', label: 'Length', min: 0.05, max: 1.4, fmt: pct }, { k: 'width', label: 'Thickness', min: 0.002, max: 0.06, step: 0.001, fmt: pct }, { k: 'spread', label: 'Angle spread', min: 0, max: 180, step: 1, fmt: (v) => Math.round(v) + '°' }, { k: 'wave', label: 'Waviness', min: 0, max: 1, fmt: pct }, C.falloff], seeded: true, help: 'Thin tapered scratches: wear on metal and plastic.' },
  { kind: 'scratch', type: 'lines', name: 'Brushed lines', p: { count: 40, width: 0.008, jitter: 0.6, length: 1, falloff: 0.5 }, ctls: [C.count, { k: 'width', label: 'Thickness', min: 0.002, max: 0.05, step: 0.001, fmt: pct }, { k: 'jitter', label: 'Variation', min: 0, max: 1, fmt: pct }, { k: 'length', label: 'Length', min: 0.1, max: 1.4, fmt: pct }, C.falloff], seeded: true, help: 'Parallel streaks: brushed metal, wood grain, rain streaks.' },
  { kind: 'scratch', type: 'cracks', name: 'Cracks', p: { count: 4, width: 0.01, branch: 0.5, wiggle: 0.5, falloff: 0.3 }, ctls: [{ k: 'count', label: 'Cracks', min: 1, max: 12, step: 1, fmt: (v) => String(Math.round(v)) }, { k: 'width', label: 'Thickness', min: 0.002, max: 0.05, step: 0.001, fmt: pct }, { k: 'branch', label: 'Branching', min: 0, max: 1, fmt: pct }, { k: 'wiggle', label: 'Wiggle', min: 0, max: 1, fmt: pct }, C.falloff], seeded: true, help: 'Branching cracks from the middle: broken concrete, paint and glass.' },
  // ---------------- stamps (height)
  { kind: 'stamp', type: 'rivet', name: 'Rivet', p: { size: 0.85, profile: 0.6, rim: 0 }, ctls: [C.size, { k: 'profile', label: 'Dome', min: 0.1, max: 1, fmt: pct, title: 'Low is a flat button, high a tall dome' }, { k: 'rim', label: 'Washer', min: 0, max: 0.5, fmt: pct, title: 'A flat ring around it' }], help: 'A round dome head.' },
  { kind: 'stamp', type: 'bolt', name: 'Bolt', p: { size: 0.9, bevel: 0.18, washer: 0.25 }, ctls: [C.size, C.bevel, { k: 'washer', label: 'Washer', min: 0, max: 0.5, fmt: pct }], help: 'A hexagon bolt head with bevelled edges.' },
  { kind: 'stamp', type: 'screw', name: 'Screw', p: { size: 0.85, profile: 0.35, slot: 0.14, cross: 1 }, ctls: [C.size, { k: 'profile', label: 'Dome', min: 0.05, max: 1, fmt: pct }, { k: 'slot', label: 'Slot width', min: 0.04, max: 0.4, fmt: pct }, { k: 'cross', label: 'Cross head', min: 0, max: 1, step: 1, fmt: (v) => (v ? 'Yes' : 'No') }], help: 'A screw head with a slot or cross.' },
  { kind: 'stamp', type: 'dent', name: 'Dent', p: { size: 0.95, profile: 0.5 }, ctls: [C.size, { k: 'profile', label: 'Sharpness', min: 0.05, max: 1, fmt: pct }], help: 'A smooth bump; with Sunk, a dent or hammer mark.' },
  { kind: 'stamp', type: 'plate', name: 'Plate', p: { size: 0.85, aspect: 1, bevel: 0.12, round: 0.15 }, ctls: [C.size, C.aspect, C.bevel, C.round], help: 'A flat panel with bevelled edges.' },
  { kind: 'stamp', type: 'seam', name: 'Panel seam', p: { size: 0.85, aspect: 1, round: 0.2, width: 0.04 }, ctls: [C.size, C.aspect, C.round, { k: 'width', label: 'Groove width', min: 0.01, max: 0.2, step: 0.005, fmt: pct }], help: 'The outline groove around a panel or hatch (use Sunk).' },
  { kind: 'stamp', type: 'vent', name: 'Vent', p: { size: 0.9, slots: 5, gap: 0.45, bevel: 0.3 }, ctls: [C.size, { k: 'slots', label: 'Slots', min: 1, max: 12, step: 1, fmt: (v) => String(Math.round(v)) }, { k: 'gap', label: 'Gap', min: 0.1, max: 0.8, fmt: pct }, C.bevel], help: 'A grille of rounded slots (use Sunk).' },
  { kind: 'stamp', type: 'hole', name: 'Hole', p: { size: 0.8, bevel: 0.08 }, ctls: [C.size, C.bevel], help: 'A round hole with a sloped edge (use Sunk).' },
];
export const procDef = (type: string) => PROC_DEFS.find((d) => d.type === type) || null;
export const PROC_GROUPS: { kind: ProcKind; label: string }[] = [
  { kind: 'shape', label: 'Shapes' }, { kind: 'noise', label: 'Noise and grunge' }, { kind: 'scratch', label: 'Scratches and lines' }, { kind: 'stamp', label: 'Stamps (height)' },
];

export function newProc(type: string): ProcBrush {
  const d = procDef(type)!; return { kind: d.kind, type, p: { ...d.p }, seed: 1 + Math.floor(Math.random() * 9999) };
}
export const procUrl = (pb: ProcBrush) => 'proc:' + encodeURIComponent(JSON.stringify({ k: pb.kind, t: pb.type, p: pb.p, s: pb.seed }));
export function procFromUrl(url: string): ProcBrush | null {
  if (!url.startsWith('proc:')) return null;
  try { const o = JSON.parse(decodeURIComponent(url.slice(5))); const d = procDef(o.t); if (!d) return null; return { kind: d.kind, type: o.t, p: { ...d.p, ...o.p }, seed: o.s || 1 }; } catch { return null; }
}
export function procAlpha(pb: ProcBrush): BrushAlpha {
  const d = procDef(pb.type)!; const url = procUrl(pb);
  return { id: 'proc:' + pb.type, name: d.name, url, tex: null, useAlphaChannel: false, proc: pb } as BrushAlpha;
}

// ---------------------------------------------------------------- drawing
function rng(seed: number) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function hash2(x: number, y: number, s: number) { let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
const sstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a || 1e-6))); return t * t * (3 - 2 * t); };
function vnoise(x: number, y: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi; const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, y: number, s: number, oct: number) { let sum = 0, amp = 0.5, n = 0; for (let i = 0; i < oct; i++) { sum += amp * vnoise(x, y, s + i * 31); n += amp; x *= 2.03; y *= 2.03; amp *= 0.5; } return sum / n; }

/** Signed distance (negative inside) of the basic shapes, in [-1, 1] brush space. */
function sdBox(x: number, y: number, bx: number, by: number, r: number) { const qx = Math.abs(x) - bx + r, qy = Math.abs(y) - by + r; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; }
/** Regular polygon with circumradius R, a corner pointing up; `rnd` (0..1) blends it towards a circle. */
function sdPoly(x: number, y: number, R: number, n: number, rnd = 0) {
  const an = Math.PI / n; const a = Math.atan2(x, y); const r = Math.hypot(x, y);
  const k = ((a % (2 * an)) + 2 * an) % (2 * an) - an;
  const d = r * Math.cos(k) - R * Math.cos(an);
  return rnd ? d + (r - R * (1 - (1 - Math.cos(an)) * 0.5) - d) * rnd : d;
}
/** Star with n points (one pointing up), outer radius R and inner radius R * inner: straight edges, sharp points. */
function sdStar(x: number, y: number, R: number, n: number, inner: number) {
  const an = Math.PI / n; const a = Math.atan2(x, y); const r = Math.hypot(x, y);
  let t = ((a % (2 * an)) + 2 * an) % (2 * an); t = Math.min(t, 2 * an - t); // angle from the nearest point
  const qx = r * Math.cos(t), qy = r * Math.sin(t);
  const ax = R, ay = 0, bx = R * inner * Math.cos(an), by = R * inner * Math.sin(an);
  const ex = bx - ax, ey = by - ay; return -(ex * (qy - ay) - ey * (qx - ax)) / Math.hypot(ex, ey);
}
const cover = (d: number, soft: number, px: number) => 1 - sstep(-soft - px, px, d);
const outline = (d: number, w: number, soft: number, px: number) => (w > 0 ? cover(Math.abs(d + w / 2) - w / 2, soft, px) : cover(d, soft, px));

/** Draw a procedural brush into an N×N grayscale image (0..1, white paints). */
export function renderProcValues(pb: ProcBrush, N = 256): Float32Array {
  const out = new Float32Array(N * N); const p = pb.p; const px = 2 / N; const R = rng(pb.seed);
  const at = (f: (x: number, y: number) => number) => { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) out[j * N + i] = f(((i + 0.5) / N) * 2 - 1, 1 - ((j + 0.5) / N) * 2); };
  const fall = (x: number, y: number) => { const f = p.falloff ?? 0; if (!f) return 1; const r = Math.hypot(x, y); return 1 - sstep(1 - f, 1, r); };
  switch (pb.type) {
    case 'circle': { const a = Math.max(0.1, p.aspect); at((x, y) => outline((Math.hypot(x, y / a) - p.size) * a, p.hollow, p.soft * p.size * 0.5, px)); break; }
    case 'square': at((x, y) => outline(sdBox(x, y, p.size, p.size * p.aspect, p.round * p.size * p.aspect), p.hollow, p.soft * p.size * 0.5, px)); break;
    case 'polygon': { const n = Math.round(p.sides); at((x, y) => outline(sdPoly(x, y, p.size, n, p.round), p.hollow, p.soft * p.size * 0.5, px)); break; }
    case 'star': { const n = Math.round(p.points); at((x, y) => outline(sdStar(x, y, p.size, n, p.inner), p.hollow, p.soft * p.size * 0.4, px)); break; }
    case 'ring': at((x, y) => { const r = Math.hypot(x, y); const w = p.width * p.size; return cover(Math.abs(r - (p.size - w / 2)) - w / 2, p.soft * w, px); }); break;
    case 'cross': at((x, y) => { const w = p.width * p.size, r = p.round * w * 0.5; return cover(Math.min(sdBox(x, y, p.size, w, r), sdBox(x, y, w, p.size, r)), p.soft * p.size * 0.4, px); }); break;
    case 'clouds': { const oct = Math.round(p.detail); at((x, y) => { const v = fbm((x + 3) * p.scale * 0.5, (y + 7) * p.scale * 0.5, pb.seed, oct); return Math.max(0, Math.min(1, (v - 0.5) * p.contrast * 2 + 0.5)) * fall(x, y); }); break; }
    case 'grunge': { const t = 0.72 - p.thresh * 0.44, w = 0.12 / p.contrast; at((x, y) => { const v = fbm((x + 5) * p.scale * 0.5, (y + 1) * p.scale * 0.5, pb.seed, 6) + (fbm(x * p.scale * 2, y * p.scale * 2, pb.seed + 9, 3) - 0.5) * 0.25; return sstep(t - w, t + w, v) * fall(x, y); }); break; }
    case 'speckles': case 'spray': {
      const n = Math.round(p.count); const dots: number[] = [];
      for (let k = 0; k < n; k++) {
        let x: number, y: number;
        if (pb.type === 'spray') { const a = R() * Math.PI * 2, r = Math.pow(R(), 1.6) * p.spread * 0.95; x = Math.cos(a) * r; y = Math.sin(a) * r; }
        else { const a = R() * Math.PI * 2, r = Math.sqrt(R()) * 0.92; x = Math.cos(a) * r; y = Math.sin(a) * r; }
        const rad = p.dot * 2 * (1 - (p.vary ?? 0) * R()); dots.push(x, y, Math.max(px, rad), 0.6 + 0.4 * R());
      }
      // each dot only touches the pixels around it
      for (let k = 0; k < dots.length; k += 4) {
        const cx = dots[k], cy = dots[k + 1], rad = dots[k + 2], a = dots[k + 3]; const ext = rad + 2 * px;
        const i0 = Math.max(0, Math.floor(((cx - ext + 1) / 2) * N)), i1 = Math.min(N - 1, Math.ceil(((cx + ext + 1) / 2) * N));
        const j0 = Math.max(0, Math.floor(((1 - (cy + ext)) / 2) * N)), j1 = Math.min(N - 1, Math.ceil(((1 - (cy - ext)) / 2) * N));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const x = ((i + 0.5) / N) * 2 - 1, y = 1 - ((j + 0.5) / N) * 2; const d = Math.hypot(x - cx, y - cy) - rad;
          if (d < px) { const v = cover(d, rad * 0.35, px) * a * fall(x, y); if (v > out[j * N + i]) out[j * N + i] = v; }
        }
      }
      break;
    }
    case 'cells': at((x, y) => {
      const X = (x + 2) * p.scale * 0.5, Y = (y + 2) * p.scale * 0.5; const xi = Math.floor(X), yi = Math.floor(Y);
      let d1 = 9, d2 = 9, id = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const cx = xi + a + hash2(xi + a, yi + b, pb.seed), cy = yi + b + hash2(xi + a, yi + b, pb.seed + 7); const d = Math.hypot(X - cx, Y - cy); if (d < d1) { d2 = d1; d1 = d; id = hash2(xi + a, yi + b, pb.seed + 3); } else if (d < d2) d2 = d; }
      const e = p.edge > 0 ? sstep(0, p.edge, d2 - d1) : 1; const v = Math.max(0, Math.min(1, ((0.35 + 0.65 * id) - 0.5) * p.contrast + 0.5));
      return v * e * fall(x, y);
    }); break;
    case 'scratches': case 'lines': case 'cracks': return strokesToValues(pb, N);
    // ---------------- stamps: height profiles (1 = highest)
    case 'rivet': {
      // the head shrinks to leave room for the washer ring around it
      const hs = p.size / (1 + p.rim);
      at((x, y) => { const rr = Math.hypot(x, y); const r = rr / hs; const dome = r < 1 ? Math.pow(Math.max(0, 1 - r * r), 0.25 + p.profile) * cover(rr - hs, 0, px) : 0; const rim = p.rim > 0 ? 0.18 * cover(rr - p.size, 0, px) : 0; return Math.max(dome, rim); });
      break;
    }
    case 'bolt': at((x, y) => {
      const s = p.size * (1 - p.washer * 0.6); const d = sdPoly(x, y, s, 6); const head = d < 0 ? 0.3 + 0.7 * Math.min(1, -d / (p.bevel * s + 1e-4)) : 0;
      const wash = p.washer > 0 ? 0.25 * cover(Math.hypot(x, y) - p.size, 0, px) : 0;
      return Math.max(head, wash);
    }); break;
    case 'screw': at((x, y) => {
      const r = Math.hypot(x, y) / p.size; if (r >= 1) return 0; const dome = Math.pow(1 - r * r, 0.2 + p.profile);
      const w = p.slot * p.size * 0.5; const inSlot = Math.abs(y) < w && r < 0.82 || (p.cross >= 0.5 && Math.abs(x) < w && r < 0.82);
      return inSlot ? dome * 0.15 : dome;
    }); break;
    case 'dent': at((x, y) => { const r = Math.hypot(x, y) / p.size; const k = 1.5 + p.profile * 6; return Math.exp(-r * r * k) * (1 - sstep(0.85, 1, r)); }); break;
    case 'plate': at((x, y) => { const d = sdBox(x, y, p.size, p.size * p.aspect, p.round * p.size * p.aspect); return d < 0 ? Math.min(1, -d / (p.bevel * p.size * Math.min(1, p.aspect) + 1e-4)) : 0; }); break;
    case 'seam': at((x, y) => { const d = sdBox(x, y, p.size, p.size * p.aspect, p.round * p.size * p.aspect); const w = p.width * p.size; const t = Math.abs(d) / (w + 1e-4); return t < 1 ? Math.pow(1 - t * t, 0.6) : 0; }); break;
    case 'vent': {
      const n = Math.round(p.slots); const span = 2 * p.size; const pitch = span / n; const hw = pitch * (1 - p.gap) * 0.5;
      at((x, y) => {
        if (Math.abs(x) > p.size || Math.abs(y) > p.size) return 0;
        const k = Math.floor((y + p.size) / pitch); const cy = -p.size + (k + 0.5) * pitch; if (k < 0 || k >= n) return 0;
        const d = sdBox(x, y - cy, p.size * 0.9, hw, hw); return d < 0 ? Math.min(1, -d / (p.bevel * hw + 1e-4)) : 0;
      });
      break;
    }
    case 'hole': at((x, y) => { const r = Math.hypot(x, y) / p.size; return r < 1 ? Math.min(1, (1 - r) / (p.bevel + 1e-4)) : 0; }); break;
  }
  return out;
}

/** Scratches, brushed lines and cracks: drawn as tapered strokes on a canvas. */
function strokesToValues(pb: ProcBrush, N: number): Float32Array {
  const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, N, N); g.lineCap = 'round'; const p = pb.p; const R = rng(pb.seed);
  const S = (v: number) => (v * 0.5 + 0.5) * N; // brush space to pixels
  const line = (pts: [number, number][], w: number, a: number) => {
    // taper: draw segments thinner towards both ends
    for (let i = 1; i < pts.length; i++) {
      const t = i / pts.length; const k = Math.sin(Math.PI * t);
      g.strokeStyle = `rgba(255,255,255,${a})`; g.lineWidth = Math.max(0.6, w * N * 0.5 * (0.25 + 0.75 * k));
      g.beginPath(); g.moveTo(S(pts[i - 1][0]), S(-pts[i - 1][1])); g.lineTo(S(pts[i][0]), S(-pts[i][1])); g.stroke();
    }
  };
  if (pb.type === 'scratches') {
    const n = Math.round(p.count);
    for (let k = 0; k < n; k++) {
      const ang = ((R() - 0.5) * p.spread * Math.PI) / 180; const L = p.length * (0.4 + 0.6 * R());
      const cx = (R() * 2 - 1) * 0.7, cy = (R() * 2 - 1) * 0.7; const dx = Math.cos(ang), dy = Math.sin(ang);
      const pts: [number, number][] = []; const seg = 24; const ph = R() * 6.28, fr = 2 + R() * 4;
      for (let i = 0; i <= seg; i++) { const t = i / seg - 0.5; const off = Math.sin(t * fr + ph) * p.wave * 0.08; pts.push([cx + dx * t * L - dy * off, cy + dy * t * L + dx * off]); }
      line(pts, p.width * (0.5 + R()), 0.55 + 0.45 * R());
    }
  } else if (pb.type === 'lines') {
    const n = Math.round(p.count);
    for (let k = 0; k < n; k++) {
      const y = (R() * 2 - 1) * 0.95; const L = p.length * (1 - p.jitter * 0.6 * R()); const x0 = (R() * 2 - 1) * (1.0 - L * 0.5) * p.jitter;
      line([[x0 - L, y], [x0 - L / 2, y], [x0, y], [x0 + L / 2, y], [x0 + L, y]], p.width * (1 - p.jitter * 0.6 * R()), 0.35 + 0.65 * (1 - p.jitter * R()));
    }
  } else {
    const walk = (x: number, y: number, ang: number, len: number, w: number, depth: number) => {
      const pts: [number, number][] = [[x, y]]; const steps = Math.max(4, Math.round(len * 40));
      for (let i = 0; i < steps; i++) {
        ang += (R() - 0.5) * p.wiggle * 1.4; x += Math.cos(ang) * (len / steps); y += Math.sin(ang) * (len / steps); pts.push([x, y]);
        if (depth < 3 && R() < p.branch * 0.06) walk(x, y, ang + (R() < 0.5 ? -1 : 1) * (0.5 + R() * 0.7), len * (0.3 + R() * 0.4), w * 0.6, depth + 1);
      }
      line(pts, w, 1);
    };
    const n = Math.round(p.count); for (let k = 0; k < n; k++) walk((R() - 0.5) * 0.2, (R() - 0.5) * 0.2, (k / n) * Math.PI * 2 + R() * 0.8, 0.6 + R() * 0.35, p.width, 0);
  }
  const d = g.getImageData(0, 0, N, N).data; const out = new Float32Array(N * N); const f = p.falloff ?? 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = ((i + 0.5) / N) * 2 - 1, y = 1 - ((j + 0.5) / N) * 2; const fa = f ? 1 - sstep(1 - f, 1, Math.hypot(x, y)) : 1;
    out[j * N + i] = (d[(j * N + i) * 4] / 255) * fa;
  }
  return out;
}

/** The brush as a grayscale picture (white paints). */
export function renderProcCanvas(pb: ProcBrush, N = 256): HTMLCanvasElement {
  const v = renderProcValues(pb, N); const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d')!; const img = g.createImageData(N, N);
  for (let i = 0; i < N * N; i++) { const b = Math.round(Math.max(0, Math.min(1, v[i])) * 255); img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0); return c;
}
export function procBlob(url: string, N = 512): Promise<Blob | null> {
  const pb = procFromUrl(url); if (!pb) return Promise.resolve(null);
  return new Promise((res) => renderProcCanvas(pb, N).toBlob((b) => res(b), 'image/png'));
}
/** A small picture for the UI (img src) of a procedural URL; other URLs pass through. */
const thumbCache = new Map<string, string>();
export function displayUrl(url: string, N = 96): string {
  if (!url.startsWith('proc:')) return url;
  let u = thumbCache.get(url + '@' + N);
  if (!u) { const pb = procFromUrl(url); u = pb ? renderProcCanvas(pb, N).toDataURL() : ''; thumbCache.set(url + '@' + N, u); if (thumbCache.size > 300) thumbCache.delete(thumbCache.keys().next().value!); }
  return u;
}
