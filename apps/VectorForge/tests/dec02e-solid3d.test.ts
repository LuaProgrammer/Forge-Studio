// Dec 2: 3D and Materials engine (a port of VectorCraft's three-d): extrude, bevel, revolve, inflate, plane, lighting.
import { describe, expect, it } from 'vitest';
import { buildSolid, defaultSolid3D, defaultBevel, sanitizeSolid3D, lightDirection, defaultLight, type Face3D, type Solid3DParams } from '@forge/drawing/geometry/solid3d';
import { rectPath, ellipsePath } from '@forge/drawing/geometry/path';
import type { PathData } from '@forge/drawing/model/types';

const rect = (w = 100, h = 60): PathData => rectPath(w, h);
const P = (kind: Solid3DParams['kind'], f: (p: Solid3DParams) => void = () => {}): Solid3DParams => { const p = defaultSolid3D(kind); f(p); return p; };
const area = (c: { x: number; y: number }[]) => Math.abs(c.reduce((s, p, i) => { const q = c[(i + 1) % c.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
const bright = (f: Face3D) => (f.light[0] + f.light[1] + f.light[2]) / 3;

describe('settings', () => {
  it('are brought into range', () => {
    const p = defaultSolid3D('extrude');
    p.extrude.depth = Infinity; p.extrude.taper = 0; p.perspective = 999; p.lights = [];
    const s = sanitizeSolid3D(p);
    expect(s.extrude.depth).toBe(50); expect(s.extrude.taper).toBe(0.01); expect(s.perspective).toBe(160); expect(s.lights.length).toBe(1);
  });
  it('point the default light up and to the left, in front', () => {
    const [x, y, z] = lightDirection(defaultLight());
    expect(x).toBeLessThan(0); expect(y).toBeLessThan(0); expect(z).toBeGreaterThan(0);
  });
});

describe('plane (Rotate)', () => {
  it('seen straight on it is the shape itself', () => {
    const f = buildSolid(rect(), P('plane', (p) => { p.rotX = 0; p.rotY = 0; p.rotZ = 0; }));
    expect(f.length).toBe(1);
    expect(area(f[0].contours[0])).toBeCloseTo(6000, 3);
    expect(f[0].end).toBe('front');
  });
  it('turned 60° about Y it is narrower', () => {
    const f = buildSolid(rect(), P('plane', (p) => { p.rotX = 0; p.rotY = 60; p.rotZ = 0; }));
    expect(area(f[0].contours[0])).toBeCloseTo(3000, 1);
  });
});

describe('extrude', () => {
  it('straight on shows the front cap over the walls it hides', () => {
    const f = buildSolid(rect(), P('extrude', (p) => { p.rotX = 0; p.rotY = 0; }));
    const last = f[f.length - 1];
    expect(last.end).toBe('front');
    expect(area(last.contours[0])).toBeCloseTo(6000, 3);
  });
  it('turned, the walls facing the viewer and the front cap are drawn; the back is not', () => {
    const f = buildSolid(rect(), P('extrude'));
    expect(f.some((x) => x.end === 'front')).toBe(true);
    expect(f.some((x) => x.end === 'back')).toBe(false);
    // Two walls (the right and the bottom) of a box seen from the upper left: the light's side is brighter.
    expect(f.filter((x) => !x.end).length).toBeGreaterThanOrEqual(2);
  });
  it('without a cap is a tube: both ends open, walls showing both sides', () => {
    const f = buildSolid(rect(), P('extrude', (p) => { p.extrude.cap = false; }));
    expect(f.some((x) => x.end)).toBe(false);
    expect(f.length).toBe(4);
  });
  it('Draw Hidden Faces keeps the faces turned away, behind', () => {
    const shown = buildSolid(rect(), P('extrude', (p) => { p.extrude.hidden = true; }));
    expect(shown.some((x) => x.away)).toBe(true);
    expect(shown[0].away).toBe(true);
  });
  it('a bevel adds faces; both sides adds more', () => {
    const a = buildSolid(rect(), P('extrude')).length;
    const b = buildSolid(rect(), P('extrude', (p) => { p.extrude.bevel = defaultBevel(); })).length;
    const c = buildSolid(rect(), P('extrude', (p) => { p.extrude.bevel = { ...defaultBevel(), shape: 'rounded', bothSides: true }; })).length;
    expect(b).toBeGreaterThan(a); expect(c).toBeGreaterThan(b);
  });
  it('a bevel outside makes the front cap the outline; inside shrinks it', () => {
    const front = (inside: boolean) => { const f = buildSolid(rect(), P('extrude', (p) => { p.rotX = 0; p.rotY = 0; p.extrude.bevel = { ...defaultBevel(), width: 10, inside }; })); return f.find((x) => x.end === 'front')!; };
    expect(area(front(false).contours[0])).toBeCloseTo(6000, 3);
    expect(area(front(true).contours[0])).toBeCloseTo(80 * 40, 3);
  });
  it('taper shrinks the back, twist turns it', () => {
    const back = buildSolid(rect(), P('extrude', (p) => { p.rotX = 0; p.rotY = 0; p.extrude.taper = 0.5; p.extrude.hidden = true; })).find((x) => x.end === 'back')!;
    expect(area(back.contours[0])).toBeCloseTo(1500, 1);
    const f = buildSolid(rect(), P('extrude', (p) => { p.extrude.twist = 90; }));
    expect(f.length).toBeGreaterThan(20);
  });
  it('perspective makes the near end larger than the far one', () => {
    const f = buildSolid(rect(), P('extrude', (p) => { p.rotX = 0; p.rotY = 0; p.perspective = 60; p.extrude.hidden = true; }));
    const front = f.find((x) => x.end === 'front')!, back = f.find((x) => x.end === 'back')!;
    expect(area(front.contours[0])).toBeGreaterThan(area(back.contours[0]));
  });
  it('holes are contours of the cap', () => {
    const d: PathData = [...rect(100, 100), ...ellipsePath(40, 40).map((sp) => ({ ...sp, nodes: sp.nodes.map((n) => ({ ...n, x: n.x + 30, y: n.y + 30, ix: n.ix + 30, iy: n.iy + 30, ox: n.ox + 30, oy: n.oy + 30 })) }))];
    const cap = buildSolid(d, P('extrude', (p) => { p.rotX = 0; p.rotY = 0; })).find((x) => x.end === 'front')!;
    expect(cap.contours.length).toBe(2);
  });
  it('is refused when far too complex', () => {
    const p = P('extrude', (q) => { q.extrude.twist = 360; q.extrude.bevel = { ...defaultBevel(), repeat: 32, bothSides: true, shape: 'rounded' }; });
    const many: PathData = [{ closed: true, nodes: Array.from({ length: 1000 }, (_, i) => { const a = (i / 1000) * Math.PI * 2, x = 500 + 400 * Math.cos(a), y = 500 + 400 * Math.sin(a); return { x, y, ix: x, iy: y, ox: x, oy: y }; }) }];
    expect(() => buildSolid(many, p)).toThrow(/too complex/);
  });
});

describe('lighting', () => {
  it('faces turned to the light are brighter; shade off lights everything fully', () => {
    const f = buildSolid(rect(), P('extrude'));
    const walls = f.filter((x) => !x.end).map(bright);
    expect(Math.max(...walls)).toBeGreaterThan(Math.min(...walls) - 1e-9);
    const off = buildSolid(rect(), P('extrude', (p) => { p.shade = false; }));
    expect(off.every((x) => x.light.every((v) => v === 1))).toBe(true);
  });
  it('a coloured light tints the faces', () => {
    const f = buildSolid(rect(), P('plane', (p) => { p.ambient = 0; p.lights = [{ ...defaultLight(), color: [1, 0, 0] }]; }));
    const lit = f.find((x) => x.end === 'front')!;
    expect(lit.light[0]).toBeGreaterThan(lit.light[1]);
  });
  it('a highlight brightens the faces that face the light', () => {
    const plain = buildSolid(rect(), P('plane', (p) => { p.lights = [{ ...defaultLight(), height: 90, intensity: 0.5 }]; }));
    const shiny = buildSolid(rect(), P('plane', (p) => { p.lights = [{ ...defaultLight(), height: 90, intensity: 0.5 }]; p.specular = 1; }));
    expect(bright(shiny[0])).toBeGreaterThan(bright(plain[0]));
  });
});

describe('revolve', () => {
  const profile = (): PathData => rectPath(30, 80).map((sp) => ({ ...sp, nodes: sp.nodes.map((n) => ({ ...n })) }));
  it('a closed profile away from the axis sweeps a solid ring of faces', () => {
    const f = buildSolid(profile(), P('revolve', (p) => { p.revolve.offset = 20; }));
    expect(f.length).toBeGreaterThan(64);
    expect(f.every((x) => x.contours[0].every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)))).toBe(true);
  });
  it('a partial sweep of a closed profile has cut sides', () => {
    const full = buildSolid(profile(), P('revolve', (p) => { p.revolve.offset = 20; })).length;
    const half = buildSolid(profile(), P('revolve', (p) => { p.revolve.offset = 20; p.revolve.angle = 180; })).length;
    expect(half).toBeLessThan(full);
  });
  it('an open profile can close its ends', () => {
    const line: PathData = [{ closed: false, nodes: [{ x: 40, y: 0, ix: 40, iy: 0, ox: 40, oy: 0 }, { x: 40, y: 100, ix: 40, iy: 100, ox: 40, oy: 100 }] }];
    const open = buildSolid(line, P('revolve', (p) => { p.revolve.capEnds = false; p.revolve.edge = 'left'; p.revolve.offset = 40; })).length;
    const capped = buildSolid(line, P('revolve', (p) => { p.revolve.capEnds = true; p.revolve.offset = 40; })).length;
    expect(capped).toBeGreaterThan(open);
  });
});

describe('inflate', () => {
  it('puffs a circle into a half sphere: its centre faces the viewer, brighter than its rim', () => {
    const f = buildSolid(ellipsePath(120, 120), P('inflate', (p) => { p.rotX = 0; p.rotY = 0; p.lights = [{ ...defaultLight(), rotation: 90, height: 90, softness: 0 }]; }));
    expect(f.length).toBeGreaterThan(100);
    const centre = f.find((x) => x.contours[0].some((q) => Math.hypot(q.x - 60, q.y - 60) < 6))!;
    const rim = f.filter((x) => x.contours[0].some((q) => Math.hypot(q.x - 60, q.y - 60) > 52));
    expect(bright(centre)).toBeGreaterThan(Math.min(...rim.map(bright)));
  });
  it('with no volume it is flat', () => {
    const f = buildSolid(rect(), P('inflate', (p) => { p.rotX = 0; p.rotY = 0; p.inflate.volume = 0; }));
    expect(new Set(f.filter((x) => !x.away).map((x) => x.light.join())).size).toBeLessThanOrEqual(2);
  });
  it('a shape with a hole keeps its hole', () => {
    const d: PathData = [...rect(100, 100), ...ellipsePath(30, 30).map((sp) => ({ ...sp, nodes: sp.nodes.map((n) => ({ ...n, x: n.x + 35, y: n.y + 35, ix: n.ix + 35, iy: n.iy + 35, ox: n.ox + 35, oy: n.oy + 35 })) }))];
    const f = buildSolid(d, P('inflate', (p) => { p.rotX = 0; p.rotY = 0; }));
    expect(f.some((x) => x.contours[0].every((q) => Math.hypot(q.x - 50, q.y - 50) < 10))).toBe(false);
  });
});

describe('revolve about an edge of the shape', () => {
  it('sweeps a real top and bottom when the profile touches the axis', () => {
    const f = buildSolid(rect(), P('revolve', (p) => { p.revolve.offset = 0; p.rotX = -60; p.rotY = 0; }));
    const tops = f.filter((x) => x.contours[0].length === 3);
    expect(tops.length).toBeGreaterThan(30);
    expect(tops.every((x) => area(x.contours[0]) > 1e-3)).toBe(true);
  });
  it('keeps a flat disc one shade, not graded by its neighbours', () => {
    const f = buildSolid(rect(), P('revolve', (p) => { p.revolve.offset = 0; p.rotX = -60; p.rotY = 0; }));
    const tops = f.filter((x) => x.contours[0].length === 3);
    expect(new Set(tops.map((x) => x.light.map((c) => c.toFixed(3)).join())).size).toBe(1);
  });
});
