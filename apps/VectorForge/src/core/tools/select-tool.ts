import { about, apply, DEG, invert, movePivot, multiply, normAngle, rotate, scale, translate, type Mat, type Rect, type Transform, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import { localBounds, selectionBounds } from '../geometry/compute';
import { normalizeScale, topLevelSelection, translateWorld } from '../commands';
import { applyWorld } from './edit-tools';
import { COLORS, fmt, handle, label, pivot as drawPivot, resizeCursor, rotateCursor, rotateHandle, skewHandle } from './draw';
import { cornerWidgets, drawCornerArc, drawWidgets, hitWidget, radiusFromPointer, setCornerRadius, type Widget } from './corner-widgets';

interface Frame { m: Mat; b: Rect; single: string | null; pivot: Vec }

type Drag =
  | { kind: 'move'; start: Vec; r0: Rect; t0: Map<string, Transform>; moved: boolean; clickSelect: string | null; toggle?: boolean }
  | { kind: 'skew'; frame: Frame; u: number; v: number; q0: Vec; M: Mat; ids: string[] }
  | { kind: 'scale'; frame: Frame; u: number; v: number; w0: Map<string, Mat>; t0: Map<string, Transform> }
  | { kind: 'rotate'; frame: Frame; a0: number; w0: Map<string, Mat>; t0: Map<string, Transform> }
  | { kind: 'pivot'; frame: Frame; t0: Map<string, Transform> }
  | { kind: 'marquee'; start: Vec; base: string[] }
  | { kind: 'corner'; w: Widget; targets: Widget[]; r: number };

const HANDLES: [number, number][] = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];

/**
 * Selection tool, all-in-one like Inkscape's: drag to move, corner/side handles scale. Click a selected object again
 * to switch to rotate/skew handles (corners rotate, sides skew, drag ◎ to move the center); click again to go back.
 * In both modes, hovering just outside a corner rotates (Illustrator).
 */
export class SelectTool implements Tool {
  id = 'select' as const;
  cursor = 'default';
  hint = 'Click: select · click again: rotate/skew handles · Shift: add · Alt+click: select below · Ctrl+click: inside group · Just outside corners: rotate (Shift 15°) · Drag ◎: pivot';
  private drag: Drag | null = null;
  /** Inkscape's handle mode: scale handles, or rotate (corners) and skew (sides) handles. */
  mode: 'scale' | 'rotate' = 'scale';
  private selKey = '';

  constructor(private ed: Editor) {
    ed.store.on('selection', () => { const k = ed.store.selection.join(','); if (k !== this.selKey) { this.selKey = k; this.mode = 'scale'; } });
  }

  busy() { return !!this.drag; }

