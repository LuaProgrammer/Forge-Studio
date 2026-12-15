// @vitest-environment happy-dom
// New tools and features: liquify brushes, path eraser, mesh gradients, the envelope warp, text along a path,
// Select Same, corner clicks, swatch matching and the keymap.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { MeshPaint, PathData, TextNode } from '@forge/drawing/model/types';
import { dabsAlong, liquifyPath, type LiquifyParams } from '../src/core/tools/liquify';
import { erasePath, subCubic } from '../src/core/tools/path-eraser';
import { addMeshLines, createMesh, invBilinear, locate, meshColorAt, moveMeshPoint, rasterMesh, removeMeshLines } from '@forge/drawing/paint/mesh';
import { flatGrid, patchInverse, patchPoint, styleGrid, warpPathData } from '../src/core/tools/envelope-warp';
import { textPathLayout } from '@forge/drawing/geometry/textpath';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { putOnPath, removeFromPath, textAndPath } from '../src/core/textonpath';
import { sameAs } from '../src/ui/selectsame';
import { CornerClicks, clickCorner, type Widget } from '../src/core/tools/corner-widgets';
import { paintMatches } from '../src/ui/swatch-lib';
import { INKSCAPE } from '../src/ui/keymap';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { anchor } from '@forge/drawing/geometry/path';

const line = (x0: number, y0: number, x1: number, y1: number): PathData => [{ closed: false, nodes: [anchor(x0, y0), anchor(x1, y1)] }];
const square = (s = 100): PathData => [{ closed: true, nodes: [anchor(0, 0), anchor(s, 0), anchor(s, s), anchor(0, s)] }];
const P = (kind: LiquifyParams['kind'], over: Partial<LiquifyParams> = {}): LiquifyParams => ({ kind, width: 40, height: 40, angle: 0, intensity: 0.5, detail: 2, simplify: 0, rate: 40, complexity: 1, horizontal: 0, vertical: 1, ...over });

