// @vitest-environment happy-dom
// Keep last used carries the chosen style properties to new objects (stroke width with fill and stroke by default).
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { Editor } from '../src/core/editor';
import { KEEP_DEFAULT, keepSummary, keptKeys } from '../src/core/keepstyle';

describe('Keep last used', () => {
  it('keeps fill, stroke and stroke width by default, more when chosen', () => {
    const ed = new Editor(new Store());
    expect(ed.keepProps).toEqual(KEEP_DEFAULT);
    const st = { ...ed.currentStyle, strokeWidth: 6, dash: [3, 1], opacity: 0.4 };
    ed.currentStyle = st;
    expect(ed.newStyle().strokeWidth).toBe(1);
    ed.keepLastUsed = true;
    ed.currentStyle = st;
    expect(ed.newStyle().strokeWidth).toBe(6);
    expect(ed.newStyle().dash).toEqual([]);
    ed.keepProps = [...KEEP_DEFAULT, 'dash', 'opacity'];
    ed.currentStyle = st;
    expect(ed.newStyle().dash).toEqual([3, 1]);
    expect(ed.newStyle().opacity).toBe(0.4);
    expect(keptKeys(['markers'])).toContain('markerEnd');
    expect(keepSummary(KEEP_DEFAULT)).toBe('fill, stroke and stroke width');
  });
});
