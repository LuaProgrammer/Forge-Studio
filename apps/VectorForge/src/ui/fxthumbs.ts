// Pictures of the path effects for the Add effect gallery: each effect run on a small sample path, drawn in the
// icons' two tones (the sample path soft, the result full), so the picture shows what the effect does.
import { defaultEffect, EFFECTS, runEffect, type EffectKind, type PathEffect } from '@forge/drawing/geometry/effects';
import { pathBounds, pathToSVG } from '@forge/drawing/geometry/path';
import type { Anchor, PathData } from '@forge/drawing/model/types';

const A = (x: number, y: number, ix = x, iy = y, ox = x, oy = y): Anchor => ({ x, y, ix, iy, ox, oy });
const WAVE: PathData = [{ closed: false, nodes: [A(8, 62, 8, 62, 30, 10), A(50, 50, 36, 80, 64, 20), A(92, 38, 70, 90, 92, 38)] }];
const ZIG: PathData = [{ closed: false, nodes: [A(6, 22), A(28, 70), A(50, 22), A(72, 70), A(94, 30)] }];
const BLOB: PathData = [{ closed: true, nodes: [A(18, 22, 4, 40, 40, 8), A(86, 28, 70, 10, 100, 46), A(80, 78, 96, 92, 50, 84), A(16, 72, 36, 88, 2, 58)] }];
const RECT: PathData = [{ closed: true, nodes: [A(14, 32), A(86, 32), A(86, 68), A(14, 68)] }];
const LINE: PathData = [{ closed: false, nodes: [A(8, 50, 8, 50, 36, 30), A(92, 50, 64, 70, 92, 50)] }];
const CIRCLE: PathData = (() => { const k = 0.5523 * 34, c = 50, r = 34; return [{ closed: true, nodes: [A(c, c - r, c - k, c - r, c + k, c - r), A(c + r, c, c + r, c - k, c + r, c + k), A(c, c + r, c + k, c + r, c - k, c + r), A(c - r, c, c - r, c + k, c - r, c - k)] }]; })();
/** Three drops for Metaball: two nearly touching, one a little way off. */
const DROPS: PathData = [[30, 42, 20], [68, 40, 15], [50, 74, 14]].map(([c, d, r]) => { const k = 0.5523 * r; return { closed: true, nodes: [A(c, d - r, c - k, d - r, c + k, d - r), A(c + r, d, c + r, d - k, c + r, d + k), A(c, d + r, c + k, d + r, c - k, d + r), A(c - r, d, c - r, d + k, c - r, d - k)] }; });
/** The object Pattern Along Path draws along the sample: a little leaf. */
const LEAF: PathData = [{ closed: true, nodes: [A(0, 5, 0, 5, 4, -2), A(16, 5, 12, -2, 12, 12), A(0, 5, 4, 12, 0, 5)] }];

