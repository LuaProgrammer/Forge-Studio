// Path Eraser (Illustrator's): drag along selected paths to take away the parts the brush passes over. What is left
// stays the same curves (cut exactly with de Casteljau), split into separate open pieces; a closed path opens where
// it was erased. Shapes (rectangles, ellipses, stars) become paths first.
import { toolKey } from '../bindings';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Anchor, PathData, SubPath, VNode } from '@forge/drawing/model/types';
import { apply, invert, type Mat, type Vec } from '@forge/drawing/math/matrix';
import { bakeNode, editableAnchors, topLevelSelection } from '@forge/drawing/commands';
import { cubicAt } from '@forge/drawing/geometry/path';
import { COLORS } from './draw';

type Cubic = [Vec, Vec, Vec, Vec];
const lerp = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
/** The part of a cubic between t0 and t1 (exact). */
export function subCubic(c: Cubic, t0: number, t1: number): Cubic {
  const split = (q: Cubic, t: number): [Cubic, Cubic] => {
    const [p0, p1, p2, p3] = q, a = lerp(p0, p1, t), b = lerp(p1, p2, t), cc = lerp(p2, p3, t), d = lerp(a, b, t), e = lerp(b, cc, t), m = lerp(d, e, t);
    return [[p0, a, d, m], [m, e, cc, p3]];
  };
  const right = t0 > 0 ? split(c, t0)[1] : c;
  if (t1 >= 1) return right;
  const u = (t1 - t0) / (1 - t0);
  return split(right, Math.max(0, Math.min(1, u)))[0];
}

function distToPolyline(p: Vec, line: Vec[]): number {
  let best = Infinity;
  if (line.length === 1) return Math.hypot(p.x - line[0].x, p.y - line[0].y);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
    const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2));
    best = Math.min(best, Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t)));
  }
  return best;
}

const SAMPLES = 48;
/**
 * Erase from path data (all in one coordinate system): everything within `r` of the stroke goes. Returns the pieces
 * left (open subpaths), or null when nothing was touched.
 */
export function erasePath(d: PathData, stroke: Vec[], r: number): PathData | null {
  let touched = false;
  const out: PathData = [];
  for (const sp of d) {
    const n = sp.nodes.length;
    if (n < 2) { out.push(sp); continue; }
    const segs: Cubic[] = [];
    const count = sp.closed ? n : n - 1;
    for (let i = 0; i < count; i++) { const a = sp.nodes[i], b = sp.nodes[(i + 1) % n]; segs.push([{ x: a.x, y: a.y }, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, { x: b.x, y: b.y }]); }
    // Kept intervals of each segment, from fine samples.
    const kept: [number, number][][] = segs.map((c) => {
      const iv: [number, number][] = [];
      let start: number | null = null;
      for (let k = 0; k <= SAMPLES; k++) {
        const t = k / SAMPLES, gone = distToPolyline(cubicAt(c[0], c[1], c[2], c[3], t), stroke) <= r;
        if (!gone && start === null) start = t;
        if (gone && start !== null) { iv.push([start, Math.max(start, t - 1 / SAMPLES / 2)]); start = null; }
      }
      if (start !== null) iv.push([start, 1]);
      return iv;
    });
    const whole = kept.every((iv) => iv.length === 1 && iv[0][0] === 0 && iv[0][1] === 1);
    if (whole) { out.push(sp); continue; }
    touched = true;
    // The kept pieces in order; a piece that ends a segment and one that starts the next segment join up.
    const atoms = kept.flatMap((iv, si) => iv.map(([a, b]) => ({ si, a, b })));
    const chains: { si: number; a: number; b: number }[][] = [];
    for (const at of atoms) {
      const last = chains[chains.length - 1]?.at(-1);
      if (last && last.b >= 1 && at.a <= 0 && at.si === last.si + 1) chains[chains.length - 1].push(at);
      else chains.push([at]);
    }
    // Closed: the last piece runs on into the first one across the start point.
    if (sp.closed && chains.length > 1) {
      const lastC = chains[chains.length - 1], firstC = chains[0], e = lastC[lastC.length - 1], f0 = firstC[0];
      if (e.si === segs.length - 1 && e.b >= 1 && f0.si === 0 && f0.a <= 0) { chains[0] = [...lastC, ...firstC]; chains.pop(); }
    }
    for (const ch of chains) out.push(toSubPath(ch.map((x) => subCubic(segs[x.si], x.a, x.b))));
  }
  // Drop crumbs (pieces shorter than the brush).
  const len = (s: SubPath) => s.nodes.reduce((acc, a, i) => (i ? acc + Math.hypot(a.x - s.nodes[i - 1].x, a.y - s.nodes[i - 1].y) : 0), 0);
  return touched ? out.filter((s) => s.nodes.length >= 2 && len(s) > r * 0.25) : null;
}

