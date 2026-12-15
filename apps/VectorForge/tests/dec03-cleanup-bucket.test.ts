// Dec 3: Path › Clean Up Path (stray, stacked, spikes, straight-line nodes, slivers) and the Paint Bucket's exact
// regions (traced like the Shape Builder).
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { cleanPathData } from '../src/core/geometry/cleanup';
import { bucketRegion } from '../src/core/tools/ink-tools';
import { polygonArea } from '@forge/drawing/geometry/path';
import type { Anchor, PathData } from '@forge/drawing/model/types';

const A = (x: number, y: number, h: Partial<Anchor> = {}): Anchor => ({ x, y, ix: x, iy: y, ox: x, oy: y, ...h });

// The node list of the path Shape Builder left in the user's file (shapeBuilt_Path_excess_nodes.vforge).
const BUILT: PathData = [{ closed: true, nodes: [
  A(0, 123, { ix: 0, iy: 160.003078132761 }), A(0, 0), A(355, 2.842170943040401e-14, { ox: 384.0114336278484 }),
  A(421.6499123414767, 40.57425870654134, { ix: 409.1755673228348, iy: 16.47224915000797 }),
  A(421.6499123414767, 40.5742587065414, { ox: 426.11752940143367, oy: 49.20625893686207 }),
  A(429.7634953802858, 68.99999999999983, { ix: 428.9574599379415, iy: 58.81690889158642, ox: 385.83095340939406 }),
  A(290.00000015913076, 68.99999999999989, { ix: 334.6360764370371 }),
  A(290, 48.99999987432386, { ox: 289.9999999953293, oy: 46.15154132334959 }),
  A(289.5319871659783, 40.5742587065414, { ix: 289.8412059023355, iy: 43.34017111910225 }),
  A(289.5319871659782, 40.5742587065414, { ox: 289.8412059023354, oy: 43.34017111910225 }),
  A(290, 48.99999987432386, { ix: 289.9999999953293, iy: 46.15154132334959 }),
  A(289.99999920545645, 101.35709177801039), A(178.9999996822936, 101.35709177801039), A(178.9999996822936, 189.99999987432386),
  A(66.9999996822936, 190, { ox: 29.996921589635548, oy: 189.99999982829877 }),
] }];

describe('Clean Up Path', () => {
  it('fixes the Shape Builder path from the report: the stacked node and the spike go, the curves stay', () => {
    const r = cleanPathData(BUILT);
    expect(r.changed).toBe(true);
    expect(r.counts.duplicates).toBeGreaterThanOrEqual(2);
    expect(r.counts.spikes).toBeGreaterThanOrEqual(1);
    const pts = r.d[0].nodes.map((a) => [Math.round(a.x), Math.round(a.y)]);
    // No node left up in the spike, and no two nodes on one spot.
    expect(pts.some(([x, y]) => x >= 289 && x <= 291 && y < 60)).toBe(false);
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; expect(a[0] === b[0] && a[1] === b[1]).toBe(false); }
    // The curve into the stacked corner keeps its handle, the one out of it too.
    const corner = r.d[0].nodes.find((a) => Math.round(a.x) === 422)!;
    expect(corner.ix).toBeCloseTo(409.1755673228348);
    expect(corner.ox).toBeCloseTo(426.11752940143367);
    // 15 nodes: two stacked pairs, the spike's tip and the backtrack it leaves (290,49 between 290,69 and 290,101) go.
    expect(r.d[0].nodes.length).toBe(10);
  });

  it('removes stray single nodes and nodes on straight lines, keeps everything else', () => {
    const d: PathData = [
      { closed: true, nodes: [A(0, 0), A(50, 0), A(100, 0), A(100, 100), A(0, 100)] },
      { closed: false, nodes: [A(500, 500)] },
    ];
    const r = cleanPathData(d);
    expect(r.counts.stray).toBe(1);
    expect(r.counts.collinear).toBe(1);
    expect(r.d.length).toBe(1);
    expect(r.d[0].nodes.length).toBe(4);
    // Turned off, nothing changes.
    const off = cleanPathData(d, { stray: false, collinear: false });
    expect(off.changed).toBe(false);
    expect(off.d).toBe(d);
  });

  it('removes slivers below the area threshold', () => {
    const d: PathData = [
      { closed: true, nodes: [A(0, 0), A(100, 0), A(100, 100), A(0, 100)] },
      { closed: true, nodes: [A(200, 0), A(210, 0), A(210, 0.15), A(200, 0.15)] },
    ];
    const r = cleanPathData(d);
    expect(r.counts.slivers).toBe(1);
    expect(r.d.length).toBe(1);
    expect(cleanPathData(d, { slivers: false }).d.length).toBe(2);
  });

  it('leaves a clean curve alone (nodes on curves are never “on a straight line”)', () => {
    const d: PathData = [{ closed: true, nodes: [A(0, 50, { ix: 0, iy: 77, ox: 0, oy: 23 }), A(50, 0, { ix: 23, iy: 0, ox: 77, oy: 0 }), A(100, 50, { ix: 100, iy: 23, ox: 100, oy: 77 }), A(50, 100, { ix: 77, iy: 100, ox: 23, oy: 100 })] }];
    expect(cleanPathData(d).changed).toBe(false);
  });
});