  frame(): Frame | null {
    const s = this.ed.store;
    const ids = topLevelSelection(s);
    if (!ids.length) return null;
    if (ids.length === 1) {
      const id = ids[0];
      const b = localBounds(s, id);
      if (!b) return null;
      const m = s.worldMatrix(id);
      const n = s.get(id)!;
      return { m, b, single: id, pivot: apply(m, { x: n.transform.pivotX, y: n.transform.pivotY }) };
    }
    const b = selectionBounds(s, ids);
    if (!b) return null;
    const pivot = this.ed.selectionPivot ?? { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    return { m: [1, 0, 0, 1, 0, 0], b, single: null, pivot };
  }

  private framePoint(f: Frame, u: number, v: number): Vec {
    return apply(f.m, { x: f.b.x + f.b.w * u, y: f.b.y + f.b.h * v });
  }

  /** What's under the cursor in gizmo terms. */
  private gizmoHit(screen: Vec): { kind: 'handle'; u: number; v: number } | { kind: 'skew'; u: number; v: number } | { kind: 'rotate' } | { kind: 'pivot' } | null {
    const f = this.frame();
    if (!f || this.ed.store.selection.some((id) => this.ed.store.isLocked(id))) return null;
    const vp = this.ed.viewport;
    const ps = vp.toScreen(f.pivot);
    if (Math.hypot(ps.x - screen.x, ps.y - screen.y) <= 8) return { kind: 'pivot' };
    const corners = HANDLES.map(([u, v]) => ({ u, v, p: vp.toScreen(this.framePoint(f, u, v)) }));
    const tiny = Math.hypot(corners[0].p.x - corners[4].p.x, corners[0].p.y - corners[4].p.y) < 16;
    for (const c of corners) {
      if (tiny && (c.u === 0.5 || c.v === 0.5)) continue;
      if (Math.abs(c.p.x - screen.x) <= (this.mode === 'rotate' ? 9 : 6) && Math.abs(c.p.y - screen.y) <= (this.mode === 'rotate' ? 9 : 6)) {
        if (this.mode === 'scale') return { kind: 'handle', u: c.u, v: c.v };
        return c.u === 0.5 || c.v === 0.5 ? { kind: 'skew', u: c.u, v: c.v } : { kind: 'rotate' };
      }
    }
    // Rotation zone: just outside corners.
    for (const c of corners) {
      if (c.u === 0.5 || c.v === 0.5) continue;
      const d = Math.hypot(c.p.x - screen.x, c.p.y - screen.y);
      if (d > 6 && d <= 22 && !this.insideFrame(f, this.ed.viewport.toWorld(screen))) return { kind: 'rotate' };
    }
    return null;
  }

  private insideFrame(f: Frame, w: Vec) {
    const q = apply(invert(f.m), w);
    return q.x >= f.b.x && q.x <= f.b.x + f.b.w && q.y >= f.b.y && q.y <= f.b.y + f.b.h;
  }

  private snapshot(ids: string[]) {
    const s = this.ed.store;
    return {
      t0: new Map(ids.map((id) => [id, { ...s.get(id)!.transform }])),
      w0: new Map(ids.map((id) => [id, s.worldMatrix(id)])),
    };
  }

  /** Live-corner widgets for a single selected rectangle or star (Illustrator shows them on live shapes). */
  widgets(): Widget[] {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (ids.length !== 1) return [];
    const t = s.get(ids[0])?.type;
    return t === 'rect' || t === 'star' ? cornerWidgets(this.ed, ids) : [];
  }

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    if (e.button !== 0) return;
    const ids = topLevelSelection(s);
    const cw = hitWidget(ed, this.widgets(), e.screen);
    if (cw) {
      const all = this.widgets();
      if (e.clicks >= 2) { ed.hooks.cornerOptions?.(e.shift ? [cw] : all); return; }
      // Shift: only this corner (Illustrator rounds all corners of the shape by default).
      this.drag = { kind: 'corner', w: cw, targets: e.shift ? [cw] : all, r: cw.r };
      return;
    }
    // Inkscape: Alt+click selects the object below the one already selected at this point.
    if (e.alt && !e.shift) {
      const stack = this.stackAt(e.world, e.ctrl);
      if (stack.length) {
        const cur = s.selection.length === 1 ? stack.indexOf(s.selection[0]) : -1;
        s.setSelection([stack[(cur + 1) % stack.length]]);
        return;
      }
    }
    const g = this.gizmoHit(e.screen);
    const f = this.frame();
    if (f && g?.kind === 'pivot') {
      this.drag = { kind: 'pivot', frame: f, t0: this.snapshot(ids).t0 };
      return;
    }
    if (f && g?.kind === 'handle') {
      const snap = this.snapshot(ids);
      this.drag = { kind: 'scale', frame: f, u: g.u, v: g.v, ...snap };
      ed.snapper.prepare(ids, ed.viewport.visibleWorld());
      return;
    }
    if (f && g?.kind === 'skew') {
      this.drag = { kind: 'skew', frame: f, u: g.u, v: g.v, q0: apply(invert(f.m), e.world), M: [1, 0, 0, 1, 0, 0], ids };
      return;
    }
    if (f && g?.kind === 'rotate') {
      const snap = this.snapshot(ids);
      this.drag = { kind: 'rotate', frame: f, a0: Math.atan2(e.world.y - f.pivot.y, e.world.x - f.pivot.x), ...snap };
      return;
    }
    const hit = ed.hit(e.world, e.ctrl);
    if (hit) {
      let clickSelect: string | null = null;
      // Clicking an object that is already the whole selection toggles the handle mode (Inkscape).
      const toggle = !e.shift && s.selection.length > 0 && topLevelSelection(s).length === 1 && topLevelSelection(s)[0] === hit;
      if (e.shift) {
        if (s.selection.includes(hit)) clickSelect = hit; // toggle off on click (if no drag)
        else s.setSelection([...s.selection, hit]);
      } else if (!s.selection.includes(hit)) s.setSelection([hit]);
      else if (s.selection.length > 1) clickSelect = hit;
      const moving = topLevelSelection(s);
      ed.snapper.prepare(moving, ed.viewport.visibleWorld());
      this.drag = { kind: 'move', start: e.world, r0: selectionBounds(s, moving) ?? { x: e.world.x, y: e.world.y, w: 0, h: 0 }, t0: this.snapshot(moving).t0, moved: false, clickSelect, toggle };
      return;
    }
    // Inside the frame of a multi-selection (gaps between objects) still drags it.
    if (f && this.insideFrame(f, e.world) && !e.shift) {
      ed.snapper.prepare(ids, ed.viewport.visibleWorld());
      this.drag = { kind: 'move', start: e.world, r0: selectionBounds(s, ids)!, t0: this.snapshot(ids).t0, moved: false, clickSelect: null, toggle: true };
      return;
    }
    if (!e.shift) s.setSelection([]);
    this.drag = { kind: 'marquee', start: e.world, base: e.shift ? [...s.selection] : [] };
  }

