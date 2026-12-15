// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createDocument, createNode, defaultStyle, none, solid } from '@forge/drawing/model/factory';
import { Store } from '@forge/drawing/model/store';
import type { Style, TextNode } from '@forge/drawing/model/types';
import { letterRing } from '@forge/drawing/geometry/textoutline';
import { pathBounds, flattenPath } from '@forge/drawing/geometry/path';
import { exportSVG } from '@forge/drawing/io/svg-export';

// Text takes the same appearance settings as paths.

function svgOf(style: Partial<Style>, extra: Partial<TextNode> = {}) {
  const s = new Store(createDocument());
  const t = createNode({ type: 'text', text: 'Hi there', fontSize: 40, ...extra }) as TextNode;
  t.style = defaultStyle({ fill: solid('#ff0000'), ...style });
  s.insert(t, s.doc.root[0]);
  const svg = exportSVG(s, { inkscape: false });
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  return { svg, doc };
}
const all = (d: Document, tag: string) => Array.from(d.getElementsByTagName(tag));

describe('tracing letters', () => {
  /** The pixel-edge ring of a polygon with long straight edges, as `maskRings` gives it (a point every pixel). */
  const pixels = (pts: [number, number][]) => pts.flatMap(([x, y], i) => {
    const [x2, y2] = pts[(i + 1) % pts.length], n = Math.max(Math.abs(x2 - x), Math.abs(y2 - y));
    return Array.from({ length: n }, (_, k) => ({ x: x + ((x2 - x) * k) / n, y: y + ((y2 - y) * k) / n }));
  });

  it('keeps the corners of straight stems instead of cutting across them', () => {
    // An L: two long stems meeting in square corners.
    const sp = letterRing(pixels([[0, 0], [30, 0], [30, 120], [90, 120], [90, 160], [0, 160]]))!;
    expect(pathBounds([sp])).toMatchObject({ x: 0, y: 0 });
    const ring = flattenPath([sp], 0.1)[0].pts;
    for (const [x, y] of [[0, 0], [30, 0], [90, 120], [90, 160], [0, 160]]) expect(Math.min(...ring.map((p) => Math.hypot(p.x - x, p.y - y)))).toBeLessThan(1.5);
    // The left edge is straight: nothing on it strays inward.
    for (const p of ring) if (p.y > 5 && p.y < 155 && p.x < 15) expect(p.x).toBeLessThan(0.6);
  });
});

describe('text appearance in SVG', () => {
  it.each(['inside', 'outside'] as const)('draws an %s stroke with live text clipping it', (al) => {
    const { doc } = svgOf({ stroke: solid('#000000'), strokeWidth: 3, strokeAlign: al });
    const holder = all(doc, al === 'inside' ? 'clipPath' : 'mask')[0];
    expect(holder.getElementsByTagName('text').length).toBe(1);
    const line = all(doc, 'text').find((t) => t.getAttribute('stroke') === '#000000')!;
    expect(line.getAttribute('stroke-width')).toBe('6');
    expect(line.getAttribute(al === 'inside' ? 'clip-path' : 'mask')).toMatch(/^url\(#/);
  });

  it('keeps letter colors on the main fill only when there are more strokes', () => {
    const { doc } = svgOf({ strokes: [{ paint: solid('#0000ff'), width: 9, under: true }] }, { runs: [{ s: 0, e: 2, color: '#00ff00' }] });
    const texts = all(doc, 'text');
    expect(texts.length).toBe(2);
    expect(texts[0].getAttribute('stroke-width')).toBe('9');
    expect(texts[0].innerHTML).not.toContain('#00ff00');
    expect(texts[1].innerHTML).toContain('#00ff00');
  });

  it('keeps text live under a per-paint shadow, with the object blur on top', () => {
    const { svg, doc } = svgOf({ blur: 2, fillFx: [{ id: 'a', kind: 'shadow', on: true, dx: 4, dy: 4, radius: 3, color: '#000000', alpha: 0.5 }] });
    expect(all(doc, 'parsererror').length).toBe(0);
    const t = all(doc, 'text')[0];
    expect(t.textContent).toBe('Hi there');
    expect(t.getAttribute('filter')).toMatch(/^url\(#/);
    expect(svg).toContain('feDropShadow');
    expect(svg).toContain('stdDeviation="2 2"');
  });

  it('writes dashes, caps and stroke order on text', () => {
    const t = all(svgOf({ fill: none(), stroke: solid('#000000'), strokeWidth: 2, dash: [4, 2], lineCap: 'round', paintOrder: 'stroke' }).doc, 'text')[0];
    expect(t.getAttribute('stroke-dasharray')).toBe('4 2');
    expect(t.getAttribute('stroke-linecap')).toBe('round');
    expect(t.getAttribute('paint-order')).toBe('stroke');
  });
});