/** Two wavy guides for Stitch Sub-Paths. */
const RAILS: PathData = [{ closed: false, nodes: [A(10, 22, 10, 22, 40, 8), A(90, 26, 60, 40, 90, 26)] }, { closed: false, nodes: [A(10, 78, 10, 78, 40, 92), A(90, 72, 60, 60, 90, 72)] }];
/** A small circle and a larger square for Interpolate Sub-Paths. */
const PAIR: PathData = [(() => { const c = 22, d = 30, r = 10, k = 0.5523 * r; return { closed: true, nodes: [A(c, d - r, c - k, d - r, c + k, d - r), A(c + r, d, c + r, d - k, c + r, d + k), A(c, d + r, c + k, d + r, c - k, d + r), A(c - r, d, c - r, d + k, c - r, d - k)] }; })(), { closed: true, nodes: [A(60, 54), A(90, 54), A(90, 84), A(60, 84)] }];
/** A petal above the centre for Rotate Copies. */
const PETAL: PathData = [{ closed: true, nodes: [A(50, 50, 50, 50, 38, 34), A(50, 14, 40, 22, 60, 22), A(50, 50, 62, 34, 50, 50)] }];
/** Half a vase for Mirror Symmetry. */
const HALF: PathData = [{ closed: true, nodes: [A(50, 12), A(30, 12, 30, 12, 30, 30), A(22, 52, 18, 38, 26, 66), A(38, 88, 30, 80, 38, 88), A(50, 88)] }];
/** A trefoil-like loop crossing itself, for Knot. */
const TREFOIL: PathData = [{ closed: true, nodes: Array.from({ length: 9 }, (_, i) => { const t = (i / 9) * Math.PI * 2, r = (a: number) => ({ x: 50 + 34 * (Math.sin(a) + 2 * Math.sin(2 * a)) / 3, y: 52 + 34 * (Math.cos(a) - 2 * Math.cos(2 * a)) / 3 }); const p = r(t), q = r(t + 0.01), dx = (q.x - p.x) * 21, dy = (q.y - p.y) * 21; return A(p.x, p.y, p.x - dx, p.y - dy, p.x + dx, p.y + dy); }) }];
const FLAT: PathData = [{ closed: false, nodes: [A(6, 62), A(94, 62)] }];
const TRI: PathData = [{ closed: false, nodes: [A(20, 74), A(50, 20), A(84, 66)] }];
const CORNER: PathData = [{ closed: false, nodes: [A(14, 30), A(14, 86), A(34, 86)] }];
const FIVE: PathData = [{ closed: false, nodes: [A(12, 50), A(36, 24), A(74, 28), A(90, 56), A(52, 78)] }];
const NOISY: PathData = [{ closed: false, nodes: Array.from({ length: 24 }, (_, i) => A(6 + i * 3.8, 50 + Math.sin(i * 0.5) * 22 + ((i * 7919) % 11 - 5) * 1.4)) }];
const GEAR: PathData = [{ closed: false, nodes: [A(30, 20), A(30, 40), A(30, 58), A(78, 58)] }];

