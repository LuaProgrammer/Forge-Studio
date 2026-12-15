// @vitest-environment happy-dom
// The Radial Menu Generator's live group.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { buildRadialMenu, contentRotation, createRadialMenu, defaultRadialMenu, defaultSubRing, expandRadialMenu, iconParts, menuRadius, ringLayout, sliceGeometry, updateRadialMenu } from '@forge/drawing/radialmenu';

const names = (s: Store, id: string) => { const out: string[] = []; const walk = (c: string) => { const n = s.get(c)!; out.push(n.name); if ('children' in n) n.children.forEach(walk); }; s.get(id)!.type === 'group' && (s.get(id) as { children: string[] }).children.forEach(walk); return out; };

describe('radial menu generator', () => {
  it('makes equal slices with the same live corners, and contents for each', () => {
    const s = new Store();
    const id = createRadialMenu(s, defaultRadialMenu({ count: 5, cornerOuter: 10, cornerInner: 4 }), 100, 100);
    const n = names(s, id);
    expect(n.filter((x) => /^Slice \d$/.test(x)).length).toBe(5);
    expect(n.filter((x) => x === 'Label').length).toBe(5);
    expect(n.filter((x) => x === 'Badge').length).toBe(5);
    const d = sliceGeometry(70, 170, 0, 72, 6, 10, 4)[0];
    expect(d.nodes.filter((a) => a.r).map((a) => a.r)).toEqual([10, 10, 4, 4]);
  });
  it('rebuilds from the recipe, and contents can be switched off', () => {
    const s = new Store();
    const id = createRadialMenu(s, defaultRadialMenu(), 0, 0);
    updateRadialMenu(s, id, { count: 3, icons: false, labels: false, badges: false });
    const n = names(s, id);
    expect(n.length).toBe(3);
  });
  it('sub rings: own count, aligned, fly-out under one slice', () => {
    const sp = defaultRadialMenu({ count: 4, rings: [defaultSubRing({ kind: 'own', count: 10 }), defaultSubRing({ kind: 'aligned', side: 'inner', thickness: 20, distance: 5 }), defaultSubRing({ kind: 'flyout', count: 3, slice: 2, distance: 70 })] });
    const l = ringLayout(sp);
    expect(l.filter((x) => x.ring === 1).length).toBe(10);
    expect(l.filter((x) => x.ring === 2).length).toBe(4);
    const fly = l.filter((x) => x.ring === 3);
    expect(fly.length).toBe(3);
    expect(fly[0].a0).toBeCloseTo(180); expect(fly[2].a1).toBeCloseTo(270);
    expect(l.find((x) => x.ring === 2)!.ro).toBe(sp.inner - 5);
  });
  it('isolate: one slice and a square frame the size of the whole menu', () => {
    const s = new Store();
    const sp = defaultRadialMenu({ count: 6, isolate: true, rings: [defaultSubRing({ thickness: 40, distance: 10 })] });
    const id = createRadialMenu(s, sp, 0, 0);
    const n = names(s, id);
    expect(n.filter((x) => x.startsWith('Slice ') && !x.includes('contents')).length).toBe(1);
    const frame = Object.values(s.doc.nodes).find((x) => x.name === 'Frame (whole menu)') as { w: number; h: number; transform: { x: number } };
    expect(frame.w).toBe(frame.h);
    expect(frame.w).toBe(Math.ceil(menuRadius(sp)) * 2);
    expect(frame.transform.x).toBe(-frame.w / 2);
  });
  it('orientation: upright by default, follow, and readable never upside down', () => {
    expect(contentRotation('upright', 135)).toBe(0);
    expect(contentRotation('follow', 135)).toBe(135);
    expect(contentRotation('readable', 135)).toBe(315);
    expect(contentRotation('readable', 45)).toBe(45);
  });
  it('expand keeps plain objects; icons parse from markup', () => {
    const s = new Store();
    const id = createRadialMenu(s, defaultRadialMenu({ count: 2 }), 0, 0);
    expandRadialMenu(s, id);
    expect(Object.values(s.doc.nodes).some((x) => x.generated === 'radial')).toBe(false);
    buildRadialMenu(s, id); // no recipe: nothing happens
    expect(names(s, id).filter((x) => /^Slice \d$/.test(x)).length).toBe(2);
    expect(iconParts('<path d="M0 0h4v4Z" opacity=".45"/><path d="M1 1" fill="none" stroke="currentColor" stroke-width="2"/>')).toEqual([{ d: 'M0 0h4v4Z', opacity: 0.45, evenodd: false, stroke: undefined }, { d: 'M1 1', opacity: 1, evenodd: false, stroke: 2 }]);
  });
});

describe('radial menu: in-place rebuild, sub ring contents, highlight', () => {
  it('keeps the pieces (and their ids) when a setting changes, and only adds or removes what differs', () => {
    const s = new Store();
    const id = createRadialMenu(s, defaultRadialMenu({ count: 4 }), 0, 0);
    const before = new Set(Object.keys(s.doc.nodes));
    updateRadialMenu(s, id, { gap: 10 });
    expect(new Set(Object.keys(s.doc.nodes))).toEqual(before);
    updateRadialMenu(s, id, { count: 5 });
    const after = Object.keys(s.doc.nodes);
    expect([...before].filter((x) => !after.includes(x)).length).toBe(0);
    expect(after.filter((x) => !before.has(x)).length).toBeGreaterThan(0);
  });
  it('sub rings can hold icons and labels; a highlighted slice gets its own fill and moves out', () => {
    const s = new Store();
    const id = createRadialMenu(s, defaultRadialMenu({ count: 4, highlight: 2, highlightLift: 10, rings: [defaultSubRing({ kind: 'aligned', contents: true, labelList: ['A', 'B', 'C', 'D'] })] }), 0, 0);
    const n = names(s, id);
    expect(n.filter((x) => /^Ring 1 · Slice \d contents$/.test(x)).length).toBe(4);
    const labels = Object.values(s.doc.nodes).filter((x) => x.type === 'text' && ['A', 'B', 'C', 'D'].includes((x as { text: string }).text));
    expect(labels.length).toBe(4);
    const hl = Object.values(s.doc.nodes).find((x) => x.name === 'Slice 2')!;
    expect((hl.style.fill as { color: string }).color).toBe('#4c8dff');
    expect(Math.hypot(hl.transform.x, hl.transform.y)).toBeCloseTo(10);
  });
});