describe('Paint Bucket regions', () => {
  const two = () => {
    const s = new Store(), layer = s.insertionParent();
    for (const x of [0, 50]) { const r = createNode({ type: 'rect', w: 100, h: 100 }); r.transform = { ...r.transform, x, y: 0 }; r.style.fill = { type: 'solid', color: '#ff0000', alpha: 1 }; s.insert(r, layer); }
    return s;
  };
  const area = (rings: { x: number; y: number }[][]) => Math.abs(rings.reduce((a, r) => a + polygonArea(r), 0));

  it('over the top object: the whole visible object (a duplicate of its shape)', () => {
    const r = bucketRegion(two(), { x: 75, y: 50 }, { gap: 0, outlines: true });
    expect(r).not.toBeNull();
    expect(area(r!.rings)).toBeCloseTo(100 * 100, 0);
  });
  it('over the object underneath: only its visible part', () => {
    const r = bucketRegion(two(), { x: 20, y: 50 }, { gap: 0, outlines: true });
    expect(area(r!.rings)).toBeCloseTo(50 * 100, 0);
    expect(r!.covering.length).toBe(1);
  });
  it('an area a ring encloses, and nothing in an open area', () => {
    const s = new Store(), layer = s.insertionParent();
    const ring = createNode({ type: 'path', d: [
      { closed: true, nodes: [A(0, 0), A(200, 0), A(200, 200), A(0, 200)] },
      { closed: true, nodes: [A(50, 50), A(50, 150), A(150, 150), A(150, 50)] },
    ] });
    ring.style.fill = { type: 'solid', color: '#000000', alpha: 1 };
    ring.style.fillRule = 'evenodd';
    s.insert(ring, layer);
    const hole = bucketRegion(s, { x: 100, y: 100 }, { gap: 0, outlines: true });
    expect(hole).not.toBeNull();
    expect(hole!.covering.length).toBe(0);
    expect(area(hole!.rings)).toBeCloseTo(100 * 100, 0);
    expect(bucketRegion(s, { x: 400, y: 400 }, { gap: 0, outlines: true })).toBeNull();
  });
});

