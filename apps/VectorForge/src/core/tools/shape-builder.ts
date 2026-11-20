import { apply, invert, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import { createNode } from '../model/factory';
import type { Style } from '../model/types';
import { engine, type RingSet } from '../geometry/boolean';
import { regionOf } from '../geometry/compute';
import { polygonArea } from '../geometry/path';
import { byPaintOrder, normalizePathOrigin, ringsToFittedPath, topLevelSelection, indexInParent } from '../commands';
import { COLORS } from './draw';

interface Fragment { rings: RingSet; top: number; state: number } // state: 0 untouched, -1 remove, >0 union group id

export function pointInRings(p: Vec, rings: RingSet): boolean {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Split a normalized ring set into connected components (each exterior with its holes). */
export function splitComponents(rings: RingSet): RingSet[] {
  const depth = rings.map((r, i) => rings.reduce((d, o, j) => (j !== i && pointInRings(r[0], [o]) ? d + 1 : d), 0));
  const exteriors = rings.map((_, i) => i).filter((i) => depth[i] % 2 === 0);
  const comps = exteriors.map((i) => [rings[i]]);
  rings.forEach((r, i) => {
    if (depth[i] % 2 === 0) return;
    // Hole → smallest exterior containing it at depth-1.
    let best = -1, area = Infinity;
    exteriors.forEach((e, k) => {
      if (depth[e] === depth[i] - 1 && pointInRings(r[0], [rings[e]])) { const a = Math.abs(polygonArea(rings[e])); if (a < area) { area = a; best = k; } }
    });
    if (best >= 0) comps[best].push(r);
  });
  return comps;
}

/** X — Inkscape-style Shape Builder: click/drag over regions to merge, Alt to delete, Enter to apply. */
export class ShapeBuilderTool implements Tool {
  id = 'builder' as const;
  cursor = 'crosshair';
  hint = 'Shape Builder: click or drag across regions to merge · Alt-click/drag to remove · Enter to apply · Esc to cancel';
  private frags: Fragment[] = [];
  private sources: { id: string; style: Style }[] = [];
  private hover = -1;
  private stroke = 0;
  private strokeMode: 'add' | 'remove' | null = null;

  constructor(private ed: Editor) {}

  activate() {
    const s = this.ed.store;
    const ids = byPaintOrder(s, topLevelSelection(s)).filter((id) => { const t = s.get(id)?.type; return t !== 'text' && t !== 'image'; });
    this.frags = [];
    this.sources = [];
    this.stroke = 0;
    if (ids.length < 1) { this.ed.status('Shape Builder: select overlapping shapes first'); return; }
    const e = engine();
    // The Rust engine finds every region in one go (wasm-geometry `planar_regions`).
    if (e.planarRegions) {
      const shapes: RingSet[] = [];
      for (const id of ids) {
        const S = regionOf(s, id, s.parentWorld(id));
        if (!S.length) continue;
        this.sources.push({ id, style: JSON.parse(JSON.stringify(s.get(id)!.style)) });
        shapes.push(S);
      }
      this.frags = e.planarRegions(shapes, 0.05).map((f) => ({ rings: f.rings, top: f.top, state: 0 }));
      this.ed.status(`Shape Builder: ${this.frags.length} regions · click/drag to merge · Alt to remove · Enter to apply`);
      this.ed.requestRender();
      return;
    }
    let all: RingSet = [];
    ids.forEach((id, si) => {
      const S = regionOf(s, id, s.parentWorld(id));
      if (!S.length) return;
      this.sources.push({ id, style: JSON.parse(JSON.stringify(s.get(id)!.style)) });
      const srcIndex = this.sources.length - 1;
      const next: Fragment[] = [];
      for (const f of this.frags) {
        const inter = e.boolean('intersect', f.rings, 1, S, 1);
        const diff = e.boolean('subtract', f.rings, 1, S, 1);
        if (inter.length) next.push({ rings: inter, top: srcIndex, state: 0 });
        if (diff.length) next.push({ rings: diff, top: f.top, state: 0 });
      }
      const rest = e.boolean('subtract', S, 1, all, 1);
      if (rest.length) next.push({ rings: rest, top: srcIndex, state: 0 });
      all = e.boolean('union', all, 1, S, 1);
      this.frags = next;
      void si;
    });
    // One fragment per connected piece, dropping slivers.
    this.frags = this.frags.flatMap((f) => splitComponents(f.rings).map((rings) => ({ ...f, rings })))
      .filter((f) => Math.abs(f.rings.reduce((a, r) => a + polygonArea(r), 0)) > 0.05);
    this.ed.status(`Shape Builder: ${this.frags.length} regions · click/drag to merge · Alt to remove · Enter to apply`);
    this.ed.requestRender();
  }

  deactivate() { this.frags = []; this.hover = -1; }

  private fragAt(p: Vec) {
    for (let i = this.frags.length - 1; i >= 0; i--) if (pointInRings(p, this.frags[i].rings)) return i;
    return -1;
  }

  down(e: PointerInfo) {
    if (!this.frags.length) return;
    this.strokeMode = e.alt ? 'remove' : 'add';
    this.stroke++;
    this.mark(e.world);
  }

  private mark(p: Vec) {
    const i = this.fragAt(p);
    if (i < 0 || !this.strokeMode) return;
    this.frags[i].state = this.strokeMode === 'remove' ? (this.frags[i].state === -1 ? 0 : -1) : this.stroke;
    if (this.strokeMode === 'remove') this.strokeMode = null; // toggle once per click
    this.ed.requestRender();
  }

  move(e: PointerInfo, dragging: boolean) {
    const i = this.fragAt(e.world);
    if (i !== this.hover) { this.hover = i; this.ed.requestRender(); }
    if (dragging && this.strokeMode === 'add') {
      if (i >= 0 && this.frags[i].state !== this.stroke) { this.frags[i].state = this.stroke; this.ed.requestRender(); }
    } else if (dragging && e.alt && i >= 0 && this.frags[i].state !== -1) { this.frags[i].state = -1; this.ed.requestRender(); }
  }

  up() { this.strokeMode = null; }

  apply() {
    const ed = this.ed, s = ed.store;
    if (!this.frags.length || !this.sources.length) { ed.setTool('select'); return; }
    const top = this.sources[this.sources.length - 1].id;
    const parent = s.get(top)!.parent;
    let index = indexInParent(s, top) + 1;
    const toLocal = invert(s.worldMatrix(parent));
    const e = engine();
    const groups = new Map<number, Fragment[]>();
    let solo = -1000;
    for (const f of this.frags) {
      if (f.state === -1) continue;
      const k = f.state > 0 ? f.state : solo--;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(f);
    }
    const created: string[] = [];
    for (const list of groups.values()) {
      let rings: RingSet = [];
      for (const f of list) rings = e.boolean('union', rings, 1, f.rings, 1);
      if (!rings.length) continue;
      const topSrc = Math.max(...list.map((f) => f.top));
      const local = rings.map((r) => r.map((p) => apply(toLocal, p)));
      const node = createNode({ type: 'path', name: 'Shape', d: ringsToFittedPath(local), style: JSON.parse(JSON.stringify(this.sources[topSrc].style)) });
      node.style.fillRule = 'evenodd';
      s.insert(node, parent, index++);
      normalizePathOrigin(s, node.id);
      created.push(node.id);
    }
    for (const src of this.sources) s.remove(src.id);
    s.setSelection(created);
    s.commit('Shape Builder');
    this.frags = [];
    ed.setTool('select');
  }

  key(e: KeyboardEvent) {
    if (e.key === 'Enter') { this.apply(); return true; }
    if (e.key === 'Escape') { this.ed.setTool('select'); return true; }
    return false;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const ed = this.ed, k = ed.dpr;
    const palette = ['rgba(76,141,255,.45)', 'rgba(61,220,151,.45)', 'rgba(255,181,71,.45)', 'rgba(186,104,255,.45)'];
    this.frags.forEach((f, i) => {
      ctx.beginPath();
      for (const r of f.rings) r.forEach((p, j) => { const q = ed.viewport.toScreen(p); j ? ctx.lineTo(q.x * k, q.y * k) : ctx.moveTo(q.x * k, q.y * k); });
      ctx.closePath();
      if (f.state === -1) { ctx.fillStyle = 'rgba(255,79,94,.35)'; ctx.fill('evenodd'); }
      else if (f.state > 0) { ctx.fillStyle = palette[f.state % palette.length]; ctx.fill('evenodd'); }
      else if (i === this.hover) { ctx.fillStyle = COLORS.accentSoft; ctx.fill('evenodd'); }
      ctx.setLineDash(f.state === 0 ? [3 * k, 3 * k] : []);
      ctx.strokeStyle = f.state === -1 ? COLORS.snap : COLORS.accent;
      ctx.lineWidth = k;
      ctx.stroke();
      ctx.setLineDash([]);
    });
  }
}
