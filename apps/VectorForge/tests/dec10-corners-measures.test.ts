// Dec 10: Ctrl+click changes the corner that was clicked (and picks it), not whichever corner was picked before.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { cornerCycleClick, cornerSel, wkey, type Widget } from '../src/core/tools/corner-widgets';
import { rectCorner } from '@forge/drawing/geometry/corners';
import type { Editor } from '../src/core/editor';
import type { RectNode } from '@forge/drawing/model/types';

function setup() {
  const s = new Store();
  const r = createNode({ type: 'rect', w: 100, h: 80, radius: [10, 10, 10, 10] } as never) as RectNode;
  s.insert(r, s.insertionParent());
  s.commit('make');
  const ed = { store: s, status() {}, requestRender() {} } as unknown as Editor;
  const all = [0, 1, 2, 3].map((i) => ({ node: r.id, sub: -1, i }) as Widget);
  const styles = () => all.map((w) => rectCorner(s.get<RectNode>(r.id)!, w.i));
  cornerSel.clear();
  return { ed, all, styles };
}

describe('Ctrl+click on a corner ball', () => {
  it('changes the clicked corner, not the picked one, and picks it', () => {
    const { ed, all, styles } = setup();
    cornerSel.add(wkey(all[0]));
    cornerCycleClick(ed, all, all[2]);
    expect(styles()).toEqual(['round', 'round', 'inverted', 'round']);
    expect([...cornerSel]).toEqual([wkey(all[2])]);
  });
  it('with nothing picked, changes only the clicked corner', () => {
    const { ed, all, styles } = setup();
    cornerCycleClick(ed, all, all[1]);
    expect(styles()).toEqual(['round', 'inverted', 'round', 'round']);
  });
  it('on one of several picked corners, changes those together', () => {
    const { ed, all, styles } = setup();
    cornerSel.add(wkey(all[0])); cornerSel.add(wkey(all[3]));
    cornerCycleClick(ed, all, all[3]);
    expect(styles()).toEqual(['inverted', 'round', 'round', 'inverted']);
  });
});
