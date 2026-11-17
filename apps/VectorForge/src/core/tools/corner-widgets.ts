import { apply, applyVec, type Vec } from '../math/matrix';
import type { Editor } from '../editor';
import type { CornerStyle, PathNode, RectNode, StarNode, SubPath } from '../model/types';
import { cornerInfo } from '../geometry/corners';
import { anchor } from '../geometry/path';
import { COLORS } from './draw';

/**
 * Illustrator Live Corner widgets: a small circle inside every corner of the selected shape.
 * Drag it to round the corner (all selected corners together), double-click to pick the corner style.
 */
export interface Widget {
  node: string;
  /** Path anchor (sub, i) or rect/star corner index (sub = -1). */
  sub: number;
  i: number;
  world: Vec;
  corner: Vec;      // world position of the sharp corner
  bisWorld: Vec;    // unit inward bisector in world space
  theta: number;
  r: number;
  maxR: number;
  scale: number;    // local → world length factor
}

const MIN_OFFSET = 16; // screen px from the corner when not rounded

function rectAnchors(n: RectNode): SubPath {
  const pts = [anchor(0, 0), anchor(n.w, 0), anchor(n.w, n.h), anchor(0, n.h)];
  pts.forEach((p, i) => { p.r = n.radius[i]; });
  return { closed: true, nodes: pts };
}
function starAnchors(n: StarNode): SubPath {
  const count = n.star ? n.points * 2 : n.points;
  const nodes = [];
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i / count) * Math.PI * 2;
    const r = n.star && i % 2 ? n.inner : n.outer;
    const p = anchor(Math.cos(a) * r, Math.sin(a) * r);
    p.r = n.corner;
    nodes.push(p);
  }
  return { closed: true, nodes };
}

/** Widgets for the given nodes; `only` limits path anchors to a selection ("id|sub|i" keys). */
export function cornerWidgets(ed: Editor, ids: string[], only?: Set<string>): Widget[] {
  const s = ed.store, out: Widget[] = [];
  const zoom = ed.viewport.zoom;
  for (const id of ids) {
    const n = s.get(id);
    if (!n || s.isLocked(id)) continue;
    let subs: SubPath[] = [];
    let isPath = false;
    if (n.type === 'rect') subs = [rectAnchors(n)];
    else if (n.type === 'star') subs = [starAnchors(n)];
    else if (n.type === 'path') { subs = n.d; isPath = true; }
    else continue;
    const m = s.worldMatrix(id);
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    // Stars share one radius: a single widget on the first point is enough.
    const limit = n.type === 'star' ? 1 : Infinity;
    subs.forEach((sp, si) => {
      let added = 0;
      for (let i = 0; i < sp.nodes.length && added < limit; i++) {
        if (isPath && only && !only.has(`${id}|${si}|${i}`)) continue;
        const info = cornerInfo(sp, i);
        if (!info) continue;
        const corner = apply(m, info.p);
        const bw = applyVec(m, info.bis);
        const bl = Math.hypot(bw.x, bw.y) || 1;
        const bisWorld = { x: bw.x / bl, y: bw.y / bl };
        // Widget sits at the arc center once rounded, else a fixed distance inside the corner.
        const centerDist = info.r > 0 ? (info.r / Math.sin(info.theta / 2)) * scale : 0;
        const dist = Math.max(centerDist, MIN_OFFSET / zoom);
        // Skip tiny corners on screen.
        if (info.maxR * scale * zoom < 4) continue;
        out.push({ node: id, sub: isPath ? si : -1, i, world: { x: corner.x + bisWorld.x * dist, y: corner.y + bisWorld.y * dist }, corner, bisWorld, theta: info.theta, r: info.r, maxR: info.maxR, scale });
        added++;
      }
    });
  }
  return out;
}

export function hitWidget(ed: Editor, widgets: Widget[], screen: Vec): Widget | null {
  for (const w of widgets) { const p = ed.viewport.toScreen(w.world); if (Math.hypot(p.x - screen.x, p.y - screen.y) <= 6) return w; }
  return null;
}

/** Radius (local units) for a pointer position while dragging widget w. */
export function radiusFromPointer(w: Widget, world: Vec): number {
  const t = (world.x - w.corner.x) * w.bisWorld.x + (world.y - w.corner.y) * w.bisWorld.y;
  return Math.max(0, Math.min(w.maxR, (t / w.scale) * Math.sin(w.theta / 2)));
}

