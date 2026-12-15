// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { svgToDocument } from '../src/io/svg-import';
import { exportSVG } from '@forge/drawing/io/svg-export';

const CLIPPED = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">
  <defs><clipPath id="c"><rect width="200" height="100"/></clipPath></defs>
  <rect width="200" height="100" fill="#4c8dff" clip-path="url(#c)"/>
</svg>`;

describe('blur on a clip group', () => {
  it('is applied to the art inside the clip, not around the clipped result (filter, then clip)', () => {
    const store = new Store(svgToDocument(CLIPPED));
    const g = Object.values(store.doc.nodes).find((n) => n.type === 'group' && n.clip === 'clip')!;
    g.style.blur = 12;
    store.changed(g.id);
    const svg = exportSVG(store);
    const outer = svg.match(/<g [^>]*>\s*<g clip-path="url\(#vfclip\d+\)">\s*<g [^>]*filter="url\(#vfb\d+\)"/);
    expect(outer).toBeTruthy();
    // The outer group (which carries the clip) has no filter of its own.
    expect(outer![0].split('<g clip-path')[0]).not.toContain('filter=');
  });
});
