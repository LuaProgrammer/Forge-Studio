import { apply, applyVec, type Vec } from '../math/matrix';
import type { Editor } from '../editor';
import type { CornerStyle, PathNode, RectNode, StarNode, SubPath } from '../model/types';
import { allCornerStyles, cornerInfo, cornerName, keepCornerInDoc, rectCorner } from '../geometry/corners';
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
      const cs = [0, 1, 2, 3].map((i) => rectCorner(n, i)) as NonNullable<RectNode['cornerStyles']>;
      for (const w of list) { radius[w.i] = r; if (style) cs[w.i] = style; }
      s.update(id, { radius, ...(style ? { cornerStyles: cs } : {}) } as Partial<RectNode>, true);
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


/** Ctrl+click a corner widget (Illustrator): the next corner style — round → inverted → chamfer — on those corners. */
export function cycleCornerStyle(ed: Editor, targets: Widget[]) {
  const s = ed.store, first = targets[0], n = s.get(first.node);
  if (!n) return;
  const cur: CornerStyle = (n.type === 'path' ? (n as PathNode).d[first.sub]?.nodes[first.i]?.cs : n.type === 'rect' ? rectCorner(n, first.i) : (n as StarNode).cornerStyle) ?? 'round';
  const STYLES = allCornerStyles();
  const next = STYLES[(STYLES.indexOf(cur) + 1) % STYLES.length];
  keepCornerInDoc(s, next);
  for (const id of new Set(targets.map((w) => w.node))) {
    const m = s.get(id);
    if (!m) continue;
    if (m.type === 'rect') {
      // Each corner has its own style: only the clicked corners change.
      const cs = [0, 1, 2, 3].map((i) => rectCorner(m, i)) as NonNullable<RectNode['cornerStyles']>;
      for (const w of targets) if (w.node === id) cs[w.i] = next;
      s.update(id, { cornerStyles: cs } as Partial<RectNode>, true);
    } else if (m.type === 'star') s.update(id, { cornerStyle: next } as Partial<StarNode>, true);
    else if (m.type === 'path') {
      const p = m as PathNode;
      p.d = p.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a })) }));
      for (const w of targets) if (w.node === id) { const a = p.d[w.sub]?.nodes[w.i]; if (a) a.cs = next; }
      s.changed(id);
    }
  }
  s.emit('change');
  s.commit('Corner style');
  ed.status(`Corners: ${cornerName(next)} · Ctrl+click again for the next style`);
}

/** Draw the widgets; picked corners (and the one being dragged) are filled with the theme color. */
export function drawWidgets(ed: Editor, ctx: CanvasRenderingContext2D, widgets: Widget[], active?: Widget | null, picked?: Set<string>) {
  const k = ed.dpr;
  for (const w of widgets) {
    const p = ed.viewport.toScreen(w.world);
    const on = w === active || (!!picked && picked.has(cornerKey(w)));
    ctx.beginPath();
    ctx.arc(p.x * k, p.y * k, (on ? 4.2 : 3.6) * k, 0, Math.PI * 2);
    ctx.fillStyle = on ? COLORS.accent : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = on ? '#ffffff' : COLORS.accent;
    ctx.lineWidth = k;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x * k, p.y * k, 1.4 * k, 0, Math.PI * 2);
    ctx.fillStyle = on ? '#ffffff' : COLORS.accent;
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


/** Key of a widget's corner: `node|sub|i` (sub −1 for rectangle and star corners). */
export const cornerKey = (w: Widget) => `${w.node}|${w.sub}|${w.i}`;

/**
 * Clicks on corner widgets, shared by the Selection and Node tools. Corners can be picked (click one; Shift+click adds
 * or removes; clicking a picked corner again without dragging lets go of it). A real double-click — two clicks on the
 * same corner within the double-click speed (Preferences › Editing) and a few pixels — opens the Corners window for
 * every corner that was picked, plus the one clicked. The browser's own click count is not used: it follows the
 * system's (often slow) double-click time.
 */
export class CornerClicks {
  private last: { key: string; t: number; x: number; y: number; before: string[] } | null = null;
  /**
   * The pointer went down on widget `w`. `picked` is the current set of picked corner keys. Returns `before` (the
   * corners picked before this click sequence started) when this is the second click of a double-click, else null.
   */
  down(ed: Editor, w: Widget, screen: Vec, picked: Set<string>): string[] | null {
    const key = cornerKey(w), now = performance.now(), l = this.last;
    if (l && l.key === key && now - l.t <= ed.doubleClickMs && Math.hypot(screen.x - l.x, screen.y - l.y) <= 5) {
      this.last = null;
      return l.before;
    }
    this.last = { key, t: now, x: screen.x, y: screen.y, before: [...picked] };
    return null;
  }
  /** Forget the pending first click (another gesture happened in between). */
  reset() { this.last = null; }
}

/** A click without dragging on widget `w`: Shift adds/removes it; a plain click picks only it, or lets go of it when it was picked. */
export function clickCorner(picked: Set<string>, w: Widget | string, shift: boolean) {
  const k = typeof w === 'string' ? w : cornerKey(w);
  if (shift) { if (picked.has(k)) picked.delete(k); else picked.add(k); return; }
  if (picked.has(k)) picked.delete(k);
  else { picked.clear(); picked.add(k); }
}