/** Apply a radius (and optional style) to the widget's corner — or to every corner in `targets`. */
export function setCornerRadius(ed: Editor, targets: Widget[], r: number, style?: CornerStyle) {
  const s = ed.store;
  const byNode = new Map<string, Widget[]>();
  for (const w of targets) { if (!byNode.has(w.node)) byNode.set(w.node, []); byNode.get(w.node)!.push(w); }
  for (const [id, list] of byNode) {
    const n = s.get(id);
    if (!n) continue;
    if (n.type === 'rect') {
      const radius = [...n.radius] as RectNode['radius'];
      for (const w of list) radius[w.i] = r;
      s.update(id, { radius, ...(style ? { cornerStyle: style } : {}) } as Partial<RectNode>, true);
    } else if (n.type === 'star') {
      s.update(id, { corner: r, ...(style ? { cornerStyle: style } : {}) } as Partial<StarNode>, true);
    } else if (n.type === 'path') {
      const p = n as PathNode;
      p.d = p.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a })) }));
      for (const w of list) { const a = p.d[w.sub]?.nodes[w.i]; if (!a) continue; if (r > 0) a.r = r; else delete a.r; if (style) a.cs = style; }
      s.changed(id);
    }
  }
  s.emit('change');
}

const STYLES: CornerStyle[] = ['round', 'inverted', 'chamfer'];
const STYLE_NAME: Record<CornerStyle, string> = { round: 'Round', inverted: 'Inverted round', chamfer: 'Chamfer' };
/** Ctrl+click a corner widget (Illustrator): the next corner style — round → inverted → chamfer — on those corners. */
export function cycleCornerStyle(ed: Editor, targets: Widget[]) {
  const s = ed.store, first = targets[0], n = s.get(first.node);
  if (!n) return;
  const cur: CornerStyle = (n.type === 'path' ? (n as PathNode).d[first.sub]?.nodes[first.i]?.cs : (n as RectNode | StarNode).cornerStyle) ?? 'round';
  const next = STYLES[(STYLES.indexOf(cur) + 1) % STYLES.length];
  for (const id of new Set(targets.map((w) => w.node))) {
    const m = s.get(id);
    if (!m) continue;
    if (m.type === 'rect' || m.type === 'star') s.update(id, { cornerStyle: next } as Partial<RectNode>, true);
    else if (m.type === 'path') {
      const p = m as PathNode;
      p.d = p.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a })) }));
      for (const w of targets) if (w.node === id) { const a = p.d[w.sub]?.nodes[w.i]; if (a) a.cs = next; }
      s.changed(id);
    }
  }
  s.emit('change');
  s.commit('Corner style');
  ed.status(`Corners: ${STYLE_NAME[next]} · Ctrl+click again for the next style`);
}

export function drawWidgets(ed: Editor, ctx: CanvasRenderingContext2D, widgets: Widget[], active?: Widget | null) {
  const k = ed.dpr;
  for (const w of widgets) {
    const p = ed.viewport.toScreen(w.world);
    ctx.beginPath();
    ctx.arc(p.x * k, p.y * k, 3.6 * k, 0, Math.PI * 2);
    ctx.fillStyle = w === active ? COLORS.accent : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = COLORS.accent;
    ctx.lineWidth = k;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x * k, p.y * k, 1.4 * k, 0, Math.PI * 2);
    ctx.fillStyle = w === active ? '#ffffff' : COLORS.accent;
    ctx.fill();
  }
}

/** Draw the preview arc of the corner being dragged. */
export function drawCornerArc(ed: Editor, ctx: CanvasRenderingContext2D, w: Widget, r: number) {
  if (r <= 0) return;
  const k = ed.dpr;
  const cd = (r / Math.sin(w.theta / 2)) * w.scale;
  const c = ed.viewport.toScreen({ x: w.corner.x + w.bisWorld.x * cd, y: w.corner.y + w.bisWorld.y * cd });
  ctx.beginPath();
  ctx.arc(c.x * k, c.y * k, r * w.scale * ed.viewport.zoom * k, 0, Math.PI * 2);
  ctx.setLineDash([3 * k, 3 * k]);
  ctx.strokeStyle = 'rgba(255,79,94,.8)';
  ctx.lineWidth = k;
  ctx.stroke();
  ctx.setLineDash([]);
}

