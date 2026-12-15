// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { svgToDocument } from '../src/io/svg-import';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { createBoolean, bakeSelection, group, ungroup, cloneSubtree } from '@forge/drawing/commands';
import { createNode } from '@forge/drawing/model/factory';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { buildMotionPayload } from '../src/io/motion-bridge';

const INKSCAPE = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:xlink="http://www.w3.org/1999/xlink" width="210mm" height="100mm" viewBox="0 0 210 100">
  <sodipodi:namedview pagecolor="#ffffff"/>
  <defs>
    <linearGradient id="stops"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff" stop-opacity="0.5"/></linearGradient>
    <linearGradient id="g1" xlink:href="#stops" x1="0" y1="0" x2="50" y2="0" gradientUnits="userSpaceOnUse"/>
    <filter id="blur"><feGaussianBlur stdDeviation="2"/></filter>
    <rect id="tpl" width="5" height="5" fill="green"/>
  </defs>
  <g inkscape:groupmode="layer" inkscape:label="Background" id="layer1">
    <rect x="10" y="10" width="50" height="30" rx="4" style="fill:url(#g1);stroke:#000;stroke-width:2"/>
    <circle cx="100" cy="50" r="20" fill="#ff8800" opacity="0.5" filter="url(#blur)"/>
  </g>
  <g inkscape:groupmode="layer" inkscape:label="Icons" id="layer2" style="display:none" sodipodi:insensitive="true">
    <g id="grp" transform="translate(5,5) rotate(15)">
      <path d="M0 0 L20 0 L10 15 Z" fill-rule="evenodd" fill="currentColor" color="#123456"/>
      <polygon points="30,0 40,0 35,8"/>
      <use xlink:href="#tpl" x="50" y="0"/>
    </g>
    <text x="10" y="80" font-size="12" style="font-family:Arial;fill:#222"><tspan sodipodi:role="line" x="10" y="80">Hello</tspan><tspan sodipodi:role="line" x="10" y="95">World</tspan></text>
    <image x="0" y="0" width="10" height="10" xlink:href="data:image/png;base64,iVBORw0KGgo=" style="image-rendering:pixelated"/>
  </g>
