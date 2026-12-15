// Dec 2: the Shape Builder leaves untouched pieces out when applying (Inkscape), unless "Keep untouched pieces" is on.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { ShapeBuilderTool, BUILDER_DEFAULTS } from '../src/core/tools/shape-builder';
import type { Editor } from '../src/core/editor';
import { engine } from '@forge/drawing/geometry/boolean';

/** Two overlapping squares → three pieces (left, overlap, right). The tool only needs a small part of the editor. */
const setup = (keepUntouched?: boolean) => {
  const s = new Store(), layer = s.insertionParent();
  const ids = [[0, '#ff0000'], [50, '#0000ff']].map(([x, c]) => {
    const r = createNode({ type: 'rect', w: 100, h: 100 }) as ReturnType<typeof createNode> & { style: { fill: unknown } };
    r.transform = { ...r.transform, x: x as number, y: 0 } as never;
    r.style.fill = { type: 'solid', color: c as string, alpha: 1 };
    s.insert(r, layer);
    return r.id;
  });
  s.setSelection(ids);
  const notes: string[] = [];
  const ed = { store: s, status: (m: string) => notes.push(m), requestRender() {}, sceneSkip: null, sceneOpacity: 1, currentStyle: { ...createNode({ type: 'rect', w: 1, h: 1 }).style, fill: { type: 'solid', color: '#00ff00', alpha: 1 } }, hooks: {}, setTool() {} } as unknown as Editor;
  const t = new ShapeBuilderTool(ed);
  if (keepUntouched !== undefined) t.opts.keepUntouched = keepUntouched;
  t.activate();
  return { s, t, notes };
};
const shapes = (s: Store) => Object.values(s.doc.nodes).filter((n) => n.type === 'path');
const include = (t: ShapeBuilderTool, x: number, y: number) => {
  const piece = t.pieceAt({ x, y });
  t.pieces[piece] = { ...t.pieces[piece], merged: true };
  (t as unknown as { undoStack: unknown[] }).undoStack.push([]);
};

describe('Shape Builder: untouched pieces', () => {
  it('is off by default', () => expect(BUILDER_DEFAULTS.keepUntouched).toBe(false));

  it('applies only the included piece and drops the untouched ones by default', () => {
    const { s, t, notes } = setup();
    expect(t.pieces.length).toBe(3);
    include(t, 75, 50);
    t.apply();
    expect(shapes(s).length).toBe(1);
    expect(notes.some((m) => /2 untouched pieces left out/.test(m))).toBe(true);
  });

  it('keeps the untouched pieces when the preference is on', () => {
    const { s, t } = setup(true);
    include(t, 75, 50);
    t.apply();
    expect(shapes(s).length).toBe(3);
  });

  it('a build that only removed pieces keeps the rest', () => {
    const { s, t } = setup();
    const i = t.pieceAt({ x: 75, y: 50 });
    t.pieces[i] = { ...t.pieces[i], removed: true };
    (t as unknown as { undoStack: unknown[] }).undoStack.push([]);
    t.apply();
    expect(shapes(s).length).toBe(2);
  });
});

/** A 100 × 100 picture with a square over its lower right corner (50…150), so the square sticks out past the picture. */
const withPicture = () => {
  const s = new Store(), layer = s.insertionParent();
  const img = createNode({ type: 'image', w: 100, h: 100 } as never) as ReturnType<typeof createNode> & { asset: string };
  img.asset = 'x';
  s.insert(img, layer);
  const sq = createNode({ type: 'rect', w: 100, h: 100 }) as ReturnType<typeof createNode>;
  sq.transform = { ...sq.transform, x: 50, y: 50 } as never;
  s.insert(sq, layer);
  s.setSelection([img.id, sq.id]);
  const ed = { store: s, status() {}, requestRender() {}, sceneSkip: null, sceneOpacity: 1, currentStyle: { ...createNode({ type: 'rect', w: 1, h: 1 }).style, fill: { type: 'solid', color: '#00ff00', alpha: 1 } }, hooks: {}, setTool() {} } as unknown as Editor;
  const t = new ShapeBuilderTool(ed);
  t.activate();
  return { s, t };
};
const clips = (s: Store) => Object.values(s.doc.nodes).filter((n) => n.type === 'group' && (n as { clip?: string }).clip === 'clip');
const flat = (s: Store) => Object.values(s.doc.nodes).filter((n) => n.type === 'path' && (n as { name: string }).name === 'Shape');

describe('Shape Builder: merged pieces over a picture', () => {
  it('a merged piece inside the picture comes out as a clipped copy of it, not a fill', () => {
    const { s, t } = withPicture();
    const i = t.pieceAt({ x: 75, y: 75 });
    expect(t.pieces[i].img).toBeGreaterThanOrEqual(0);
    t.pieces[i] = { ...t.pieces[i], merged: true };
    (t as unknown as { undoStack: unknown[] }).undoStack.push([]);
    t.apply();
    expect(clips(s).length).toBe(1);
    expect(flat(s).length).toBe(0);
  });

  it('a merged piece reaching past the picture: picture clipped where it covers, plain shape for the rest', () => {
    const { s, t } = withPicture();
    const a = t.pieceAt({ x: 75, y: 75 }), b = t.pieceAt({ x: 125, y: 125 });
    expect(t.pieces[b].img).toBe(-1);
    const rings = engine().boolean('union', t.pieces[a].rings, 1, t.pieces[b].rings, 1);
    const merged = { ...t.pieces[a], rings, box: { x0: 50, y0: 50, x1: 150, y1: 150 }, merged: true };
    t.pieces = t.pieces.filter((_, k) => k !== a && k !== b).concat(merged);
    (t as unknown as { undoStack: unknown[] }).undoStack.push([]);
    t.apply();
    expect(clips(s).length).toBe(1);
    expect(flat(s).length).toBe(1);
  });
});
