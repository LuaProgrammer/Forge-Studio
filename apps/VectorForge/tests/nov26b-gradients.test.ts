// Gradient kinds (core/paint/gradx.ts), switching between them, and Inkscape's spiral recipe.
import { describe, expect, it } from 'vitest';
import { GRADIENT_KINDS, sampler, toKind, type LinearPaint } from '@forge/drawing/paint/gradx';
import { colorAtPoint, convertGradient } from '@forge/drawing/paint/gradconvert';
import { liveSpiral, pathSig, spiralNode, spiralPoint } from '@forge/drawing/geometry/spiral';

const BW: LinearPaint = { type: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops: [{ offset: 0, color: '#000000', alpha: 1 }, { offset: 1, color: '#ffffff', alpha: 1 }] };
const box = { x: 0, y: 0, w: 100, h: 100 };
const at = (p: LinearPaint, x: number, y: number) => Math.round(sampler(p)(x, y, 0, 0)[0]);

describe('gradient kinds', () => {
  it('offers every kind asked for', () => {
    expect(GRADIENT_KINDS.map((k) => k.id)).toEqual(['linear', 'radial', 'conic', 'reflected', 'diamond', 'mesh', 'freeform', 'aurora', 'diffusion', 'repeating', 'stacked', 'hardstop', 'duotone', 'grainy']);
  });
  it('line kinds', () => {
    expect(at(BW, 50, 0)).toBeGreaterThan(120);
    // Reflected: the same either side of the start.
    expect(at({ ...BW, kind: 'reflected' }, -40, 0)).toBe(at({ ...BW, kind: 'reflected' }, 40, 0));
    // Repeating: one period per line length.
    expect(at({ ...BW, kind: 'repeating' }, 125, 0)).toBe(at({ ...BW, kind: 'repeating' }, 25, 0));
    // Hard stops: bands, nothing in between.
    const hard: LinearPaint = { ...BW, kind: 'hardstop', stops: [{ offset: 0, color: '#000000', alpha: 1 }, { offset: 0.5, color: '#ff0000', alpha: 1 }, { offset: 1, color: '#ffffff', alpha: 1 }] };
    expect(at(hard, 20, 0)).toBe(0); expect(at(hard, 40, 0)).toBe(255); expect(at(hard, 90, 0)).toBe(255);
    expect(Math.round(sampler(hard)(40, 0, 0, 0)[1])).toBe(0); expect(Math.round(sampler(hard)(90, 0, 0, 0)[1])).toBe(255);
    // Conic: a quarter turn around is a quarter of the way.
    const conic: LinearPaint = { ...BW, kind: 'conic' };
    expect(Math.abs(at(conic, 0, 50) - 64)).toBeLessThan(3);
    // Diamond: |u| + |v|, so the corner across at half the length is half way.
    expect(Math.abs(at({ ...BW, kind: 'diamond' }, 0, 50) - 128)).toBeLessThan(3);
    // Duotone with full sharpness is a hard edge at the middle.
    const duo: LinearPaint = { ...BW, kind: 'duotone', mid: 0.5, sharp: 1 };
    expect(at(duo, 45, 0)).toBe(0); expect(at(duo, 55, 0)).toBe(255);
  });
  it('point kinds', () => {
    const ff = toKind(BW, 'freeform', box);
    expect(ff.pts!.length).toBeGreaterThanOrEqual(3);
    const q = ff.pts![0];
    const c = sampler(ff)(q.x, q.y, 0, 0);
    expect(Math.round(c[0])).toBe(parseInt(q.color.slice(1, 3), 16)); // exact on its point
    const au = toKind(BW, 'aurora', box);
    expect(au.pts!.length).toBe(3);
    expect(sampler(au)(50, 40, 0, 0)[1]).toBeGreaterThan(sampler(au)(50, 98, 0, 0)[1]);
    const di = toKind(BW, 'diffusion', box);
    expect(di.pts!.every((p) => (p.r ?? 0) > 0)).toBe(true);
  });
  it('stacked and grainy', () => {
    const st = toKind(BW, 'stacked', box);
    expect(st.layers!.length).toBe(1);
    // The white layer lifts the top.
    expect(at(st, 0, 1)).toBeGreaterThan(at({ ...BW }, 0, 1));
    const gr = toKind(BW, 'grainy', box), f = sampler(gr);
    const vals = new Set(Array.from({ length: 20 }, (_, i) => Math.round(f(50, 0, i, 0)[0])));
    expect(vals.size).toBeGreaterThan(3);
  });
  it('converts to mesh and radial keeping the colors', () => {
    const m = convertGradient(BW, 'mesh', box);
    expect(m.type).toBe('mesh');
    if (m.type === 'mesh') { expect(m.colors[0]).toBe('#000000'); expect(m.colors[2]).toBe('#ffffff'); }
    const r = convertGradient(m, 'radial', box);
    expect(r.type).toBe('radial');
    const back = convertGradient(toKind(BW, 'freeform', box), 'linear', box);
    expect(back.type === 'linear' && !back.pts).toBe(true);
    expect(colorAtPoint(BW, 100, 0, box).color).toBe('#ffffff');
  });
});

describe('Inkscape spiral', () => {
  it('runs from t0 to the outer end and stays live until edited', () => {
    const p = { cx: 0, cy: 0, rad: 100, arg: 0, revo: 3, exp: 1, t0: 0.1 };
    const n = spiralNode(p);
    const nodes = n.d[0].nodes, last = nodes[nodes.length - 1], first = nodes[0];
    expect(Math.hypot(last.x, last.y)).toBeCloseTo(100, 4);
    expect(Math.hypot(first.x, first.y)).toBeCloseTo(10, 4);
    const o = spiralPoint(p, 1);
    expect(o.x).toBeCloseTo(100, 6);
    const node = { type: 'path', d: n.d, spiral: n.spiral };
    expect(liveSpiral(node)).not.toBeNull();
    const edited = JSON.parse(JSON.stringify(n.d)); edited[0].nodes[3].x += 5;
    expect(liveSpiral({ ...node, d: edited })).toBeNull();
    expect(pathSig(n.d)).toBe(n.spiral.sig);
  });
});