/** Cubics end to end → an open subpath. */
function toSubPath(cs: Cubic[]): SubPath {
  const nodes: Anchor[] = [];
  cs.forEach((c, i) => {
    if (i === 0) nodes.push({ x: c[0].x, y: c[0].y, ix: c[0].x, iy: c[0].y, ox: c[1].x, oy: c[1].y });
    else { const a = nodes[nodes.length - 1]; a.ox = c[1].x; a.oy = c[1].y; }
    nodes.push({ x: c[3].x, y: c[3].y, ix: c[2].x, iy: c[2].y, ox: c[3].x, oy: c[3].y });
  });
  return { closed: false, nodes };
}

const mapPath = (m: Mat, d: PathData): PathData => d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => { const p = apply(m, a), i = apply(m, { x: a.ix, y: a.iy }), o = apply(m, { x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) }));

export class PathEraserTool implements Tool {
  id = 'pathEraser' as const;
  cursor = 'crosshair';
  hint = 'Drag along selected paths to erase parts of them · [ / ] width';
  private pts: Vec[] = [];
  private at: Vec | null = null;
  private down0 = false;
  constructor(private ed: Editor) {}
  busy() { return this.down0; }
  key(e: KeyboardEvent) {
    const up = toolKey('brush.larger', e);
    if (up || toolKey('brush.smaller', e)) { const o = this.ed.options; o.pathEraserSize = Math.max(1, Math.min(100, Math.round(o.pathEraserSize * (up ? 1.25 : 0.8)))); this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); return true; }
    return false;
  }
  down(e: PointerInfo) {
    if (e.button !== 0) return;
    if (!topLevelSelection(this.ed.store).length) { const hit = this.ed.hit(e.world); if (hit) this.ed.store.setSelection([hit]); else { this.ed.status('Select the paths to erase from first'); return; } }
    this.down0 = true; this.pts = [e.world];
  }
  move(e: PointerInfo, dragging: boolean) {
    this.at = e.world;
    if (dragging && this.down0) this.pts.push(e.world);
    this.ed.requestRender();
  }
  up() {
    if (!this.down0) return;
    this.down0 = false;
    const s = this.ed.store, r = this.ed.options.pathEraserSize / 2 / this.ed.viewport.zoom;
    let changed = false;
    const leaves: string[] = [];
    const walk = (id: string) => { const n = s.get(id); if (!n || s.isLocked(id)) return; if (n.type === 'group' || n.type === 'layer') { n.children.forEach(walk); return; } leaves.push(id); };
    topLevelSelection(s).forEach(walk);
    for (const id of leaves) {
      const n0 = s.get(id)!;
      if (n0.type !== 'path' && n0.type !== 'rect' && n0.type !== 'ellipse' && n0.type !== 'star') continue;
      const m = s.worldMatrix(id), local = editableAnchors(s, id);
      if (!local) continue;
      const res = erasePath(mapPath(m, local), this.pts, r);
      if (!res) continue;
      changed = true;
      if (!res.length) { s.remove(id); continue; }
      if (n0.type !== 'path') bakeNode(s, id);
      s.update(id, { d: mapPath(invert(s.worldMatrix(id)), res) } as Partial<VNode>);
    }
    this.pts = [];
    if (changed) s.commit('Path Eraser');
    this.ed.requestRender();
  }
  overlay(ctx: CanvasRenderingContext2D) {
    const ed = this.ed, k = ed.dpr, w = ed.options.pathEraserSize;
    if (this.pts.length > 1) {
      ctx.beginPath();
      this.pts.forEach((p, i) => { const q = ed.viewport.toScreen(p); if (i) ctx.lineTo(q.x * k, q.y * k); else ctx.moveTo(q.x * k, q.y * k); });
      ctx.strokeStyle = 'rgba(255,79,94,.55)'; ctx.lineWidth = w * k; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
    }
    if (this.at) { const q = ed.viewport.toScreen(this.at); ctx.beginPath(); ctx.arc(q.x * k, q.y * k, (w / 2) * k, 0, Math.PI * 2); ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k; ctx.stroke(); }
  }
}
