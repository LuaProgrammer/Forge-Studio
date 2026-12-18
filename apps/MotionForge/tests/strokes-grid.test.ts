// @vitest-environment happy-dom
// 0.20: every stroke has its own start, end and offset; the shared grid and what became of the old grid settings.
import { describe, expect, it } from 'vitest';
import { addPaint, isTrimmed, ownTrims, removePaint, strokesOf } from '@forge/motion/core/model/paints';
import { evalLayer } from '@forge/motion/core/model/interp';
import { newLayer } from '@forge/motion/core/model/project';
import { normalizeProject } from '../src/io/persistence';
import { oldGrid } from '../src/view/grid';

const ring = () => { const L: any = newLayer('shape', { kind: 'ellipse' }); L.props.stroke.v = { type: 'solid', color: [255, 255, 255, 1] }; L.props.strokeWidth.v = 4; return L; };

describe('a start and end for each stroke', () => {
  it('an added stroke is whole and goes its own way', () => {
    const L = ring(); L.props.trimEnd.v = 40;
    const x = addPaint(L, 'stroke');
    expect(strokesOf(L, evalLayer(L, 0)).map((s) => s.trim)).toEqual([{ start: 0, end: 40, offset: 0 }, { start: 0, end: 100, offset: 0 }]);
    L.props[`trimStart${x.id}`].v = 25;
    const [a, b] = strokesOf(L, evalLayer(L, 0));
    expect(a.trim.start).toBe(0); expect(b.trim.start).toBe(25); expect(isTrimmed(b.trim)).toBe(true);
    removePaint(L, 'stroke', x.id); expect(L.props[`trimStart${x.id}`]).toBeUndefined();
  });
  it('older projects look the same: the extra stroke keeps the main one’s, keyframes too', () => {
    const L = ring(); const x = addPaint(L, 'stroke'); delete (x as any).trim; for (const n of ['trimStart', 'trimEnd', 'trimOffset']) delete L.props[n + x.id];
    L.props.trimEnd = { v: 0, k: [{ id: 'a', t: 0, v: 0, e: 'linear' }, { id: 'b', t: 1, v: 100, e: 'linear' }] };
    const before = strokesOf(L, evalLayer(L, 0.5)).map((s) => s.trim);
    expect(before[1]).toEqual(before[0]);
    const p = normalizeProject({ layers: [L] }), M = p.layers[0];
    expect(M.strokes[0].trim).toBe(true);
    expect(strokesOf(M, evalLayer(M, 0.5)).map((s) => s.trim)).toEqual(before);
    expect(M.props[`trimEnd${x.id}`].k[0].id).not.toBe('a');
    const same = JSON.stringify(M); ownTrims(M); expect(JSON.stringify(M)).toBe(same);
  });
});

describe('grid settings from before 0.20', () => {
  it('become the shared kinds at the same size', () => {
    expect(oldGrid({ type: 'lines', size: 8, major: 4, unit: 'px', color: [255, 0, 0, 0.5] })).toMatchObject({ type: 'rect', spacing: 8, major: 4, color: '#ff0000', alpha: 0.5 });
    expect(oldGrid({ type: 'dots', size: 8 })).toMatchObject({ type: 'rect', marks: 'dots' });
    expect(oldGrid({ type: 'lines', unit: 'div', divX: 4, divY: 8 }, 256, 256)).toMatchObject({ type: 'rectangle', spacing: 64, spacingY: 32 });
    expect(oldGrid({ type: 'polar', rings: 8, spokes: 6 }, 256, 256)).toMatchObject({ type: 'polar', spacing: 16, spokes: 6 });
  });
});
