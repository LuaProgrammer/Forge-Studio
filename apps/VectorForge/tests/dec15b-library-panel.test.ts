// @vitest-environment happy-dom
// The Libraries panel draws (and switches between list and thumbnails) when a library holds a saved style:
// it used to throw while redrawing, so saves and the list / grid buttons looked dead.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { Editor } from '../src/core/editor';
import { LibraryPanel } from '../src/ui/panels/library';
import { addItem, libraries } from '../src/io/library';

describe('Libraries panel', () => {
  it('draws styles and graphics in both views', () => {
    const s = new Store();
    const ed = { store: s, status() {}, requestRender() {}, hooks: {}, viewport: { width: 100, height: 100, toWorld: (p: unknown) => p } } as unknown as Editor;
    const panel = new LibraryPanel(ed);
    const lib = libraries()[0].id;
    const style = createNode({ type: 'rect', w: 1, h: 1 }).style;
    addItem(lib, { name: 'Blue', thumb: '', w: 0, h: 0, data: { nodes: [], roots: [] } as never, kind: 'style', style });
    addItem(lib, { name: 'Card', thumb: '', w: 10, h: 10, data: { nodes: [], roots: [] } as never });
    expect(() => panel.fill()).not.toThrow();
    expect(panel.el.querySelectorAll('.lib-style').length).toBe(1);
    expect(panel.el.querySelectorAll('.lib-item').length).toBe(1);
    (panel.el.querySelector('.lib-top button[title="List"]') as HTMLButtonElement).click();
    expect(panel.el.querySelectorAll('.lib-rows').length).toBe(2);
    expect(panel.el.querySelector('.lib-name')?.textContent).toBe('Blue');
    (panel.el.querySelector('.lib-top button[title="Thumbnails"]') as HTMLButtonElement).click();
    expect(panel.el.querySelectorAll('.lib-grid').length).toBe(1);
  });
});