describe('Shape presets (Dec 3)', () => {
  it('has no trapezoid, parallelogram or cloud any more; keeps the rest', async () => {
    const { BUILTIN_SHAPE_KINDS } = await import('@forge/drawing/geometry/shapes');
    expect(BUILTIN_SHAPE_KINDS).toEqual(expect.arrayContaining(['triangle', 'arrow', 'cross', 'ring', 'gear', 'bubble', 'heart', 'crescent']));
    for (const k of ['trapezoid', 'parallelogram', 'cloud']) expect(BUILTIN_SHAPE_KINDS).not.toContain(k);
  });
  it('the heart is the geometric one from the user’s file: round lobes, straight sides at 45° to a sharp point', async () => {
    const { shapeNode, shapeDef } = await import('@forge/drawing/geometry/shapes');
    const ar = shapeDef('heart')!.aspect!({ lobes: 100, notch: 45 });
    // The user's heart: 249.83 × 213.73.
    expect(ar).toBeCloseTo(249.83 / 213.73, 1);
    const d = shapeNode('heart', 249.83, 213.73, {}).d;
    const tip = d[0].nodes.find((a) => a.y > 213)!;
    expect(tip.x).toBeCloseTo(124.9, 0);
    // Straight sides: the tip's handles are retracted.
    expect(tip.ix).toBeCloseTo(tip.x); expect(tip.ox).toBeCloseTo(tip.x);
    // The notch near (124.9, 36.1).
    const notch = d[0].nodes.find((a) => Math.abs(a.x - 124.9) < 1 && a.y < 100)!;
    expect(notch.y).toBeCloseTo(36.1, -1);
  });
  it('the crescent is made of true circles at its natural proportions (the user’s: 234 × 341)', async () => {
    const { shapeDef } = await import('@forge/drawing/geometry/shapes');
    expect(shapeDef('crescent')!.aspect!({ thick: 38, cut: 100 })).toBeCloseTo(234.3 / 340.6, 1);
  });
  it('the user’s own shapes: registered, drawn into any box, removed', async () => {
    const { registerCustomShape, unregisterCustomShape, shapeKinds, shapeNode, liveShape } = await import('@forge/drawing/geometry/shapes');
    registerCustomShape({ id: 'abc', name: 'Blob', d: [{ closed: true, nodes: [A(10, 10), A(30, 10), A(30, 50)] }] });
    expect(shapeKinds()).toContain('custom:abc');
    const n = shapeNode('custom:abc', 200, 100, {});
    const xs = n.d[0].nodes.map((a) => a.x), ys = n.d[0].nodes.map((a) => a.y);
    expect(Math.min(...xs)).toBeCloseTo(0); expect(Math.max(...xs)).toBeCloseTo(200); expect(Math.max(...ys)).toBeCloseTo(100);
    expect(liveShape({ type: 'path', d: n.d, shape: n.shape })?.kind).toBe('custom:abc');
    unregisterCustomShape('abc');
    expect(shapeKinds()).not.toContain('custom:abc');
    expect(liveShape({ type: 'path', d: n.d, shape: n.shape })).toBeNull();
  });
});

