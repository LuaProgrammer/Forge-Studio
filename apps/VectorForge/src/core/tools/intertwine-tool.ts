// Intertwine tool (Illustrator's Object › Intertwine): the tool Make and Edit leave the canvas in. Hovering lights the
// overlap area under the pointer (where three or more objects overlap: the outline of the object nearest to it); a click
// swaps who is on top there; a drag draws a closed loop (Shift: a rectangle) and every overlap it encloses is swapped;
// right-click where three or more overlap: Bring to Front, Bring Forward, Send Backward, Send to Back for the nearest
// object. Esc or Enter goes back to the tool used before.
import type { Editor, PointerInfo, Tool, ToolId } from '../editor';
import type { GroupNode } from '@forge/drawing/model/types';
import type { RingSet } from '@forge/drawing/geometry/boolean';
import type { CtxItem } from '../../ui/ctxmenu';
import { apply, invert, type Vec } from '@forge/drawing/math/matrix';
import { topLevelSelection } from '@forge/drawing/commands';
import { arrange, faceAt, facesIn, facesOf, intertwineAround, isIntertwine, makeIntertwine, memberRegions, selectedIntertwine, type Face, type Order } from '../intertwine';

/** The fewest objects an overlap needs for the right-click menu that arranges one of them. */
export const MENU_MEMBERS = 3;
const RED = '#ff3b30';

interface Found { ver: number; gid: string; regions: RingSet[]; faces: Face[] }

const dist = (p: Vec, a: Vec, b: Vec) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
/** Distance from `p` to the outline of a region. */
export function outlineDistance(rings: RingSet, p: Vec): number {
  let best = Infinity;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) best = Math.min(best, dist(p, r[j], r[i]));
  return best;
}
/** The member of `face` whose outline is nearest to `p` (a child index). */
export function nearestMember(regions: RingSet[], face: Face, p: Vec): number | null {
  let best: number | null = null, bd = Infinity;
  for (const i of face.members) { const d = outlineDistance(regions[i] ?? [], p); if (d < bd) { bd = d; best = i; } }
  return best;
}

export class IntertwineTool implements Tool {
  id = 'intertwine' as const;
  cursor = 'crosshair';
  hint = 'Intertwine: click an overlap to swap which object is on top · drag a loop (Shift: rectangle) around overlaps · right-click where 3+ overlap · Esc or Enter: done';
  /** The tool to go back to. */
  prev: ToolId = 'select';
  private cache: Found | null = null;
  /** What the pointer lights, in the group's space. */
  private hover: RingSet | null = null;
  private points: Vec[] = [];
  private rect = false;
  private dragging = false;
  private start: Vec | null = null;
  constructor(private ed: Editor) {}

  activate() {
    this.cache = null; this.hover = null; this.dragging = false; this.points = [];
    // Chosen straight from the tools with objects selected: make the group from them, as Object › Intertwine › Make does.
    const s = this.ed.store;
    if (!this.group() && topLevelSelection(s).length >= 2 && makeIntertwine(s)) { s.commit('Make Intertwine'); this.ed.status('Intertwine: made a group from the selection · click an overlap to swap which object is on top'); }
    else if (!this.group()) this.ed.status('Intertwine: select two or more overlapping objects (then Object › Intertwine › Make), or click an object that is already intertwined');
  }
  deactivate() { this.dragging = false; this.points = []; this.hover = null; }
  busy() { return this.dragging; }

  private group(): GroupNode | null {
    const gid = selectedIntertwine(this.ed.store);
    const g = gid ? this.ed.store.get(gid) : undefined;
    return isIntertwine(g) ? g : null;
  }

  /** The overlap areas of the selected group, found again when the document changed. */
  private found(): Found | null {
    const s = this.ed.store, g = this.group();
    if (!g) return null;
    if (!this.cache || this.cache.ver !== s.version || this.cache.gid !== g.id) {
      const regions = memberRegions(s, g.id);
      this.cache = { ver: s.version, gid: g.id, regions, faces: facesOf(regions) };
    }
    return this.cache;
  }
  private local(world: Vec, gid: string): Vec { return apply(invert(this.ed.store.worldMatrix(gid)), world); }

  /** Apply an order to the areas picked; commits. */
  private run(f: Found, faces: Face[], order: Order, member?: number): number {
    const s = this.ed.store;
    const r = arrange(s, f.gid, faces, f.regions, order, member);
    if (r.count) { s.commit('Intertwine'); this.cache = null; this.hover = null; this.ed.requestRender(); }
    return r.count;
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    if (!this.group()) {
      // Nothing intertwined is selected: a click on an Intertwine group's object selects its group.
      const leaf = this.ed.hitLeaf(e.world), g = leaf ? intertwineAround(this.ed.store, leaf) : null;
      if (g) { this.ed.store.setSelection([g]); this.cache = null; this.ed.status('Intertwine: click an overlap to swap which object is on top'); }
      else this.ed.status('Intertwine: select two or more overlapping objects and choose Object › Intertwine › Make');
      this.ed.requestRender();
      return;
    }
    this.dragging = true; this.rect = e.shift; this.points = [e.world]; this.start = e.screen;
    this.startWorld = e.world;
  }
  private startWorld: Vec | null = null;

