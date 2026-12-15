// @vitest-environment happy-dom
// Rich text (SurfacePaint's runs): per-letter color, bold, italic, underline on text objects.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { TextNode } from '@forge/drawing/model/types';
import { charStyles, pieceWeight, remapRuns, styledLines, toRuns } from '@forge/drawing/geometry/richtext';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { importSVGInto } from '../src/io/svg-import';

const text = (t: string, runs?: TextNode['runs']) => ({ ...createNode({ type: 'text', text: t }), runs } as TextNode);

describe('rich text runs', () => {
  it('per-letter styles round-trip through runs and merge equal neighbours', () => {
    const cs = charStyles('Hello', [{ s: 1, e: 3, bold: true }, { s: 3, e: 4, bold: true }]);
    expect(cs[0]).toEqual({}); expect(cs[2].bold).toBe(true);
    expect(toRuns(cs)).toEqual([{ s: 1, e: 4, bold: true }]);
  });
  it('splits lines into pieces of one style', () => {
    const t = text('ab\ncd', [{ s: 1, e: 4, color: '#ff0000' }]);
    const L = styledLines(t);
    expect(L.length).toBe(2);
    expect(L[0].map((p) => p.text)).toEqual(['a', 'b']);
    expect(L[1].map((p) => [p.text, p.cs.color])).toEqual([['c', '#ff0000'], ['d', undefined]]);
  });
  it('bold makes regular text 700 and not-bold makes bold text regular', () => {
    const t = text('x');
    expect(pieceWeight({ ...t, fontWeight: 400 }, { bold: true })).toBe(700);
    expect(pieceWeight({ ...t, fontWeight: 900 }, { bold: true })).toBe(900);
    expect(pieceWeight({ ...t, fontWeight: 900 }, { bold: false })).toBe(400);
  });
  it('keeps runs on their letters when text changes elsewhere', () => {
    const r = remapRuns('Hello world', 'Hello big world', [{ s: 6, e: 11, color: '#00ff00' }]);
    const cs = charStyles('Hello big world', r);
    expect(cs[10].color).toBe('#00ff00'); expect(cs[0].color).toBeUndefined();
  });
  it('exports styled tspans and imports them back as runs', () => {
    const s = new Store();
    const n = createNode({ type: 'text', text: 'Hi there', fontWeight: 400 }) as TextNode;
    n.runs = [{ s: 0, e: 2, color: '#ff0000', bold: true }, { s: 3, e: 8, under: true }];
    s.insert(n, s.insertionParent());
    const svg = exportSVG(s);
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('text-decoration="underline"');
    const s2 = new Store();
    importSVGInto(s2, svg);
    const back = Object.values(s2.doc.nodes).find((x) => x.type === 'text') as TextNode;
    expect(back.text).toBe('Hi there');
    const cs = charStyles(back.text, back.runs);
    expect(cs[0].color).toBe('#ff0000'); expect(cs[1].bold).toBe(true); expect(cs[2]).toEqual({}); expect(cs[5].under).toBe(true);
  });
});