describe('3D and Materials (Dec 3)', () => {
  it('inflate follows the outline exactly: its rim sits on the shape, its middle puffs out', async () => {
    const { buildSolidScene, defaultSolid3D } = await import('@forge/drawing/geometry/solid3d');
    const { shapeNode } = await import('@forge/drawing/geometry/shapes');
    const d = shapeNode('ring', 200, 200, { thick: 100 }).d;
    const p = { ...defaultSolid3D('inflate'), rotX: 0, rotY: 0, rotZ: 0 };
    const { faces } = buildSolidScene(d, p);
    const zs = faces.flatMap((f) => f.model.flat().map((v) => v[2]));
    // A disc of radius 100 at 50 %: a half sphere, its top 100 above the page.
    expect(Math.max(...zs)).toBeGreaterThan(85);
    expect(Math.max(...zs)).toBeLessThan(110);
    const rim = faces.flatMap((f) => f.model.flat()).filter((v) => Math.abs(v[2]) < 1e-6);
    expect(rim.length).toBeGreaterThan(20);
    for (const v of rim) expect(Math.hypot(v[0], v[1])).toBeCloseTo(100, -0.5);
  });
  it('renders a smooth raster picture, with a ground shadow when asked', async () => {
    const { buildSolidScene, defaultSolid3D } = await import('@forge/drawing/geometry/solid3d');
    const { renderSolid, defaultRender3D } = await import('@forge/drawing/geometry/render3d');
    const { shapeNode } = await import('@forge/drawing/geometry/shapes');
    const p = defaultSolid3D('extrude');
    const { faces, cam } = buildSolidScene(shapeNode('cross', 80, 80, {}).d, p);
    const plain = renderSolid(faces, cam!, [200, 50, 50], p, { ...defaultRender3D(), vector: false, quality: 'low' }, null)!;
    const traced = renderSolid(faces, cam!, [200, 50, 50], p, { ...defaultRender3D(), raytrace: true, vector: false, quality: 'low' }, { on: true, position: 'below', distance: 5, opacity: 0.5, softness: 0.2 })!;
    const covered = (o: typeof plain) => { let n = 0; for (let i = 3; i < o.pixels.length; i += 4) if (o.pixels[i] > 0) n++; return n; };
    expect(covered(plain)).toBeGreaterThan(1000);
    // The shadow adds see-through dark pixels around the solid.
    let shade = 0; for (let i = 0; i < traced.pixels.length; i += 4) if (traced.pixels[i + 3] > 0 && traced.pixels[i + 3] < 255 && traced.pixels[i] === 0) shade++;
    expect(shade).toBeGreaterThan(50);
  });
  it('exports a closed mesh as OBJ, STL and glTF', async () => {
    const { defaultSolid3D } = await import('@forge/drawing/geometry/solid3d');
    const { solidMesh, encodeMesh } = await import('../src/core/geometry/export3d');
    const { shapeNode } = await import('@forge/drawing/geometry/shapes');
    const m = solidMesh(shapeNode('cross', 80, 80, {}).d, defaultSolid3D('extrude'), [1, 0, 0]);
    expect(m.tris.length % 3).toBe(0);
    // A closed solid: every edge is shared by exactly two triangles.
    const edges = new Map<string, number>();
    for (let i = 0; i < m.tris.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const u = m.tris[i + a], v = m.tris[i + b], k = u < v ? `${u},${v}` : `${v},${u}`; edges.set(k, (edges.get(k) ?? 0) + 1); }
    const open = [...edges.values()].filter((n) => n !== 2).length;
    expect(open / edges.size).toBeLessThan(0.05);
    const stl = encodeMesh(m, 'stl', 'Cross');
    expect(stl.size).toBe(84 + (m.tris.length / 3) * 50);
    const obj = await encodeMesh(m, 'obj', 'Cross').text();
    expect(obj).toMatch(/^v /m); expect(obj).toMatch(/^f /m);
    const gltf = JSON.parse(await encodeMesh(m, 'gltf', 'Cross').text());
    expect(gltf.asset.version).toBe('2.0');
    expect(gltf.accessors[1].count).toBe(m.tris.length);
  });
});

describe('3D wireframes and Paint Bucket (Dec 3, second batch)', () => {
  it('wireframes are the shaping lines only (outlines, creases, contours), chained into long paths', async () => {
    const { wireLines } = await import('@forge/drawing/solid3d');
    const { defaultSolid3D, buildSolid } = await import('@forge/drawing/geometry/solid3d');
    const { shapeNode } = await import('@forge/drawing/geometry/shapes');
    const d = shapeNode('heart', 200, 180, {}).d;
    const src = { d, rule: 'nonzero' as const, fill: { type: 'solid' as const, color: '#ff0000', alpha: 1 }, stroke: { type: 'none' as const }, strokeWidth: 0, name: 'H', node: {} as never };
    const inflate = wireLines({ p: defaultSolid3D('inflate'), src });
    const faces = buildSolid(d, defaultSolid3D('inflate')).length;
    // A few long contour rings, not thousands of triangle edges.
    expect(inflate.length).toBeGreaterThan(5);
    expect(inflate.length).toBeLessThan(faces / 20);
    expect(inflate.filter((sp) => sp.closed).length).toBeGreaterThan(3);
    const box = wireLines({ p: defaultSolid3D('extrude'), src: { ...src, d: shapeNode('cross', 100, 100, {}).d } });
    expect(box.length).toBeGreaterThan(0);
    expect(box.reduce((a, sp) => a + sp.nodes.length, 0)).toBeLessThan(200);
  });
});
