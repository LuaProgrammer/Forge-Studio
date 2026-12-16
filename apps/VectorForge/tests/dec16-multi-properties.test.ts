// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Editor } from '../src/core/editor';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { StarNode } from '@forge/drawing/model/types';
import { cloneSelection } from '@forge/drawing/commands';
import { PropertiesPanel } from '../src/ui/panels/properties';

const titles = (p: PropertiesPanel) => [...p.el.querySelectorAll('.sub-title, .sec-title, summary, h4, .section > header')].map((e) => e.textContent ?? '').join('|') + '|' + p.el.textContent;

describe('Properties with several objects selected', () => {
  it('shows the sections of every kind of object in the selection', () => {
    const ed = new Editor(new Store());
    const s = ed.store;
    const L = s.doc.root[0];
    const star = createNode({ type: 'star' }) as StarNode;
    s.insert(star, L);
    const rect = createNode({ type: 'rect', w: 40, h: 30 });
    s.insert(rect, L);
    s.setSelection([rect.id]);
    cloneSelection(s);
    const clone = s.selection[0];
    const p = new PropertiesPanel(ed);
    s.setSelection([rect.id, star.id, clone]);
    p.rebuild();
    const t = titles(p);
    expect(t).toContain('Clone');
    expect(t).toMatch(/Star|Polygon/);
    expect(t).toContain('Corner radius');
    // Only one object: only its own sections.
    s.setSelection([star.id]);
    p.rebuild();
    expect(titles(p)).not.toContain('Replicates');
  });
});