  move(e: PointerInfo, dragging: boolean) {
    if (this.dragging && dragging) {
      const last = this.points[this.points.length - 1];
      if (!last || Math.hypot(last.x - e.world.x, last.y - e.world.y) * this.ed.viewport.zoom >= 2) this.points.push(e.world);
      this.rect = e.shift || this.rect;
      this.ed.requestRender();
      return;
    }
    const f = this.found();
    this.hover = null;
    if (f) {
      const p = this.local(e.world, f.gid), face = faceAt(f.faces, p);
      if (face) {
        const m = face.members.length >= MENU_MEMBERS ? nearestMember(f.regions, face, p) : null;
        this.hover = m !== null ? f.regions[m] : face.rings;
      }
    }
    this.ed.requestRender();
  }

  up(e: PointerInfo) {
    if (!this.dragging) return;
    this.dragging = false;
    const f = this.found(), pts = [...this.points, e.world];
    this.points = [];
    if (!f) return;
    const clickish = this.start && Math.hypot(e.screen.x - this.start.x, e.screen.y - this.start.y) < 3;
    if (clickish) {
      const face = faceAt(f.faces, this.local(e.world, f.gid));
      if (face) { this.run(f, [face], 'toggle'); this.ed.status('Intertwine: swapped · click again to swap back'); }
      else this.ed.status('Intertwine: click where two or more objects overlap');
      return;
    }
    const a = this.startWorld ?? pts[0];
    const loop = this.rect || e.shift
      ? [{ x: a.x, y: a.y }, { x: e.world.x, y: a.y }, { x: e.world.x, y: e.world.y }, { x: a.x, y: e.world.y }]
      : pts;
    const lasso = loop.map((p) => this.local(p, f.gid));
    const hit = lasso.length >= 3 ? facesIn(f.faces, lasso) : [];
    if (!hit.length) { this.ed.status('Intertwine: the loop encloses no overlap'); this.ed.requestRender(); return; }
    const n = this.run(f, hit, 'toggle');
    this.ed.status(n ? `Intertwine: ${n} overlap${n === 1 ? '' : 's'} swapped` : 'Intertwine: nothing to swap there');
    this.ed.requestRender();
  }

  /** The right-click menu where three or more objects overlap (for the object nearest the pointer); null elsewhere. */
  contextItems(world: Vec): CtxItem[] | null {
    const f = this.found();
    if (!f) return null;
    const p = this.local(world, f.gid), face = faceAt(f.faces, p);
    if (!face || face.members.length < MENU_MEMBERS) return null;
    const m = nearestMember(f.regions, face, p);
    if (m === null) return null;
    const g = this.ed.store.get(f.gid) as GroupNode, name = this.ed.store.get(g.children[m])?.name ?? 'object';
    const item = (label: string, order: Order): CtxItem => ({ label, run: () => { this.run(f, [face], order, m); } });
    return [{ head: `Intertwine: ${name}` }, item('Bring to Front', 'front'), item('Bring Forward', 'forward'), item('Send Backward', 'backward'), item('Send to Back', 'back')];
  }

  key(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.dragging) { this.dragging = false; this.points = []; this.ed.requestRender(); return true; }
    if (e.key === 'Escape' || e.key === 'Enter') { this.done(); return true; }
    return false;
  }

  /** Leave the tool for the one used before. */
  done() { this.ed.setTool(this.prev === 'intertwine' ? 'select' : this.prev); }

  overlay(ctx: CanvasRenderingContext2D) {
    const g = this.group();
    if (!g) return;
    const k = this.ed.dpr, vp = this.ed.viewport, W = this.ed.store.worldMatrix(g.id);
    const dev = (p: Vec) => { const w = apply(W, p); return { x: (w.x * vp.zoom + vp.panX) * k, y: (w.y * vp.zoom + vp.panY) * k }; };
    const worldDev = (w: Vec) => ({ x: (w.x * vp.zoom + vp.panX) * k, y: (w.y * vp.zoom + vp.panY) * k });
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = RED;
    if (this.dragging && this.points.length > 1) {
      ctx.lineWidth = k; ctx.setLineDash([4 * k, 3 * k]);
      const a = this.startWorld ?? this.points[0], b = this.points[this.points.length - 1];
      const loop = this.rect ? [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] : this.points;
      ctx.beginPath();
      loop.forEach((p, i) => { const d = worldDev(p); if (i) ctx.lineTo(d.x, d.y); else ctx.moveTo(d.x, d.y); });
      ctx.closePath(); ctx.stroke();
    } else if (this.hover) {
      ctx.lineWidth = 2 * k;
      ctx.beginPath();
      for (const r of this.hover) { r.forEach((p, i) => { const d = dev(p); if (i) ctx.lineTo(d.x, d.y); else ctx.moveTo(d.x, d.y); }); ctx.closePath(); }
      ctx.stroke();
    }
    ctx.restore();
  }
}