</svg>`;

describe('Inkscape SVG import', () => {
  const doc = svgToDocument(INKSCAPE, 'ink');
  const nodes = Object.values(doc.nodes);
  it('keeps layers with names, visibility and lock', () => {
    const layers = doc.root.map((id) => doc.nodes[id]);
    expect(layers.map((l) => l.type)).toEqual(['layer', 'layer']);
    expect(layers.map((l) => l.name)).toEqual(['Background', 'Icons']);
    expect(layers[1].visible).toBe(false);
    expect(layers[1].locked).toBe(true);
  });
  it('converts units (mm → px) via the viewBox', () => {
    expect(doc.width).toBeCloseTo(793.7, 0);
    expect(doc.nodes[doc.root[0]].transform.scaleX).toBeCloseTo(793.7 / 210, 2);
  });
  it('maps every element type', () => {
    const types = nodes.map((n) => n.type).sort();
    for (const t of ['rect', 'ellipse', 'path', 'group', 'text', 'image']) expect(types).toContain(t);
  });
  it('resolves gradients through href chains, currentColor, blur, opacity', () => {
    const rect = nodes.find((n) => n.type === 'rect')!;
    expect(rect.style.fill.type).toBe('linear');
    if (rect.style.fill.type === 'linear') { expect(rect.style.fill.stops.length).toBe(2); expect(rect.style.fill.x1).toBeCloseTo(-10); }
    const circle = nodes.find((n) => n.type === 'ellipse')!;
    expect(circle.style.blur).toBe(2);
    expect(circle.style.opacity).toBe(0.5);
    const tri = nodes.find((n) => n.type === 'path' && n.style.fillRule === 'evenodd')!;
    expect(tri.style.fill).toEqual({ type: 'solid', color: '#123456', alpha: 1 });
  });
  it('multi-line text and pixelated images', () => {
    const t = nodes.find((n) => n.type === 'text');
    expect(t && t.type === 'text' && t.text).toBe('Hello\nWorld');
    const img = nodes.find((n) => n.type === 'image');
    expect(img && img.type === 'image' && img.smoothing).toBe(false);
  });
});

describe('export / lossless round-trip', () => {
  it('re-imports an embedded project exactly', () => {
    const s = new Store(svgToDocument(INKSCAPE, 'ink'));
    const svg = exportSVG(s, { embedProject: true });
    expect(svg).toContain('inkscape:groupmode="layer"');
    const back = svgToDocument(svg);
    expect(Object.keys(back.nodes).length).toBe(Object.keys(s.doc.nodes).length);
  });
  it('plain export re-imports with the same structure', () => {
    const s = new Store(svgToDocument(INKSCAPE, 'ink'));
    const back = svgToDocument(exportSVG(s));
    expect(back.root.length).toBe(2);
    expect(Object.values(back.nodes).filter((n) => n.type === 'text').length).toBe(1);
  });
});

describe('document commands', () => {
  it('boolean → bake, group/ungroup keep world bounds, motion payload', () => {
    const s = new Store();
    const layer = s.doc.root[0];
    const a = createNode({ type: 'rect', w: 100, h: 100 });
    const b = createNode({ type: 'ellipse', w: 100, h: 100 });
    b.transform.x = 50; b.transform.y = 50;
    s.insert(a, layer); s.insert(b, layer);
    s.setSelection([a.id, b.id]);
    createBoolean(s, 'subtract', true);
    const boolId = s.selection[0];
    expect(s.get(boolId)!.type).toBe('boolean');
    const wb = worldBounds(s, boolId)!;
    expect(wb.w).toBeCloseTo(100, 0);
    bakeSelection(s);
    expect(s.get(boolId)!.type).toBe('path');
    const copy = cloneSubtree(s, boolId, layer);
    s.setSelection([boolId, copy]);
    group(s);
    const g = s.selection[0];
    s.update(g, { transform: { rotation: 30 } });
    const before = worldBounds(s, boolId)!;
    s.setSelection([g]);
    ungroup(s);
    const after = worldBounds(s, boolId)!;
    expect(after.x).toBeCloseTo(before.x, 3);
    expect(after.w).toBeCloseTo(before.w, 3);
    const payload = buildMotionPayload(s);
    expect(payload.layers[0].children!.length).toBe(2);
    expect(payload.layers[0].children![0].path!.d.startsWith('M')).toBe(true);
    s.undo(); s.undo();
    expect(s.canRedo()).toBe(true);
  });
});

describe('stroke alignment', () => {
  it('inside / outside strokes export clipped and masked, and change the paint bounds', () => {
    const s = new Store();
    const layer = s.doc.root[0];
    const a = createNode({ type: 'rect', w: 100, h: 100 });
    a.style = { ...a.style, stroke: { type: 'solid', color: '#ff0000', alpha: 1 }, strokeWidth: 10, strokeAlign: 'inside' };
    const b = createNode({ type: 'ellipse', w: 100, h: 100 });
    b.style = { ...b.style, stroke: { type: 'solid', color: '#0000ff', alpha: 1 }, strokeWidth: 10, strokeAlign: 'outside' };
    s.insert(a, layer); s.insert(b, layer);
    const svg = exportSVG(s);
    expect(svg).toContain('data-vf-stroke="inside"');
    expect(svg).toContain('clip-path="url(#vfsa');
    expect(svg).toContain('mask="url(#vfsa');
    expect(svg).toContain('stroke-width="20"');
  });
});

describe('custom corners', () => {
  it('turns a pasted corner piece into a profile and uses it per corner', async () => {
    const { cornerFromSVG } = await import('../src/io/corner-svg');
    const { registerCorner } = await import('@forge/drawing/geometry/corners');
    const { rectGeometry } = await import('@forge/drawing/geometry/compute');
    // A filled corner piece: the tile minus a quarter disc around the outer corner (an inverted round).
    const pts = cornerFromSVG('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M50 0H100V100H0V50A50 50 0 0 0 50 0Z"/></svg>')!;
    expect(pts).toBeTruthy();
    expect(pts[0][0]).toBeCloseTo(1, 3); expect(pts[0][1]).toBeCloseTo(0, 3);
    expect(pts[pts.length - 1][0]).toBeCloseTo(0, 3); expect(pts[pts.length - 1][1]).toBeCloseTo(1, 3);
    // An open line works too.
    const line = cornerFromSVG('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M10 0L5 5L0 10" fill="none" stroke="#000"/></svg>')!;
    expect(line.length).toBe(2);
    registerCorner('t1', { name: 'Test', pts });
    const d = rectGeometry(100, 100, [20, 20, 20, 20], ['custom:t1', 'round', 'round', 'round']);
    // The custom corner adds many anchors; the corner point itself is cut away.
    expect(d[0].nodes.length).toBeGreaterThan(10);
    expect(d[0].nodes.some((a) => a.x === 0 && a.y === 0)).toBe(false);
  });
});