describe('liquify brushes', () => {
  it('resample a stroke into evenly spaced dabs', () => {
    const { dabs } = dabsAlong([{ x: 0, y: 0 }, { x: 100, y: 0 }], 10);
    expect(dabs.length).toBe(10);
    expect(dabs[0].x).toBeCloseTo(10);
  });
  it('bloat pushes an outline out from the brush and adds detail; pucker pulls it in', () => {
    const d = square();
    const n0 = d[0].nodes.length;
    expect(liquifyPath(d, P('bloat'), [{ x: 50, y: 10 }], () => ({ x: 50, y: 10 }))).toBe(true);
    expect(d[0].nodes.length).toBeGreaterThan(n0);
    // The top edge near the brush moved up (away from the center below it).
    expect(Math.min(...d[0].nodes.filter((a) => Math.abs(a.x - 50) < 5).map((a) => a.y))).toBeLessThan(0);
    const e = square();
    liquifyPath(e, P('pucker'), [{ x: 50, y: 10 }], () => ({ x: 50, y: 10 }));
    expect(Math.min(...e[0].nodes.filter((a) => Math.abs(a.x - 50) < 5).map((a) => a.y))).toBeGreaterThan(0);
  });
  it('warp drags the outline along with the brush, and leaves far-away parts alone', () => {
    const d = square();
    liquifyPath(d, P('warp', { intensity: 1 }), [{ x: 50, y: 0 }, { x: 50, y: 8 }], (k) => (k ? { x: 50, y: 0 } : { x: 50, y: 0 }));
    expect(Math.max(...d[0].nodes.filter((a) => Math.abs(a.x - 50) < 6 && a.y < 50).map((a) => a.y))).toBeGreaterThan(0);
    expect(d[0].nodes.find((a) => a.x === 100 && a.y === 100)).toBeTruthy();
  });
  it('wrinkle is the same every time for the same stroke', () => {
    const a = square(), b = square();
    liquifyPath(a, P('wrinkle', { horizontal: 1 }), [{ x: 50, y: 0 }], () => ({ x: 50, y: 0 }), 0, 7);
    liquifyPath(b, P('wrinkle', { horizontal: 1 }), [{ x: 50, y: 0 }], () => ({ x: 50, y: 0 }), 0, 7);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('path eraser', () => {
  it('cuts the middle out of a line, leaving two exact pieces', () => {
    const out = erasePath(line(0, 0, 100, 0), [{ x: 50, y: -20 }, { x: 50, y: 20 }], 5)!;
    expect(out.length).toBe(2);
    expect(out[0].nodes[0].x).toBe(0);
    expect(out[0].nodes.at(-1)!.x).toBeLessThan(46);
    expect(out[1].nodes[0].x).toBeGreaterThan(54);
    expect(out[1].nodes.at(-1)!.x).toBe(100);
  });
  it('opens a closed path where it was erased (one piece left)', () => {
    const out = erasePath(square(), [{ x: 50, y: -10 }, { x: 50, y: 10 }], 4)!;
    expect(out.length).toBe(1);
    expect(out[0].closed).toBe(false);
    expect(out[0].nodes.length).toBeGreaterThanOrEqual(5);
  });
  it('leaves untouched paths alone', () => { expect(erasePath(line(0, 0, 100, 0), [{ x: 50, y: 50 }], 5)).toBeNull(); });
  it('splits cubics exactly', () => {
    const c = subCubic([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 0 }], 0.25, 0.75);
    expect(c[0].x).toBeGreaterThan(0); expect(c[3].x).toBeLessThan(100);
  });
});

describe('mesh gradients', () => {
  it('find points inside a patch with the inverse bilinear map', () => {
    const st = invBilinear({ x: 0.25, y: 0.5 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 })!;
    expect(st[0]).toBeCloseTo(0.25); expect(st[1]).toBeCloseTo(0.5);
    expect(invBilinear({ x: 2, y: 2 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 })).toBeNull();
  });
  it('a click adds a row and a column through that spot', () => {
    const m = createMesh(1, 1, '#ff0000');
    const r = addMeshLines(m, 0.3, 0.6)!;
    expect(r.mesh.rows).toBe(2); expect(r.mesh.cols).toBe(2);
    expect(r.mesh.pts[r.point][0]).toBeCloseTo(0.3); expect(r.mesh.pts[r.point][1]).toBeCloseTo(0.6);
    expect(locate(r.mesh, 0.1, 0.1)).toMatchObject({ r: 0, c: 0 });
    const back = removeMeshLines(r.mesh, r.point)!;
    expect(back.rows).toBe(1); expect(back.cols).toBe(1);
  });
  it('blends the point colors smoothly and keeps the outline points on the bounds', () => {
    const r = addMeshLines(createMesh(1, 1, '#000000'), 0.5, 0.5)!;
    const m: MeshPaint = r.mesh;
    m.colors[r.point] = '#ffffff';
    const mid = meshColorAt(m, 0.5, 0.5).color, edge = meshColorAt(m, 0.02, 0.02).color;
    expect(parseInt(mid.slice(1, 3), 16)).toBeGreaterThan(240);
    expect(parseInt(edge.slice(1, 3), 16)).toBeLessThan(40);
    moveMeshPoint(m, 1, 0.7, 0.4); // top edge point: only slides sideways
    expect(m.pts[1]).toEqual([0.7, 0]);
    const px = rasterMesh(m, 16, 16);
    expect(px[(8 * 16 + 8) * 4 + 3]).toBeGreaterThan(0);
  });
  it('exports as a pattern fill without crashing when there is no canvas', () => {
    const s = new Store();
    const n = createNode({ type: 'rect', w: 50, h: 50 });
    n.style = { ...n.style, fill: createMesh(1, 1, '#123456') };
    s.insert(n, s.insertionParent());
    expect(exportSVG(s)).toContain('fill=');
  });
});

describe('envelope warp', () => {
  const box = { x: 10, y: 20, w: 200, h: 100 };
  it('a flat grid maps the box onto itself', () => {
    const g = flatGrid(box);
    const p = patchPoint(g, 0.25, 0.6);
    expect(p.x).toBeCloseTo(60); expect(p.y).toBeCloseTo(80);
    const d = warpPathData(line(10, 20, 210, 120), box, g);
    const last = d[0].nodes[d[0].nodes.length - 1];
    expect(last.x).toBeCloseTo(210); expect(last.y).toBeCloseTo(120);
  });
  it('arc bends the middle up and keeps the corners', () => {
    const g = styleGrid(box, 'arc', 50);
    expect(patchPoint(g, 0, 0).y).toBeCloseTo(20); expect(patchPoint(g, 1, 1).y).toBeCloseTo(120);
    expect(patchPoint(g, 0.5, 0).y).toBeLessThan(20);
    // A straight line across the top becomes a curve that rises in the middle.
    const d = warpPathData(line(10, 20, 210, 20), box, g);
    expect(d[0].nodes.length).toBeGreaterThan(2);
    expect(Math.min(...d[0].nodes.map((a) => a.y))).toBeLessThan(20);
  });
  it('vertical styles bend sideways instead', () => {
    const g = styleGrid(box, 'arc', 50, true);
    expect(patchPoint(g, 0, 0.5).x).toBeLessThan(10);
    expect(patchPoint(g, 0.5, 0).y).toBeCloseTo(20);
  });
  it('finds the patch coordinates of a page point', () => {
    const g = styleGrid(box, 'bulge', 40), uv = { x: 0.3, y: 0.7 }, p = patchPoint(g, uv.x, uv.y);
    const q = patchInverse(g, box, p)!;
    expect(q.x).toBeCloseTo(0.3, 3); expect(q.y).toBeCloseTo(0.7, 3);
    expect(patchInverse(g, box, { x: -500, y: -500 })).toBeNull();
  });
  it('lives on as a path effect: the original outline stays, the geometry is warped', () => {
    const s = new Store();
    const r = createNode({ type: 'rect', w: 200, h: 100 });
    r.transform.x = 10; r.transform.y = 20;
    s.insert(r, s.insertionParent());
    // The grid in the rectangle's own coordinates, D taking them to u, v.
    const own = { x: 0, y: 0, w: 200, h: 100 };
    s.update(r.id, { effects: [{ id: 'e', kind: 'envelope', on: true, env: { D: [1 / 200, 0, 0, 1 / 100, 0, 0], grid: styleGrid(own, 'arc', 50) } }] } as never);
    const d = nodeGeometry(s, r.id)!;
    expect(Math.min(...d[0].nodes.map((a) => a.y))).toBeLessThan(0);
    expect((s.get(r.id) as { w: number }).w).toBe(200);
    // Turned off: the plain rectangle again.
    s.update(r.id, { effects: [{ id: 'e', kind: 'envelope', on: false, env: { D: [1 / 200, 0, 0, 1 / 100, 0, 0], grid: styleGrid(own, 'arc', 50) } }] } as never);
    expect(Math.min(...nodeGeometry(s, r.id)![0].nodes.map((a) => a.y))).toBeCloseTo(0);
  });
});

describe('text along a path', () => {
  function setup() {
    const s = new Store();
    const p = createNode({ type: 'path', d: line(0, 100, 400, 100) });
    s.insert(p, s.insertionParent());
    const t = createNode({ type: 'text', text: 'Hello path' });
    s.insert(t, s.insertionParent());
    return { s, p, t };
  }
  it('needs exactly one text and one path selected', () => {
    const { s, p, t } = setup();
    s.setSelection([t.id]); expect(textAndPath(s)).toBeNull();
    s.setSelection([t.id, p.id]); expect(textAndPath(s)).not.toBeNull();
  });
  it('lays the letters along the path, follows it, honours brackets and comes off again', () => {
    const { s, p, t } = setup();
    s.setSelection([p.id, t.id]);
    expect(putOnPath(s)).toBe(t.id);
    const tn = () => s.get<TextNode>(t.id)!;
    const lay = textPathLayout(s, tn())!;
    expect(lay.glyphs.length).toBe(10);
    // On a straight line the letters sit on it, left to right.
    const xs = lay.glyphs.map((g) => g.m[4]);
    expect(xs.every((x, i) => i === 0 || x > xs[i - 1])).toBe(true);
    expect(Math.abs(lay.glyphs[0].m[5] - 100)).toBeLessThan(1e-6);
    // Moving the path moves the text.
    s.update(p.id, { transform: { ...s.get(p.id)!.transform, y: 50 } });
    expect(textPathLayout(s, tn())!.glyphs[0].m[5]).toBeCloseTo(150);
    // Brackets too tight: letters overflow.
    s.update(t.id, { onPath: { ...tn().onPath!, end: 2 } } as never);
    expect(textPathLayout(s, tn())!.overflow).toBe(true);
    // Flip runs it the other way.
    s.update(t.id, { onPath: { ...tn().onPath!, end: 100, flip: true } } as never);
    const f = textPathLayout(s, tn())!.glyphs.map((g) => g.m[4]);
    expect(f[1]).toBeLessThan(f[0]);
    expect(exportSVG(s)).toContain('<textPath');
    s.setSelection([t.id]);
    expect(removeFromPath(s)).toBe(1);
    expect(tn().onPath).toBeUndefined();
  });
});

describe('Select Same', () => {
  it('matches fills, stroke styles and object types', () => {
    const a = createNode({ type: 'rect', w: 10, h: 10 }), b = createNode({ type: 'rect', w: 20, h: 20 }), c = createNode({ type: 'ellipse', w: 10, h: 10 });
    c.style = { ...c.style, fill: a.style.fill };
    expect(sameAs(b, a, ['fill', 'type'])).toBe(true);
    expect(sameAs(c, a, ['fill'])).toBe(true);
    expect(sameAs(c, a, ['fill', 'type'])).toBe(false);
    b.style = { ...b.style, strokeWidth: 9 };
    expect(sameAs(b, a, ['strokeStyle'])).toBe(false);
  });
  it('matches the whole style, corners, path effects, color tags and clone originals', () => {
    const a = createNode({ type: 'rect', w: 10, h: 10 }), b = createNode({ type: 'rect', w: 20, h: 20 });
    expect(sameAs(b, a, ['style'])).toBe(true);
    b.style = { ...b.style, fills: [{ paint: { type: 'solid', color: '#ff0000', alpha: 0.48 } }] };
    expect(sameAs(b, a, ['style'])).toBe(false);
    expect(sameAs(b, a, ['fill'])).toBe(true);
    (a as { radius: number[] }).radius = [4, 4, 4, 4]; (b as { radius: number[] }).radius = [4, 4, 4, 4];
    expect(sameAs(b, a, ['corners'])).toBe(true);
    (b as { radius: number[] }).radius = [4, 4, 4, 2];
    expect(sameAs(b, a, ['corners'])).toBe(false);
    a.effects = [{ id: 'e1', kind: 'bend', on: true, amount: 30 }];
    b.effects = [{ id: 'e2', kind: 'bend', on: true, amount: 30 }];
    expect(sameAs(b, a, ['effects'])).toBe(true);
    expect(sameAs(b, a, ['tag'])).toBe(false);
    a.tag = b.tag = '#ff0';
    expect(sameAs(b, a, ['tag'])).toBe(true);
    const k = createNode({ type: 'clone', ref: a.id } as never);
    expect(sameAs(k, a, ['original'])).toBe(true);
    expect(sameAs(b, a, ['original'])).toBe(false);
  });
});

describe('corner clicks', () => {
  const w = (i: number): Widget => ({ node: 'r', sub: -1, i, world: { x: 0, y: 0 }, corner: { x: 0, y: 0 }, bisWorld: { x: 1, y: 0 }, theta: 1, r: 0, maxR: 10, scale: 1 });
  it('a click picks, a second click on a picked corner lets go, Shift adds', () => {
    const picked = new Set<string>();
    clickCorner(picked, w(0), false); expect([...picked]).toEqual(['r|-1|0']);
    clickCorner(picked, w(1), true); expect(picked.size).toBe(2);
    clickCorner(picked, w(1), false); expect([...picked]).toEqual(['r|-1|0']);
    clickCorner(picked, w(0), false); expect(picked.size).toBe(0);
  });
  it('only two quick clicks on the same corner make a double-click', async () => {
    const ed = { doubleClickMs: 120 } as never;
    const c = new CornerClicks();
    expect(c.down(ed, w(0), { x: 0, y: 0 }, new Set())).toBeNull();
    expect(c.down(ed, w(0), { x: 1, y: 1 }, new Set())).toEqual([]);
    expect(c.down(ed, w(0), { x: 0, y: 0 }, new Set())).toBeNull();
    await new Promise((r) => setTimeout(r, 160));
    expect(c.down(ed, w(0), { x: 0, y: 0 }, new Set())).toBeNull(); // too slow
  });
});

describe('swatches and keys', () => {
  it('a swatch matches colors exactly and gradients by their stops', () => {
    expect(paintMatches({ type: 'solid', color: '#FF0000', alpha: 1 }, { type: 'solid', color: '#ff0000', alpha: 1 })).toBe(true);
    expect(paintMatches({ type: 'solid', color: '#ff0000', alpha: 0.5 }, { type: 'solid', color: '#ff0000', alpha: 1 })).toBe(false);
    const stops = [{ offset: 0, color: '#000000', alpha: 1 }, { offset: 1, color: '#ffffff', alpha: 1 }];
    expect(paintMatches({ type: 'linear', x1: 5, y1: 5, x2: 9, y2: 9, stops }, { type: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops })).toBe(true);
  });
  it('Ctrl+U ungroups by default', () => { expect(INKSCAPE['object.ungroup']).toContain('Ctrl+U'); });
});