/** The sample, the settings that show the effect off, and whether the result is a fill or a line. */
const SHOW: Record<Exclude<EffectKind, 'envelope' | 'perspective'>, { d: PathData; o: Partial<PathEffect>; fill: boolean }> = {
  powerstroke: { d: WAVE, o: { width: 14, points: [{ t: 0.12, w: 0.3 }, { t: 0.4, w: 1.6 }, { t: 0.7, w: 0.35 }, { t: 0.9, w: 1 }], capStart: 'zero', capEnd: 'round' }, fill: true },
  taper: { d: WAVE, o: { width: 12, start: 0.3, end: 0.3 }, fill: true },
  pattern: { d: WAVE, o: { repeat: true, scale: 1.2, spacing: 2 }, fill: true },
  bend: { d: RECT, o: { amount: 45 }, fill: true },
  roughen: { d: CIRCLE, o: { amp: 4, seg: 6, seed: 3 }, fill: false },
  dashed: { d: BLOB, o: { count: 3 }, fill: false },
  hatches: { d: BLOB, o: { spacing: 9, front: 3, back: 1, random: 20, turn: 0.6 }, fill: true },
  sketch: { d: CIRCLE, o: { strokes: 3, length: 60, offset: 2.5, tremble: 2, lines: 3, lineLength: 40 }, fill: false },
  drape: { d: ZIG, o: { slack: 25 }, fill: false },
  inkpool: { d: WAVE, o: { width: 10, thin: 0.25, pool: 2.4, reach: 40, spread: 4 }, fill: true },
  metaball: { d: DROPS, o: { blend: 9 }, fill: true },
  braid: { d: LINE, o: { braidWidth: 26, strand: 7, twist: 40 }, fill: true },
  stitch: { d: RAILS, o: { count: 9 }, fill: false },
  interpolate: { d: PAIR, o: { steps: 5 }, fill: false },
  rotatecopies: { d: PETAL, o: { copies: 6, rotAngle: 60, oy: 18 }, fill: true },
  mirror: { d: HALF, o: { axis: 'vertical', axisOffset: 14, fuse: true }, fill: true },
  knot: { d: TREFOIL, o: { gap: 16 }, fill: false },
  vonkoch: { d: FLAT, o: { generations: 3, preset: 'koch' }, fill: false },
  extrude: { d: RECT, o: { dx: 14, dy: -14 }, fill: false },
  bspline: { d: ZIG, o: {}, fill: false },
  interppoints: { d: ZIG, o: {}, fill: false },
  simplify: { d: NOISY, o: { threshold: 40 }, fill: false },
  ruler: { d: LINE, o: { markDistance: 6, major: 12, minor: 6, majorSteps: 5 }, fill: false },
  grid: { d: CORNER, o: { nx: 4, ny: 3 }, fill: false },
  handles: { d: WAVE, o: { nodeSize: 7 }, fill: false },
  bbox: { d: BLOB, o: {}, fill: false },
  gears: { d: GEAR, o: { teeth: 9, phi: 20 }, fill: true },
  circle3: { d: TRI, o: {}, fill: false },
  circleradius: { d: [{ closed: false, nodes: [A(50, 50), A(80, 34)] }], o: {}, fill: false },
  ellipse5: { d: FIVE, o: {}, fill: false },
  pts2ellipse: { d: TRI, o: { method: 'steiner' }, fill: false },
};
/** Made by VectorForge (not in Inkscape). */
const OWN = new Set<EffectKind>(['drape', 'inkpool', 'braid', 'metaball']);
export const EFFECT_GROUPS = ['Strokes', 'Shape', 'Copies', 'Fill & pattern', 'Construct'];
export const effectGroup = (k: EffectKind) =>
  (['powerstroke', 'taper', 'inkpool', 'dashed', 'sketch', 'knot'] as EffectKind[]).includes(k) ? 'Strokes'
    : (['bend', 'roughen', 'drape', 'metaball', 'envelope', 'perspective', 'bspline', 'interppoints', 'simplify', 'vonkoch'] as EffectKind[]).includes(k) ? 'Shape'
    : (['rotatecopies', 'mirror', 'interpolate', 'stitch', 'extrude'] as EffectKind[]).includes(k) ? 'Copies'
    : (['ruler', 'grid', 'handles', 'bbox', 'gears', 'circle3', 'circleradius', 'ellipse5', 'pts2ellipse'] as EffectKind[]).includes(k) ? 'Construct' : 'Fill & pattern';
export const ownEffect = (k: EffectKind) => OWN.has(k);

const cache = new Map<EffectKind, string>();
/** The picture of an effect as SVG markup (drawn in currentColor). */
export function effectThumb(kind: EffectKind): string {
  const hit = cache.get(kind);
  if (hit) return hit;
  const sh = SHOW[kind as Exclude<EffectKind, 'envelope' | 'perspective'>];
  if (!sh) return '';
  const e = { ...defaultEffect(kind, 'thumb', 2), ...sh.o } as PathEffect;
  const out = runEffect(sh.d, e, kind === 'pattern' ? LEAF : null);
  const b = pathBounds([...sh.d, ...out]) ?? { x: 0, y: 0, w: 100, h: 100 };
  const pad = 6, side = Math.max(b.w, b.h) + pad * 2, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const vb = `${(cx - side / 2).toFixed(2)} ${(cy - side / 2).toFixed(2)} ${side.toFixed(2)} ${side.toFixed(2)}`;
  const k = side / 100;
  const src = `<path d="${pathToSVG(sh.d)}" fill="none" stroke="currentColor" stroke-width="${(1.2 * k).toFixed(2)}" stroke-dasharray="${(3 * k).toFixed(2)} ${(2.5 * k).toFixed(2)}" opacity=".45"/>`;
  const res = sh.fill ? `<path d="${pathToSVG(out)}" fill="currentColor"/>` : `<path d="${pathToSVG(out)}" fill="none" stroke="currentColor" stroke-width="${(1.8 * k).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" aria-hidden="true">${src}${res}</svg>`;
  cache.set(kind, svg);
  return svg;
}

/** The addable effects as gallery items. */
export const effectNames = () => new Map(EFFECTS.map(([k, n, d]) => [k, { name: n, desc: d }]));
