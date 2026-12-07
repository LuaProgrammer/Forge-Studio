// Pictures of the path effects for the Add effect gallery: each effect run on a small sample path, drawn in the
// icons' two tones (the sample path soft, the result full), so the picture shows what the effect does.
import { defaultEffect, EFFECTS, runEffect, type EffectKind, type PathEffect } from '../core/geometry/effects';
import { pathBounds, pathToSVG } from '../core/geometry/path';
import type { Anchor, PathData } from '../core/model/types';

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
};
/** Made by VectorForge (not in Inkscape). */
const OWN = new Set<EffectKind>(['drape', 'inkpool', 'braid', 'metaball']);
export const EFFECT_GROUPS = ['Strokes', 'Shape', 'Fill & pattern'];
export const effectGroup = (k: EffectKind) =>
  (['powerstroke', 'taper', 'inkpool', 'dashed', 'sketch'] as EffectKind[]).includes(k) ? 'Strokes'
    : (['bend', 'roughen', 'drape', 'metaball', 'envelope', 'perspective'] as EffectKind[]).includes(k) ? 'Shape' : 'Fill & pattern';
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
