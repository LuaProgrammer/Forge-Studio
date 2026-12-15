// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { flattenPath, polygonArea } from '@forge/drawing/geometry/path';
import { nodeGeometry, worldBounds } from '@forge/drawing/geometry/compute';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { dynamicOffset, fillBetweenPaths, linkedOffset, maskRings, traceImage, TRACE_DEFAULTS } from '../src/core/extensions';
import { createBoolean, releaseClip, setClip } from '@forge/drawing/commands';
import { evalMath } from '@forge/controls/mathfield';
import type { PathData } from '@forge/drawing/model/types';

const area = (d: PathData) => flattenPath(d, 0.05).reduce((a, r) => a + polygonArea(r.pts), 0);
const signedAbs = (d: PathData) => Math.abs(area(d));

function storeWithRect(x = 0, y = 0, w = 100, h = 100) {
  const s = new Store();
  const r = createNode({ type: 'rect', w, h });
  r.transform = { ...r.transform, x, y };
  s.insert(r, s.insertionParent());
  return { s, r };
}

describe('math in number fields', () => {
  it('evaluates expressions with units and precedence', () => {
    expect(evalMath('100/4')).toBe(25);
    expect(evalMath('(50+10)*2')).toBe(120);
    expect(evalMath('2^3+1')).toBe(9);
    expect(evalMath('-3 * -2')).toBe(6);
    expect(evalMath('12px + 3')).toBe(15);
    expect(evalMath('45deg')).toBe(45);
    expect(evalMath('1,5*2')).toBe(3);
    expect(evalMath('2+')).toBeNull();
    expect(evalMath('alert(1)')).toBeNull();
  });
});

describe('Inkscape booleans give one path right away', () => {
  it('union of two rects is a path with the union area', () => {
    const { s } = storeWithRect(0, 0, 100, 100);
    const b = createNode({ type: 'rect', w: 100, h: 100 });
    b.transform = { ...b.transform, x: 50, y: 0 };
    s.insert(b, s.insertionParent());
    s.setSelection(Object.values(s.doc.nodes).filter((n) => n.type === 'rect').map((n) => n.id));
    createBoolean(s, 'union');
    const n = s.get(s.selection[0])!;
    expect(n.type).toBe('path');
    expect(signedAbs(nodeGeometry(s, n.id)!)).toBeCloseTo(15000, -1);
  });
});

describe('offsets', () => {
  it('dynamic offset grows the outline by the distance', () => {
    const { s, r } = storeWithRect();
    s.setSelection([r.id]);
    dynamicOffset(s, 10);
    const n = s.get(r.id)!;
    expect(n.type).toBe('offset');
    const b = worldBounds(s, r.id)!;
    expect(Math.abs(b.w - 120)).toBeLessThan(2.5);
    expect(signedAbs(nodeGeometry(s, r.id)!)).toBeGreaterThan(14000);
  });
  it('linked offset follows its source', () => {
    const { s, r } = storeWithRect();
    s.setSelection([r.id]);
    linkedOffset(s, 5);
    const off = s.selection[0];
    expect(worldBounds(s, off)!.x).toBeCloseTo(-5, 0);
    s.update(r.id, { transform: { x: 200 } });
    expect(worldBounds(s, off)!.x).toBeCloseTo(195, 0);
    s.update(r.id, { w: 300 } as never);
    expect(worldBounds(s, off)!.w).toBeCloseTo(310, 0);
  });
});

describe('fill between paths', () => {
  it('joins two lines into a filled quad', () => {
    const s = new Store();
    const mk = (y: number) => { const p = createNode({ type: 'path', d: [{ closed: false, nodes: [{ x: 0, y, ix: 0, iy: y, ox: 0, oy: y }, { x: 100, y, ix: 100, iy: y, ox: 100, oy: y }] }] }); s.insert(p, s.insertionParent()); return p.id; };
    s.setSelection([mk(0), mk(50)]);
    fillBetweenPaths(s);
    const n = s.get(s.selection[0])!;
    expect(signedAbs(nodeGeometry(s, n.id)!)).toBeCloseTo(5000, -2);
  });
});

describe('clip and mask', () => {
  it('a clip group is bounded by its clip object and can be released', () => {
    const { s, r } = storeWithRect(0, 0, 200, 200);
    const c = createNode({ type: 'ellipse', w: 50, h: 50 });
    c.transform = { ...c.transform, x: 10, y: 10 };
    s.insert(c, s.insertionParent());
    s.setSelection([r.id, c.id]);
    setClip(s, 'clip');
    const g = s.get(s.selection[0])!;
    expect(g.type).toBe('group');
    const b = worldBounds(s, g.id)!;
    expect(b.w).toBeCloseTo(50, 0);
    releaseClip(s, 'clip');
    expect(s.get(g.id)).toBeUndefined();
    expect(s.selection.length).toBe(2);
  });
});

describe('trace bitmap', () => {
  it('outlines a square with a hole as two rings', () => {
    const w = 10, h = 10, m = new Uint8Array(w * h);
    for (let y = 1; y < 9; y++) for (let x = 1; x < 9; x++) m[y * w + x] = x >= 4 && x < 6 && y >= 4 && y < 6 ? 0 : 1;
    const rings = maskRings(m, w, h);
    expect(rings.length).toBe(2);
  });
  it('traces a dark disc on white in brightness mode', () => {
    const w = 64, h = 64, px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, inside = Math.hypot(x - 32, y - 32) < 20; px[i] = px[i + 1] = px[i + 2] = inside ? 0 : 255; px[i + 3] = 255; }
    const layers = traceImage(px, w, h, { ...TRACE_DEFAULTS });
    expect(layers.length).toBe(1);
    expect(layers[0].d.length).toBe(1);
    expect(signedAbs(layers[0].d)).toBeCloseTo(Math.PI * 400, -2);
  });
  it('multiple color scans give one layer per color', () => {
    const w = 40, h = 20, px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; const c = x < 13 ? [255, 255, 255] : x < 26 ? [255, 0, 0] : [0, 0, 255]; px.set([...c, 255], i); }
    const layers = traceImage(px, w, h, { ...TRACE_DEFAULTS, mode: 'colors', scans: 3, stack: false, removeBackground: true });
    expect(layers.length).toBe(2);
  });
});

describe('CMYK', () => {
  it('keeps exact CMYK through SVG export and import', async () => {
    const { svgToDocument } = await import('../src/io/svg-import');
    const doc = svgToDocument('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#00a0e9 icc-color(cmyk, 0.75, 0.1, 0, 0.05)"/></svg>', 't');
    const r = Object.values(doc.nodes).find((n) => n.type === 'rect')!;
    expect(r.style.fill).toMatchObject({ type: 'solid', color: '#00a0e9', cmyk: [75, 10, 0, 5] });
  });
});