  /** Every selectable object under a point, topmost first. */
  private stackAt(world: Vec, deep: boolean): string[] {
    const ed = this.ed, out: string[] = [];
    const seen = new Set<string>();
    let guard = 0;
    let leaf = ed.hitLeaf(world);
    while (leaf && guard++ < 64) {
      const sel = ed.selectable(leaf, deep);
      if (!seen.has(sel)) { seen.add(sel); out.push(sel); }
      const skip = new Set([...seen].flatMap((id) => [id, ...ed.store.descendants(id)]));
      leaf = ed.hitLeaf(world, (id) => !skip.has(id) && !ed.store.ancestors(id).some((a) => skip.has(a)));
    }
    return out;
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, s = ed.store;
    if (!dragging || !this.drag) {
      if (hitWidget(ed, this.widgets(), e.screen)) { ed.setCursor('pointer'); return; }
      const g = this.gizmoHit(e.screen);
      const f = this.frame();
      if (g?.kind === 'pivot') ed.setCursor('move');
      else if (g?.kind === 'handle' && f) {
        const c = ed.viewport.toScreen(this.framePoint(f, 0.5, 0.5)), p = ed.viewport.toScreen(this.framePoint(f, g.u, g.v));
        ed.setCursor(resizeCursor(Math.atan2(p.y - c.y, p.x - c.x) / DEG));
      } else if (g?.kind === 'skew' && f) {
        const a = this.ed.viewport.toScreen(this.framePoint(f, g.u === 0.5 ? 0 : g.u, g.v === 0.5 ? 0 : g.v)), b = this.ed.viewport.toScreen(this.framePoint(f, g.u === 0.5 ? 1 : g.u, g.v === 0.5 ? 1 : g.v));
        ed.setCursor(resizeCursor(Math.atan2(b.y - a.y, b.x - a.x) / DEG));
      } else if (g?.kind === 'rotate' && f) {
        const c = ed.viewport.toScreen(f.pivot);
        ed.setCursor(rotateCursor(Math.atan2(e.screen.y - c.y, e.screen.x - c.x) / DEG + 135));
      } else ed.setCursor('default');
      const h = ed.hitLeaf(e.world);
      const hov = h ? ed.selectable(h, e.ctrl) : null;
      if (hov !== ed.hoverId) { ed.hoverId = hov; ed.requestRender(); }
      return;
    }
    const d = this.drag;
    switch (d.kind) {
      case 'corner': {
        d.r = radiusFromPointer(d.w, e.world);
        if (ed.snapper.pixelOn && !e.alt) d.r = Math.round(d.r);
        setCornerRadius(ed, d.targets, d.r);
        ed.status(`Corner radius ${fmt(d.r)}`);
        break;
      }
      case 'move': {
        let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
        if (!d.moved && Math.hypot(dx, dy) * ed.viewport.zoom < 3) return;
        d.moved = true;
        if (e.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        const snap = ed.snapper.snapRect({ ...d.r0, x: d.r0.x + dx, y: d.r0.y + dy }, ed.viewport.zoom, e.alt);
        if (!e.shift || dx) dx += snap.dx;
        if (!e.shift || dy) dy += snap.dy;
        for (const [id, t] of d.t0) { s.update(id, { transform: t }, true); translateWorld(s, id, dx, dy); }
        ed.overlay.lines = snap.lines; ed.overlay.distances = snap.distances;
        s.emit('change');
        break;
      }
      case 'scale': this.doScale(d, e); break;
      case 'skew': {
        const f = d.frame, q = apply(invert(f.m), e.world);
        const horiz = d.u === 0.5;
        const anchor = horiz ? f.b.y + f.b.h * (1 - d.v) : f.b.x + f.b.w * (1 - d.u);
        const arm = horiz ? f.b.y + f.b.h * d.v - anchor : f.b.x + f.b.w * d.u - anchor;
        let k = Math.abs(arm) > 1e-9 ? (horiz ? q.x - d.q0.x : q.y - d.q0.y) / arm : 0;
        if (e.shift) k = Math.tan(Math.round(Math.atan(k) / (15 * DEG)) * 15 * DEG);
        const L: Mat = horiz ? [1, 0, k, 1, -k * anchor, 0] : [1, k, 0, 1, 0, -k * anchor];
        d.M = multiply(f.m, multiply(L, invert(f.m)));
        ed.status(`Skew ${horiz ? 'horizontal' : 'vertical'} ${fmt(Math.atan(k) / DEG)}° (applied on release)`);
        ed.requestRender();
        break;
      }
      case 'rotate': {
        const f = d.frame;
        let delta = (Math.atan2(e.world.y - f.pivot.y, e.world.x - f.pivot.x) - d.a0) / DEG;
        if (f.single) {
          const t = d.t0.get(f.single)!;
          let rot = t.rotation + delta;
          if (e.shift) rot = Math.round(rot / 15) * 15;
          s.update(f.single, { transform: { ...t, rotation: normAngle(rot) } });
          ed.status(`Rotation ${fmt(normAngle(rot))}°`);
        } else {
          if (e.shift) delta = Math.round(delta / 15) * 15;
          const R = about(rotate(delta), f.pivot);
          for (const [id, w] of d.w0) { s.update(id, { transform: d.t0.get(id)! }, true); s.setWorldMatrix(id, multiply(R, w)); }
          s.emit('change');
          ed.status(`Rotate ${fmt(normAngle(delta))}°`);
        }
        break;
      }
      case 'pivot': {
        const f = d.frame;
        const pts: Vec[] = [];
        for (const u of [0, 0.5, 1]) for (const v of [0, 0.5, 1]) pts.push(this.framePoint(f, u, v));
        // Pivot snaps to the frame's corners/edge-midpoints/center, then guides & pixel grid.
        const p = ed.snapper.snapToPoints(e.world, pts, ed.viewport.zoom);
        if (f.single) {
          const q = apply(invert(s.worldMatrix(f.single)), p);
          s.update(f.single, { transform: movePivot(s.get(f.single)!.transform, q.x, q.y) });
        } else { ed.selectionPivot = p; ed.requestRender(); }
        break;
      }
      case 'marquee': {
        const r = rectFrom(d.start, e.world);
        ed.overlay.marquee = r;
        const inside = ed.selectableNodes().filter((id) => {
          const b = selectionBounds(s, [id]);
          return b && b.x <= r.x + r.w && r.x <= b.x + b.w && b.y <= r.y + r.h && r.y <= b.y + b.h;
        });
        s.setSelection([...new Set([...d.base, ...inside])]);
        break;
      }
    }
  }

  private doScale(d: Extract<Drag, { kind: 'scale' }>, e: PointerInfo) {
    const ed = this.ed, s = ed.store, f = d.frame;
    const fromCenter = e.ctrl;
    const au = fromCenter ? 0.5 : 1 - d.u, av = fromCenter ? 0.5 : 1 - d.v;
    const A = { x: f.b.x + f.b.w * au, y: f.b.y + f.b.h * av };
    const H = { x: f.b.x + f.b.w * d.u, y: f.b.y + f.b.h * d.v };
    // Snap the dragged handle in world space when the frame is axis-aligned.
    let pw = e.world;
    const axisAligned = Math.abs(f.m[1]) < 1e-9 && Math.abs(f.m[2]) < 1e-9;
    if (axisAligned) { const sp = ed.snapper.snapPoint(e.world, ed.viewport.zoom, e.alt); pw = sp.p; ed.overlay.lines = sp.lines; }
    const q = apply(invert(f.m), pw);
    let fx = d.u === 0.5 ? 1 : (q.x - A.x) / (H.x - A.x || 1e-9);
    let fy = d.v === 0.5 ? 1 : (q.y - A.y) / (H.y - A.y || 1e-9);
    if (e.shift) {
      if (d.u === 0.5) fx = Math.abs(fy) * Math.sign(fx || 1);
      else if (d.v === 0.5) fy = Math.abs(fx) * Math.sign(fy || 1);
      else { const m = Math.max(Math.abs(fx), Math.abs(fy)); fx = m * Math.sign(fx || 1); fy = m * Math.sign(fy || 1); }
    }
    const clamp = (v: number) => (Math.abs(v) < 1e-4 ? 1e-4 * (Math.sign(v) || 1) : v);
    fx = clamp(fx); fy = clamp(fy);
    const S = multiply(translate(A.x, A.y), multiply(scale(fx, fy), translate(-A.x, -A.y)));
    for (const [id, w] of d.w0) {
      s.update(id, { transform: d.t0.get(id)! }, true);
      // Single: scale in node-local space (no skew). Multi: scale in world space.
      s.setWorldMatrix(id, f.single ? multiply(w, S) : multiply(multiply(f.m, multiply(S, invert(f.m))), w));
    }
    s.emit('change');
    const nb = { w: Math.abs(f.b.w * fx), h: Math.abs(f.b.h * fy) };
    ed.status(`${fmt(nb.w)} × ${fmt(nb.h)}`);
  }

  up(_e: PointerInfo) {
    const ed = this.ed, s = ed.store, d = this.drag;
    this.drag = null;
    ed.overlay = { lines: [], distances: [], marquee: null };
    if (!d) return;
    switch (d.kind) {
      case 'skew':
        if (Math.abs(d.M[2]) > 1e-9 || Math.abs(d.M[1]) > 1e-9 || Math.abs(d.M[0] - 1) > 1e-9) {
          applyWorld(ed, d.ids, d.M, false);
          for (const id of d.ids) normalizeScale(s, id);
          s.setSelection(d.ids.filter((id) => s.get(id)));
          s.commit('Skew');
        }
        break;
      case 'move':
        if (d.moved) s.commit('Move');
        else if (d.toggle && !d.clickSelect) { this.mode = this.mode === 'scale' ? 'rotate' : 'scale'; ed.status(this.mode === 'rotate' ? 'Rotate & skew: drag corner arrows to rotate, side arrows to skew, ◎ to move the center · click again for scale handles' : 'Scale handles'); }
        else if (d.clickSelect) {
          if (s.selection.length > 1 && !_e.shift) s.setSelection([d.clickSelect]);
          else s.setSelection(s.selection.filter((x) => x !== d.clickSelect));
        }
        break;
      case 'scale':
        for (const id of d.t0.keys()) normalizeScale(s, id);
        s.emit('change');
        s.commit('Scale');
        break;
      case 'rotate': s.commit('Rotate'); break;
      case 'pivot': s.commit('Move pivot'); break;
      case 'marquee': break;
      case 'corner': s.commit('Round corners'); break;
    }
    ed.requestRender();
  }

  dblclick(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const leaf = ed.hitLeaf(e.world);
    if (!leaf) { if (s.scope) { const prev = s.scope; s.scope = s.get(prev)?.parent ?? null; if (s.scope && s.get(s.scope)?.type === 'layer') s.scope = null; s.setSelection([prev]); } return; }
    const cur = ed.selectable(leaf);
    const n = s.get(cur)!;
    if (n.type === 'group' || n.type === 'boolean' || n.type === 'radial') {
      s.scope = cur;
      s.setSelection([ed.selectable(leaf)]);
      ed.status(`Editing inside “${n.name}” — Esc or double-click empty space to exit`);
      return;
    }
    if (n.type === 'text') { ed.editText(cur, false); return; }
    if (n.type === 'path' || n.type === 'rect' || n.type === 'ellipse' || n.type === 'star') { s.setSelection([cur]); ed.setTool('direct'); }
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') {
      const s = this.ed.store;
      if (this.drag) { s.revert(); this.drag = null; this.ed.overlay = { lines: [], distances: [], marquee: null }; return true; }
      if (s.scope) { const prev = s.scope; s.scope = null; s.setSelection([prev]); return true; }
      if (s.selection.length) { s.setSelection([]); return true; }
    }
    return false;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const ed = this.ed, vp = ed.viewport, k = ed.dpr;
    const D = (p: Vec) => { const q = vp.toScreen(p); return { x: q.x * k, y: q.y * k }; };
    const f = this.frame();
    if (!f) return;
    const pts = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => D(this.framePoint(f, u, v)));
    ctx.strokeStyle = COLORS.accent;
    ctx.lineWidth = k;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    const tiny = Math.hypot(pts[0].x - pts[2].x, pts[0].y - pts[2].y) < 16 * k;
    const locked = ed.store.selection.some((id) => ed.store.isLocked(id));
    if (!locked && this.mode === 'scale') for (const [u, v] of HANDLES) if (!tiny || (u !== 0.5 && v !== 0.5)) handle(ctx, D(this.framePoint(f, u, v)), k);
    if (!locked && this.mode === 'rotate') {
      const c = D(this.framePoint(f, 0.5, 0.5));
      for (const [u, v] of HANDLES) {
        const p = D(this.framePoint(f, u, v));
        if (u !== 0.5 && v !== 0.5) rotateHandle(ctx, p, Math.atan2(p.y - c.y, p.x - c.x), k);
        else if (!tiny) { const a = D(this.framePoint(f, u === 0.5 ? 0 : u, v === 0.5 ? 0 : v)), b = D(this.framePoint(f, u === 0.5 ? 1 : u, v === 0.5 ? 1 : v)); skewHandle(ctx, p, Math.atan2(b.y - a.y, b.x - a.x), k); }
      }
    }
    if (this.drag?.kind === 'skew') {
      const vp2 = ed.viewport, base: Mat = [vp2.zoom * k, 0, 0, vp2.zoom * k, vp2.panX * k, vp2.panY * k];
      ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
      for (const id of this.drag.ids) { ed.renderer.outline(ctx, id, multiply(base, this.drag.M)); ctx.stroke(); }
    }
    drawPivot(ctx, D(f.pivot), k);
    const d = this.drag;
    drawWidgets(ed, ctx, this.widgets(), d?.kind === 'corner' ? d.w : null);
    if (d?.kind === 'corner') drawCornerArc(ed, ctx, d.w, d.r);
    // Size label below the frame.
    const bottom = pts.reduce((a, b) => (b.y > a.y ? b : a));
    const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
    const sb = selectionBounds(ed.store, topLevelSelection(ed.store));
    if (sb && !this.drag) {
      const n = f.single ? ed.store.get(f.single) : null;
      const w = n ? Math.abs(f.b.w * n.transform.scaleX) : sb.w, h = n ? Math.abs(f.b.h * n.transform.scaleY) : sb.h;
      label(ctx, `${fmt(w)} × ${fmt(h)}`, { x: cx, y: bottom.y + 16 * k }, k, COLORS.accent);
    }
  }
}

export function rectFrom(a: Vec, b: Vec): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}
